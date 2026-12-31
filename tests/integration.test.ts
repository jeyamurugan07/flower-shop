// Runs against an isolated, seeded PostgreSQL 18 database. Never use production.
// Successful order/cancellation records remain intentionally, as required by the audit model.
import assert from "node:assert/strict";
import test from "node:test";
import { randomUUID } from "node:crypto";
import { checkDatabase, closePool, query, withTransaction } from "../src/lib/db";
import { createOrder, cancelUnpaidOrder, quoteCart } from "../src/lib/checkout";
import { listDeliverySlots } from "../src/lib/delivery";

test("real PostgreSQL checkout, idempotency, last-stock race, cancellation and rollback", {
  skip: process.env.PHASE3_ALLOW_DB_TEST !== "1" ? "Set PHASE3_ALLOW_DB_TEST=1 only on a disposable seeded development database" : false,
  timeout: 90_000,
}, async () => {
  const orders = new Set<string>();
  try {
    await checkDatabase();
    const { rows: [sku] } = await query<{ id: string; available: number }>(
      "SELECT id::text, available_stock AS available FROM shop.skus WHERE code='ORC-12' AND is_active",
    );
    assert.ok(sku && sku.available > 0 && sku.available <= 100, "Expected a seeded, available ORC-12 SKU.");
    const { rows: [tomorrow] } = await query<{ date: string }>(
      "SELECT (((clock_timestamp() AT TIME ZONE 'Asia/Kolkata')::date)+1)::text AS date",
    );
    const slots = await listDeliverySlots("500001", tomorrow.date);
    const slot = slots.find((s) => s.available >= 2);
    assert.ok(slot, "Expected a seeded delivery slot with at least two spaces.");
    const customer = {
      pincode: "500001", deliverySlotInstanceId: slot.id,
      items: [{ variantSkuId: sku.id, quantity: sku.available }],
      customerName: "Phase 3 Test Customer", customerPhone: "9876543210",
      recipientName: "Phase 3 Test Recipient", recipientPhone: "9876543211",
      addressLine1: "Disposable database test", city: "Hyderabad", state: "Telangana",
      paymentMethod: "COD",
    };
    const key = randomUUID();
    const quote = await quoteCart({ pincode: customer.pincode, deliverySlotInstanceId: slot.id, items: customer.items });
    const requests = [
      createOrder({ ...customer, checkoutIdempotencyKey: key }),
      createOrder({ ...customer, checkoutIdempotencyKey: randomUUID() }),
    ];
    const settled = await Promise.allSettled(requests);
    const winners = settled.filter((r) => r.status === "fulfilled");
    for (const r of winners) if (r.status === "fulfilled") orders.add(r.value.orderId);
    assert.equal(winners.length, 1, "Exactly one order may reserve the remaining stock.");
    const winnerIndex = settled.findIndex((r) => r.status === "fulfilled");
    const winner = settled[winnerIndex];
    assert.equal(winner.status, "fulfilled");
    if (winner.status !== "fulfilled") throw new Error("No winning order.");
    assert.equal(winner.value.totalAmount, quote.totalAmount);
    assert.equal(winner.value.paymentStatus, "PENDING");
    const { rows: [reserved] } = await query<{ available: number; booked: number }>(
      `SELECT s.available_stock AS available, i.booked_count AS booked
        FROM shop.skus s CROSS JOIN shop.delivery_slot_instances i WHERE s.id=$1 AND i.id=$2`, [sku.id, slot.id]);
    assert.equal(reserved.available, 0);
    const { rows: [orderKey] } = await query<{ key: string }>(
      "SELECT checkout_idempotency_key::text AS key FROM shop.orders WHERE id=$1", [winner.value.orderId]);
    const duplicate = await createOrder({ ...customer, checkoutIdempotencyKey: orderKey.key });
    assert.equal(duplicate.orderId, winner.value.orderId);
    assert.equal(duplicate.replayed, true);
    await assert.rejects(createOrder({ ...customer, customerName: "Changed", checkoutIdempotencyKey: orderKey.key }),
      /different request/);

    await cancelUnpaidOrder(winner.value.orderId, "PHASE3_TEST");
    await cancelUnpaidOrder(winner.value.orderId, "PHASE3_TEST");
    orders.delete(winner.value.orderId);
    const { rows: [released] } = await query<{ available: number; booked: number }>(
      `SELECT s.available_stock AS available, i.booked_count AS booked
        FROM shop.skus s CROSS JOIN shop.delivery_slot_instances i WHERE s.id=$1 AND i.id=$2`, [sku.id, slot.id]);
    assert.equal(released.available, sku.available);
    assert.equal(released.booked, reserved.booked - 1);

    // Insert an incomplete order. Deferred checks must fail on COMMIT, rolling back slot booking.
    const badKey = randomUUID();
    await assert.rejects(withTransaction(async (client) => {
      await client.query(`INSERT INTO shop.orders(checkout_idempotency_key,checkout_request_hash,
        customer_name,customer_phone,recipient_name,recipient_phone,address_line1,city,state,pincode,
        delivery_slot_instance_id,subtotal,delivery_fee,delivery_gst_rate,payment_method)
        VALUES ($1,repeat('a',64),'Test','9876543210','Test','9876543211','Test','Hyderabad','Telangana',
          '500001',$2,0,$3,$4,'COD')`, [badKey,slot.id,slot.fee,slot.gstRate]);
    }), /no payment attempt|no items/);
    const { rows: [after] } = await query<{ booked: number; orders: number }>(
      `SELECT booked_count AS booked,(SELECT count(*)::int FROM shop.orders WHERE checkout_idempotency_key=$2) AS orders
        FROM shop.delivery_slot_instances WHERE id=$1`, [slot.id,badKey]);
    assert.equal(after.booked, released.booked);
    assert.equal(after.orders, 0);

    // Same-key concurrent retries must produce one online order and a single stock hold.
    const online = { ...customer, items: [{ variantSkuId: sku.id, quantity: 1 }], paymentMethod: "UPI",
      checkoutIdempotencyKey: randomUUID() };
    const retries = await Promise.allSettled([createOrder(online), createOrder(online)]);
    for (const retry of retries) if (retry.status === "fulfilled") orders.add(retry.value.orderId);
    const [r1, r2] = retries;
    assert.equal(r1.status, "fulfilled");
    assert.equal(r2.status, "fulfilled");
    if (r1.status !== "fulfilled" || r2.status !== "fulfilled") throw new Error("Idempotency test failed.");
    assert.equal(r1.value.orderId, r2.value.orderId);
    assert.notEqual(r1.value.replayed, r2.value.replayed);
    assert.ok(r1.value.paymentExpiresAt instanceof Date);
    await cancelUnpaidOrder(r1.value.orderId, "PHASE3_TEST");
    orders.delete(r1.value.orderId);
  } finally {
    try {
      for (const id of orders) await cancelUnpaidOrder(id, "PHASE3_TEST_CLEANUP");
    } finally {
      await closePool();
    }
  }
});
