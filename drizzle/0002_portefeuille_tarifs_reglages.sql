CREATE TABLE "delivery_tariffs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"base_fee" integer NOT NULL,
	"included_km" double precision NOT NULL,
	"per_km_fee" integer NOT NULL,
	"min_fee" integer NOT NULL,
	"max_fee" integer NOT NULL,
	"rounding_step" integer NOT NULL,
	"road_factor" double precision NOT NULL,
	"max_distance_km" double precision NOT NULL,
	"effective_from" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"created_by" uuid NOT NULL,
	"reason" text NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tariff_amounts_chk" CHECK ("delivery_tariffs"."base_fee" >= 0 and "delivery_tariffs"."per_km_fee" >= 0 and "delivery_tariffs"."min_fee" >= 0 and "delivery_tariffs"."max_fee" >= "delivery_tariffs"."min_fee"),
	CONSTRAINT "tariff_rounding_chk" CHECK ("delivery_tariffs"."rounding_step" between 1 and 1000),
	CONSTRAINT "tariff_factor_chk" CHECK ("delivery_tariffs"."road_factor" between 1 and 3 and "delivery_tariffs"."included_km" >= 0 and "delivery_tariffs"."max_distance_km" > 0)
);
--> statement-breakpoint
CREATE TABLE "ledger_accounts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"code" text NOT NULL,
	"kind" text NOT NULL,
	"owner_user_id" uuid,
	"currency" text DEFAULT 'XOF' NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ledger_accounts_code_unique" UNIQUE("code"),
	CONSTRAINT "ledger_kind_chk" CHECK ("ledger_accounts"."kind" in ('asset', 'liability', 'revenue', 'expense'))
);
--> statement-breakpoint
CREATE TABLE "ledger_entries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" text NOT NULL,
	"reference" text NOT NULL,
	"memo" text NOT NULL,
	"created_by" uuid,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ledger_postings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"entry_id" uuid NOT NULL,
	"account_id" uuid NOT NULL,
	"amount" bigint NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "posting_nonzero_chk" CHECK ("ledger_postings"."amount" <> 0)
);
--> statement-breakpoint
CREATE TABLE "payment_webhook_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"provider" text NOT NULL,
	"event_name" text,
	"provider_object_id" text,
	"signature_valid" boolean NOT NULL,
	"payload" text NOT NULL,
	"outcome" text NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "platform_settings" (
	"key" text PRIMARY KEY NOT NULL,
	"value" jsonb NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "wallet_deposits" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"amount" bigint NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"provider" text DEFAULT 'fedapay' NOT NULL,
	"provider_environment" text NOT NULL,
	"provider_transaction_id" text,
	"provider_reference" text,
	"provider_status" text,
	"payment_url" text,
	"ledger_entry_id" uuid,
	"failure_reason" text,
	"last_synced_at" timestamp (3) with time zone,
	"completed_at" timestamp (3) with time zone,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "deposit_amount_chk" CHECK ("wallet_deposits"."amount" > 0),
	CONSTRAINT "deposit_status_chk" CHECK ("wallet_deposits"."status" in ('pending', 'succeeded', 'failed')),
	CONSTRAINT "deposit_credit_chk" CHECK (("wallet_deposits"."status" = 'succeeded') = ("wallet_deposits"."ledger_entry_id" is not null))
);
--> statement-breakpoint
ALTER TABLE "addresses" ADD COLUMN "latitude" double precision;--> statement-breakpoint
ALTER TABLE "addresses" ADD COLUMN "longitude" double precision;--> statement-breakpoint
ALTER TABLE "shops" ADD COLUMN "latitude" double precision;--> statement-breakpoint
ALTER TABLE "shops" ADD COLUMN "longitude" double precision;--> statement-breakpoint
ALTER TABLE "delivery_tariffs" ADD CONSTRAINT "delivery_tariffs_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_accounts" ADD CONSTRAINT "ledger_accounts_owner_user_id_users_id_fk" FOREIGN KEY ("owner_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_entries" ADD CONSTRAINT "ledger_entries_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_postings" ADD CONSTRAINT "ledger_postings_entry_id_ledger_entries_id_fk" FOREIGN KEY ("entry_id") REFERENCES "public"."ledger_entries"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_postings" ADD CONSTRAINT "ledger_postings_account_id_ledger_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."ledger_accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "platform_settings" ADD CONSTRAINT "platform_settings_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wallet_deposits" ADD CONSTRAINT "wallet_deposits_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wallet_deposits" ADD CONSTRAINT "wallet_deposits_ledger_entry_id_ledger_entries_id_fk" FOREIGN KEY ("ledger_entry_id") REFERENCES "public"."ledger_entries"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "tariff_from_idx" ON "delivery_tariffs" USING btree ("effective_from");--> statement-breakpoint
CREATE INDEX "ledger_owner_idx" ON "ledger_accounts" USING btree ("owner_user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "ledger_entry_ref_uq" ON "ledger_entries" USING btree ("kind","reference");--> statement-breakpoint
CREATE INDEX "postings_account_idx" ON "ledger_postings" USING btree ("account_id","created_at");--> statement-breakpoint
CREATE INDEX "postings_entry_idx" ON "ledger_postings" USING btree ("entry_id");--> statement-breakpoint
CREATE INDEX "webhook_object_idx" ON "payment_webhook_events" USING btree ("provider","provider_object_id");--> statement-breakpoint
CREATE UNIQUE INDEX "deposit_provider_tx_uq" ON "wallet_deposits" USING btree ("provider","provider_transaction_id");--> statement-breakpoint
CREATE INDEX "deposit_user_idx" ON "wallet_deposits" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE INDEX "deposit_status_idx" ON "wallet_deposits" USING btree ("status");--> statement-breakpoint
ALTER TABLE "addresses" ADD CONSTRAINT "addresses_coords_chk" CHECK (("addresses"."latitude" is null) = ("addresses"."longitude" is null));--> statement-breakpoint
ALTER TABLE "shops" ADD CONSTRAINT "shops_coords_chk" CHECK (("shops"."latitude" is null) = ("shops"."longitude" is null));