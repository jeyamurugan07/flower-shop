# Phase 6 — release, integrated testing and deployment
This final cumulative release retains the PostgreSQL schema, sample catalog,
runtime role and previous APIs. It adds the public deployment guard, a runtime
shop config endpoint, stricter HTTP headers, safe disposable end-to-end tests,
and a database + local-image backup tool. It is a single-node COD-capable
deployment candidate, **not a live certified payment system**.

## 1. Upgrade your existing Windows project (no database changes)
1. Stop the Next.js server with Ctrl+C. Retain a source copy, .env, and all
   public/uploads files. Extract the cumulative ZIP over the existing
   C:\Users\j.velusamy\flower-shop folder. Keep your original PostgreSQL
   instance (the Phase 5 output showed flower_shop, flower_app, PostgreSQL
   18.7, Asia/Kolkata, ten products).
2. In CMD:
   ```cmd
   cd C:\Users\j.velusamy\flower-shop
   npm ci
   npm run db:check
   npm run release:check
   npm run dev
   ```
   In a second CMD, run npm run api:check. It calls only read-only endpoints.
   The production build checks 26 unit tests and 13 + 12 + 6 offline HTTP
   checks, compilation, lint and production build. Run the release check
   while the dev server is stopped (both use the .next folder).
3. Open http://localhost:3000 and http://localhost:3000/admin. Local
   .env: APP_URL=http://localhost:3000, PAYMENT_MODE=simulation,
   STORAGE_DRIVER=local and UPLOAD_DIR=public/uploads. Keep your existing
   independent SESSION_SECRET and PAYMENT_WEBHOOK_SECRET. The checkout
   defaults to COD; mock UPI/Card options appear only when local simulation
   is permitted. No real payment credentials or real payment gateway exist.
   Do not run schema.sql, seed.sql or runtime.sql again.

## 2. Live end-to-end tests (separate disposable PostgreSQL)
The tests intentionally reserve stock, use coupons, create audit/history
records, change catalog fixtures and simulate payment. They MUST NOT run
against the existing shop. The dedicated Compose service has a distinct
volume, project name, loopback port 55436 and a marker installed only there.
The runner refuses to do writes without the marker. It does not read .env
or use the real DATABASE_URL.

In CMD from the project root (Docker Desktop or Docker Engine with Compose):
```cmd
docker compose -p flower-phase6 -f deploy/compose.test.yml up -d --wait
npm run test:phase6:integration
```
Expected runtime: around 1–3 minutes, depending on database and machine;
the online expiry test waits for a genuine one-minute payment deadline.
Run npm run build first if not already built. Direct Phase 3/4 integration
suites and real HTTP tests check stock race/rollback, idempotency, auth,
catalog, GST/coupon quote, COD fulfilment, signed webhook replay, payment
failure/expiry, tracking privacy, exact image upload/read, admin filters,
and session invalidation. The runner starts its own local Next server and
uses temporary uploads. On failed tests, inspect the output before retrying.
Repeated runs consume disposable stock/coupon/slot capacity; use a fresh test
database for reproducible results.

Optional full interactive browser test:
```cmd
npm install --no-save --package-lock=false playwright@1.62.1
npx playwright install chromium
set PHASE6_BROWSER=1
npm run test:phase6:integration
set PHASE6_BROWSER=
```
The optional Playwright journey uses the same marker-protected DB and
server; it checks product -> gift note -> delivery -> cart -> checkout ->
confirmation -> tracking -> admin COD fulfilment -> tracking again, plus
a mobile viewport overflow check and uncaught page errors. Playwright is
not a production dependency. Run npm ci again to remove the optional
installation if desired. The browser installation needs its usual network
access. It is not required for the HTTP integration run.

When finished, stop the independent test stack:
```cmd
docker compose -p flower-phase6 -f deploy/compose.test.yml down
```
To reset ONLY the disposable test stack and erase its test audit records,
verify the exact project name and file, then use:
```cmd
docker compose -p flower-phase6 -f deploy/compose.test.yml down -v
```
Never run down -v on the original flower-shop Compose stack. Never install
test-marker.sql in the real database.

Manual browser acceptance on an isolated test instance:
- Open home, shop/filter by collection and search, product detail (variants,
  add-ons and gift notes), then cart. Verify desktop and mobile.
- Confirm valid and unsupported pin codes, future slot availability, coupon
  WELCOME10, INR price and rounding. Refresh cart and confirm persistence.
- Place a disposable COD order; check status and private tracking code.
  Log in to admin, find it by date/slot and print the gift note. Mark
  confirmed, preparing, packed, out for delivery, collect COD, delivered.
- Test local UPI success/decline and expiry; no actual funds transferred.
- Edit a test product and stock; upload a JPEG/PNG/WebP; verify display.
  Log out and confirm private routes return 401. Do not perform test orders
  against real customer data.

An optional GitHub Actions workflow in .github/workflows/release-check.yml
executes offline release checks, the isolated PostgreSQL test stack and
headless Chromium tests; it does not deploy or require production secrets.
The workflow is provided but has not been run in a GitHub repository.

## 3. Optional single-server public deployment (Linux + Docker + Caddy)
Decisions: a single Next.js application process, existing PostgreSQL 18,
local persistent upload directory and automatic HTTPS termination in Caddy.
Only COD is enabled publicly. The simulator and webhook are denied both
at the app and proxy. For real online payments, integrate and certify an
actual payment provider before launch.

Prerequisites:
- Obtain your own real DNS domain and point A/AAAA records to the server
  as appropriate; ports 80/443 must be reachable for automatic HTTPS.
  No domain is registered, configured or published by this release.
- Install Docker Engine and Compose; ensure DB accessible from app via a
  private route only. Do not publish PostgreSQL or app port 3000 to the
  public internet. Configure PostgreSQL pg_hba/firewall for the app host
  only; for DB traffic across hosts use trusted TLS, e.g. verify-full with
  the DB hostname and an appropriate installed CA. Do not disable TLS
  certificate validation to troubleshoot.
- Change the seeded admin password in the local UI. Revoke old sessions
  by password change or deliberate session secret rotation. Keep two
  independent random hex secrets (npm run secrets:generate).
- Ensure no pending simulated online orders remain; resolve/expire them
  through the admin UI or npm run payments:expire. Do not relabel mock
  transactions as real funds. Confirm actual item, tax, delivery and
  cancellation policies, privacy and support details before public launch.
- Store DB credentials and secrets outside source control. Public config
  preflight requires HTTPS, COD-only, non-owner/non-superuser runtime role,
  Asia/Kolkata, active admin without the seed password, writable storage,
  and no pending online orders. It fails closed.

Run from project root on your deployment host:
```sh
sudo install -d -m 0750 -o 1000 -g 1000 /srv/flower-shop/uploads
cp deploy/production.env.example deploy/.env.production
chmod 600 deploy/.env.production
# Edit the file privately: real SITE_DOMAIN, restricted DATABASE_URL,
# your trusted ADMIN_ALLOWED_CIDRS (space-separated), absolute
# UPLOADS_HOST_DIR, independent SESSION_SECRET and PAYMENT_WEBHOOK_SECRET.
# If existing shop has images, stop all writers and copy existing uploads
# (including products/) into the configured host directory; preserve ownership
# and restrict access. Do NOT start a second shop writing to the same DB.

docker compose --env-file deploy/.env.production -p flower-prod -f deploy/compose.production.yml config --quiet
docker compose --env-file deploy/.env.production -p flower-prod -f deploy/compose.production.yml build
docker compose --env-file deploy/.env.production -p flower-prod -f deploy/compose.production.yml run --rm --no-deps --entrypoint caddy proxy validate --config /etc/caddy/Caddyfile --adapter caddyfile
docker compose --env-file deploy/.env.production -p flower-prod -f deploy/compose.production.yml up -d
docker compose --env-file deploy/.env.production -p flower-prod -f deploy/compose.production.yml ps
docker compose --env-file deploy/.env.production -p flower-prod -f deploy/compose.production.yml logs --tail=100 app proxy
```
The DB is external; the production stack does not create, alter or seed it.
The app container runs as nonroot and does not expose its internal port.
Caddy exposes 80/443 and persists certificate/config state. The uploads
bind mount must be writable to the container's node UID 1000. The admin
path and API are limited to ADMIN_ALLOWED_CIDRS at the direct Caddy edge.
The example range is documentation-only; replace it with your trusted
direct client public IP range (or a VPN network routed to the edge).
Do not use broad/all-address ranges. If behind a CDN or another proxy,
review trusted-proxy/IP matching before going live, not simply allow the
CDN's entire network. The deployment assumes one directly reachable Caddy
edge and no separate CDN; confirm with a network administrator as needed.

Health check public domain:
```sh
curl -fsS https://YOUR_DOMAIN/api/health
curl -fsS https://YOUR_DOMAIN/api/shop/config
```
The first should say healthy, and the second must return simulationEnabled
false. From a non-allowed IP /admin and /api/admin/session return 403 at
the edge; from a trusted IP the session API returns 401 without login.
Confirm valid certificate, HTTPS redirects, admin IP restrictions,
product/media display, checkout COD-only, tracking and backups in staging.
Never disable certificate checks. A public domain cannot be verified here.
The Caddy request-body directive requires Caddy 2.10+; the sample uses the maintained
Caddy 2 image. Validate actual configuration on the deployment host. Official
configuration references: https://caddyserver.com/docs/caddyfile/directives/request_body
and https://caddyserver.com/docs/caddyfile/matchers.
Keep an isolated staging instance for acceptance. If production preflight
loops with failures, stop the stack and fix the logged non-secret check;
do not bypass it. No deployment to a real server was performed in this
workspace.

### Observability and expiry
- /api/health returns 200 only if restricted database check succeeds; 503 if
  unavailable. Monitor externally (status and latency), Docker app restarts
  and pg connections/locks/disk.
- Public app endpoints use bounded inputs, no-store API envelopes, HttpOnly
  SameSite Strict Secure cookies on HTTPS; header policy prevents framing
  and restricts forms, base and objects. It is not a complete script-src
  CSP. The current rate limiter is process-local and fixed-window, not a
  shared anti-abuse service; add a suitable reverse-proxy/WAF rate limiter,
  alerting, and review for your expected traffic before unrestricted use.
  Avoid logging POST bodies, cookies, SQL details or private tracking
  tokens; rotate container logs and use access controls.
- For local simulation run npm run payments:expire periodically (e.g. every
  minute via Windows Task Scheduler with project as working directory) and
  check job failures. It cancels expired online holds in batches of 100.
  Public deployment has no new online payments, and normal lazy expiry
  remains available. Customer/admin DB passwords and secrets must not leak.
- Patch Node, dependencies, Docker images and PostgreSQL regularly; review
  changes and run release/staging tests. Audit dependency advisories via
  npm audit on a network-enabled staging machine; no live advisory scan,
  penetration test or external security certification was run here.
  Use immutable version/digest pins for approved deployed images in your
  environment (the examples follow Node 22, PostgreSQL 18 and Caddy 2).

## 4. Database and image backup (cross-platform)
Use PostgreSQL 18 pg_dump and pg_restore (install matching client tools
or set PG_DUMP_BIN / PG_RESTORE_BIN to absolute executable paths). The
script uses a separate BACKUP_DATABASE_URL, **not** DATABASE_URL; authorize
a dedicated backup account or the database owner with read on all objects
and sequences. Use an appropriately protected DB connection. The app
should not be given owner or backup credentials. Do not put backup
credentials inside the image, commit them, or paste them into chat.

Stop all store processes, scheduled expiry, and any other database/upload
writers first for a consistent database + uploads point-in-time snapshot.
Never stop the DB itself. For local Windows CMD (replace the placeholders
privately; credentials with special characters must be URL-encoded):
```cmd
set BACKUP_DATABASE_URL=postgresql://BACKUP_USER:ENCODED_PASSWORD@127.0.0.1:5433/flower_shop
set BACKUP_DIR=C:\FlowerBackups
set UPLOAD_DIR=public/uploads
set BACKUP_QUIESCED=1
npm run backup:create
set BACKUP_DATABASE_URL=
set BACKUP_QUIESCED=
```
Use the actual port from your own connection. If pg_dump not in PATH,
set PG_DUMP_BIN and PG_RESTORE_BIN to matching local executable paths
(e.g. C:\Program Files\PostgreSQL\18\bin\pg_dump.exe and pg_restore.exe).
If the DB lives in Docker, use PostgreSQL client tools on the host against
its published loopback port. Restart the app after successful backup (or
after safely deciding to retry a failed backup).

The script creates a timestamped directory containing database.dump
(custom format), uploads/ (all files), manifest.json (SHA-256 and bytes).
Partial failed backups are deleted; only verified completed sets are
renamed from .partial. It refuses symlinks and overlapping directories.
Verify later:
```cmd
npm run backup:verify -- "C:\FlowerBackups\flower-TIMESTAMP-PID"
```
This checks archive listing and every file hash, not a full recovery.
The manifest is for corruption detection, not authentication or encryption.
Protect backups with filesystem ACLs, an encrypted storage location and
an encrypted offsite copy. Choose and test retention (e.g. daily backups,
weekly offsite copies); don't erase previous verified copies prematurely.
Separately protect .env, Caddy data, deployment configuration and
cluster-level role/grant definitions. The tool does not copy any .env or
dump cluster global roles; it backs up one database and the upload directory.

For Linux production: schedule a maintenance window, stop app and
all other writers, set UPLOAD_DIR to your actual host upload directory,
BACKUP_DIR outside it, and BACKUP_DATABASE_URL securely. Run the same
npm run backup:create on the host with pg_dump/pg_restore and correct
permissions, then start the app/proxy. Do not run backup from inside the
app container (it has no backup tools or backup role).

## 5. Restore drill (never overwrite the running database)
1. Provision a separate PostgreSQL 18 instance with no live app attached.
   Record target host/port and verify it. Create dedicated owner/login
   roles and restricted flower_app with new passwords, create an EMPTY
   flower_shop database owned by the owner. The original schema SQL creates
   pgcrypto; ensure the owner can install it or install as DBA.
2. Run backup:verify on the backup. On the isolated restore instance only,
   restore using the owner account (let psql/pg_restore prompt for the
   password, or use an appropriately protected password file):
   ```sh
   pg_restore --host=RESTORE_HOST --port=RESTORE_PORT --username=flower_owner --dbname=flower_shop --no-owner --exit-on-error --single-transaction /secure/backup/database.dump
   ```
   Do not run schema.sql, seed.sql or runtime.sql over this restore. Retain
   archive ACLs, which reference flower_app; create that role before restore.
   Restore as the owner so SECURITY DEFINER function ownership is deliberate.
   As DBA/owner on the restore instance, reapply database-level CONNECT and
   role settings (database-level ACLs/role settings may not be captured by
   a single-database dump):
   ```sql
   REVOKE CONNECT, TEMPORARY ON DATABASE flower_shop FROM PUBLIC;
   GRANT CONNECT ON DATABASE flower_shop TO flower_app;
   ALTER ROLE flower_app SET timezone TO 'Asia/Kolkata';
   ALTER ROLE flower_app SET search_path TO shop, pg_catalog, public;
   ```
   Verify the role has no elevated privileges/no schema ownership, and
   restored grants match the original. Restore the verified uploads/
   contents into a NEW host directory; set permissions for app UID and
   preserve relative paths. Do not overwrite existing live uploads.
3. Point a separate staging app at the restored instance and uploads,
   then run db:check and read-only api:check. Compare expected row counts
   and sample product/order/inventory/slot data with backup time; confirm
   no invalid indexes, constraints and media match. Create disposable test
   orders only on staging if authorized; backups contain real customer
   data, so sanitize or restrict staging. Do not add the phase6 marker
   to a restored production database. Record actual recovery duration and
   validate operational recovery point/time goals.
4. Only after successful drill and explicit approval plan actual cut-over
   (freeze writes, verify final backup, change app connection and restart).
   Rollback: deploy retained prior application package and matching config;
   preserve data/uploads, and do not restore over live data to roll back
   application code. This release changes no main DB schema.

## Release validation boundary
The supplied workspace has no PostgreSQL server/client, Docker daemon or
working local Chromium executable. Offline unit/HTTP/build and checksum
tests can run here. The user already verified the Phase 5 live DB check
and 21 tests on their system. The disposable live PostgreSQL tests, browser
journey and true recovery drill still need to be run on your machine.
Do not call the release publicly production-ready until these pass.
