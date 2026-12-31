import {productDetail} from "@/lib/catalog";
import {handle,ok} from "@/lib/http";
export const runtime="nodejs";
export const dynamic="force-dynamic";
export async function GET(_request:Request,{params}:{params:Promise<{slug:string}>}){return handle(async()=>ok(await productDetail((await params).slug)));}
