// Cloudflare Pages Function - POST /api/paystack/charge-mpesa
//   { order_id?, topup_id?, phone }  ->  starts an M-Pesa STK push directly via
//   Paystack's Charge API. This is CampusMart's own "enter your phone, check
//   your phone" screen - the customer never sees Paystack's popup for this path.
// The reference charged is always the one already stored on the order/top-up
// (minted at checkout/top-up time), never anything the client makes up.
import { chargeMobileMoney, type PaystackEnv } from "../_lib/paystack";
import { normalizeKenyanPhone } from "../_lib/phone";

// Paystack's Kenya mobile_money charge expects "2547XXXXXXXX" (no "+"),
// while normalizeKenyanPhone's canonical storage format is "+2547XXXXXXXX".
function normalizePaystackPhone(raw: string): string | null {
  const e164 = normalizeKenyanPhone(raw);
  return e164 ? e164.slice(1) : null;
}

interface Env extends PaystackEnv {
  DB: D1Database;
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });

export async function onRequestPost(context: { env: Env; request: Request }) {
  try {
    const body = await context.request.json() as { order_id?: string; topup_id?: string; phone?: string; email?: string };
    const phone = normalizePaystackPhone(body.phone || "");
    if (!phone) return json({ error: "Enter a valid M-Pesa phone number, e.g. 0712 345 678" }, 400);

    let reference: string | null = null;
    let amount: number | null = null;
    const currency = "KES" as const;

    if (body.order_id) {
      const order = await context.env.DB.prepare(
        "SELECT paystack_reference, total_amount, currency, payment_status FROM orders WHERE id = ?"
      ).bind(body.order_id).first<{ paystack_reference: string | null; total_amount: number; currency: string | null; payment_status: string }>();
      if (!order) return json({ error: "Order not found" }, 404);
      if (order.payment_status === "paid") return json({ error: "This order is already paid" }, 400);
      if (String(order.currency || "KES").toUpperCase() !== "KES") return json({ error: "M-Pesa is KES only" }, 400);
      reference = order.paystack_reference;
      amount = Number(order.total_amount);
    } else if (body.topup_id) {
      const topup = await context.env.DB.prepare(
        "SELECT paystack_reference, amount, status FROM wallet_topups WHERE id = ?"
      ).bind(body.topup_id).first<{ paystack_reference: string | null; amount: number; status: string }>();
      if (!topup) return json({ error: "Top-up not found" }, 404);
      if (topup.status === "completed") return json({ error: "This top-up is already complete" }, 400);
      reference = topup.paystack_reference;
      amount = Number(topup.amount);
    } else {
      return json({ error: "order_id or topup_id is required" }, 400);
    }

    if (!reference || amount === null) return json({ error: "Nothing to charge for this reference" }, 400);

    const result = await chargeMobileMoney(context.env, {
      email: body.email || "customer@campusmart.co.ke",
      amountMajor: amount,
      currency,
      reference,
      phone,
    });

    if (!result.ok) return json({ error: "Could not start the M-Pesa payment. Please try again." }, 502);
    if (result.status === "send_otp") return json({ error: "This phone number needs extra verification that M-Pesa doesn't support here. Please use card instead." }, 400);
    if (result.status === "failed") return json({ error: "The M-Pesa prompt could not be sent. Please try again." }, 400);

    return json({
      success: true,
      status: result.status, // "pay_offline" (STK sent) or the rare immediate "success"
      reference,
      message: result.displayText || "Enter your M-Pesa PIN on your phone to complete payment.",
    });
  } catch (error) {
    console.error("M-Pesa charge error:", error);
    return json({ error: "Could not start the M-Pesa payment" }, 500);
  }
}
