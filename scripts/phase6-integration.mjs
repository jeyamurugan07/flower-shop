// Full HTTP integration against an explicitly marked, disposable DB only.
// Never reads .env and never inherits DATABASE_URL. Orders remain as audit records.
import assert from "node:assert/strict";
import {spawn,spawnSync} from "node:child_process";
import {createServer} from "node:net";
import {randomBytes,randomUUID,createHmac} from "node:crypto";
import {mkdtemp,readFile,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import path from "node:path";
import pg from "pg";
const databaseUrl=process.env.PHASE6_TEST_DATABASE_URL||"postgresql://flower_app:phase6_disposable_app_only@127.0.0.1:55436/flower_shop";
const url=new URL(databaseUrl);
assert.ok(["127.0.0.1","localhost","[::1]"].includes(url.hostname)&&url.port==="55436"&&url.pathname==="/flower_shop"&&url.username==="flower_app","Refusing anything except the disposable loopback DB on port 55436.");
const pool=new pg.Pool({connectionString:databaseUrl,connectionTimeoutMillis:5000});
try{
  const {rows:[check]}=await pool.query("SELECT current_database() AS db, current_user AS role, marker FROM shop.phase6_disposable");
  assert.deepEqual(check,{db:"flower_shop",role:"flower_app",marker:"flower-phase6-test-only"});
}catch{console.error("FAIL: disposable database marker unavailable. Start deploy/compose.test.yml under project flower-phase6. No write tests attempted.");process.exitCode=1;}
finally{await pool.end();}
if(process.exitCode)process.exit(process.exitCode);
console.log("PASS: isolated database marker and runtime role verified");
const adminEmail="admin@flowershop.local",adminPassword="Admin@Flower123!";
const secret=randomBytes(32).toString("hex"),webhook=randomBytes(32).toString("hex");
const common={...process.env,DATABASE_URL:databaseUrl,PUBLIC_DEPLOYMENT:"0",PAYMENT_MODE:"simulation",SESSION_SECRET:secret,
  PAYMENT_WEBHOOK_SECRET:webhook,PHASE3_ALLOW_DB_TEST:"1",PHASE4_ALLOW_DB_TEST:"1",PHASE4_TEST_ADMIN_EMAIL:adminEmail,PHASE4_TEST_ADMIN_PASSWORD:adminPassword,
  STORAGE_DRIVER:"local",PAYMENT_EXPIRY_MINUTES:"1",NEXT_TELEMETRY_DISABLED:"1"};
for(const file of ["integration.test.js","phase4.integration.test.js"]){
  const child=spawnSync(process.execPath,["--test","build/phase3/tests/"+file],{env:common,stdio:"inherit",timeout:180000});
  assert.equal(child.status,0,"Direct DB integration failed: "+file);
}
const probe=createServer();await new Promise((r,j)=>{probe.once("error",j);probe.listen(0,"127.0.0.1",r);});
const port=probe.address().port;await new Promise(r=>probe.close(r));const base="http://127.0.0.1:"+port;
const uploads=await mkdtemp(path.join(tmpdir(),"flower-phase6-"));
const env={...common,APP_URL:base,UPLOAD_DIR:uploads};
const server=spawn(process.execPath,["node_modules/next/dist/bin/next","start","--hostname","127.0.0.1","--port",String(port)],{env,stdio:["ignore","pipe","pipe"]});
server.stdout.on("data",s=>process.stdout.write(s));server.stderr.on("data",s=>process.stderr.write(s));
let cookie="",checks=0;
const log=message=>{checks++;console.log("PASS",message);};
async function call(endpoint,{method="GET",body,status=200,admin=false,raw,headers={}}={}){
  const r=await fetch(base+endpoint,{method,headers:{Origin:base,...(body!==undefined?{"Content-Type":"application/json"}:{}),...(admin?{Cookie:cookie}:{}),...headers},body:body===undefined?raw:JSON.stringify(body),signal:AbortSignal.timeout(20000)});
  const result=await r.json();
  assert.equal(r.status,status,endpoint+" expected "+status+"; got "+r.status+" "+(result.error?.code||""));
  assert.equal(result.ok,status<400,endpoint);assert.equal(r.headers.get("cache-control"),"no-store");
  return {data:result.data,error:result.error,headers:r.headers};
}
const get=(endpoint,admin=false)=>call(endpoint,{admin}).then(r=>r.data);
const post=(endpoint,body,status=200,admin=false)=>call(endpoint,{method:"POST",body,status,admin});
const track=async receipt=>(await post("/api/orders/track",{trackingToken:receipt.trackingToken})).data;
const units=async (p,sku)=>(await get("/api/catalog/products/"+p)).variants.find(v=>v.skuId===sku).availableStock;
async function transition(id,expectedStatus,status,collectCod=false,http=200){
  return call("/api/admin/orders/"+id+"/status",{method:"PATCH",admin:true,body:{expectedStatus,status,collectCod},status:http});
}
try{
  let ready=false;for(let i=0;i<60;i++){try{if((await fetch(base+"/api/health",{signal:AbortSignal.timeout(2000)})).ok){ready=true;break;}}catch{}await new Promise(r=>setTimeout(r,500));}
  assert.ok(ready,"Start failed. Run npm run build first and check disposable DB.");
  assert.equal((await get("/api/shop/config")).simulationEnabled,true);
  assert.ok((await get("/api/catalog/categories")).length>=4);
  assert.ok((await get("/api/catalog/products?limit=50")).products.length>=10);
  log("real catalog, health and local payment config");
  await call("/api/admin/orders",{status:401});
  await post("/api/admin/login",{email:adminEmail,password:"invalid-test-password"},401);
  const login=await post("/api/admin/login",{email:adminEmail,password:adminPassword});
  cookie=login.headers.get("set-cookie").split(";")[0];assert.match(cookie,/^flower_admin=[a-f0-9]{64}$/);
  assert.equal((await get("/api/admin/session",true)).email,adminEmail);log("admin auth, wrong password and protected queue");
  const slug="classic-red-roses",product=await get("/api/catalog/products/"+slug);
  const v=product.variants.find(x=>x.availableStock>=5);assert.ok(v,"Need seeded stock; recreate only the disposable volume.");
  const addon=product.addons.find(x=>x.availableStock>=5);assert.ok(addon,"Need seeded compatible add-on");
  const pincode="500001",info=await get("/api/delivery/pincode?pincode="+pincode);assert.equal(info.serviceable,true);
  assert.equal((await get("/api/delivery/pincode?pincode=999999")).serviceable,false);
  const date=new Date(Date.parse(info.today)+2*86400000).toISOString().slice(0,10);
  const slots=(await post("/api/delivery/slots",{pincode,date})).data,slot=slots.find(s=>s.available>=5);assert.ok(slot);
  const cart={items:[{variantSkuId:v.skuId,quantity:1,addons:[{skuId:addon.skuId,quantity:1}],giftMessage:"Phase 6 test gift"}],pincode,deliverySlotInstanceId:slot.id,couponCode:"WELCOME10"};
  const q=(await post("/api/cart/validate",cart)).data;assert.ok(Number(q.discountAmount)>0);assert.match(q.totalAmount,/^\d+\.\d{2}$/);
  log("pincode, server-selected delivery slot, coupon, GST and authoritative quote");
  const customer={...cart,customerName:"Phase6 Customer",customerPhone:"9876543210",recipientName:"Phase6 Recipient",recipientPhone:"9876543211",addressLine1:"Disposable test address",city:"Hyderabad",state:"Telangana"};
  const checkout={...customer,checkoutIdempotencyKey:randomUUID(),paymentMethod:"COD"};
  await post("/api/checkout",{checkout,expectedTotal:"0.00"},409);
  const cod=(await post("/api/checkout",{checkout,expectedTotal:q.totalAmount},201)).data;
  const replay=(await post("/api/checkout",{checkout,expectedTotal:q.totalAmount})).data;
  assert.equal(replay.orderId,cod.orderId);assert.equal(replay.replayed,true);assert.equal(cod.totalAmount,q.totalAmount);
  await post("/api/checkout",{checkout:{...checkout,customerName:"different"},expectedTotal:q.totalAmount},409);
  assert.equal(await units(slug,v.skuId),v.availableStock-1);log("COD checkout, stale price rejection, idempotent replay and atomic stock hold");
  const filtered=await get("/api/admin/orders?date="+date+"&slotId="+slot.id+"&status=PLACED",true);
  assert.ok(filtered.orders.some(o=>o.id===cod.orderId));
  const detail=await get("/api/admin/orders/"+cod.orderId,true);assert.equal(detail.items[0].giftMessage,"Phase 6 test gift");
  await transition(cod.orderId,"PLACED","PACKED",false,409);
  for(const [a,b] of [["PLACED","CONFIRMED"],["CONFIRMED","PREPARING"],["PREPARING","PACKED"],["PACKED","OUT_FOR_DELIVERY"]])await transition(cod.orderId,a,b);
  await transition(cod.orderId,"OUT_FOR_DELIVERY","DELIVERED",false,409);
  await transition(cod.orderId,"OUT_FOR_DELIVERY","DELIVERED",true);
  const tracked=await track(cod);assert.equal(tracked.status,"DELIVERED");assert.equal(tracked.paymentStatus,"SUCCEEDED");
  for(const key of ["customerPhone","customerEmail","recipientName","recipientPhone","addressLine1","paymentReference","trackingToken"])assert.ok(!(key in tracked));
  assert.ok(tracked.history.some(x=>x.status==="DELIVERED"));log("admin queue filters, gift note, fulfilment, COD collection and private tracking");
  const online=async method=>{
    const fresh=(await post("/api/cart/validate",cart)).data;
    return (await post("/api/checkout",{checkout:{...customer,paymentMethod:method,checkoutIdempotencyKey:randomUUID()},expectedTotal:fresh.totalAmount},201)).data;
  };
  const failed=await online("UPI");
  const declined=(await post("/api/payments/simulate",{eventId:randomUUID(),trackingToken:failed.trackingToken,paymentReference:failed.paymentReference,status:"FAILED"})).data;
  assert.equal(declined.orderStatus,"CANCELLED");assert.equal(await units(slug,v.skuId),v.availableStock-1);log("failed payment releases held stock");
  const paid=await online("CARD"),eventId=randomUUID();
  const raw=JSON.stringify({eventId,paymentReference:paid.paymentReference,amount:paid.totalAmount,status:"SUCCEEDED"});
  const signature="sha256="+createHmac("sha256",Buffer.from(webhook,"hex")).update(raw).digest("hex");
  const payload={method:"POST",raw,headers:{"Content-Type":"application/json","X-Payment-Signature":signature}};
  const [first,second]=await Promise.all([call("/api/payments/webhook",payload),call("/api/payments/webhook",payload)]);
  assert.equal(first.data.orderStatus,"CONFIRMED");assert.notEqual(first.data.replayed,second.data.replayed);log("signed payment webhook and concurrent event replay");
  const expired=await online("UPI");
  // Actual PostgreSQL expiry timestamp, not a forged clock or direct DB update.
  const wait=Math.max(0,Date.parse(expired.paymentExpiresAt)-Date.now()+1500);
  const bytes=await readFile("public/images/products.png");
  const upload=await call("/api/admin/upload?product_id="+product.id+"&alt_text=Phase6&sort_order=999",{method:"POST",admin:true,raw:bytes,headers:{"Content-Type":"image/png"},status:201});
  assert.match(upload.data.object_key,/^products\/[a-f0-9-]+\.png$/);
  const media=await fetch(base+"/api/media/"+upload.data.object_key);assert.equal(media.status,200);assert.equal(media.headers.get("content-type"),"image/png");
  assert.deepEqual(Buffer.from(await media.arrayBuffer()),bytes);
  assert.ok((await get("/api/catalog/products/"+slug)).images.some(i=>i.objectKey===upload.data.object_key));
  await call("/api/admin/resources/images/"+upload.data.id,{method:"DELETE",admin:true});
  log("authenticated image upload, catalog metadata, exact media bytes and metadata deletion");
  console.log("Waiting for the one-minute disposable payment expiry...");
  await new Promise(r=>setTimeout(r,wait));
  await post("/api/admin/orders/expire",{limit:100},200,true);
  const timed=await track(expired);assert.equal(timed.status,"CANCELLED");assert.equal(timed.paymentStatus,"EXPIRED");
  assert.equal(await units(slug,v.skuId),v.availableStock-2);log("real payment deadline and scheduled expiry release");
  await call("/api/admin/logout",{method:"POST",admin:true});
  await call("/api/admin/session",{admin:true,status:401});log("session invalidation");
  if(process.env.PHASE6_BROWSER==="1"){
    const {browserJourney}=await import("./phase6-browser.mjs");
    await browserJourney({base,date,adminEmail,adminPassword});log("interactive browser customer checkout, tracking, admin fulfilment");
  }
  console.log("PASS:",checks,"live HTTP/integration groups plus Phase 3 and Phase 4 direct DB suites.");
}finally{
  if(server.exitCode===null){server.kill("SIGTERM");await new Promise(r=>server.once("exit",r));}
  await rm(uploads,{recursive:true,force:true});
}
