"use client";
import {useSyncExternalStore} from "react";
import Decimal from "decimal.js";
import type {CartLine,CartState,DeliverySelection,Receipt} from "./types";
const KEY="petal-stem-cart-v1";
const EVENT="petal-cart-change";
const empty:CartState={lines:[],delivery:null,coupon:""};
let memory:CartState=empty;
let lastRaw:string|null|undefined;
let cached:CartState=empty;
function getServer(){return empty;}
function getSnapshot():CartState{
  if(typeof window==="undefined")return empty;
  try{
    const raw=window.localStorage.getItem(KEY);
    if(raw!==lastRaw){
      lastRaw=raw;
      if(!raw)cached=empty;
      else {
        try{const x=JSON.parse(raw) as CartState;cached=Array.isArray(x.lines)&&typeof x.coupon==="string"?x:empty;}
        catch{cached=empty;}
      }
      memory=cached;
    }
    return cached;
  }catch{return memory;}
}
function subscribe(listener:()=>void){window.addEventListener(EVENT,listener);window.addEventListener("storage",listener);return()=>{window.removeEventListener(EVENT,listener);window.removeEventListener("storage",listener);};}
function setCart(next:CartState){
  memory=next;
  try{
    const raw=JSON.stringify(next);
    window.localStorage.setItem(KEY,raw);
    lastRaw=raw;cached=next;
  }catch{/* keep current tab state even if browser blocks storage */}
  window.dispatchEvent(new Event(EVENT));
}
export function useCart(){return useSyncExternalStore(subscribe,getSnapshot,getServer);}
export function addLine(line:CartLine){const c=getSnapshot();if(c.lines.length>=50)throw Error("Your cart already has 50 lines.");setCart({...c,lines:[...c.lines,line]});}
export function removeLine(lineId:string){const c=getSnapshot();setCart({...c,lines:c.lines.filter(l=>l.lineId!==lineId)});}
export function setQuantity(lineId:string,quantity:number){const c=getSnapshot();setCart({...c,lines:c.lines.map(l=>l.lineId===lineId?{...l,quantity:Math.min(100,l.availableStock,Math.max(1,Math.trunc(quantity)))}:l)});}
export function setDelivery(delivery:DeliverySelection|null){setCart({...getSnapshot(),delivery});}
export function setCoupon(coupon:string){setCart({...getSnapshot(),coupon:coupon.toUpperCase().trim()});}
export function clearCart(){setCart(empty);}
export function cartPayload(c:CartState,delivery=c.delivery){
  if(!delivery)throw Error("Select a delivery slot first.");
  return {items:c.lines.map(l=>({variantSkuId:l.variantSkuId,quantity:l.quantity,
    ...(l.giftMessage.trim()?{giftMessage:l.giftMessage.trim()}:{}),addons:l.addons.map(a=>({skuId:a.skuId,quantity:a.quantity}))})),
    pincode:delivery.pincode,deliverySlotInstanceId:delivery.slot.id,...(c.coupon?{couponCode:c.coupon}:{})};
}
export function estimate(c:CartState):string{
  return c.lines.reduce((sum,l)=>sum.plus(new Decimal(l.unitPrice).mul(l.quantity)).plus(l.addons.reduce((a,x)=>a.plus(new Decimal(x.unitPrice).mul(x.quantity)),new Decimal(0))),new Decimal(0)).toFixed(2);
}
export function money(amount:string|number):string{
  try{return new Intl.NumberFormat("en-IN",{style:"currency",currency:"INR",maximumFractionDigits:2,minimumFractionDigits:0}).format(Number(amount));}
  catch{return "₹"+amount;}
}
export function istDate(date:string):string {return new Date(date+"T12:00:00+05:30").toLocaleDateString("en-IN",{day:"numeric",month:"short",year:"numeric",timeZone:"Asia/Kolkata"});}
const RECEIPT="petal-stem-receipt";
export function saveReceipt(r:Receipt){sessionStorage.setItem(RECEIPT,JSON.stringify(r));}
export function loadReceipt():Receipt|null{try{return JSON.parse(sessionStorage.getItem(RECEIPT)||"null");}catch{return null;}}
export function checkoutAttemptKey(fingerprint:string):string{
  const key="petal-stem-attempt";
  const existing=sessionStorage.getItem(key);
  if(existing){const p=JSON.parse(existing) as {fingerprint:string;id:string};if(p.fingerprint===fingerprint)return p.id;throw Error("An earlier checkout may still be pending. Retry with the same details, or verify the earlier order before starting a new checkout.");}
  const id=crypto.randomUUID();sessionStorage.setItem(key,JSON.stringify({fingerprint,id}));return id;
}
export function clearCheckoutAttempt(){sessionStorage.removeItem("petal-stem-attempt");}
export async function fingerprint(value:unknown){const hash=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(JSON.stringify(value)));return Array.from(new Uint8Array(hash),v=>v.toString(16).padStart(2,"0")).join("");}
