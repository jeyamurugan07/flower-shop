import {login,cookieHeader} from "@/lib/auth";
import {handle,ok,json} from "@/lib/http";
export const runtime="nodejs";
export const dynamic="force-dynamic";
export async function POST(request:Request){return handle(async()=>{const {admin,token}=await login(await json(request,4096));return ok(admin,200,{"Set-Cookie":cookieHeader(token)});});}
