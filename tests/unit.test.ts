import assert from "node:assert/strict";
import test from "node:test";
import { randomUUID } from "node:crypto";
import { checkoutRequestHash } from "../src/lib/checkout";
import { isDeliveryWindowOpen, istCalendar } from "../src/lib/delivery";
import { aggregateStock } from "../src/lib/inventory";
import { calculatePricing, type Coupon } from "../src/lib/pricing";
import { cartSchema, checkoutSchema, dateSchema, idSchema, validate } from "../src/lib/validation";

const coupon: Coupon = { id: "1", code: "WELCOME10", kind: "PERCENT", discountValue: "10.00", minSubtotal: "499.00", maxDiscount: "200.00" };
const noDelivery = { fee: "0", gstRate: "0" };
const cart = { items: [{ variantSkuId: "2", quantity: 2, addons: [{ skuId: "10", quantity: 3 }] },
  { variantSkuId: "2", quantity: 1, addons: [{ skuId: "10", quantity: 1 }, { skuId: "3", quantity: 2 }] }],
  pincode: "500001", deliverySlotInstanceId: "9" };
const checkout = { ...cart, checkoutIdempotencyKey: randomUUID(), customerName: "Test Customer",
  customerPhone: "9876543210", recipientName: "Test Recipient", recipientPhone: "9876543211",
  city: "Hyderabad", state: "Telangana", addressLine1: "Test address", paymentMethod: "COD" };

test("discount, GST and delivery totals use exact SQL-compatible decimals", () => {
  const result = calculatePricing([
    { unitPrice: "599.00", gstRate: "0.00", quantity: 1 },
    { unitPrice: "99.00", gstRate: "18.00", quantity: 1 },
  ], { fee: "49.00", gstRate: "0.00" }, coupon);
  assert.equal(result.subtotal, "698.00");
  assert.equal(result.discountAmount, "69.80");
  assert.deepEqual(result.lines.map((l) => l.discountAmount), ["59.90", "9.90"]);
  assert.equal(result.itemsGstAmount, "16.04");
  assert.equal(result.totalAmount, "693.24");
});

test("largest remainder distributes one paisa without over-discounting lines", () => {
  const result = calculatePricing(Array.from({ length: 3 }, () => ({ unitPrice: "0.01", gstRate: "0", quantity: 1 })),
    noDelivery, { ...coupon, kind: "FIXED", discountValue: "0.01", minSubtotal: "0" });
  assert.deepEqual(result.lines.map((l) => l.discountAmount), ["0.01", "0.00", "0.00"]);
  assert.equal(result.totalAmount, "0.02");
});

test("fixed discount cap, percent cap, GST rounding, zero and overflow", () => {
  const line = { unitPrice: "3333", gstRate: "0", quantity: 1 };
  assert.equal(calculatePricing([line], noDelivery, coupon).discountAmount, "200.00");
  assert.equal(calculatePricing([{ unitPrice: "0.05", gstRate: "10", quantity: 1 }], noDelivery, null).itemsGstAmount, "0.01");
  assert.equal(calculatePricing([{ unitPrice: "0.00", gstRate: "18", quantity: 1 }], noDelivery,
    { ...coupon, kind: "FIXED", discountValue: "99", minSubtotal: "0" }).totalAmount, "0.00");
  assert.throws(() => calculatePricing([{ unitPrice: "200", gstRate: "0", quantity: 1 }], noDelivery, coupon), /minimum/);
  assert.throws(() => calculatePricing([{ unitPrice: "99999999.99", gstRate: "0", quantity: 2 }], noDelivery, null), /range/);
});

test("stock aggregation includes repeated variants and add-ons in numeric order", () => {
  assert.deepEqual(aggregateStock(validate(cartSchema, cart).items),
    [{ skuId: "2", quantity: 3 }, { skuId: "3", quantity: 2 }, { skuId: "10", quantity: 4 }]);
});

test("IST midnight and cutoff/start equality are handled correctly", () => {
  const beforeMidnight = new Date("2026-12-28T18:29:59Z");
  assert.deepEqual(istCalendar(beforeMidnight), { date: "2026-12-28", time: "23:59:59" });
  assert.deepEqual(istCalendar(new Date("2026-12-28T18:30:00Z")), { date: "2026-12-29", time: "00:00:00" });
  const beforeCutoff = new Date("2026-12-28T06:29:59.999Z");
  const atCutoff = new Date("2026-12-28T06:30:00Z");
  assert.equal(isDeliveryWindowOpen(beforeCutoff, "2026-12-28", "12:00", "15:00", 14), true);
  assert.equal(isDeliveryWindowOpen(atCutoff, "2026-12-28", "12:00", "15:00", 14), false);
  assert.equal(isDeliveryWindowOpen(atCutoff, "2026-12-28", "13:00", "12:00", 14), false);
  assert.equal(isDeliveryWindowOpen(atCutoff, "2027-01-11", "12:00", "09:00", 14), true);
  assert.equal(isDeliveryWindowOpen(atCutoff, "2027-01-12", "12:00", "09:00", 14), false);
  assert.equal(isDeliveryWindowOpen(atCutoff, "2026-12-27", "12:00", "15:00", 14), false);
});

test("strict validation rejects client prices, invalid IDs, duplicate add-ons, impossible date and bad phone", () => {
  assert.equal(idSchema.safeParse("9223372036854775807").success, true);
  assert.equal(idSchema.safeParse("9223372036854775808").success, false);
  assert.equal(idSchema.safeParse(1).success, false);
  assert.equal(dateSchema.safeParse("2028-02-29").success, true);
  assert.equal(dateSchema.safeParse("2027-02-29").success, false);
  assert.equal(checkoutSchema.safeParse({ ...checkout, customerPhone: "1234567890" }).success, false);
  assert.equal(cartSchema.safeParse({ ...cart, deliveryFee: 0 }).success, false);
  assert.equal(cartSchema.safeParse({ ...cart, items: [{ variantSkuId: "2", quantity: 1, addons: [{ skuId: "3", quantity: 1 }, { skuId: "3", quantity: 1 }] }] }).success, false);
});

test("normalized checkout request hash is deterministic and detects payload edits", () => {
  const a = validate(checkoutSchema, checkout);
  const b = validate(checkoutSchema, { ...checkout, checkoutIdempotencyKey: randomUUID(), customerName: " Test Customer " });
  assert.equal(checkoutRequestHash(a), checkoutRequestHash(b));
  assert.notEqual(checkoutRequestHash(a), checkoutRequestHash(validate(checkoutSchema,
    { ...checkout, addressLine1: "Different address" })));
});
