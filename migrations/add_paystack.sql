-- Migration: Paystack payments (replaces PayHero)
-- Date: 2026-12-15
--
-- functions/api/_lib/orderSchema.ts and functions/api/_lib/settleWallet.ts
-- add these columns themselves on first use, so running this by hand isn't
-- required - it's kept here for documentation/consistency with the earlier
-- PayHero migration. The old payhero_reference columns are left in place
-- (harmless leftovers) rather than dropped.

ALTER TABLE orders ADD COLUMN paystack_reference TEXT;
ALTER TABLE orders ADD COLUMN currency TEXT DEFAULT 'KES';

ALTER TABLE wallet_topups ADD COLUMN paystack_reference TEXT;

CREATE TABLE IF NOT EXISTS paystack_callback_logs (
  id VARCHAR(36) PRIMARY KEY,
  reference TEXT,
  raw_payload TEXT NOT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);
