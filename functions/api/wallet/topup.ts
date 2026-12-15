// Cloudflare Pages Function - Customer wallet top-up via Paystack (KES only)
//   POST  { user_id, amount }  -> records a pending top-up, returns a reference for the
//                                 frontend to open the Paystack inline popup with
//   GET   ?topup_id=...        -> polls the top-up status (pending/completed/failed);
//                                 if a Paystack reference was already recorded, rechecks it
import { makeWalletReference, type PaystackEnv } from "../_lib/paystack";
import { settleByReference } from "../_lib/paystackSettle";
import { ensureWalletTables } from "../_lib/settleWallet";

interface Env extends PaystackEnv {
  DB: D1Database;
  TWILIO_ACCOUNT_SID?: string;
  TWILIO_AUTH_TOKEN?: string;
  TWILIO_WHATSAPP_FROM?: string;
}

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" },
  });

const MIN_TOPUP = 10;
const MAX_TOPUP = 150000;

export async function onRequestPost(context: { env: Env; request: Request }) {
  const { env, request } = context;

  try {
    const body = await request.json() as { user_id?: string; amount?: number };
    const userId = body.user_id;
    const amount = Number(body.amount);

    if (!userId) return json({ success: false, error: "User ID is required" }, 400);
    if (!amount || amount < MIN_TOPUP) return json({ success: false, error: `Minimum top-up is KES ${MIN_TOPUP}` }, 400);
    if (amount > MAX_TOPUP) return json({ success: false, error: `Maximum top-up is KES ${MAX_TOPUP.toLocaleString()}` }, 400);

    await ensureWalletTables(env);

    const topupId = crypto.randomUUID();
    // Minted and stored before the popup ever opens, so a callback that never fires
    // (closed tab, browser killed mid-3DS, etc.) still leaves a reference a poll or
    // webhook can recover - the reference is never known only to the client's memory.
    const reference = makeWalletReference(topupId);
    await env.DB.prepare(`
      INSERT INTO wallet_topups (id, user_id, amount, status, paystack_reference)
      VALUES (?, ?, ?, 'pending', ?)
    `).bind(topupId, userId, Math.round(amount), reference).run();

    return json({
      success: true,
      topup_id: topupId,
      reference,
      currency: "KES",
      amount: Math.round(amount),
    });
  } catch (error: any) {
    console.error("Wallet top-up error:", error);
    return json({ success: false, error: "Top-up failed", details: error.message }, 500);
  }
}

export async function onRequestGet(context: { env: Env; request: Request }) {
  const { env, request } = context;
  const topupId = new URL(request.url).searchParams.get("topup_id");
  if (!topupId) return json({ success: false, error: "topup_id is required" }, 400);

  await ensureWalletTables(env);

  let topup = await env.DB.prepare(
    "SELECT id, user_id, amount, status, paystack_reference FROM wallet_topups WHERE id = ?"
  ).bind(topupId).first<any>();

  if (!topup) return json({ success: false, error: "Top-up not found" }, 404);

  // Still pending but we already have a Paystack reference for it (the browser called
  // /api/paystack/verify but may not have gotten a response) - recheck directly.
  if (topup.status === "pending" && topup.paystack_reference) {
    try {
      await settleByReference(env, topup.paystack_reference);
      topup = await env.DB.prepare("SELECT id, user_id, amount, status FROM wallet_topups WHERE id = ?")
        .bind(topupId).first<any>();
    } catch {
      // Non-fatal: fall through and return the last known status.
    }
  }

  return json({ success: true, status: topup.status, amount: Number(topup.amount) });
}

export async function onRequestOptions() {
  return new Response(null, {
    headers: {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type",
    },
  });
}
