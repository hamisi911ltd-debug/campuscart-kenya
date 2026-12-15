// Paystack API client (https://api.paystack.co) - verification side only.
// Charges themselves happen in the browser via Paystack's inline popup
// (https://js.paystack.co/v1/inline.js); this file only ever asks Paystack's
// own servers "is this reference actually paid, for how much, in what
// currency" - the same trust model the old PayHero integration used.

export interface PaystackEnv {
  PAYSTACK_SECRET_KEY: string;
}

export type JsonRecord = Record<string, unknown>;

const BASE_URL = "https://api.paystack.co";

function pick(obj: JsonRecord | undefined, ...keys: string[]): string | undefined {
  if (!obj) return undefined;
  for (const key of keys) {
    const value = obj[key];
    if (typeof value === "string") return value;
    if (typeof value === "number") return String(value);
  }
  return undefined;
}

export interface VerifyResult {
  success: boolean;
  status: "success" | "failed" | "unknown";
  reference?: string;
  /** Major currency unit (KES/USD), converted from Paystack's kobo/cents. */
  amount?: number;
  currency?: string;
  receiptNumber?: string;
  raw: JsonRecord;
}

export async function verifyTransaction(env: PaystackEnv, reference: string): Promise<VerifyResult> {
  const response = await fetch(`${BASE_URL}/transaction/verify/${encodeURIComponent(reference)}`, {
    headers: { Authorization: `Bearer ${env.PAYSTACK_SECRET_KEY}` },
  });

  const text = await response.text();
  let raw: JsonRecord = {};
  try {
    raw = text ? JSON.parse(text) : {};
  } catch {
    raw = { rawText: text };
  }

  const data = (raw.data as JsonRecord) || {};
  const rawStatus = String(data.status || "").toLowerCase();
  let status: VerifyResult["status"] = "unknown";
  if (rawStatus === "success") status = "success";
  else if (rawStatus === "failed" || rawStatus === "abandoned" || rawStatus === "reversed") status = "failed";

  const amountMinor = Number(data.amount);

  return {
    success: response.ok && raw.status === true,
    status,
    reference: pick(data, "reference"),
    amount: Number.isFinite(amountMinor) ? amountMinor / 100 : undefined,
    currency: pick(data, "currency"),
    receiptNumber: pick(data, "id", "reference"),
    raw,
  };
}

/** The shared shape settlePayment.ts/settleWallet.ts consume, regardless of
 * whether it came from a client-triggered verify or a webhook. */
export interface ParsedCallback {
  externalReference?: string;
  status: "success" | "failed" | "unknown";
  receiptNumber?: string;
  amount?: number;
}

/** Paystack references we mint ourselves are "order_<orderId>_<ts>" or
 * "wallet_<topupId>_<ts>" - this recovers which row a reference is for
 * without trusting anything else the client or the webhook body claims. */
export function parseReference(reference: string): { type: "order" | "wallet"; id: string } | null {
  const parts = reference.split("_");
  if (parts.length !== 3) return null;
  if (parts[0] === "order") return { type: "order", id: parts[1] };
  if (parts[0] === "wallet") return { type: "wallet", id: parts[1] };
  return null;
}

export function makeOrderReference(orderId: string): string {
  return `order_${orderId}_${Date.now()}`;
}

export function makeWalletReference(topupId: string): string {
  return `wallet_${topupId}_${Date.now()}`;
}

function timingSafeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/** HMAC-SHA512 of the raw webhook body against PAYSTACK_WEBHOOK_SECRET,
 * compared to the x-paystack-signature header Paystack sends. */
export async function verifyWebhookSignature(secret: string, rawBody: string, signature: string | null): Promise<boolean> {
  if (!secret || !signature) return false;
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-512" }, false, ["sign"]);
  const sigBuffer = await crypto.subtle.sign("HMAC", key, enc.encode(rawBody));
  const computed = Array.from(new Uint8Array(sigBuffer)).map((b) => b.toString(16).padStart(2, "0")).join("");
  return timingSafeEqualHex(computed, signature.toLowerCase());
}
