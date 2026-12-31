-- Executed by psql AFTER schema.sql and seed.sql, in the dedicated database.
-- Set APP_DB_PASSWORD in the shell environment before running this file.
-- Docker Compose passes it from .env. Do not run in a shared cluster where
-- flower_app already exists; create a dedicated database/role instead.
\set ON_ERROR_STOP on
\getenv app_db_password APP_DB_PASSWORD

BEGIN;
CREATE ROLE flower_app LOGIN PASSWORD :'app_db_password'
  NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION;
ALTER ROLE flower_app SET search_path TO shop, pg_catalog, public;
ALTER ROLE flower_app SET timezone TO 'Asia/Kolkata';
REVOKE ALL ON SCHEMA shop FROM PUBLIC;
REVOKE CONNECT, TEMPORARY ON DATABASE flower_shop FROM PUBLIC;
GRANT CONNECT ON DATABASE flower_shop TO flower_app;
GRANT USAGE ON SCHEMA shop TO flower_app;
GRANT SELECT ON ALL TABLES IN SCHEMA shop TO flower_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA shop TO flower_app;

-- Catalog CRUD: use soft deactivation, never delete historical references.
GRANT INSERT, UPDATE ON shop.categories, shop.products,
  shop.product_variants, shop.addons,
  shop.delivery_zones, shop.delivery_pincodes, shop.delivery_slots,
  shop.zone_slots, shop.product_images, shop.product_addons TO flower_app;
GRANT DELETE ON shop.product_images, shop.product_addons TO flower_app;
GRANT INSERT (code,kind,discount_value,min_subtotal,max_discount,max_redemptions,
  starts_at,ends_at,is_active) ON shop.coupons TO flower_app;
GRANT UPDATE (code,kind,discount_value,min_subtotal,max_discount,max_redemptions,
  starts_at,ends_at,is_active) ON shop.coupons TO flower_app;
GRANT INSERT (code, kind, unit_price, gst_rate, stock_on_hand, is_active) ON shop.skus TO flower_app;
GRANT UPDATE (code, unit_price, gst_rate, stock_on_hand, is_active) ON shop.skus TO flower_app;
GRANT INSERT (zone_id,slot_id,delivery_date,start_time,end_time,capacity,is_active)
  ON shop.delivery_slot_instances TO flower_app;
GRANT UPDATE (capacity,is_active) ON shop.delivery_slot_instances TO flower_app;

-- Orders: snapshots are INSERT-only; only status may subsequently change.
GRANT INSERT ON shop.orders, shop.order_items, shop.order_item_addons TO flower_app;
GRANT UPDATE (status) ON shop.orders TO flower_app;
GRANT INSERT (order_id,sku_id,quantity) ON shop.stock_reservations TO flower_app;

-- Payment attempts are inserted pending, then transition under transaction locks.
GRANT INSERT (order_id,method,amount,idempotency_key) ON shop.payment_attempts TO flower_app;
GRANT UPDATE (status,failure_reason) ON shop.payment_attempts TO flower_app;
GRANT INSERT (event_id,payment_attempt_id,payload_hash,event_status)
  ON shop.payment_webhook_events TO flower_app;

GRANT INSERT, DELETE ON shop.admin_sessions TO flower_app;
-- Passwords can be rotated deliberately; user and session access stays server-side.
GRANT UPDATE (password_hash) ON shop.admin_users TO flower_app;

-- No direct write access to order_status_history or stock_reserved/booked_count.
COMMIT;
