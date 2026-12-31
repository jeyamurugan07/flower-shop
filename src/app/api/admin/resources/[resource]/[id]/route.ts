import {requireAdmin} from "@/lib/auth";
import {getResource,updateResource,deleteResource} from "@/lib/admin/resources";
import {handle,ok,json,requireSameOrigin} from "@/lib/http";
export const runtime="nodejs";
export const dynamic="force-dynamic";
type Context={params:Promise<{resource:string;id:string}>};
export async function GET(request:Request,{params}:Context){return handle(async()=>{await requireAdmin(request);const {resource,id}=await params;return ok(await getResource(resource,id));});}
export async function PUT(request:Request,{params}:Context){return handle(async()=>{const admin=await requireAdmin(request);const {resource,id}=await params;return ok(await updateResource(resource,id,await json(request),admin.id));});}
export async function DELETE(request:Request,{params}:Context){return handle(async()=>{requireSameOrigin(request);const admin=await requireAdmin(request);const {resource,id}=await params;return ok(await deleteResource(resource,id,admin.id));});}
