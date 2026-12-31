import {z} from "zod";
import {requireAdmin} from "@/lib/auth";
import {createResource,getResource} from "@/lib/admin/resources";
import {handle,ok,requireSameOrigin} from "@/lib/http";
import {imageStorage,readImage} from "@/lib/storage/local";
import {idSchema,validate} from "@/lib/validation";
export const runtime="nodejs";
export const dynamic="force-dynamic";
const options=z.strictObject({product_id:idSchema,alt_text:z.string().trim().max(250).default(""),sort_order:z.coerce.number().int().min(0).max(2147483647).default(0)});
export async function POST(request:Request){return handle(async()=>{
  requireSameOrigin(request);const admin=await requireAdmin(request);
  const input=validate(options,Object.fromEntries(new URL(request.url).searchParams));
  await getResource("products",input.product_id);
  const {data,contentType}=await readImage(request);
  const storage=imageStorage(),stored=await storage.put(data,contentType);
  try{return ok(await createResource("images",{...input,object_key:stored.objectKey},admin.id),201);}
  catch(e){try{await storage.remove(stored.objectKey);}catch{/* keep unique unreferenced file if cleanup fails */}throw e;}
});}
