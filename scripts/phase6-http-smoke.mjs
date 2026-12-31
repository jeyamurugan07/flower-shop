// Public-mode security checks against a built local server; no DB connection.
import {spawn} from "node:child_process";
import {randomBytes,randomUUID} from "node:crypto";
import {createServer} from "node:net";
import assert from "node:assert/strict";
const probe=createServer();await new Promise((r,j)=>{probe.once("error",j);probe.listen(0,"127.0.0.1",r);});
const port=probe.address().port;await new Promise(r=>probe.close(r));
const base="http://127.0.0.1:"+port,origin="https://flowers.example.test";
const env={...process.env,APP_URL:origin,PUBLIC_DEPLOYMENT:"1",PAYMENT_MODE:"cod-only",DATABASE_URL:"invalid://offline-phase6",SESSION_SECRET:randomBytes(32).toString("hex"),PAYMENT_WEBHOOK_SECRET:randomBytes(32).toString("hex"),NEXT_TELEMETRY_DISABLED:"1"};
const server=spawn(process.execPath,["node_modules/next/dist/bin/next","start","--hostname","127.0.0.1","--port",String(port)],{env,stdio:["ignore","pipe","pipe"]});
server.stdout.on("data",s=>process.stdout.write(s));server.stderr.on("data",s=>process.stderr.write(s));
try{
  let ready=false;for(let i=0;i<50;i++){try{if((await fetch(base,{signal:AbortSignal.timeout(1000)})).ok){ready=true;break;}}catch{}await new Promise(r=>setTimeout(r,200));}
  assert.ok(ready,"Build the app first.");
  const r=await fetch(base);assert.equal(r.status,200);assert.equal(r.headers.get("x-frame-options"),"DENY");assert.equal(r.headers.get("x-content-type-options"),"nosniff");
  assert.match(r.headers.get("content-security-policy")||"",/frame-ancestors 'none'/);assert.equal(r.headers.get("referrer-policy"),"no-referrer");
  assert.equal(r.headers.get("x-powered-by"),null);console.log("PASS security headers");
  const post=(body)=>({method:"POST",headers:{"Content-Type":"application/json",Origin:origin},body:JSON.stringify(body)});
  const cfg=await fetch(base+"/api/shop/config");assert.equal(cfg.status,200);assert.equal(cfg.headers.get("cache-control"),"no-store");
  assert.equal((await cfg.json()).data.simulationEnabled,false);console.log("PASS public config disables simulation");
  for(const endpoint of ["/api/payments/simulate","/api/payments/webhook"]){
    const result=await fetch(base+endpoint,post({}));assert.equal(result.status,503);assert.equal((await result.json()).error.code,"SIMULATOR_DISABLED");console.log("PASS simulator disabled",endpoint);
  }
  const checkout={items:[{variantSkuId:"1",quantity:1}],pincode:"500001",deliverySlotInstanceId:"1",
    checkoutIdempotencyKey:randomUUID(),customerName:"Test",customerPhone:"9876543210",recipientName:"Test",recipientPhone:"9876543211",addressLine1:"Test",city:"Hyderabad",state:"Telangana",paymentMethod:"UPI"};
  const payment=await fetch(base+"/api/checkout",post({checkout,expectedTotal:"100.00"}));assert.equal(payment.status,503);assert.equal((await payment.json()).error.code,"SIMULATOR_DISABLED");console.log("PASS online checkout rejected before database access");
  const logout=await fetch(base+"/api/admin/logout",{method:"POST",headers:{Origin:origin}});assert.equal(logout.status,200);assert.match(logout.headers.get("set-cookie")||"",/; Secure/);console.log("PASS HTTPS secure session cookie");
  console.log("PASS: 6 public-mode security checks (no database touched).");
}finally{if(server.exitCode===null){server.kill("SIGTERM");await new Promise(r=>server.once("exit",r));}}
