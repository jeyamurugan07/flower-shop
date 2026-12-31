import {handle} from "@/lib/http";
import {imageStorage} from "@/lib/storage/local";
export const runtime="nodejs";
export const dynamic="force-dynamic";
export async function GET(_request:Request,{params}:{params:Promise<{key:string[]}>}){return handle(async()=>{
  const {data,contentType}=await imageStorage().read((await params).key.join("/"));
  return new Response(new Uint8Array(data),{headers:{"Content-Type":contentType,"Content-Length":String(data.length),"Cache-Control":"public, max-age=86400, immutable","X-Content-Type-Options":"nosniff","Content-Security-Policy":"default-src 'none'; sandbox"}});
});}
