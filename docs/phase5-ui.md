# Phase 5 — Petal & Stem customer storefront and store admin

This is the same local Flower Shop database project, styled as the fictional
Petal & Stem boutique. All storefront catalog, price and inventory information
comes from the Phase 4 PostgreSQL APIs; there is no mock catalog in the runtime
app. The included generated florist photos illustrate the ten seeded products
when their product_images metadata is empty. Uploaded images take precedence.
Custom products without images show an explicit image-not-uploaded state.
Natively installed PostgreSQL is supported; Docker is optional.

## Upgrade the existing Windows project

1. Stop the dev server (Ctrl+C). Back up your .env and public/uploads directory.
2. Extract the new ZIP and copy/overwrite its flower-shop source files in the
   existing project directory. Keep .env, existing public/uploads files, and
   the initialized flower_shop database. Do not apply schema.sql, seed.sql
   or runtime.sql again.
3. Verify the existing local .env:
   - DATABASE_URL should still use flower_app and your existing local PostgreSQL port.
   - APP_URL=http://localhost:3000 (use this exact browser origin).
   - SESSION_SECRET and PAYMENT_WEBHOOK_SECRET are independent 64-character hex secrets.
   - PAYMENT_MODE=simulation
   - STORAGE_DRIVER=local
   - UPLOAD_DIR=public/uploads
4. Run in CMD:
   ```cmd
   npm ci
   npm run db:check
   npm run test:phase5
   npm run dev
   ```
   Visit http://localhost:3000.
5. In a **second** CMD, run npm run api:check; stop/start only the Next.js app,
   not PostgreSQL. If you see stale Next-generated TypeScript route errors,
   stop the app, run rmdir /s /q .next (only generated build cache), then
   npm run dev again.

## Customer pages

| Path | Function |
|---|---|
| / | Hero, active collections, featured products, pincode/date/slot checker |
| /products | Search, collection/featured filter, per-page price sorting and pagination |
| /products/{slug} | Database product detail, variant, quantity, compatible add-ons, gift message, availability, add to bag and delivery selector |
| /cart | Persistent local browser cart, editable bouquet quantities, remove items, delivery date/slot and coupon, authoritative INR quote |
| /checkout | Customer and recipient information, address, delivery window, confirmed total, UPI/card simulation or COD |
| /confirmation | Local payment simulation, receipt, order status and private tracking code |
| /track | Tracking by private UUID, delivery date/window, payment and status timeline |
| /admin | Protected administrative dashboard and seeded login |

The cart stores product/cart/delivery data locally so it survives a page
refresh. It does not store customer addresses or phones. The quote checks
stock, delivery, fees, discounts and taxes on the server. A quote itself
does not reserve stock. Checkout stores a retry UUID and request fingerprint
in tab session storage; never reset the UUID after a timeout without verifying
whether the first order was created. A receipt and private tracking token are
stored only in the current tab's session storage; users should save their
tracking code. Closing the tab may clear the receipt. Do not share private
tracking codes. The payment simulator accepts no payment credentials and
collects no money online.

## Manual customer verification on your local database

1. Open /, ensure four seeded collections and featured flowers render.
2. Search for 'roses' in the header, open a product, select a variant whose
   availableStock is positive, choose quantity and an add-on, write a sample
   gift note and add to bag. Open the cart; verify the line, addon quantity and note.
3. Check pincode 500001 (or an active configured pincode), select tomorrow in
   IST, find slots and choose an available window. Apply WELCOME10 if the
   cart meets its configured minimum; verify the backend quote and INR total.
   Remove/modify quantities and refresh the quote; check capacity/stock conflicts.
4. Proceed to checkout, use fictional contact/address data on a disposable
   test database, confirm the exact total, and place a simulated UPI/card order.
   Simulate successful payment; verify CONFIRMED and tracking. Repeat using a
   declined result if desired; verify cancellation/release and no duplicate
   orders on retry. COD remains pending until cash is collected on delivery.
5. Test the shopper pages on a narrow browser viewport. The grid, nav, forms
   and admin tables adapt to mobile widths. A real interactive browser layout
   check was unavailable in the Phase 5 build workspace; verify it locally.

**Check before writing orders:** live checkout/payment/status operations create
persistent orders and audit/history data, and change stock and delivery capacity.
Use a disposable test database or clearly identified test data, not real
customer orders. Successful delivery consumes inventory. Paid orders cannot be
cancelled because a refund workflow is intentionally not implemented.

## Admin

Visit http://localhost:3000/admin. If unchanged from the Phase 2 seed:
- Email: admin@flowershop.local
- Password: Admin@Flower123!

Change the initial password from Account > Change password and sign in again.
All admin requests use the HttpOnly session cookie from Phase 4 (8-hour expiry).
Unauthenticated access is rejected by the API and shows the sign-in page. Use
the order queue to filter by date, slot instance ID and status. Open order
details for customer/recipient/contact, item snapshots, gift notes and total.
Print gift note displays a print-only slip with recipient name and gift text.
Update status with the expected current status; paid cancellation remains
disallowed; COD requires explicit collection before delivery completion.

Catalog tabs: Products, Categories, Variants, Add-ons, Product add-ons,
Product images, Coupons. Delivery tabs: zones, pincodes, slot templates,
zone capacity and dated slot instances. Inventory shows on hand, held and
available; adjust only on-hand through the guarded stock endpoint. The SKU
stock view currently lists up to 100 variants and 100 add-ons; the other
resource management tables have 50-record pagination. Admin create/edit forms
use IDs with reference suggestions, and disable rather than delete products
and history-bearing records. Product-add-on association and image metadata
removal are actual deletes. Existing order snapshots remain immutable.
The admin sidebar is local UI navigation, with no third-party service.

### Image uploads

Admin > Product images: select a product, display order, optional alt text,
and a JPEG, PNG or WebP file (max 5 MiB). Admin-only POST /api/admin/upload
accepts raw binary with product parameters in the URL; it validates body
size, declared MIME and matching magic bytes, generates a unique filename in
UPLOAD_DIR/products, and inserts the existing shop.product_images metadata.
It removes the newly saved file if the metadata insert fails (best effort).
GET /api/media/{...key} reads generated image keys only with fixed MIME and
no path traversal. Existing static image fallback paths are unaffected.
Image signature checks are not full malware scanning or full image decoding;
restrict upload access to trusted local administrators. Files use a local
adapter implementing a future S3/MinIO interface. Only STORAGE_DRIVER=local
is implemented. Metadata deletion does not remove an old file on disk; clean
unused files manually after a verified backup. Preserve public/uploads between
upgrades and include it in your backups.

### API extensions

- GET /api/admin/orders accepts optional date=YYYY-MM-DD and slotId=<instance ID>
  filters in addition to status, limit, offset.
- POST /api/admin/upload?product_id=...&alt_text=...&sort_order=...
- GET /api/media/products/<generated-uuid>.jpg|png|webp

The existing 22 Phase 4 paths and SQL schema are retained; the two new routes
bring the total to 24. The database SQL files and dependency lock are unchanged.

## Checks

```cmd
npm run test:phase5
npm run lint
npm run typecheck
npm run build
npm run test:phase4:http
npm run test:phase5:http
```

The 21 offline unit tests include previous pricing and security tests plus
checkout/cart payload, retry fingerprint, image MIME and bounded upload,
safe storage path, actual file save/read/remove. The 13 Phase 4 and 12 Phase 5
HTTP checks run isolated production servers with intentionally invalid DB
configuration: pages and assets, request/security rejection and no database
writes. npm run api:check verifies actual read-only APIs against your running
database. Phase 3/4 opt-in real database integration tests remain available
on a disposable seeded DB. Phase 6 will perform the full integrated browser
and live transaction tests, deployment hardening and backup/restore checks.
