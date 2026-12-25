const ENGLISH_WORDS = new Set(
  'the and to for with my your i it when what which who where why how not can cannot are have has this that be from does do or if at by an'.split(
    ' ',
  ),
);
const MIN_DIFFERENT_WORDS = 2;
const MIN_SHARE = 0.2;
const MIN_WORDS_TO_JUDGE = 12;
const FOREIGN_SHARE = 0.05;

function count(text: string) {
  const words = text.toLowerCase().match(/\p{L}+/gu) ?? [];
  return { words, english: words.filter((word) => ENGLISH_WORDS.has(word)) };
}

export function isEnglish(text: string) {
  const { words, english } = count(text);
  return (
    new Set(english).size >= MIN_DIFFERENT_WORDS &&
    english.length / words.length >= MIN_SHARE
  );
}

export function isAnotherLanguage(text: string) {
  const { words, english } = count(text);
  return (
    words.length >= MIN_WORDS_TO_JUDGE &&
    english.length / words.length < FOREIGN_SHARE
  );
}
