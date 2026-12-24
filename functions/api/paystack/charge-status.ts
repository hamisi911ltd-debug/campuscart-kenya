// Cloudflare Pages Function - GET /api/paystack/charge-status?reference=...
// Polled by the custom M-Pesa UI after charge-mpesa.ts starts an STK push.
// Never trusts the poll itself - re-asks Paystack, then settles through the
// same shared path (paystackSettle.ts) everything else uses.
import { getChargeStatus, type PaystackEnv } from "../_lib/paystack";
import { settleByReference } from "../_lib/paystackSettle";

interface Env extends PaystackEnv {
  DB: D1Database;
  TWILIO_ACCOUNT_SID?: string;
  TWILIO_AUTH_TOKEN?: string;
  TWILIO_WHATSAPP_FROM?: string;
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });

export async function onRequestGet(context: { env: Env; request: Request }) {
  const reference = new URL(context.request.url).searchParams.get("reference");
  if (!reference) return json({ error: "Missing payment reference" }, 400);

  try {
    const result = await getChargeStatus(context.env, reference);
    if (!result.success) return json({ status: "pending" });

    if (result.status === "success") {
      const settled = await settleByReference(context.env, reference);
      if (!settled.ok && !settled.alreadyPaid) return json({ status: "pending" });
      return json({ status: "success" });
    }
    if (result.status === "failed") return json({ status: "failed" });
    return json({ status: "pending" });
  } catch (error) {
    console.error("M-Pesa charge status error:", error);
    return json({ status: "pending" });
  }
}
