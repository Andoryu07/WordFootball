export const DictionaryVerdict = Object.freeze({
  VALID: 'VALID',
  INVALID: 'INVALID',
  UNAVAILABLE: 'UNAVAILABLE'
});

const userAgent = 'WordFootball/1.0 (school project; word chain game)';

/**
 * Asks an external dictionary whether a word exists. Network errors, timeouts
 * and unexpected responses all map to UNAVAILABLE so the caller can accept the
 * word as unverified.
 */
export class DictionaryService {
  constructor({ timeoutMs = 3000, fetchFn = globalThis.fetch } = {}) {
    this.timeoutMs = timeoutMs;
    this.fetchFn = fetchFn;
  }

  async check(word, language) {
    try {
      if (language === 'en') return await this.checkEnglish(word);
      if (language === 'cs') return await this.checkCzech(word);
      return { verdict: DictionaryVerdict.UNAVAILABLE, reason: `Unsupported language ${language}.` };
    } catch (err) {
      const reason = err.name === 'TimeoutError' ? 'Dictionary request timed out.' : `Dictionary error: ${err.message}`;
      return { verdict: DictionaryVerdict.UNAVAILABLE, reason };
    }
  }

  async request(url) {
    return this.fetchFn(url, {
      headers: { 'User-Agent': userAgent, Accept: 'application/json' },
      signal: AbortSignal.timeout(this.timeoutMs)
    });
  }

  async checkEnglish(word) {
    const response = await this.request(`https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(word)}`);
    if (response.status === 404) {
      return { verdict: DictionaryVerdict.INVALID, reason: 'Word not found in the English dictionary.' };
    }
    if (!response.ok) {
      return { verdict: DictionaryVerdict.UNAVAILABLE, reason: `Dictionary responded with HTTP ${response.status}.` };
    }
    const body = await response.json();
    if (!Array.isArray(body) || body.length === 0) {
      return { verdict: DictionaryVerdict.UNAVAILABLE, reason: 'Unexpected dictionary response.' };
    }
    return { verdict: DictionaryVerdict.VALID, reason: null };
  }

  async checkCzech(word) {
    const params = new URLSearchParams({
      action: 'query',
      format: 'json',
      formatversion: '2',
      prop: 'revisions',
      rvprop: 'content',
      rvslots: 'main',
      titles: word
    });
    const response = await this.request(`https://cs.wiktionary.org/w/api.php?${params}`);
    if (!response.ok) {
      return { verdict: DictionaryVerdict.UNAVAILABLE, reason: `Dictionary responded with HTTP ${response.status}.` };
    }
    const body = await response.json();
    const page = body?.query?.pages?.[0];
    if (!page) {
      return { verdict: DictionaryVerdict.UNAVAILABLE, reason: 'Unexpected dictionary response.' };
    }
    if (page.missing || page.invalid) {
      return { verdict: DictionaryVerdict.INVALID, reason: 'Word not found in Czech Wiktionary.' };
    }
    const content = page.revisions?.[0]?.slots?.main?.content ?? '';
    // Czech Wiktionary also hosts entries of other languages; only a
    // "== čeština ==" section proves that the word is Czech.
    if (!/^==\s*čeština\s*==\s*$/imu.test(content)) {
      return { verdict: DictionaryVerdict.INVALID, reason: 'Wiktionary entry is not a Czech word.' };
    }
    return { verdict: DictionaryVerdict.VALID, reason: null };
  }
}
