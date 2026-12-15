// Shared "settle a Paystack reference" logic, used by both the client-triggered
// verify endpoint (functions/api/paystack/verify.ts, called right after the
// inline popup succeeds) and the webhook (functions/api/paystack/webhook.ts,
// the backstop in case the browser closes first) - so there is exactly one
// place that decides a payment is real and applies it. Never trust the
// reference's caller about what it paid: always re-ask Paystack's own API.
import { verifyTransaction, parseReference, type PaystackEnv } from "./paystack";
import { settleOrderPayment, type OrderRow } from "./settlePayment";
import { settleWalletTopup, type WalletTopupRow } from "./settleWallet";

interface Env extends PaystackEnv {
  DB: D1Database;
  TWILIO_ACCOUNT_SID?: string;
  TWILIO_AUTH_TOKEN?: string;
  TWILIO_WHATSAPP_FROM?: string;
}

export interface SettleResult {
  ok: boolean;
  error?: string;
  notFound?: boolean;
  alreadyPaid?: boolean;
}

// The paid amount must cover what was owed (a smaller payment doesn't release an order).
const covers = (paid: number | undefined, owed: number) =>
  paid !== undefined && Math.round(paid * 100) >= Math.round(owed * 100);

export async function settleByReference(env: Env, reference: string): Promise<SettleResult> {
  const target = parseReference(reference);
  if (!target) return { ok: false, error: "Invalid payment reference" };

  const verified = await verifyTransaction(env, reference);
  if (!verified.success) return { ok: false, error: "Could not verify payment with Paystack" };

  if (target.type === "order") {
    const order = await env.DB.prepare("SELECT * FROM orders WHERE id = ?").bind(target.id).first<OrderRow>();
    if (!order) return { ok: false, error: "Order not found", notFound: true };
    if (order.payment_status === "paid") return { ok: true, alreadyPaid: true };

    // A reference that already settled a (different) order can't be replayed.
    const dup = await env.DB.prepare(
      "SELECT id FROM orders WHERE paystack_reference = ? AND payment_status = 'paid' AND id != ?"
    ).bind(reference, target.id).first();
    if (dup) return { ok: false, error: "This payment reference has already been used" };

    const owedCurrency = String(order.currency || "KES").toUpperCase();
    if (String(verified.currency || "").toUpperCase() !== owedCurrency) {
      return { ok: false, error: "Payment currency does not match the order" };
    }
    if (verified.status !== "success" || !covers(verified.amount, Number(order.total_amount))) {
      return { ok: false, error: "Payment was not completed for the full amount" };
    }

    await env.DB.prepare("UPDATE orders SET paystack_reference = ? WHERE id = ?").bind(reference, target.id).run();
    await settleOrderPayment(env, order, {
      externalReference: target.id,
      status: "success",
      receiptNumber: verified.receiptNumber,
      amount: verified.amount,
    });
    return { ok: true };
  }

  const topup = await env.DB.prepare("SELECT * FROM wallet_topups WHERE id = ?").bind(target.id).first<WalletTopupRow>();
  if (!topup) return { ok: false, error: "Top-up not found", notFound: true };
  if (topup.status === "completed") return { ok: true, alreadyPaid: true };

  const dupTopup = await env.DB.prepare(
    "SELECT id FROM wallet_topups WHERE paystack_reference = ? AND status = 'completed' AND id != ?"
  ).bind(reference, target.id).first();
  if (dupTopup) return { ok: false, error: "This payment reference has already been used" };

  if (String(verified.currency || "").toUpperCase() !== "KES") {
    return { ok: false, error: "Wallet top-ups are KES only" };
  }
  if (verified.status !== "success" || !covers(verified.amount, Number(topup.amount))) {
    return { ok: false, error: "Payment was not completed for the full amount" };
  }

  await env.DB.prepare("UPDATE wallet_topups SET paystack_reference = ? WHERE id = ?").bind(reference, target.id).run();
  await settleWalletTopup(env, target.id, {
    externalReference: `WALLET-${target.id}`,
    status: "success",
    receiptNumber: verified.receiptNumber,
    amount: verified.amount,
  });
  return { ok: true };
}
