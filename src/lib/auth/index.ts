import { createHmac, randomBytes } from "node:crypto";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { query, withTransaction } from "../db";
import { ApiError, appOrigin, rateLimit, secret } from "../http";
import { validate } from "../validation";

const COOKIE = "flower_admin";
const SESSION_SECONDS = 8 * 60 * 60;
// A fixed bcrypt cost-12 dummy hash makes unknown-user checks comparable.
const dummy = "$2b$12$0OfLL/Mu2SMJ7U7ehdmdwuK8QrHfmv8HpovpfLwZfyhZtSbDgP21K";
const password = z.string().min(1).refine(v => Buffer.byteLength(v, "utf8") <= 72);
const loginSchema = z.strictObject({ email: z.email().max(254).transform(v => v.toLowerCase()), password });
export const passwordChangeSchema = z.strictObject({
  currentPassword: password, newPassword: password.refine(v => v.length >= 12, "Minimum 12 characters"),
}).refine(v => v.currentPassword !== v.newPassword, "Choose a different password");

export type Admin = { id: string; email: string; displayName: string };
type AdminRecord = Admin & { passwordHash: string; active: boolean };

export function tokenDigest(token: string): string {
  return createHmac("sha256", secret("SESSION_SECRET")).update(token).digest("hex");
}
function tokenFrom(request: Request): string | null {
  const cookies = request.headers.get("cookie") || "";
  const matches = cookies.split(";").map(v => v.trim()).filter(v => v.startsWith(COOKIE + "="));
  if (matches.length !== 1) return null;
  const token = matches[0].slice(COOKIE.length + 1);
  return /^[a-f0-9]{64}$/.test(token) ? token : null;
}
export function cookieHeader(token: string, clear = false): string {
  const https = appOrigin().protocol === "https:";
  return `${COOKIE}=${clear ? "" : token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${clear ? 0 : SESSION_SECONDS}${https ? "; Secure" : ""}`;
}

export async function login(input: unknown) {
  const data = validate(loginSchema, input);
  rateLimit("admin-login-global", 40, 60_000);
  rateLimit("admin-login:" + data.email, 6, 60_000);
  const { rows: [user] } = await query<AdminRecord>(`SELECT id::text,email,display_name AS "displayName",
    password_hash AS "passwordHash",is_active AS active FROM shop.admin_users WHERE email=$1`, [data.email]);
  const valid = await bcrypt.compare(data.password, user?.passwordHash || dummy);
  if (!user || !user.active || !valid) throw new ApiError(401, "INVALID_CREDENTIALS", "Invalid email or password.");
  const token = randomBytes(32).toString("hex");
  const digest = tokenDigest(token);
  const admin = await withTransaction(async client => {
    const { rows: [current] } = await client.query<AdminRecord>(`SELECT id::text,email,display_name AS "displayName",
      password_hash AS "passwordHash",is_active AS active FROM shop.admin_users WHERE id=$1 FOR UPDATE`, [user.id]);
    if (!current?.active || current.passwordHash !== user.passwordHash) throw new ApiError(401, "INVALID_CREDENTIALS", "Invalid email or password.");
    await client.query("DELETE FROM shop.admin_sessions WHERE admin_id=$1 AND expires_at<=clock_timestamp()", [user.id]);
    await client.query(`INSERT INTO shop.admin_sessions(admin_id,token_hash,expires_at)
      VALUES ($1,$2,clock_timestamp()+make_interval(secs=>$3::double precision))`, [user.id,digest,SESSION_SECONDS]);
    return { id: current.id, email: current.email, displayName: current.displayName };
  }, "ADMIN:" + user.id);
  return { admin, token };
}

export async function requireAdmin(request: Request): Promise<Admin> {
  const token = tokenFrom(request);
  if (!token) throw new ApiError(401, "AUTH_REQUIRED", "Admin login required.");
  const { rows: [admin] } = await query<Admin>(`SELECT a.id::text,a.email,a.display_name AS "displayName"
    FROM shop.admin_sessions s JOIN shop.admin_users a ON a.id=s.admin_id
    WHERE s.token_hash=$1 AND s.expires_at>clock_timestamp() AND a.is_active`, [tokenDigest(token)]);
  if (!admin) throw new ApiError(401, "AUTH_REQUIRED", "Admin session is invalid or expired.");
  return admin;
}
export async function logout(request: Request) {
  const token = tokenFrom(request);
  if (token) await query("DELETE FROM shop.admin_sessions WHERE token_hash=$1", [tokenDigest(token)]);
}
export async function changePassword(admin: Admin, input: unknown) {
  const data = validate(passwordChangeSchema, input);
  rateLimit("admin-password:" + admin.id, 6, 60_000);
  await withTransaction(async client => {
    const { rows: [user] } = await client.query<{ password_hash: string; is_active: boolean }>(
      "SELECT password_hash,is_active FROM shop.admin_users WHERE id=$1 FOR UPDATE", [admin.id]);
    if (!user?.is_active || !await bcrypt.compare(data.currentPassword,user.password_hash)) {
      throw new ApiError(401, "INVALID_CREDENTIALS", "Current password is invalid.");
    }
    const hash = await bcrypt.hash(data.newPassword, 12);
    await client.query("UPDATE shop.admin_users SET password_hash=$1 WHERE id=$2", [hash,admin.id]);
    await client.query("DELETE FROM shop.admin_sessions WHERE admin_id=$1", [admin.id]);
  }, "ADMIN:" + admin.id);
}
