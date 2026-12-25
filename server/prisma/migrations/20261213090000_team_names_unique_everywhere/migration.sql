-- QA m7: a team name is unique across every region and global coverage,
-- ignoring case and surrounding spaces. No data repair: duplicates stop the
-- migration with their name, to be renamed explicitly first.
BEGIN;
LOCK TABLE "Team" IN SHARE MODE;

DO $$
DECLARE
  collision text;
BEGIN
  SELECT lower(btrim(name)) INTO collision FROM "Team"
    GROUP BY lower(btrim(name)) HAVING count(*) > 1 LIMIT 1;
  IF collision IS NOT NULL THEN
    RAISE EXCEPTION 'Two teams share the name "%" in different regions. Rename one before retrying this migration.', collision;
  END IF;
END $$;

CREATE UNIQUE INDEX "Team_name_ci_key" ON "Team" (lower(btrim(name)));
-- The per-region and global-only indexes are now covered by the one above.
DROP INDEX "Team_name_regionId_ci_key";
DROP INDEX "Team_global_name_ci_key";
DROP INDEX "Team_global_name_key";
COMMIT;
