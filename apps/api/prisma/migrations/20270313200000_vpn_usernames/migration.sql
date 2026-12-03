-- VPN usernames like `bito_7YUXFR`: a store's own prefix (set by admins), and each account's username kept once.
ALTER TABLE "stores" ADD COLUMN "vpn_username_prefix" TEXT;
ALTER TABLE "stores" ADD CONSTRAINT "stores_vpn_username_prefix_check" CHECK ("vpn_username_prefix" IS NULL OR "vpn_username_prefix" ~ '^[a-z][a-z0-9]{1,9}$');

ALTER TABLE "vpn_subscriptions" ADD COLUMN "username" TEXT;
UPDATE "vpn_subscriptions" s SET "username" = d."serial" FROM "order_deliveries" d WHERE d."id" = s."delivery_id";
CREATE UNIQUE INDEX "vpn_subscriptions_username_key" ON "vpn_subscriptions"("username");
