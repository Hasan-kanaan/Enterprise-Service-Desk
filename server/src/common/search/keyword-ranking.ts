import { Prisma } from '../../../generated/prisma/client';

const TYPO_SIMILARITY = 0.45;
const TYPO_MIN_LETTERS = 4;
const MAX_WORDS = 60;
const TITLE_WEIGHT = 2;
const HEADING_WEIGHT = 1.5;
const REPEAT_LIMIT = 1.2;
const LENGTH_SHARE = 0.6;
const COVERAGE_WORDS = 6;
const SMALL_LIBRARY = 50;
const SHARE_OF_BEST = 0.5;

const FILLER_WORDS = [
  'need',
  'needs',
  'please',
  'thanks',
  'thank',
  'hello',
  'get',
  'gets',
  'getting',
  'got',
  'much',
  'many',
  'want',
  'help',
  'know',
  'tell',
  'would',
  'could',
  'cannot',
  'long',
  'big',
  'often',
  'happen',
  'happens',
  'keep',
  'keeps',
  'show',
  'shows',
  'showing',
  'still',
  'again',
];

export type RankedEntry = {
  id: number;
  score: number;
  coverage: number;
  titleMatches: number;
  occurrences: number;
};

export type KeywordRankingOptions = {
  text: string | Prisma.Sql;
  entries: Prisma.Sql;
  vocabulary: Prisma.Sql;
  minCoverage: number;
  limit?: number;
};

const joined = (lexeme: Prisma.Sql) => Prisma.sql`
  CASE WHEN ${lexeme} LIKE '%-%'
       THEN regexp_replace(${lexeme}, '([[:alpha:]])-(?=[[:alpha:]])', '\\1', 'g')
       ELSE ${lexeme} END`;

export function rankByKeywords({
  text,
  entries,
  vocabulary,
  minCoverage,
  limit,
}: KeywordRankingOptions): Prisma.Sql {
  return Prisma.sql`
    WITH entry AS MATERIALIZED (${entries}),
    library AS (
      SELECT count(*)::float8 AS size,
             greatest(count(*), ${SMALL_LIBRARY})::float8 AS floor_size,
             greatest(avg(length(body)), 1)::float8 AS average_length
      FROM entry
    ),
    typed AS (
      SELECT lower(token) AS word, min(position) AS position
      FROM ts_parse('default', ${text}) WITH ORDINALITY AS part(kind, token, position)
      WHERE kind NOT IN (12, 13, 14, 15, 16, 17, 23)
      GROUP BY lower(token)
    ),
    compound AS (
      SELECT DISTINCT whole.lexeme AS whole, piece.lexeme AS part
      FROM ts_parse('default', ${text}) AS part(kind, token)
      CROSS JOIN LATERAL unnest(to_tsvector('english', replace(token, '-', ''))) whole
      CROSS JOIN LATERAL unnest(to_tsvector('english', token)) piece
      WHERE kind IN (16, 17) AND piece.lexeme NOT LIKE '%-%'
    ),
    important AS (
      SELECT word, position FROM typed
      WHERE word <> ALL(${FILLER_WORDS}::text[])
        AND to_tsvector('english', word) <> ''::tsvector
      ORDER BY position LIMIT ${MAX_WORDS}
    ),
    kept AS (
      SELECT word FROM important
      UNION ALL
      SELECT word FROM typed WHERE NOT EXISTS (SELECT 1 FROM important)
    ),
    term AS (
      SELECT ${joined(Prisma.sql`part.lexeme`)} AS lexeme, min(kept.word) AS word
      FROM kept CROSS JOIN LATERAL unnest(to_tsvector('english', kept.word)) part
      GROUP BY 1
    ),
    correction AS (
      SELECT term.lexeme, ${joined(Prisma.sql`fixed.lexeme`)} AS fixed_lexeme, closest.similarity
      FROM term
      CROSS JOIN LATERAL (
        SELECT vocabulary.word,
               public.similarity(vocabulary.word, term.word)::float8 AS similarity
        FROM ${vocabulary} vocabulary
        WHERE vocabulary.word OPERATOR(public.%) term.word
          AND public.similarity(vocabulary.word, term.word) >= ${TYPO_SIMILARITY}
        ORDER BY similarity DESC, vocabulary.word
        LIMIT 1
      ) closest
      CROSS JOIN LATERAL unnest(to_tsvector('english', closest.word)) fixed
      WHERE length(term.word) >= ${TYPO_MIN_LETTERS}
        AND term.word !~ '[0-9]'
    ),
    wanted AS (
      SELECT lexeme FROM term UNION SELECT fixed_lexeme FROM correction
    ),
    occurrence AS MATERIALIZED (
      SELECT entry.id, found.lexeme,
             sum(found.body)::float8 AS body,
             max(found.title) AS title,
             max(found.heading) AS heading
      FROM entry
      CROSS JOIN LATERAL (
        SELECT coalesce(compound.part, ${joined(Prisma.sql`stored.lexeme`)}) AS lexeme,
               stored.body, stored.title, stored.heading
        FROM (
          SELECT lexeme, cardinality(positions) AS body, 0 AS title, 0 AS heading
          FROM unnest(entry.body)
          UNION ALL
          SELECT lexeme, 0, 1, 0 FROM unnest(entry.title)
          UNION ALL
          SELECT lexeme, 0, 0, 1 FROM unnest(entry.heading)
        ) stored
        LEFT JOIN compound ON compound.whole = stored.lexeme
      ) found
      WHERE found.lexeme IN (SELECT lexeme FROM wanted)
      GROUP BY entry.id, found.lexeme
    ),
    frequency AS (
      SELECT lexeme, count(*)::float8 AS entries FROM occurrence GROUP BY lexeme
    ),
    chosen AS (
      SELECT DISTINCT ON (term.lexeme)
             CASE WHEN exact.lexeme IS NOT NULL THEN term.lexeme
                  ELSE coalesce(corrected.lexeme, term.lexeme) END AS lexeme,
             CASE WHEN exact.lexeme IS NOT NULL THEN 1
                  ELSE coalesce(correction.similarity, 1) END AS closeness,
             coalesce(exact.entries, corrected.entries, 0) AS entries
      FROM term
      LEFT JOIN frequency exact ON exact.lexeme = term.lexeme
      LEFT JOIN correction ON correction.lexeme = term.lexeme
      LEFT JOIN frequency corrected ON corrected.lexeme = correction.fixed_lexeme
      ORDER BY term.lexeme, corrected.entries NULLS LAST
    ),
    weighted AS (
      SELECT chosen.lexeme, max(chosen.closeness) AS closeness,
             max(CASE WHEN chosen.entries = 0 THEN ln(1 + (library.size + 0.5) / 0.5)
                 ELSE ln(1 + (library.floor_size - least(chosen.entries, library.size) + 0.5)
                             / (chosen.entries + 0.5)) END) AS weight
      FROM chosen CROSS JOIN library
      GROUP BY chosen.lexeme
    ),
    question AS (
      SELECT greatest(
               sum(weight) * least(1, ${COVERAGE_WORDS}::float8 / greatest(count(*), 1)),
               0.000001) AS weight
      FROM weighted
    ),
    scored AS (
      SELECT occurrence.id,
             sum(weighted.closeness * weighted.weight * found.amount * ${REPEAT_LIMIT + 1}::float8
                 / (found.amount + ${REPEAT_LIMIT}::float8 * (
                     ${1 - LENGTH_SHARE}::float8
                     + ${LENGTH_SHARE}::float8 * length(entry.body) / library.average_length))) AS score,
             sum(weighted.weight * (1 + occurrence.title)) / max(question.weight) AS coverage,
             sum(occurrence.title)::int AS title_matches,
             sum(occurrence.body)::int AS occurrences
      FROM occurrence
      JOIN weighted ON weighted.lexeme = occurrence.lexeme
      JOIN entry ON entry.id = occurrence.id
      CROSS JOIN library
      CROSS JOIN question
      CROSS JOIN LATERAL (
        SELECT occurrence.body
               + ${TITLE_WEIGHT}::float8 * occurrence.title
               + ${HEADING_WEIGHT}::float8 * occurrence.heading AS amount
      ) found
      GROUP BY occurrence.id
    ),
    relevant AS (
      SELECT *, max(score) OVER () AS best
      FROM scored
      WHERE coverage >= ${minCoverage}::float8
    )
    SELECT id, score, coverage,
           title_matches AS "titleMatches", occurrences
    FROM relevant
    WHERE score >= best * ${SHARE_OF_BEST}::float8
    ORDER BY score DESC, id ASC
    ${limit === undefined ? Prisma.empty : Prisma.sql`LIMIT ${limit}`}
  `;
}
