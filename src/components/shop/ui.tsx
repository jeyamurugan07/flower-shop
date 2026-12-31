"use client";
import Link from "next/link";
import Image from "next/image";
import {useState} from "react";
import {money} from "@/lib/client/cart";
import type {Product,ProductImage} from "@/lib/client/types";

const tiles:Record<string,number>={
  "classic-red-roses":0,"sunshine-mixed-bouquet":1,"pink-lily-elegance":2,"white-orchid-grace":3,
  "jasmine-floral-garland":4,"marigold-festive-garland":5,"lucky-bamboo":6,"peace-lily":7,
  "rose-chocolate-hamper":8,"bloom-wellness-hamper":9,"bouquets":0,"garlands":5,"indoor-plants":7,"gift-hampers":8,
};
export function FlowerImage({slug,image,className=""}:{slug:string;image?:ProductImage;className?:string}){
  const [failed,setFailed]=useState(false);
  const idx=tiles[slug];
  const valid=image?.objectKey&&/^[a-zA-Z0-9_-]+(?:\/[a-zA-Z0-9_.-]+)+$/.test(image.objectKey)&&!image.objectKey.split("/").some(p=>p==="."||p==="..");
  // Database image metadata takes precedence. Bundled photos illustrate seeded sample products.
  const src=valid?"/api/media/"+image!.objectKey.split("/").map(encodeURIComponent).join("/"):"";
  return <div className={"flower-image "+className+((!valid||failed)&&idx===undefined?" no-image":"")} role="img" aria-label={image?.altText||slug.replaceAll("-"," ")}
    style={{backgroundImage:valid&&!failed||idx===undefined?undefined:"url('/images/products.png')",backgroundSize:valid&&!failed||idx===undefined?undefined:"400% 300%",
      backgroundPosition:valid&&!failed||idx===undefined?undefined:`${idx%4*100/3}% ${Math.floor(idx/4)*50}%`}}>
    {valid&&!failed&&<Image src={src} alt={image?.altText||slug.replaceAll("-"," ")} fill unoptimized sizes="(max-width: 760px) 50vw, 30vw" onError={()=>setFailed(true)}/>}{(!valid||failed)&&idx===undefined&&<span>Image not uploaded</span>}
  </div>;
}
export function ProductCard({product}:{product:Product}){
  const variants=product.variants||[];
  const available=variants.some(v=>v.availableStock>0);
  const prices=variants.map(v=>Number(v.unitPrice));
  const from=prices.length?Math.min(...prices):0;
  return <article className="product-card">
    <Link className="product-picture" href={"/products/"+product.slug}>
      <FlowerImage slug={product.slug} image={product.images[0]}/>{!available&&<span className="stock-badge">Sold out</span>}
    </Link>
    <div className="product-info"><span className="eyebrow subtle">{product.categoryName}</span>
      <Link href={"/products/"+product.slug}><h3>{product.name}</h3></Link>
      <div className="product-bottom"><span className="price">{prices.length>1?"From ":""}{money(from)}<small> + GST if applicable</small></span><Link aria-label={"View "+product.name} href={"/products/"+product.slug} className="round-link">↗</Link></div>
    </div>
  </article>;
}
export function Loading({label="Loading…"}:{label?:string}){return <div className="state-box" role="status"><span className="spinner"/>{label}</div>;}
export function Notice({message,success=false}:{message:string;success?:boolean}){return <div className={"notice "+(success?"success":"error")} role={success?"status":"alert"}>{message}</div>;}
export function Empty({title,detail,href,action}:{title:string;detail:string;href?:string;action?:string}){return <div className="empty-state"><span className="empty-flower">✿</span><h2>{title}</h2><p>{detail}</p>{href&&<Link className="button primary" href={href}>{action||"Continue shopping"}</Link>}</div>;}
export function PageTitle({eyebrow,title,detail}:{eyebrow?:string;title:string;detail?:string}){return <div className="page-heading">{eyebrow&&<p className="eyebrow">{eyebrow}</p>}<h1>{title}</h1>{detail&&<p>{detail}</p>}</div>;}
