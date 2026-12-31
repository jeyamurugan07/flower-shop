"use client";
import {useEffect,useState} from "react";
import {useRouter,useSearchParams} from "next/navigation";
import Link from "next/link";
import {api,errorMessage} from "@/lib/client/api";
import type {Category,CatalogPage} from "@/lib/client/types";
import {PageTitle,ProductCard,Empty,Notice,Loading} from "./ui";

export function ProductList(){
  const router=useRouter(),params=useSearchParams(),category=params.get("category")||"",search=params.get("search")||"",featured=params.get("featured")==="true",offset=Math.max(0,Number(params.get("offset")||0)||0);
  const key=params.toString();
  const [query,setQuery]=useState(search),[categories,setCategories]=useState<Category[]>([]),[result,setResult]=useState<{key:string;data:CatalogPage}|null>(null),[error,setError]=useState<{key:string;message:string}|null>(null),[sort,setSort]=useState("featured");
  useEffect(()=>{const c=new AbortController();api<Category[]>("/api/catalog/categories",{signal:c.signal}).then(setCategories).catch(()=>{});return()=>c.abort();},[]);
  useEffect(()=>{const c=new AbortController();const p=new URLSearchParams({limit:"20",offset:String(offset)});if(category)p.set("category",category);if(search)p.set("search",search);if(featured)p.set("featured","true");api<CatalogPage>("/api/catalog/products?"+p,{signal:c.signal}).then(data=>setResult({key,data})).catch(e=>{if(!c.signal.aborted)setError({key,message:errorMessage(e)});});return()=>c.abort();},[category,search,featured,offset,key]);
  function update(values:Record<string,string>){const p=new URLSearchParams(params.toString());for(const [k,v] of Object.entries(values)){if(v)p.set(k,v);else p.delete(k);}if(!("offset" in values))p.delete("offset");router.push("/products"+(p.size?"?"+p:""));}
  const data=result?.key===key?result.data:null,fail=error?.key===key?error.message:"";
  const rows=[...(data?.products||[])];if(sort!=="featured"){const min=(p:typeof rows[number])=>Math.min(...p.variants.map(v=>Number(v.unitPrice)));rows.sort((a,b)=>sort==="low"?min(a)-min(b):min(b)-min(a));}
  return <div className="container section catalog-page"><div className="breadcrumbs"><Link href="/">Home</Link> / Shop</div><PageTitle eyebrow="THE FLOWER SHOP" title={category?categories.find(c=>c.slug===category)?.name||"Shop flowers":"Find your perfect flowers"} detail="Fresh arrangements, fragrant garlands, plants and thoughtful gifts."/>
    <div className="catalog-layout"><aside className="filter-panel"><h3>Collections</h3><button className={!category?"filter active":"filter"} onClick={()=>update({category:""})}>All flowers <span>→</span></button>{categories.map(c=><button className={category===c.slug?"filter active":"filter"} key={c.id} onClick={()=>update({category:c.slug})}>{c.name}<span>→</span></button>)}<label className="check-label"><input type="checkbox" checked={featured} onChange={e=>update({featured:e.target.checked?"true":""})}/> Featured only</label></aside>
    <div><div className="catalog-toolbar"><form onSubmit={e=>{e.preventDefault();update({search:query.trim()});}}><input aria-label="Search catalog" value={query} onChange={e=>setQuery(e.target.value)} placeholder="Search flowers and gifts"/><button className="button secondary">Search</button></form><label className="sort-label">Sort <select value={sort} onChange={e=>setSort(e.target.value)}><option value="featured">Featured</option><option value="low">Price: low to high (this page)</option><option value="high">Price: high to low (this page)</option></select></label></div>
    {search&&<p className="small">Results for “{search}” <button className="text-button" onClick={()=>{setQuery("");update({search:""});}}>Clear search</button></p>}{fail&&<Notice message={fail}/>}
    {!data&&!fail&&<Loading label="Finding flowers…"/>}{data&&rows.length===0&&<Empty title="No flowers found" detail="Try a different category or search term." href="/products" action="View all flowers"/>}
    {data&&<><p className="small muted">{rows.length} products shown</p><div className="product-grid catalog-grid">{rows.map(p=><ProductCard key={p.id} product={p}/>)}</div><div className="pagination"><button className="button ghost" disabled={offset===0} onClick={()=>update({offset:String(Math.max(0,offset-20))})}>← Previous</button><button className="button ghost" disabled={!data.hasMore} onClick={()=>update({offset:String(offset+20)})}>Next →</button></div></>}
    </div></div></div>;
}
