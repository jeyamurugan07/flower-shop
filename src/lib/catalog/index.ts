import { z } from "zod";
import { query } from "../db";
import { ApiError } from "../http";
import { validate, pincodeSchema } from "../validation";

const slugSchema = z.string().max(100).regex(/^[a-z0-9]+(-[a-z0-9]+)*$/);
const filterSchema = z.strictObject({
  category: slugSchema.optional(), search: z.string().trim().max(100).optional(),
  featured: z.enum(["true","false"]).optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
  offset: z.coerce.number().int().min(0).max(10000).default(0),
});
export async function categories() {
  return (await query(`SELECT id::text,name,slug,description,sort_order AS "sortOrder"
    FROM shop.categories WHERE is_active ORDER BY sort_order,id`)).rows;
}
const productProjection = `p.id::text,p.name,p.slug,p.description,p.care_instructions AS "careInstructions",
  p.is_featured AS featured,c.slug AS category,c.name AS "categoryName",
  COALESCE((SELECT jsonb_agg(jsonb_build_object('objectKey',im.object_key,'altText',im.alt_text,'sortOrder',im.sort_order)
    ORDER BY im.sort_order) FROM shop.product_images im WHERE im.product_id=p.id),'[]'::jsonb) AS images,
  COALESCE((SELECT jsonb_agg(jsonb_build_object('skuId',s.id::text,'code',s.code,'label',v.label,
    'sizeLabel',v.size_label,'stemCount',v.stem_count,'unitPrice',s.unit_price::text,'gstRate',s.gst_rate::text,
    'availableStock',s.available_stock) ORDER BY v.sort_order,s.id)
    FROM shop.product_variants v JOIN shop.skus s ON s.id=v.sku_id WHERE v.product_id=p.id AND s.is_active),'[]'::jsonb) AS variants`;
const activeProduct = `p.is_active AND c.is_active AND EXISTS
  (SELECT 1 FROM shop.product_variants v JOIN shop.skus s ON s.id=v.sku_id WHERE v.product_id=p.id AND s.is_active)`;
export async function products(params: URLSearchParams) {
  // Unknown/repeated query fields are rejected rather than silently ignored.
  const raw: Record<string,string> = {};
  for (const [key,value] of params) {
    if (!["category","search","featured","limit","offset"].includes(key) || Object.hasOwn(raw,key)) {
      throw new ApiError(400,"INVALID_REQUEST","Unknown or repeated catalog filter.");
    }
    raw[key] = value;
  }
  const f = validate(filterSchema,raw);
  const search = f.search ? "%" + f.search.replace(/[\\%_]/g, "\\$&") + "%" : null;
  const { rows } = await query(`SELECT ${productProjection}
    FROM shop.products p JOIN shop.categories c ON c.id=p.category_id
    WHERE ${activeProduct} AND ($1::text IS NULL OR c.slug=$1)
      AND ($2::text IS NULL OR (p.name||' '||p.description) ILIKE $2)
      AND ($3::boolean IS NULL OR p.is_featured=$3)
    ORDER BY p.is_featured DESC,p.id LIMIT $4 OFFSET $5`,
    [f.category ?? null,search,f.featured === undefined ? null : f.featured==="true",f.limit+1,f.offset]);
  return { products: rows.slice(0,f.limit), hasMore: rows.length > f.limit, offset: f.offset, limit: f.limit };
}
export async function productDetail(slugInput: unknown) {
  const slug = validate(slugSchema,slugInput);
  const { rows: [row] } = await query(`SELECT ${productProjection},
    COALESCE((SELECT jsonb_agg(jsonb_build_object('skuId',s.id::text,'code',s.code,'name',a.name,
      'description',a.description,'unitPrice',s.unit_price::text,'gstRate',s.gst_rate::text,'availableStock',s.available_stock)
      ORDER BY a.name,s.id) FROM shop.product_addons pa JOIN shop.addons a ON a.sku_id=pa.addon_sku_id
      JOIN shop.skus s ON s.id=a.sku_id WHERE pa.product_id=p.id AND s.is_active),'[]'::jsonb) AS addons
    FROM shop.products p JOIN shop.categories c ON c.id=p.category_id WHERE p.slug=$1 AND ${activeProduct}`, [slug]);
  if (!row) throw new ApiError(404,"PRODUCT_NOT_FOUND","Product not found.");
  return row;
}
export async function checkPincode(input: unknown) {
  const pincode = validate(pincodeSchema,input);
  const { rows: [row] } = await query(`SELECT z.id::text AS "zoneId",z.name AS zone,p.locality,
    z.delivery_fee::text AS fee,z.delivery_gst_rate::text AS "gstRate",z.same_day_cutoff::text AS "sameDayCutoff",
    z.max_advance_days AS "maxAdvanceDays", (clock_timestamp() AT TIME ZONE 'Asia/Kolkata')::date::text AS "today"
    FROM shop.delivery_pincodes p JOIN shop.delivery_zones z ON z.id=p.zone_id
    WHERE p.pincode=$1 AND p.is_active AND z.is_active`,[pincode]);
  return row ? { pincode, serviceable:true,...row } : { pincode,serviceable:false };
}
