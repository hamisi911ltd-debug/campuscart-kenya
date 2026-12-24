import { useCallback, useEffect, useRef, useState } from "react";
import { CheckCircle2, Loader2, Smartphone, XCircle } from "lucide-react";

type Phase = "phone" | "waiting" | "paid" | "failed";

interface MpesaPaymentProps {
  /** Exactly one of these identifies what's being paid for. */
  orderId?: string;
  topupId?: string;
  email?: string;
  defaultPhone?: string;
  onPaid?: () => void;
}

const POLL_MS = 3000;
const GIVE_UP_MS = 90000;

/** CampusMart's own "enter your phone, check your phone" M-Pesa screen - the
 * STK push itself runs through Paystack's Charge API (see charge-mpesa.ts),
 * never through Paystack's popup. Card payments still use the Paystack
 * popup elsewhere (OrderPayment.tsx) since card entry has to stay inside
 * Paystack's own secure iframe for PCI-DSS reasons. */
export const MpesaPayment = ({ orderId, topupId, email, defaultPhone, onPaid }: MpesaPaymentProps) => {
  const [phone, setPhone] = useState(defaultPhone || "");
  const [phase, setPhase] = useState<Phase>("phone");
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const referenceRef = useRef<string | null>(null);
  const stopRef = useRef(false);

  useEffect(() => () => { stopRef.current = true; }, []);

  const poll = useCallback(async (reference: string) => {
    const startedAt = Date.now();
    while (!stopRef.current) {
      if (Date.now() - startedAt > GIVE_UP_MS) {
        setError("This is taking longer than expected. If you entered your M-Pesa PIN, it may still go through - check your orders shortly, or try again.");
        setPhase("failed");
        return;
      }
      await new Promise((r) => setTimeout(r, POLL_MS));
      if (stopRef.current) return;
      try {
        const res = await fetch(`/api/paystack/charge-status?reference=${encodeURIComponent(reference)}`);
        const data = await res.json().catch(() => ({}));
        if (data.status === "success") {
          setPhase("paid");
          onPaid?.();
          return;
        }
        if (data.status === "failed") {
          setError("The M-Pesa payment was not completed.");
          setPhase("failed");
          return;
        }
      } catch {
        // transient network hiccup - keep polling
      }
    }
  }, [onPaid]);

  const pay = useCallback(async () => {
    setError("");
    setPhase("waiting");
    try {
      const res = await fetch("/api/paystack/charge-mpesa", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ order_id: orderId, topup_id: topupId, phone, email }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) throw new Error(data.error || "Could not start the M-Pesa payment");

      setMessage(data.message || "Enter your M-Pesa PIN on your phone to complete payment.");
      if (data.status === "success") {
        setPhase("paid");
        onPaid?.();
        return;
      }
      referenceRef.current = data.reference;
      poll(data.reference);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Payment failed");
      setPhase("failed");
    }
  }, [orderId, topupId, phone, email, poll, onPaid]);

  if (phase === "paid") {
    return (
      <div className="rounded-xl bg-green-50 p-4 text-sm font-semibold text-green-700 dark:bg-green-950 dark:text-green-300">
        <CheckCircle2 className="mx-auto mb-1 h-8 w-8" />
        Payment received - thank you!
      </div>
    );
  }

  if (phase === "waiting") {
    return (
      <div className="rounded-xl bg-blue-50 p-4 text-sm text-blue-800 dark:bg-blue-950 dark:text-blue-200">
        <Loader2 className="mx-auto mb-2 h-8 w-8 animate-spin" />
        <p className="font-bold">Check your phone</p>
        <p className="mt-1">{message}</p>
      </div>
    );
  }

  if (phase === "failed") {
    return (
      <div className="rounded-xl bg-red-50 p-4 text-sm text-red-700 dark:bg-red-950 dark:text-red-300">
        <XCircle className="mx-auto mb-1 h-8 w-8" />
        <p className="font-semibold">{error || "The payment did not go through."}</p>
        <button
          onClick={() => setPhase("phone")}
          className="mt-3 rounded-full bg-primary px-5 py-2 text-sm font-bold text-primary-foreground hover:bg-primary-glow"
        >
          Try again
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <label className="text-xs font-semibold text-muted-foreground">
        M-Pesa phone number
        <input
          value={phone}
          onChange={(e) => setPhone(e.target.value)}
          type="tel"
          inputMode="tel"
          autoComplete="tel"
          placeholder="07XX XXX XXX"
          className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-primary/40"
        />
      </label>
      {error && <p className="text-xs font-semibold text-destructive">{error}</p>}
      <button
        onClick={pay}
        disabled={!phone.trim()}
        className="inline-flex w-full items-center justify-center gap-2 rounded-full bg-green-600 px-6 py-2.5 text-sm font-bold text-white hover:bg-green-700 disabled:opacity-50"
      >
        <Smartphone className="h-4 w-4" /> Pay with M-Pesa
      </button>
    </div>
  );
};
