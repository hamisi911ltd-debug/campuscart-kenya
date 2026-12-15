import { useCallback, useEffect, useRef, useState } from "react";
import { CheckCircle2, CreditCard, Loader2, XCircle } from "lucide-react";
import { openPaystackPopup, PaystackCancelled } from "@/lib/paystack";

type Phase = "idle" | "opening" | "verifying" | "paid" | "failed";

interface OrderPaymentProps {
  orderId: string;
  /** The order's total, in `currency`. */
  amount: number;
  currency: "KES" | "USD";
  /** Optional - Paystack needs *some* email on the transaction; a placeholder is used if omitted. */
  email?: string;
  /** Open the Paystack popup as soon as this appears (right after Place Order). */
  autoStart?: boolean;
  onPaid?: () => void;
}

/** Opens Paystack's inline popup for an order and verifies the result with our server. */
export const OrderPayment = ({ orderId, amount, currency, email, autoStart = false, onPaid }: OrderPaymentProps) => {
  const [phase, setPhase] = useState<Phase>("idle");
  const [error, setError] = useState("");
  const started = useRef(false);

  const pay = useCallback(async () => {
    setError("");
    setPhase("opening");
    try {
      const { reference } = await openPaystackPopup({
        email: email || `guest-${orderId}@campusmart.co.ke`,
        amount,
        currency,
        reference: `order_${orderId}_${Date.now()}`,
        metadata: { order_id: orderId },
      });

      setPhase("verifying");
      const res = await fetch("/api/paystack/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reference }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "We could not confirm your payment");

      setPhase("paid");
      onPaid?.();
    } catch (err) {
      if (err instanceof PaystackCancelled) { setPhase("idle"); return; }
      setError(err instanceof Error ? err.message : "Payment failed");
      setPhase("failed");
    }
  }, [orderId, amount, currency, email, onPaid]);

  useEffect(() => {
    if (autoStart && !started.current) {
      started.current = true;
      pay();
    }
  }, [autoStart, pay]);

  if (phase === "paid") {
    return (
      <div className="rounded-xl bg-green-50 p-4 text-sm font-semibold text-green-700 dark:bg-green-950 dark:text-green-300">
        <CheckCircle2 className="mx-auto mb-1 h-8 w-8" />
        Payment received - thank you! We are preparing your order.
      </div>
    );
  }

  if (phase === "opening" || phase === "verifying") {
    return (
      <div className="rounded-xl bg-blue-50 p-4 text-sm text-blue-800 dark:bg-blue-950 dark:text-blue-200">
        <Loader2 className="mx-auto mb-2 h-8 w-8 animate-spin" />
        <p className="font-bold">{phase === "opening" ? "Opening the payment window…" : "Confirming your payment…"}</p>
      </div>
    );
  }

  if (phase === "failed") {
    return (
      <div className="rounded-xl bg-red-50 p-4 text-sm text-red-700 dark:bg-red-950 dark:text-red-300">
        <XCircle className="mx-auto mb-1 h-8 w-8" />
        <p className="font-semibold">{error || "The payment did not go through."}</p>
        <button onClick={pay} className="mt-3 rounded-full bg-primary px-5 py-2 text-sm font-bold text-primary-foreground hover:bg-primary-glow">
          Try again
        </button>
      </div>
    );
  }

  return (
    <button onClick={pay} className="inline-flex items-center gap-2 rounded-full bg-green-600 px-6 py-2.5 text-sm font-bold text-white hover:bg-green-700">
      <CreditCard className="h-4 w-4" /> Pay now
    </button>
  );
};
