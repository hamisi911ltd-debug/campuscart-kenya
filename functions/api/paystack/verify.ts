// Cloudflare Pages Function - POST /api/paystack/verify  { reference }
// Called by the browser right after Paystack's inline popup reports success.
// Nothing is marked paid here on the client's say-so: settleByReference asks
// Paystack's own API about the reference before touching the database.
import { settleByReference } from "../_lib/paystackSettle";
import type { PaystackEnv } from "../_lib/paystack";

interface Env extends PaystackEnv {
  DB: D1Database;
  TWILIO_ACCOUNT_SID?: string;
  TWILIO_AUTH_TOKEN?: string;
  TWILIO_WHATSAPP_FROM?: string;
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });

export async function onRequestPost(context: { env: Env; request: Request }) {
  try {
    const body = await context.request.json() as { reference?: string };
    const reference = String(body.reference || "");
    if (!reference) return json({ error: "Missing payment reference" }, 400);

    const result = await settleByReference(context.env, reference);
    if (!result.ok) return json({ error: result.error || "Could not verify the payment" }, result.notFound ? 404 : 400);

    return json({ success: true, alreadyPaid: result.alreadyPaid || false });
  } catch (error) {
    console.error("Paystack verify error:", error);
    return json({ error: "Could not verify the payment" }, 500);
  }
}
