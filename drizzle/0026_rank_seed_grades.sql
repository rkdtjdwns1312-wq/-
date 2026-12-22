-- Current grades follow member rank; existing historical grades keep their policy.
ALTER TABLE ranking_settlements ADD COLUMN seed_policy TEXT NOT NULL DEFAULT 'points-v1';
UPDATE ranking_members SET seed=CASE
  WHEN rank=1 THEN 'S' WHEN rank BETWEEN 2 AND 5 THEN 'A+'
  WHEN rank BETWEEN 6 AND 10 THEN 'A' WHEN rank BETWEEN 11 AND 15 THEN 'B+'
  WHEN rank BETWEEN 16 AND 20 THEN 'B' WHEN rank BETWEEN 21 AND 25 THEN 'C+'
  WHEN rank BETWEEN 26 AND 30 THEN 'C' WHEN rank BETWEEN 31 AND 35 THEN 'D+'
  WHEN rank BETWEEN 36 AND 40 THEN 'D' WHEN rank BETWEEN 41 AND 45 THEN 'E+'
  WHEN rank BETWEEN 46 AND 50 THEN 'E' ELSE 'E-' END
WHERE hidden=0;
