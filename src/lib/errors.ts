export type ShopErrorCode =
  | "INVALID_REQUEST" | "UNAVAILABLE_PRODUCT" | "INSUFFICIENT_STOCK"
  | "UNAVAILABLE_DELIVERY" | "INVALID_COUPON" | "PRICE_CHANGED"
  | "IDEMPOTENCY_CONFLICT" | "INVALID_TOTAL" | "ORDER_NOT_FOUND";

export class ShopError extends Error {
  constructor(public readonly code: ShopErrorCode, message: string) {
    super(message);
    this.name = "ShopError";
  }
}
