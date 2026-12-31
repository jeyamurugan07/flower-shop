# Release verification record
## Executed in the development workspace
- npm run test:phase6 — 26 tests passed, zero failures; retained 21
  Phase 3–5 tests and added 5 deployment/backup tests.
- npm run lint — exit code 0.
- npm run typecheck — exit code 0.
- npm run build — exit code 0; 8 application pages and 25 API route patterns.
- npm run test:phase4:http — 13/13 offline API checks passed.
- npm run test:phase5:http — 12/12 offline page/media checks passed.
- npm run test:phase6:http — 6/6 offline public-mode security checks passed.
- npm run release:check — the combined command exited successfully.
- Backup checksum unit tests exercised manifest tampering and path validation;
  no live PostgreSQL backup or restore was performed.
- Node syntax checks on new scripts; Compose YAML parsed successfully.
- Disposable integration script refused to run when its special marker
  database could not be reached. No test writes were attempted.
- Database schema, seed, runtime grant SQL, verify SQL and package lock are
  unchanged from Phase 5.

## Verified by the user before this release
Phase 5 db:check: database flower_shop, restricted flower_app role,
PostgreSQL 18.7, Asia/Kolkata, schema_ready true, superuser false,
10 products. Phase 5 unit test suite: 21/21.

## Still required
Live PostgreSQL integration on the disposable test database, interactive
browser journey, actual backup/restore recovery exercise and deployment
host TLS/network/role verification. Docker, Caddy and PostgreSQL binaries
and a usable Chromium executable were unavailable in the development
workspace; the deployment manifests and CI workflow are supplied, not
executed. Do not take production traffic until staging and deployment
acceptance checks pass. No real payment provider is integrated.
