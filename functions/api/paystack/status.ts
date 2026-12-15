// Cloudflare Pages Function - Admin manual fallback to recheck a payment with
// Paystack directly, in case the webhook was missed and the customer never
// came back to trigger the client-side verify call.
import type { PaystackEnv } from "../_lib/paystack";
import { settleByReference } from "../_lib/paystackSettle";
import { hasPermission } from "../_lib/teamAuth";

interface Env extends PaystackEnv {
  DB: D1Database;
}

export async function onRequestGet(context: { env: Env; request: Request }) {
  const { env, request } = context;

  if (!(await hasPermission(request, env, "orders"))) {
    return new Response(JSON.stringify({ error: "Unauthorized" }), {
      status: 401,
      headers: { "Content-Type": "application/json" },
    });
  }

  const url = new URL(request.url);
  const orderId = url.searchParams.get("order_id");
  if (!orderId) {
    return new Response(JSON.stringify({ error: "order_id is required" }), {
      status: 400,
      headers: { "Content-Type": "application/json" },
    });
  }

  const order = await env.DB.prepare("SELECT * FROM orders WHERE id = ?").bind(orderId).first();
  if (!order) {
    return new Response(JSON.stringify({ error: "Order not found" }), {
      status: 404,
      headers: { "Content-Type": "application/json" },
    });
  }

  if (!order.paystack_reference) {
    return new Response(JSON.stringify({ error: "No Paystack reference on this order yet" }), {
      status: 400,
      headers: { "Content-Type": "application/json" },
    });
  }

  const previousPaymentStatus = order.payment_status;
  const result = await settleByReference(env, order.paystack_reference as string);
  const updated = await env.DB.prepare("SELECT payment_status FROM orders WHERE id = ?")
    .bind(orderId).first<{ payment_status: string }>();

  return new Response(JSON.stringify({
    success: result.ok,
    error: result.ok ? undefined : result.error,
    previous_payment_status: previousPaymentStatus,
    paystack_status: updated?.payment_status,
    order_updated: result.ok && !result.alreadyPaid,
  }), {
    headers: { "Content-Type": "application/json" },
  });
}
