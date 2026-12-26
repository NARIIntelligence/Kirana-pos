/**
 * Pure GS1 / EAN / UPC barcode validation utilities.
 * Used both server-side (after zxing-wasm decoding) and client-side.
 */

export function computeGtinCheckDigit(payloadWithoutCheckDigit: string): number | null {
  if (!/^\d+$/.test(payloadWithoutCheckDigit)) return null;
  const len = payloadWithoutCheckDigit.length;
  if (len !== 7 && len !== 11 && len !== 12 && len !== 13) return null;

  let sum = 0;
  // GS1 weights from right-to-left (excluding check digit): 3, 1, 3, 1, ...
  for (let i = 0; i < len; i++) {
    const digit = Number(payloadWithoutCheckDigit[len - 1 - i]);
    sum += digit * (i % 2 === 0 ? 3 : 1);
  }
  return (10 - (sum % 10)) % 10;
}

export function validateGtinCheckDigit(raw: string): boolean {
  const digits = String(raw ?? '').trim();
  if (!/^\d+$/.test(digits)) return false;
  if (digits.length !== 8 && digits.length !== 12 && digits.length !== 13 && digits.length !== 14) {
    return false;
  }
  const expected = computeGtinCheckDigit(digits.slice(0, -1));
  if (expected === null) return false;
  return Number(digits[digits.length - 1]) === expected;
}

/**
 * Expands an 8-digit UPC-E barcode (number system 0 or 1 + 6 digits + check digit)
 * into a 12-digit UPC-A barcode and validates its check digit.
 */
export function expandUpcEToUpcA(upceRaw: string): string | null {
  const upce = String(upceRaw ?? '').trim();
  if (!/^\d{8}$/.test(upce)) return null;

  const ns = upce[0];
  if (ns !== '0' && ns !== '1') return null;

  const d1 = upce[1];
  const d2 = upce[2];
  const d3 = upce[3];
  const d4 = upce[4];
  const d5 = upce[5];
  const d6 = upce[6];
  const check = upce[7];

  let manufacturer: string;
  let item: string;

  if (d6 === '0' || d6 === '1' || d6 === '2') {
    manufacturer = `${d1}${d2}${d6}00`;
    item = `00${d3}${d4}${d5}`;
  } else if (d6 === '3') {
    manufacturer = `${d1}${d2}${d3}00`;
    item = `000${d4}${d5}`;
  } else if (d6 === '4') {
    manufacturer = `${d1}${d2}${d3}${d4}0`;
    item = `0000${d5}`;
  } else {
    manufacturer = `${d1}${d2}${d3}${d4}${d5}`;
    item = `0000${d6}`;
  }

  const upca = `${ns}${manufacturer}${item}${check}`;
  return validateGtinCheckDigit(upca) ? upca : null;
}

export function normalizeDecodedBarcode(raw: string, formatHint?: string): string | null {
  const cleaned = String(raw ?? '').trim();
  if (!/^\d+$/.test(cleaned)) return null;

  const normalizedHint = String(formatHint ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');

  if (cleaned.length === 8) {
    if (normalizedHint === 'UPCE') {
      return expandUpcEToUpcA(cleaned) ? cleaned : null;
    }
    if (normalizedHint === 'EAN8') {
      return validateGtinCheckDigit(cleaned) ? cleaned : null;
    }
    // Without explicit format hint, accept valid EAN-8 first, then valid UPC-E
    if (validateGtinCheckDigit(cleaned)) return cleaned;
    if (expandUpcEToUpcA(cleaned)) return cleaned;
    return null;
  }

  if (cleaned.length === 12 || cleaned.length === 13 || cleaned.length === 14) {
    return validateGtinCheckDigit(cleaned) ? cleaned : null;
  }

  return null;
}

export function isRetailGtinBarcode(raw: string): boolean {
  return normalizeDecodedBarcode(raw) !== null;
}

function isLikelyPhoneOrTollFree(digits: string): boolean {
  if (digits.startsWith('1800') || digits.startsWith('1860')) return true;
  if (digits.length === 10 && /^[6-9]/.test(digits)) return true;
  if (digits.length === 12 && digits.startsWith('91') && /^[6-9]/.test(digits.slice(2))) {
    // Only skip 91+10-digit mobile if it doesn't pass GTIN check — caller already validates GTIN
    return false;
  }
  return false;
}

function scoreOcrCandidate(code: string): number {
  if (code.length === 13 && code.startsWith('890')) return 0; // GS1 India EAN-13
  if (code.length === 13) return 1; // Other valid EAN-13
  if (code.length === 12) return 2; // Valid UPC-A
  if (code.length === 8) return 3; // Valid EAN-8
  return 99;
}

/**
 * Extracts mathematically valid EAN-13, UPC-A, and EAN-8 barcode candidates
 * from raw Tesseract OCR output.
 * - Handles spaced barcode prints such as "8 901262 200028" or "890 1262 200028".
 * - Strictly rejects any contiguous/spaced digit run of length >= 14 (e.g. FSSAI licenses).
 * - Rejects 10-digit phone numbers, 1800/1860 toll-free numbers, and 6-digit pincodes.
 * - Returns up to 3 unique valid candidates sorted by priority:
 *   890* EAN-13 -> other EAN-13 -> UPC-A -> EAN-8.
 */
export function extractOcrBarcodeCandidates(rawText: string, maxResults = 3): string[] {
  const text = String(rawText ?? '');
  if (!text.trim()) return [];

  const candidates = new Set<string>();
  // Split into lines so unrelated numbers on separate lines never glue together.
  const lines = text.split(/[\r\n]+/);

  const inspectToken = (token: string) => {
    const compact = token.replace(/[\s-]+/g, '');
    if (!/^\d+$/.test(compact)) return;

    // Strictly reject 14+ digit runs (e.g. 14-digit FSSAI license numbers, batch codes)
    if (compact.length >= 14) return;
    // Reject short values, 6-digit pincodes, 10-digit phones, toll-free prefixes
    if (compact.length !== 13 && compact.length !== 12 && compact.length !== 8) return;
    if (isLikelyPhoneOrTollFree(compact)) return;

    if (compact.length === 8) {
      // Strictly validate EAN-8 check digit for OCR (avoid false UPC-E noise)
      if (validateGtinCheckDigit(compact)) {
        candidates.add(compact);
      }
      return;
    }

    if (validateGtinCheckDigit(compact)) {
      candidates.add(compact);
    }
  };

  for (const line of lines) {
    // 1. Match full numeric runs separated only by single spaces or hyphens
    //    (e.g., "8 901262 200028", "890 1262 200028", "8901262200028").
    const runRegex = /(?<!\d)\d+(?:[ \t-]+\d+)*(?!\d)/g;
    let match: RegExpExecArray | null;
    while ((match = runRegex.exec(line)) !== null) {
      const fullRun = match[0];
      const fullDigits = fullRun.replace(/[\s-]+/g, '');

      // If the entire run is 14+ digits (like a spaced FSSAI number "10014 02100 1010"),
      // reject the entire run so no 13-digit substring leaks out.
      if (fullDigits.length >= 14) {
        continue;
      }

      inspectToken(fullRun);

      // Also check grouped sub-tokens within a line if spaces separate distinct numbers
      // (e.g., OCR reads "500 8 901262 200028" where weight "500" preceded the barcode)
      const parts = fullRun.split(/[ \t]+/).filter(Boolean);
      if (parts.length >= 2) {
        for (let start = 0; start < parts.length; start++) {
          let acc = '';
          for (let end = start; end < parts.length; end++) {
            acc += parts[end].replace(/-/g, '');
            if (acc.length > 13) break;
            if (acc.length === 13 || acc.length === 12 || acc.length === 8) {
              // Ensure adjacent parts aren't just splitting a 14+ digit license number:
              // Only allow if combined fullDigits itself isn't >=14 (already guaranteed above)
              // and avoid stripping a single leading/trailing digit from an unspaced number
              inspectToken(acc);
            }
          }
        }
      }
    }
  }

  return Array.from(candidates)
    .sort((a, b) => scoreOcrCandidate(a) - scoreOcrCandidate(b) || a.localeCompare(b))
    .slice(0, Math.max(1, maxResults));
}

