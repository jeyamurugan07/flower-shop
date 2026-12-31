import {logout,cookieHeader} from "@/lib/auth";
import {handle,ok,requireSameOrigin} from "@/lib/http";
export const runtime="nodejs";
export const dynamic="force-dynamic";
export async function POST(request:Request){return handle(async()=>{requireSameOrigin(request);await logout(request);return ok({loggedOut:true},200,{"Set-Cookie":cookieHeader("",true)});});}
