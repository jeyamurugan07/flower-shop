-- Flower Shop sample data. Run once immediately after schema.sql.
-- Hyderabad is the fictional store's example service area. Fees, stock, GST
-- rates and coverage are illustrative configuration, not live commercial data.
BEGIN;
SET LOCAL search_path = shop, pg_catalog, public;

INSERT INTO categories(name, slug, description, sort_order) VALUES
 ('Bouquets','bouquets','Hand-tied fresh flowers for every occasion.',1),
 ('Garlands','garlands','Traditional fresh floral garlands.',2),
 ('Indoor Plants','indoor-plants','Beautiful greenery for homes and offices.',3),
 ('Gift Hampers','gift-hampers','Thoughtful curated flower and gift combinations.',4);

WITH entries(category_slug,name,slug,description,care,featured) AS (VALUES
 ('bouquets','Classic Red Roses','classic-red-roses',
  'Velvety red roses hand-tied with seasonal fillers and kraft wrapping.',
  'Trim stems and refresh vase water daily.',true),
 ('bouquets','Sunshine Mixed Bouquet','sunshine-mixed-bouquet',
  'Bright assorted seasonal yellow and white flowers, hand tied.',
  'Keep away from direct sunlight and replace water daily.',true),
 ('bouquets','Pink Lily Elegance','pink-lily-elegance',
  'Elegant pink lilies accented with greenery in pastel wrapping.',
  'Remove pollen carefully; keep lilies away from cats.',true),
 ('bouquets','White Orchid Grace','white-orchid-grace',
  'White dendrobium orchids presented in a simple premium wrap.',
  'Keep cool and refresh the water regularly.',false),
 ('garlands','Jasmine Floral Garland','jasmine-floral-garland',
  'Fragrant fresh jasmine garland for traditional occasions.',
  'Refrigerate lightly wrapped until use.',true),
 ('garlands','Marigold Festive Garland','marigold-festive-garland',
  'Fresh orange and yellow marigolds for celebrations and decor.',
  'Keep in a cool shaded place.',false),
 ('indoor-plants','Lucky Bamboo','lucky-bamboo',
  'A charming bamboo arrangement in a small decorative container.',
  'Place in indirect light; change water regularly.',true),
 ('indoor-plants','Peace Lily','peace-lily',
  'Lush foliage with graceful white blooms in a nursery pot.',
  'Water when the topsoil dries; keep away from pets.',false),
 ('gift-hampers','Rose and Chocolate Hamper','rose-chocolate-hamper',
  'Fresh red roses paired with a curated chocolate assortment.',
  'Keep flowers hydrated and chocolate in a cool place.',true),
 ('gift-hampers','Bloom and Wellness Hamper','bloom-wellness-hamper',
  'Seasonal blooms paired with a fragrant candle and herbal tea.',
  'Keep flowers in fresh water; follow candle safety instructions.',false)
)
INSERT INTO products(category_id,name,slug,description,care_instructions,is_featured)
SELECT c.id,e.name,e.slug,e.description,e.care,e.featured
FROM entries e JOIN categories c ON c.slug=e.category_slug;

-- Retail prices below are pre-GST INR. Tax rates are demo assumptions ONLY.
-- One SKU per variant and per add-on.
INSERT INTO skus(code,kind,unit_price,gst_rate,stock_on_hand) VALUES
 ('ROS-12','VARIANT',599.00,0,24),
 ('ROS-24','VARIANT',1099.00,0,12),
 ('MIX-10','VARIANT',749.00,0,20),
 ('MIX-20','VARIANT',1299.00,0,10),
 ('LILY-5','VARIANT',899.00,0,8),
 ('LILY-10','VARIANT',1599.00,0,5),
 ('ORC-6','VARIANT',1199.00,0,8),
 ('ORC-12','VARIANT',2199.00,0,4),
 ('JAS-100','VARIANT',249.00,0,30),
 ('JAS-200','VARIANT',449.00,0,18),
 ('MAR-100','VARIANT',199.00,0,40),
 ('MAR-200','VARIANT',349.00,0,22),
 ('BAM-2','VARIANT',499.00,0,15),
 ('BAM-3','VARIANT',799.00,0,8),
 ('LIL-S','VARIANT',649.00,0,15),
 ('LIL-M','VARIANT',999.00,0,6),
 ('HAM-ROS-S','VARIANT',1299.00,12,12),
 ('HAM-ROS-L','VARIANT',1999.00,12,6),
 ('HAM-WEL-S','VARIANT',1499.00,12,8),
 ('HAM-WEL-L','VARIANT',2299.00,12,4),
 ('ADD-CARD','ADDON',79.00,18,100),
 ('ADD-VASE','ADDON',399.00,18,25),
 ('ADD-CHOC','ADDON',249.00,18,40);

WITH entries(code,product_slug,label,size_label,stem_count,sort_order) AS (VALUES
 ('ROS-12','classic-red-roses','12 Red Roses','Regular',12,1),
 ('ROS-24','classic-red-roses','24 Red Roses','Grand',24,2),
 ('MIX-10','sunshine-mixed-bouquet','10 Seasonal Stems','Regular',10,1),
 ('MIX-20','sunshine-mixed-bouquet','20 Seasonal Stems','Grand',20,2),
 ('LILY-5','pink-lily-elegance','5 Lily Stems','Regular',5,1),
 ('LILY-10','pink-lily-elegance','10 Lily Stems','Grand',10,2),
 ('ORC-6','white-orchid-grace','6 Orchid Stems','Regular',6,1),
 ('ORC-12','white-orchid-grace','12 Orchid Stems','Grand',12,2),
 ('JAS-100','jasmine-floral-garland','1 metre','Regular',NULL,1),
 ('JAS-200','jasmine-floral-garland','2 metres','Long',NULL,2),
 ('MAR-100','marigold-festive-garland','1 metre','Regular',NULL,1),
 ('MAR-200','marigold-festive-garland','2 metres','Long',NULL,2),
 ('BAM-2','lucky-bamboo','2-layer bamboo','Small',NULL,1),
 ('BAM-3','lucky-bamboo','3-layer bamboo','Medium',NULL,2),
 ('LIL-S','peace-lily','4-inch pot','Small',NULL,1),
 ('LIL-M','peace-lily','6-inch pot','Medium',NULL,2),
 ('HAM-ROS-S','rose-chocolate-hamper','Classic hamper','Regular',6,1),
 ('HAM-ROS-L','rose-chocolate-hamper','Deluxe hamper','Grand',12,2),
 ('HAM-WEL-S','bloom-wellness-hamper','Classic hamper','Regular',NULL,1),
 ('HAM-WEL-L','bloom-wellness-hamper','Deluxe hamper','Grand',NULL,2)
)
INSERT INTO product_variants(sku_id,product_id,label,size_label,stem_count,sort_order)
SELECT s.id,p.id,e.label,e.size_label,e.stem_count,e.sort_order
FROM entries e JOIN skus s ON s.code=e.code
JOIN products p ON p.slug=e.product_slug;

INSERT INTO addons(sku_id,name,description)
SELECT s.id, a.name, a.description
FROM (VALUES
 ('ADD-CARD','Greeting Card','A printed card carrying your personal message.'),
 ('ADD-VASE','Glass Vase','A reusable clear glass vase.'),
 ('ADD-CHOC','Assorted Chocolates','A small box of assorted chocolates.')
) a(code,name,description) JOIN skus s ON s.code=a.code;

-- Card and chocolates on all products, vase only on bouquets.
INSERT INTO product_addons(product_id,addon_sku_id)
SELECT p.id,a.sku_id FROM products p
CROSS JOIN addons a JOIN skus s ON s.id=a.sku_id
JOIN categories c ON c.id=p.category_id
WHERE s.code IN ('ADD-CARD','ADD-CHOC')
   OR (s.code='ADD-VASE' AND c.slug='bouquets');

-- Image metadata is intentionally unseeded. Actual local files will be supplied
-- in the UI/image-storage phase; no fake paths or remote images are referenced.

INSERT INTO delivery_zones(name,delivery_fee,delivery_gst_rate,same_day_cutoff,max_advance_days) VALUES
 ('Hyderabad Central',49.00,0,'13:00',14),
 ('Hyderabad West',79.00,0,'12:00',14),
 ('Hyderabad Outer',119.00,0,'11:00',14);

INSERT INTO delivery_pincodes(pincode,zone_id,locality)
SELECT v.pincode,z.id,v.locality
FROM (VALUES
 ('500001','Hyderabad Central','Abids'),
 ('500034','Hyderabad Central','Banjara Hills'),
 ('500033','Hyderabad Central','Jubilee Hills'),
 ('500082','Hyderabad Central','Somajiguda'),
 ('500081','Hyderabad West','HITEC City'),
 ('500032','Hyderabad West','Gachibowli'),
 ('500084','Hyderabad West','Kondapur'),
 ('500072','Hyderabad Outer','Kukatpally'),
 ('500090','Hyderabad Outer','Nizampet')
) v(pincode,zone_name,locality)
JOIN delivery_zones z ON z.name=v.zone_name;

INSERT INTO delivery_slots(code,label,start_time,end_time) VALUES
 ('MORNING','09:00 AM – 12:00 PM','09:00','12:00'),
 ('AFTERNOON','12:00 PM – 03:00 PM','12:00','15:00'),
 ('EVENING','03:00 PM – 06:00 PM','15:00','18:00'),
 ('NIGHT','06:00 PM – 09:00 PM','18:00','21:00');

INSERT INTO zone_slots(zone_id,slot_id,default_capacity)
SELECT z.id,s.id,CASE z.name
  WHEN 'Hyderabad Central' THEN 12
  WHEN 'Hyderabad West' THEN 8
  ELSE 5 END
FROM delivery_zones z CROSS JOIN delivery_slots s;

-- Seed IST today plus the next 14 days. Phase 3 will provision future days lazily.
INSERT INTO delivery_slot_instances(zone_id,slot_id,delivery_date,start_time,end_time,capacity)
SELECT zs.zone_id,zs.slot_id,
       (clock_timestamp() AT TIME ZONE 'Asia/Kolkata')::date + d.n,
       s.start_time,s.end_time,zs.default_capacity
FROM zone_slots zs
JOIN delivery_slots s ON s.id=zs.slot_id
JOIN delivery_zones z ON z.id=zs.zone_id
CROSS JOIN LATERAL generate_series(0,z.max_advance_days::integer) d(n);

INSERT INTO coupons(code,kind,discount_value,min_subtotal,max_discount,max_redemptions,starts_at)
VALUES
 ('WELCOME10','PERCENT',10,499,200,100,now()),
 ('BLOOM100','FIXED',100,999,NULL,50,now());

-- Development-only account. Password is bcrypt hashed (cost 12), never stored
-- in plaintext in the database. Change this credential before any non-local use.
INSERT INTO admin_users(email,display_name,password_hash)
VALUES ('admin@flowershop.local','Florist Admin',
        public.crypt('Admin@Flower123!',public.gen_salt('bf',12)));

COMMIT;

