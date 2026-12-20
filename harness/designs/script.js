// Cards written in non-Latin scripts (Chinese so far) are out of scope for
// now. A letter from one of these scripts marks one; stray symbols that are
// letters in Unicode terms (µ, Ω in an English card) do not.
const NON_LATIN_LETTER = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Cyrillic}\p{Script=Arabic}\p{Script=Hebrew}\p{Script=Thai}\p{Script=Devanagari}]/u;

export function hasNonLatinLetters(text) {
    return NON_LATIN_LETTER.test(text ?? '');
}

/** True when any string anywhere in the value has a non-Latin letter. */
export function anyNonLatin(value) {
    if (typeof value === 'string') return hasNonLatinLetters(value);
    if (Array.isArray(value)) return value.some(anyNonLatin);
    if (value && typeof value === 'object') return Object.values(value).some(anyNonLatin);
    return false;
}
