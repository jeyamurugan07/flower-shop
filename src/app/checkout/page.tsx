"use client";
import Link from "next/link";
import {useRouter} from "next/navigation";
import {useEffect,useState} from "react";
import {useCart,cartPayload,clearCart,checkoutAttemptKey,clearCheckoutAttempt,fingerprint,saveReceipt,money} from "@/lib/client/cart";
import {useQuote} from "@/lib/client/use-quote";
import {api,send,ClientApiError,errorMessage} from "@/lib/client/api";
import type {Receipt} from "@/lib/client/types";
import {Summary} from "@/components/shop/summary";
import {PageTitle,Notice,Empty} from "@/components/shop/ui";

export default function CheckoutPage(){
  const router=useRouter(),cart=useCart(),{quote,error:quoteError,loading,refresh}=useQuote(cart);
  const [method,setMethod]=useState("COD"),[busy,setBusy]=useState(false),[error,setError]=useState(""),[confirmed,setConfirmed]=useState(""),[receipt,setReceipt]=useState<Receipt|null>(null);
  const [simulation,setSimulation]=useState(false);
  useEffect(()=>{const controller=new AbortController();api<{simulationEnabled:boolean}>("/api/shop/config",{signal:controller.signal}).then(x=>setSimulation(x.simulationEnabled)).catch(()=>{});return()=>controller.abort();},[]);
  const confirmationKey=quote&&cart.delivery?JSON.stringify({cart:cartPayload(cart),total:quote.totalAmount,method}):"";
  async function submit(e:React.FormEvent<HTMLFormElement>){
    e.preventDefault();if(!quote||confirmed!==confirmationKey||busy)return;
    const f=new FormData(e.currentTarget),v=(key:string)=>String(f.get(key)||"").trim();
    setBusy(true);setError("");
    try{
      const checkout={...cartPayload(cart),customerName:v("customerName"),customerPhone:v("customerPhone"),
        ...(v("customerEmail")?{customerEmail:v("customerEmail")}:{}) ,recipientName:v("recipientName"),recipientPhone:v("recipientPhone"),
        addressLine1:v("addressLine1"),...(v("addressLine2")?{addressLine2:v("addressLine2")}:{}) ,
        ...(v("landmark")?{landmark:v("landmark")}:{}) ,city:v("city"),state:v("state"),
        ...(v("deliveryInstructions")?{deliveryInstructions:v("deliveryInstructions")}:{}) ,paymentMethod:method};
      const expectedTotal=quote.totalAmount;
      const key=checkoutAttemptKey(await fingerprint({checkout,expectedTotal}));
      const result=await send<Receipt>("/api/checkout","POST",{checkout:{...checkout,checkoutIdempotencyKey:key},expectedTotal});
      setReceipt(result);
      saveReceipt(result);clearCheckoutAttempt();clearCart();router.push("/confirmation");
    }catch(e){
      setError(errorMessage(e));
      // No new key after ambiguous transport/5xx outcome. Clear only explicit validation/price rejection.
      if(e instanceof ClientApiError&&([400,415].includes(e.status)||e.code==="PRICE_CHANGED")){
        clearCheckoutAttempt();setConfirmed("");refresh();
      }
    }finally{setBusy(false);}
  }
  if(receipt)return <div className="container section"><PageTitle title="Order placed"/><Notice success message={"Order #"+receipt.orderId+" has been created."}/><p>Keep your private tracking code: <code className="token">{receipt.trackingToken}</code></p><Link className="button primary" href="/confirmation">Open confirmation</Link></div>;
  if(!cart.lines.length)return <div className="container section"><Empty title="Your bag is empty" detail="Choose flowers before checking out." href="/products"/></div>;
  return <div className="container section"><div className="breadcrumbs"><Link href="/cart">Bag</Link> / Checkout</div><PageTitle title="Checkout" detail="Deliver a little joy. Complete your details and confirm your total."/><form onSubmit={submit} className="checkout-grid"><div className="stack">
    <section className="panel"><h3>Contact details</h3><div className="form-grid"><label>Customer name<input name="customerName" autoComplete="name" required maxLength={150}/></label><label>Mobile number<input name="customerPhone" autoComplete="tel" required pattern="[6-9][0-9]{9}" inputMode="numeric" maxLength={10} placeholder="10-digit mobile"/></label><label className="span-2">Email (optional)<input name="customerEmail" type="email" autoComplete="email" maxLength={254}/></label></div></section>
    <section className="panel"><h3>Recipient & address</h3><div className="form-grid"><label>Recipient name<input name="recipientName" required maxLength={150}/></label><label>Recipient mobile<input name="recipientPhone" required pattern="[6-9][0-9]{9}" inputMode="numeric" maxLength={10}/></label><label className="span-2">Address line 1<input name="addressLine1" required maxLength={250} autoComplete="address-line1"/></label><label className="span-2">Address line 2 (optional)<input name="addressLine2" maxLength={250} autoComplete="address-line2"/></label><label>Landmark (optional)<input name="landmark" maxLength={150}/></label><label>Pincode<input readOnly value={cart.delivery?.pincode||""} placeholder="Select delivery below"/></label><label>City<input name="city" defaultValue="Hyderabad" required maxLength={150}/></label><label>State<input name="state" defaultValue="Telangana" required maxLength={150}/></label><label className="span-2">Delivery instructions (optional)<textarea name="deliveryInstructions" maxLength={500}/></label></div></section>
    {cart.delivery?<section className="panel"><h3>Delivery window</h3><p>{cart.delivery.date} · {cart.delivery.slot.label} · {cart.delivery.pincode}</p><Link href="/cart" className="text-link">Change date or slot →</Link></section>:<section className="panel"><h3>Delivery window</h3><p>Choose a delivery window in your bag before placing your order.</p><Link className="button secondary" href="/cart">Choose delivery</Link></section>}
    <section className="panel"><h3>Payment method</h3><p className="small muted">{simulation?"This is a local demonstration. No real payment is collected online.":"Cash on delivery is currently available."}</p>{(simulation?[["UPI","UPI (simulated)"],["CARD","Card (simulated)"],["COD","Cash on delivery"]]:[["COD","Cash on delivery"]]).map(([value,label])=><label className={"payment-choice "+(method===value?"chosen":"")} key={value}><input type="radio" name="paymentMethod" value={value} checked={method===value} onChange={()=>{setMethod(value);setConfirmed("");}}/>{label}</label>)}</section>
    </div><Summary cart={cart} quote={quote}>{loading&&<p role="status" className="small">Validating current prices…</p>}{quoteError&&<Notice message={quoteError}/>}<button type="button" className="button ghost wide" disabled={!cart.delivery||loading||busy} onClick={()=>{setConfirmed("");refresh();}}>Refresh total</button><label className="check-label confirm"><input required type="checkbox" checked={!!quote&&confirmed===confirmationKey} disabled={!quote||busy} onChange={e=>setConfirmed(e.target.checked&&quote?confirmationKey:"")}/> I confirm the total {quote?money(quote.totalAmount):""}, delivery details and payment method.</label><button type="submit" className="button primary wide large" disabled={!quote||confirmed!==confirmationKey||loading||busy}>{busy?"Placing order…":method==="COD"?"Place COD order →":"Place order & simulate payment →"}</button>{error&&<Notice message={error}/>}<p className="small muted">If checkout times out, retry with the same information. Do not create a second order.</p>{error.includes("earlier checkout")&&<button type="button" className="text-button danger-text" onClick={()=>{if(window.confirm("Only reset the retry key after verifying in the admin order queue that the previous attempt did not create an order. Continue?")){clearCheckoutAttempt();setError("");setConfirmed("");}}}>Reset retry key after verification</button>}<Link className="text-link" href="/cart">← Back to bag</Link></Summary></form></div>;
}
