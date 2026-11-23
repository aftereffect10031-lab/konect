CREATE TABLE "invoices" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"number" text,
	"kind" text NOT NULL,
	"type" text DEFAULT 'FV' NOT NULL,
	"order_id" uuid NOT NULL,
	"shop_id" uuid NOT NULL,
	"client_id" uuid NOT NULL,
	"claim_id" uuid,
	"original_invoice_id" uuid,
	"status" text DEFAULT 'pending' NOT NULL,
	"environment" text,
	"items" jsonb NOT NULL,
	"total" bigint NOT NULL,
	"seller" jsonb NOT NULL,
	"buyer" jsonb NOT NULL,
	"payment_type" text,
	"emcf_uid" text,
	"emcf_totals" jsonb,
	"security" jsonb,
	"error" text,
	"attempts" integer DEFAULT 0 NOT NULL,
	"next_attempt_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"locked_at" timestamp (3) with time zone,
	"share_token" text NOT NULL,
	"issued_at" timestamp (3) with time zone,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "invoices_number_unique" UNIQUE("number"),
	CONSTRAINT "invoices_share_token_unique" UNIQUE("share_token"),
	CONSTRAINT "invoices_kind_chk" CHECK ("invoices"."kind" in ('emecef', 'konect')),
	CONSTRAINT "invoices_type_chk" CHECK ("invoices"."type" in ('FV', 'FA')),
	CONSTRAINT "invoices_status_chk" CHECK ("invoices"."status" in ('pending', 'issuing', 'issued', 'failed', 'needs_review')),
	CONSTRAINT "invoices_total_chk" CHECK ("invoices"."total" > 0)
);
--> statement-breakpoint
CREATE TABLE "session_mfa" (
	"family_id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"verified_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp (3) with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "shop_invoicing" (
	"shop_id" uuid PRIMARY KEY NOT NULL,
	"ifu" text,
	"rccm" text,
	"emcf_token" jsonb,
	"emcf_environment" text DEFAULT 'test' NOT NULL,
	"emcf_enabled" boolean DEFAULT false NOT NULL,
	"emcf_nim" text,
	"emcf_token_valid_until" timestamp (3) with time zone,
	"default_tax_group" text DEFAULT 'B' NOT NULL,
	"payment_type" text DEFAULT 'MOBILEMONEY' NOT NULL,
	"verified_at" timestamp (3) with time zone,
	"updated_by" uuid,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "shop_invoicing_env_chk" CHECK ("shop_invoicing"."emcf_environment" in ('test', 'production')),
	CONSTRAINT "shop_invoicing_group_chk" CHECK ("shop_invoicing"."default_tax_group" in ('A', 'B', 'C', 'D', 'E', 'F')),
	CONSTRAINT "shop_invoicing_payment_chk" CHECK ("shop_invoicing"."payment_type" in ('ESPECES', 'VIREMENT', 'CARTEBANCAIRE', 'MOBILEMONEY', 'CHEQUES', 'CREDIT', 'AUTRE')),
	CONSTRAINT "shop_invoicing_ifu_chk" CHECK ("shop_invoicing"."ifu" is null or "shop_invoicing"."ifu" ~ '^[0-9]{13}$')
);
--> statement-breakpoint
CREATE TABLE "staff_mfa" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"secret" jsonb NOT NULL,
	"enabled_at" timestamp (3) with time zone,
	"last_step" bigint DEFAULT 0 NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "payouts" DROP CONSTRAINT "payouts_beneficiary_chk";--> statement-breakpoint
ALTER TABLE "deliveries" ADD COLUMN "return_status" text;--> statement-breakpoint
ALTER TABLE "deliveries" ADD COLUMN "returned_at" timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "missing_reported_at" timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "missing_stage" text;--> statement-breakpoint
ALTER TABLE "payouts" ADD COLUMN "client_id" uuid;--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN "tax_group" text;--> statement-breakpoint
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_shop_id_shops_id_fk" FOREIGN KEY ("shop_id") REFERENCES "public"."shops"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_client_id_users_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_claim_id_claims_id_fk" FOREIGN KEY ("claim_id") REFERENCES "public"."claims"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_original_invoice_id_invoices_id_fk" FOREIGN KEY ("original_invoice_id") REFERENCES "public"."invoices"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "session_mfa" ADD CONSTRAINT "session_mfa_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shop_invoicing" ADD CONSTRAINT "shop_invoicing_shop_id_shops_id_fk" FOREIGN KEY ("shop_id") REFERENCES "public"."shops"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shop_invoicing" ADD CONSTRAINT "shop_invoicing_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "staff_mfa" ADD CONSTRAINT "staff_mfa_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "invoices_sale_uq" ON "invoices" USING btree ("order_id") WHERE "invoices"."type" = 'FV';--> statement-breakpoint
CREATE UNIQUE INDEX "invoices_credit_uq" ON "invoices" USING btree ("claim_id") WHERE "invoices"."type" = 'FA';--> statement-breakpoint
CREATE INDEX "invoices_queue_idx" ON "invoices" USING btree ("status","next_attempt_at");--> statement-breakpoint
CREATE INDEX "invoices_shop_idx" ON "invoices" USING btree ("shop_id","created_at");--> statement-breakpoint
CREATE INDEX "session_mfa_user_idx" ON "session_mfa" USING btree ("user_id");--> statement-breakpoint
ALTER TABLE "payouts" ADD CONSTRAINT "payouts_client_id_users_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "payouts_open_client_uq" ON "payouts" USING btree ("client_id") WHERE "payouts"."status" in ('requested', 'sending');--> statement-breakpoint
ALTER TABLE "deliveries" ADD CONSTRAINT "deliveries_return_chk" CHECK ("deliveries"."return_status" is null or "deliveries"."return_status" in ('pending', 'returned'));--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_missing_stage_chk" CHECK ("orders"."missing_stage" is null or "orders"."missing_stage" in ('shop', 'driver'));--> statement-breakpoint
ALTER TABLE "payouts" ADD CONSTRAINT "payouts_beneficiary_chk" CHECK (("payouts"."beneficiary_type" = 'shop' and "payouts"."shop_id" is not null and "payouts"."driver_id" is null and "payouts"."client_id" is null) or ("payouts"."beneficiary_type" = 'driver' and "payouts"."driver_id" is not null and "payouts"."shop_id" is null and "payouts"."client_id" is null) or ("payouts"."beneficiary_type" = 'client' and "payouts"."client_id" is not null and "payouts"."shop_id" is null and "payouts"."driver_id" is null));--> statement-breakpoint
ALTER TABLE "products" ADD CONSTRAINT "products_tax_group_chk" CHECK ("products"."tax_group" is null or "products"."tax_group" in ('A', 'B', 'C', 'D', 'E', 'F'));--> statement-breakpoint
CREATE SEQUENCE IF NOT EXISTS invoice_number_seq START 1;
