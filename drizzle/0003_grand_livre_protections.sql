-- Grand livre : aucune opération ni ligne ne se modifie ou ne s'efface ; une erreur se corrige par une opération inverse.
CREATE TRIGGER ledger_entries_append_only BEFORE UPDATE OR DELETE ON ledger_entries FOR EACH ROW EXECUTE FUNCTION konect_forbid_mutation();
--> statement-breakpoint
CREATE TRIGGER ledger_entries_no_truncate BEFORE TRUNCATE ON ledger_entries FOR EACH STATEMENT EXECUTE FUNCTION konect_forbid_mutation();
--> statement-breakpoint
CREATE TRIGGER ledger_postings_append_only BEFORE UPDATE OR DELETE ON ledger_postings FOR EACH ROW EXECUTE FUNCTION konect_forbid_mutation();
--> statement-breakpoint
CREATE TRIGGER ledger_postings_no_truncate BEFORE TRUNCATE ON ledger_postings FOR EACH STATEMENT EXECUTE FUNCTION konect_forbid_mutation();
--> statement-breakpoint
CREATE TRIGGER delivery_tariffs_append_only BEFORE UPDATE OR DELETE ON delivery_tariffs FOR EACH ROW EXECUTE FUNCTION konect_forbid_mutation();
--> statement-breakpoint
CREATE TRIGGER delivery_tariffs_no_truncate BEFORE TRUNCATE ON delivery_tariffs FOR EACH STATEMENT EXECUTE FUNCTION konect_forbid_mutation();
--> statement-breakpoint
-- Chaque opération doit être équilibrée (somme des lignes nulle) et compter au moins deux lignes.
-- Le contrôle a lieu à la validation de la transaction SQL, une fois toutes les lignes écrites.
CREATE OR REPLACE FUNCTION konect_check_entry_balanced() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  entry uuid;
  total bigint;
  lines integer;
BEGIN
  -- Deux branches distinctes : PL/pgSQL résout tous les champs d'une expression, même dans la branche non suivie.
  IF TG_TABLE_NAME = 'ledger_entries' THEN
    entry := NEW.id;
  ELSE
    entry := NEW.entry_id;
  END IF;
  SELECT coalesce(sum(amount), 0), count(*) INTO total, lines FROM ledger_postings WHERE entry_id = entry;
  IF total <> 0 OR lines < 2 THEN
    RAISE EXCEPTION 'Opération % déséquilibrée : somme %, % lignes', entry, total, lines USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END
$$;
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER ledger_entries_balanced AFTER INSERT ON ledger_entries DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION konect_check_entry_balanced();
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER ledger_postings_balanced AFTER INSERT ON ledger_postings DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION konect_check_entry_balanced();
--> statement-breakpoint
-- Un dépôt garde son montant et son titulaire, et un dépôt abouti ou échoué ne change plus d'état.
CREATE OR REPLACE FUNCTION konect_deposit_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.amount <> OLD.amount OR NEW.user_id <> OLD.user_id THEN
    RAISE EXCEPTION 'Le montant et le titulaire d''un dépôt ne se modifient pas' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF OLD.status <> 'pending' AND NEW.status <> OLD.status THEN
    RAISE EXCEPTION 'Dépôt % déjà clos (%)', OLD.id, OLD.status USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER wallet_deposits_guard BEFORE UPDATE ON wallet_deposits FOR EACH ROW EXECUTE FUNCTION konect_deposit_guard();
--> statement-breakpoint
CREATE TRIGGER wallet_deposits_no_delete BEFORE DELETE ON wallet_deposits FOR EACH ROW EXECUTE FUNCTION konect_forbid_mutation();
--> statement-breakpoint
-- Comptes de la plateforme utilisés dès cette phase.
INSERT INTO ledger_accounts (code, kind) VALUES
  ('platform:fedapay:funds', 'asset')
ON CONFLICT (code) DO NOTHING;
