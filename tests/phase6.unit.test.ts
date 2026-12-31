import assert from "node:assert/strict";
import test from "node:test";
import {randomBytes} from "node:crypto";
import {publicConfig,simulationEnabled} from "../src/lib/deployment";
import {cookieHeader} from "../src/lib/auth";
import {requireSimulator} from "../src/lib/payments";
const names=["APP_URL","PUBLIC_DEPLOYMENT","PAYMENT_MODE","SESSION_SECRET","PAYMENT_WEBHOOK_SECRET","STORAGE_DRIVER","UPLOAD_DIR","DATABASE_URL","PAYMENT_EXPIRY_MINUTES"];
function config(run:()=>void){
  const old=Object.fromEntries(names.map(k=>[k,process.env[k]]));
  Object.assign(process.env,{APP_URL:"https://flowers.example.test",PUBLIC_DEPLOYMENT:"1",PAYMENT_MODE:"cod-only",
    SESSION_SECRET:randomBytes(32).toString("hex"),PAYMENT_WEBHOOK_SECRET:randomBytes(32).toString("hex"),
    STORAGE_DRIVER:"local",UPLOAD_DIR:"uploads",DATABASE_URL:"postgresql://flower_app:example@db:5432/flower_shop",PAYMENT_EXPIRY_MINUTES:"15"});
  try{run();}finally{for(const key of names){if(old[key]===undefined)delete process.env[key];else process.env[key]=old[key];}}
}
test("public deployment requires HTTPS, independently generated secrets and COD-only",()=>config(()=>{
  assert.equal(publicConfig().origin,"https://flowers.example.test");
  process.env.APP_URL="http://flowers.example.test";assert.throws(publicConfig,/HTTPS/);
  process.env.APP_URL="https://flowers.example.test";process.env.PAYMENT_MODE="simulation";assert.throws(publicConfig,/cod-only/);
  process.env.PAYMENT_MODE="cod-only";process.env.PAYMENT_WEBHOOK_SECRET=process.env.SESSION_SECRET;assert.throws(publicConfig,/differ/);
}));
test("simulator is disabled even for a loopback configured URL in public mode",()=>config(()=>{
  process.env.APP_URL="http://localhost:3000";process.env.PAYMENT_MODE="simulation";
  assert.equal(simulationEnabled(),false);assert.throws(requireSimulator,/disabled/);
  delete process.env.PUBLIC_DEPLOYMENT;assert.equal(simulationEnabled(),true);requireSimulator();
}));
test("HTTPS admin cookie has Secure, HttpOnly, SameSite Strict; payment config is fail closed",()=>config(()=>{
  assert.match(cookieHeader("x"),/; Secure/);assert.match(cookieHeader("x"),/HttpOnly/);assert.match(cookieHeader("x"),/SameSite=Strict/);
  process.env.STORAGE_DRIVER="s3";assert.throws(publicConfig,/local/);process.env.STORAGE_DRIVER="local";
  process.env.DATABASE_URL="not-a-url";assert.throws(publicConfig,/PostgreSQL/);
}));
