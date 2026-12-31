import {ProductDetail} from "@/components/shop/product-detail";
export default async function Page({params}:{params:Promise<{slug:string}>}){return <ProductDetail slug={(await params).slug}/>;}
