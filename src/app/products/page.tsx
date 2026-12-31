import {Suspense} from "react";
import {ProductList} from "@/components/shop/product-list";
export default function ProductsPage(){return <Suspense fallback={<div className="container state-box">Loading flowers…</div>}><ProductList/></Suspense>;}
