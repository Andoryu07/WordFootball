/**
 * Rules for comparing words:
 * - words are compared in lowercase, diacritics are kept for duplicity checks
 *   ("pas" and "pás" are two different words),
 * - the chaining letter ignores diacritics ("kůň" ends with "n", "cesta" may follow "kolotoč"),
 * - in Czech "ch" is a single letter, so "prach" must be followed by "chata".
 */
export const languages = Object.freeze({
  cs: { name: 'Čeština', letters: /^[a-záčďéěíňóřšťúůýž]+$/u, digraphs: ['ch'] },
  en: { name: 'English', letters: /^[a-z]+$/u, digraphs: [] }
});

export function isSupportedLanguage(language) {
  return Object.hasOwn(languages, language);
}

export function normalizeWord(raw) {
  return String(raw ?? '').trim().normalize('NFC').toLocaleLowerCase();
}

export function stripDiacritics(text) {
  return text.normalize('NFD').replace(/\p{M}/gu, '').normalize('NFC');
}

export function validateWordFormat(word, language, { minLength = 2, maxLength = 40 } = {}) {
  const rules = languages[language];
  if (!word) return 'Word is empty.';
  if (!rules.letters.test(word)) {
    return language === 'cs'
      ? 'Word may contain only Czech letters.'
      : 'Word may contain only English letters a-z.';
  }
  if (word.length < minLength) return `Word must have at least ${minLength} letters.`;
  if (word.length > maxLength) return `Word must have at most ${maxLength} letters.`;
  return null;
}

export function firstLetter(word, language) {
  const base = stripDiacritics(word);
  const digraph = languages[language].digraphs.find((d) => base.startsWith(d));
  return digraph ?? base[0];
}

export function lastLetter(word, language) {
  const base = stripDiacritics(word);
  const digraph = languages[language].digraphs.find((d) => base.endsWith(d));
  return digraph ?? base[base.length - 1];
}

export function followsChain(previousWord, word, language) {
  if (!previousWord) return true;
  return firstLetter(word, language) === lastLetter(previousWord, language);
}
