ALTER TABLE "users" ADD COLUMN "account_type" text DEFAULT 'client' NOT NULL;--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_account_type_chk" CHECK ("users"."account_type" in ('client', 'seller', 'driver'));--> statement-breakpoint
-- Comptes existants : le profil se déduit de ce qu'ils font déjà.
UPDATE "users" SET "account_type" = 'driver' WHERE "id" IN (SELECT "user_id" FROM "driver_profiles");--> statement-breakpoint
UPDATE "users" SET "account_type" = 'seller' WHERE "account_type" = 'client' AND "id" IN (SELECT "user_id" FROM "shop_members" WHERE "role" = 'owner' AND "user_id" IS NOT NULL);
