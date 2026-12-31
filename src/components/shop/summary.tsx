"use client";
import {money,estimate} from "@/lib/client/cart";
import type {CartState,Quote} from "@/lib/client/types";
export function Summary({cart,quote,children}:{cart:CartState;quote:Quote|null;children?:React.ReactNode}){
  return <aside className="summary-card"><h2>Order summary</h2><div className="summary-rows"><div><span>Items subtotal</span><strong>{money(quote?.subtotal||estimate(cart))}</strong></div><div><span>Coupon discount</span><strong>{quote?money(quote.discountAmount):"—"}</strong></div><div><span>Items GST</span><strong>{quote?money(quote.itemsGstAmount):"—"}</strong></div><div><span>Delivery fee</span><strong>{quote?money(quote.deliveryFee):"—"}</strong></div><div><span>Delivery GST</span><strong>{quote?money(quote.deliveryGstAmount):"—"}</strong></div></div><div className="summary-total"><b>{quote?"Total (INR)":"Items estimate"}</b><strong>{money(quote?.totalAmount||estimate(cart))}</strong></div><p className="small muted">{quote?"Final amount calculated by your store database.":"Choose delivery and validate your cart for the final price."}</p>{children}</aside>;
}
