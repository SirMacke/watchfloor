CREATE EXTENSION IF NOT EXISTS btree_gist;
--> statement-breakpoint
ALTER TABLE account_valuation_mode ADD CONSTRAINT mode_no_overlap
  EXCLUDE USING gist (account_id WITH =, daterange(effective_from, effective_to, '[)') WITH &&);
--> statement-breakpoint
ALTER TABLE ownership_interest ADD CONSTRAINT entity_interest_no_overlap
  EXCLUDE USING gist (holder_entity_id WITH =, entity_id WITH =, daterange(effective_from, effective_to, '[)') WITH &&)
  WHERE (entity_id IS NOT NULL);
--> statement-breakpoint
ALTER TABLE ownership_interest ADD CONSTRAINT asset_interest_no_overlap
  EXCLUDE USING gist (holder_entity_id WITH =, asset_id WITH =, daterange(effective_from, effective_to, '[)') WITH &&)
  WHERE (asset_id IS NOT NULL);
--> statement-breakpoint
CREATE FUNCTION enforce_close_history() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'Published close revisions are immutable';
  END IF;
  IF NEW.supersedes IS NOT NULL AND NOT EXISTS
    (SELECT 1 FROM close_revision WHERE id = NEW.supersedes AND month = NEW.month AND revision_no = NEW.revision_no - 1) THEN
    RAISE EXCEPTION 'A close must supersede the previous revision of the same month';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER close_history BEFORE UPDATE OR DELETE OR INSERT ON close_revision
  FOR EACH ROW EXECUTE FUNCTION enforce_close_history();
