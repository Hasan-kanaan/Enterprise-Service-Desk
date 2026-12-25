-- Distinct words of live help articles, for typo correction in help search.
-- A trigger rebuilds it whenever an article's published version or status
-- changes, so a search looks words up through a trigram index instead of
-- re-reading every article.
CREATE TABLE "HelpVocabularyWord" (
    "word" TEXT NOT NULL,
    CONSTRAINT "HelpVocabularyWord_pkey" PRIMARY KEY ("word")
);
CREATE INDEX "HelpVocabularyWord_word_idx"
    ON "HelpVocabularyWord" USING GIN ("word" public.gin_trgm_ops);

CREATE FUNCTION "HelpVocabularyRefresh"() RETURNS void
LANGUAGE plpgsql AS $fn$
BEGIN
    DELETE FROM "HelpVocabularyWord";
    INSERT INTO "HelpVocabularyWord" ("word")
    SELECT word FROM ts_stat($q$
        SELECT to_tsvector('simple', version."title" || ' ' || version."body")
        FROM "HelpArticle" article
        JOIN "HelpArticleVersion" version ON version."id" = article."publishedVersionId"
        WHERE article."status" <> 'ARCHIVED'
    $q$)
    ON CONFLICT DO NOTHING;
END
$fn$;

CREATE FUNCTION "HelpVocabularyRefreshTrigger"() RETURNS trigger
LANGUAGE plpgsql AS $fn$
BEGIN
    PERFORM "HelpVocabularyRefresh"();
    RETURN NULL;
END
$fn$;

CREATE TRIGGER "HelpArticle_vocabulary"
    AFTER INSERT OR DELETE OR UPDATE OF "publishedVersionId", "status"
    ON "HelpArticle"
    FOR EACH STATEMENT EXECUTE FUNCTION "HelpVocabularyRefreshTrigger"();
CREATE TRIGGER "HelpArticle_vocabulary_truncate"
    AFTER TRUNCATE ON "HelpArticle"
    FOR EACH STATEMENT EXECUTE FUNCTION "HelpVocabularyRefreshTrigger"();

SELECT "HelpVocabularyRefresh"();
