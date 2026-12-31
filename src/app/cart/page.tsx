"use client";
import Link from "next/link";
import {useState} from "react";
import {useCart,setQuantity,removeLine,setCoupon,money} from "@/lib/client/cart";
import {useQuote} from "@/lib/client/use-quote";
import {DeliveryPicker} from "@/components/shop/delivery-picker";
import {Summary} from "@/components/shop/summary";
import {FlowerImage,PageTitle,Empty,Notice} from "@/components/shop/ui";

export default function CartPage(){
  const cart=useCart(),{quote,error,loading,refresh}=useQuote(cart),[coupon,setCouponInput]=useState("");
  if(!cart.lines.length)return <div className="container section"><PageTitle title="Your bag"/><Empty title="Your bag is empty" detail="Find something beautiful to send." href="/products"/></div>;
  return <div className="container section"><PageTitle title="Your shopping bag" detail={cart.lines.length+" selected arrangement"+(cart.lines.length===1?"":"s")}/><div className="checkout-grid"><div className="stack">
  <section className="panel cart-lines">{cart.lines.map(l=><article className="cart-row" key={l.lineId}><Link href={"/products/"+l.slug} className="cart-photo"><FlowerImage slug={l.slug} image={l.image}/></Link><div className="cart-product"><Link href={"/products/"+l.slug}><h3>{l.name}</h3></Link><p>{l.variantLabel}</p><p>{money(l.unitPrice)} each · Before GST</p>{l.addons.map(a=><p className="small" key={a.skuId}>+ {a.name} × {a.quantity} · {money(a.unitPrice)} each</p>)}{l.giftMessage&&<p className="small gift-text">Gift note: {l.giftMessage}</p>}<div className="cart-row-actions"><div className="stepper"><button disabled={l.quantity<=1} aria-label="Decrease quantity" onClick={()=>setQuantity(l.lineId,l.quantity-1)}>−</button><span>{l.quantity}</span><button disabled={l.quantity>=Math.min(l.availableStock,100)} aria-label="Increase quantity" onClick={()=>setQuantity(l.lineId,l.quantity+1)}>+</button></div><button className="text-button danger-text" onClick={()=>removeLine(l.lineId)}>Remove</button></div></div></article>)}</section>
  <DeliveryPicker/><section className="panel"><h3>Coupon</h3><form className="inline-form" onSubmit={e=>{e.preventDefault();setCoupon(coupon);setCouponInput("");}}><input aria-label="Coupon code" placeholder="Enter coupon code" value={coupon} onChange={e=>setCouponInput(e.target.value)} maxLength={30}/><button className="button secondary">Apply</button></form>{cart.coupon&&<div className="selected-delivery"><span>{cart.coupon}</span><button className="text-button" onClick={()=>setCoupon("")}>Remove coupon</button></div>}</section></div>
  <Summary cart={cart} quote={quote}>{loading&&<p className="small" role="status">Validating your bag…</p>}{error&&<Notice message={error}/>}<button className="button ghost wide" onClick={refresh} disabled={!cart.delivery||loading}>Refresh total</button>{quote?<Link href="/checkout" className="button primary wide large">Proceed to checkout →</Link>:<button className="button primary wide large" disabled>Proceed to checkout</button>}<Link href="/products" className="text-link">← Continue shopping</Link></Summary></div></div>;
}
