import { checkDatabase, closePool, DatabaseConfigError } from "../src/lib/db";
async function main() {
  try {
    const db = await checkDatabase();
    console.table(db);
    console.log("PASS: Phase 3 database connectivity using a non-superuser runtime role.");
  } catch (err) {
    const code = typeof err === "object" && err !== null && "code" in err ? String(err.code) : "CONFIG_OR_SCHEMA";
    console.error("FAIL: database check (" + code + "). " + (err instanceof DatabaseConfigError ? err.message : "Verify DATABASE_URL, credentials, port and Phase 2 schema."));
    process.exitCode = 1;
  } finally {
    await closePool();
  }
}
void main();
