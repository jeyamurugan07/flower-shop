import {requireAdmin} from "@/lib/auth";
import {listAdminOrders,lazyExpiry} from "@/lib/orders";
import {handle,ok} from "@/lib/http";
export const runtime="nodejs";
export const dynamic="force-dynamic";
export async function GET(request:Request){return handle(async()=>{await requireAdmin(request);await lazyExpiry();return ok(await listAdminOrders(new URL(request.url).searchParams));});}
