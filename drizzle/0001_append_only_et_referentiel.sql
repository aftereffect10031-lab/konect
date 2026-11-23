-- Tables en ajout seul : le journal d'audit et l'historique des taux de commission.
-- Toute modification, suppression ou remise à zéro est refusée par la base elle-même.
CREATE OR REPLACE FUNCTION konect_forbid_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'La table % est en ajout seul : % interdit', TG_TABLE_NAME, TG_OP USING ERRCODE = 'insufficient_privilege';
END
$$;
--> statement-breakpoint
CREATE TRIGGER audit_logs_append_only BEFORE UPDATE OR DELETE ON audit_logs FOR EACH ROW EXECUTE FUNCTION konect_forbid_mutation();
--> statement-breakpoint
CREATE TRIGGER audit_logs_no_truncate BEFORE TRUNCATE ON audit_logs FOR EACH STATEMENT EXECUTE FUNCTION konect_forbid_mutation();
--> statement-breakpoint
CREATE TRIGGER commission_rates_append_only BEFORE UPDATE OR DELETE ON commission_rates FOR EACH ROW EXECUTE FUNCTION konect_forbid_mutation();
--> statement-breakpoint
CREATE TRIGGER commission_rates_no_truncate BEFORE TRUNCATE ON commission_rates FOR EACH STATEMENT EXECUTE FUNCTION konect_forbid_mutation();
--> statement-breakpoint
-- Référentiel de départ, repris du cahier des charges. Modifiable ensuite par l'administration.
INSERT INTO zones (code, name, city, position) VALUES
  ('abomey-calavi', 'Abomey-Calavi', 'Abomey-Calavi', 1),
  ('godomey', 'Godomey', 'Abomey-Calavi', 2),
  ('fidjrosse', 'Fidjrossè', 'Cotonou', 3),
  ('cadjehoun', 'Cadjèhoun', 'Cotonou', 4),
  ('haie-vive', 'Haie Vive', 'Cotonou', 5),
  ('ganhi', 'Ganhi', 'Cotonou', 6),
  ('akpakpa', 'Akpakpa', 'Cotonou', 7)
ON CONFLICT (code) DO NOTHING;
--> statement-breakpoint
INSERT INTO categories (code, name, position) VALUES
  ('mode', 'Mode', 1),
  ('beaute', 'Beauté', 2),
  ('maison', 'Maison', 3),
  ('tech', 'Tech', 4),
  ('epicerie', 'Épicerie', 5)
ON CONFLICT (code) DO NOTHING;
