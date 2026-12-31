// Image storage adapter. Future S3/MinIO providers can implement this interface.
import {randomUUID} from "node:crypto";
import {mkdir,writeFile,readFile,unlink,realpath} from "node:fs/promises";
import path from "node:path";
import {ApiError} from "../http";

export type StoredImage={objectKey:string;contentType:string};
export interface ImageStorage {put(data:Buffer,type:string):Promise<StoredImage>;read(key:string):Promise<{data:Buffer;contentType:string}>;remove(key:string):Promise<void>;}
export const MAX_IMAGE_BYTES=5*1024*1024;
const permitted:Record<string,string>={"image/jpeg":"jpg","image/png":"png","image/webp":"webp"};
export function detectImage(data:Buffer):string|null{
  if(data.length>=4&&data[0]===0xff&&data[1]===0xd8&&data[2]===0xff&&data[data.length-2]===0xff&&data[data.length-1]===0xd9)return "image/jpeg";
  if(data.length>=24&&data.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))&&data.subarray(12,16).toString("ascii")==="IHDR")return "image/png";
  if(data.length>=16&&data.subarray(0,4).toString("ascii")==="RIFF"&&data.subarray(8,12).toString("ascii")==="WEBP")return "image/webp";
  return null;
}
export function safeKey(key:string){return /^products\/[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}\.(jpg|png|webp)$/.test(key);}
export class LocalImageStorage implements ImageStorage {
  private directory=path.resolve(/*turbopackIgnore: true*/ process.env.UPLOAD_DIR||"public/uploads");
  private async fullPath(key:string,writing=false){
    if(!safeKey(key))throw new ApiError(404,"IMAGE_NOT_FOUND","Image not found.");
    if(writing)await mkdir(path.join(this.directory,"products"),{recursive:true});
    const root=await realpath(this.directory);
    const folder=await realpath(path.join(root,"products"));
    if(folder!==path.join(root,"products"))throw new ApiError(503,"STORAGE_CONFIG","Upload folder is invalid.");
    const file=path.join(root,key);
    if(!writing){const actual=await realpath(file);if(actual!==file)throw new ApiError(404,"IMAGE_NOT_FOUND","Image not found.");}
    return file;
  }
  async put(data:Buffer,type:string){
    if(data.length>MAX_IMAGE_BYTES||!data.length)throw new ApiError(413,"IMAGE_TOO_LARGE","Images must be 5 MB or smaller.");
    const detected=detectImage(data);
    if(!detected||detected!==type||!permitted[type])throw new ApiError(415,"INVALID_IMAGE","Upload a valid JPEG, PNG or WebP image.");
    const objectKey="products/"+randomUUID()+"."+permitted[type];
    await writeFile(await this.fullPath(objectKey,true),data,{flag:"wx",mode:0o600});
    return {objectKey,contentType:type};
  }
  async read(key:string){
    try{
      const data=await readFile(await this.fullPath(key));
      const contentType=detectImage(data);
      if(!contentType||data.length>MAX_IMAGE_BYTES||!key.endsWith("."+permitted[contentType]))throw new Error("Invalid saved file.");
      return {data,contentType};
    }catch{throw new ApiError(404,"IMAGE_NOT_FOUND","Image not found.");}
  }
  async remove(key:string){await unlink(await this.fullPath(key));}
}
export function imageStorage():ImageStorage{
  if((process.env.STORAGE_DRIVER||"local")!=="local")throw new ApiError(503,"STORAGE_CONFIG","Only the local image storage adapter is configured.");
  return new LocalImageStorage();
}
export async function readImage(request:Request){
  const contentType=(request.headers.get("content-type")||"").toLowerCase().split(";")[0].trim();
  if(!Object.hasOwn(permitted,contentType))throw new ApiError(415,"INVALID_IMAGE","Upload JPEG, PNG or WebP.");
  const length=request.headers.get("content-length");
  if(length!==null&&(!/^\d+$/.test(length)||Number(length)>MAX_IMAGE_BYTES))throw new ApiError(413,"IMAGE_TOO_LARGE","Images must be 5 MB or smaller.");
  if(!request.body)throw new ApiError(400,"IMAGE_REQUIRED","An image is required.");
  const reader=request.body.getReader();let size=0;const chunks:Uint8Array[]=[];
  try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>MAX_IMAGE_BYTES){await reader.cancel();throw new ApiError(413,"IMAGE_TOO_LARGE","Images must be 5 MB or smaller.");}chunks.push(value);}}
  finally{reader.releaseLock();}
  return {data:Buffer.concat(chunks),contentType};
}
