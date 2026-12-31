import { z } from "zod";
import type { PoolClient } from "pg";
import { query, withTransaction } from "../db";
import { ApiError } from "../http";
import { idSchema, dateSchema, validate } from "../validation";

export const orderStatuses = ["PLACED","CONFIRMED","PREPARING","PACKED","OUT_FOR_DELIVERY","DELIVERED","CANCELLED"] as const;
export type OrderStatus = typeof orderStatuses[number];
export const orderStatusSchema = z.enum(orderStatuses);
export const transitionSchema = z.strictObject({
  expectedStatus: orderStatusSchema, status: orderStatusSchema, collectCod: z.boolean().default(false),
});
const trackingSchema = z.strictObject({ trackingToken: z.uuid() });

const projection = `o.id::text,o.status,o.payment_method AS "paymentMethod",o.total_amount::text AS "totalAmount",
  o.currency,o.created_at AS "createdAt",o.payment_expires_at AS "paymentExpiresAt",
  i.id::text AS "deliverySlotInstanceId",i.delivery_date::text AS "deliveryDate",i.start_time::text AS "startTime",i.end_time::text AS "endTime",
  (SELECT p.status FROM shop.payment_attempts p WHERE p.order_id=o.id ORDER BY p.id DESC LIMIT 1) AS "paymentStatus"`;
const orderJoin = `FROM shop.orders o JOIN shop.delivery_slot_instances i ON i.id=o.delivery_slot_instance_id`;
const expiryWhere = `payment_method<>'COD' AND status='PLACED' AND payment_expires_at<=clock_timestamp()
  AND NOT EXISTS (SELECT 1 FROM shop.payment_attempts p WHERE p.order_id=o.id AND p.status='SUCCEEDED')`;

async function cancelExpired(client: PoolClient, id: string): Promise<boolean> {
  const { rowCount } = await client.query(`SELECT o.id FROM shop.orders o WHERE o.id=$1 AND ${expiryWhere} FOR UPDATE SKIP LOCKED`, [id]);
  if (!rowCount) return false;
  await client.query("UPDATE shop.orders SET status='CANCELLED' WHERE id=$1",[id]);
  return true;
}

/** Bounded cleanup. Each order has its own transaction and lock order. */
export async function expirePendingOrders(limit = 20) {
  if (!Number.isInteger(limit) || limit<1 || limit>100) throw new ApiError(400,"INVALID_REQUEST","Expiry batch limit must be 1–100.");
  const { rows } = await query<{ id: string }>(`SELECT o.id::text FROM shop.orders o WHERE ${expiryWhere}
    ORDER BY o.payment_expires_at,o.id LIMIT $1`,[limit]);
  let cancelled = 0;
  for (const { id } of rows) {
    if (await withTransaction(c => cancelExpired(c,id),"PAYMENT_EXPIRY")) cancelled++;
  }
  return { checked: rows.length,cancelled };
}
let lastCleanup = 0;
let cleanup: Promise<unknown> | undefined;
export async function lazyExpiry() {
  if (cleanup) { await cleanup; return; }
  if (Date.now()-lastCleanup<30_000) return;
  cleanup = expirePendingOrders(20);
  try { await cleanup; lastCleanup=Date.now(); } finally { cleanup=undefined; }
}
export async function trackOrder(input: unknown) {
  const { trackingToken } = validate(trackingSchema,input);
  const { rows: [target] } = await query<{ id: string }>("SELECT id::text FROM shop.orders WHERE tracking_token=$1",[trackingToken]);
  if (!target) throw new ApiError(404,"ORDER_NOT_FOUND","Order not found.");
  await withTransaction(c => cancelExpired(c,target.id),"PAYMENT_EXPIRY");
  // Public tracking exposes only status/fulfilment summary, not customer/address,
  // payment reference, checkout key, or audit actor.
  const { rows: [row] } = await query(`SELECT ${projection},
    (SELECT jsonb_agg(jsonb_build_object('status',h.new_status,'at',h.created_at) ORDER BY h.id)
     FROM shop.order_status_history h WHERE h.order_id=o.id) AS history
    ${orderJoin} WHERE o.id=$1`,[target.id]);
  if (!row) throw new ApiError(404,"ORDER_NOT_FOUND","Order not found.");
  return row;
}

const listSchema = z.strictObject({
  status: orderStatusSchema.optional(), date: dateSchema.optional(), slotId: idSchema.optional(), limit: z.coerce.number().int().min(1).max(100).default(30),
  offset: z.coerce.number().int().min(0).max(10000).default(0),
});
export async function listAdminOrders(params: URLSearchParams) {
  const f = validate(listSchema,Object.fromEntries(params));
  const { rows } = await query(`SELECT ${projection},o.customer_name AS "customerName",o.recipient_name AS "recipientName",o.pincode
    ${orderJoin} WHERE ($1::shop.order_status IS NULL OR o.status=$1) AND ($2::date IS NULL OR i.delivery_date=$2) AND ($3::bigint IS NULL OR i.id=$3)
    ORDER BY o.id DESC LIMIT $4 OFFSET $5`,[f.status??null,f.date??null,f.slotId??null,f.limit+1,f.offset]);
  return { orders:rows.slice(0,f.limit),hasMore:rows.length>f.limit,limit:f.limit,offset:f.offset };
}
export async function adminOrderDetail(idInput: unknown) {
  const id=validate(idSchema,idInput);
  const { rows: [row] } = await query(`SELECT ${projection},o.customer_name AS "customerName",o.customer_phone AS "customerPhone",
    o.customer_email AS "customerEmail",o.recipient_name AS "recipientName",o.recipient_phone AS "recipientPhone",
    o.address_line1 AS "addressLine1",o.address_line2 AS "addressLine2",o.landmark,o.city,o.state,o.pincode,
    o.delivery_instructions AS "deliveryInstructions",o.coupon_code AS "couponCode",o.subtotal::text,
    o.discount_amount::text AS "discountAmount",o.items_gst_amount::text AS "itemsGstAmount",
    o.delivery_fee::text AS "deliveryFee",o.delivery_gst_amount::text AS "deliveryGstAmount",
    (SELECT jsonb_agg(jsonb_build_object('id',oi.id::text,'productName',oi.product_name,'variantLabel',oi.variant_label,
      'skuCode',oi.sku_code,'quantity',oi.quantity,'unitPrice',oi.unit_price::text,'giftMessage',oi.gift_message,
      'discountAmount',oi.discount_amount::text,'gstAmount',oi.gst_amount::text,
      'addons',COALESCE((SELECT jsonb_agg(jsonb_build_object('name',a.addon_name,'quantity',a.quantity,'unitPrice',a.unit_price::text,
        'discountAmount',a.discount_amount::text,'gstAmount',a.gst_amount::text) ORDER BY a.id)
        FROM shop.order_item_addons a WHERE a.order_item_id=oi.id),'[]'::jsonb)) ORDER BY oi.id)
      FROM shop.order_items oi WHERE oi.order_id=o.id) AS items,
    (SELECT jsonb_agg(jsonb_build_object('status',h.new_status,'oldStatus',h.old_status,'actor',h.changed_by,'at',h.created_at)
      ORDER BY h.id) FROM shop.order_status_history h WHERE h.order_id=o.id) AS history
    ${orderJoin} WHERE o.id=$1`,[id]);
  if (!row) throw new ApiError(404,"ORDER_NOT_FOUND","Order not found.");
  return row;
}
export function validTransition(from: OrderStatus,to: OrderStatus): boolean {
  const transitions: Record<OrderStatus,OrderStatus[]> = {
    PLACED:["CONFIRMED","CANCELLED"],CONFIRMED:["PREPARING","CANCELLED"],PREPARING:["PACKED"],
    PACKED:["OUT_FOR_DELIVERY"],OUT_FOR_DELIVERY:["DELIVERED"],DELIVERED:[],CANCELLED:[],
  };
  return from===to || transitions[from].includes(to);
}

export async function updateOrderStatus(idInput:unknown,input:unknown,adminId:string) {
  const id=validate(idSchema,idInput), data=validate(transitionSchema,input);
  return withTransaction(async client=>{
    const { rows:[order] }=await client.query<{ status:OrderStatus; method:string }>(
      "SELECT status,payment_method AS method FROM shop.orders WHERE id=$1 FOR UPDATE",[id]);
    if(!order) throw new ApiError(404,"ORDER_NOT_FOUND","Order not found.");
    if(order.status===data.status) return { id,status:order.status,replayed:true };
    if(order.status!==data.expectedStatus || !validTransition(order.status,data.status)) {
      throw new ApiError(409,"INVALID_TRANSITION","Order status has changed or transition is not allowed.");
    }
    if(data.collectCod && (order.method!=="COD" || data.status!=="DELIVERED")) {
      throw new ApiError(400,"INVALID_REQUEST","Cash collection applies only to COD delivery completion.");
    }
    if(data.status==="DELIVERED" && order.method==="COD") {
      if(!data.collectCod) throw new ApiError(409,"COD_COLLECTION_REQUIRED","Confirm cash collection before marking delivered.");
      const collected=await client.query("UPDATE shop.payment_attempts SET status='SUCCEEDED' WHERE order_id=$1 AND status='PENDING' AND method='COD'",[id]);
      if(collected.rowCount!==1) throw new ApiError(409,"PAYMENT_CONFLICT","Pending COD payment not found.");
    }
    // Database validates payment, releases or consumes inventory, and appends history.
    await client.query("UPDATE shop.orders SET status=$1 WHERE id=$2",[data.status,id]);
    return { id,status:data.status,replayed:false };
  },"ADMIN:"+adminId);
}
