-- Flower Shop | Phase 2 | PostgreSQL 18
-- Run once in a newly created, dedicated flower_shop database as its owner.
BEGIN;

CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA public;
CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA public;
CREATE SCHEMA shop;
SET LOCAL search_path = shop, pg_catalog, public;

CREATE TYPE sku_kind AS ENUM ('VARIANT', 'ADDON');
CREATE TYPE coupon_kind AS ENUM ('FIXED', 'PERCENT');
CREATE TYPE order_status AS ENUM
  ('PLACED','CONFIRMED','PREPARING','PACKED','OUT_FOR_DELIVERY','DELIVERED','CANCELLED');
CREATE TYPE payment_method AS ENUM ('UPI','CARD','COD');
CREATE TYPE payment_status AS ENUM ('PENDING','SUCCEEDED','FAILED','EXPIRED');
CREATE TYPE reservation_status AS ENUM ('HELD','CONSUMED','RELEASED');

-- Every business timestamp is timestamptz; delivery calendar dates/times are IST.
CREATE TABLE categories (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name text NOT NULL CHECK (btrim(name) <> ''),
  slug text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  description text NOT NULL DEFAULT '',
  sort_order integer NOT NULL DEFAULT 0 CHECK (sort_order >= 0),
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE products (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  category_id bigint NOT NULL REFERENCES categories(id),
  name text NOT NULL CHECK (btrim(name) <> ''),
  slug text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  description text NOT NULL,
  care_instructions text NOT NULL DEFAULT '',
  is_featured boolean NOT NULL DEFAULT false,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX products_category_idx ON products(category_id);
CREATE INDEX products_featured_idx ON products(id) WHERE is_active AND is_featured;
CREATE INDEX products_name_idx ON products(lower(name));
-- The catalog search query uses (name || ' ' || description) ILIKE $1.
CREATE INDEX products_search_idx ON products USING gin ((name || ' ' || description) gin_trgm_ops);

CREATE TABLE product_images (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  product_id bigint NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  -- Storage-relative object key, e.g. products/rose-12.webp, not an absolute URL.
  object_key text NOT NULL CHECK (
    object_key ~ '^[a-zA-Z0-9_-]+(/[a-zA-Z0-9_.-]+)+$'
    AND object_key !~ '(^|/)\.\.?(/|$)'
  ),
  alt_text text NOT NULL DEFAULT '',
  sort_order integer NOT NULL DEFAULT 0 CHECK (sort_order >= 0),
  UNIQUE(product_id, object_key),
  UNIQUE(product_id, sort_order)
);

-- A unified SKU supertype centralizes price and stock for variants AND add-ons.
-- Prices are INR excluding GST; all amounts use exact decimal arithmetic.
CREATE TABLE skus (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  code text NOT NULL UNIQUE CHECK (code ~ '^[A-Z0-9]+(-[A-Z0-9]+)*$'),
  kind sku_kind NOT NULL,
  unit_price numeric(10,2) NOT NULL CHECK (unit_price BETWEEN 0 AND 99999999.99),
  gst_rate numeric(5,2) NOT NULL DEFAULT 0 CHECK (gst_rate BETWEEN 0 AND 100),
  stock_on_hand integer NOT NULL DEFAULT 0 CHECK (stock_on_hand >= 0),
  stock_reserved integer NOT NULL DEFAULT 0 CHECK (stock_reserved >= 0),
  available_stock integer GENERATED ALWAYS AS (stock_on_hand - stock_reserved) STORED,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT sku_stock_balance CHECK (stock_reserved <= stock_on_hand),
  UNIQUE(id, kind)
);
CREATE INDEX skus_active_price_idx ON skus(unit_price) WHERE is_active;

CREATE TABLE product_variants (
  sku_id bigint PRIMARY KEY,
  kind sku_kind GENERATED ALWAYS AS ('VARIANT'::sku_kind) STORED,
  product_id bigint NOT NULL REFERENCES products(id),
  label text NOT NULL CHECK (btrim(label) <> ''),
  size_label text NOT NULL,
  stem_count integer CHECK (stem_count > 0),
  sort_order integer NOT NULL DEFAULT 0 CHECK (sort_order >= 0),
  FOREIGN KEY(sku_id, kind) REFERENCES skus(id, kind),
  UNIQUE(product_id, label)
);

CREATE TABLE addons (
  sku_id bigint PRIMARY KEY,
  kind sku_kind GENERATED ALWAYS AS ('ADDON'::sku_kind) STORED,
  name text NOT NULL UNIQUE CHECK (btrim(name) <> ''),
  description text NOT NULL DEFAULT '',
  FOREIGN KEY(sku_id, kind) REFERENCES skus(id, kind)
);

CREATE TABLE product_addons (
  product_id bigint NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  addon_sku_id bigint NOT NULL REFERENCES addons(sku_id),
  PRIMARY KEY(product_id, addon_sku_id)
);
CREATE INDEX product_addons_addon_idx ON product_addons(addon_sku_id);

-- A pincode belongs to exactly one current service zone.
CREATE TABLE delivery_zones (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name text NOT NULL UNIQUE,
  delivery_fee numeric(10,2) NOT NULL CHECK (delivery_fee BETWEEN 0 AND 99999999.99),
  delivery_gst_rate numeric(5,2) NOT NULL DEFAULT 0 CHECK (delivery_gst_rate BETWEEN 0 AND 100),
  same_day_cutoff time NOT NULL DEFAULT '12:00',
  max_advance_days smallint NOT NULL DEFAULT 14 CHECK (max_advance_days BETWEEN 1 AND 60),
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE delivery_pincodes (
  pincode varchar(6) PRIMARY KEY CHECK (pincode ~ '^[1-9][0-9]{5}$'),
  zone_id bigint NOT NULL REFERENCES delivery_zones(id),
  locality text NOT NULL,
  is_active boolean NOT NULL DEFAULT true
);
CREATE INDEX delivery_pincodes_zone_idx ON delivery_pincodes(zone_id);

CREATE TABLE delivery_slots (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  code text NOT NULL UNIQUE,
  label text NOT NULL,
  start_time time NOT NULL CHECK (start_time < time '24:00'),
  end_time time NOT NULL,
  is_active boolean NOT NULL DEFAULT true,
  CHECK (start_time < end_time),
  UNIQUE(start_time, end_time)
);

-- Default slot capacity can differ per zone.
CREATE TABLE zone_slots (
  zone_id bigint NOT NULL REFERENCES delivery_zones(id),
  slot_id bigint NOT NULL REFERENCES delivery_slots(id),
  default_capacity integer NOT NULL CHECK (default_capacity > 0),
  is_active boolean NOT NULL DEFAULT true,
  PRIMARY KEY(zone_id, slot_id)
);
CREATE INDEX zone_slots_slot_idx ON zone_slots(slot_id);

-- Date-specific capacity; times are immutable historical snapshots.
-- Future instances can be created lazily using INSERT ... ON CONFLICT DO NOTHING.
CREATE TABLE delivery_slot_instances (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  zone_id bigint NOT NULL,
  slot_id bigint NOT NULL,
  delivery_date date NOT NULL,
  start_time time NOT NULL,
  end_time time NOT NULL,
  capacity integer NOT NULL CHECK (capacity > 0),
  booked_count integer NOT NULL DEFAULT 0 CHECK (booked_count >= 0),
  is_active boolean NOT NULL DEFAULT true,
  FOREIGN KEY(zone_id, slot_id) REFERENCES zone_slots(zone_id, slot_id),
  UNIQUE(zone_id, slot_id, delivery_date),
  CHECK (start_time < end_time),
  CHECK (booked_count <= capacity)
);
CREATE INDEX slot_instances_date_idx ON delivery_slot_instances(delivery_date, zone_id, start_time);

CREATE TABLE coupons (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  code text NOT NULL UNIQUE CHECK (code ~ '^[A-Z0-9][A-Z0-9_-]{1,29}$'),
  kind coupon_kind NOT NULL,
  discount_value numeric(10,2) NOT NULL CHECK (discount_value > 0 AND discount_value <= 99999999.99),
  min_subtotal numeric(10,2) NOT NULL DEFAULT 0 CHECK (min_subtotal BETWEEN 0 AND 99999999.99),
  max_discount numeric(10,2) CHECK (max_discount > 0 AND max_discount <= 99999999.99),
  max_redemptions integer CHECK (max_redemptions > 0),
  redeemed_count integer NOT NULL DEFAULT 0 CHECK (redeemed_count >= 0),
  CHECK (max_redemptions IS NULL OR redeemed_count <= max_redemptions),
  starts_at timestamptz NOT NULL DEFAULT now(),
  ends_at timestamptz,
  is_active boolean NOT NULL DEFAULT true,
  CHECK (kind <> 'PERCENT' OR discount_value <= 100),
  CHECK (ends_at IS NULL OR ends_at > starts_at)
);

CREATE TABLE admin_users (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  email text NOT NULL UNIQUE CHECK (email = lower(btrim(email)) AND position('@' in email) > 1),
  display_name text NOT NULL CHECK (btrim(display_name) <> ''),
  password_hash text NOT NULL,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Only token digests are persisted. The raw token belongs solely in a cookie.
CREATE TABLE admin_sessions (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  admin_id bigint NOT NULL REFERENCES admin_users(id) ON DELETE CASCADE,
  token_hash varchar(64) NOT NULL UNIQUE CHECK (token_hash ~ '^[a-f0-9]{64}$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  CHECK (expires_at > created_at)
);
CREATE INDEX admin_sessions_admin_idx ON admin_sessions(admin_id);
CREATE INDEX admin_sessions_expiry_idx ON admin_sessions(expires_at);

-- Guest customer and delivery details are historical facts of each order.
-- No payment card data, PIN, OTP or real UPI credentials are stored.
CREATE TABLE orders (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tracking_token uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
  checkout_idempotency_key uuid NOT NULL UNIQUE,
  checkout_request_hash varchar(64) NOT NULL CHECK (checkout_request_hash ~ '^[a-f0-9]{64}$'),
  status order_status NOT NULL DEFAULT 'PLACED',
  customer_name text NOT NULL CHECK (length(btrim(customer_name)) BETWEEN 1 AND 150),
  customer_phone varchar(10) NOT NULL CHECK (customer_phone ~ '^[6-9][0-9]{9}$'),
  customer_email text CHECK (customer_email IS NULL OR position('@' in customer_email) > 1),
  recipient_name text NOT NULL CHECK (length(btrim(recipient_name)) BETWEEN 1 AND 150),
  recipient_phone varchar(10) NOT NULL CHECK (recipient_phone ~ '^[6-9][0-9]{9}$'),
  address_line1 text NOT NULL CHECK (btrim(address_line1) <> ''),
  address_line2 text,
  landmark text,
  city text NOT NULL CHECK (btrim(city) <> ''),
  state text NOT NULL CHECK (btrim(state) <> ''),
  pincode varchar(6) NOT NULL CHECK (pincode ~ '^[1-9][0-9]{5}$'),
  delivery_slot_instance_id bigint NOT NULL REFERENCES delivery_slot_instances(id),
  delivery_instructions text CHECK (length(delivery_instructions) <= 500),
  coupon_id bigint REFERENCES coupons(id),
  coupon_code text,
  currency varchar(3) NOT NULL DEFAULT 'INR' CHECK (currency = 'INR'),
  subtotal numeric(10,2) NOT NULL CHECK (subtotal BETWEEN 0 AND 99999999.99),
  discount_amount numeric(10,2) NOT NULL DEFAULT 0 CHECK (discount_amount BETWEEN 0 AND 99999999.99),
  items_gst_amount numeric(10,2) NOT NULL DEFAULT 0 CHECK (items_gst_amount BETWEEN 0 AND 99999999.99),
  delivery_fee numeric(10,2) NOT NULL CHECK (delivery_fee BETWEEN 0 AND 99999999.99),
  delivery_gst_rate numeric(5,2) NOT NULL CHECK (delivery_gst_rate BETWEEN 0 AND 100),
  delivery_gst_amount numeric(10,2) GENERATED ALWAYS AS
    (round(delivery_fee * delivery_gst_rate / 100, 2)) STORED,
  total_amount numeric(10,2) GENERATED ALWAYS AS
    (subtotal - discount_amount + items_gst_amount + delivery_fee
      + round(delivery_fee * delivery_gst_rate / 100, 2)) STORED,
  payment_method payment_method NOT NULL,
  payment_expires_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (discount_amount <= subtotal),
  CHECK ((coupon_id IS NULL) = (coupon_code IS NULL)),
  CHECK (discount_amount = 0 OR coupon_id IS NOT NULL),
  CHECK ((payment_method = 'COD' AND payment_expires_at IS NULL)
      OR (payment_method <> 'COD' AND payment_expires_at > created_at
          AND payment_expires_at IS NOT NULL)),
  UNIQUE(id, payment_method, total_amount)
);
CREATE INDEX orders_slot_status_idx ON orders(delivery_slot_instance_id, status, created_at);
CREATE INDEX orders_phone_idx ON orders(customer_phone, created_at DESC);
CREATE INDEX orders_coupon_idx ON orders(coupon_id) WHERE coupon_id IS NOT NULL;
CREATE INDEX orders_pending_expiry_idx ON orders(payment_expires_at)
  WHERE status = 'PLACED' AND payment_method <> 'COD';

-- Names, quantities, GST rates and prices are immutable order-time snapshots.
-- GST is rounded per discounted line; Phase 3 apportions coupon discount to lines.
CREATE TABLE order_items (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  order_id bigint NOT NULL REFERENCES orders(id),
  variant_sku_id bigint NOT NULL REFERENCES product_variants(sku_id),
  product_name text NOT NULL,
  variant_label text NOT NULL,
  sku_code text NOT NULL,
  quantity integer NOT NULL CHECK (quantity BETWEEN 1 AND 100),
  unit_price numeric(10,2) NOT NULL CHECK (unit_price BETWEEN 0 AND 99999999.99),
  discount_amount numeric(10,2) NOT NULL DEFAULT 0 CHECK (discount_amount BETWEEN 0 AND 99999999.99),
  gst_rate numeric(5,2) NOT NULL CHECK (gst_rate BETWEEN 0 AND 100),
  gift_message text CHECK (length(gift_message) <= 500),
  line_subtotal numeric(10,2) GENERATED ALWAYS AS (quantity * unit_price) STORED,
  gst_amount numeric(10,2) GENERATED ALWAYS AS
    (round((quantity * unit_price - discount_amount) * gst_rate / 100, 2)) STORED,
  CHECK (discount_amount <= quantity * unit_price)
);
CREATE INDEX order_items_order_idx ON order_items(order_id);
CREATE INDEX order_items_variant_idx ON order_items(variant_sku_id);

CREATE TABLE order_item_addons (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  order_item_id bigint NOT NULL REFERENCES order_items(id),
  addon_sku_id bigint NOT NULL REFERENCES addons(sku_id),
  addon_name text NOT NULL,
  sku_code text NOT NULL,
  -- Total add-on units on this line, not quantity per parent bouquet.
  quantity integer NOT NULL CHECK (quantity BETWEEN 1 AND 1000),
  unit_price numeric(10,2) NOT NULL CHECK (unit_price BETWEEN 0 AND 99999999.99),
  discount_amount numeric(10,2) NOT NULL DEFAULT 0 CHECK (discount_amount BETWEEN 0 AND 99999999.99),
  gst_rate numeric(5,2) NOT NULL CHECK (gst_rate BETWEEN 0 AND 100),
  line_subtotal numeric(10,2) GENERATED ALWAYS AS (quantity * unit_price) STORED,
  gst_amount numeric(10,2) GENERATED ALWAYS AS
    (round((quantity * unit_price - discount_amount) * gst_rate / 100, 2)) STORED,
  CHECK (discount_amount <= quantity * unit_price),
  UNIQUE(order_item_id, addon_sku_id)
);
CREATE INDEX order_item_addons_sku_idx ON order_item_addons(addon_sku_id);

CREATE TABLE stock_reservations (
  order_id bigint NOT NULL REFERENCES orders(id),
  sku_id bigint NOT NULL REFERENCES skus(id),
  quantity integer NOT NULL CHECK (quantity > 0),
  status reservation_status NOT NULL DEFAULT 'HELD',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(order_id, sku_id)
);
CREATE INDEX stock_reservations_sku_idx ON stock_reservations(sku_id, status);

CREATE TABLE order_status_history (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  order_id bigint NOT NULL REFERENCES orders(id),
  old_status order_status,
  new_status order_status NOT NULL,
  changed_by text NOT NULL CHECK (btrim(changed_by) <> ''),
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (old_status IS DISTINCT FROM new_status)
);
CREATE INDEX history_order_time_idx ON order_status_history(order_id, created_at, id);

CREATE TABLE payment_attempts (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  order_id bigint NOT NULL,
  method payment_method NOT NULL,
  amount numeric(10,2) NOT NULL CHECK (amount BETWEEN 0 AND 99999999.99),
  status payment_status NOT NULL DEFAULT 'PENDING',
  idempotency_key uuid NOT NULL UNIQUE,
  provider_reference uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
  failure_reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY(order_id, method, amount)
    REFERENCES orders(id, payment_method, total_amount),
  CHECK (status = 'FAILED' OR failure_reason IS NULL)
);
CREATE INDEX payment_attempts_order_idx ON payment_attempts(order_id, created_at DESC);
-- The same order can have several failed attempts, but only one successful attempt.
CREATE UNIQUE INDEX payment_one_success_idx ON payment_attempts(order_id)
  WHERE status = 'SUCCEEDED';
CREATE UNIQUE INDEX payment_one_pending_idx ON payment_attempts(order_id)
  WHERE status = 'PENDING';

CREATE TABLE payment_webhook_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  event_id uuid NOT NULL UNIQUE,
  payment_attempt_id bigint NOT NULL REFERENCES payment_attempts(id),
  payload_hash varchar(64) NOT NULL CHECK (payload_hash ~ '^[a-f0-9]{64}$'),
  event_status payment_status NOT NULL CHECK (event_status <> 'PENDING'),
  received_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX webhook_attempt_idx ON payment_webhook_events(payment_attempt_id);

-- Generic updated_at trigger.
CREATE FUNCTION touch_updated_at() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, shop, pg_temp AS $$
BEGIN
  NEW.updated_at := clock_timestamp();
  RETURN NEW;
END;
$$;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['categories','products','skus','delivery_zones',
    'admin_users','orders','stock_reservations','payment_attempts']
  LOOP
    EXECUTE format('CREATE TRIGGER touch_updated_at BEFORE UPDATE ON shop.%I
      FOR EACH ROW EXECUTE FUNCTION shop.touch_updated_at()', t);
  END LOOP;
END;
$$;

-- Prevent invalid or past delivery bookings and reserve exactly one capacity unit.
-- AFTER INSERT deliberately avoids side effects when INSERT ... ON CONFLICT loses.
CREATE FUNCTION book_delivery_slot() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, shop, pg_temp AS $$
DECLARE
  cfg record;
  ist_now timestamp;
  c coupons%ROWTYPE;
  expected_discount numeric(10,2);
BEGIN
  IF NEW.status <> 'PLACED' THEN
    RAISE EXCEPTION 'New orders must start as PLACED' USING ERRCODE = '23514';
  END IF;

  -- Lock authoritative slot and configuration; price/cutoff changes cannot
  -- interleave between validation and commit.
  SELECT i.delivery_date, i.start_time, z.same_day_cutoff, z.max_advance_days,
         z.delivery_fee, z.delivery_gst_rate
  INTO cfg
  FROM delivery_slot_instances i
  JOIN zone_slots zs ON (zs.zone_id, zs.slot_id) = (i.zone_id, i.slot_id)
  JOIN delivery_zones z ON z.id = i.zone_id
  JOIN delivery_slots s ON s.id = i.slot_id
  JOIN delivery_pincodes p ON p.zone_id = z.id AND p.pincode = NEW.pincode
  WHERE i.id = NEW.delivery_slot_instance_id
    AND i.is_active AND zs.is_active AND z.is_active AND s.is_active AND p.is_active
  FOR UPDATE OF i
  FOR SHARE OF zs, z, s, p;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Unsupported pincode or unavailable delivery slot' USING ERRCODE = '23514';
  END IF;
  ist_now := clock_timestamp() AT TIME ZONE 'Asia/Kolkata';
  IF cfg.delivery_date < ist_now::date
     OR cfg.delivery_date > ist_now::date + cfg.max_advance_days
     OR (cfg.delivery_date = ist_now::date AND (
          ist_now::time >= cfg.same_day_cutoff OR ist_now::time >= cfg.start_time
        ))
  THEN
    RAISE EXCEPTION 'Delivery date or same-day cutoff is invalid' USING ERRCODE = '23514';
  END IF;
  IF NEW.delivery_fee <> cfg.delivery_fee OR NEW.delivery_gst_rate <> cfg.delivery_gst_rate THEN
    RAISE EXCEPTION 'Delivery pricing changed; recalculate checkout' USING ERRCODE = '23514';
  END IF;

  UPDATE delivery_slot_instances
  SET booked_count = booked_count + 1
  WHERE id = NEW.delivery_slot_instance_id AND booked_count < capacity;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Delivery slot is full' USING ERRCODE = '23514';
  END IF;

  -- Coupon capacity is guarded under the same transaction, after the slot lock.
  IF NEW.coupon_id IS NOT NULL THEN
    SELECT * INTO c FROM coupons WHERE id = NEW.coupon_id FOR UPDATE;
    IF NOT FOUND OR NOT c.is_active OR c.code <> NEW.coupon_code
       OR c.starts_at > clock_timestamp()
       OR (c.ends_at IS NOT NULL AND c.ends_at <= clock_timestamp())
       OR NEW.subtotal < c.min_subtotal THEN
      RAISE EXCEPTION 'Coupon is invalid or expired' USING ERRCODE = '23514';
    END IF;
    expected_discount := least(
      NEW.subtotal,
      CASE WHEN c.kind = 'FIXED' THEN c.discount_value
           ELSE round(NEW.subtotal * c.discount_value / 100, 2) END,
      COALESCE(c.max_discount, NEW.subtotal)
    );
    IF NEW.discount_amount <> expected_discount THEN
      RAISE EXCEPTION 'Coupon discount has changed' USING ERRCODE = '23514';
    END IF;
    UPDATE coupons SET redeemed_count = redeemed_count + 1
    WHERE id = c.id AND (max_redemptions IS NULL OR redeemed_count < max_redemptions);
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Coupon redemption limit reached' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER orders_book_delivery AFTER INSERT ON orders
  FOR EACH ROW EXECUTE FUNCTION book_delivery_slot();

-- Each reservation atomically alters its SKU balance. PostgreSQL row locks make
-- competing reservations for the last unit mutually exclusive.
CREATE FUNCTION apply_stock_reservation() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, shop, pg_temp AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'HELD' THEN
      RAISE EXCEPTION 'New stock reservation must be HELD' USING ERRCODE = '23514';
    END IF;
    UPDATE skus
    SET stock_reserved = stock_reserved + NEW.quantity
    WHERE id = NEW.sku_id AND is_active AND available_stock >= NEW.quantity;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Insufficient available inventory for SKU %', NEW.sku_id
        USING ERRCODE = '23514';
    END IF;
  ELSE
    IF ROW(OLD.order_id, OLD.sku_id, OLD.quantity, OLD.created_at)
       IS DISTINCT FROM ROW(NEW.order_id, NEW.sku_id, NEW.quantity, NEW.created_at) THEN
      RAISE EXCEPTION 'Reservation identity and quantity are immutable' USING ERRCODE = '23514';
    END IF;
    IF OLD.status = NEW.status THEN RETURN NEW; END IF;
    IF OLD.status <> 'HELD' OR NEW.status NOT IN ('CONSUMED','RELEASED') THEN
      RAISE EXCEPTION 'Invalid stock reservation transition' USING ERRCODE = '23514';
    END IF;
    UPDATE skus
    SET stock_reserved = stock_reserved - OLD.quantity,
        stock_on_hand = stock_on_hand
          - CASE WHEN NEW.status = 'CONSUMED' THEN OLD.quantity ELSE 0 END
    WHERE id = OLD.sku_id AND stock_reserved >= OLD.quantity;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Stock balance is inconsistent' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER reservations_apply AFTER INSERT OR UPDATE ON stock_reservations
  FOR EACH ROW EXECUTE FUNCTION apply_stock_reservation();

CREATE FUNCTION validate_addon_selection() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, shop, pg_temp AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM order_items oi
    JOIN product_variants pv ON pv.sku_id = oi.variant_sku_id
    JOIN product_addons pa ON pa.product_id = pv.product_id
    WHERE oi.id = NEW.order_item_id AND pa.addon_sku_id = NEW.addon_sku_id
  ) THEN
    RAISE EXCEPTION 'Add-on not offered for this product' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER check_order_addon BEFORE INSERT ON order_item_addons
  FOR EACH ROW EXECUTE FUNCTION validate_addon_selection();

-- Status permissions are enforced independently of the UI.
CREATE FUNCTION guard_order_status() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, shop, pg_temp AS $$
BEGIN
  IF OLD.status = NEW.status THEN RETURN NEW; END IF;
  IF NOT (
    (OLD.status = 'PLACED' AND NEW.status IN ('CONFIRMED','CANCELLED'))
    OR (OLD.status = 'CONFIRMED' AND NEW.status IN ('PREPARING','CANCELLED'))
    OR (OLD.status = 'PREPARING' AND NEW.status = 'PACKED')
    OR (OLD.status = 'PACKED' AND NEW.status = 'OUT_FOR_DELIVERY')
    OR (OLD.status = 'OUT_FOR_DELIVERY' AND NEW.status = 'DELIVERED')
  ) THEN
    RAISE EXCEPTION 'Invalid order status transition: % -> %', OLD.status, NEW.status
      USING ERRCODE = '23514';
  END IF;

  IF NEW.status = 'CONFIRMED' AND NEW.payment_method <> 'COD' AND NOT EXISTS (
    SELECT 1 FROM payment_attempts WHERE order_id = NEW.id AND status = 'SUCCEEDED'
  ) THEN
    RAISE EXCEPTION 'Online payment must succeed before confirmation' USING ERRCODE = '23514';
  END IF;
  -- Cash collection is recorded before the final status transition.
  IF NEW.status = 'DELIVERED' AND NOT EXISTS (
    SELECT 1 FROM payment_attempts WHERE order_id = NEW.id AND status = 'SUCCEEDED'
  ) THEN
    RAISE EXCEPTION 'Payment must be recorded before delivery completion' USING ERRCODE = '23514';
  END IF;
  -- Paid online orders require a refund workflow, deliberately not implemented
  -- by this simulator. Do not cancel a paid order and silently lose its payment.
  IF NEW.status = 'CANCELLED' AND EXISTS (
    SELECT 1 FROM payment_attempts WHERE order_id = NEW.id AND status = 'SUCCEEDED'
  ) THEN
    RAISE EXCEPTION 'Paid order cannot be cancelled without a refund workflow' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER orders_guard_status BEFORE UPDATE OF status ON orders
  FOR EACH ROW EXECUTE FUNCTION guard_order_status();

-- Audit initial placement and all real transitions; actor is transaction-local.
-- SECURITY DEFINER allows trigger inserts without giving app history-write access.
CREATE FUNCTION apply_order_transition() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, shop, pg_temp AS $$
DECLARE
  previous_status order_status;
  r record;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF OLD.status = NEW.status THEN RETURN NEW; END IF;
    previous_status := OLD.status;

    -- Match checkout resource order: slot, coupon, then SKUs in ascending ID.
    IF NEW.status = 'CANCELLED' THEN
      UPDATE delivery_slot_instances
      SET booked_count = booked_count - 1
      WHERE id = NEW.delivery_slot_instance_id AND booked_count > 0;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'Delivery capacity counter is inconsistent' USING ERRCODE = '23514';
      END IF;
      IF NEW.coupon_id IS NOT NULL THEN
        UPDATE coupons SET redeemed_count = redeemed_count - 1
        WHERE id = NEW.coupon_id AND redeemed_count > 0;
        IF NOT FOUND THEN
          RAISE EXCEPTION 'Coupon counter is inconsistent' USING ERRCODE = '23514';
        END IF;
      END IF;
    END IF;

    IF NEW.status IN ('PREPARING','CANCELLED') THEN
      FOR r IN SELECT sku_id FROM stock_reservations
        WHERE order_id = NEW.id AND status = 'HELD' ORDER BY sku_id
      LOOP
        UPDATE stock_reservations
        SET status = CASE WHEN NEW.status = 'PREPARING'
                          THEN 'CONSUMED'::reservation_status
                          ELSE 'RELEASED'::reservation_status END
        WHERE order_id = NEW.id AND sku_id = r.sku_id AND status = 'HELD';
      END LOOP;
    END IF;
    IF NEW.status = 'CANCELLED' THEN
      UPDATE payment_attempts SET status = 'EXPIRED'
      WHERE order_id = NEW.id AND status = 'PENDING';
    END IF;
  END IF;
  INSERT INTO order_status_history(order_id, old_status, new_status, changed_by)
  VALUES (NEW.id, previous_status, NEW.status,
    COALESCE(NULLIF(btrim(current_setting('shop.actor', true)), ''), 'SYSTEM'));
  RETURN NEW;
END;
$$;
CREATE TRIGGER orders_apply_transition AFTER INSERT OR UPDATE OF status ON orders
  FOR EACH ROW EXECUTE FUNCTION apply_order_transition();

-- Update payment under order lock in Phase 4, then update order in same transaction.
-- This DB guard also rejects success against cancelled/expired online orders.
CREATE FUNCTION guard_payment_attempt() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, shop, pg_temp AS $$
DECLARE o record;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'PENDING' THEN
      RAISE EXCEPTION 'New payment attempts must start PENDING' USING ERRCODE = '23514';
    END IF;
  ELSE
    IF ROW(OLD.order_id, OLD.method, OLD.amount, OLD.idempotency_key, OLD.provider_reference, OLD.created_at)
       IS DISTINCT FROM
       ROW(NEW.order_id, NEW.method, NEW.amount, NEW.idempotency_key, NEW.provider_reference, NEW.created_at)
    THEN
      RAISE EXCEPTION 'Payment identity and amount are immutable' USING ERRCODE = '23514';
    END IF;
    IF OLD.status = NEW.status THEN RETURN NEW; END IF;
    IF OLD.status <> 'PENDING' THEN
      RAISE EXCEPTION 'Terminal payment attempts are immutable' USING ERRCODE = '23514';
    END IF;
  END IF;
  SELECT status, payment_expires_at INTO o FROM orders WHERE id = NEW.order_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Payment order does not exist' USING ERRCODE = '23503';
  END IF;
  IF NEW.status IN ('PENDING','SUCCEEDED') AND o.status = 'CANCELLED' THEN
    RAISE EXCEPTION 'Cancelled order cannot accept payment' USING ERRCODE = '23514';
  END IF;
  IF NEW.method <> 'COD' AND NEW.status IN ('PENDING','SUCCEEDED')
     AND (o.status <> 'PLACED' OR clock_timestamp() >= o.payment_expires_at)
  THEN
    RAISE EXCEPTION 'Online payment window is closed' USING ERRCODE = '23514';
  END IF;
  IF NEW.method = 'COD' AND NEW.status = 'SUCCEEDED' AND o.status <> 'OUT_FOR_DELIVERY' THEN
    RAISE EXCEPTION 'COD can be collected only when out for delivery' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER payments_guard BEFORE INSERT OR UPDATE ON payment_attempts
  FOR EACH ROW EXECUTE FUNCTION guard_payment_attempt();

-- Deferred integrity: a committed order must have at least one item, matching
-- financial totals and exactly one reservation per ordered SKU, including add-ons.
-- All checkout inserts must therefore occur in ONE explicit transaction.
CREATE FUNCTION assert_order_integrity() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, shop, pg_temp AS $$
DECLARE
  oid bigint;
  o orders%ROWTYPE;
  totals record;
  expected reservation_status;
BEGIN
  CASE TG_TABLE_NAME
    WHEN 'orders' THEN oid := NEW.id;
    WHEN 'order_items' THEN oid := NEW.order_id;
    WHEN 'order_item_addons' THEN
      SELECT order_id INTO oid FROM order_items WHERE id = NEW.order_item_id;
    WHEN 'stock_reservations' THEN oid := NEW.order_id;
  END CASE;

  SELECT * INTO STRICT o FROM orders WHERE id = oid;
  IF NOT EXISTS (SELECT 1 FROM payment_attempts WHERE order_id = oid) THEN
    RAISE EXCEPTION 'Order % has no payment attempt', oid USING ERRCODE = '23514';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM order_items WHERE order_id = oid) THEN
    RAISE EXCEPTION 'Order % has no items', oid USING ERRCODE = '23514';
  END IF;

  SELECT sum(line_subtotal) AS subtotal, sum(discount_amount) AS discount,
         sum(gst_amount) AS gst
  INTO totals
  FROM (
    SELECT line_subtotal, discount_amount, gst_amount
    FROM order_items WHERE order_id = oid
    UNION ALL
    SELECT a.line_subtotal, a.discount_amount, a.gst_amount
    FROM order_item_addons a JOIN order_items i ON i.id = a.order_item_id
    WHERE i.order_id = oid
  ) lines;
  IF ROW(o.subtotal, o.discount_amount, o.items_gst_amount)
       IS DISTINCT FROM ROW(totals.subtotal, totals.discount, totals.gst) THEN
    RAISE EXCEPTION 'Order % totals do not match item snapshots', oid USING ERRCODE = '23514';
  END IF;

  expected := CASE
    WHEN o.status IN ('PLACED','CONFIRMED') THEN 'HELD'::reservation_status
    WHEN o.status = 'CANCELLED' THEN 'RELEASED'::reservation_status
    ELSE 'CONSUMED'::reservation_status
  END;
  IF EXISTS (
    WITH required AS (
      SELECT sku_id, sum(quantity) AS quantity FROM (
        SELECT variant_sku_id AS sku_id, quantity FROM order_items WHERE order_id = oid
        UNION ALL
        SELECT a.addon_sku_id, a.quantity
        FROM order_item_addons a JOIN order_items i ON i.id = a.order_item_id
        WHERE i.order_id = oid
      ) quantities GROUP BY sku_id
    ), actual AS (
      SELECT sku_id, quantity, status FROM stock_reservations WHERE order_id = oid
    )
    SELECT 1 FROM required r FULL JOIN actual a USING(sku_id)
    WHERE r.quantity IS DISTINCT FROM a.quantity OR a.status IS DISTINCT FROM expected
  ) THEN
    RAISE EXCEPTION 'Order % reservations do not match item quantities/status', oid
      USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END;
$$;

CREATE CONSTRAINT TRIGGER check_order_integrity_header
AFTER INSERT OR UPDATE ON orders DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION assert_order_integrity();
CREATE CONSTRAINT TRIGGER check_order_integrity_item
AFTER INSERT ON order_items DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION assert_order_integrity();
CREATE CONSTRAINT TRIGGER check_order_integrity_addon
AFTER INSERT ON order_item_addons DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION assert_order_integrity();
CREATE CONSTRAINT TRIGGER check_order_integrity_reservation
AFTER INSERT OR UPDATE ON stock_reservations DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION assert_order_integrity();

-- A view for catalog/product detail; the API must also check category activity.
CREATE VIEW catalog_variants AS
SELECT p.id AS product_id, p.category_id, p.slug, p.name AS product_name,
       p.is_featured, v.sku_id, s.code AS sku_code, v.label AS variant_label,
       v.size_label, v.stem_count, v.sort_order,
       s.unit_price, s.gst_rate, s.available_stock
FROM products p
JOIN categories c ON c.id = p.category_id
JOIN product_variants v ON v.product_id = p.id
JOIN skus s ON s.id = v.sku_id
WHERE p.is_active AND c.is_active AND s.is_active;

-- Functions are for triggers; do not expose them to arbitrary PUBLIC callers.
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA shop FROM PUBLIC;

COMMIT;
