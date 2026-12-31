import assert from "node:assert/strict";
import test from "node:test";
import {mkdtemp,readFile,rm} from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {LocalImageStorage,detectImage,safeKey,readImage,MAX_IMAGE_BYTES} from "../src/lib/storage/local";
import {cartPayload,estimate,fingerprint,money,istDate} from "../src/lib/client/cart";
import type {CartState} from "../src/lib/client/types";
const cart:CartState={lines:[{lineId:"test",productId:"1",slug:"classic-red-roses",name:"Roses",variantSkuId:"1",variantLabel:"12",unitPrice:"599.00",gstRate:"0.00",quantity:2,availableStock:10,giftMessage:" Happy birthday ",addons:[{skuId:"21",name:"Card",unitPrice:"79.00",gstRate:"18.00",quantity:1}]}],delivery:{pincode:"500001",date:"2026-12-29",slot:{id:"5",date:"2026-12-29",startTime:"09:00:00",endTime:"12:00:00",label:"Morning",zone:"Central",available:10,fee:"49.00",gstRate:"0.00"}},coupon:"WELCOME10"};
test("cart payload contains IDs and quantities, no client-controlled prices or PII",()=>{
  const p=cartPayload(cart);assert.deepEqual(p,{items:[{variantSkuId:"1",quantity:2,giftMessage:"Happy birthday",addons:[{skuId:"21",quantity:1}]}],pincode:"500001",deliverySlotInstanceId:"5",couponCode:"WELCOME10"});
  assert.equal(estimate(cart),"1277.00");
  assert.throws(()=>cartPayload({...cart,delivery:null}),/delivery slot/);
});
test("checkout fingerprint changes with expected total and retains identical request fingerprint",async()=>{
  const a=await fingerprint({cart:cartPayload(cart),expectedTotal:"1326.00"});
  assert.equal(a,await fingerprint({cart:cartPayload(cart),expectedTotal:"1326.00"}));
  assert.notEqual(a,await fingerprint({cart:cartPayload(cart),expectedTotal:"1327.00"}));
  assert.match(a,/^[a-f0-9]{64}$/);
  assert.match(money("599.00"),/599/);
  assert.match(istDate("2026-12-29"),/29 Dec 2026/);
});
test("local image adapter rejects traversal and nonimage formats; stores and reads actual PNG",async()=>{
  const temp=await mkdtemp(path.join(os.tmpdir(),"flower-img-")),old=process.env.UPLOAD_DIR;process.env.UPLOAD_DIR=temp;
  try{
    const storage=new LocalImageStorage();
    const data=await readFile("public/images/hero.png");
    assert.equal(detectImage(data),"image/png");
    assert.equal(detectImage(Buffer.from("<svg><script/></svg>")),null);
    assert.equal(safeKey("../secrets"),false);
    assert.equal(safeKey("products/../../.env"),false);
    await assert.rejects(storage.put(data,"image/jpeg"),/valid JPEG/);
    await assert.rejects(storage.put(Buffer.alloc(MAX_IMAGE_BYTES+1),"image/png"),/5 MB/);
    const saved=await storage.put(data,"image/png");assert.equal(safeKey(saved.objectKey),true);assert.equal(saved.contentType,"image/png");
    const result=await storage.read(saved.objectKey);assert.deepEqual(result.data,data);
    await assert.rejects(storage.read("../.env"),/not found/);
    await storage.remove(saved.objectKey);await assert.rejects(storage.read(saved.objectKey),/not found/);
  }finally{if(old===undefined)delete process.env.UPLOAD_DIR;else process.env.UPLOAD_DIR=old;await rm(temp,{recursive:true,force:true});}
});
test("upload request is bounded, MIME-checked and preserves raw image bytes",async()=>{
  const data=await readFile("public/images/hero.png");
  const request=new Request("http://localhost/api/admin/upload",{method:"POST",headers:{"Content-Type":"image/png"},body:new Uint8Array(data)});
  const result=await readImage(request);assert.deepEqual(result.data,data);
  await assert.rejects(readImage(new Request("http://localhost/api/admin/upload",{method:"POST",headers:{"Content-Type":"image/svg+xml"},body:"<svg/>"})),/JPEG/);
  await assert.rejects(readImage(new Request("http://localhost/api/admin/upload",{method:"POST",headers:{"Content-Type":"image/png","Content-Length":String(MAX_IMAGE_BYTES+1)},body:"abc"})),/5 MB/);
});
