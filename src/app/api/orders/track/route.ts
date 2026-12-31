import {trackOrder} from "@/lib/orders";
import {handle,ok,json,rateLimit} from "@/lib/http";
export const runtime="nodejs";
export const dynamic="force-dynamic";
export async function POST(request:Request){return handle(async()=>{const body=await json(request,2048);rateLimit("track",120,60000);return ok(await trackOrder(body));});}
