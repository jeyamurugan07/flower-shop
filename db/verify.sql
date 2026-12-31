-- Phase 2 read-only installation verification.
\set ON_ERROR_STOP on
BEGIN READ ONLY;
SELECT current_database() AS database_name, current_user AS connected_role,
       current_setting('server_version') AS version,
       current_setting('TimeZone') AS timezone;
SELECT 'categories' AS entity, count(*) AS rows FROM shop.categories
UNION ALL SELECT 'products', count(*) FROM shop.products
UNION ALL SELECT 'variants', count(*) FROM shop.product_variants
UNION ALL SELECT 'addons', count(*) FROM shop.addons
UNION ALL SELECT 'skus', count(*) FROM shop.skus
UNION ALL SELECT 'zones', count(*) FROM shop.delivery_zones
UNION ALL SELECT 'pincodes', count(*) FROM shop.delivery_pincodes
UNION ALL SELECT 'delivery slots', count(*) FROM shop.delivery_slots
UNION ALL SELECT 'date-specific slots', count(*) FROM shop.delivery_slot_instances
UNION ALL SELECT 'coupons', count(*) FROM shop.coupons
UNION ALL SELECT 'admins', count(*) FROM shop.admin_users
UNION ALL SELECT 'orders', count(*) FROM shop.orders;
SELECT sku_code, product_name, variant_label, unit_price, gst_rate, available_stock
FROM shop.catalog_variants ORDER BY product_id, sort_order;
SELECT p.pincode, p.locality, z.name AS zone_name, z.delivery_fee, z.same_day_cutoff
FROM shop.delivery_pincodes p JOIN shop.delivery_zones z ON z.id=p.zone_id
ORDER BY p.pincode;
COMMIT;
