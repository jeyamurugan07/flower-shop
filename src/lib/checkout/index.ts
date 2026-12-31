// Server-side application service.
import { createHash, randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import { withTransaction } from "../db";
import { getDeliverySlot } from "../delivery";
import { ShopError } from "../errors";
import { loadCatalog, reserveStock } from "../inventory";
import { buildQuote, getCoupon, type Coupon } from "../pricing";
import { cartSchema, checkoutSchema, validate, type Checkout, type Cart, idSchema } from "../validation";

async function getQuote(client: PoolClient, cart: Cart, lockCatalog = false) {
  const slot = await getDeliverySlot(client, cart.deliverySlotInstanceId, cart.pincode);
  const coupon = await getCoupon(client, cart.couponCode);
  const catalog = await loadCatalog(client, cart.items, lockCatalog);
  return buildQuote(cart, catalog, slot, coupon);
}

export async function quoteCart(input: unknown) {
  const cart = validate(cartSchema, input);
  return withTransaction((client) => getQuote(client, cart));
}

// Use normalized schema output, including gift messages, quantities, delivery and payment method.
// Object property ordering is fixed by the validation schema; array order is intentional.
export function checkoutRequestHash(checkout: Checkout): string {
  const { checkoutIdempotencyKey: _key, ...payload } = checkout;
  void _key;
  return createHash("sha256").update(JSON.stringify(payload)).digest("hex");
}

type Receipt = { orderId: string; trackingToken: string; status: string; totalAmount: string;
  currency: string; paymentAttemptId: string; paymentReference: string; paymentStatus: string;
  paymentMethod: string; paymentExpiresAt: Date | null };
type StoredReceipt = Receipt & { requestHash: string };
async function findReceipt(client: PoolClient, key: string): Promise<StoredReceipt | undefined> {
  const { rows: [row] } = await client.query<StoredReceipt>(`SELECT o.id::text AS "orderId",
    o.tracking_token::text AS "trackingToken", o.status, o.total_amount::text AS "totalAmount", o.currency,
    o.checkout_request_hash AS "requestHash", p.id::text AS "paymentAttemptId",
    p.provider_reference::text AS "paymentReference", p.status AS "paymentStatus",
    o.payment_method AS "paymentMethod", o.payment_expires_at AS "paymentExpiresAt"
    FROM shop.orders o JOIN LATERAL (SELECT id,provider_reference,status FROM shop.payment_attempts
      WHERE order_id=o.id ORDER BY id LIMIT 1) p ON true
    WHERE o.checkout_idempotency_key=$1`, [key]);
  return row;
}
function result(receipt: StoredReceipt, hash: string, replayed: boolean) {
  if (receipt.requestHash !== hash) throw new ShopError("IDEMPOTENCY_CONFLICT", "This checkout key belongs to a different request.");
  const { requestHash: _hash, ...publicReceipt } = receipt;
  void _hash;
  return { ...publicReceipt, replayed };
}
function expiryMinutes(): number {
  const minutes = Number(process.env.PAYMENT_EXPIRY_MINUTES ?? "15");
  if (!Number.isInteger(minutes) || minutes < 1 || minutes > 120) throw new Error("PAYMENT_EXPIRY_MINUTES must be an integer from 1 to 120.");
  return minutes;
}

/** Order header, snapshots, reservations and pending payment commit or roll back together.
 * Caller must retain checkoutIdempotencyKey for retries, including an ambiguous COMMIT outcome. */
export async function createOrder(input: unknown, expectedTotal?: string) {
  const cart = validate(checkoutSchema, input);
  const hash = checkoutRequestHash(cart);
  return withTransaction(async (client) => {
    // Serialize requests with the same key even before an order row exists.
    await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1::text, 0))", [cart.checkoutIdempotencyKey]);
    const prior = await findReceipt(client, cart.checkoutIdempotencyKey);
    if (prior) {
      const receipt = result(prior, hash, true);
      if (expectedTotal !== undefined && expectedTotal !== receipt.totalAmount) throw new ShopError("PRICE_CHANGED", "Confirmed total differs from the existing order.");
      return receipt;
    }

    const q = await getQuote(client, cart);
    if (expectedTotal !== undefined && expectedTotal !== q.totalAmount) {
      throw new ShopError("PRICE_CHANGED", "Order total changed; refresh and confirm the current quote.");
    }
    const minutes = cart.paymentMethod === "COD" ? 0 : expiryMinutes();
    // Acquire the header trigger's two exclusive row locks before the INSERT
    // acquires foreign-key KEY SHARE locks. This avoids upgrade deadlocks between
    // Phase 3 checkouts competing for the same slot or coupon.
    await client.query("SELECT id FROM shop.delivery_slot_instances WHERE id=$1 FOR UPDATE", [cart.deliverySlotInstanceId]);
    let lockedCoupon: Coupon | null = null;
    if (q.couponId !== null) {
      const { rows: [coupon] } = await client.query<Coupon>(`SELECT id::text,code,kind,
        discount_value::text AS "discountValue",min_subtotal::text AS "minSubtotal",
        max_discount::text AS "maxDiscount" FROM shop.coupons WHERE id=$1 FOR UPDATE`, [q.couponId]);
      if (!coupon) throw new ShopError("INVALID_COUPON", "Coupon is no longer available.");
      lockedCoupon = coupon;
    }
    // Header AFTER INSERT trigger atomically books slot/coupon. It does nothing on conflict.
    const header = await client.query<{ id: string }>(`INSERT INTO shop.orders(
      checkout_idempotency_key,checkout_request_hash,customer_name,customer_phone,customer_email,
      recipient_name,recipient_phone,address_line1,address_line2,landmark,city,state,pincode,
      delivery_slot_instance_id,delivery_instructions,coupon_id,coupon_code,
      subtotal,discount_amount,items_gst_amount,delivery_fee,delivery_gst_rate,payment_method,payment_expires_at)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,
        $23,CASE WHEN $23::shop.payment_method='COD' THEN NULL
          ELSE clock_timestamp()+make_interval(mins=>$24::integer) END)
      ON CONFLICT (checkout_idempotency_key) DO NOTHING RETURNING id::text`,
      [cart.checkoutIdempotencyKey,hash,cart.customerName,cart.customerPhone,cart.customerEmail,
        cart.recipientName,cart.recipientPhone,cart.addressLine1,cart.addressLine2,cart.landmark,
        cart.city,cart.state,cart.pincode,cart.deliverySlotInstanceId,cart.deliveryInstructions,q.couponId,q.couponCode,
        q.subtotal,q.discountAmount,q.itemsGstAmount,q.deliveryFee,q.deliveryGstRate,cart.paymentMethod,minutes]);
    if (!header.rowCount) {
      const existing = await findReceipt(client, cart.checkoutIdempotencyKey);
      if (!existing) throw new Error("Checkout conflict without receipt.");
      const receipt = result(existing, hash, true);
      if (expectedTotal !== undefined && expectedTotal !== receipt.totalAmount) throw new ShopError("PRICE_CHANGED", "Confirmed total differs from the existing order.");
      return receipt;
    }
    const orderId = header.rows[0].id;

    // The slot/coupon trigger has validated pricing, dates, capacity and coupon.
    // Lock SKU and related catalog rows only AFTER the slot and coupon are booked.
    // Do not re-run slot/coupon availability: this order may have filled the last unit.
    const currentCatalog = await loadCatalog(client, cart.items, true);
    const lockedQuote = buildQuote(cart, currentCatalog, {
      ...q.delivery, available: 0, fee: q.deliveryFee, gstRate: q.deliveryGstRate,
    }, lockedCoupon);
    if (JSON.stringify(q) !== JSON.stringify(lockedQuote)) {
      throw new ShopError("PRICE_CHANGED", "Catalog changed during checkout; refresh and try again.");
    }

    for (const { variant: v, addons } of q.items) {
      const { rows: [item] } = await client.query<{ id: string }>(`INSERT INTO shop.order_items(
        order_id,variant_sku_id,product_name,variant_label,sku_code,quantity,unit_price,discount_amount,gst_rate,gift_message)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id::text`,
        [orderId,v.skuId,v.productName,v.variantLabel,v.code,v.quantity,v.unitPrice,v.discountAmount,v.gstRate,v.giftMessage]);
      for (const a of addons) {
        await client.query(`INSERT INTO shop.order_item_addons(order_item_id,addon_sku_id,addon_name,sku_code,
          quantity,unit_price,discount_amount,gst_rate) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
          [item.id,a.skuId,a.addonName,a.code,a.quantity,a.unitPrice,a.discountAmount,a.gstRate]);
      }
    }
    await reserveStock(client, orderId, cart.items);
    await client.query(`INSERT INTO shop.payment_attempts(order_id,method,amount,idempotency_key)
      VALUES ($1,$2,$3,$4)`, [orderId,cart.paymentMethod,q.totalAmount,randomUUID()]);
    const receipt = await findReceipt(client, cart.checkoutIdempotencyKey);
    if (!receipt) throw new Error("Checkout receipt missing.");
    return result(receipt, hash, false);
  }, "CHECKOUT");
}

/** Internal only: Phase 4 must authorize callers. The database guards the transition
 * and releases slot, coupon and HELD stock; paid/preparing orders cannot be cancelled. */
export async function cancelUnpaidOrder(idInput: unknown, actor: string) {
  const id = validate(idSchema, idInput);
  return withTransaction(async (client) => {
    const { rows: [order] } = await client.query<{ status: string }>(
      "SELECT status FROM shop.orders WHERE id=$1 FOR UPDATE", [id],
    );
    if (!order) throw new ShopError("ORDER_NOT_FOUND", "Order not found.");
    if (order.status !== "CANCELLED") {
      await client.query("UPDATE shop.orders SET status='CANCELLED' WHERE id=$1", [id]);
    }
    return { orderId: id, status: "CANCELLED" as const };
  }, actor);
}
