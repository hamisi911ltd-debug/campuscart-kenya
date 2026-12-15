import { describe, it, expect, vi, afterEach } from "vitest";
import {
  verifyTransaction,
  verifyWebhookSignature,
  parseReference,
  makeOrderReference,
  makeWalletReference,
  type PaystackEnv,
} from "./paystack";

const env: PaystackEnv = { PAYSTACK_SECRET_KEY: "sk_test_abc" };

function mockFetchOnce(body: unknown, ok = true) {
  const fetchMock = vi.fn().mockResolvedValue({
    ok,
    status: ok ? 200 : 400,
    text: async () => JSON.stringify(body),
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("verifyTransaction", () => {
  it("GETs the verify endpoint with the secret key and converts kobo to major units", async () => {
    const fetchMock = mockFetchOnce({
      status: true,
      data: { status: "success", amount: 112900, currency: "KES", reference: "order_abc_123", id: 999 },
    });

    const result = await verifyTransaction(env, "order_abc_123");

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://api.paystack.co/transaction/verify/order_abc_123");
    expect(init.headers.Authorization).toBe("Bearer sk_test_abc");

    expect(result).toMatchObject({
      success: true,
      status: "success",
      reference: "order_abc_123",
      amount: 1129,
      currency: "KES",
    });
  });

  it("maps a failed/abandoned Paystack status to failed", async () => {
    mockFetchOnce({ status: true, data: { status: "abandoned", amount: 100, currency: "KES" } });
    const result = await verifyTransaction(env, "order_x_1");
    expect(result.status).toBe("failed");
  });

  it("reports failure when Paystack responds non-ok", async () => {
    mockFetchOnce({ status: false, message: "Transaction not found" }, false);
    const result = await verifyTransaction(env, "nope");
    expect(result.success).toBe(false);
  });
});

describe("parseReference", () => {
  it("recovers an order id from a reference this app minted", () => {
    expect(parseReference(makeOrderReference("order-uuid-1"))).toEqual({ type: "order", id: "order-uuid-1" });
  });

  it("recovers a wallet top-up id from a reference this app minted", () => {
    expect(parseReference(makeWalletReference("topup-uuid-1"))).toEqual({ type: "wallet", id: "topup-uuid-1" });
  });

  it("rejects anything that isn't one of our own references", () => {
    expect(parseReference("not_ours")).toBeNull();
    expect(parseReference("random-string")).toBeNull();
  });
});

describe("verifyWebhookSignature", () => {
  it("accepts a signature computed the same way Paystack computes it", async () => {
    const secret = "whsec_test";
    const body = JSON.stringify({ event: "charge.success", data: { reference: "order_x_1" } });
    const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-512" }, false, ["sign"]);
    const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(body));
    const hex = Array.from(new Uint8Array(sig)).map((b) => b.toString(16).padStart(2, "0")).join("");

    expect(await verifyWebhookSignature(secret, body, hex)).toBe(true);
  });

  it("rejects a forged signature", async () => {
    expect(await verifyWebhookSignature("whsec_test", "{}", "deadbeef")).toBe(false);
  });

  it("rejects a missing signature", async () => {
    expect(await verifyWebhookSignature("whsec_test", "{}", null)).toBe(false);
  });
});
