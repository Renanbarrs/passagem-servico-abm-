CREATE TABLE personnel_ranks (
  name text PRIMARY KEY,
  category text NOT NULL CHECK (category IN ('enlisted', 'officer'))
);

INSERT INTO personnel_ranks (name, category) VALUES
  ('Soldado', 'enlisted'),
  ('Cabo', 'enlisted'),
  ('3º Sargento', 'enlisted'),
  ('2º Sargento', 'enlisted'),
  ('1º Sargento', 'enlisted'),
  ('Sub Tenente', 'enlisted'),
  ('2º Tenente', 'officer'),
  ('1º Tenente', 'officer'),
  ('Capitão', 'officer'),
  ('Major', 'officer'),
  ('Tenente-Coronel', 'officer'),
  ('Coronel', 'officer');

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM personnel p
    WHERE NOT EXISTS (SELECT 1 FROM personnel_ranks r WHERE r.name = p.rank)
  ) THEN
    RAISE EXCEPTION 'Há postos ou graduações anteriores fora da lista. Revise os cadastros antes de aplicar esta migração.';
  END IF;
END $$;

ALTER TABLE personnel
  ADD CONSTRAINT personnel_rank_fk
  FOREIGN KEY (rank) REFERENCES personnel_ranks (name);
