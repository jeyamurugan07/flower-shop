// HTTP-only checks of the real built UI + upload guard; no database connected.
import {spawn} from "node:child_process";
import {createServer} from "node:net";
import assert from "node:assert/strict";
const probe=createServer();
await new Promise((resolve,reject)=>{probe.once("error",reject);probe.listen(0,"127.0.0.1",resolve);});
const port=probe.address().port;await new Promise(resolve=>probe.close(resolve));const base="http://127.0.0.1:"+port;
const env={...process.env,APP_URL:base,DATABASE_URL:"invalid://offline-phase5",NEXT_TELEMETRY_DISABLED:"1"};
const server=spawn(process.execPath,["node_modules/next/dist/bin/next","start","--hostname","127.0.0.1","--port",String(port)],{env,stdio:["ignore","pipe","pipe"]});
server.stdout.on("data",s=>process.stdout.write(s));server.stderr.on("data",s=>process.stderr.write(s));
try{
  let ready=false;for(let i=0;i<50;i++){try{if((await fetch(base,{signal:AbortSignal.timeout(1000)})).ok){ready=true;break;}}catch{}await new Promise(r=>setTimeout(r,200));}
  assert.ok(ready,"Run npm run build first.");
  for(const path of ["/","/products","/products/classic-red-roses","/cart","/checkout","/confirmation","/track","/admin"]){
    const r=await fetch(base+path,{signal:AbortSignal.timeout(10000)}),html=await r.text();
    assert.equal(r.status,200);assert.match(r.headers.get("content-type")||"",/text\/html/);assert.match(html,/Petal &amp; Stem|Petal &amp;|Petal & Stem|Checking admin session|Loading flowers/);
    console.log("PASS 200",path);
  }
  for(const p of ["/images/hero.png","/images/products.png"]){
    const r=await fetch(base+p);assert.equal(r.status,200);assert.match(r.headers.get("content-type")||"",/image\/png/);assert.ok((await r.arrayBuffer()).byteLength>100000);console.log("PASS 200",p);
  }
  const upload=await fetch(base+"/api/admin/upload?product_id=1",{method:"POST",headers:{"Content-Type":"image/png"},body:"not a real image"});assert.equal(upload.status,401);assert.equal((await upload.json()).error.code,"AUTH_REQUIRED");console.log("PASS 401 unauthenticated upload");
  const missing=await fetch(base+"/api/media/products/00000000-0000-0000-0000-000000000000.png");assert.equal(missing.status,404);console.log("PASS 404 missing image");
  console.log("PASS: 12 Phase 5 HTTP page/media checks. No live DB or interactive browser was used.");
}finally{
  if(server.exitCode===null){server.kill("SIGTERM");await new Promise(r=>server.once("exit",r));}
}
