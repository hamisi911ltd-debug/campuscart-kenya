import { useState, useEffect, type FormEvent } from "react";
import { useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { PageShell } from "@/components/PageShell";
import { useShop } from "@/store/shop";
import { CheckCircle2, MapPin, Loader2, Wallet, CreditCard, Download, AlertTriangle, Globe, Smartphone } from "lucide-react";
import { OrderPayment } from "@/components/OrderPayment";
import { MpesaPayment } from "@/components/MpesaPayment";
import { downloadReceipt, type ReceiptData } from "@/lib/receipt";
import { DELIVERY_AREAS, DELIVERY_COUNTIES, DELIVERY_FEE, DELIVERY_NOTICE, isValidKenyanPhone } from "@/data/deliveryAreas";

const DETAILS_KEY = "campusmart_delivery_details";
const fieldClass = "w-full rounded-lg border border-border bg-background px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-primary/40";

interface Order {
  id: string;
  orderNumber: string;
  customer: {
    name: string;
    email: string;
    phone: string;
  };
  items: Array<{
    productId: string;
    productTitle: string;
    price: number;
    quantity: number;
    seller?: {
      name: string;
      email: string;
      phone: string;
      campus: string;
    };
  }>;
  total: number;
  deliveryAddress: string;
  location?: { lat: number; lng: number };
  status: 'pending' | 'processing' | 'shipped' | 'delivered' | 'cancelled';
  createdAt: string;
  updatedAt: string;
}

const CheckoutPage = () => {
  const { cart, cartTotal, clearCart, removeFromCart, user, refreshUser } = useShop();
  const navigate = useNavigate();
  // Delivery details, collected the way Kilimall's checkout does: who is
  // receiving it, how to reach them, and exactly where it's going.
  const saved = (() => {
    try { return JSON.parse(localStorage.getItem(DETAILS_KEY) || "{}"); } catch { return {}; }
  })();
  const [recipientName, setRecipientName] = useState<string>(saved.recipientName || user?.name || "");
  const [phone, setPhone] = useState<string>(saved.phone || user?.phone || "");
  const [altPhone, setAltPhone] = useState<string>(saved.altPhone || "");
  // A county saved from an earlier order that we no longer deliver to is dropped.
  const [county, setCounty] = useState<string>((DELIVERY_COUNTIES as readonly string[]).includes(saved.county) ? saved.county : "");
  // Delivery is to the CBD of the chosen city, so there is no separate town to type.
  const town = "CBD";
  const [address, setAddress] = useState<string>(saved.address || "");
  const [deliveryNote, setDeliveryNote] = useState("");
  const [done, setDone] = useState(false);
  const [paidWithWallet, setPaidWithWallet] = useState(false);
  const [payMethod, setPayMethod] = useState<"wallet" | "card" | "mpesa">("card");
  // Local buyers pay in KES (card or M-Pesa, Paystack picks what to show); international buyers pay in USD.
  const [currency, setCurrency] = useState<"KES" | "USD">("KES");
  const [submitting, setSubmitting] = useState(false);
  const [orderNumber, setOrderNumber] = useState("");
  const [orderId, setOrderId] = useState("");
  const [paystackReference, setPaystackReference] = useState("");
  const [orderTotalCharged, setOrderTotalCharged] = useState(0);
  const [receipt, setReceipt] = useState<ReceiptData | null>(null);
  // Live check of every cart item against the original listing, so the customer knows before paying.
  const [stockCheck, setStockCheck] = useState<{ state: "checking" | "done"; soldOut: Array<{ id: string; title: string }> }>({ state: "checking", soldOut: [] });
  const cartKey = cart.map((c) => c.product.id).join(",");
  useEffect(() => {
    if (!cartKey) return;
    let cancelled = false;
    setStockCheck({ state: "checking", soldOut: [] });
    fetch("/api/availability", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ product_ids: cartKey.split(",") }),
    })
      .then((r) => (r.ok ? r.json() : { items: [] }))
      .then((data) => {
        if (cancelled) return;
        const soldOut = (data.items || [])
          .filter((i: { status: string }) => i.status === "unavailable")
          .map((i: { product_id: string; title: string }) => ({ id: i.product_id, title: i.title }));
        setStockCheck({ state: "done", soldOut });
      })
      .catch(() => { if (!cancelled) setStockCheck({ state: "done", soldOut: [] }); });
    return () => { cancelled = true; };
  }, [cartKey]);

  // Flat delivery fee on every order.
  const getDeliveryFee = (subtotal: number): number => (subtotal > 0 ? DELIVERY_FEE : 0);

  const deliveryFee = getDeliveryFee(cartTotal);
  const orderTotal = cartTotal + deliveryFee;
  const walletBalance = user?.walletBalance || 0;
  const walletCovers = walletBalance >= orderTotal;

  // No longer needed: getCurrentLocation and openLocationSettings are handled by LocationPicker

  if (cart.length === 0 && !done) {
    return (
      <PageShell title="Checkout" noIndex>
        <p className="rounded-xl bg-card p-6 text-center text-sm text-muted-foreground shadow-card">Your cart is empty.</p>
      </PageShell>
    );
  }

  if (done) {
    return (
      <PageShell title="Order confirmed" noIndex>
        <div className="rounded-2xl bg-card p-8 text-center shadow-elevated">
          <CheckCircle2 className="mx-auto h-14 w-14 text-success" />
          <h2 className="mt-3 text-xl font-extrabold">Asante sana!</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Order #{orderNumber} has been placed successfully!
          </p>
          <p className="mt-2 text-sm text-muted-foreground">
            {paidWithWallet
              ? "Paid from your wallet balance. We're preparing your order now."
              : "Complete your payment below. Your order is confirmed as soon as it goes through."}
          </p>
          {!paidWithWallet && orderId && (
            <div className="mt-4">
              {payMethod === "mpesa" ? (
                <MpesaPayment
                  orderId={orderId}
                  email={user?.email}
                  defaultPhone={phone}
                  onPaid={() => setReceipt((r) => {
                    if (!r) return r;
                    const paidReceipt = { ...r, paid: true };
                    downloadReceipt(paidReceipt).catch(() => {});
                    return paidReceipt;
                  })}
                />
              ) : (
                <OrderPayment
                  orderId={orderId}
                  reference={paystackReference}
                  amount={orderTotalCharged}
                  currency={currency}
                  email={user?.email}
                  autoStart
                  onPaid={() => setReceipt((r) => {
                    if (!r) return r;
                    const paidReceipt = { ...r, paid: true };
                    downloadReceipt(paidReceipt).catch(() => {});
                    return paidReceipt;
                  })}
                />
              )}
            </div>
          )}
          {receipt?.paid && (
            <>
              <p className="mt-3 text-xs text-muted-foreground">
                Your receipt has also been sent to your WhatsApp.
              </p>
              <button
                onClick={() => downloadReceipt(receipt).catch(() => toast.error("Could not create the receipt"))}
                className="mt-4 inline-flex items-center gap-2 rounded-full border-2 border-primary px-6 py-2.5 text-sm font-bold text-primary hover:bg-primary/5"
              >
                <Download className="h-4 w-4" /> Download receipt (PDF)
              </button>
            </>
          )}
          <div className="mt-5 flex gap-3 justify-center">
            <button 
              onClick={() => navigate("/orders")} 
              className="rounded-full bg-primary px-6 py-2.5 text-sm font-bold text-primary-foreground hover:bg-primary-glow"
            >
              Track Order
            </button>
            <button 
              onClick={() => navigate("/")} 
              className="rounded-full gradient-accent px-6 py-2.5 text-sm font-bold text-accent-foreground shadow-accent"
            >
              Continue shopping
            </button>
          </div>
        </div>
      </PageShell>
    );
  }

  const submit = async (e: FormEvent) => {
    e.preventDefault();

    if (submitting) return;

    if (stockCheck.soldOut.length > 0) {
      toast.error("Some items in your cart are out of stock. Please remove them to continue.");
      return;
    }

    if (!user) {
      toast.error("Please sign in to continue");
      navigate('/auth');
      return;
    }

    if (!isValidKenyanPhone(phone)) {
      toast.error("Enter a valid phone number, e.g. 0712 345 678 - it's the number we'll use to reach you about delivery");
      return;
    }
    if (altPhone.trim() && !isValidKenyanPhone(altPhone)) {
      toast.error("The alternative phone number isn't valid");
      return;
    }
    if (!county) {
      toast.error(DELIVERY_NOTICE);
      return;
    }

    if (address.trim().length < 5) {
      toast.error("Please enter the building, street or landmark in the CBD where we should deliver");
      return;
    }

    if (payMethod === "wallet" && !walletCovers) {
      toast.error("Wallet balance is too low. Top up or pay by card/mobile money instead.");
      return;
    }

    setSubmitting(true);

    // Generate order number
    const newOrderNumber = `CM${Date.now().toString().slice(-8)}`;
    setOrderNumber(newOrderNumber);

    // Prepare order data for API
    const orderData = {
      buyer_id: user.id,
      items: cart.map(({ product, qty }) => ({
        product_id: product.id,
        quantity: qty,
        price: product.price,
      })),
      total_amount: orderTotal,
      order_number: newOrderNumber,
      payment_method: payMethod,
      currency,
      delivery_address: address,
      recipient_name: recipientName.trim(),
      alt_phone: altPhone.trim() || undefined,
      county,
      town,
      delivery_note: deliveryNote.trim() || undefined,
      buyer_phone: phone.trim(),
      notes: `Customer: ${user.name}`,
    };

    try {
      // Save order to database via checkout API
      const response = await fetch('/api/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(orderData),
      });

      if (!response.ok) {
        const failure = await response.json().catch(() => ({}));
        throw new Error(failure.error || 'Failed to save order');
      }

      const result = await response.json();
      if (result.order_number) setOrderNumber(result.order_number);
      setOrderTotalCharged(result.total_amount ?? orderTotal);

      // Built from the order as the server priced it; only downloaded once payment
      // actually succeeds (wallet pays instantly below, Paystack via OrderPayment's onPaid).
      const receiptData: ReceiptData = {
        orderNumber: result.order_number || newOrderNumber,
        date: new Date(),
        customerName: recipientName.trim() || user.name,
        phone: phone.trim(),
        address: [address.trim(), `${county} CBD`].filter(Boolean).join(", "),
        items: cart.map(({ product, qty }) => ({ title: product.title, qty, price: product.price })),
        deliveryFee: result.delivery_fee ?? deliveryFee,
        paymentMethod: payMethod === "wallet" ? "Wallet" : payMethod === "mpesa" ? "M-Pesa" : "Card",
        paid: false,
      };
      setReceipt(receiptData);

      try {
        localStorage.setItem(DETAILS_KEY, JSON.stringify({
          recipientName: recipientName.trim(), phone: phone.trim(), altPhone: altPhone.trim(),
          county, address: address.trim(),
        }));
      } catch { /* storage unavailable - not essential */ }

      // --- Pay from wallet balance ---
      if (payMethod === "wallet") {
        const payRes = await fetch('/api/wallet/pay', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ user_id: user.id, order_id: result.order_id }),
        });
        const payData = await payRes.json();

        if (!payRes.ok || !payData.success) {
          toast.error(payData.error || "Wallet payment failed. Try card/mobile money instead.");
          setSubmitting(false);
          return;
        }

        await refreshUser();
        toast.success("Paid from wallet!");
        setReceipt((r) => { if (!r) return r; const paidReceipt = { ...r, paid: true }; downloadReceipt(paidReceipt).catch(() => {}); return paidReceipt; });
        setPaidWithWallet(true);
        await clearCart();
        setDone(true);
        setSubmitting(false);
        return;
      }

      // --- Card/mobile money via Paystack: the next screen opens the payment
      // popup straight away and verifies the result (see OrderPayment). ---
      setOrderId(result.order_id);
      setPaystackReference(result.paystack_reference);
      toast.success("Order placed successfully!");
      await clearCart();
      setDone(true);
      setSubmitting(false);

    } catch (error) {
      console.error('Error placing order:', error);
      toast.error(error instanceof Error && error.message ? error.message : "Failed to place order. Please try again.");
      setSubmitting(false);
    }
  };

  return (
    <PageShell title="Checkout" noIndex>
      <div className="min-h-screen pb-4">
        <form onSubmit={submit} className="grid gap-3 lg:gap-6 lg:grid-cols-[1fr_320px] max-w-7xl mx-auto">
          <div className="space-y-3 lg:space-y-4 overflow-hidden">
            {/* Live availability on the original listing */}
            {stockCheck.state === "checking" ? (
              <div className="flex items-center gap-2 rounded-lg bg-muted px-3 py-2 text-xs font-semibold text-muted-foreground">
                <Loader2 className="h-4 w-4 animate-spin" /> Checking that your items are in stock...
              </div>
            ) : stockCheck.soldOut.length > 0 ? (
              <div className="rounded-lg bg-red-50 p-3 text-sm text-red-700 dark:bg-red-950 dark:text-red-300">
                <p className="flex items-center gap-2 font-bold"><AlertTriangle className="h-4 w-4" /> Out of stock right now</p>
                <ul className="mt-1 list-disc pl-5 text-xs">
                  {stockCheck.soldOut.map((i) => (
                    <li key={i.id} className="mt-1">
                      {i.title}{" "}
                      <button type="button" onClick={() => removeFromCart(i.id)} className="font-bold underline">Remove from cart</button>
                    </li>
                  ))}
                </ul>
              </div>
            ) : (
              <div className="flex items-center gap-2 rounded-lg bg-green-50 px-3 py-2 text-xs font-semibold text-green-700 dark:bg-green-950 dark:text-green-300">
                <CheckCircle2 className="h-4 w-4" /> All items are in stock
              </div>
            )}
            {/* Delivery details */}
            <div className="rounded-lg lg:rounded-xl bg-card p-3 lg:p-4 shadow-card">
              <h2 className="text-sm lg:text-base font-bold mb-1">Delivery Details</h2>
              <p className="mb-2 lg:mb-3 rounded-lg bg-accent/10 px-3 py-1.5 text-xs font-semibold text-accent">{DELIVERY_NOTICE}</p>
              <div className="grid gap-2.5 sm:grid-cols-2">
                <label className="text-xs font-semibold text-muted-foreground sm:col-span-2">
                  Full name of person receiving the order
                  <input value={recipientName} onChange={(e) => setRecipientName(e.target.value)} required
                    autoComplete="name" placeholder="e.g. Jane Wanjiku" className={`mt-1 ${fieldClass}`} />
                </label>
                <label className="text-xs font-semibold text-muted-foreground">
                  Phone number (for delivery updates)
                  <input value={phone} onChange={(e) => setPhone(e.target.value)} required type="tel"
                    inputMode="tel" autoComplete="tel" placeholder="07XX XXX XXX" className={`mt-1 ${fieldClass}`} />
                </label>
                <label className="text-xs font-semibold text-muted-foreground">
                  Alternative phone (optional)
                  <input value={altPhone} onChange={(e) => setAltPhone(e.target.value)} type="tel"
                    inputMode="tel" placeholder="07XX XXX XXX" className={`mt-1 ${fieldClass}`} />
                </label>
                <label className="text-xs font-semibold text-muted-foreground sm:col-span-2">
                  Delivery area
                  <select value={county} onChange={(e) => setCounty(e.target.value)} required className={`mt-1 ${fieldClass}`}>
                    <option value="">Select where to deliver</option>
                    {DELIVERY_AREAS.map((a) => <option key={a.county} value={a.county}>{a.label}</option>)}
                  </select>
                </label>
                <label className="text-xs font-semibold text-muted-foreground sm:col-span-2">
                  Building / street / landmark in the CBD
                  <input value={address} onChange={(e) => setAddress(e.target.value)} required
                    placeholder="e.g. Kimathi House, Kimathi Street, near Archives" className={`mt-1 ${fieldClass}`} />
                </label>
                <label className="text-xs font-semibold text-muted-foreground sm:col-span-2">
                  Delivery note for the rider (optional)
                  <input value={deliveryNote} onChange={(e) => setDeliveryNote(e.target.value)}
                    placeholder="e.g. Call when you arrive, gate is blue" className={`mt-1 ${fieldClass}`} />
                </label>
              </div>
            </div>

            {/* Where are you paying from? */}
            <div className="rounded-lg lg:rounded-xl bg-card p-3 lg:p-4 shadow-card">
              <h2 className="text-sm lg:text-base font-bold mb-2 lg:mb-3">Where are you paying from?</h2>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setCurrency("KES")}
                  className={`flex items-center justify-center gap-2 rounded-lg border p-2.5 text-sm font-bold transition ${currency === "KES" ? "border-accent bg-accent/5 ring-1 ring-accent" : "border-border hover:border-accent/50"}`}
                >
                  Kenya (KES)
                </button>
                <button
                  type="button"
                  onClick={() => { setCurrency("USD"); setPayMethod("card"); }}
                  className={`flex items-center justify-center gap-2 rounded-lg border p-2.5 text-sm font-bold transition ${currency === "USD" ? "border-accent bg-accent/5 ring-1 ring-accent" : "border-border hover:border-accent/50"}`}
                >
                  <Globe className="h-4 w-4" /> International (USD)
                </button>
              </div>
            </div>

            {/* Payment Method */}
            <div className="rounded-lg lg:rounded-xl bg-card p-3 lg:p-4 shadow-card">
              <h2 className="text-sm lg:text-base font-bold mb-2 lg:mb-3">Payment Method</h2>
              <div className="space-y-2">
                {currency === "KES" && (
                  <button
                    type="button"
                    onClick={() => setPayMethod("wallet")}
                    className={`flex w-full items-center gap-3 rounded-lg border p-3 text-left transition ${payMethod === "wallet" ? "border-accent bg-accent/5 ring-1 ring-accent" : "border-border hover:border-accent/50"}`}
                  >
                    <div className="flex h-9 w-9 items-center justify-center rounded-full bg-accent/10 text-accent">
                      <Wallet className="h-4 w-4" />
                    </div>
                    <div className="flex-1">
                      <div className="text-sm font-bold">CampusMart Wallet</div>
                      <div className="text-xs text-muted-foreground">
                        Balance: KES {walletBalance.toLocaleString()}
                        {!walletCovers && <span className="text-destructive"> · Too low for this order</span>}
                      </div>
                    </div>
                    <span className={`h-4 w-4 rounded-full border-2 ${payMethod === "wallet" ? "border-accent bg-accent" : "border-muted-foreground"}`} />
                  </button>
                )}

                {currency === "KES" && (
                  <button
                    type="button"
                    onClick={() => setPayMethod("mpesa")}
                    className={`flex w-full items-center gap-3 rounded-lg border p-3 text-left transition ${payMethod === "mpesa" ? "border-accent bg-accent/5 ring-1 ring-accent" : "border-border hover:border-accent/50"}`}
                  >
                    <div className="flex h-9 w-9 items-center justify-center rounded-full bg-green-100 text-green-600 dark:bg-green-950">
                      <Smartphone className="h-4 w-4" />
                    </div>
                    <div className="flex-1">
                      <div className="text-sm font-bold">M-Pesa</div>
                      <div className="text-xs text-muted-foreground">Enter your number and approve the prompt on your phone</div>
                    </div>
                    <span className={`h-4 w-4 rounded-full border-2 ${payMethod === "mpesa" ? "border-accent bg-accent" : "border-muted-foreground"}`} />
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => setPayMethod("card")}
                  className={`flex w-full items-center gap-3 rounded-lg border p-3 text-left transition ${payMethod === "card" ? "border-accent bg-accent/5 ring-1 ring-accent" : "border-border hover:border-accent/50"}`}
                >
                  <div className="flex h-9 w-9 items-center justify-center rounded-full bg-blue-100 text-blue-600 dark:bg-blue-950">
                    <CreditCard className="h-4 w-4" />
                  </div>
                  <div className="flex-1">
                    <div className="text-sm font-bold">Card</div>
                    <div className="text-xs text-muted-foreground">Pay securely by card in a popup right after you place the order</div>
                  </div>
                  <span className={`h-4 w-4 rounded-full border-2 ${payMethod === "card" ? "border-accent bg-accent" : "border-muted-foreground"}`} />
                </button>
              </div>
              {payMethod === "wallet" && !walletCovers && (
                <button
                  type="button"
                  onClick={() => navigate("/wallet")}
                  className="mt-2 w-full rounded-lg bg-accent/10 py-2 text-xs font-bold text-accent hover:bg-accent/20"
                >
                  Top up wallet →
                </button>
              )}
            </div>

            {/* Order Confirmation */}
            <div className="rounded-lg lg:rounded-xl bg-card p-3 lg:p-4 shadow-card">
              <h2 className="text-sm lg:text-base font-bold mb-2 lg:mb-3">Confirm Order Details</h2>
              <div className="space-y-1.5 lg:space-y-2 text-xs lg:text-sm">
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Deliver to:</span>
                  <span className="font-semibold truncate ml-2 max-w-[200px]">{recipientName || '—'}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Phone:</span>
                  <span className="font-semibold">{phone || '—'}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Area:</span>
                  <span className="font-semibold truncate ml-2 max-w-[200px]">{county ? `${county} CBD` : '—'}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Items:</span>
                  <span className="font-semibold">{cart.length} item{cart.length > 1 ? 's' : ''}</span>
                </div>
              </div>
            </div>
          </div>

          {/* Order Summary Sidebar - Fixed height and scrollable */}
          <aside className="lg:sticky lg:top-20 h-fit max-h-[calc(100vh-6rem)] rounded-lg lg:rounded-xl bg-card p-3 lg:p-4 shadow-elevated overflow-hidden flex flex-col">
            <h2 className="text-sm lg:text-base font-bold mb-2 lg:mb-3">Order Summary</h2>
            
            {/* Scrollable items list */}
            <ul className="flex-1 space-y-1.5 lg:space-y-2 text-xs lg:text-sm max-h-32 lg:max-h-48 overflow-y-auto mb-3">
              {cart.map(({ product, qty }) => (
                <li key={product.id} className="flex justify-between gap-2 py-1">
                  <span className="line-clamp-2 text-xs">{product.title} × {qty}</span>
                  <span className="shrink-0 font-bold text-xs">KES {(product.price * qty).toLocaleString()}</span>
                </li>
              ))}
            </ul>
            
            {/* Pricing breakdown */}
            <div className="space-y-1.5 lg:space-y-2 text-xs lg:text-sm border-t border-border pt-2 lg:pt-3">
              <div className="flex justify-between">
                <span className="text-muted-foreground">Subtotal</span>
                <span className="font-semibold">KES {cartTotal.toLocaleString()}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">Delivery</span>
                <span className="font-semibold">KES {deliveryFee}</span>
              </div>
              <div className="text-xs text-muted-foreground">Flat delivery fee on every order</div>
            </div>
            
            {/* Total and button */}
            <div className="mt-2 lg:mt-3 flex justify-between border-t border-border pt-2 lg:pt-3 text-sm lg:text-base font-bold">
              <span>Total</span>
              <span className="text-accent">KES {orderTotal.toLocaleString()}</span>
            </div>
            {currency === "USD" && (
              <p className="mt-1 text-[11px] text-muted-foreground">You'll be charged in USD at today's rate when you pay.</p>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="mt-3 lg:mt-4 flex w-full items-center justify-center gap-2 rounded-full gradient-accent py-2 lg:py-2.5 text-xs lg:text-sm font-bold text-accent-foreground shadow-accent hover:scale-[1.02] transition disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {submitting && <Loader2 className="h-4 w-4 animate-spin" />}
              {payMethod === 'wallet'
                ? `Pay KES ${orderTotal.toLocaleString()} from Wallet`
                : 'Place Order'}
            </button>
            
          </aside>
        </form>
      </div>
    </PageShell>
  );
};

export default CheckoutPage;
