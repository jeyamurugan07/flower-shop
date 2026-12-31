import {handle,ok} from "@/lib/http";
import {simulationEnabled} from "@/lib/deployment";
export const runtime="nodejs";
export const dynamic="force-dynamic";
export async function GET(){return handle(async()=>ok({simulationEnabled:simulationEnabled(),currency:"INR",timezone:"Asia/Kolkata"}));}
