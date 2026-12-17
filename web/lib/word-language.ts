export type WordStudyLanguage = 'en' | 'ja';

export const WORD_STUDY_LEXICONS = ['english_word', 'japanese_word'] as const;

export function wordStudyLexicon(language: WordStudyLanguage) {
  return language === 'ja' ? 'japanese_word' : 'english_word';
}

export function deviceWordLanguage(capabilities: unknown): WordStudyLanguage {
  return Array.isArray(capabilities) &&
    capabilities.includes('word.language.ja')
    ? 'ja'
    : 'en';
}
