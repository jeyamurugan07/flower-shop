import Decimal from "decimal.js";
import type { PoolClient } from "pg";
import type { Catalog } from "../inventory";
import type { DeliverySlot } from "../delivery";
import type { Cart } from "../validation";
import { ShopError } from "../errors";

const D = Decimal.clone({ precision: 40, rounding: Decimal.ROUND_HALF_UP });
const maxMoney = new D("99999999.99");
function amount(value: string): Decimal {
  if (!/^\d+(?:\.\d{1,2})?$/.test(value)) throw new ShopError("INVALID_TOTAL", "Invalid decimal amount.");
  const d = new D(value);
  if (d.gt(maxMoney)) throw new ShopError("INVALID_TOTAL", "Amount exceeds supported range.");
  return d;
}
function money(value: Decimal): string {
  if (!value.isFinite() || value.lt(0) || value.gt(maxMoney)) throw new ShopError("INVALID_TOTAL", "Amount exceeds supported range.");
  return value.toFixed(2);
}
function tax(net: Decimal, rate: Decimal): Decimal {
  if (rate.gt(100)) throw new ShopError("INVALID_TOTAL", "Invalid GST rate.");
  return net.mul(rate).div(100).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
}

export type Coupon = { id: string; code: string; kind: "FIXED" | "PERCENT";
  discountValue: string; minSubtotal: string; maxDiscount: string | null };

export async function getCoupon(client: PoolClient, code?: string): Promise<Coupon | null> {
  if (!code) return null;
  const { rows: [coupon] } = await client.query<Coupon>(`SELECT id::text, code, kind,
    discount_value::text AS "discountValue", min_subtotal::text AS "minSubtotal",
    max_discount::text AS "maxDiscount" FROM shop.coupons
    WHERE code=$1 AND is_active AND starts_at <= clock_timestamp()
    AND (ends_at IS NULL OR ends_at > clock_timestamp())
    AND (max_redemptions IS NULL OR redeemed_count < max_redemptions)`, [code]);
  if (!coupon) throw new ShopError("INVALID_COUPON", "Coupon is invalid, expired, or fully redeemed.");
  return coupon;
}

export type PriceInput = { unitPrice: string; gstRate: string; quantity: number };
export type PricedLine = PriceInput & { subtotal: string; discountAmount: string; gstAmount: string };
/** Largest remainder apportionment in integer paise; ties follow line order.
 * Guarantees exact sum, no line is discounted below zero, and SQL-compatible rounding. */
export function calculatePricing(lines: PriceInput[], delivery: { fee: string; gstRate: string }, coupon: Coupon | null) {
  if (lines.length === 0) throw new ShopError("INVALID_REQUEST", "Cart is empty.");
  const subtotals = lines.map((line) => {
    if (!Number.isSafeInteger(line.quantity) || line.quantity <= 0) throw new ShopError("INVALID_REQUEST", "Invalid quantity.");
    const total = amount(line.unitPrice).mul(line.quantity);
    money(total);
    return total;
  });
  const subtotal = subtotals.reduce((sum, x) => sum.plus(x), new D(0));
  money(subtotal);
  let discount = new D(0);
  if (coupon) {
    if (subtotal.lt(amount(coupon.minSubtotal))) throw new ShopError("INVALID_COUPON", "Cart subtotal is below coupon minimum.");
    const value = amount(coupon.discountValue);
    if (coupon.kind === "PERCENT" && value.gt(100)) throw new ShopError("INVALID_COUPON", "Invalid coupon percentage.");
    const raw = coupon.kind === "PERCENT" ? subtotal.mul(value).div(100).toDecimalPlaces(2, Decimal.ROUND_HALF_UP) : value;
    discount = D.min(raw, subtotal, coupon.maxDiscount === null ? subtotal : amount(coupon.maxDiscount));
  }
  const totalPaise = subtotal.mul(100);
  const discountPaise = discount.mul(100);
  const allocation = subtotals.map((line, index) => {
    // Integer division/remainder, without floating point fractions or rounding drift.
    const numerator = discountPaise.mul(line.mul(100));
    const paise = totalPaise.isZero() ? new D(0) : numerator.dividedToIntegerBy(totalPaise);
    const remainder = totalPaise.isZero() ? new D(0) : numerator.modulo(totalPaise);
    return { index, paise, remainder };
  });
  let unallocated = discountPaise.minus(allocation.reduce((sum, x) => sum.plus(x.paise), new D(0)));
  const ranked = [...allocation].sort((a, b) => b.remainder.comparedTo(a.remainder) || a.index - b.index);
  for (const part of ranked) {
    if (unallocated.isZero()) break;
    part.paise = part.paise.plus(1);
    unallocated = unallocated.minus(1);
  }
  if (!unallocated.isZero()) throw new Error("Discount allocation failed.");
  const pricedLines: PricedLine[] = lines.map((line, i) => {
    const lineDiscount = allocation[i].paise.div(100);
    return {
      unitPrice: money(amount(line.unitPrice)), gstRate: money(amount(line.gstRate)),
      quantity: line.quantity, subtotal: money(subtotals[i]), discountAmount: money(lineDiscount),
      gstAmount: money(tax(subtotals[i].minus(lineDiscount), amount(line.gstRate))),
    };
  });
  const itemsGst = pricedLines.reduce((sum, line) => sum.plus(line.gstAmount), new D(0));
  const fee = amount(delivery.fee);
  const deliveryGst = tax(fee, amount(delivery.gstRate));
  return { lines: pricedLines, subtotal: money(subtotal), discountAmount: money(discount),
    itemsGstAmount: money(itemsGst), deliveryFee: money(fee), deliveryGstRate: money(amount(delivery.gstRate)),
    deliveryGstAmount: money(deliveryGst), totalAmount: money(subtotal.minus(discount).plus(itemsGst).plus(fee).plus(deliveryGst)),
    currency: "INR" as const };
}

/** Build authoritative order snapshots from catalog data, not browser-supplied prices. */
export function buildQuote(cart: Cart, catalog: Catalog, slot: DeliverySlot, coupon: Coupon | null) {
  const rows = cart.items.map((item) => {
    const v = catalog.variants.find((r) => r.skuId === item.variantSkuId);
    if (!v) throw new ShopError("UNAVAILABLE_PRODUCT", "Variant is unavailable.");
    const variant = { skuId: v.skuId, code: v.code, productName: v.name, variantLabel: v.label,
      giftMessage: item.giftMessage, unitPrice: v.price, gstRate: v.gstRate, quantity: item.quantity };
    const addons = item.addons.map((addon) => {
      const a = catalog.addons.find((r) => r.skuId === addon.skuId && r.productId === v.productId);
      if (!a) throw new ShopError("UNAVAILABLE_PRODUCT", "Add-on is unavailable.");
      return { skuId: a.skuId, code: a.code, addonName: a.name, unitPrice: a.price,
        gstRate: a.gstRate, quantity: addon.quantity };
    });
    return { variant, addons };
  });
  const { lines, ...totals } = calculatePricing(rows.flatMap((r) => [r.variant, ...r.addons]), slot, coupon);
  let i = 0;
  const items = rows.map((r) => ({
    variant: { ...r.variant, ...lines[i++] },
    addons: r.addons.map((a) => ({ ...a, ...lines[i++] })),
  }));
  return { ...totals, items, couponId: coupon?.id ?? null, couponCode: coupon?.code ?? null,
    delivery: { id: slot.id, date: slot.date, startTime: slot.startTime, endTime: slot.endTime, zone: slot.zone, label: slot.label } };
}
export type Quote = ReturnType<typeof buildQuote>;
