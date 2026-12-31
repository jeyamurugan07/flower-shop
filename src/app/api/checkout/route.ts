import {createOrder} from "@/lib/checkout";
import {lazyExpiry} from "@/lib/orders";
import {handle,ok,json,rateLimit} from "@/lib/http";
import {moneySchema,requireSimulator} from "@/lib/payments";
import {validate,checkoutSchema} from "@/lib/validation";
import {z} from "zod";
export const runtime="nodejs";
export const dynamic="force-dynamic";
const schema=z.strictObject({checkout:z.unknown(),expectedTotal:moneySchema});
export async function POST(request:Request){return handle(async()=>{const x=validate(schema,await json(request));const checked=validate(checkoutSchema,x.checkout);if(checked.paymentMethod!=="COD")requireSimulator();rateLimit("checkout",30,60000);await lazyExpiry();const r=await createOrder(x.checkout,x.expectedTotal);return ok(r,r.replayed?200:201);});}
