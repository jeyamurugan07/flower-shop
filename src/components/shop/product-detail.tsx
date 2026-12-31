"use client";
import Link from "next/link";
import {useEffect,useState} from "react";
import Decimal from "decimal.js";
import {api,errorMessage} from "@/lib/client/api";
import {addLine,money,useCart} from "@/lib/client/cart";
import type {Product} from "@/lib/client/types";
import {FlowerImage,Notice,Loading} from "./ui";
import {DeliveryPicker} from "./delivery-picker";
export function ProductDetail({slug}:{slug:string}){
  const [product,setProduct]=useState<Product|null>(null),[error,setError]=useState(""),[sku,setSku]=useState(""),[qty,setQty]=useState(1),[gift,setGift]=useState(""),[addons,setAddons]=useState<Record<string,number>>({}),[imageIndex,setImageIndex]=useState(0),[added,setAdded]=useState(false);
  const cart=useCart();
  useEffect(()=>{const c=new AbortController();api<Product>("/api/catalog/products/"+encodeURIComponent(slug),{signal:c.signal}).then(p=>{setProduct(p);setSku(p.variants.find(v=>v.availableStock>0)?.skuId||p.variants[0]?.skuId||"");}).catch(e=>{if(!c.signal.aborted)setError(errorMessage(e));});return()=>c.abort();},[slug]);
  if(!product)return <div className="container section">{error?<Notice message={error}/>:<Loading label="Loading flower details…"/>}<Link href="/products" className="text-link">← Back to shop</Link></div>;
  const variant=product.variants.find(v=>v.skuId===sku),selectedAddons=(product.addons||[]).filter(a=>addons[a.skuId]>0).map(a=>({skuId:a.skuId,name:a.name,unitPrice:a.unitPrice,gstRate:a.gstRate,quantity:addons[a.skuId]}));
  const inCart=cart.lines.reduce((n,l)=>n+(l.variantSkuId===variant?.skuId?l.quantity:0),0),remaining=Math.max(0,(variant?.availableStock||0)-inCart);
  const subtotal=selectedAddons.reduce((n,a)=>n.plus(new Decimal(a.unitPrice).mul(a.quantity)),new Decimal(variant?.unitPrice||"0").mul(qty)).toFixed(2);
  function add(){
    setError("");setAdded(false);
    if(!variant||qty<1||qty>remaining){setError("There is not enough available stock for this selection.");return;}
    for(const a of selectedAddons){const available=product!.addons?.find(v=>v.skuId===a.skuId)?.availableStock||0;const held=cart.lines.flatMap(l=>l.addons).filter(x=>x.skuId===a.skuId).reduce((n,x)=>n+x.quantity,0);if(a.quantity+held>available){setError(a.name+" is unavailable in that quantity.");return;}}
    try{addLine({lineId:crypto.randomUUID(),productId:product!.id,slug:product!.slug,name:product!.name,image:product!.images[0],variantSkuId:variant.skuId,variantLabel:variant.label,unitPrice:variant.unitPrice,gstRate:variant.gstRate,quantity:qty,availableStock:variant.availableStock,giftMessage:gift.trim(),addons:selectedAddons});setAdded(true);}
    catch(e){setError(errorMessage(e));}
  }
  return <div className="container section"><div className="breadcrumbs"><Link href="/">Home</Link> / <Link href="/products">Shop</Link> / {product.name}</div><section className="detail-grid"><div><FlowerImage slug={product.slug} image={product.images[imageIndex]} className="detail-image"/>{product.images.length>1&&<div className="thumbnail-row">{product.images.map((im,i)=><button key={im.objectKey} className={i===imageIndex?"chosen":""} onClick={()=>setImageIndex(i)} aria-label={"View image "+(i+1)}><FlowerImage slug={product.slug} image={im}/></button>)}</div>}<div className="detail-note"><b>Care instructions</b><p>{product.careInstructions||"Handle with care and keep fresh flowers in a cool place."}</p></div></div><div className="detail-body"><p className="eyebrow">{product.categoryName}</p><h1>{product.name}</h1><p className="detail-description">{product.description}</p><div className="detail-price">{money(variant?.unitPrice||"0")} <small>Before GST</small></div><p className={remaining?"serviceable":"muted"}>{remaining?remaining+" available to add":"Currently unavailable"}</p>
  <fieldset><legend>Choose your size</legend><div className="variant-options">{product.variants.map(v=><button type="button" key={v.skuId} aria-pressed={v.skuId===sku} className={"variant "+(v.skuId===sku?"chosen":"")} disabled={!v.availableStock} onClick={()=>{setSku(v.skuId);setQty(1);setAdded(false);}}><b>{v.label}</b><span>{v.sizeLabel} · {money(v.unitPrice)}</span></button>)}</div></fieldset>
  <div className="quantity-row"><label>Quantity</label><div className="stepper"><button type="button" aria-label="Decrease quantity" disabled={qty<=1} onClick={()=>setQty(q=>q-1)}>−</button><span>{qty}</span><button type="button" aria-label="Increase quantity" disabled={qty>=Math.min(100,remaining)} onClick={()=>setQty(q=>q+1)}>+</button></div></div>
  {!!product.addons?.length&&<fieldset><legend>Make it extra special</legend>{product.addons.map(a=><div className="addon-row" key={a.skuId}><div><b>{a.name}</b><small>{money(a.unitPrice)} before GST · {a.availableStock?"Available":"Sold out"}</small></div><input type="number" min={0} max={Math.min(1000,a.availableStock)} value={addons[a.skuId]||0} aria-label={a.name+" quantity"} disabled={!a.availableStock} onChange={e=>setAddons({...addons,[a.skuId]:Math.max(0,Math.min(a.availableStock,1000,Math.trunc(Number(e.target.value)||0)))})}/></div>)}</fieldset>}
  <label className="stack-label">Gift message (optional)<textarea maxLength={500} placeholder="Write something lovely…" value={gift} onChange={e=>setGift(e.target.value)}/><small>{gift.length}/500</small></label>
  <div className="detail-total"><span>Items subtotal</span><strong>{money(subtotal)}</strong></div><button className="button primary wide large" disabled={!variant||remaining<qty} onClick={add}>Add to bag <span>→</span></button>{error&&<Notice message={error}/>}
  {added&&<div className="notice success">✓ Added to your bag. <Link className="text-link" href="/cart">View bag →</Link></div>}
  <DeliveryPicker compact/></div></section></div>;
}
