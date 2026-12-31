"use client";
import Link from "next/link";
import {useEffect,useState} from "react";
import {loadReceipt,saveReceipt,money} from "@/lib/client/cart";
import {api,send,errorMessage} from "@/lib/client/api";
import type {Receipt} from "@/lib/client/types";
import {Empty,Notice,Loading} from "@/components/shop/ui";
type PaymentResult={paymentStatus:string;orderStatus:string;orderId:string;replayed:boolean};
export default function Confirmation(){
  const [receipt,setReceipt]=useState<Receipt|null>(null),[ready,setReady]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState(""),[copied,setCopied]=useState(false);
  const [simulation,setSimulation]=useState(false);
  useEffect(()=>{const controller=new AbortController();api<{simulationEnabled:boolean}>("/api/shop/config",{signal:controller.signal}).then(x=>setSimulation(x.simulationEnabled)).catch(()=>{});return()=>controller.abort();},[]);
  useEffect(()=>{Promise.resolve().then(()=>{setReceipt(loadReceipt());setReady(true);});},[]);
  async function payment(status:"SUCCEEDED"|"FAILED"){
    if(!receipt||busy||!simulation)return;setBusy(true);setError("");
    try{
      const key="petal-payment-"+receipt.orderId;
      let event:{id:string;status:string}|null=JSON.parse(sessionStorage.getItem(key)||"null");
      if(event&&event.status!==status)throw Error("Retry the previous simulated result before selecting a different outcome.");
      if(!event){event={id:crypto.randomUUID(),status};sessionStorage.setItem(key,JSON.stringify(event));}
      const p=await send<PaymentResult>("/api/payments/simulate","POST",{eventId:event.id,trackingToken:receipt.trackingToken,paymentReference:receipt.paymentReference,status});
      const r={...receipt,status:p.orderStatus,paymentStatus:p.paymentStatus};saveReceipt(r);setReceipt(r);
    }catch(e){setError(errorMessage(e));}finally{setBusy(false);}
  }
  if(!ready)return <div className="container section"><Loading/></div>;
  if(!receipt)return <div className="container section"><Empty title="No recent order in this tab" detail="Use your private tracking code to find your order." href="/track" action="Track an order"/></div>;
  const pending=receipt.paymentMethod!=="COD"&&receipt.paymentStatus==="PENDING",failed=receipt.paymentStatus==="FAILED"||receipt.status==="CANCELLED";
  return <div className="container section narrow"><section className="confirmation-card"><div className="confirmation-icon">{failed?"!":pending?"⌛":"✓"}</div><p className="eyebrow">ORDER #{receipt.orderId}</p><h1>{failed?"Order cancelled":pending?"Order placed – payment pending":"Thank you for your order!"}</h1><p>{failed?"The order was cancelled. You can choose flowers again.":pending?(simulation?"Complete the local payment simulation to confirm your flowers.":"Online payment is unavailable; contact the store or wait for order expiry."):"Keep your tracking code to check your delivery status."}</p><dl className="receipt-details"><div><dt>Order status</dt><dd>{receipt.status.replaceAll("_"," ")}</dd></div><div><dt>Payment</dt><dd>{receipt.paymentMethod} · {receipt.paymentStatus}</dd></div><div><dt>Total</dt><dd>{money(receipt.totalAmount)}</dd></div></dl>
    {pending&&simulation&&<section className="mock-payment"><h3>Local payment simulator</h3><p>No real funds are transferred. Choose a simulated outcome.</p>{receipt.paymentExpiresAt&&<p className="small">Expires {new Date(receipt.paymentExpiresAt).toLocaleString("en-IN",{timeZone:"Asia/Kolkata"})} IST.</p>}<button className="button primary wide" disabled={busy} onClick={()=>void payment("SUCCEEDED")}>{busy?"Processing…":"Simulate successful payment"}</button><button className="button ghost wide" disabled={busy} onClick={()=>void payment("FAILED")}>Simulate declined payment</button></section>}
    {error&&<Notice message={error}/>}<div className="tracking-code"><label>Your private tracking code</label><code className="token">{receipt.trackingToken}</code><button className="button secondary" onClick={async()=>{try{await navigator.clipboard.writeText(receipt.trackingToken);setCopied(true);}catch{setError("Copy the tracking code manually.");}}}>{copied?"Copied ✓":"Copy code"}</button></div><Link href="/track" className="button primary wide">Track order →</Link><Link className="text-link" href="/products">Continue shopping</Link></section></div>;
}
