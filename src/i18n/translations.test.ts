import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SUPPORTED_LANGUAGES,
  interpolateTranslation,
  isAppLanguage,
  resolveInitialLanguage,
  translate,
  translations,
  type TranslationKey,
} from './translations';

function extractPlaceholders(text: string): string[] {
  const matches = text.match(/\{(\w+)\}/g) ?? [];
  return Array.from(new Set(matches)).sort();
}

test('all 3 languages (en, hi, hinglish) have identical keys, non-empty strings, and matching placeholders', () => {
  const enKeys = Object.keys(translations.en).sort() as TranslationKey[];
  assert.ok(enKeys.length > 150, `Expected comprehensive translation dictionary, got ${enKeys.length}`);

  for (const lang of SUPPORTED_LANGUAGES) {
    const langKeys = Object.keys(translations[lang]).sort();
    assert.deepEqual(langKeys, enKeys, `Key mismatch for language "${lang}"`);

    for (const key of enKeys) {
      const value = translations[lang][key];
      assert.equal(typeof value, 'string', `Expected string for ${lang}.${key}`);
      assert.ok(value.trim().length > 0, `Empty translation value for ${lang}.${key}`);

      const enPlaceholders = extractPlaceholders(translations.en[key]);
      const langPlaceholders = extractPlaceholders(value);
      assert.deepEqual(
        langPlaceholders,
        enPlaceholders,
        `Placeholder mismatch for ${lang}.${key}: expected ${enPlaceholders.join(', ')}, got ${langPlaceholders.join(', ')}`,
      );
    }
  }
});

test('Hindi dictionary contains Devanagari script for primary retail labels and landing copy', () => {
  const devanagariRe = /[\u0900-\u097F]/;
  const sampleKeys: TranslationKey[] = [
    'tabs.pos',
    'tabs.inventory',
    'tabs.loose',
    'tabs.wholesale',
    'tabs.salesBills',
    'pos.saveBill',
    'landing.hero.headline',
    'receipt.thankYou',
  ];
  for (const key of sampleKeys) {
    assert.ok(
      devanagariRe.test(translations.hi[key]),
      `Expected Devanagari characters in hi.${key}, got "${translations.hi[key]}"`,
    );
  }
});

test('translate and interpolateTranslation substitute parameters cleanly across languages', () => {
  assert.equal(
    translate('en', 'pos.billSaved', { billNo: 'INV-1001' }),
    'Bill INV-1001 saved',
  );
  assert.equal(
    translate('hi', 'pos.billSaved', { billNo: 'INV-1001' }),
    'बिल INV-1001 सेव हो गया',
  );
  assert.equal(
    translate('hinglish', 'pos.billSaved', { billNo: 'INV-1001' }),
    'Bill INV-1001 save ho gaya',
  );
  assert.equal(
    interpolateTranslation('Hello {name}, {missing} left', { name: 'Ramesh' }),
    'Hello Ramesh, {missing} left',
  );
});

test('isAppLanguage and resolveInitialLanguage prioritize URL ?lang over localStorage and safely default to en', () => {
  assert.equal(isAppLanguage('en'), true);
  assert.equal(isAppLanguage('hi'), true);
  assert.equal(isAppLanguage('hinglish'), true);
  assert.equal(isAppLanguage('fr'), false);
  assert.equal(isAppLanguage(null), false);

  assert.equal(resolveInitialLanguage('?lang=hi', 'en'), 'hi');
  assert.equal(resolveInitialLanguage('?foo=1&lang=hinglish', 'hi'), 'hinglish');
  assert.equal(resolveInitialLanguage('?lang=EN', 'hi'), 'en');
  assert.equal(resolveInitialLanguage('?lang=invalid', 'hi'), 'hi');
  assert.equal(resolveInitialLanguage('', 'hinglish'), 'hinglish');
  assert.equal(resolveInitialLanguage('', 'unsupported'), 'en');
  assert.equal(resolveInitialLanguage('', null), 'en');
});
