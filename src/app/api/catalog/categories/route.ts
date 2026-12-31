import {categories} from "@/lib/catalog";
import {handle,ok} from "@/lib/http";
export const runtime="nodejs";
export const dynamic="force-dynamic";
export async function GET(){return handle(async()=>ok(await categories()));}
