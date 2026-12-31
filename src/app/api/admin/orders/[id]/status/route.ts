import {requireAdmin} from "@/lib/auth";
import {updateOrderStatus} from "@/lib/orders";
import {handle,ok,json} from "@/lib/http";
export const runtime="nodejs";
export const dynamic="force-dynamic";
export async function PATCH(request:Request,{params}:{params:Promise<{id:string}>}){return handle(async()=>{const admin=await requireAdmin(request);return ok(await updateOrderStatus((await params).id,await json(request),admin.id));});}
