CREATE TYPE "public"."entity_kind" AS ENUM('person', 'company');--> statement-breakpoint
CREATE TYPE "public"."reporting_class" AS ENUM('cash', 'broker', 'company', 'p2p', 'physical', 'crypto', 'liability');--> statement-breakpoint
CREATE TYPE "public"."valuation_mode" AS ENUM('total', 'components');--> statement-breakpoint
CREATE TYPE "public"."observation_scope" AS ENUM('account_total', 'pocket', 'position');--> statement-breakpoint
CREATE TYPE "public"."observation_status" AS ENUM('value', 'explicit_zero', 'closed');--> statement-breakpoint
CREATE TYPE "public"."source_kind" AS ENUM('manual_override', 'statement', 'api', 'psd2', 'import', 'reconstructed', 'derived');--> statement-breakpoint
CREATE TYPE "public"."spending_category" AS ENUM('housing', 'groceries', 'transport', 'health', 'leisure', 'other', 'unclassified');--> statement-breakpoint
CREATE TYPE "public"."flow_type" AS ENUM('income', 'spending', 'transfer', 'investment_reallocation', 'debt_principal', 'interest', 'fee', 'tax', 'dividend', 'refund');--> statement-breakpoint
CREATE TYPE "public"."asset_event_kind" AS ENUM('buy', 'valuation', 'comps', 'sale', 'write_off', 'insurance_claim', 'insurance_payout');--> statement-breakpoint
CREATE TABLE "account" (
	"id" text PRIMARY KEY DEFAULT gen_random_uuid()::text NOT NULL,
	"name" text NOT NULL,
	"type" text NOT NULL,
	"holder_entity_id" text NOT NULL,
	"institution_id" text NOT NULL,
	"connection_id" text,
	"reporting_class" "reporting_class" NOT NULL,
	"liquidity_tier" text NOT NULL,
	"freshness_days" integer NOT NULL,
	"opened_on" date NOT NULL,
	"closed_on" date,
	"maturity_date" date,
	CONSTRAINT "freshness_nonnegative" CHECK ("account"."freshness_days" >= 0),
	CONSTRAINT "account_lifetime" CHECK ("account"."closed_on" >= "account"."opened_on")
);
--> statement-breakpoint
CREATE TABLE "account_valuation_mode" (
	"id" text PRIMARY KEY DEFAULT gen_random_uuid()::text NOT NULL,
	"account_id" text NOT NULL,
	"mode" "valuation_mode" NOT NULL,
	"effective_from" date NOT NULL,
	"effective_to" date,
	CONSTRAINT "account_valuation_mode_account_id_effective_from_unique" UNIQUE("account_id","effective_from"),
	CONSTRAINT "mode_dates" CHECK ("account_valuation_mode"."effective_to" > "account_valuation_mode"."effective_from")
);
--> statement-breakpoint
CREATE TABLE "connection" (
	"id" text PRIMARY KEY DEFAULT gen_random_uuid()::text NOT NULL,
	"institution_id" text NOT NULL,
	"name" text NOT NULL,
	"auth_state" text NOT NULL,
	"consent_expiry" timestamp with time zone,
	"verified_read_only" boolean DEFAULT false NOT NULL,
	"credential_ciphertext" "bytea",
	"credential_nonce" "bytea",
	"wrapped_key" "bytea",
	"key_version" text,
	"sync_cursor" text,
	CONSTRAINT "connection_institution_key" UNIQUE("id","institution_id"),
	CONSTRAINT "credential_envelope" CHECK (num_nonnulls("connection"."credential_ciphertext", "connection"."credential_nonce", "connection"."wrapped_key", "connection"."key_version") in (0, 4)),
	CONSTRAINT "credential_read_only" CHECK ("connection"."credential_ciphertext" is null or "connection"."verified_read_only")
);
--> statement-breakpoint
CREATE TABLE "entity" (
	"id" text PRIMARY KEY DEFAULT gen_random_uuid()::text NOT NULL,
	"name" text NOT NULL,
	"kind" "entity_kind" NOT NULL,
	"person_id" text,
	CONSTRAINT "entity_person_id_unique" UNIQUE("person_id"),
	CONSTRAINT "person_entity_link" CHECK (("entity"."kind" = 'person') = ("entity"."person_id" is not null))
);
--> statement-breakpoint
CREATE TABLE "institution" (
	"id" text PRIMARY KEY DEFAULT gen_random_uuid()::text NOT NULL,
	"name" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "instrument" (
	"id" text PRIMARY KEY DEFAULT gen_random_uuid()::text NOT NULL,
	"name" text NOT NULL,
	"kind" text NOT NULL,
	"symbol" text NOT NULL,
	"chain" text,
	"quote_unit" text NOT NULL,
	CONSTRAINT "instrument_kind_symbol_chain_quote_unit_unique" UNIQUE NULLS NOT DISTINCT("kind","symbol","chain","quote_unit")
);
--> statement-breakpoint
CREATE TABLE "person" (
	"id" text PRIMARY KEY DEFAULT gen_random_uuid()::text NOT NULL,
	"name" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "pocket" (
	"id" text PRIMARY KEY DEFAULT gen_random_uuid()::text NOT NULL,
	"account_id" text NOT NULL,
	"currency" text NOT NULL,
	CONSTRAINT "pocket_account_id_currency_unique" UNIQUE("account_id","currency"),
	CONSTRAINT "pocket_account_id_id_unique" UNIQUE("account_id","id")
);
--> statement-breakpoint
CREATE TABLE "fx_rate" (
	"id" text PRIMARY KEY DEFAULT gen_random_uuid()::text NOT NULL,
	"base" text NOT NULL,
	"quote" text NOT NULL,
	"effective_date" date NOT NULL,
	"provider" text NOT NULL,
	"rate" numeric(28, 10) NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "fx_rate_base_quote_provider_effective_date_recorded_at_unique" UNIQUE("base","quote","provider","effective_date","recorded_at"),
	CONSTRAINT "fx_direction" CHECK ("fx_rate"."base" <> "fx_rate"."quote" and "fx_rate"."rate" > 0)
);
--> statement-breakpoint
CREATE TABLE "import_file" (
	"id" text PRIMARY KEY DEFAULT gen_random_uuid()::text NOT NULL,
	"checksum" text NOT NULL,
	"parser" text NOT NULL,
	"parser_version" text NOT NULL,
	"status" text NOT NULL,
	"archived_path" text,
	"key_version" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "observation" (
	"id" text PRIMARY KEY DEFAULT gen_random_uuid()::text NOT NULL,
	"account_id" text NOT NULL,
	"scope" "observation_scope" NOT NULL,
	"pocket_id" text,
	"instrument_id" text,
	"effective_date" date NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL,
	"amount" numeric(20, 6),
	"quantity" numeric(28, 10),
	"unit" text NOT NULL,
	"source_kind" "source_kind" NOT NULL,
	"source_scope" text DEFAULT 'default' NOT NULL,
	"source_fingerprint" text NOT NULL,
	"import_ref" text,
	"parser_version" text,
	"confidence" text DEFAULT 'reported' NOT NULL,
	"snapshot_set_id" text,
	"complete" boolean DEFAULT false NOT NULL,
	"status" "observation_status" DEFAULT 'value' NOT NULL,
	"reason" text,
	"revision_of" text,
	CONSTRAINT "observation_source_identity" UNIQUE NULLS NOT DISTINCT("account_id","source_kind","source_scope","scope","pocket_id","instrument_id","source_fingerprint"),
	CONSTRAINT "observation_scope_target" CHECK (("observation"."scope" = 'pocket') = ("observation"."pocket_id" is not null) and ("observation"."scope" = 'position') = ("observation"."instrument_id" is not null)),
	CONSTRAINT "observation_value" CHECK (case when "observation"."status" = 'value' then num_nonnulls("observation"."amount", "observation"."quantity") = 1
    else coalesce("observation"."amount",0) = 0 and coalesce("observation"."quantity",0) = 0 end),
	CONSTRAINT "snapshot_identity" CHECK (not "observation"."complete" or "observation"."snapshot_set_id" is not null),
	CONSTRAINT "override_reason" CHECK ("observation"."source_kind" != 'manual_override' or nullif(trim("observation"."reason"), '') is not null)
);
--> statement-breakpoint
CREATE TABLE "price" (
	"id" text PRIMARY KEY DEFAULT gen_random_uuid()::text NOT NULL,
	"instrument_id" text NOT NULL,
	"effective_date" date NOT NULL,
	"provider" text NOT NULL,
	"unit" text NOT NULL,
	"amount" numeric(28, 10) NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "price_instrument_id_unit_provider_effective_date_recorded_at_unique" UNIQUE("instrument_id","unit","provider","effective_date","recorded_at"),
	CONSTRAINT "price_nonnegative" CHECK ("price"."amount" >= 0)
);
--> statement-breakpoint
CREATE TABLE "account_tag" (
	"account_id" text NOT NULL,
	"tag_id" text NOT NULL,
	CONSTRAINT "account_tag_account_id_tag_id_pk" PRIMARY KEY("account_id","tag_id")
);
--> statement-breakpoint
CREATE TABLE "coverage_interval" (
	"id" text PRIMARY KEY DEFAULT gen_random_uuid()::text NOT NULL,
	"account_id" text NOT NULL,
	"from_date" date NOT NULL,
	"to_date" date NOT NULL,
	"complete" boolean NOT NULL,
	"evidence" text,
	CONSTRAINT "coverage_dates" CHECK ("coverage_interval"."to_date" >= "coverage_interval"."from_date")
);
--> statement-breakpoint
CREATE TABLE "milestone" (
	"id" text PRIMARY KEY DEFAULT gen_random_uuid()::text NOT NULL,
	"date" date NOT NULL,
	"label" text NOT NULL,
	"tag_id" text,
	"planned" boolean DEFAULT false NOT NULL
);
--> statement-breakpoint
CREATE TABLE "movement" (
	"id" text PRIMARY KEY DEFAULT gen_random_uuid()::text NOT NULL,
	"account_id" text NOT NULL,
	"effective_date" date NOT NULL,
	"amount" numeric(20, 6) NOT NULL,
	"unit" text NOT NULL,
	"flow_type" "flow_type" NOT NULL,
	"category" "spending_category",
	"description" text NOT NULL,
	"counterparty" text,
	"transfer_group" text,
	"classification" text DEFAULT 'manual' NOT NULL,
	"rule_id" text,
	"source_kind" "source_kind" NOT NULL,
	"source_scope" text DEFAULT 'default' NOT NULL,
	"source_fingerprint" text NOT NULL,
	"import_ref" text,
	CONSTRAINT "movement_source_identity" UNIQUE("account_id","source_kind","source_scope","source_fingerprint")
);
--> statement-breakpoint
CREATE TABLE "movement_split" (
	"id" text PRIMARY KEY DEFAULT gen_random_uuid()::text NOT NULL,
	"movement_id" text NOT NULL,
	"amount" numeric(20, 6) NOT NULL,
	"flow_type" "flow_type" NOT NULL,
	"category" "spending_category"
);
--> statement-breakpoint
CREATE TABLE "movement_tag" (
	"movement_id" text NOT NULL,
	"tag_id" text NOT NULL,
	CONSTRAINT "movement_tag_movement_id_tag_id_pk" PRIMARY KEY("movement_id","tag_id")
);
--> statement-breakpoint
CREATE TABLE "rule" (
	"id" text PRIMARY KEY DEFAULT gen_random_uuid()::text NOT NULL,
	"name" text NOT NULL,
	"priority" integer NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"matchers" jsonb NOT NULL,
	"flow_type" "flow_type" NOT NULL,
	"category" "spending_category"
);
--> statement-breakpoint
CREATE TABLE "tag" (
	"id" text PRIMARY KEY DEFAULT gen_random_uuid()::text NOT NULL,
	"name" text NOT NULL,
	CONSTRAINT "tag_name_unique" UNIQUE("name")
);
--> statement-breakpoint
CREATE TABLE "asset" (
	"id" text PRIMARY KEY DEFAULT gen_random_uuid()::text NOT NULL,
	"account_id" text NOT NULL,
	"name" text NOT NULL,
	"quantity" numeric(28, 10) NOT NULL,
	"cost" numeric(20, 6) NOT NULL,
	"unit" text NOT NULL,
	"purchase_date" date NOT NULL,
	"depreciation_rule" jsonb NOT NULL,
	"evidence" text,
	CONSTRAINT "asset_initial_lot" CHECK ("asset"."quantity" > 0 and "asset"."cost" >= 0)
);
--> statement-breakpoint
CREATE TABLE "asset_event" (
	"id" text PRIMARY KEY DEFAULT gen_random_uuid()::text NOT NULL,
	"asset_id" text NOT NULL,
	"effective_date" date NOT NULL,
	"kind" "asset_event_kind" NOT NULL,
	"quantity" numeric(28, 10),
	"amount" numeric(20, 6),
	"carrying_amount" numeric(20, 6),
	"movement_id" text,
	"evidence" text
);
--> statement-breakpoint
CREATE TABLE "company_statement_line" (
	"id" text PRIMARY KEY DEFAULT gen_random_uuid()::text NOT NULL,
	"company_entity_id" text NOT NULL,
	"period_month" date NOT NULL,
	"bas_account" text NOT NULL,
	"label" text NOT NULL,
	"section" text NOT NULL,
	"amount" numeric(20, 6) NOT NULL,
	"unit" text NOT NULL,
	"complete" boolean NOT NULL,
	"reconciled" boolean DEFAULT false NOT NULL,
	"import_ref" text,
	CONSTRAINT "company_statement_line_company_entity_id_period_month_bas_account_unique" UNIQUE("company_entity_id","period_month","bas_account"),
	CONSTRAINT "statement_month_start" CHECK (extract(day from "company_statement_line"."period_month") = 1)
);
--> statement-breakpoint
CREATE TABLE "loan_book_event" (
	"id" text PRIMARY KEY DEFAULT gen_random_uuid()::text NOT NULL,
	"account_id" text NOT NULL,
	"claim_ref" text NOT NULL,
	"effective_date" date NOT NULL,
	"kind" text NOT NULL,
	"amount" numeric(20, 6) NOT NULL,
	"unit" text NOT NULL,
	"movement_id" text
);
--> statement-breakpoint
CREATE TABLE "loan_book_statement" (
	"id" text PRIMARY KEY DEFAULT gen_random_uuid()::text NOT NULL,
	"account_id" text NOT NULL,
	"effective_date" date NOT NULL,
	"currency" text NOT NULL,
	"cash" numeric(20, 6) NOT NULL,
	"principal" numeric(20, 6) NOT NULL,
	"impairment" numeric(20, 6) NOT NULL,
	"impairment_evidence" text,
	"maturity_bands" jsonb,
	"late_principal" numeric(20, 6),
	CONSTRAINT "loan_book_statement_account_id_effective_date_currency_unique" UNIQUE("account_id","effective_date","currency"),
	CONSTRAINT "loan_book_amounts" CHECK ("loan_book_statement"."cash" >= 0 and "loan_book_statement"."principal" >= 0 and "loan_book_statement"."impairment" between 0 and "loan_book_statement"."principal"
    and ("loan_book_statement"."impairment" = 0 or "loan_book_statement"."impairment_evidence" is not null))
);
--> statement-breakpoint
CREATE TABLE "ownership_interest" (
	"id" text PRIMARY KEY DEFAULT gen_random_uuid()::text NOT NULL,
	"holder_entity_id" text NOT NULL,
	"entity_id" text,
	"asset_id" text,
	"share" numeric(28, 10) NOT NULL,
	"effective_from" date NOT NULL,
	"effective_to" date,
	CONSTRAINT "ownership_target" CHECK (num_nonnulls("ownership_interest"."entity_id", "ownership_interest"."asset_id") = 1 and "ownership_interest"."holder_entity_id" is distinct from "ownership_interest"."entity_id"),
	CONSTRAINT "ownership_fraction" CHECK ("ownership_interest"."share" > 0 and "ownership_interest"."share" <= 1),
	CONSTRAINT "ownership_dates" CHECK ("ownership_interest"."effective_to" > "ownership_interest"."effective_from")
);
--> statement-breakpoint
CREATE TABLE "shareholder_contribution" (
	"id" text PRIMARY KEY DEFAULT gen_random_uuid()::text NOT NULL,
	"company_entity_id" text NOT NULL,
	"holder_entity_id" text NOT NULL,
	"effective_date" date NOT NULL,
	"conditional" boolean NOT NULL,
	"amount" numeric(20, 6) NOT NULL,
	"repaid_amount" numeric(20, 6) DEFAULT '0' NOT NULL,
	"unit" text NOT NULL,
	"evidence" text,
	CONSTRAINT "contribution_repayment" CHECK ("shareholder_contribution"."amount" > 0 and "shareholder_contribution"."repaid_amount" between 0 and "shareholder_contribution"."amount"
  and ("shareholder_contribution"."conditional" or "shareholder_contribution"."repaid_amount" = 0))
);
--> statement-breakpoint
CREATE TABLE "assumption" (
	"id" text PRIMARY KEY DEFAULT gen_random_uuid()::text NOT NULL,
	"series_id" text NOT NULL,
	"version" integer NOT NULL,
	"name" text NOT NULL,
	"data" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"scenario_id" text NOT NULL,
	CONSTRAINT "assumption_series_id_version_unique" UNIQUE("series_id","version"),
	CONSTRAINT "assumption_version_positive" CHECK ("assumption"."version" > 0)
);
--> statement-breakpoint
CREATE TABLE "audit_event" (
	"id" text PRIMARY KEY DEFAULT gen_random_uuid()::text NOT NULL,
	"event_type" text NOT NULL,
	"actor_id" text NOT NULL,
	"target_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "close_revision" (
	"id" text PRIMARY KEY DEFAULT gen_random_uuid()::text NOT NULL,
	"month" date NOT NULL,
	"revision_no" integer NOT NULL,
	"supersedes" text,
	"policy_version" text NOT NULL,
	"inputs" jsonb NOT NULL,
	"results" jsonb NOT NULL,
	"content_hash" text NOT NULL,
	"reason" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "close_revision_supersedes_unique" UNIQUE("supersedes"),
	CONSTRAINT "close_revision_month_revision_no_unique" UNIQUE("month","revision_no"),
	CONSTRAINT "close_month_start" CHECK (extract(day from "close_revision"."month") = 1),
	CONSTRAINT "close_revision_sequence" CHECK ("close_revision"."revision_no" > 0 and ("close_revision"."revision_no" = 1) = ("close_revision"."supersedes" is null)),
	CONSTRAINT "close_reason" CHECK (length(trim("close_revision"."reason")) > 0)
);
--> statement-breakpoint
CREATE TABLE "goal" (
	"id" text PRIMARY KEY DEFAULT gen_random_uuid()::text NOT NULL,
	"series_id" text NOT NULL,
	"version" integer NOT NULL,
	"name" text NOT NULL,
	"data" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"plan_id" text NOT NULL,
	CONSTRAINT "goal_series_id_version_unique" UNIQUE("series_id","version"),
	CONSTRAINT "goal_version_positive" CHECK ("goal"."version" > 0)
);
--> statement-breakpoint
CREATE TABLE "plan" (
	"id" text PRIMARY KEY DEFAULT gen_random_uuid()::text NOT NULL,
	"series_id" text NOT NULL,
	"version" integer NOT NULL,
	"name" text NOT NULL,
	"data" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"close_revision_id" text,
	CONSTRAINT "plan_series_id_version_unique" UNIQUE("series_id","version"),
	CONSTRAINT "plan_version_positive" CHECK ("plan"."version" > 0)
);
--> statement-breakpoint
CREATE TABLE "scenario" (
	"id" text PRIMARY KEY DEFAULT gen_random_uuid()::text NOT NULL,
	"series_id" text NOT NULL,
	"version" integer NOT NULL,
	"name" text NOT NULL,
	"data" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"plan_id" text NOT NULL,
	CONSTRAINT "scenario_series_id_version_unique" UNIQUE("series_id","version"),
	CONSTRAINT "scenario_version_positive" CHECK ("scenario"."version" > 0)
);
--> statement-breakpoint
ALTER TABLE "account" ADD CONSTRAINT "account_holder_entity_id_entity_id_fk" FOREIGN KEY ("holder_entity_id") REFERENCES "public"."entity"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "account" ADD CONSTRAINT "account_institution_id_institution_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institution"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "account" ADD CONSTRAINT "account_connection_id_connection_id_fk" FOREIGN KEY ("connection_id") REFERENCES "public"."connection"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "account_valuation_mode" ADD CONSTRAINT "account_valuation_mode_account_id_account_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."account"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "connection" ADD CONSTRAINT "connection_institution_id_institution_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institution"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "entity" ADD CONSTRAINT "entity_person_id_person_id_fk" FOREIGN KEY ("person_id") REFERENCES "public"."person"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pocket" ADD CONSTRAINT "pocket_account_id_account_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."account"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "observation" ADD CONSTRAINT "observation_account_id_account_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."account"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "observation" ADD CONSTRAINT "observation_instrument_id_instrument_id_fk" FOREIGN KEY ("instrument_id") REFERENCES "public"."instrument"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "observation" ADD CONSTRAINT "observation_import_ref_import_file_id_fk" FOREIGN KEY ("import_ref") REFERENCES "public"."import_file"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "observation" ADD CONSTRAINT "observation_revision_of_observation_id_fk" FOREIGN KEY ("revision_of") REFERENCES "public"."observation"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "observation" ADD CONSTRAINT "observation_account_id_pocket_id_pocket_account_id_id_fk" FOREIGN KEY ("account_id","pocket_id") REFERENCES "public"."pocket"("account_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "price" ADD CONSTRAINT "price_instrument_id_instrument_id_fk" FOREIGN KEY ("instrument_id") REFERENCES "public"."instrument"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "account_tag" ADD CONSTRAINT "account_tag_account_id_account_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."account"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "account_tag" ADD CONSTRAINT "account_tag_tag_id_tag_id_fk" FOREIGN KEY ("tag_id") REFERENCES "public"."tag"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "coverage_interval" ADD CONSTRAINT "coverage_interval_account_id_account_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."account"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "milestone" ADD CONSTRAINT "milestone_tag_id_tag_id_fk" FOREIGN KEY ("tag_id") REFERENCES "public"."tag"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "movement" ADD CONSTRAINT "movement_account_id_account_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."account"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "movement" ADD CONSTRAINT "movement_rule_id_rule_id_fk" FOREIGN KEY ("rule_id") REFERENCES "public"."rule"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "movement" ADD CONSTRAINT "movement_import_ref_import_file_id_fk" FOREIGN KEY ("import_ref") REFERENCES "public"."import_file"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "movement_split" ADD CONSTRAINT "movement_split_movement_id_movement_id_fk" FOREIGN KEY ("movement_id") REFERENCES "public"."movement"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "movement_tag" ADD CONSTRAINT "movement_tag_movement_id_movement_id_fk" FOREIGN KEY ("movement_id") REFERENCES "public"."movement"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "movement_tag" ADD CONSTRAINT "movement_tag_tag_id_tag_id_fk" FOREIGN KEY ("tag_id") REFERENCES "public"."tag"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "asset" ADD CONSTRAINT "asset_account_id_account_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."account"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "asset_event" ADD CONSTRAINT "asset_event_asset_id_asset_id_fk" FOREIGN KEY ("asset_id") REFERENCES "public"."asset"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "asset_event" ADD CONSTRAINT "asset_event_movement_id_movement_id_fk" FOREIGN KEY ("movement_id") REFERENCES "public"."movement"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "company_statement_line" ADD CONSTRAINT "company_statement_line_company_entity_id_entity_id_fk" FOREIGN KEY ("company_entity_id") REFERENCES "public"."entity"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "company_statement_line" ADD CONSTRAINT "company_statement_line_import_ref_import_file_id_fk" FOREIGN KEY ("import_ref") REFERENCES "public"."import_file"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "loan_book_event" ADD CONSTRAINT "loan_book_event_account_id_account_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."account"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "loan_book_event" ADD CONSTRAINT "loan_book_event_movement_id_movement_id_fk" FOREIGN KEY ("movement_id") REFERENCES "public"."movement"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "loan_book_statement" ADD CONSTRAINT "loan_book_statement_account_id_account_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."account"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ownership_interest" ADD CONSTRAINT "ownership_interest_holder_entity_id_entity_id_fk" FOREIGN KEY ("holder_entity_id") REFERENCES "public"."entity"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ownership_interest" ADD CONSTRAINT "ownership_interest_entity_id_entity_id_fk" FOREIGN KEY ("entity_id") REFERENCES "public"."entity"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ownership_interest" ADD CONSTRAINT "ownership_interest_asset_id_asset_id_fk" FOREIGN KEY ("asset_id") REFERENCES "public"."asset"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shareholder_contribution" ADD CONSTRAINT "shareholder_contribution_company_entity_id_entity_id_fk" FOREIGN KEY ("company_entity_id") REFERENCES "public"."entity"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shareholder_contribution" ADD CONSTRAINT "shareholder_contribution_holder_entity_id_entity_id_fk" FOREIGN KEY ("holder_entity_id") REFERENCES "public"."entity"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assumption" ADD CONSTRAINT "assumption_scenario_id_scenario_id_fk" FOREIGN KEY ("scenario_id") REFERENCES "public"."scenario"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "close_revision" ADD CONSTRAINT "close_revision_supersedes_close_revision_id_fk" FOREIGN KEY ("supersedes") REFERENCES "public"."close_revision"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "goal" ADD CONSTRAINT "goal_plan_id_plan_id_fk" FOREIGN KEY ("plan_id") REFERENCES "public"."plan"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "plan" ADD CONSTRAINT "plan_close_revision_id_close_revision_id_fk" FOREIGN KEY ("close_revision_id") REFERENCES "public"."close_revision"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "scenario" ADD CONSTRAINT "scenario_plan_id_plan_id_fk" FOREIGN KEY ("plan_id") REFERENCES "public"."plan"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "observation_account_date" ON "observation" USING btree ("account_id","effective_date","recorded_at");--> statement-breakpoint
CREATE INDEX "movement_account_date" ON "movement" USING btree ("account_id","effective_date");--> statement-breakpoint
CREATE VIEW "public"."loan_book" AS (select "account_id", "effective_date", "currency", "cash", "principal", "impairment", "late_principal", "maturity_bands", "cash" + "principal" - "impairment" as "net" from "loan_book_statement");