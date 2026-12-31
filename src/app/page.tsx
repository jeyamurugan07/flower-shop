"use client";
import {useEffect,useState} from "react";
import Link from "next/link";
import {api,errorMessage} from "@/lib/client/api";
import type {Category,CatalogPage} from "@/lib/client/types";
import {ProductCard,FlowerImage,Notice,Loading} from "@/components/shop/ui";
import {DeliveryPicker} from "@/components/shop/delivery-picker";

export default function Home(){
  const [categories,setCategories]=useState<Category[]|null>(null),[featured,setFeatured]=useState<CatalogPage|null>(null),[error,setError]=useState("");
  useEffect(()=>{const c=new AbortController();Promise.all([api<Category[]>("/api/catalog/categories",{signal:c.signal}),api<CatalogPage>("/api/catalog/products?featured=true&limit=8",{signal:c.signal})]).then(([a,b])=>{setCategories(a);setFeatured(b);}).catch(e=>{if(!c.signal.aborted)setError(errorMessage(e));});return()=>c.abort();},[]);
  return <>
    <section className="hero container"><div className="hero-copy"><p className="eyebrow">FRESH FLOWERS · HAND-TIED WITH LOVE</p><h1>Flowers for the<br className="desktop-break"/> moments that <em>matter.</em></h1><p>From a simple hello to a grand celebration. Make someone&apos;s day a little more beautiful with blooms, plants and thoughtful gifts.</p><div className="hero-actions"><Link href="/products" className="button primary large">Explore flowers <span>→</span></Link><Link href="#delivery" className="button ghost">Check delivery</Link></div></div><div className="hero-photo" role="img" aria-label="A fresh bouquet of pastel roses and flowers"/></section>
    <div className="trust-strip container"><div><span>✿</span><strong>Handcrafted bouquets</strong></div><div><span>⌖</span><strong>Local delivery slots</strong></div><div><span>♡</span><strong>Thoughtful add-ons</strong></div></div>
    <section className="section container"><div className="section-heading"><div><p className="eyebrow">FIND YOUR FLOWERS</p><h2>Shop by collection</h2></div><Link className="text-link" href="/products">View all collections →</Link></div>
      {error&&<Notice message={"Catalog is unavailable: "+error}/>}
      {!categories&&!error&&<Loading label="Loading collections…"/>}
      {categories&&<div className="category-grid">{categories.map(c=><Link key={c.id} className="category-card" href={"/products?category="+c.slug}><FlowerImage slug={c.slug}/><div><h3>{c.name}</h3><span>→</span></div></Link>)}</div>}
    </section>
    <section className="section container" id="featured"><div className="section-heading"><div><p className="eyebrow">PICKED WITH CARE</p><h2>Featured flowers</h2></div><Link className="text-link" href="/products">Shop all flowers →</Link></div>
      {!featured&&!error&&<Loading label="Loading flowers…"/>}{featured&&<div className="product-grid">{featured.products.map(p=><ProductCard key={p.id} product={p}/>)}</div>}{featured?.products.length===0&&<p className="muted">No featured products yet. <Link href="/products">Explore the catalog.</Link></p>}
    </section>
    <section className="section container delivery-home"><div><p className="eyebrow">PLAN A LITTLE SURPRISE</p><h2>Send flowers on<br/> the right day.</h2><p>Check a delivery pincode and choose your preferred date and available window before you shop.</p></div><DeliveryPicker/></section>
  </>;
}
