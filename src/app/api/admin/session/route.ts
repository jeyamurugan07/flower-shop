import {requireAdmin} from "@/lib/auth";
import {handle,ok} from "@/lib/http";
export const runtime="nodejs";
export const dynamic="force-dynamic";
export async function GET(request:Request){return handle(async()=>ok(await requireAdmin(request)));}
