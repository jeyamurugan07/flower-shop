"use client";
import Link from "next/link";
import {useRouter,usePathname} from "next/navigation";
import {useState} from "react";
import {useCart} from "@/lib/client/cart";
export function Header(){
  const cart=useCart(),router=useRouter(),pathname=usePathname(),[search,setSearch]=useState(""),[menu,setMenu]=useState(false);
  const number=cart.lines.reduce((sum,l)=>sum+l.quantity,0);
  return <header className="site-header">
    <div className="announcement">Fresh flowers, handcrafted with care <span>·</span> Local Hyderabad delivery</div>
    <div className="nav-main container">
      <Link className="brand" href="/"><span className="brand-mark">✿</span><span>Petal <i>&</i> Stem<small>FLOWER SHOP</small></span></Link>
      <nav aria-label="Main navigation" className={menu?"main-nav open":"main-nav"}>
        <Link href="/" className={pathname==="/"?"active":""} onClick={()=>setMenu(false)}>Home</Link><Link href="/products" className={pathname.startsWith("/products")?"active":""} onClick={()=>setMenu(false)}>Shop flowers</Link><Link href="/track" className={pathname==="/track"?"active":""} onClick={()=>setMenu(false)}>Track order</Link>
      </nav>
      <div className="nav-actions"><form className="nav-search" onSubmit={e=>{e.preventDefault();router.push("/products?search="+encodeURIComponent(search.trim()));setSearch("");}}>
        <label className="sr-only" htmlFor="nav-search">Search flowers</label><input id="nav-search" value={search} onChange={e=>setSearch(e.target.value)} placeholder="Search flowers"/><button title="Search" aria-label="Search">⌕</button>
      </form><Link className="cart-nav" href="/cart" aria-label={`Shopping bag, ${number} items`}><span className="bag-icon" aria-hidden="true"/> Bag <b>{number}</b></Link><button className="menu-toggle" onClick={()=>setMenu(!menu)} aria-expanded={menu} aria-label="Toggle menu">☰</button></div>
    </div>
    <div className="category-nav"><div className="container"><Link href="/products?category=bouquets">Bouquets</Link><Link href="/products?category=garlands">Garlands</Link><Link href="/products?category=indoor-plants">Indoor plants</Link><Link href="/products?category=gift-hampers">Gift hampers</Link></div></div>
  </header>;
}
export function Footer(){return <footer className="footer"><div className="container footer-grid"><div><Link href="/" className="brand light"><span className="brand-mark">✿</span><span>Petal <i>&</i> Stem<small>FLOWER SHOP</small></span></Link><p>Flowers for the moments that matter.</p></div><div><strong>Shop</strong><Link href="/products">All flowers</Link><Link href="/products?category=gift-hampers">Gift hampers</Link><Link href="/cart">Shopping bag</Link></div><div><strong>Help</strong><Link href="/track">Track your order</Link><Link href="/#delivery">Check delivery</Link><Link href="/admin">Admin login</Link></div></div><div className="container footer-bottom"><span>© Petal & Stem</span><span>Local demo store · Prices in INR</span></div></footer>;}
