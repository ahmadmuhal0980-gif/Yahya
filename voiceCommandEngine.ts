import type { Party, Product } from '../types';

export type VoiceLang = 'ur-PK' | 'en-PK';
export type VoiceFieldMode = 'text' | 'number' | 'phone' | 'sku';
export type VoiceCommandType = 'NONE' | 'NEXT_FIELD' | 'NEXT_ITEM' | 'STOP';

export interface ParsedVoiceUtterance {
  raw: string;
  cleanedText: string;
  command: VoiceCommandType;
}

const URDU_ARABIC_DIGITS: Record<string, string> = {
  '۰': '0',
  '۱': '1',
  '۲': '2',
  '۳': '3',
  '۴': '4',
  '۵': '5',
  '۶': '6',
  '۷': '7',
  '۸': '8',
  '۹': '9',
  '٠': '0',
  '١': '1',
  '٢': '2',
  '٣': '3',
  '٤': '4',
  '٥': '5',
  '٦': '6',
  '٧': '7',
  '٨': '8',
  '٩': '9',
};

export function normalizeDigits(input: string): string {
  return input.replace(/[۰-۹٠-٩]/g, (ch) => URDU_ARABIC_DIGITS[ch] ?? ch);
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// Ordered from most specific (multi-word) to single-word so "next item" never resolves as "next".
const NEXT_ITEM_PHRASES = [
  'next item',
  'next items',
  'new item',
  'add item',
  'add another item',
  'agla item',
  'agla aitem',
  'naya item',
  'dusra item',
  'doosra item',
  'اگلا آئٹم',
  'اگلا ائٹم',
  'نیا آئٹم',
  'نیا ائٹم',
  'دوسرا آئٹم',
  'آئٹم اگلا',
];

const STOP_PHRASES = [
  'stop voice',
  'stop listening',
  'band karo',
  'band kar do',
  'ruk jao',
  'بند کرو',
  'بند کر دو',
  'رک جاؤ',
  'اسٹاپ',
  'stop',
  'band',
  'بند',
];

const NEXT_FIELD_PHRASES = [
  'next field',
  'go next',
  'agla khana',
  'aage chalo',
  'اگلا خانہ',
  'آگے چلو',
  'next',
  'agla',
  'aage',
  'agay',
  'اگلا',
  'آگے',
  'نیکسٹ',
];

function stripEdgePhrase(
  text: string,
  phrases: string[]
): { matched: boolean; remainder: string } {
  const trimmed = text.trim();
  if (!trimmed) return { matched: false, remainder: '' };

  for (const phrase of phrases) {
    const escaped = escapeRegExp(phrase);
    // Exact full utterance match (with optional surrounding punctuation)
    const exactRe = new RegExp(`^[\\s.,،۔!?:;/-]*${escaped}[\\s.,،۔!?:;/-]*$`, 'iu');
    if (exactRe.test(trimmed)) {
      return { matched: true, remainder: '' };
    }

    // Trailing command match: e.g. "Ali Hardware next" or "12 اگلا"
    const trailingRe = new RegExp(
      `(?:^|[\\s.,،۔!?;:/-]+)${escaped}[\\s.,،۔!?;:/-]*$`,
      'iu'
    );
    if (trailingRe.test(trimmed)) {
      const remainder = trimmed
        .replace(trailingRe, '')
        .replace(/^[\s.,،۔!?;:/-]+|[\s.,،۔!?;:/-]+$/g, '')
        .trim();
      return { matched: true, remainder };
    }

    // Leading command match: e.g. "next Ali Hardware"
    const leadingRe = new RegExp(
      `^[\\s.,،۔!?;:/-]*${escaped}(?:[\\s.,،۔!?;:/-]+|$)`,
      'iu'
    );
    if (leadingRe.test(trimmed)) {
      const remainder = trimmed
        .replace(leadingRe, '')
        .replace(/^[\s.,،۔!?;:/-]+|[\s.,،۔!?;:/-]+$/g, '')
        .trim();
      return { matched: true, remainder };
    }
  }

  return { matched: false, remainder: trimmed };
}

/**
 * Parses a raw speech utterance into optional cleaned value text and a sequential command.
 * Guarantees command keywords ("next", "اگلا", "next item", "stop", "بند") are stripped
 * before value insertion so commands never pollute form fields.
 */
export function parseVoiceUtterance(raw: string): ParsedVoiceUtterance {
  const normalized = normalizeDigits(raw).trim();
  if (!normalized) {
    return { raw, cleanedText: '', command: 'NONE' };
  }

  const nextItemCheck = stripEdgePhrase(normalized, NEXT_ITEM_PHRASES);
  if (nextItemCheck.matched) {
    return {
      raw,
      cleanedText: nextItemCheck.remainder,
      command: 'NEXT_ITEM',
    };
  }

  const stopCheck = stripEdgePhrase(normalized, STOP_PHRASES);
  if (stopCheck.matched) {
    return {
      raw,
      cleanedText: stopCheck.remainder,
      command: 'STOP',
    };
  }

  const nextFieldCheck = stripEdgePhrase(normalized, NEXT_FIELD_PHRASES);
  if (nextFieldCheck.matched) {
    return {
      raw,
      cleanedText: nextFieldCheck.remainder,
      command: 'NEXT_FIELD',
    };
  }

  return {
    raw,
    cleanedText: normalized,
    command: 'NONE',
  };
}

const NUMBER_WORD_MAP: Record<string, number> = {
  // English 0-99
  zero: 0,
  oh: 0,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
  thirteen: 13,
  fourteen: 14,
  fifteen: 15,
  sixteen: 16,
  seventeen: 17,
  eighteen: 18,
  nineteen: 19,
  twenty: 20,
  thirty: 30,
  forty: 40,
  fifty: 50,
  sixty: 60,
  seventy: 70,
  eighty: 80,
  ninety: 90,

  // Roman Urdu numbers 0-99
  sifar: 0,
  ek: 1,
  aik: 1,
  ik: 1,
  do: 2,
  teen: 3,
  char: 4,
  chaar: 4,
  panch: 5,
  paanch: 5,
  chhe: 6,
  cheh: 6,
  che: 6,
  saat: 7,
  sat: 7,
  aath: 8,
  ath: 8,
  nau: 9,
  das: 10,
  gyarah: 11,
  gyara: 11,
  barah: 12,
  bara: 12,
  terah: 13,
  tera: 13,
  chaudah: 14,
  chauda: 14,
  pandrah: 15,
  pandra: 15,
  solah: 16,
  sola: 16,
  satrah: 17,
  satra: 17,
  atharah: 18,
  athara: 18,
  unnis: 19,
  unees: 19,
  bees: 20,
  bis: 20,
  ikkees: 21,
  ikkis: 21,
  baees: 22,
  bais: 22,
  teees: 23,
  teis: 23,
  chaubees: 24,
  chaubis: 24,
  pachees: 25,
  pachis: 25,
  chhabbees: 26,
  chhabbis: 26,
  sattaees: 27,
  sattais: 27,
  atthaees: 28,
  atthais: 28,
  untees: 29,
  untis: 29,
  tees: 30,
  tis: 30,
  iktees: 31,
  iktis: 31,
  battees: 32,
  battis: 32,
  taintees: 33,
  tentis: 33,
  chauntees: 34,
  chautis: 34,
  paintees: 35,
  pentis: 35,
  chhattees: 36,
  chhattis: 36,
  saintees: 37,
  sentis: 37,
  adtees: 38,
  artis: 38,
  untalees: 39,
  untalis: 39,
  chalis: 40,
  chaalis: 40,
  iktalees: 41,
  iktalis: 41,
  bayalees: 42,
  byalis: 42,
  taintalees: 43,
  tetalis: 43,
  chauwalees: 44,
  chawalis: 44,
  paintalis: 45,
  pentalis: 45,
  chhiyalees: 46,
  chhiyalis: 46,
  saintalees: 47,
  sentalis: 47,
  adtalees: 48,
  artalis: 48,
  unchas: 49,
  unchaas: 49,
  pachas: 50,
  pachaas: 50,
  ikawan: 51,
  ikyawan: 51,
  bawan: 52,
  tirpan: 53,
  chauwan: 54,
  pachpan: 55,
  chhappan: 56,
  sattawan: 57,
  atthawan: 58,
  unsath: 59,
  saath: 60,
  sath: 60,
  iksath: 61,
  basath: 62,
  tirsath: 63,
  chausath: 64,
  painsath: 65,
  chhiyasath: 66,
  sarsath: 67,
  adsath: 68,
  unhattar: 69,
  sattar: 70,
  ikhattar: 71,
  bahattar: 72,
  tihattar: 73,
  chauhattar: 74,
  pachhattar: 75,
  chhihattar: 76,
  satattar: 77,
  athhattar: 78,
  unasi: 79,
  unaasi: 79,
  assi: 80,
  ikasi: 81,
  bayasi: 82,
  tirasi: 83,
  chaurasi: 84,
  pachasi: 85,
  chhiyasi: 86,
  satasi: 87,
  athasi: 88,
  nawasi: 89,
  nawwe: 90,
  nabbe: 90,
  ikanwe: 91,
  banwe: 92,
  tiranwe: 93,
  chauranwe: 94,
  pichanwe: 95,
  pachanwe: 95,
  chhiyanwe: 96,
  satanwe: 97,
  athanwe: 98,
  ninnanwe: 99,
  ninanwe: 99,

  // Urdu script numbers 0-99
  صفر: 0,
  زیرو: 0,
  ایک: 1,
  اک: 1,
  یک: 1,
  دو: 2,
  تین: 3,
  چار: 4,
  پانچ: 5,
  چھ: 6,
  چھے: 6,
  سات: 7,
  آٹھ: 8,
  نو: 9,
  دس: 10,
  گیارہ: 11,
  بارہ: 12,
  تیرہ: 13,
  چودہ: 14,
  پندرہ: 15,
  سولہ: 16,
  سترہ: 17,
  اٹھارہ: 18,
  انیس: 19,
  بیس: 20,
  اکیس: 21,
  بائیس: 22,
  تیئیس: 23,
  تئیس: 23,
  چوبیس: 24,
  پچیس: 25,
  چھبیس: 26,
  ستائیس: 27,
  اٹھائیس: 28,
  انتیس: 29,
  تیس: 30,
  اکتیس: 31,
  بتیس: 32,
  تینتیس: 33,
  چونتیس: 34,
  پینتیس: 35,
  چھتیس: 36,
  سینتیس: 37,
  اڑتیس: 38,
  انتالیس: 39,
  چالیس: 40,
  اکتالیس: 41,
  بیالیس: 42,
  تینتالیس: 43,
  چوالیس: 44,
  پینتالیس: 45,
  چھیالیس: 46,
  سینتالیس: 47,
  اڑتالیس: 48,
  انچاس: 49,
  پچاس: 50,
  اکاون: 51,
  باون: 52,
  ترپن: 53,
  چون: 54,
  پچپن: 55,
  چھپن: 56,
  ستاون: 57,
  اٹھاون: 58,
  انسٹھ: 59,
  ساٹھ: 60,
  اکسٹھ: 61,
  باسٹھ: 62,
  ترسٹھ: 63,
  چونسٹھ: 64,
  پینسٹھ: 65,
  چھیاسٹھ: 66,
  سڑسٹھ: 67,
  اڑسٹھ: 68,
  انہتر: 69,
  ستر: 70,
  اکہتر: 71,
  بہتر: 72,
  تہتر: 73,
  چوہتر: 74,
  پچہتر: 75,
  چھہتر: 76,
  ستتر: 77,
  اٹھہتر: 78,
  اناسی: 79,
  اسی: 80,
  اکیاسی: 81,
  بیاسی: 82,
  تراسی: 83,
  چوراسی: 84,
  پچاسی: 85,
  چھیاسی: 86,
  ستاسی: 87,
  اٹھاسی: 88,
  نواسی: 89,
  نوے: 90,
  اکانوے: 91,
  بانوے: 92,
  ترانوے: 93,
  چورانوے: 94,
  پچانوے: 95,
  چھیانوے: 96,
  ستانوے: 97,
  اٹھانوے: 98,
  ننانوے: 99,
  نناوے: 99,
};

const FRACTION_IDIOM_MAP: Record<string, number> = {
  dedh: 1.5,
  ڈیڑھ: 1.5,
  dhai: 2.5,
  ڈھائی: 2.5,
  اڑھائی: 2.5,
  aadha: 0.5,
  adha: 0.5,
  آدھا: 0.5,
  half: 0.5,
};

const PREFIX_FRACTION_MODIFIER: Record<string, number> = {
  sadhe: 0.5,
  saadhe: 0.5,
  sarhe: 0.5,
  ساڑھے: 0.5,
  sawa: 0.25,
  سوا: 0.25,
  paune: -0.25,
  پونے: -0.25,
};

const SCALE_WORD_MAP: Record<string, number> = {
  hundred: 100,
  hundreds: 100,
  sau: 100,
  سو: 100,
  سیکڑہ: 100,
  thousand: 1000,
  thousands: 1000,
  hazar: 1000,
  hazaar: 1000,
  ہزار: 1000,
  lakh: 100000,
  lac: 100000,
  lakhs: 100000,
  لاکھ: 100000,
  million: 1000000,
  crore: 10000000,
  کروڑ: 10000000,
};

/**
 * Converts spoken numbers in English, Roman Urdu, Urdu script, or Arabic-Indic/ASCII digits
 * into a clean numeric value. Strips spoken currency/unit words ("روپے", "rupees", "عدد", "pieces", "percent").
 * Returns null if no recognizable number is present.
 */
export function parseSpokenNumber(raw: string): number | null {
  const normalized = normalizeDigits(raw)
    .toLowerCase()
    .replace(/,/g, '')
    .trim();

  if (!normalized) return null;

  const tokens = normalized
    .replace(/(\d)\.(\d)/g, '$1__DOT__$2')
    .replace(/[.,،۔!?:/%-]+/g, ' ')
    .replace(/__DOT__/g, '.')
    .replace(/\s+/g, ' ')
    .trim()
    .split(' ')
    .filter(Boolean);

  // Check if there are any scale/number words that need multi-token composition
  const hasWordNumbers = tokens.some(
    (tok) =>
      Object.prototype.hasOwnProperty.call(NUMBER_WORD_MAP, tok) ||
      Object.prototype.hasOwnProperty.call(SCALE_WORD_MAP, tok) ||
      Object.prototype.hasOwnProperty.call(FRACTION_IDIOM_MAP, tok) ||
      Object.prototype.hasOwnProperty.call(PREFIX_FRACTION_MODIFIER, tok) ||
      tok === 'point' ||
      tok === 'dot' ||
      tok === 'اعشاریہ'
  );

  // Fast path: direct numeric value with no spoken number/scale words (e.g. "850", "Rs 1,250", "12 pieces", "25%")
  const directMatch = normalized.match(/-?\d+(?:\.\d+)?/);
  if (directMatch && !hasWordNumbers) {
    const num = Number(directMatch[0]);
    return Number.isFinite(num) ? num : null;
  }

  let total = 0;
  let current = 0;
  let foundAny = false;
  let pendingModifier = 0;
  let inDecimal = false;
  let decimalDigits = '';

  for (const tok of tokens) {
    if (tok === 'and' || tok === 'aur' || tok === 'اور') continue;

    if (tok === '.' || tok === 'point' || tok === 'dot' || tok === 'اعشاریہ') {
      if (foundAny && !inDecimal) {
        inDecimal = true;
      }
      continue;
    }

    if (inDecimal) {
      if (/^\d+$/.test(tok)) {
        decimalDigits += tok;
        foundAny = true;
        continue;
      }
      if (Object.prototype.hasOwnProperty.call(NUMBER_WORD_MAP, tok)) {
        decimalDigits += String(NUMBER_WORD_MAP[tok]);
        foundAny = true;
        continue;
      }
      // Reached trailing unit/currency word after decimal digits
      inDecimal = false;
    }

    if (/^-?\d+(?:\.\d+)?$/.test(tok)) {
      current += Number(tok) + pendingModifier;
      pendingModifier = 0;
      foundAny = true;
      continue;
    }

    if (Object.prototype.hasOwnProperty.call(PREFIX_FRACTION_MODIFIER, tok)) {
      pendingModifier = PREFIX_FRACTION_MODIFIER[tok];
      continue;
    }

    if (Object.prototype.hasOwnProperty.call(FRACTION_IDIOM_MAP, tok)) {
      current += FRACTION_IDIOM_MAP[tok];
      pendingModifier = 0;
      foundAny = true;
      continue;
    }

    if (Object.prototype.hasOwnProperty.call(NUMBER_WORD_MAP, tok)) {
      current += NUMBER_WORD_MAP[tok] + pendingModifier;
      pendingModifier = 0;
      foundAny = true;
      continue;
    }

    if (Object.prototype.hasOwnProperty.call(SCALE_WORD_MAP, tok)) {
      const scale = SCALE_WORD_MAP[tok];
      const base = current === 0 ? 1 + pendingModifier : current;
      pendingModifier = 0;
      if (scale >= 1000) {
        total += base * scale;
        current = 0;
      } else {
        current = base * scale;
      }
      foundAny = true;
      continue;
    }
  }

  if (!foundAny) return null;
  let result = total + current;
  if (decimalDigits) {
    const frac = Number(`0.${decimalDigits}`);
    if (Number.isFinite(frac)) {
      result += result < 0 ? -frac : frac;
    }
  }
  return Number.isFinite(result) ? Math.round(result * 1000) / 1000 : null;
}

const SINGLE_DIGIT_WORDS: Record<string, string> = {
  zero: '0',
  oh: '0',
  o: '0',
  naught: '0',
  nought: '0',
  sifar: '0',
  صفر: '0',
  زیرو: '0',
  one: '1',
  ek: '1',
  aik: '1',
  ik: '1',
  ایک: '1',
  اک: '1',
  two: '2',
  do: '2',
  دو: '2',
  three: '3',
  teen: '3',
  تین: '3',
  four: '4',
  char: '4',
  chaar: '4',
  چار: '4',
  five: '5',
  panch: '5',
  paanch: '5',
  پانچ: '5',
  six: '6',
  chhe: '6',
  cheh: '6',
  che: '6',
  چھ: '6',
  چھے: '6',
  seven: '7',
  saat: '7',
  sat: '7',
  سات: '7',
  eight: '8',
  aath: '8',
  ath: '8',
  آٹھ: '8',
  اٹھ: '8',
  nine: '9',
  nau: '9',
  نو: '9',
};

const REPEAT_DIGIT_WORDS: Record<string, number> = {
  double: 2,
  ڈبل: 2,
  triple: 3,
  ٹرپل: 3,
};

const PLUS_PREFIX_WORDS = new Set(['+', 'plus', 'پلس', 'جمع']);

// Two-digit speech tokens Chrome sometimes emits when digits are spoken quickly (without scale math)
const PHONE_TWO_DIGIT_WORDS: Record<string, number> = {
  ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14,
  fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19,
  twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90,
  das: 10, gyarah: 11, gyara: 11, barah: 12, bara: 12, terah: 13, tera: 13,
  chaudah: 14, chauda: 14, pandrah: 15, pandra: 15, solah: 16, sola: 16,
  satrah: 17, satra: 17, atharah: 18, athara: 18, unnis: 19, unees: 19,
  bees: 20, bis: 20, ikkees: 21, ikkis: 21, baees: 22, bais: 22, teees: 23, teis: 23,
  chaubees: 24, chaubis: 24, pachees: 25, pachis: 25, chhabbees: 26, chhabbis: 26,
  sattaees: 27, sattais: 27, atthaees: 28, atthais: 28, untees: 29, untis: 29,
  tees: 30, tis: 30, chalis: 40, chaalis: 40, pachas: 50, pachaas: 50,
  saath: 60, sath: 60, sattar: 70, assi: 80, nawwe: 90, nabbe: 90,
  دس: 10, گیارہ: 11, بارہ: 12, تیرہ: 13, چودہ: 14, پندرہ: 15, سولہ: 16,
  سترہ: 17, اٹھارہ: 18, انیس: 19, بیس: 20, اکیس: 21, بائیس: 22, تیئیس: 23,
  تئیس: 23, چوبیس: 24, پچیس: 25, چھبیس: 26, ستائیس: 27, اٹھائیس: 28, انتیس: 29,
  تیس: 30, چالیس: 40, پچاس: 50, ساٹھ: 60, ستر: 70, اسی: 80, نوے: 90,
};

function parseMobileWithStats(raw: string): {
  digits: string;
  recognizedTokens: number;
  unknownTokens: number;
} {
  const normalized = normalizeDigits(raw).toLowerCase().trim();
  if (!normalized) {
    return { digits: '', recognizedTokens: 0, unknownTokens: 0 };
  }

  // Keep leading '+' as an isolated token while stripping punctuation separators
  const withSeparatedPlus = normalized.replace(/\+/g, ' + ');
  const tokens = withSeparatedPlus
    .replace(/[-.,،۔!?:/()]+/g, ' ')
    .split(/\s+/)
    .filter(Boolean);

  let out = '';
  let repeatNext = 1;
  let recognizedTokens = 0;
  let unknownTokens = 0;

  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];

    if (PLUS_PREFIX_WORDS.has(tok)) {
      if (!out) {
        out = '+';
        recognizedTokens++;
      }
      repeatNext = 1;
      continue;
    }

    if (Object.prototype.hasOwnProperty.call(REPEAT_DIGIT_WORDS, tok)) {
      repeatNext = REPEAT_DIGIT_WORDS[tok];
      recognizedTokens++;
      continue;
    }

    if (Object.prototype.hasOwnProperty.call(SINGLE_DIGIT_WORDS, tok)) {
      out += SINGLE_DIGIT_WORDS[tok].repeat(repeatNext);
      repeatNext = 1;
      recognizedTokens++;
      continue;
    }

    if (Object.prototype.hasOwnProperty.call(PHONE_TWO_DIGIT_WORDS, tok)) {
      let val = PHONE_TWO_DIGIT_WORDS[tok];
      const nextTok = tokens[i + 1];
      if (
        val >= 20 &&
        val % 10 === 0 &&
        val < 100 &&
        nextTok &&
        Object.prototype.hasOwnProperty.call(SINGLE_DIGIT_WORDS, nextTok) &&
        SINGLE_DIGIT_WORDS[nextTok] !== '0'
      ) {
        val += Number(SINGLE_DIGIT_WORDS[nextTok]);
        i++;
      }
      out += String(val);
      repeatNext = 1;
      recognizedTokens++;
      continue;
    }

    const digitsOnly = tok.replace(/[^0-9]/g, '');
    if (digitsOnly) {
      if (repeatNext > 1 && digitsOnly.length === 1) {
        out += digitsOnly.repeat(repeatNext);
      } else {
        out += digitsOnly;
      }
      repeatNext = 1;
      recognizedTokens++;
      continue;
    }

    repeatNext = 1;
    unknownTokens++;
  }

  return { digits: out, recognizedTokens, unknownTokens };
}

/**
 * Dedicated mobile number digit-sequence parser.
 * Treats mobile numbers strictly as sequences of individual digits (preserving leading zeroes
 * and optional leading '+'), never using mathematical quantity/amount parsing.
 */
export function parseSpokenMobileDigits(raw: string): string {
  return parseMobileWithStats(raw).digits;
}

/**
 * Backward-compatible alias for dedicated mobile digit-sequence parsing.
 */
export function parseSpokenPhone(raw: string): string {
  return parseSpokenMobileDigits(raw);
}

/**
 * Combines chunked mobile digit captures safely without clearing prior digits,
 * duplicating a leading '+', or stripping leading zeroes.
 */
export function appendMobileChunkSafe(existingDigits: string, nextDigits: string): string {
  const base = existingDigits.trim();
  const next = nextDigits.trim();
  if (!next) return base;
  if (!base) return next;
  const cleanNext = next.startsWith('+') ? next.slice(1) : next;
  if (!cleanNext) return base;
  return `${base}${cleanNext}`;
}

/**
 * Scores multiple Web Speech API recognition alternatives for a mobile number segment
 * and selects the cleanest digit-rich transcription without inventing missing digits.
 */
export function selectBestMobileAlternative(alternatives: string[]): {
  transcript: string;
  digits: string;
  uncertain: boolean;
} {
  let bestTranscript = alternatives[0] ?? '';
  let bestDigits = '';
  let bestScore = -Infinity;
  let bestUncertain = true;

  for (let idx = 0; idx < alternatives.length; idx++) {
    const rawAlt = (alternatives[idx] ?? '').trim();
    if (!rawAlt) continue;
    const stats = parseMobileWithStats(rawAlt);
    const digitLen = stats.digits.replace(/\D/g, '').length;
    if (digitLen === 0) continue;

    // Prefer pure digit/digit-word utterances and PK mobile prefix cues; slightly favor earlier browser rank on ties
    let score = digitLen * 10 - stats.unknownTokens * 6 - idx * 0.25;
    if (stats.unknownTokens === 0) score += 8;
    if (/^(?:03|\+92|92)/.test(stats.digits)) score += 6;
    if (/^03\d{9}$/.test(stats.digits)) score += 10;

    if (score > bestScore) {
      bestScore = score;
      bestTranscript = rawAlt;
      bestDigits = stats.digits;
      bestUncertain = stats.unknownTokens > 1;
    }
  }

  return {
    transcript: bestTranscript,
    digits: bestDigits,
    uncertain: !bestDigits || bestUncertain,
  };
}

/**
 * Converts spoken item codes / SKUs (e.g. "YH one zero one" -> "YH-101", "پچیس" -> "25")
 * while keeping alphanumeric prefixes intact.
 */
export function parseSpokenCode(raw: string): string {
  const normalized = normalizeDigits(raw).trim();
  if (!normalized) return '';

  const tokens = normalized.split(/\s+/).filter(Boolean);
  const parts: string[] = [];
  let digitRun = '';

  const flushDigits = () => {
    if (digitRun) {
      parts.push(digitRun);
      digitRun = '';
    }
  };

  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    const lower = tok.toLowerCase();

    if (Object.prototype.hasOwnProperty.call(SINGLE_DIGIT_WORDS, lower)) {
      digitRun += SINGLE_DIGIT_WORDS[lower];
      continue;
    }

    if (Object.prototype.hasOwnProperty.call(NUMBER_WORD_MAP, lower)) {
      flushDigits();
      let val = NUMBER_WORD_MAP[lower];
      const nextLower = tokens[i + 1]?.toLowerCase();
      if (
        val >= 20 &&
        val % 10 === 0 &&
        val < 100 &&
        nextLower &&
        Object.prototype.hasOwnProperty.call(SINGLE_DIGIT_WORDS, nextLower) &&
        SINGLE_DIGIT_WORDS[nextLower] !== '0'
      ) {
        val += Number(SINGLE_DIGIT_WORDS[nextLower]);
        i++;
      }
      parts.push(String(val));
      continue;
    }

    if (/^\d+$/.test(tok)) {
      digitRun += tok;
      continue;
    }

    flushDigits();
    parts.push(tok.toUpperCase());
  }

  flushDigits();
  return parts.join('-').replace(/-+/g, '-');
}

export function formatVoiceValueForField(
  cleanedText: string,
  mode: VoiceFieldMode
): string {
  const text = normalizeDigits(cleanedText).trim();
  if (!text) return '';

  if (mode === 'number') {
    const parsed = parseSpokenNumber(text);
    return parsed === null ? '' : String(parsed);
  }
  if (mode === 'phone') {
    return parseSpokenPhone(text);
  }
  if (mode === 'sku') {
    return parseSpokenCode(text);
  }
  // Protect text fields (customer names, product names, remarks) from numeric conversion
  return cleanedText.trim();
}

function normalizeMatchString(input: string): string {
  return normalizeDigits(input)
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function diceBigramSimilarity(a: string, b: string): number {
  if (!a || !b) return 0;
  if (a === b) return 1;
  if (a.length < 2 || b.length < 2) {
    return a.includes(b) || b.includes(a) ? 0.8 : 0;
  }
  const bigramsA = new Map<string, number>();
  for (let i = 0; i < a.length - 1; i++) {
    const bg = a.slice(i, i + 2);
    bigramsA.set(bg, (bigramsA.get(bg) ?? 0) + 1);
  }
  let intersection = 0;
  for (let i = 0; i < b.length - 1; i++) {
    const bg = b.slice(i, i + 2);
    const count = bigramsA.get(bg) ?? 0;
    if (count > 0) {
      intersection++;
      bigramsA.set(bg, count - 1);
    }
  }
  return (2 * intersection) / (a.length - 1 + (b.length - 1));
}

function scoreCandidateStrings(queryRaw: string, candidates: string[]): number {
  const query = normalizeMatchString(queryRaw);
  if (!query) return 0;
  const queryTokens = query.split(' ').filter(Boolean);

  let best = 0;
  for (const candRaw of candidates) {
    const cand = normalizeMatchString(candRaw);
    if (!cand) continue;

    if (cand === query) return 1.0;
    if (cand.includes(query) || query.includes(cand)) {
      const lengthRatio = Math.min(cand.length, query.length) / Math.max(cand.length, query.length);
      best = Math.max(best, 0.72 + lengthRatio * 0.25);
      continue;
    }

    const candTokens = cand.split(' ').filter(Boolean);
    let tokenMatches = 0;
    for (const qt of queryTokens) {
      let maxTokenSim = 0;
      for (const ct of candTokens) {
        if (ct === qt) {
          maxTokenSim = 1;
          break;
        }
        if (ct.includes(qt) || qt.includes(ct)) {
          maxTokenSim = Math.max(maxTokenSim, 0.85);
        } else {
          maxTokenSim = Math.max(maxTokenSim, diceBigramSimilarity(qt, ct));
        }
      }
      if (maxTokenSim >= 0.65) {
        tokenMatches += maxTokenSim;
      }
    }

    const tokenScore = queryTokens.length > 0 ? tokenMatches / queryTokens.length : 0;
    const overallBigram = diceBigramSimilarity(query, cand);
    best = Math.max(best, tokenScore * 0.85, overallBigram * 0.8);
  }

  return best;
}

export function matchPartyByVoice(spoken: string, parties: Party[]): Party | null {
  const clean = normalizeMatchString(spoken);
  if (!clean || parties.length === 0) return null;

  let bestParty: Party | null = null;
  let bestScore = 0;

  for (const p of parties) {
    const score = scoreCandidateStrings(clean, [
      p.name,
      p.urduName || '',
      p.phone || '',
      p.city || '',
    ]);
    if (score > bestScore) {
      bestScore = score;
      bestParty = p;
    }
  }

  return bestScore >= 0.45 ? bestParty : null;
}

export function matchProductByVoice(spoken: string, products: Product[]): Product | null {
  const clean = normalizeMatchString(spoken);
  if (!clean || products.length === 0) return null;

  const compactSpokenSku = clean.replace(/\s+/g, '');
  let bestProduct: Product | null = null;
  let bestScore = 0;

  for (const prod of products) {
    const compactSku = normalizeMatchString(prod.sku).replace(/\s+/g, '');
    if (compactSku && (compactSku === compactSpokenSku || compactSpokenSku.includes(compactSku))) {
      return prod;
    }

    // Split alias tags (excluding hidden [SIZE:..]/[COLOR:..] markers)
    const cleanAlias = (prod.urduAlias || '').replace(/\[(?:SIZE|COLOR):[^\]]*\]/gi, ' ');
    const score = scoreCandidateStrings(clean, [
      prod.name,
      prod.sku,
      cleanAlias,
      prod.category,
    ]);
    if (score > bestScore) {
      bestScore = score;
      bestProduct = prod;
    }
  }

  return bestScore >= 0.4 ? bestProduct : null;
}

export type SequentialStepType =
  | 'party'
  | 'item'
  | 'qty'
  | 'rate'
  | 'discount'
  | 'amountPaid'
  | 'notes';

export interface SequentialFocusTarget {
  step: SequentialStepType;
  rowIndex: number;
}

export function getNextSequentialTarget(
  current: SequentialFocusTarget,
  rowCount: number
): SequentialFocusTarget {
  switch (current.step) {
    case 'party':
      return { step: 'item', rowIndex: 0 };
    case 'item':
      return { step: 'qty', rowIndex: current.rowIndex };
    case 'qty':
      return { step: 'rate', rowIndex: current.rowIndex };
    case 'rate':
      if (current.rowIndex + 1 < rowCount) {
        return { step: 'item', rowIndex: current.rowIndex + 1 };
      }
      return { step: 'discount', rowIndex: current.rowIndex };
    case 'discount':
      return { step: 'amountPaid', rowIndex: current.rowIndex };
    case 'amountPaid':
      return { step: 'notes', rowIndex: current.rowIndex };
    case 'notes':
      return { step: 'notes', rowIndex: current.rowIndex };
  }
}

export function describeSequentialStep(target: SequentialFocusTarget): string {
  const rowNum = target.rowIndex + 1;
  switch (target.step) {
    case 'party':
      return 'Step 1: Speak Customer / Vendor Name';
    case 'item':
      return `Item #${rowNum}: Speak Product Name or SKU`;
    case 'qty':
      return `Item #${rowNum}: Speak Quantity`;
    case 'rate':
      return `Item #${rowNum}: Speak Unit Rate`;
    case 'discount':
      return 'Optional: Speak Discount (or say Next)';
    case 'amountPaid':
      return 'Optional: Speak Amount Paid Now (or say Next)';
    case 'notes':
      return 'Optional: Speak Remarks / Bilty No (or say Stop)';
  }
}
