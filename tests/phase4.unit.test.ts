import assert from "node:assert/strict";
import test from "node:test";
import { randomBytes } from "node:crypto";
import { ApiError, errorResponse, json, parseJson, readBody, requireSameOrigin, rateLimit, secret } from "../src/lib/http";
import { cookieHeader,tokenDigest,requireAdmin,passwordChangeSchema } from "../src/lib/auth";
import { signWebhook,verifyWebhook,webhookSchema,moneySchema,requireSimulator } from "../src/lib/payments";
import { validTransition,transitionSchema } from "../src/lib/orders";
import { ShopError } from "../src/lib/errors";

process.env.SESSION_SECRET=randomBytes(32).toString("hex");
process.env.PAYMENT_WEBHOOK_SECRET=randomBytes(32).toString("hex");
process.env.APP_URL="http://localhost:3000";
process.env.PAYMENT_MODE="simulation";
test("signed webhook rejects altered content, invalid prefix, missing signature and wrong length",()=>{
  const raw='{"amount":"123.00"}',sig=signWebhook(raw);
  assert.match(sig,/^sha256=[a-f0-9]{64}$/);
  assert.equal(verifyWebhook(raw,sig),true);
  assert.equal(verifyWebhook(raw.replace("123","124"),sig),false);
  assert.equal(verifyWebhook(raw,sig.slice(0,-1)),false);
  assert.equal(verifyWebhook(raw,null),false);
  assert.equal(verifyWebhook(raw,"sha1="+sig.slice(7)),false);
});
test("webhook schema accepts only terminal mock payment outcomes and exact amount strings",()=>{
  const v={eventId:"447d6965-271b-46a8-954e-35a1f5a9cda0",paymentReference:"6562f6e9-f566-42a5-9894-a806a174b5fb",amount:"123.00",status:"SUCCEEDED"};
  assert.equal(webhookSchema.safeParse(v).success,true);
  for(const amount of ["123.0","0123.00","1e4","-1.00",123.00,"100000000.00"]) assert.equal(webhookSchema.safeParse({...v,amount}).success,false);
  assert.equal(webhookSchema.safeParse({...v,status:"PENDING"}).success,false);
  assert.equal(webhookSchema.safeParse({...v,cardNumber:"123"}).success,false);
  assert.equal(moneySchema.safeParse("0.00").success,true);
});
test("session digest is secret-keyed; cookies are scoped HttpOnly and SameSite Strict",()=>{
  const raw=randomBytes(32).toString("hex"),h=tokenDigest(raw);
  assert.match(h,/^[a-f0-9]{64}$/);
  assert.notEqual(h,raw);
  assert.equal(tokenDigest(raw),h);
  const c=cookieHeader(raw);
  assert.match(c,/HttpOnly/);assert.match(c,/SameSite=Strict/);assert.match(c,/Path=\//);
  assert.match(cookieHeader("",true),/Max-Age=0/);
  const old=process.env.APP_URL;
  process.env.APP_URL="https://localhost:3000";
  try { assert.match(cookieHeader(raw),/; Secure/); } finally {process.env.APP_URL=old;}
});
test("admin request without a valid cookie is rejected before database access",async()=>{
  await assert.rejects(requireAdmin(new Request("http://localhost:3000/api/admin/session")), (e:unknown)=>e instanceof ApiError&&e.status===401);
  await assert.rejects(requireAdmin(new Request("http://localhost:3000/api/admin/session",{headers:{Cookie:"flower_admin=injected"}})), (e:unknown)=>e instanceof ApiError&&e.status===401);
});
test("password changes enforce minimum and bcrypt byte length",()=>{
  assert.equal(passwordChangeSchema.safeParse({currentPassword:"original",newPassword:"StrongLocalPassword!1"}).success,true);
  assert.equal(passwordChangeSchema.safeParse({currentPassword:"original",newPassword:"short"}).success,false);
  assert.equal(passwordChangeSchema.safeParse({currentPassword:"old",newPassword:"😀".repeat(20)}).success,false);
});
test("cross-origin mutations rejected; JSON body required and limited",async()=>{
  const req=(body:string,headers:Record<string,string>={"Content-Type":"application/json"})=>new Request("http://localhost:3000/api",{method:"POST",headers,body});
  assert.throws(()=>requireSameOrigin(req("{}",{Origin:"https://untrusted.example"})), (e:unknown)=>e instanceof ApiError&&e.status===403);
  assert.throws(()=>requireSameOrigin(req("{}",{"sec-fetch-site":"cross-site"})), (e:unknown)=>e instanceof ApiError&&e.status===403);
  assert.deepEqual(await json(req('{"a":1}',{"Content-Type":"application/json",Origin:"http://localhost:3000"})),{a:1});
  await assert.rejects(readBody(req("{}",{"Content-Type":"text/plain"})),(e:unknown)=>e instanceof ApiError&&e.status===415);
  await assert.rejects(readBody(req("{}".repeat(10)),5),(e:unknown)=>e instanceof ApiError&&e.status===413);
  assert.throws(()=>parseJson("{"),(e:unknown)=>e instanceof ApiError&&e.status===400);
});
test("error response hides driver SQL, query detail and credentials",async()=>{
  const r=errorResponse({code:"23505",detail:"private data",query:"sensitive SQL"});
  assert.equal(r.status,409);
  const text=await r.text();
  assert.ok(!text.includes("private data")&&!text.includes("sensitive SQL"));
  assert.equal(r.headers.get("cache-control"),"no-store");
  assert.equal(errorResponse(new ShopError("PRICE_CHANGED","Refresh quote.")).status,409);
});
test("status transitions forbid skipping preparation and leaving terminal states",()=>{
  assert.equal(validTransition("PLACED","CONFIRMED"),true);
  assert.equal(validTransition("CONFIRMED","PREPARING"),true);
  assert.equal(validTransition("PLACED","DELIVERED"),false);
  assert.equal(validTransition("DELIVERED","CANCELLED"),false);
  assert.equal(validTransition("OUT_FOR_DELIVERY","DELIVERED"),true);
  assert.equal(transitionSchema.safeParse({expectedStatus:"PACKED",status:"OUT_FOR_DELIVERY",collectCod:false}).success,true);
});
test("simulator is local only and secrets must be independent",()=>{
  assert.doesNotThrow(requireSimulator);
  const old=process.env.APP_URL;
  process.env.APP_URL="https://flower.example";
  try { assert.throws(requireSimulator,/disabled/); } finally {process.env.APP_URL=old;}
  const key=process.env.SESSION_SECRET;
  process.env.SESSION_SECRET=process.env.PAYMENT_WEBHOOK_SECRET;
  try { assert.throws(()=>secret("SESSION_SECRET"),/must differ/); } finally {process.env.SESSION_SECRET=key;}
});
test("bounded rate limit resets after window",()=>{
  rateLimit("test-bucket",2,1000,1000);rateLimit("test-bucket",2,1000,1500);
  assert.throws(()=>rateLimit("test-bucket",2,1000,1600), (e:unknown)=>e instanceof ApiError&&e.status===429);
  assert.doesNotThrow(()=>rateLimit("test-bucket",2,1000,2000));
});
