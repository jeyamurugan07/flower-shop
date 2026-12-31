import {checkPincode} from "@/lib/catalog";
import {handle,ok} from "@/lib/http";
export const runtime="nodejs";
export const dynamic="force-dynamic";
export async function GET(request:Request){return handle(async()=>ok(await checkPincode(new URL(request.url).searchParams.get("pincode"))));}
