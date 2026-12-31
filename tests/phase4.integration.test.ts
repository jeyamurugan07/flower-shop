// Isolated disposable seeded PostgreSQL only: creates test catalog and order/audit rows.
import assert from "node:assert/strict";
import test from "node:test";
import {randomBytes,randomUUID} from "node:crypto";
import {checkDatabase,closePool,query} from "../src/lib/db";
import {login,requireAdmin,logout} from "../src/lib/auth";
import {createResource,updateResource,deleteResource,getResource,updateStock} from "../src/lib/admin/resources";
import {productDetail,checkPincode} from "../src/lib/catalog";
import {listDeliverySlots} from "../src/lib/delivery";
import {quoteCart,createOrder,cancelUnpaidOrder} from "../src/lib/checkout";
import {simulatePayment,processSignedWebhook,signWebhook} from "../src/lib/payments";
import {trackOrder,updateOrderStatus} from "../src/lib/orders";

test("live admin session, catalog CRUD, checkout, webhook replay, release, COD collection and fulfilment",{
  skip:process.env.PHASE4_ALLOW_DB_TEST!=="1"?"Opt in only on a disposable seeded database with PHASE4_ALLOW_DB_TEST=1":false,
  timeout:120_000,
},async()=>{
  process.env.SESSION_SECRET=randomBytes(32).toString("hex");
  process.env.PAYMENT_WEBHOOK_SECRET=randomBytes(32).toString("hex");
  process.env.PAYMENT_MODE="simulation";
  process.env.APP_URL="http://localhost:3000";
  const fixtures:{resource:string;id:string}[]=[];
  const unpaid=new Set<string>();
  let adminId:string|undefined;
  let session:Request|undefined;
  const suffix=randomUUID().replaceAll("-","").slice(0,12);
  async function create(resource:string,body:unknown){
    const r=await createResource(resource,body,adminId!);
    const id=String(r.id);fixtures.push({resource,id});return id;
  }
  try{
    await checkDatabase();
    const auth=await login({email:process.env.PHASE4_TEST_ADMIN_EMAIL??"admin@flowershop.local",
      password:process.env.PHASE4_TEST_ADMIN_PASSWORD??"Admin@Flower123!"});
    adminId=auth.admin.id;
    session=new Request("http://localhost:3000/api/admin/session",{headers:{Cookie:"flower_admin="+auth.token}});
    assert.equal((await requireAdmin(session)).id,adminId);
    const categoryBody={name:"Phase 4 Test "+suffix,slug:"phase4-"+suffix,description:"Test category",sort_order:999,is_active:true};
    const categoryId=await create("categories",categoryBody);
    await updateResource("categories",categoryId,{...categoryBody,description:"Updated"},adminId);
    assert.equal((await getResource("categories",categoryId)).description,"Updated");
    const productBody={category_id:categoryId,name:"Test flowers",slug:"phase4-flower-"+suffix,description:"Test",care_instructions:"",is_featured:false,is_active:true};
    const productId=await create("products",productBody);
    const sku=await create("variants",{product_id:productId,code:"TEST-"+suffix.toUpperCase(),label:"Test variant",size_label:"S",
      stem_count:1,sort_order:0,unit_price:"100.00",gst_rate:"0.00",stock_on_hand:5,is_active:true});
    const addon=await create("addons",{code:"ADD-"+suffix.toUpperCase(),name:"Test addon "+suffix,description:"Test",unit_price:"20.00",
      gst_rate:"18.00",stock_on_hand:5,is_active:true});
    await createResource("product-addons",{product_id:productId,addon_sku_id:addon},adminId);
    fixtures.push({resource:"product-addons",id:productId+":"+addon});
    assert.equal((await productDetail(productBody.slug)).slug,productBody.slug);
    assert.equal((await checkPincode("500001")).serviceable,true);
    const {rows:[date]}=await query<{date:string}>("SELECT ((clock_timestamp() AT TIME ZONE 'Asia/Kolkata')::date+1)::text AS date");
    const slots=await listDeliverySlots("500001",date.date);
    const slot=slots.find(s=>s.available>=3);assert.ok(slot,"Need three available slots in seeded 500001 zone.");
    const cart={items:[{variantSkuId:sku,quantity:1,addons:[{skuId:addon,quantity:1}]}],pincode:"500001",deliverySlotInstanceId:slot.id};
    const input={...cart,customerName:"Phase4 Test",customerPhone:"9876543210",recipientName:"Phase4 Test",
      recipientPhone:"9876543211",addressLine1:"Disposable sample",city:"Hyderabad",state:"Telangana"};
    const quote=await quoteCart(cart);
    await assert.rejects(createOrder({...input,checkoutIdempotencyKey:randomUUID(),paymentMethod:"UPI"},"0.00"),/total changed/);
    async function place(method:"UPI"|"CARD"|"COD"){
      const body={...input,checkoutIdempotencyKey:randomUUID(),paymentMethod:method};
      const r=await createOrder(body,quote.totalAmount);unpaid.add(r.orderId);
      const retry=await createOrder(body,quote.totalAmount);assert.equal(retry.orderId,r.orderId);assert.equal(retry.replayed,true);
      return r;
    }
    const failed=await place("CARD");
    await assert.rejects(updateStock(sku,{expected_stock_on_hand:5,stock_on_hand:0},adminId),/reserved/);
    const decline=await simulatePayment({eventId:randomUUID(),trackingToken:failed.trackingToken,paymentReference:failed.paymentReference,status:"FAILED"});
    assert.equal(decline.orderStatus,"CANCELLED");unpaid.delete(failed.orderId);
    assert.equal((await getResource("variants",sku)).available_stock,5);
    const paid=await place("UPI");
    const eventId=randomUUID();
    const wrong=JSON.stringify({eventId,paymentReference:paid.paymentReference,amount:"0.00",status:"SUCCEEDED"});
    await assert.rejects(processSignedWebhook(wrong,signWebhook(wrong)),/amount/);
    const good=JSON.stringify({eventId,paymentReference:paid.paymentReference,amount:paid.totalAmount,status:"SUCCEEDED"});
    const [r1,r2]=await Promise.all([processSignedWebhook(good,signWebhook(good)),processSignedWebhook(good,signWebhook(good))]);
    assert.equal(r1.orderStatus,"CONFIRMED");assert.equal(r2.orderStatus,"CONFIRMED");assert.notEqual(r1.replayed,r2.replayed);
    unpaid.delete(paid.orderId);
    const altered=JSON.stringify({eventId,paymentReference:paid.paymentReference,amount:paid.totalAmount,status:"FAILED"});
    await assert.rejects(processSignedWebhook(altered,signWebhook(altered)),/different payload/);
    const publicOrder=await trackOrder({trackingToken:paid.trackingToken});
    assert.equal(publicOrder.status,"CONFIRMED");assert.ok(!("customerPhone" in publicOrder));
    await assert.rejects(updateOrderStatus(paid.orderId,{expectedStatus:"CONFIRMED",status:"CANCELLED"},adminId));
    const cod=await place("COD");
    await updateOrderStatus(cod.orderId,{expectedStatus:"PLACED",status:"CONFIRMED"},adminId);
    unpaid.delete(cod.orderId); // stock is consumed at PREPARING; cannot cancel after this point.
    for(const orderId of [paid.orderId,cod.orderId]){
      await updateOrderStatus(orderId,{expectedStatus:"CONFIRMED",status:"PREPARING"},adminId);
      await updateOrderStatus(orderId,{expectedStatus:"PREPARING",status:"PACKED"},adminId);
      await updateOrderStatus(orderId,{expectedStatus:"PACKED",status:"OUT_FOR_DELIVERY"},adminId);
    }
    await assert.rejects(updateOrderStatus(cod.orderId,{expectedStatus:"OUT_FOR_DELIVERY",status:"DELIVERED"},adminId),/cash collection/i);
    await updateOrderStatus(cod.orderId,{expectedStatus:"OUT_FOR_DELIVERY",status:"DELIVERED",collectCod:true},adminId);
    await updateOrderStatus(paid.orderId,{expectedStatus:"OUT_FOR_DELIVERY",status:"DELIVERED"},adminId);
    const tracked=await trackOrder({trackingToken:cod.trackingToken});
    assert.equal(tracked.status,"DELIVERED");assert.equal(tracked.paymentStatus,"SUCCEEDED");
    assert.equal((await getResource("variants",sku)).available_stock,3);
  } finally{
    if(adminId){
      for(const id of unpaid) {try{await cancelUnpaidOrder(id,"PHASE4_TEST_CLEANUP");}catch{/* retain audit on failure */}}
      for(const f of fixtures.reverse()) {try{await deleteResource(f.resource,f.id,adminId);}catch{/* retain fixtures on failure */}}
    }
    if(session){await logout(session);await assert.rejects(requireAdmin(session),/invalid or expired/);}
    await closePool();
  }
});
