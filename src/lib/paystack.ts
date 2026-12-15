// Loads Paystack's inline popup script and opens it for one charge. The
// server never starts the charge - the popup runs entirely in the browser,
// and the only thing the backend trusts afterwards is Paystack's own answer
// when asked to verify the reference (see functions/api/paystack/verify.ts).

declare global {
  interface Window {
    PaystackPop?: {
      setup: (options: Record<string, unknown>) => { openIframe: () => void };
    };
  }
}

const SCRIPT_SRC = "https://js.paystack.co/v1/inline.js";
let scriptPromise: Promise<void> | null = null;

function loadPaystackScript(): Promise<void> {
  if (window.PaystackPop) return Promise.resolve();
  if (scriptPromise) return scriptPromise;
  scriptPromise = new Promise((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(`script[src="${SCRIPT_SRC}"]`);
    if (existing) {
      existing.addEventListener("load", () => resolve());
      existing.addEventListener("error", () => reject(new Error("Could not load Paystack")));
      return;
    }
    const script = document.createElement("script");
    script.src = SCRIPT_SRC;
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error("Could not load Paystack"));
    document.head.appendChild(script);
  });
  return scriptPromise;
}

export interface PaystackChargeOptions {
  email: string;
  /** Major currency unit (e.g. 1129 for KES 1,129, or 7.50 for $7.50). */
  amount: number;
  currency: "KES" | "USD";
  reference: string;
  metadata?: Record<string, unknown>;
}

export class PaystackCancelled extends Error {
  constructor() { super("Payment window was closed"); this.name = "PaystackCancelled"; }
}

export async function openPaystackPopup(opts: PaystackChargeOptions): Promise<{ reference: string }> {
  await loadPaystackScript();
  const publicKey = import.meta.env.VITE_PAYSTACK_PUBLIC_KEY as string | undefined;
  if (!publicKey) throw new Error("Payments are not configured yet. Please contact us.");
  if (!window.PaystackPop) throw new Error("Could not load the payment window. Please try again.");

  return new Promise((resolve, reject) => {
    let settled = false;
    const handler = window.PaystackPop!.setup({
      key: publicKey,
      email: opts.email,
      amount: Math.round(opts.amount * 100),
      currency: opts.currency,
      ref: opts.reference,
      metadata: opts.metadata || {},
      callback: (response: { reference: string }) => {
        settled = true;
        resolve({ reference: response.reference });
      },
      onClose: () => {
        if (!settled) reject(new PaystackCancelled());
      },
    });
    handler.openIframe();
  });
}
