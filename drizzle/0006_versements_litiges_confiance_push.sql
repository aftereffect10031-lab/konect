CREATE TABLE "claims" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"number" text NOT NULL,
	"order_id" uuid NOT NULL,
	"client_id" uuid NOT NULL,
	"shop_id" uuid NOT NULL,
	"driver_id" uuid,
	"reason" text NOT NULL,
	"description" text NOT NULL,
	"requested_amount" bigint NOT NULL,
	"photo_file_id" uuid,
	"status" text DEFAULT 'open' NOT NULL,
	"shop_response" text,
	"shop_responded_at" timestamp (3) with time zone,
	"refund_amount" bigint,
	"charged_to" text,
	"decision_note" text,
	"decided_by" uuid,
	"decided_at" timestamp (3) with time zone,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "claims_number_unique" UNIQUE("number"),
	CONSTRAINT "claims_order_id_unique" UNIQUE("order_id"),
	CONSTRAINT "claims_reason_chk" CHECK ("claims"."reason" in ('not_received', 'damaged', 'wrong_item', 'missing_item', 'other')),
	CONSTRAINT "claims_status_chk" CHECK ("claims"."status" in ('open', 'answered', 'refunded', 'rejected', 'withdrawn')),
	CONSTRAINT "claims_amount_chk" CHECK ("claims"."requested_amount" > 0 and ("claims"."refund_amount" is null or "claims"."refund_amount" > 0)),
	CONSTRAINT "claims_charged_chk" CHECK ("claims"."charged_to" is null or "claims"."charged_to" in ('shop', 'platform'))
);
--> statement-breakpoint
CREATE TABLE "payouts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"number" text NOT NULL,
	"beneficiary_type" text NOT NULL,
	"shop_id" uuid,
	"driver_id" uuid,
	"requested_by" uuid NOT NULL,
	"amount" bigint NOT NULL,
	"method" text NOT NULL,
	"phone" text NOT NULL,
	"recipient_name" text NOT NULL,
	"status" text DEFAULT 'requested' NOT NULL,
	"provider" text,
	"provider_environment" text,
	"provider_payout_id" text,
	"provider_status" text,
	"manual_reference" text,
	"reason" text,
	"decided_by" uuid,
	"decided_at" timestamp (3) with time zone,
	"completed_at" timestamp (3) with time zone,
	"last_synced_at" timestamp (3) with time zone,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payouts_number_unique" UNIQUE("number"),
	CONSTRAINT "payouts_status_chk" CHECK ("payouts"."status" in ('requested', 'sending', 'sent', 'failed', 'rejected', 'cancelled', 'paid_manually')),
	CONSTRAINT "payouts_beneficiary_chk" CHECK (("payouts"."beneficiary_type" = 'shop' and "payouts"."shop_id" is not null and "payouts"."driver_id" is null) or ("payouts"."beneficiary_type" = 'driver' and "payouts"."driver_id" is not null and "payouts"."shop_id" is null)),
	CONSTRAINT "payouts_amount_chk" CHECK ("payouts"."amount" > 0),
	CONSTRAINT "payouts_method_chk" CHECK ("payouts"."method" in ('mtn', 'moov', 'celtiis'))
);
--> statement-breakpoint
CREATE TABLE "push_subscriptions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"endpoint" text NOT NULL,
	"p256dh" text NOT NULL,
	"auth" text NOT NULL,
	"user_agent" text,
	"failures" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"last_used_at" timestamp (3) with time zone,
	CONSTRAINT "push_subscriptions_endpoint_unique" UNIQUE("endpoint")
);
--> statement-breakpoint
CREATE TABLE "reviews" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"order_id" uuid NOT NULL,
	"author_id" uuid NOT NULL,
	"target_type" text NOT NULL,
	"shop_id" uuid,
	"driver_id" uuid,
	"rating" integer NOT NULL,
	"comment" text DEFAULT '' NOT NULL,
	"hidden" boolean DEFAULT false NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "reviews_rating_chk" CHECK ("reviews"."rating" between 1 and 5),
	CONSTRAINT "reviews_target_chk" CHECK (("reviews"."target_type" = 'shop' and "reviews"."shop_id" is not null and "reviews"."driver_id" is null) or ("reviews"."target_type" = 'driver' and "reviews"."driver_id" is not null and "reviews"."shop_id" is null))
);
--> statement-breakpoint
ALTER TABLE "notifications" ADD COLUMN "pushed_at" timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "claims" ADD CONSTRAINT "claims_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "claims" ADD CONSTRAINT "claims_client_id_users_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "claims" ADD CONSTRAINT "claims_shop_id_shops_id_fk" FOREIGN KEY ("shop_id") REFERENCES "public"."shops"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "claims" ADD CONSTRAINT "claims_driver_id_users_id_fk" FOREIGN KEY ("driver_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "claims" ADD CONSTRAINT "claims_photo_file_id_files_id_fk" FOREIGN KEY ("photo_file_id") REFERENCES "public"."files"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "claims" ADD CONSTRAINT "claims_decided_by_users_id_fk" FOREIGN KEY ("decided_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payouts" ADD CONSTRAINT "payouts_shop_id_shops_id_fk" FOREIGN KEY ("shop_id") REFERENCES "public"."shops"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payouts" ADD CONSTRAINT "payouts_driver_id_users_id_fk" FOREIGN KEY ("driver_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payouts" ADD CONSTRAINT "payouts_requested_by_users_id_fk" FOREIGN KEY ("requested_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payouts" ADD CONSTRAINT "payouts_decided_by_users_id_fk" FOREIGN KEY ("decided_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "push_subscriptions" ADD CONSTRAINT "push_subscriptions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reviews" ADD CONSTRAINT "reviews_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reviews" ADD CONSTRAINT "reviews_author_id_users_id_fk" FOREIGN KEY ("author_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reviews" ADD CONSTRAINT "reviews_shop_id_shops_id_fk" FOREIGN KEY ("shop_id") REFERENCES "public"."shops"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reviews" ADD CONSTRAINT "reviews_driver_id_users_id_fk" FOREIGN KEY ("driver_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "claims_status_idx" ON "claims" USING btree ("status","created_at");--> statement-breakpoint
CREATE INDEX "claims_shop_idx" ON "claims" USING btree ("shop_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "payouts_provider_uq" ON "payouts" USING btree ("provider","provider_payout_id");--> statement-breakpoint
CREATE UNIQUE INDEX "payouts_open_shop_uq" ON "payouts" USING btree ("shop_id") WHERE "payouts"."status" in ('requested', 'sending');--> statement-breakpoint
CREATE UNIQUE INDEX "payouts_open_driver_uq" ON "payouts" USING btree ("driver_id") WHERE "payouts"."status" in ('requested', 'sending');--> statement-breakpoint
CREATE INDEX "payouts_status_idx" ON "payouts" USING btree ("status","created_at");--> statement-breakpoint
CREATE INDEX "push_user_idx" ON "push_subscriptions" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "reviews_order_target_uq" ON "reviews" USING btree ("order_id","target_type");--> statement-breakpoint
CREATE INDEX "reviews_shop_idx" ON "reviews" USING btree ("shop_id","created_at");--> statement-breakpoint
CREATE INDEX "reviews_driver_idx" ON "reviews" USING btree ("driver_id","created_at");--> statement-breakpoint
CREATE INDEX "notifications_push_idx" ON "notifications" USING btree ("created_at") WHERE "notifications"."pushed_at" is null;--> statement-breakpoint
CREATE SEQUENCE IF NOT EXISTS payout_number_seq START 1001;--> statement-breakpoint
CREATE SEQUENCE IF NOT EXISTS claim_number_seq START 1001;--> statement-breakpoint
-- Les notifications déjà écrites ne partent pas sur les téléphones.
UPDATE "notifications" SET "pushed_at" = now() WHERE "pushed_at" IS NULL;
