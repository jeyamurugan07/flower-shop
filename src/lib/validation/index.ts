import { z } from "zod";
import { ShopError } from "../errors";

export const idSchema = z.string().regex(/^[1-9][0-9]{0,18}$/)
  .refine((v) => v.length < 19 || v <= "9223372036854775807", "Invalid bigint identifier");
export const pincodeSchema = z.string().regex(/^[1-9][0-9]{5}$/);
export const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((v) => {
  const d = new Date(v + "T00:00:00.000Z");
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v && v.slice(0, 4) !== "0000";
}, "Invalid calendar date");
const uuidSchema = z.uuid().transform((v) => v.toLowerCase());
const person = z.string().trim().min(1).max(150);
const phone = z.string().regex(/^[6-9][0-9]{9}$/);
const optionalText = (max: number) => z.string().trim().max(max).optional().transform((v) => v || null);
const addon = z.strictObject({ skuId: idSchema, quantity: z.number().int().min(1).max(1000) });
const item = z.strictObject({
  variantSkuId: idSchema,
  quantity: z.number().int().min(1).max(100),
  giftMessage: optionalText(500),
  // Total add-on quantity for the line, not quantity per bouquet.
  addons: z.array(addon).max(10).default([]),
}).refine((v) => new Set(v.addons.map((a) => a.skuId)).size === v.addons.length, "Duplicate add-on SKU");
const couponCode = z.string().trim().toUpperCase().regex(/^[A-Z0-9][A-Z0-9_-]{1,29}$/).optional();

export const cartSchema = z.strictObject({
  items: z.array(item).min(1).max(50),
  pincode: pincodeSchema,
  deliverySlotInstanceId: idSchema,
  couponCode,
});
export const checkoutSchema = cartSchema.extend({
  checkoutIdempotencyKey: uuidSchema,
  customerName: person,
  customerPhone: phone,
  customerEmail: z.email().max(254).optional().transform((v) => v ?? null),
  recipientName: person,
  recipientPhone: phone,
  addressLine1: z.string().trim().min(1).max(250),
  addressLine2: optionalText(250),
  landmark: optionalText(150),
  city: person,
  state: person,
  deliveryInstructions: optionalText(500),
  paymentMethod: z.enum(["UPI", "CARD", "COD"]),
});
export type Cart = z.infer<typeof cartSchema>;
export type Checkout = z.infer<typeof checkoutSchema>;
export function validate<T>(schema: z.ZodType<T>, input: unknown): T {
  const result = schema.safeParse(input);
  if (!result.success) {
    const issue = result.error.issues[0];
    throw new ShopError("INVALID_REQUEST", `Invalid input: ${issue.path.join(".") || "request"} (${issue.message})`);
  }
  return result.data;
}
