import {requireAdmin} from "@/lib/auth";
import {updateStock} from "@/lib/admin/resources";
import {handle,ok,json} from "@/lib/http";
export const runtime="nodejs";
export const dynamic="force-dynamic";
export async function PATCH(request:Request,{params}:{params:Promise<{id:string}>}){return handle(async()=>{const admin=await requireAdmin(request);return ok(await updateStock((await params).id,await json(request),admin.id));});}
