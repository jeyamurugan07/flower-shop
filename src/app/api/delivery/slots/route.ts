import {listDeliverySlots} from "@/lib/delivery";
import {lazyExpiry} from "@/lib/orders";
import {handle,ok,json,rateLimit} from "@/lib/http";
import {validate,pincodeSchema,dateSchema} from "@/lib/validation";
import {z} from "zod";
export const runtime="nodejs";
export const dynamic="force-dynamic";
const schema=z.strictObject({pincode:pincodeSchema,date:dateSchema});
export async function POST(request:Request){return handle(async()=>{const x=validate(schema,await json(request));rateLimit("slots",120,60000);await lazyExpiry();return ok(await listDeliverySlots(x.pincode,x.date));});}
