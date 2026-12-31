# Flower Shop — Phases 1–5

A local-only, single-store Next.js / PostgreSQL 18 foundation. The placeholder page
is not the storefront yet. The scaffold uses locked Next.js/React/Tailwind versions.
ESLint 9 is retained for compatibility with the current Next.js lint plugins. Phase 4 includes server-side checkout services, public APIs and protected admin APIs. The storefront/admin interface is Phase 5.

## Prerequisites (Windows 10/11)

- Node.js 24 LTS recommended (Phase 3 CLI commands require Node >=22.9) and npm.
- Docker Desktop running Linux containers (WSL2 backend recommended), **or** a
  local PostgreSQL 18 service.
- PowerShell. Internet is needed once to install npm dependencies and pull the
  PostgreSQL image; the finished app is designed to run locally.
- The project includes package.json and package-lock.json; do not run
  create-next-app inside this extracted project.

## Phase 1 — Start the app

Extract the ZIP, then open PowerShell in the extracted flower-shop folder:

```powershell
Set-Location "$HOME\Downloads\flower-shop-phases-1-2\flower-shop"
node -v
npm -v
Copy-Item .env.example .env
npm ci
npm run dev
```

Adjust the example path to your extraction folder. Browse http://localhost:3000.
The scaffold page runs without connecting to PostgreSQL. Phase 3 includes a
separate live database check and checkout service. The app uses no remote fonts or external image assets.

Generate independent random secrets for SESSION_SECRET and PAYMENT_WEBHOOK_SECRET
before implementing authentication and payments:

```powershell
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
notepad .env
```

Do not commit .env. Change the example local passwords before exposing services.
If changing APP_DB_PASSWORD, update DATABASE_URL's password as well (URL-encode
special characters). Keep POSTGRES_DB=flower_shop for the runtime grant script.
The Docker DB and Next.js server bind only to localhost.

## Phase 2 — Database startup (Option A: Docker, recommended)

In a second PowerShell terminal, from the project directory:

```powershell
docker version
docker compose version
docker compose config --quiet
docker compose up -d
docker compose ps
docker compose logs --tail=100 postgres
```

The fresh volume automatically executes schema.sql, seed.sql, runtime.sql in that
order. Wait until initialization completes and the postgres service is healthy.

```powershell
Get-Content -Raw .\db\verify.sql | docker compose exec -T postgres psql -U flower_owner -d flower_shop -v ON_ERROR_STOP=1
docker compose exec postgres psql -h 127.0.0.1 -U flower_app -d flower_shop -W -c "SELECT count(*) FROM shop.products;"
```

Enter the APP_DB_PASSWORD from .env when prompted. The query should return 10.
Windows database clients connect to 127.0.0.1:5433, database flower_shop, username
flower_app, password APP_DB_PASSWORD. For schema inspection use flower_owner,
with POSTGRES_PASSWORD. Do not use the owner in the Next.js application.

The named volume is persistent. `docker compose stop` stops the service, and
`docker compose up -d` starts it again without reseeding. Init scripts run only
when the PostgreSQL data directory is empty. Later changes must be migrations,
not edits to these files followed by a restart.

**Warning:** `docker compose down -v` destroys the local PostgreSQL volume and
all its data. Use it only for an intentional reset of disposable development data.

## Phase 2 — Database startup (Option B: local PostgreSQL service)

Do not start the Compose service if choosing this alternative. Run the following
only in a dedicated local PostgreSQL cluster where neither the flower_shop DB nor
flower_app role exists. Use an existing DB administrator (postgres below).
Change the psql path/port to match your installation.

```powershell
$psql = "C:\Program Files\PostgreSQL\18\bin\psql.exe"
& $psql -h 127.0.0.1 -p 5432 -U postgres -d postgres -v ON_ERROR_STOP=1 -c "CREATE DATABASE flower_shop;"
& $psql -h 127.0.0.1 -p 5432 -U postgres -d flower_shop -v ON_ERROR_STOP=1 -f .\db\schema.sql
& $psql -h 127.0.0.1 -p 5432 -U postgres -d flower_shop -v ON_ERROR_STOP=1 -f .\db\seed.sql
$env:APP_DB_PASSWORD = "local_app_change_me"
& $psql -h 127.0.0.1 -p 5432 -U postgres -d flower_shop -v ON_ERROR_STOP=1 -f .\db\runtime.sql
Remove-Item Env:\APP_DB_PASSWORD
& $psql -h 127.0.0.1 -p 5432 -U flower_app -d flower_shop -W -f .\db\verify.sql
```

Stop immediately on any psql error; PowerShell does not automatically stop a
sequence of commands when a native executable fails. The APP_DB_PASSWORD value
above must match the value in .env. Update DATABASE_URL in .env to use port 5432
(or your actual service port). Keep the database name flower_shop. No Docker
volume is created by this approach.

## Seed data

- 4 categories, 10 products, 20 variants, 3 add-ons, 23 inventory SKUs.
- 3 demo Hyderabad zones, 9 example Indian pincodes, 4 slots per zone per day,
  180 date-specific slot records (today through the next 14 days in IST).
- 2 coupons: WELCOME10 (10% with ₹499 minimum and ₹200 cap), BLOOM100
  (₹100 off a subtotal of ₹999 or more).
- 1 local-only admin: **admin@flowershop.local / Admin@Flower123!**.
  Seeded using bcrypt (cost 12). The login page is a later phase.
- 0 orders, payment attempts and status history records until checkout is built.
- GST values, delivery fees, stock and service areas are example configuration,
  not legal tax guidance or verified actual delivery coverage. A real store
  must configure applicable tax rates and zone details before commercial use.
- Product image rows are empty intentionally. Actual image files and an upload
  adapter are introduced later; no broken external image URLs are seeded.

## Database contract for later phases

- All amounts are NUMERIC(10,2) INR; tax percentages are NUMERIC(5,2).
  Prices are pre-GST. Use decimal strings and decimal.js in Node, not JS floats.
- Real-time availability: skus.available_stock = stock_on_hand - stock_reserved.
- Checkout transactions insert order header, line/add-on snapshots, one stock
  reservation per aggregated SKU, and one pending payment attempt. Deferred
  integrity checks verify order totals and SKU reservations at COMMIT.
- Insert the order header using the checkout idempotency key, compare the
  original request hash on a retry, and return the existing order if it matches.
  Book the slot and coupon in the header trigger; lock/validate current
  catalog SKU prices, activity and add-on eligibility after booking, then reserve
  SKUs in ascending ID order. The entire transaction rolls back on failure.
- Never directly modify stock_reserved, available_stock, booked_count, or
  redeemed_count. Trigger code maintains protected counters.
- Stock is HELD at PLACED/CONFIRMED, CONSUMED at PREPARING, and RELEASED only on
  cancellation before preparation. Booked delivery capacity is also released
  on cancellation. Paid online orders cannot be cancelled without a refund
  workflow (not part of the local payment simulator).
- Online checkout is PLACED/PENDING until a valid simulated payment event.
  Checkout expiry needs a later background/lazy cleanup path. COD is pending
  until recorded collected immediately before the DELIVERED transition.
- Payment attempt idempotency keys and webhook event IDs are unique; webhook
  event insertion and attempt/order changes must be in one transaction.
  Webhook signature verification and request hash comparison are API work.
- Status changes must set transaction-local shop.actor (e.g. admin:1 or SYSTEM).
  Audit rows and order-time financial snapshots are not directly writable by
  the app role after insertion.
- Dates and times of delivery are IST. Same-day bookings are rejected when
  cutoff/start time has been reached; future slots must be provisioned lazily
  after the initial date range.
- Browser cart, API validation, session login, tracking endpoints, CRUD UI and
  full simultaneous-connection testing are still to be built.

## Phase 1/2 smoke checks performed

The scaffold passed npm run lint, npm run build, and npm run typecheck.
The full schema and seed loaded on embedded PostgreSQL 18.3 (PGlite). Tested
application-role SQL grants (with psql metavariables substituted), online/COD
order transaction, duplicate checkout with no counter changes, cancelled order
release, complete status audit, payment-required transitions, sequential
last-unit rejection and rollback, invalid pincode, cutoff rejection, and denied
audit/counter writes. An actual Docker/Windows installation and concurrent
multi-connection race test have not yet been run; those are local verification
and Phase 6 work.


## Phase 3 — Database connection and transactional services

If upgrading an existing Phase 1–2 project, keep your current .env and PostgreSQL
database/volume. Copy the new project source files into your existing
flower-shop directory (or extract to a separate folder and copy your .env into
it). No schema migration, reseed, create database, or volume reset is required
if Phase 2 completed successfully. For an existing local PostgreSQL instance,
use its actual port (commonly 5432); Docker's mapped port is 5433. Connect via the
non-superuser flower_app role, not postgres or flower_owner. Example:

```dotenv
DATABASE_URL=postgresql://flower_app:your_encoded_password@127.0.0.1:5432/flower_shop
```

If the password contains @, encode it as %40; encode reserved URI characters in
the password using encodeURIComponent. .env supports a quoted whole value,
but do not put quotes around just the URL password. Do not share secrets.

From your existing project directory in Windows Command Prompt or PowerShell:

```cmd
npm ci
npm run db:check
npm run test:phase3
npm run dev
```

The check prints the database name, runtime role, PostgreSQL version, timezone,
schema readiness, superuser flag, and number of products. It performs read-only
queries and refuses a superuser connection. A fresh seed has 10 products.
The .env file is not shipped. The scaffold page still does not access the DB
(the CLI checks connectivity; public HTTP endpoints are Phase 4).

### Phase 3 modules

| Module | Contract |
|---|---|
| src/lib/db | Lazy global node-postgres pool (10 connections), parameterized query helper, explicit READ COMMITTED transaction, transaction-local audit actor, rollback even on failed COMMIT, connection release |
| src/lib/validation | Strict Zod schemas for cart/checkout; decimal string BIGINT IDs, Indian contact/pincode formats, item/add-on quantity limits, coupon and UUID validation |
| src/lib/inventory | Active catalog/add-on eligibility lookup and aggregate SKU requirements, numeric ascending SKU locks, reservation inserts (triggers own counters) |
| src/lib/delivery | IST date/cutoff helper, database-clock slot availability, lazy provisioning with ON CONFLICT DO NOTHING and no capacity reset |
| src/lib/pricing | Exact decimal INR amounts, fixed/percent coupon cap/minimum, largest-remainder paise discount allocation and per-line GST rounding |
| src/lib/checkout | Advisory quote, idempotent atomic createOrder, internal cancelUnpaidOrder (requires later authorization), snapshots and pending payment attempt |
| scripts/db-check.ts | Real connection and Phase 2 catalog check |
| tests/ | Offline unit tests plus opt-in live PostgreSQL integration test |

### Server service workflow (not HTTP endpoints)

1. Call listDeliverySlots(pincode, ISO date) to obtain current, available slot IDs.
2. Call quoteCart({ items, pincode, deliverySlotInstanceId, couponCode? }); the
   server computes the current authoritative quote. Quotes do not hold inventory.
3. Call createOrder with the cart plus customer/recipient/address details,
   paymentMethod (UPI/CARD/COD), and a new checkoutIdempotencyKey UUID. Keep the
   same key and normalized payload for retrying a request, even if a connection
   failed after a potentially successful COMMIT. A modified payload needs a new
   key. A retry returns the existing receipt, not a second reservation.
4. Inside the transaction, first serialize the idempotency key, calculate the
   quote, lock the slot then coupon, insert the order header (triggers enforce
   delivery and coupon capacity), lock/re-read all required SKUs in ascending
   numeric order, insert the validated financial and name snapshots, insert
   one reservation per SKU, then insert a pending payment attempt. Return the
   receipt only after successful COMMIT. Trigger guards and deferred checks are
   authoritative; any failure rolls back all writes.
5. Cancellation is an internal server function; its actor is recorded by the
   database. The database releases held inventory and delivery/coupon capacity
   and expires any pending payment. The database prohibits invalid or already
   paid order cancellations. Phase 4 will implement authorization for this
   service and payment processing. COD stays pending until collected.

A cart item uses variantSkuId (string), quantity (integer), optional giftMessage
and addons (each { skuId: string, quantity: integer }). Add-on quantity means
total units on that line, not quantity multiplied by bouquet count. Store
BIGINT IDs and monetary amounts as strings in JSON. Never turn amounts into
binary floating-point values. Prices are pre-GST; the database generates order
total and line GST independently. UI prices and order totals must never be
accepted as authoritative.

Phase 3 choices: the runtime pool is capped at 10 connections per process with
5s connection/lock and 15s statement timeouts; online expiry accepts 1–120
minutes (default 15). No automatic transaction retry; reuse the idempotency key
on an ambiguous result. The future API should sanitize database errors, require
an explicit confirmed quote/total before charging, authenticate admin
operations, verify payment events, and handle online order expiry. Never import
the database or checkout services into a Client Component.

### Phase 3 test and verification

```cmd
npm run test:phase3
npm run lint
npm run typecheck
npm run build
```

Unit tests cover exact money/discount/GST rounding, fixed and capped coupon
handling, stock aggregation, strict validation, bigint limits, IST midnight
and cutoff equality, and deterministic checkout hashing. The unit suite is
offline; no DB or external services are required.

The real database integration test is deliberately opt-in because it creates
and cancels orders and leaves valid audit records. Use a disposable, seeded
Phase 2 database (never production or a database with customer orders).
In PowerShell:

```powershell
$env:PHASE3_ALLOW_DB_TEST = "1"
npm run test:phase3:db
Remove-Item Env:\PHASE3_ALLOW_DB_TEST
```

In Windows CMD:

```cmd
set PHASE3_ALLOW_DB_TEST=1
npm run test:phase3:db
set PHASE3_ALLOW_DB_TEST=
```

The real test exercises overlapping stock reservations, idempotent retries,
different-payload conflicts, cancellation, database rollback on a deferred
constraint, and online pending-payment expiry. It checks that stock and slot
capacity are restored and retains cancelled order/history rows. It requires an
active seeded ORC-12 SKU and two available spaces in tomorrow's 500001 delivery
zone. Without the opt-in flag the integration test skips. No PostgreSQL server
was available in the Phase 3 build environment; run this test on your disposable
local/Compose database for live verification.

### PostgreSQL trigger note

NEW and OLD in db/schema.sql are PL/pgSQL trigger records, not ordinary SQL
table aliases. Do not execute individual statements containing NEW.quantity or
NEW.sku_id in DBeaver. Execute the complete Phase 2 schema once on a fresh DB
(or use the provided Compose initialization). In an initialized DB, query the
actual shop.skus and shop.stock_reservations tables instead. Phase 3 never updates
protected counters directly.


## Phase 4 — Backend APIs, admin authentication and local payment simulator

Phase 4 adds 22 Next.js API route paths, including catalog and search, delivery
pincode/slots, cart validation, idempotent checkout with confirmed expected
total, status tracking, signed simulated payments and protected admin catalog,
stock, coupon, delivery and order management. No schema migration is required;
the Phase 2 SQL and locked dependency versions are unchanged. Use a restricted
flower_app runtime account (the server now refuses superuser or other
high-privilege roles). Preserve your existing .env and database. Never re-run
the seed against an initialized database.

Run in Windows CMD from the upgraded flower-shop project:

```cmd
npm ci
npm run secrets:generate
```
Copy only the two independently generated 64-hex-character secret values into
your local .env, with PAYMENT_MODE=simulation and APP_URL=http://localhost:3000.
Do not share secrets. Then run:

```cmd
npm run db:check
npm run test:phase4
npm run dev
```

In another CMD in the project:
```cmd
npm run api:check
```
The API check reads live health, categories, products, product details,
pincode serviceability and verifies protected routes reject an unauthenticated
request. The offline unit tests alone do not prove connection or live
transactions. The online simulator intentionally accepts no card/UPI secrets
and runs only with a loopback APP_URL. Signed webhook events are idempotent;
successful payment confirms the order, failure cancels and releases capacity.
COD collection and final delivery are one transaction.

See [Phase 4 API reference](docs/phase4-api.md) for all endpoint payloads,
cookie authentication, CRUD resource schemas, payment and order workflows, and
the opt-in integration test on a disposable seeded PostgreSQL database.

Choices: eight-hour admin sessions; single-process local rate limits;
strict same-origin JSON mutations; lazy expiry batches and an explicit
npm run payments:expire job; a bounded per-process 10-client pool inherited
from Phase 3. No production-grade distributed rate limit, background scheduling,
real payment provider, binary image upload or storefront/admin pages yet.
Phase 4 unit/lint/type/build and offline HTTP rejection checks do not require
PostgreSQL. Live database integration remains to be run locally.


## Phase 5 — Customer storefront and admin dashboard

Petal & Stem is the fictional storefront name selected for this implementation.
The original shop schema and local PostgreSQL runtime role are preserved.
The project now includes all customer pages (home, catalog, detail, cart,
checkout, payment confirmation, order tracking) and the authenticated /admin
dashboard for order fulfilment, gift-note printing, products/variants/add-ons,
inventory, coupons, delivery configuration and image uploads. The included
original illustrative florist images are bundled in public/images; product
images uploaded by trusted administrators go to public/uploads/products via
the local image-storage adapter. No new database migration, reseed or dependency
versions are needed. Keep your existing .env, uploaded images and database.

```cmd
npm ci
npm run db:check
npm run test:phase5
npm run dev
```

Open http://localhost:3000 and http://localhost:3000/admin. In a second terminal,
run npm run api:check. See [Phase 5 UI guide](docs/phase5-ui.md) for setup,
full customer/admin walkthroughs, local storage and verification. The live DB
read-only checks were verified by the user after Phase 4. The Phase 5 build
workspace has no live PostgreSQL instance or reachable interactive browser;
therefore live transactions and visual/interactive checks still require the
local browser/database. Payments remain simulated. Phase 6 covers full live
integration, testing and deployment/hardening.

## Phase 6 — release, integration, deployment and recovery

Upgrade without changing the original PostgreSQL database or .env.
```cmd
npm ci
npm run db:check
npm run release:check
npm run dev
```
The release suite combines 26 unit tests, lint, type checks, production build,
and 31 offline HTTP checks. Test real checkout against the separate
marker-protected Docker test database (port 55436):
```cmd
docker compose -p flower-phase6 -f deploy/compose.test.yml up -d --wait
npm run test:phase6:integration
```
See [Phase 6 release and recovery runbook](docs/phase6-release.md) for
optional browser automation, local Windows upgrade, Docker/Caddy public
deployment (COD-only, HTTPS and restricted admin), backup/create/verify,
a non-destructive PostgreSQL restore drill, monitoring and remaining
acceptance criteria. Online payments are local simulations only.
