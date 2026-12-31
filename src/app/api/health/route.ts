import {checkDatabase} from "@/lib/db";
import {handle,ok,ApiError} from "@/lib/http";
export const runtime="nodejs";
export const dynamic="force-dynamic";
export async function GET(){return handle(async()=>{try{await checkDatabase();}catch{throw new ApiError(503,"DATABASE_UNAVAILABLE","Check local database connectivity and runtime role using npm run db:check.");}return ok({status:"healthy",phase:6});});}
