import {simulatePayment} from "@/lib/payments";
import {handle,ok,json,rateLimit} from "@/lib/http";
export const runtime="nodejs";
export const dynamic="force-dynamic";
export async function POST(request:Request){return handle(async()=>{const body=await json(request,8192);rateLimit("simulator",60,60000);return ok(await simulatePayment(body));});}
