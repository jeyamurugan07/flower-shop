// Read-only HTTP smoke check against a running local Flower Shop server.
const base = new URL(process.env.APP_URL || "http://localhost:3000");
if (!["localhost","127.0.0.1","[::1]"].includes(base.hostname)) {
  console.error("API check is intended for the local app."); process.exit(1);
}
async function call(path, expected = 200) {
  const r = await fetch(new URL(path, base), {signal:AbortSignal.timeout(20000),redirect:"error"});
  const body = await r.json();
  if (r.status !== expected) throw new Error(path+" returned "+r.status+" ("+(body.error?.code??"UNKNOWN")+")");
  console.log("PASS",r.status,path);
  return body.data;
}
try {
  await call("/api/health");
  const cats=await call("/api/catalog/categories");
  const list=await call("/api/catalog/products?limit=10");
  if(!Array.isArray(cats)||!Array.isArray(list.products)) throw new Error("Unexpected catalog format");
  console.log("Active categories:",cats.length,"products returned:",list.products.length);
  if(list.products.length) await call("/api/catalog/products/"+encodeURIComponent(list.products[0].slug));
  await call("/api/delivery/pincode?pincode=500001");
  await call("/api/admin/session",401);
  await call("/api/admin/orders",401);
  console.log("PASS: Phase 4 read-only API checks.");
} catch (e) {
  console.error("FAIL:",e.message);
  console.error("Ensure npm run dev is running and npm run db:check passes.");
  process.exitCode=1;
}
