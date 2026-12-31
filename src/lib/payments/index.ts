import { createHmac, createHash, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { query, withTransaction } from "../db";
import { ApiError, secret, parseJson } from "../http";
import { validate } from "../validation";
import {simulationEnabled} from "../deployment";

export const moneySchema=z.string().regex(/^(0|[1-9][0-9]{0,7})\.[0-9]{2}$/);
const outcome=z.enum(["SUCCEEDED","FAILED"]);
export const webhookSchema=z.strictObject({
  eventId:z.uuid().transform(v=>v.toLowerCase()),paymentReference:z.uuid().transform(v=>v.toLowerCase()),
  amount:moneySchema,status:outcome,
});
const simulatorSchema=z.strictObject({
  eventId:z.uuid().transform(v=>v.toLowerCase()),trackingToken:z.uuid(),
  paymentReference:z.uuid().transform(v=>v.toLowerCase()),status:outcome,
});
export function requireSimulator() {
  // Never use the mock gateway for real payments or public deployments.
  if(!simulationEnabled()) {
    throw new ApiError(503,"SIMULATOR_DISABLED","Local payment simulation is disabled.");
  }
  secret("PAYMENT_WEBHOOK_SECRET");
}
export function signWebhook(raw:string):string {
  return "sha256="+createHmac("sha256",secret("PAYMENT_WEBHOOK_SECRET")).update(raw,"utf8").digest("hex");
}
export function verifyWebhook(raw:string,signature:string|null):boolean {
  if(!signature || !/^sha256=[0-9a-f]{64}$/.test(signature)) return false;
  return timingSafeEqual(Buffer.from(signWebhook(raw),"ascii"),Buffer.from(signature,"ascii"));
}
export async function processSignedWebhook(raw:string,signature:string|null) {
  requireSimulator();
  if(!verifyWebhook(raw,signature)) throw new ApiError(401,"INVALID_SIGNATURE","Webhook signature is invalid.");
  const data=validate(webhookSchema,parseJson(raw));
  const hash=createHash("sha256").update(raw,"utf8").digest("hex");
  const result=await withTransaction(async client=>{
    // Serialize globally unique webhook event IDs; always lock order before payment.
    await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1::text,1))",[data.eventId]);
    const {rows:[prior]}=await client.query<{hash:string;orderId:string;paymentStatus:string;orderStatus:string}>(
      `SELECT e.payload_hash AS hash,p.order_id::text AS "orderId",p.status AS "paymentStatus",o.status AS "orderStatus"
      FROM shop.payment_webhook_events e JOIN shop.payment_attempts p ON p.id=e.payment_attempt_id JOIN shop.orders o ON o.id=p.order_id
      WHERE e.event_id=$1`,[data.eventId]);
    if(prior) {
      if(prior.hash!==hash) throw new ApiError(409,"EVENT_CONFLICT","Event ID already belongs to a different payload.");
      return { orderId:prior.orderId,paymentStatus:prior.paymentStatus,orderStatus:prior.orderStatus,replayed:true,expired:false };
    }
    const { rows:[ref] }=await client.query<{id:string;orderId:string}>(
      "SELECT id::text,order_id::text AS \"orderId\" FROM shop.payment_attempts WHERE provider_reference=$1",[data.paymentReference]);
    if(!ref) throw new ApiError(404,"PAYMENT_NOT_FOUND","Payment reference not found.");
    const { rows:[order] }=await client.query<{status:string;method:string;expired:boolean}>(
      `SELECT status,payment_method AS method,COALESCE(payment_expires_at<=clock_timestamp(),false) AS expired
        FROM shop.orders WHERE id=$1 FOR UPDATE`,[ref.orderId]);
    const { rows:[attempt] }=await client.query<{status:string;amount:string}>(
      "SELECT status,amount::text FROM shop.payment_attempts WHERE id=$1 FOR UPDATE",[ref.id]);
    if(!order || !attempt || order.method==="COD") throw new ApiError(409,"PAYMENT_CONFLICT","Not an online payment attempt.");
    if(attempt.amount!==data.amount) throw new ApiError(409,"AMOUNT_MISMATCH","Payment amount does not match the order.");
    if(attempt.status==="PENDING" && order.status==="PLACED" && order.expired) {
      await client.query("UPDATE shop.orders SET status='CANCELLED' WHERE id=$1",[ref.orderId]);
      return {orderId:ref.orderId,paymentStatus:"EXPIRED",orderStatus:"CANCELLED",replayed:false,expired:true};
    }
    if(attempt.status!=="PENDING" && attempt.status!==data.status) {
      throw new ApiError(409,"PAYMENT_CONFLICT","Cannot change a terminal payment.");
    }
    let status=order.status;
    if(attempt.status==="PENDING") {
      if(order.status!=="PLACED") throw new ApiError(409,"PAYMENT_CONFLICT","Order is not awaiting online payment.");
      await client.query("UPDATE shop.payment_attempts SET status=$1,failure_reason=$2 WHERE id=$3",
        [data.status,data.status==="FAILED"?"SIMULATED_DECLINE":null,ref.id]);
      status=data.status==="SUCCEEDED"?"CONFIRMED":"CANCELLED";
      await client.query("UPDATE shop.orders SET status=$1 WHERE id=$2",[status,ref.orderId]);
    }
    await client.query(`INSERT INTO shop.payment_webhook_events(event_id,payment_attempt_id,payload_hash,event_status)
      VALUES ($1,$2,$3,$4)`,[data.eventId,ref.id,hash,data.status]);
    return {orderId:ref.orderId,paymentStatus:data.status,orderStatus:status,replayed:attempt.status!=="PENDING",expired:false};
  },"SIMULATED_PAYMENT");
  if(result.expired) throw new ApiError(409,"PAYMENT_EXPIRED","Payment expired; order was cancelled and reservations released.");
  const {expired: _expired,...response}=result; void _expired;
  return response;
}

/** Local fake gateway. No card, UPI or account credentials are accepted.
 * The customer must possess the checkout tracking token and reference. */
export async function simulatePayment(input:unknown) {
  requireSimulator();
  const data=validate(simulatorSchema,input);
  const {rows:[attempt]}=await query<{amount:string}>(`SELECT p.amount::text FROM shop.payment_attempts p
    JOIN shop.orders o ON o.id=p.order_id WHERE o.tracking_token=$1 AND p.provider_reference=$2 AND p.method IN ('UPI','CARD')`,
    [data.trackingToken,data.paymentReference]);
  if(!attempt) throw new ApiError(404,"PAYMENT_NOT_FOUND","Payment reference not found.");
  const raw=JSON.stringify({eventId:data.eventId,paymentReference:data.paymentReference,amount:attempt.amount,status:data.status});
  return processSignedWebhook(raw,signWebhook(raw));
}
