import { z } from "zod";
import type { PoolClient } from "pg";
import { query, withTransaction } from "../db";
import { ApiError } from "../http";
import { moneySchema } from "../payments";
import { idSchema,pincodeSchema,validate } from "../validation";

const text=(max=150)=>z.string().trim().min(1).max(max);
const desc=(max=3000)=>z.string().trim().max(max);
const slug=z.string().max(100).regex(/^[a-z0-9]+(-[a-z0-9]+)*$/);
const skuCode=z.string().max(80).regex(/^[A-Z0-9]+(-[A-Z0-9]+)*$/);
const positive=z.number().int().min(1).max(2147483647);
const nonnegative=z.number().int().min(0).max(2147483647);
const rate=moneySchema.refine(v=>Number(v)<=100,"GST rate must be 0–100");
const time=z.string().regex(/^(?:[01][0-9]|2[0-3]):[0-5][0-9](?::[0-5][0-9])?$/);
const active=z.boolean();
const isoDateTime=z.iso.datetime({offset:true});
const nullableMoney=moneySchema.nullable();
const category=z.strictObject({name:text(),slug,description:desc(),sort_order:nonnegative,is_active:active});
const product=z.strictObject({category_id:idSchema,name:text(),slug,description:desc(),care_instructions:desc(),
  is_featured:z.boolean(),is_active:active});
const zone=z.strictObject({name:text(),delivery_fee:moneySchema,delivery_gst_rate:rate,same_day_cutoff:time,
  max_advance_days:z.number().int().min(1).max(60),is_active:active});
const pincode=z.strictObject({pincode:pincodeSchema,zone_id:idSchema,locality:text(),is_active:active});
const slot=z.strictObject({code:skuCode,label:text(),start_time:time,end_time:time,is_active:active})
  .refine(v=>v.start_time.padEnd(8,":00")<v.end_time.padEnd(8,":00"),"End must follow start");
const zoneSlot=z.strictObject({zone_id:idSchema,slot_id:idSchema,default_capacity:positive,is_active:active});
const coupon=z.strictObject({code:z.string().regex(/^[A-Z0-9][A-Z0-9_-]{1,29}$/),kind:z.enum(["FIXED","PERCENT"]),
  discount_value:moneySchema.refine(v=>v!=="0.00"),min_subtotal:moneySchema,max_discount:nullableMoney,
  max_redemptions:positive.nullable(),starts_at:isoDateTime,ends_at:isoDateTime.nullable(),is_active:active})
  .refine(v=>(v.kind!=="PERCENT"||Number(v.discount_value)<=100)&&(v.ends_at===null||Date.parse(v.ends_at)>Date.parse(v.starts_at)),
    "Invalid coupon configuration");
const image=z.strictObject({product_id:idSchema,object_key:z.string().max(250)
  .regex(/^[a-zA-Z0-9_-]+(?:\/[a-zA-Z0-9_.-]+)+$/).refine(v=>!v.split("/").some(p=>p==="."||p==="..")),
  alt_text:desc(250),sort_order:nonnegative});
const productAddon=z.strictObject({product_id:idSchema,addon_sku_id:idSchema});
const skuFields={code:skuCode,unit_price:moneySchema,gst_rate:rate,is_active:active};
const variantFields={label:text(),size_label:text(),stem_count:positive.nullable(),sort_order:nonnegative};
const addonFields={name:text(),description:desc()};
const variantCreate=z.strictObject({...skuFields,...variantFields,product_id:idSchema,stock_on_hand:nonnegative});
const variantUpdate=z.strictObject({...skuFields,...variantFields});
const addonCreate=z.strictObject({...skuFields,...addonFields,stock_on_hand:nonnegative});
const addonUpdate=z.strictObject({...skuFields,...addonFields});
const stock=z.strictObject({expected_stock_on_hand:nonnegative,stock_on_hand:nonnegative});

type Resource = { table:string; key:string[]; create?:z.ZodType; update?:z.ZodType; remove?:"soft"|"hard"; order:string };
const resources:Record<string,Resource>={
  categories:{table:"categories",key:["id"],create:category,update:category,remove:"soft",order:"sort_order,id"},
  products:{table:"products",key:["id"],create:product,update:product,remove:"soft",order:"id"},
  "delivery-zones":{table:"delivery_zones",key:["id"],create:zone,update:zone,remove:"soft",order:"id"},
  pincodes:{table:"delivery_pincodes",key:["pincode"],create:pincode,update:pincode.omit({pincode:true}),remove:"soft",order:"pincode"},
  "delivery-slots":{table:"delivery_slots",key:["id"],create:slot,update:slot,remove:"soft",order:"id"},
  "zone-slots":{table:"zone_slots",key:["zone_id","slot_id"],create:zoneSlot,update:zoneSlot.omit({zone_id:true,slot_id:true}),remove:"soft",order:"zone_id,slot_id"},
  "slot-instances":{table:"delivery_slot_instances",key:["id"],update:z.strictObject({capacity:positive,is_active:active}),remove:"soft",order:"delivery_date DESC,id"},
  coupons:{table:"coupons",key:["id"],create:coupon,update:coupon,remove:"soft",order:"id"},
  images:{table:"product_images",key:["id"],create:image,update:image.omit({product_id:true}),remove:"hard",order:"product_id,sort_order,id"},
  "product-addons":{table:"product_addons",key:["product_id","addon_sku_id"],create:productAddon,remove:"hard",order:"product_id,addon_sku_id"},
};
const isSku=(name:string)=>name==="variants"||name==="addons";
function projection(name:string):string {
  return name==="slot-instances"?"id,zone_id,slot_id,delivery_date::text,start_time::text,end_time::text,capacity,booked_count,is_active":"*";
}
function resource(name:string):Resource {
  if(!Object.hasOwn(resources,name)) throw new ApiError(404,"RESOURCE_NOT_FOUND","Unknown admin resource.");
  return resources[name];
}
function keys(r:Resource,id:string):string[] {
  const parts=id.split(":");
  if(parts.length!==r.key.length) throw new ApiError(400,"INVALID_REQUEST","Invalid resource key.");
  return parts.map((v,i)=>validate(r.key[i]==="pincode"?pincodeSchema:idSchema,v));
}
const paging=z.strictObject({limit:z.coerce.number().int().min(1).max(100).default(50),offset:z.coerce.number().int().min(0).max(10000).default(0)});
function skuSelect(name:string) {
  return name==="variants"
    ? {select:"s.*,v.product_id,v.label,v.size_label,v.stem_count,v.sort_order",join:"shop.skus s JOIN shop.product_variants v ON v.sku_id=s.id",kind:"VARIANT"}
    : {select:"s.*,a.name,a.description",join:"shop.skus s JOIN shop.addons a ON a.sku_id=s.id",kind:"ADDON"};
}
export async function listResource(name:string,params:URLSearchParams) {
  const {limit,offset}=validate(paging,Object.fromEntries(params));
  let rows;
  if(isSku(name)) {
    const s=skuSelect(name);
    ({rows}=await query(`SELECT ${s.select} FROM ${s.join} ORDER BY s.id LIMIT $1 OFFSET $2`,[limit+1,offset]));
  } else {
    const r=resource(name);
    ({rows}=await query(`SELECT ${projection(name)} FROM shop.${r.table} ORDER BY ${r.order} LIMIT $1 OFFSET $2`,[limit+1,offset]));
  }
  return {items:rows.slice(0,limit),hasMore:rows.length>limit,limit,offset};
}
export async function getResource(name:string,id:string) {
  let rows;
  if(isSku(name)) {
    const s=skuSelect(name);
    ({rows}=await query(`SELECT ${s.select} FROM ${s.join} WHERE s.id=$1`,[validate(idSchema,id)]));
  } else {
    const r=resource(name);
    ({rows}=await query(`SELECT ${projection(name)} FROM shop.${r.table} WHERE ${r.key.map((k,i)=>k+"=$"+(i+1)).join(" AND ")}`,keys(r,id)));
  }
  if(!rows[0]) throw new ApiError(404,"RESOURCE_NOT_FOUND","Resource not found.");
  return rows[0];
}

function notFound():never {throw new ApiError(404,"RESOURCE_NOT_FOUND","Resource not found.");}
function inputRecord(schema:z.ZodType|undefined,input:unknown):Record<string,unknown> {
  if(!schema) throw new ApiError(405,"METHOD_NOT_ALLOWED","Operation is not supported for this resource.");
  return validate(schema,input) as Record<string,unknown>;
}
// These column names can only originate from a strict, server-defined Zod schema;
// user-selected strings are never interpolated into SQL identifiers.
async function insertRecord(client:PoolClient,table:string,values:Record<string,unknown>) {
  const cols=Object.keys(values);
  const {rows:[row]}=await client.query(`INSERT INTO shop.${table}(${cols.join(",")}) VALUES
    (${cols.map((_,i)=>"$"+(i+1)).join(",")}) RETURNING *`,Object.values(values));
  return row;
}
async function updateRecord(client:PoolClient,r:Resource,id:string,values:Record<string,unknown>) {
  const cols=Object.keys(values);
  const result=await client.query(`UPDATE shop.${r.table} SET ${cols.map((v,i)=>v+"=$"+(i+1)).join(",")}
    WHERE ${r.key.map((k,i)=>k+"=$"+(cols.length+i+1)).join(" AND ")} RETURNING *`,
    [...Object.values(values),...keys(r,id)]);
  if(!result.rowCount) notFound();
  return result.rows[0];
}

export async function createResource(name:string,input:unknown,adminId:string) {
  return withTransaction(async client=>{
    if(isSku(name)) {
      const v=inputRecord(name==="variants"?variantCreate:addonCreate,input);
      // SKU and subtype are created together; the DB enforces subtype identity.
      const sku=await insertRecord(client,"skus",{code:v.code,kind:skuSelect(name).kind,unit_price:v.unit_price,
        gst_rate:v.gst_rate,is_active:v.is_active,stock_on_hand:v.stock_on_hand});
      const details=name==="variants"?{product_id:v.product_id,label:v.label,size_label:v.size_label,stem_count:v.stem_count,sort_order:v.sort_order}
        :{name:v.name,description:v.description};
      await insertRecord(client,name==="variants"?"product_variants":"addons",{sku_id:sku.id,...details});
      return {id:sku.id};
    }
    const r=resource(name);
    const row=await insertRecord(client,r.table,inputRecord(r.create,input));
    return row;
  },"ADMIN:"+adminId);
}
export async function updateResource(name:string,id:string,input:unknown,adminId:string) {
  return withTransaction(async client=>{
    if(isSku(name)) {
      const v=inputRecord(name==="variants"?variantUpdate:addonUpdate,input);
      const sku=validate(idSchema,id);
      const lock=await client.query("SELECT id FROM shop.skus WHERE id=$1 AND kind=$2 FOR NO KEY UPDATE",[sku,skuSelect(name).kind]);
      if(!lock.rowCount) notFound();
      // Stock is adjusted through the separate optimistic stock endpoint.
      await client.query("UPDATE shop.skus SET code=$1,unit_price=$2,gst_rate=$3,is_active=$4 WHERE id=$5",
        [v.code,v.unit_price,v.gst_rate,v.is_active,sku]);
      const details=name==="variants"
        ?await client.query("UPDATE shop.product_variants SET label=$1,size_label=$2,stem_count=$3,sort_order=$4 WHERE sku_id=$5",
          [v.label,v.size_label,v.stem_count,v.sort_order,sku])
        :await client.query("UPDATE shop.addons SET name=$1,description=$2 WHERE sku_id=$3",[v.name,v.description,sku]);
      if(!details.rowCount) notFound();
      return {id:sku};
    }
    const r=resource(name);
    return updateRecord(client,r,id,inputRecord(r.update,input));
  },"ADMIN:"+adminId);
}
export async function deleteResource(name:string,id:string,adminId:string) {
  return withTransaction(async client=>{
    if(isSku(name)) {
      const sku=validate(idSchema,id);
      const r=await client.query("UPDATE shop.skus SET is_active=false WHERE id=$1 AND kind=$2",[sku,skuSelect(name).kind]);
      if(!r.rowCount) notFound();
      return {id:sku,active:false};
    }
    const r=resource(name);
    if(!r.remove) throw new ApiError(405,"METHOD_NOT_ALLOWED","Delete is not supported.");
    const where=r.key.map((k,i)=>k+"=$"+(i+1)).join(" AND ");
    const result=await client.query(r.remove==="soft"
      ?`UPDATE shop.${r.table} SET is_active=false WHERE ${where}`
      :`DELETE FROM shop.${r.table} WHERE ${where}`,keys(r,id));
    if(!result.rowCount) notFound();
    return {id,deleted:true,soft:r.remove==="soft"};
  },"ADMIN:"+adminId);
}
export async function updateStock(idInput:unknown,input:unknown,adminId:string) {
  const id=validate(idSchema,idInput),v=validate(stock,input);
  return withTransaction(async client=>{
    const {rows:[s]}=await client.query<{stock_on_hand:number;stock_reserved:number}>(
      "SELECT stock_on_hand,stock_reserved FROM shop.skus WHERE id=$1 FOR NO KEY UPDATE",[id]);
    if(!s) notFound();
    if(s.stock_on_hand!==v.expected_stock_on_hand) throw new ApiError(409,"STOCK_CHANGED","Stock changed; refresh before updating.");
    if(v.stock_on_hand<s.stock_reserved) throw new ApiError(409,"STOCK_RESERVED","Stock cannot be below reserved quantity.");
    const {rows:[row]}=await client.query("UPDATE shop.skus SET stock_on_hand=$1 WHERE id=$2 RETURNING id::text,stock_on_hand,stock_reserved,available_stock",
      [v.stock_on_hand,id]);
    return row;
  },"ADMIN:"+adminId);
}
