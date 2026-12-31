import type { PoolClient } from "pg";
import { withTransaction } from "../db";
import { ShopError } from "../errors";
import { dateSchema, pincodeSchema, validate } from "../validation";

export function istCalendar(now: Date) {
  const f = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
  });
  const parts = Object.fromEntries(f.formatToParts(now).map((p) => [p.type, p.value]));
  return { date: `${parts.year}-${parts.month}-${parts.day}`, time: `${parts.hour}:${parts.minute}:${parts.second}` };
}

/** UI/preflight helper. PostgreSQL clock and the order trigger remain authoritative. */
export function isDeliveryWindowOpen(
  now: Date, date: string, sameDayCutoff: string, slotStart: string, maxAdvanceDays: number,
): boolean {
  if (!dateSchema.safeParse(date).success || !Number.isInteger(maxAdvanceDays) || maxAdvanceDays < 0) return false;
  const time = (v: string) => {
    const parsed = /^(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,6}))?)?$/.exec(v);
    if (!parsed) return NaN;
    const h = Number(parsed[1]), m = Number(parsed[2]), s = Number(parsed[3] || 0);
    if (h > 24 || m > 59 || s > 59 || (h === 24 && (m || s || Number(parsed[4] || 0)))) return NaN;
    return h * 3600 + m * 60 + s + Number("0." + (parsed[4] || "0"));
  };
  const ist = istCalendar(now);
  const days = (Date.parse(date) - Date.parse(ist.date)) / 86_400_000;
  const cutoff = time(sameDayCutoff), start = time(slotStart);
  return Number.isFinite(cutoff) && Number.isFinite(start) && days >= 0 && days <= maxAdvanceDays
    && (days > 0 || time(ist.time) + now.getUTCMilliseconds() / 1000 < Math.min(cutoff, start));
}

export type DeliverySlot = {
  id: string; date: string; startTime: string; endTime: string; label: string;
  zone: string; available: number; fee: string; gstRate: string;
};

const projection = `i.id::text AS id, i.delivery_date::text AS date,
  i.start_time::text AS "startTime", i.end_time::text AS "endTime", s.label,
  z.name AS zone, (i.capacity-i.booked_count) AS available,
  z.delivery_fee::text AS fee, z.delivery_gst_rate::text AS "gstRate"`;
const joins = `FROM shop.delivery_slot_instances i
  JOIN shop.zone_slots zs ON (zs.zone_id,zs.slot_id)=(i.zone_id,i.slot_id)
  JOIN shop.delivery_zones z ON z.id=i.zone_id
  JOIN shop.delivery_slots s ON s.id=i.slot_id
  JOIN shop.delivery_pincodes p ON p.zone_id=z.id
  CROSS JOIN LATERAL (SELECT clock_timestamp() AT TIME ZONE 'Asia/Kolkata' AS ist) t`;
const available = `p.is_active AND z.is_active AND s.is_active AND zs.is_active AND i.is_active
  AND i.booked_count < i.capacity AND i.delivery_date BETWEEN t.ist::date AND t.ist::date + z.max_advance_days
  AND (i.delivery_date > t.ist::date OR (t.ist::time < z.same_day_cutoff AND t.ist::time < i.start_time))`;

export async function getDeliverySlot(client: PoolClient, id: string, pincode: string): Promise<DeliverySlot> {
  const { rows: [row] } = await client.query<DeliverySlot>(
    `SELECT ${projection} ${joins} WHERE p.pincode=$1 AND i.id=$2 AND ${available}`, [pincode, id],
  );
  if (!row) throw new ShopError("UNAVAILABLE_DELIVERY", "Unsupported pincode, full slot, or delivery cutoff passed.");
  return row;
}

/** Lazily create date-specific slots inside a transaction; never reset capacity or snapshots. */
export async function listDeliverySlots(pincodeInput: unknown, dateInput: unknown): Promise<DeliverySlot[]> {
  const pincode = validate(pincodeSchema, pincodeInput);
  const date = validate(dateSchema, dateInput);
  return withTransaction(async (client) => {
    await client.query(`INSERT INTO shop.delivery_slot_instances(zone_id,slot_id,delivery_date,start_time,end_time,capacity)
      SELECT z.id,s.id,$2::date,s.start_time,s.end_time,zs.default_capacity
      FROM shop.delivery_pincodes p JOIN shop.delivery_zones z ON z.id=p.zone_id
      JOIN shop.zone_slots zs ON zs.zone_id=z.id JOIN shop.delivery_slots s ON s.id=zs.slot_id
      CROSS JOIN LATERAL (SELECT clock_timestamp() AT TIME ZONE 'Asia/Kolkata' AS ist) t
      WHERE p.pincode=$1 AND p.is_active AND z.is_active AND zs.is_active AND s.is_active
        AND $2::date BETWEEN t.ist::date AND t.ist::date + z.max_advance_days
        AND ($2::date > t.ist::date OR (t.ist::time < z.same_day_cutoff AND t.ist::time < s.start_time))
      ORDER BY z.id,s.id ON CONFLICT (zone_id,slot_id,delivery_date) DO NOTHING`, [pincode, date]);
    const { rows } = await client.query<DeliverySlot>(
      `SELECT ${projection} ${joins} WHERE p.pincode=$1 AND i.delivery_date=$2::date AND ${available}
        ORDER BY i.start_time,i.id`, [pincode, date],
    );
    return rows;
  });
}
