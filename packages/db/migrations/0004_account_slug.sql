CREATE TABLE "account_slug_alias" (
	"slug" text PRIMARY KEY NOT NULL,
	"account_id" text NOT NULL,
	"retired_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "account" ADD COLUMN "slug" text;--> statement-breakpoint
-- Backfill: every existing account gets the slug of its name, oldest account first, so the first of two equal
-- names keeps the bare slug and the next gets "-2". Same rules as slugify() and uniqueSlug() in src/slug.ts.
DO $$
DECLARE
	r record;
	base text;
	candidate text;
	n integer;
BEGIN
	FOR r IN SELECT "id", "name" FROM "account" WHERE "slug" IS NULL ORDER BY "opened_on", "id" LOOP
		base := translate(r."name", 'ÅÄÀÁÂÃĀĂĄåäàáâãāăąÇĆČçćčĎĐďđÉÈÊËĒĖĘĚéèêëēėęěÍÌÎÏĪĮíìîïīįŁłÑŃŇñńňÖÓÒÔÕØŌŐöóòôõøōőŘřŚŠŞśšşŤťÜÚÙÛŪŮŰŲüúùûūůűųÝŸýÿŹŻŽźżž', 'aaaaaaaaaaaaaaaaaaccccccddddeeeeeeeeeeeeeeeeiiiiiiiiiiiillnnnnnnoooooooooooooooorrssssssttuuuuuuuuuuuuuuuuyyyyzzzzzz');
		base := replace(replace(replace(replace(replace(replace(replace(base, 'ß', 'ss'), 'æ', 'ae'), 'Æ', 'ae'), 'œ', 'oe'), 'Œ', 'oe'), 'þ', 'th'), 'Þ', 'th');
		base := btrim(regexp_replace(lower(base), '[^a-z0-9]+', '-', 'g'), '-');
		base := rtrim(left(base, 60), '-');
		IF base = '' THEN
			base := 'account';
		END IF;
		candidate := base;
		n := 1;
		WHILE candidate IN ('cash', 'bank', 'brokerage', 'broker', 'companies', 'company', 'p2p', 'physical', 'crypto', 'liabilities')
			OR EXISTS (SELECT 1 FROM "account" WHERE "slug" = candidate) LOOP
			n := n + 1;
			candidate := base || '-' || n;
		END LOOP;
		UPDATE "account" SET "slug" = candidate WHERE "id" = r."id";
	END LOOP;
END $$;--> statement-breakpoint
ALTER TABLE "account" ALTER COLUMN "slug" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "account_slug_alias" ADD CONSTRAINT "account_slug_alias_account_id_account_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."account"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "account" ADD CONSTRAINT "account_slug_unique" UNIQUE("slug");
