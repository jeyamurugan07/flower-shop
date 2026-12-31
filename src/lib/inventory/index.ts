import type { PoolClient } from "pg";
import { ShopError } from "../errors";
import type { Cart } from "../validation";

export function ascendingId(a: string, b: string): number {
  return a.length - b.length || (a < b ? -1 : a > b ? 1 : 0);
}

export function aggregateStock(items: Cart["items"]): { skuId: string; quantity: number }[] {
  const totals = new Map<string, number>();
  function add(skuId: string, quantity: number) {
    totals.set(skuId, (totals.get(skuId) ?? 0) + quantity);
  }
  for (const item of items) {
    add(item.variantSkuId, item.quantity);
    for (const addon of item.addons) add(addon.skuId, addon.quantity);
  }
  return Array.from(totals, ([skuId, quantity]) => ({ skuId, quantity }))
    .sort((a, b) => ascendingId(a.skuId, b.skuId));
}

export type CatalogSku = {
  skuId: string; code: string; productId: string; name: string; label: string;
  price: string; gstRate: string; available: number;
};
export type EligibleAddon = {
  skuId: string; code: string; productId: string; name: string;
  price: string; gstRate: string; available: number;
};
export type Catalog = { variants: CatalogSku[]; addons: EligibleAddon[] };

/** Read once for a quote; re-read with locks after booking the order header.
 * All SKUs are locked numerically in the same order as reservation triggers. */
export async function loadCatalog(client: PoolClient, items: Cart["items"], lock = false): Promise<Catalog> {
  const ids = aggregateStock(items).map((v) => v.skuId);
  if (lock) {
    const locked = await client.query(
      "SELECT id FROM shop.skus WHERE id = ANY($1::bigint[]) ORDER BY id FOR NO KEY UPDATE", [ids],
    );
    if (locked.rowCount !== ids.length) throw new ShopError("UNAVAILABLE_PRODUCT", "A selected SKU no longer exists.");
  }
  const variants = await client.query<CatalogSku>(`SELECT s.id::text AS "skuId", s.code,
      p.id::text AS "productId", p.name, v.label, s.unit_price::text AS price,
      s.gst_rate::text AS "gstRate", s.available_stock AS available
    FROM shop.skus s JOIN shop.product_variants v ON v.sku_id=s.id
    JOIN shop.products p ON p.id=v.product_id JOIN shop.categories c ON c.id=p.category_id
    WHERE s.id=ANY($1::bigint[]) AND s.is_active AND p.is_active AND c.is_active
    ORDER BY s.id ${lock ? "FOR SHARE OF v,p,c" : ""}`, [ids]);
  const products = variants.rows.map((r) => r.productId);
  const addons = await client.query<EligibleAddon>(`SELECT s.id::text AS "skuId", s.code,
      pa.product_id::text AS "productId", a.name, s.unit_price::text AS price,
      s.gst_rate::text AS "gstRate", s.available_stock AS available
    FROM shop.skus s JOIN shop.addons a ON a.sku_id=s.id
    JOIN shop.product_addons pa ON pa.addon_sku_id=a.sku_id
    WHERE s.id=ANY($1::bigint[]) AND pa.product_id=ANY($2::bigint[]) AND s.is_active
    ORDER BY s.id, pa.product_id ${lock ? "FOR SHARE OF a,pa" : ""}`, [ids, products]);
  const catalog = { variants: variants.rows, addons: addons.rows };
  for (const item of items) {
    const variant = catalog.variants.find((v) => v.skuId === item.variantSkuId);
    if (!variant) throw new ShopError("UNAVAILABLE_PRODUCT", "A selected bouquet variant is no longer available.");
    for (const addon of item.addons) {
      if (!catalog.addons.some((a) => a.skuId === addon.skuId && a.productId === variant.productId)) {
        throw new ShopError("UNAVAILABLE_PRODUCT", "An add-on is unavailable for the selected product.");
      }
    }
  }
  for (const req of aggregateStock(items)) {
    const sku = [...catalog.variants, ...catalog.addons].find((v) => v.skuId === req.skuId);
    if (!sku || sku.available < req.quantity) {
      throw new ShopError("INSUFFICIENT_STOCK", "Not enough available stock for the selected quantity.");
    }
  }
  return catalog;
}

/** Called only inside checkout's transaction. Phase 2 trigger updates counters. */
export async function reserveStock(client: PoolClient, orderId: string, items: Cart["items"]) {
  for (const { skuId, quantity } of aggregateStock(items)) {
    await client.query("INSERT INTO shop.stock_reservations(order_id,sku_id,quantity) VALUES ($1,$2,$3)",
      [orderId, skuId, quantity]);
  }
}
