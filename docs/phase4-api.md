# Phase 4 API reference — Flower Shop (local development)

Base URL: http://localhost:3000 (must match APP_URL). All routes use the Node.js
runtime and no-cache responses. JSON result envelopes:

```json
{"ok":true,"data":{}}
```

```json
{"ok":false,"error":{"code":"PRICE_CHANGED","message":"Order total changed; refresh and confirm the current quote."}}
```

IDs are decimal **strings** (unless UUID identifiers); INR amounts and GST
rates are decimal strings with exactly two fractional digits, not JSON numbers.
Mutations with JSON bodies require Content-Type: application/json. Browser
mutations reject foreign Origin headers. Example URLs below are relative to
APP_URL. All admin routes except login/logout require a valid HttpOnly session.
Logout revokes the session if present. Do not publish the local payment
simulator or use the seed password outside this local environment.

## Public APIs

| Method | Path | Parameters |
|---|---|---|
| GET | /api/health | DB readiness; 503 when config/schema/DB is unavailable |
| GET | /api/catalog/categories | Active categories |
| GET | /api/catalog/products | optional category (slug), search, featured=true/false, limit=20 (max 50), offset=0 |
| GET | /api/catalog/products/{slug} | Active product, variants, eligible add-ons, image metadata |
| GET | /api/delivery/pincode?pincode=500001 | Serviceability, zone, fee, GST rate, IST cutoff, advance window |
| POST | /api/delivery/slots | { "pincode":"500001","date":"YYYY-MM-DD" }; lazily provisions dates and returns available slots |
| POST | /api/cart/validate | Cart object (example below); authoritative quote, not a reservation |
| POST | /api/checkout | { "checkout": CheckoutObject, "expectedTotal":"..." }; 201 new order, 200 replay |
| POST | /api/payments/simulate | Online simulator result (tracking token + reference + unique event UUID + status) |
| POST | /api/payments/webhook | Raw signed gateway JSON (simulated mode only); X-Payment-Signature |
| POST | /api/orders/track | { "trackingToken":"<checkout receipt UUID>" }; status, time, total and history only |

Catalog lists include images as storage-relative metadata (actual file upload
and display are Phase 5). SKU variants include unitPrice, gstRate and
availableStock. Zone/service areas are demo data, not commercial coverage.
Pagination is bounded. In case of a price conflict, request another quote and
confirm the new amount. A quote does not reserve the stock.

### Cart and checkout flow

Find an active variantSkuId and optional add-on skuId in product detail. Get
a date-specific delivery slot instance ID from /api/delivery/slots. Use tomorrow
in IST for testing. The numbers below are illustrative: derive actual IDs from
your DB responses.

POST /api/cart/validate:
```json
{
  "items": [
    {
      "variantSkuId": "1",
      "quantity": 1,
      "giftMessage": "Happy birthday",
      "addons": []
    }
  ],
  "pincode": "500001",
  "deliverySlotInstanceId": "5"
}
```
Optional couponCode is a string such as WELCOME10. Add-on quantity is the total
units for that cart line. Store the returned data.totalAmount.

POST /api/checkout (replace IDs/UUID/expectedTotal using the actual quote):
```json
{
  "expectedTotal": "648.00",
  "checkout": {
    "items": [
      {
        "variantSkuId": "1",
        "quantity": 1,
        "giftMessage": "Happy birthday",
        "addons": []
      }
    ],
    "pincode": "500001",
    "deliverySlotInstanceId": "5",
    "checkoutIdempotencyKey": "5e54a2b5-cd36-477f-8ccd-9bac706534e8",
    "customerName": "Local Test",
    "customerPhone": "9876543210",
    "recipientName": "Local Recipient",
    "recipientPhone": "9876543211",
    "addressLine1": "Demo address",
    "city": "Hyderabad",
    "state": "Telangana",
    "paymentMethod": "UPI"
  }
}
```
Generate new UUIDs with node -e "console.log(require('node:crypto').randomUUID())".
Save the checkout key and same normalized payload for retries (including a
timeout after possible commit). The confirmed expectedTotal is checked inside
the same server transaction, and a replay must match original amount. Never
supply card numbers, CVV, UPI PINs, OTPs, or real payment-account credentials.
Available methods: UPI, CARD (local simulations), COD (cash on delivery).
Checkout returns orderId, trackingToken, status, totalAmount, currency,
paymentAttemptId, paymentReference, paymentStatus, paymentMethod,
paymentExpiresAt and replayed. Treat trackingToken as a private bearer token;
keep it out of URLs and log files.

### Simulate online payment

POST /api/payments/simulate:
```json
{
  "eventId": "8e2cbaf4-1e82-4586-ab7b-8f6c1f79d018",
  "trackingToken": "<receipt trackingToken>",
  "paymentReference": "<receipt paymentReference>",
  "status": "SUCCEEDED"
}
```
The local fake gateway reads the DB amount and signs an internal event. A
SUCCEEDED event atomically records payment and confirms the order. FAILED
marks the payment declined, cancels the order and releases stock, delivery
capacity and coupon redemption. The customer can checkout again using a new
UUID. Replay the same event UUID and payload to retry: no double payment or
state change. A different payload with the same UUID returns 409.

For a manual webhook test, construct this exact raw JSON body with actual values:
```json
{"eventId":"8e2cbaf4-1e82-4586-ab7b-8f6c1f79d018","paymentReference":"<reference>","amount":"648.00","status":"SUCCEEDED"}
```
Send POST /api/payments/webhook with X-Payment-Signature: sha256=<hex HMAC-SHA256
of exact UTF-8 raw body using PAYMENT_WEBHOOK_SECRET decoded from hex>.
Do not sign prettified JSON and transmit a different serialization. A missing or
invalid signature gets 401. The webhook validates reference, amount, signature,
event UUID, terminal payment state and the order lock; records event hash
atomically and rejects inconsistent replays. Both simulation endpoints require
PAYMENT_MODE=simulation, a loopback APP_URL, and a valid webhook secret.
There is intentionally no real payment provider nor refunds.

Online PLACED orders are cancellable at/after payment_expires_at. A bounded lazy
expiry sweep runs on cart/checkout/slot/admin order requests at most once every
30 seconds per process; track checks its target order; late payment is rejected.
An explicit CLI or admin expiry endpoint clears stale holds when no requests
arrive. For continuous expiry in a deployed system, schedule the CLI in Phase 6.

## Admin APIs

Login and session (local seeded account if unchanged):
- POST /api/admin/login with {"email":"admin@flowershop.local","password":"<your admin password>"}.
- GET /api/admin/session returns the authenticated admin's id, email, displayName.
- POST /api/admin/logout invalidates the session and clears the cookie.
- POST /api/admin/password with {"currentPassword":"...","newPassword":"..."}.
  At least 12 characters and at most 72 UTF-8 bytes. All sessions are revoked on
  password change. Sign in again. Change the default seed password.

Cookies: flower_admin, HttpOnly, SameSite=Strict, Path=/, 8-hour expiration,
Secure when APP_URL is HTTPS. Only HMAC token digests are stored in DB.
Local login/checkout/track/mock payment rate limits are process-local, not a
distributed production defense. Use a persistent limiter, HTTPS and CSRF/origin
hardening when deploying beyond local development. All admin DB mutations set
a transaction-local actor; PostgreSQL triggers audit order status changes.
Passwords, raw session tokens, DB credentials, and SQL internals aren't
returned in API JSON or logs. Authorized admin order detail includes necessary
customer/contact/address details.

### Catalog/config management

Generic protected resource routes:
- GET /api/admin/resources/{resource}?limit=50&offset=0
- POST /api/admin/resources/{resource} (create)
- GET /api/admin/resources/{resource}/{id}
- PUT /api/admin/resources/{resource}/{id} (full editable fields, not patch)
- DELETE /api/admin/resources/{resource}/{id} (soft-deactivate unless noted)

Admin request fields use snake_case (database-style); public responses use
camelCase. Full create/update field sets are strict; use valid IDs, strings
and boolean flags, integer nonnegative stock/sort counts. Do not send generated
or protected fields, timestamps or counters. Use the resource's documented
fields, not the entire GET response. Monetary fields use xx.yy string; rates
0.00–100.00; time HH:MM or HH:MM:SS.

| resource | create fields (also PUT unless specified) | key |
|---|---|---|
| categories | name,slug,description,sort_order,is_active | id |
| products | category_id,name,slug,description,care_instructions,is_featured,is_active | id |
| variants | product_id,code,unit_price,gst_rate,is_active,stock_on_hand,label,size_label,stem_count (integer/null),sort_order; PUT omits product_id and stock_on_hand | SKU id |
| addons | code,unit_price,gst_rate,is_active,stock_on_hand,name,description; PUT omits stock_on_hand | SKU id |
| images | product_id,object_key,alt_text,sort_order; PUT omits product_id; DELETE removes metadata only | id |
| product-addons | product_id,addon_sku_id; no PUT; DELETE removes association | product_id:addon_sku_id |
| delivery-zones | name,delivery_fee,delivery_gst_rate,same_day_cutoff,max_advance_days,is_active | id |
| pincodes | pincode,zone_id,locality,is_active; PUT omits pincode | six-digit pincode |
| delivery-slots | code,label,start_time,end_time,is_active | id |
| zone-slots | zone_id,slot_id,default_capacity,is_active; PUT omits keys | zone_id:slot_id |
| slot-instances | no POST (lazy provisioning); PUT capacity,is_active | id |
| coupons | code,kind=FIXED/PERCENT,discount_value,min_subtotal,max_discount (string/null),max_redemptions (integer/null),starts_at (ISO timestamp),ends_at (ISO timestamp/null),is_active | id |

Example POST /api/admin/resources/categories:
```json
{"name":"Seasonal Flowers","slug":"seasonal-flowers","description":"Seasonal collection","sort_order":10,"is_active":true}
```
Creating a variant/add-on atomically creates its SKU + subtype. Existing
stocks and historical order references are preserved on soft deletion. Slot
instance capacity cannot be lowered below booked_count; changing default
capacity/time affects newly provisioned instances only. Coupon redemption
counts are trigger-maintained. Image API stores metadata only; no binary upload.

PATCH /api/admin/stock/{skuId}:
```json
{"expected_stock_on_hand":10,"stock_on_hand":15}
```
Optimistic update checks current stock count under a row lock and refuses a
target below held stock. Never change stock_reserved or available_stock.

### Order management

GET /api/admin/orders?status=PLACED&limit=30&offset=0 (status optional).
GET /api/admin/orders/{id} includes snapshots, contact, shipping, totals and
history. PATCH /api/admin/orders/{id}/status:
```json
{"expectedStatus":"CONFIRMED","status":"PREPARING","collectCod":false}
```

Allowed transitions:
- PLACED -> CONFIRMED or CANCELLED (online confirmation only after succeeded payment)
- CONFIRMED -> PREPARING or CANCELLED (paid online orders cannot cancel)
- PREPARING -> PACKED (held stock becomes consumed at PREPARING)
- PACKED -> OUT_FOR_DELIVERY
- OUT_FOR_DELIVERY -> DELIVERED (payment must have succeeded)
- For COD's final delivery, set collectCod=true; status + cash collection are
  recorded in the same transaction. Otherwise collectCod=false/omitted.

POST /api/admin/orders/expire with {"limit":20} expires bounded batches (max 100).
Also run npm run payments:expire on the command line for background/lazy
maintenance. This updates expired pending online orders and is not a
read-only check.

## Local Windows CMD checks

Run in project root, keeping the Phase 2 DB and existing .env:
```cmd
npm ci
npm run secrets:generate
```
Copy the two fresh independent values to .env (do not paste secrets in chat).
For actual local PostgreSQL specify the real port, commonly 5432; Docker host
port is 5433. The application rejects superuser/privileged DB roles; use
flower_app with Phase 2 runtime grants. If the password includes @, encode as
%40 in DATABASE_URL. The seed default admin is admin@flowershop.local with
password Admin@Flower123! (only if Phase 2 seed has not been edited; rotate it).

```cmd
npm run db:check
npm run test:phase4
npm run dev
```
In another CMD:
```cmd
npm run api:check
curl.exe -s http://localhost:3000/api/catalog/products
curl.exe -s "http://localhost:3000/api/delivery/pincode?pincode=500001"
```
If API check fails, first fix the database check; offline unit tests do not
prove PostgreSQL connectivity. Use same APP_URL in browser and .env. For
interactive admin API testing use Postman (cookie jar) or a trusted local HTTP
client; do not put passwords or tokens in shared command history.

### Opt-in integration (disposable database ONLY)

The Phase 4 real PostgreSQL test creates inactive test fixtures, creates and
fulfils test orders, consumes test fixture stock, leaves audited history,
tests a failed payment/cancellation and idempotent signed webhook retries.
It also tests the actual seeded login and invalid COD delivery without cash
confirmation. It does not alter pre-existing catalog stock, but uses seeded
delivery capacity and leaves historical deliveries. If the seeded admin
credential differs, set PHASE4_TEST_ADMIN_EMAIL and PHASE4_TEST_ADMIN_PASSWORD
locally. Do not run on production or a DB with important customer data.

```cmd
set PHASE4_ALLOW_DB_TEST=1
npm run test:phase4:db
set PHASE4_ALLOW_DB_TEST=
```

No real PostgreSQL server was available in the build workspace. Unit tests,
production build and offline HTTP rejection tests can pass without proving the
live integration flows. Run npm run api:check and the opt-in suite on a
disposable local DB for full live verification.

## Offline HTTP smoke test
Run npm run build followed by npm run test:phase4:http. The test starts a separate
loopback server with intentionally invalid DB configuration, checks 13 actual
HTTP responses (401, 403, 400, 415, 200 and 503), then shuts it down. It never
touches your database. Use npm run api:check for live, read-only API checks.
