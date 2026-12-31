import {quoteCart} from "@/lib/checkout";
import {lazyExpiry} from "@/lib/orders";
import {handle,ok,json,rateLimit} from "@/lib/http";
export const runtime="nodejs";
export const dynamic="force-dynamic";
export async function POST(request:Request){return handle(async()=>{const body=await json(request);rateLimit("cart",120,60000);await lazyExpiry();return ok(await quoteCart(body));});}
