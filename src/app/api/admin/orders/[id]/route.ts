import {requireAdmin} from "@/lib/auth";
import {adminOrderDetail} from "@/lib/orders";
import {handle,ok} from "@/lib/http";
export const runtime="nodejs";
export const dynamic="force-dynamic";
export async function GET(request:Request,{params}:{params:Promise<{id:string}>}){return handle(async()=>{await requireAdmin(request);return ok(await adminOrderDetail((await params).id));});}
