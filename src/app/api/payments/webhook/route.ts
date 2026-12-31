import {processSignedWebhook} from "@/lib/payments";
import {handle,ok,readBody,rateLimit} from "@/lib/http";
export const runtime="nodejs";
export const dynamic="force-dynamic";
export async function POST(request:Request){return handle(async()=>{rateLimit("webhook",120,60000);return ok(await processSignedWebhook(await readBody(request,8192),request.headers.get("x-payment-signature")));});}
