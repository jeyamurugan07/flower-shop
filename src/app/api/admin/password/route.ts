import {requireAdmin,changePassword,cookieHeader} from "@/lib/auth";
import {handle,ok,json} from "@/lib/http";
export const runtime="nodejs";
export const dynamic="force-dynamic";
export async function POST(request:Request){return handle(async()=>{const admin=await requireAdmin(request);await changePassword(admin,await json(request,4096));return ok({changed:true},200,{"Set-Cookie":cookieHeader("",true)});});}
