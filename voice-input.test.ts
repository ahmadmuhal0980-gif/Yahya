import test from 'node:test';
import assert from 'node:assert/strict';
import {
  appendMobileChunkSafe,
  formatVoiceValueForField,
  getNextSequentialTarget,
  matchPartyByVoice,
  matchProductByVoice,
  normalizeDigits,
  parseSpokenCode,
  parseSpokenMobileDigits,
  parseSpokenNumber,
  parseSpokenPhone,
  parseVoiceUtterance,
  selectBestMobileAlternative,
} from '../src/services/voiceCommandEngine.ts';
import {
  formatSpokenDigitsReadable,
  normalizeMobileNumber,
  validateMobileNumber,
} from '../src/services/customerMobileEngine.ts';
import {
  VoiceCoordinator,
  type SpeechRecognitionInstance,
} from '../src/services/voiceCoordinator.ts';
import type { Party, Product } from '../src/types.ts';

test('parseVoiceUtterance detects standalone and trailing English/Urdu commands without polluting values', () => {
  assert.deepEqual(parseVoiceUtterance('Next'), {
    raw: 'Next',
    cleanedText: '',
    command: 'NEXT_FIELD',
  });

  assert.deepEqual(parseVoiceUtterance('اگلا'), {
    raw: 'اگلا',
    cleanedText: '',
    command: 'NEXT_FIELD',
  });

  // Trailing command must be stripped cleanly from field value
  assert.deepEqual(parseVoiceUtterance('Ali Hardware next'), {
    raw: 'Ali Hardware next',
    cleanedText: 'Ali Hardware',
    command: 'NEXT_FIELD',
  });

  assert.deepEqual(parseVoiceUtterance('12 اگلا'), {
    raw: '12 اگلا',
    cleanedText: '12',
    command: 'NEXT_FIELD',
  });

  // Value + trailing command commits digits without interpreting command as number
  const qtyWithNext = parseVoiceUtterance('پچیس اگلا');
  assert.equal(qtyWithNext.command, 'NEXT_FIELD');
  assert.equal(formatVoiceValueForField(qtyWithNext.cleanedText, 'number'), '25');

  // NEXT_ITEM must take precedence over NEXT_FIELD
  assert.deepEqual(parseVoiceUtterance('Next Item'), {
    raw: 'Next Item',
    cleanedText: '',
    command: 'NEXT_ITEM',
  });

  assert.deepEqual(parseVoiceUtterance('اگلا آئٹم'), {
    raw: 'اگلا آئٹم',
    cleanedText: '',
    command: 'NEXT_ITEM',
  });

  assert.deepEqual(parseVoiceUtterance('850 next item'), {
    raw: '850 next item',
    cleanedText: '850',
    command: 'NEXT_ITEM',
  });

  assert.deepEqual(parseVoiceUtterance('Stop'), {
    raw: 'Stop',
    cleanedText: '',
    command: 'STOP',
  });

  assert.deepEqual(parseVoiceUtterance('بند'), {
    raw: 'بند',
    cleanedText: '',
    command: 'STOP',
  });
});

test('parseSpokenNumber converts English, Roman Urdu, Urdu script, and mixed phrases into digits only', () => {
  assert.equal(normalizeDigits('۱۲۵۰'), '1250');
  assert.equal(parseSpokenNumber('850'), 850);
  assert.equal(parseSpokenNumber('Rs 1,250'), 1250);
  assert.equal(parseSpokenNumber('۱۲'), 12);
  assert.equal(parseSpokenNumber('twelve'), 12);
  assert.equal(parseSpokenNumber('barah'), 12);
  assert.equal(parseSpokenNumber('بارہ'), 12);
  assert.equal(parseSpokenNumber('eight hundred fifty'), 850);
  assert.equal(parseSpokenNumber('do sau pachas'), 250);
  assert.equal(parseSpokenNumber('5 hazar'), 5000);
  assert.equal(parseSpokenNumber('dedh sau'), 150);

  // Explicit Urdu and English prompt examples
  assert.equal(parseSpokenNumber('پچیس'), 25);
  assert.equal(parseSpokenNumber('ایک سو پچاس'), 150);
  assert.equal(parseSpokenNumber('دو ہزار پانچ سو'), 2500);
  assert.equal(parseSpokenNumber('تین ہزار روپے'), 3000);
  assert.equal(parseSpokenNumber('پچاس عدد'), 50);

  assert.equal(parseSpokenNumber('Twenty five'), 25);
  assert.equal(parseSpokenNumber('One hundred fifty'), 150);
  assert.equal(parseSpokenNumber('Two thousand five hundred'), 2500);
  assert.equal(parseSpokenNumber('Three thousand rupees'), 3000);

  // Mixed Urdu-English, decimals, and fractional idioms
  assert.equal(parseSpokenNumber('2 ہزار 500 روپے'), 2500);
  assert.equal(parseSpokenNumber('2.5 ہزار'), 2500);
  assert.equal(parseSpokenNumber('ساڑھے تین ہزار'), 3500);
  assert.equal(parseSpokenNumber('۱۲.۵ فیصد'), 12.5);
  assert.equal(parseSpokenNumber('pachhattar'), 75);
  assert.equal(parseSpokenNumber('پچہتر'), 75);

  // Navigation/stop commands are never converted into numbers
  assert.equal(parseSpokenNumber('next'), null);
  assert.equal(parseSpokenNumber('اگلا'), null);
  assert.equal(parseSpokenNumber('stop'), null);
  assert.equal(parseSpokenNumber('بند'), null);

  assert.equal(formatVoiceValueForField('barah', 'number'), '12');
  assert.equal(formatVoiceValueForField('تین ہزار روپے', 'number'), '3000');
  assert.equal(formatVoiceValueForField('not a number', 'number'), '');
  assert.equal(formatVoiceValueForField('Next', 'number'), '');
});

test('parseSpokenCode converts spoken numbers in SKUs and text mode protects non-numeric text fields', () => {
  assert.equal(parseSpokenCode('YH one zero one'), 'YH-101');
  assert.equal(parseSpokenCode('YH پچیس'), 'YH-25');
  assert.equal(formatVoiceValueForField('YH بارہ', 'sku'), 'YH-12');

  // Text fields must preserve Urdu/English words cleanly without numeric rewriting
  assert.equal(formatVoiceValueForField('Ali Hardware پچیس', 'text'), 'Ali Hardware پچیس');
  assert.equal(formatVoiceValueForField('Twenty five star traders', 'text'), 'Twenty five star traders');
  assert.equal(formatVoiceValueForField('دروازہ ہینڈل تین انچ', 'text'), 'دروازہ ہینڈل تین انچ');
});

test('parseSpokenPhone outputs digits only and preserves leading zeroes for Urdu and English speech', () => {
  assert.equal(parseSpokenPhone('0300 1234567'), '03001234567');
  assert.equal(parseSpokenPhone('0300-1234567'), '03001234567');
  assert.equal(parseSpokenPhone('zero three zero zero one two three four five six seven'), '03001234567');
  assert.equal(parseSpokenPhone('۰۳۰۰۱۲۳۴۵۶۷'), '03001234567');
  assert.equal(
    parseSpokenPhone('صفر تین صفر صفر ایک دو تین چار پانچ چھ سات'),
    '03001234567'
  );
  assert.equal(parseSpokenPhone('zero three double two five six seven eight nine zero one'), '03225678901');
  assert.equal(parseSpokenPhone('صفر تین اکیس پانچ چھ سات آٹھ نو صفر ایک'), '03215678901');
  assert.equal(formatVoiceValueForField('زیرو تین صفر صفر ۱۲۳۴۵۶۷', 'phone'), '03001234567');
});

test('matchPartyByVoice & matchProductByVoice match Urdu, English, and SKU aliases', () => {
  const parties: Party[] = [
    {
      partyId: 'p1',
      hubId: 'yahya_main',
      name: 'Ali Hardware Store',
      urduName: 'علی ہارڈویئر',
      type: 'customer',
      phone: '0300-1112223',
      city: 'Lahore',
      openingBalance: 0,
      currentBalance: 0,
      creditLimit: 50000,
      createdBy: 'u1',
    },
    {
      partyId: 'p2',
      hubId: 'yahya_main',
      name: 'Bilal Traders',
      urduName: 'بلال ٹریڈرز',
      type: 'both',
      phone: '0321-9998887',
      city: 'Gujranwala',
      openingBalance: 0,
      currentBalance: 0,
      creditLimit: 100000,
      createdBy: 'u1',
    },
  ];

  assert.equal(matchPartyByVoice('Ali Hardware', parties)?.partyId, 'p1');
  assert.equal(matchPartyByVoice('علی ہارڈویئر', parties)?.partyId, 'p1');
  assert.equal(matchPartyByVoice('Bilal Trader', parties)?.partyId, 'p2');
  assert.equal(matchPartyByVoice('unknown zzz qqq', parties), null);

  const products: Product[] = [
    {
      productId: 'pr1',
      hubId: 'yahya_main',
      sku: 'YH-101',
      name: 'Solid Brass Door Handle',
      urduAlias: 'پیتل ہینڈل peetal handle [SIZE:8"][COLOR:Brass]',
      category: 'Door Locks & Handles',
      unit: 'pcs',
      primaryVendorId: 'p2',
      salePrice: 850,
      stockQty: 50,
      reorderLevel: 10,
      createdBy: 'u1',
    },
    {
      productId: 'pr2',
      hubId: 'yahya_main',
      sku: 'YH-205',
      name: '12mm Curtain Bracket',
      urduAlias: 'پردہ بریکٹ parda bracket',
      category: 'Curtain Hardware',
      unit: 'box',
      primaryVendorId: 'p2',
      salePrice: 450,
      stockQty: 20,
      reorderLevel: 5,
      createdBy: 'u1',
    },
  ];

  assert.equal(matchProductByVoice('yh 101', products)?.productId, 'pr1');
  assert.equal(matchProductByVoice('peetal handle', products)?.productId, 'pr1');
  assert.equal(matchProductByVoice('پیتل ہینڈل', products)?.productId, 'pr1');
  assert.equal(matchProductByVoice('curtain brackets', products)?.productId, 'pr2');
});

test('getNextSequentialTarget advances cleanly through invoice fields without submitting', () => {
  let step = getNextSequentialTarget({ step: 'party', rowIndex: 0 }, 1);
  assert.deepEqual(step, { step: 'item', rowIndex: 0 });

  step = getNextSequentialTarget(step, 1);
  assert.deepEqual(step, { step: 'qty', rowIndex: 0 });

  step = getNextSequentialTarget(step, 1);
  assert.deepEqual(step, { step: 'rate', rowIndex: 0 });

  step = getNextSequentialTarget(step, 1);
  assert.deepEqual(step, { step: 'discount', rowIndex: 0 });

  step = getNextSequentialTarget(step, 1);
  assert.deepEqual(step, { step: 'amountPaid', rowIndex: 0 });

  step = getNextSequentialTarget(step, 1);
  assert.deepEqual(step, { step: 'notes', rowIndex: 0 });

  // Multi-row rate advances to next existing row's item
  assert.deepEqual(getNextSequentialTarget({ step: 'rate', rowIndex: 0 }, 2), {
    step: 'item',
    rowIndex: 1,
  });
});

function createMockSpeechFactory() {
  const created: Array<{
    instance: SpeechRecognitionInstance;
    started: boolean;
    aborted: boolean;
    stopped: boolean;
  }> = [];

  const factory = () => {
    const recState = {
      started: false,
      aborted: false,
      stopped: false,
      instance: null as unknown as SpeechRecognitionInstance,
    };
    const rec: SpeechRecognitionInstance = {
      lang: 'ur-PK',
      continuous: false,
      interimResults: true,
      onresult: null,
      onerror: null,
      onend: null,
      start: () => {
        recState.started = true;
      },
      stop: () => {
        recState.stopped = true;
      },
      abort: () => {
        recState.aborted = true;
      },
    };
    recState.instance = rec;
    created.push(recState);
    return rec;
  };

  return { created, factory };
}

test('VoiceCoordinator enforces a single active SpeechRecognition instance across fields', () => {
  const { created, factory } = createMockSpeechFactory();
  const coordinator = new VoiceCoordinator(factory);

  let fieldAStopped = false;
  let fieldBResult = '';

  coordinator.start({
    fieldId: 'field-a',
    lang: 'ur-PK',
    mode: 'single',
    onFinal: () => {},
    onStop: () => {
      fieldAStopped = true;
    },
  });

  assert.equal(coordinator.getActiveFieldId(), 'field-a');
  assert.equal(created.length, 1);
  assert.equal(created[0].started, true);

  // Starting field B must abort field A cleanly and trigger its onStop
  coordinator.start({
    fieldId: 'field-b',
    lang: 'en-PK',
    mode: 'single',
    onFinal: (val) => {
      fieldBResult = val;
    },
  });

  assert.equal(fieldAStopped, true);
  assert.equal(created[0].aborted, true);
  assert.equal(coordinator.getActiveFieldId(), 'field-b');
  assert.equal(created.length, 2);

  // Simulate speech result on field B
  created[1].instance.onresult?.({
    results: [
      {
        isFinal: true,
        length: 1,
        0: { transcript: 'Brass Handle' },
      },
    ],
  });

  assert.equal(fieldBResult, 'Brass Handle');
  assert.equal(coordinator.getActiveFieldId(), null);
});

test('VoiceCoordinator keepAlive accumulates multi-pause phrases across unexpected onend restarts', async () => {
  const { created, factory } = createMockSpeechFactory();
  const coordinator = new VoiceCoordinator(factory);

  const finals: string[] = [];
  let stopped = false;

  coordinator.start({
    fieldId: 'rate-field',
    lang: 'ur-PK',
    mode: 'single',
    keepAlive: true,
    emitFinalMode: 'incremental',
    maxSilentRestarts: 3,
    maxIdleMs: 10_000,
    onFinal: (val) => finals.push(val),
    onStop: () => {
      stopped = true;
    },
  });

  assert.equal(created.length, 1);
  assert.equal(created[0].instance.continuous, true);

  // User speaks first chunk then pauses
  created[0].instance.onresult?.({
    results: [{ isFinal: true, length: 1, 0: { transcript: 'دو ہزار' } }],
  });
  assert.equal(finals.at(-1), 'دو ہزار');
  assert.equal(coordinator.getActiveFieldId(), 'rate-field');

  // Browser triggers no-speech & unexpected onend during pause; coordinator should restart seamlessly
  created[0].instance.onerror?.({ error: 'no-speech' });
  created[0].instance.onend?.();
  assert.equal(stopped, false);

  await new Promise((r) => setTimeout(r, 150));
  assert.equal(created.length, 2);
  assert.equal(created[1].started, true);

  // User continues speaking second chunk after pause
  created[1].instance.onresult?.({
    results: [{ isFinal: false, length: 1, 0: { transcript: 'پانچ سو روپے' } }],
  });

  // Pressing Stop flushes interim chunk cleanly into accumulated phrase
  coordinator.stop('rate-field');
  assert.equal(stopped, true);
  assert.equal(finals.at(-1), 'دو ہزار پانچ سو روپے');
  assert.equal(parseSpokenNumber(finals.at(-1)!), 2500);
});

test('VoiceCoordinator keepAlive bounds silent restarts without infinite loops and stops on permission errors', async () => {
  const { created, factory } = createMockSpeechFactory();
  const coordinator = new VoiceCoordinator(factory);

  let timeoutMsg = '';
  let stoppedCount = 0;

  coordinator.start({
    fieldId: 'qty-field',
    lang: 'ur-PK',
    mode: 'single',
    keepAlive: true,
    maxSilentRestarts: 2,
    maxTotalRestarts: 5,
    maxIdleMs: 10_000,
    onFinal: () => {},
    onSilenceTimeout: (msg) => {
      timeoutMsg = msg;
    },
    onStop: () => {
      stoppedCount++;
    },
  });

  // 1st silent onend -> restart #1 allowed
  created[0].instance.onend?.();
  await new Promise((r) => setTimeout(r, 150));
  assert.equal(created.length, 2);

  // 2nd silent onend -> restart #2 allowed
  created[1].instance.onend?.();
  await new Promise((r) => setTimeout(r, 150));
  assert.equal(created.length, 3);

  // 3rd silent onend exceeds maxSilentRestarts=2 -> stops cleanly without another instance
  created[2].instance.onend?.();
  await new Promise((r) => setTimeout(r, 150));
  assert.equal(created.length, 3);
  assert.equal(stoppedCount, 1);
  assert.match(timeoutMsg, /silence/i);
  assert.equal(coordinator.getActiveFieldId(), null);

  // Permission denial ('not-allowed') must fail gracefully and never restart
  let errorCode = '';
  coordinator.start({
    fieldId: 'notes-field',
    lang: 'en-PK',
    mode: 'single',
    keepAlive: true,
    onFinal: () => {},
    onError: (_msg, raw) => {
      errorCode = raw;
    },
  });
  created[3].instance.onerror?.({ error: 'not-allowed' });
  assert.equal(errorCode, 'not-allowed');
  assert.equal(coordinator.getActiveFieldId(), null);
  await new Promise((r) => setTimeout(r, 150));
  assert.equal(created.length, 4);

  // Unsupported browser factory returning null handles error gracefully
  const unsupportedCoordinator = new VoiceCoordinator(() => null);
  let unsupportedErr = '';
  const startedOk = unsupportedCoordinator.start({
    fieldId: 'x',
    lang: 'ur-PK',
    mode: 'single',
    keepAlive: true,
    onFinal: () => {},
    onError: (_msg, raw) => {
      unsupportedErr = raw;
    },
  });
  assert.equal(startedOk, false);
  assert.equal(unsupportedErr, 'unsupported');
});

test('Dedicated mobile parser handles Urdu, English, mixed digits, repeated digits, +92, and leading zeroes', () => {
  // Leading zero and pure English digit sequence
  assert.equal(
    parseSpokenMobileDigits('zero three zero zero one two three four five six seven'),
    '03001234567'
  );
  // Pure Urdu digit words
  assert.equal(
    parseSpokenMobileDigits('صفر تین صفر صفر ایک دو تین چار پانچ چھ سات'),
    '03001234567'
  );
  // Mixed Urdu script, Roman Urdu, English digits, and Urdu/English numerals
  assert.equal(
    parseSpokenMobileDigits('صفر three zero صفر 1 دو تین four 5 چھ سات'),
    '03001234567'
  );
  // Numbers containing repeated digits (adjacent identical digits & double/ڈبل)
  assert.equal(
    parseSpokenMobileDigits('zero three zero zero four five four five six seven eight'),
    '03004545678'
  );
  assert.equal(
    parseSpokenMobileDigits('صفر تین ڈبل دو ڈبل پانچ چھ سات آٹھ نو صفر'),
    '03225567890'
  );
  // Country code +92 and 92 spoken formats
  assert.equal(
    parseSpokenMobileDigits('plus nine two three zero zero one two three four five six seven'),
    '+923001234567'
  );
  assert.equal(
    parseSpokenMobileDigits('پلس نو دو تین صفر صفر ایک دو تین چار پانچ چھ سات'),
    '+923001234567'
  );
  assert.equal(
    parseSpokenMobileDigits('nine two three zero zero one two three four five six seven'),
    '923001234567'
  );
  // Urdu script numerals ۰-۹
  assert.equal(parseSpokenPhone('۰۳۲۱۴۵۴۵۶۷۸'), '03214545678');
  // Never uses quantity math scales
  assert.notEqual(parseSpokenMobileDigits('zero three hundred'), '300');
});

test('selectBestMobileAlternative & appendMobileChunkSafe pick cleanest digit alternative and combine chunks', () => {
  const picked = selectBestMobileAlternative([
    'there are three hundred',
    'zero three zero zero',
  ]);
  assert.equal(picked.digits, '0300');
  assert.equal(picked.uncertain, false);

  // Chunked groups combine without losing leading zeroes or duplicating '+'
  let combined = appendMobileChunkSafe('', '0300');
  combined = appendMobileChunkSafe(combined, '123');
  combined = appendMobileChunkSafe(combined, '4567');
  assert.equal(combined, '03001234567');

  assert.equal(appendMobileChunkSafe('+92300', '+1234567'), '+923001234567');
});

test('VoiceCoordinator mode="phone" combines 3-4 digit groups across pauses, restarts, and deduplicates events', async () => {
  const { created, factory } = createMockSpeechFactory();
  const coordinator = new VoiceCoordinator(factory);

  const interimSnapshots: string[] = [];
  const finalSnapshots: string[] = [];
  let stopCount = 0;

  coordinator.start({
    fieldId: 'inv-customer-mobile',
    lang: 'ur-PK',
    mode: 'phone',
    keepAlive: true,
    maxSilentRestarts: 4,
    maxIdleMs: 10_000,
    onInterim: (digits) => interimSnapshots.push(digits),
    onFinal: (digits) => finalSnapshots.push(digits),
    onStop: () => {
      stopCount++;
    },
  });

  assert.equal(created.length, 1);
  assert.equal(created[0].instance.continuous, true);
  assert.equal(created[0].instance.maxAlternatives, 5);

  // Group 1 with multiple alternatives ("0300" wins over noisy text)
  created[0].instance.onresult?.({
    resultIndex: 0,
    results: [
      {
        isFinal: true,
        length: 2,
        0: { transcript: 'oh three zero' },
        1: { transcript: 'zero three zero zero' },
      },
    ],
  });
  assert.equal(finalSnapshots.at(-1), '0300');

  // Duplicate speech event for the SAME final resultIndex=0 must NOT duplicate digits
  created[0].instance.onresult?.({
    resultIndex: 0,
    results: [
      {
        isFinal: true,
        length: 1,
        0: { transcript: 'zero three zero zero' },
      },
    ],
  });
  assert.equal(finalSnapshots.at(-1), '0300');

  // Group 2 arrives as interim while browser restarts unexpectedly on pause
  created[0].instance.onresult?.({
    resultIndex: 1,
    results: [
      {
        isFinal: true,
        length: 1,
        0: { transcript: 'zero three zero zero' },
      },
      {
        isFinal: false,
        length: 1,
        0: { transcript: 'one two three' },
      },
    ],
  });
  assert.equal(interimSnapshots.at(-1), '0300123');

  // Browser unexpectedly ends recognition before Group 2 was finalized
  created[0].instance.onend?.();
  // Interim digits from Group 2 must be preserved automatically on restart, not discarded!
  assert.equal(finalSnapshots.at(-1), '0300123');

  await new Promise((r) => setTimeout(r, 150));
  assert.equal(created.length, 2);
  assert.equal(created[1].started, true);

  // Shorter transient/interim event must never erase "0300123"
  created[1].instance.onresult?.({
    resultIndex: 0,
    results: [{ isFinal: false, length: 1, 0: { transcript: 'four' } }],
  });
  assert.equal(interimSnapshots.at(-1), '03001234');

  // Group 3 spoken with Urdu digits + Stop command ("پانچ چھ سات بند")
  created[1].instance.onresult?.({
    resultIndex: 0,
    results: [
      {
        isFinal: true,
        length: 1,
        0: { transcript: 'پانچ چھ سات بند' },
      },
    ],
  });

  assert.equal(finalSnapshots.at(-1), '0300123567');
  assert.equal(stopCount, 1);

  // Continuing recording with initialDigits='0300123' + speaking 'four five six seven' combines into '03001234567'
  const continuedFinals: string[] = [];
  coordinator.start({
    fieldId: 'inv-customer-mobile',
    lang: 'ur-PK',
    mode: 'phone',
    initialDigits: '0300123',
    keepAlive: true,
    onFinal: (digits) => continuedFinals.push(digits),
  });
  created[2].instance.onresult?.({
    resultIndex: 0,
    results: [{ isFinal: true, length: 1, 0: { transcript: 'four five six seven' } }],
  });
  assert.equal(continuedFinals.at(-1), '03001234567');
  coordinator.stop('inv-customer-mobile');
});

test('Pakistani & international mobile validation, readable formatting, and edit-to-confirm workflow', () => {
  // Supported Pakistani formats normalize consistently for search while readable format groups cleanly
  assert.equal(normalizeMobileNumber('03001234567'), '03001234567');
  assert.equal(normalizeMobileNumber('+923001234567'), '03001234567');
  assert.equal(normalizeMobileNumber('923001234567'), '03001234567');
  assert.equal(formatSpokenDigitsReadable('03001234567'), '0300 1234567');
  assert.equal(formatSpokenDigitsReadable('+923001234567'), '+92 300 1234567');

  // Incomplete voice capture triggers explicit length warning instead of silent acceptance
  const incompleteCheck = validateMobileNumber('030012345');
  assert.equal(incompleteCheck.isValid, false);
  assert.equal(incompleteCheck.digitCount, 9);
  assert.match(incompleteCheck.warning || '', /9 of 11 digits/i);

  // Extra digit starting with 03 triggers explicit length warning
  const tooLongCheck = validateMobileNumber('030012345678');
  assert.equal(tooLongCheck.isValid, false);
  assert.match(tooLongCheck.warning || '', /12 digits/i);

  // User edits missing digits ("030012345" -> "03001234567") and confirms cleanly
  const editedValid = validateMobileNumber('03001234567');
  assert.equal(editedValid.isValid, true);
  assert.equal(editedValid.kind, 'pk_mobile');
  assert.equal(editedValid.normalized, '03001234567');
  assert.equal(editedValid.warning, null);

  // +923001234567 and 923001234567 validate cleanly without digit loss or duplication
  const plus92Check = validateMobileNumber('+923001234567');
  assert.equal(plus92Check.isValid, true);
  assert.equal(plus92Check.normalized, '03001234567');

  const raw92Check = validateMobileNumber('923001234567');
  assert.equal(raw92Check.isValid, true);
  assert.equal(raw92Check.normalized, '03001234567');

  // Valid international number is NOT rejected
  const intlCheck = validateMobileNumber('+971501234567');
  assert.equal(intlCheck.isValid, true);
  assert.equal(intlCheck.kind, 'international');
  assert.equal(intlCheck.normalized, '+971501234567');
});


