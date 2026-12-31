import {requireAdmin} from "@/lib/auth";
import {listResource,createResource} from "@/lib/admin/resources";
import {handle,ok,json} from "@/lib/http";
export const runtime="nodejs";
export const dynamic="force-dynamic";
type Context={params:Promise<{resource:string}>};
export async function GET(request:Request,{params}:Context){return handle(async()=>{await requireAdmin(request);return ok(await listResource((await params).resource,new URL(request.url).searchParams));});}
export async function POST(request:Request,{params}:Context){return handle(async()=>{const admin=await requireAdmin(request);return ok(await createResource((await params).resource,await json(request),admin.id),201);});}
