// Cloudflare Pages Function - Paystack webhook
// Called by Paystack's servers once a charge resolves. This is the backstop for
// when the browser closes before /api/paystack/verify runs - the inline popup
// (verify.ts) is the fast path, this is the reliability net.
//
// SECURITY: this URL is public. The x-paystack-signature header (HMAC-SHA512 of
// the raw body with PAYSTACK_WEBHOOK_SECRET) is checked first; a request that
// doesn't carry a valid signature is acknowledged (so Paystack stops retrying)
// but settles nothing. Even once the signature is valid, the body's own claims
// about amount/status are never trusted directly - settleByReference re-asks
// Paystack's API about the reference before anything is marked paid.
import { verifyWebhookSignature, type JsonRecord, type PaystackEnv } from "../_lib/paystack";
import { settleByReference } from "../_lib/paystackSettle";

interface Env extends PaystackEnv {
  DB: D1Database;
  PAYSTACK_WEBHOOK_SECRET: string;
  TWILIO_ACCOUNT_SID?: string;
  TWILIO_AUTH_TOKEN?: string;
  TWILIO_WHATSAPP_FROM?: string;
}

export async function onRequestPost(context: { env: Env; request: Request }) {
  const { env, request } = context;

  const rawText = (await request.text()).slice(0, 20000); // never store an unbounded body
  const signature = request.headers.get("x-paystack-signature");

  const ack = () => new Response(JSON.stringify({ received: true }), {
    headers: { "Content-Type": "application/json" },
  });

  const valid = await verifyWebhookSignature(env.PAYSTACK_WEBHOOK_SECRET, rawText, signature);
  if (!valid) {
    console.error("Paystack webhook: invalid or missing signature - ignored");
    return ack();
  }

  let body: JsonRecord = {};
  try {
    body = rawText ? JSON.parse(rawText) : {};
  } catch {
    // fall through with an empty body; the raw text is still logged below
  }

  const reference = ((body.data as JsonRecord | undefined)?.reference as string | undefined) || undefined;

  try {
    await env.DB.prepare(`CREATE TABLE IF NOT EXISTS paystack_callback_logs (
      id TEXT PRIMARY KEY, reference TEXT, raw_payload TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP)`).run();
    await env.DB.prepare(
      "INSERT INTO paystack_callback_logs (id, reference, raw_payload) VALUES (?, ?, ?)"
    ).bind(crypto.randomUUID(), reference || null, rawText).run();
  } catch (err) {
    console.error("Could not log Paystack webhook:", err);
  }

  if (!reference) return ack();

  try {
    await settleByReference(env, reference);
  } catch (err) {
    console.error("Payment settlement failed (nothing was settled):", err);
  }

  return ack();
}
