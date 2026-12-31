import {requireAdmin} from "@/lib/auth";
import {expirePendingOrders} from "@/lib/orders";
import {handle,ok,json} from "@/lib/http";
import {validate} from "@/lib/validation";
import {z} from "zod";
export const runtime="nodejs";
export const dynamic="force-dynamic";
export async function POST(request:Request){return handle(async()=>{await requireAdmin(request);const data=validate(z.strictObject({limit:z.number().int().min(1).max(100).default(20)}),await json(request));return ok(await expirePendingOrders(data.limit));});}
