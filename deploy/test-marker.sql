-- Do not run this file against the real shop. Created only by test Compose.
CREATE TABLE shop.phase6_disposable (marker text PRIMARY KEY CHECK (marker='flower-phase6-test-only'));
INSERT INTO shop.phase6_disposable VALUES ('flower-phase6-test-only');
GRANT SELECT ON shop.phase6_disposable TO flower_app;
