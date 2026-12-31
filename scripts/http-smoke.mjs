// Start a built local server with deliberately invalid database config. Tests
// routing, error/status contracts, validation and guards without touching DB.
import {spawn} from "node:child_process";
import {randomBytes,createHmac} from "node:crypto";
import {createServer} from "node:net";
import assert from "node:assert/strict";
const probe=createServer();
await new Promise((resolve,reject)=>{probe.once("error",reject);probe.listen(0,"127.0.0.1",resolve);});
const port=probe.address().port;
await new Promise(resolve=>probe.close(resolve));
const base="http://127.0.0.1:"+port,webhook=randomBytes(32).toString("hex");
const env={...process.env,APP_URL:base,PUBLIC_DEPLOYMENT:"0",PAYMENT_MODE:"simulation",SESSION_SECRET:randomBytes(32).toString("hex"),
  PAYMENT_WEBHOOK_SECRET:webhook,DATABASE_URL:"invalid://offline-smoke",NEXT_TELEMETRY_DISABLED:"1"};
const server=spawn(process.execPath,["node_modules/next/dist/bin/next","start","--hostname","127.0.0.1","--port",String(port)],{env,stdio:["ignore","pipe","pipe"]});
server.stdout.on("data",s=>process.stdout.write(s));
server.stderr.on("data",s=>process.stderr.write(s));
try{
  let ready=false;
  for(let i=0;i<50;i++){
    try{const r=await fetch(base,{signal:AbortSignal.timeout(1000)});if(r.ok){ready=true;break;}}catch{}
    await new Promise(r=>setTimeout(r,200));
  }
  assert.ok(ready,"Build first with npm run build; server failed to start.");
  async function check(path,status,init){
    const r=await fetch(base+path,{...init,signal:AbortSignal.timeout(10000)});
    const b=await r.json();
    assert.equal(r.status,status,JSON.stringify(b));
    assert.equal(r.headers.get("cache-control"),"no-store");
    console.log("PASS",r.status,path,b.error?.code??"OK");
  }
  const post=(body,headers={})=>({method:"POST",headers:{"Content-Type":"application/json",...headers},body});
  await check("/api/admin/session",401);
  await check("/api/admin/orders",401);
  await check("/api/admin/resources/categories",401);
  await check("/api/admin/login",403,post('{"email":"x@example.com","password":"x"}',{Origin:"https://wrong.example"}));
  await check("/api/admin/login",400,post("{"));
  await check("/api/cart/validate",415,{method:"POST",headers:{"Content-Type":"text/plain"},body:"{}"});
  await check("/api/checkout",400,post('{"expectedTotal":"1e3","checkout":{}}'));
  await check("/api/payments/webhook",401,post("{}"));
  const raw="{}";
  const sig="sha256="+createHmac("sha256",Buffer.from(webhook,"hex")).update(raw).digest("hex");
  await check("/api/payments/webhook",400,post(raw,{"X-Payment-Signature":sig}));
  await check("/api/catalog/products?unexpected=yes",400);
  await check("/api/delivery/pincode?pincode=123",400);
  await check("/api/admin/logout",200,{method:"POST"});
  await check("/api/health",503);
  console.log("PASS: 13 offline HTTP checks (no database touched).");
} finally{
  if(server.exitCode===null){server.kill("SIGTERM");await new Promise(r=>server.once("exit",r));}
}
