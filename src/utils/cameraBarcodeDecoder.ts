import { validateGtinCheckDigit } from './barcodeValidator';

export const DEFAULT_SCAN_COOLDOWN_MS = 1500;
export const ZXING_FALLBACK_INTERVAL_MS = 200;

export const NATIVE_BARCODE_FORMATS = [
  'ean_13',
  'ean_8',
  'upc_a',
  'upc_e',
  'code_128',
  'code_39',
  'itf',
  'qr_code',
] as const;

export const ZXING_BARCODE_FORMATS = [
  'EAN-13',
  'EAN-8',
  'UPC-A',
  'UPC-E',
  'Code128',
  'Code39',
  'ITF',
  'QRCode',
] as const;

export type ScannerEngine = 'native' | 'zxing-wasm';

export interface ValidatedScanResult {
  valid: boolean;
  code: string;
  format?: string;
  reason?: 'empty' | 'too_short' | 'invalid_check_digit' | 'unsupported_chars';
}

/**
 * Pure validator & normalizer for camera-decoded barcode strings.
 * - Rejects empty/control strings.
 * - For pure numeric 8/12/13-digit codes (EAN-8, UPC-A, EAN-13), verifies GS1 check digit
 *   via validateGtinCheckDigit to block blurry/curved misreads.
 * - Allows valid alphanumeric CODE_128 / CODE_39 custom shop barcodes (e.g. STORE-001).
 */
export function validateCameraBarcode(
  raw: string,
  formatHint?: string,
): ValidatedScanResult {
  const cleaned = String(raw ?? '')
    .replace(/[\u0000-\u001F\u007F]/g, '')
    .trim();

  if (!cleaned) {
    return { valid: false, code: '', reason: 'empty' };
  }

  // Strip accidental internal spaces inside pure numeric barcodes (e.g. "890 1262 200028")
  const compactNumeric = cleaned.replace(/\s+/g, '');
  const isPureDigits = /^\d+$/.test(compactNumeric);
  const hint = String(formatHint ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');

  if (isPureDigits) {
    if (compactNumeric.length < 4) {
      return { valid: false, code: compactNumeric, format: formatHint, reason: 'too_short' };
    }
    // Check-digit verification for EAN-8 / UPC-A / EAN-13
    // (Skip only when decoder explicitly confirms UPC-E, ITF, or QRCode)
    const skipGtinCheck = hint === 'upce' || hint === 'itf' || hint === 'qrcode';
    if (
      !skipGtinCheck &&
      (compactNumeric.length === 8 || compactNumeric.length === 12 || compactNumeric.length === 13)
    ) {
      if (!validateGtinCheckDigit(compactNumeric)) {
        return {
          valid: false,
          code: compactNumeric,
          format: formatHint,
          reason: 'invalid_check_digit',
        };
      }
    }
    return { valid: true, code: compactNumeric, format: formatHint };
  }

  // Allow alphanumeric custom shop codes (CODE_128 / CODE_39 / QR)
  if (cleaned.length < 3 || cleaned.length > 64) {
    return { valid: false, code: cleaned, format: formatHint, reason: 'too_short' };
  }
  if (!/^[A-Za-z0-9\-_./:]+$/.test(cleaned)) {
    return { valid: false, code: cleaned, format: formatHint, reason: 'unsupported_chars' };
  }

  return { valid: true, code: cleaned, format: formatHint };
}

/**
 * Per-barcode cooldown tracker so holding a single item in front of the lens
 * doesn't trigger rapid duplicate additions in continuous billing mode.
 */
export class BarcodeCooldownTracker {
  private readonly cooldownMs: number;
  private readonly lastSeen = new Map<string, number>();

  constructor(cooldownMs: number = DEFAULT_SCAN_COOLDOWN_MS) {
    this.cooldownMs = Math.max(0, cooldownMs);
  }

  shouldAccept(code: string, nowMs: number = Date.now()): boolean {
    const key = String(code ?? '').trim();
    if (!key) return false;
    const prev = this.lastSeen.get(key);
    if (prev !== undefined && nowMs - prev < this.cooldownMs) {
      return false;
    }
    this.lastSeen.set(key, nowMs);

    // Opportunistic prune so long billing sessions keep tiny memory usage
    if (this.lastSeen.size > 100) {
      for (const [k, ts] of this.lastSeen.entries()) {
        if (nowMs - ts >= this.cooldownMs * 2) {
          this.lastSeen.delete(k);
        }
      }
    }
    return true;
  }

  reset(): void {
    this.lastSeen.clear();
  }
}

// ---------------------------------------------------------------------------
// Browser Dual-Engine Local Decoder Helpers (Zero Cloud / Zero AI)
// ---------------------------------------------------------------------------

interface NativeBarcodeMatch {
  rawValue?: string;
  format?: string;
}

interface NativeBarcodeDetectorInstance {
  detect(source: ImageBitmapSource): Promise<NativeBarcodeMatch[]>;
}

type NativeBarcodeDetectorCtor = {
  new (options?: { formats?: readonly string[] }): NativeBarcodeDetectorInstance;
  getSupportedFormats?: () => Promise<string[]>;
};

function getNativeDetectorCtor(): NativeBarcodeDetectorCtor | null {
  if (typeof window === 'undefined') return null;
  const ctor = (window as unknown as { BarcodeDetector?: NativeBarcodeDetectorCtor })
    .BarcodeDetector;
  return typeof ctor === 'function' ? ctor : null;
}

export async function createNativeBarcodeDetector(): Promise<NativeBarcodeDetectorInstance | null> {
  const Ctor = getNativeDetectorCtor();
  if (!Ctor) return null;

  try {
    let formats: string[] = [...NATIVE_BARCODE_FORMATS];
    if (typeof Ctor.getSupportedFormats === 'function') {
      const supported: string[] = await Ctor.getSupportedFormats().catch(() => [] as string[]);
      if (supported.length > 0) {
        const filtered = NATIVE_BARCODE_FORMATS.filter((f) => supported.includes(f));
        if (filtered.length > 0) formats = [...filtered];
      }
    }
    return new Ctor({ formats });
  } catch {
    try {
      return new Ctor();
    } catch {
      return null;
    }
  }
}

type ZxingReaderModule = typeof import('zxing-wasm/reader');

let zxingModulePromise: Promise<ZxingReaderModule> | null = null;

async function loadZxingReader(): Promise<ZxingReaderModule> {
  if (!zxingModulePromise) {
    zxingModulePromise = (async () => {
      const [mod, wasmMod] = await Promise.all([
        import('zxing-wasm/reader'),
        import('zxing-wasm/reader/zxing_reader.wasm?url'),
      ]);
      const wasmUrl = wasmMod.default;
      mod.prepareZXingModule({
        overrides: {
          locateFile: (path: string, prefix: string) =>
            path.endsWith('.wasm') && typeof wasmUrl === 'string' ? wasmUrl : prefix + path,
        },
        fireImmediately: true,
      });
      return mod;
    })().catch((err) => {
      zxingModulePromise = null;
      throw err;
    });
  }
  return zxingModulePromise;
}

export async function warmupZxingFallback(): Promise<boolean> {
  try {
    await loadZxingReader();
    return true;
  } catch {
    return false;
  }
}

export async function decodeWithNativeDetector(
  detector: NativeBarcodeDetectorInstance,
  source: ImageBitmapSource,
): Promise<ValidatedScanResult | null> {
  try {
    const matches = await detector.detect(source);
    for (const m of matches) {
      const check = validateCameraBarcode(m.rawValue || '', m.format);
      if (check.valid) return check;
    }
  } catch {
    // Frame temporarily unreadable while video initializes or refocuses
  }
  return null;
}

export async function decodeImageDataWithZxing(
  imageData: ImageData,
): Promise<ValidatedScanResult | null> {
  try {
    const zxing = await loadZxingReader();
    const results = await zxing.readBarcodes(imageData, {
      formats: [...ZXING_BARCODE_FORMATS],
      tryHarder: true,
      tryRotate: true,
      maxNumberOfSymbols: 3,
    });
    for (const r of results) {
      const check = validateCameraBarcode(r.text || '', r.format);
      if (check.valid) return check;
    }
  } catch {
    // Ignore transient WASM decode frame error
  }
  return null;
}

export async function decodePhotoFileLocally(file: File): Promise<ValidatedScanResult | null> {
  // 1. Try native BarcodeDetector first when supported
  const native = await createNativeBarcodeDetector();
  const bitmap =
    typeof createImageBitmap === 'function' ? await createImageBitmap(file).catch(() => null) : null;

  if (native && bitmap) {
    try {
      const hit = await decodeWithNativeDetector(native, bitmap);
      if (hit) {
        bitmap.close();
        return hit;
      }
    } catch {
      // Fallback to zxing-wasm
    }
  }

  // 2. Fallback to local zxing-wasm reader (works on iOS Safari / Firefox / Desktop)
  try {
    const zxing = await loadZxingReader();
    const results = await zxing.readBarcodes(file, {
      formats: [...ZXING_BARCODE_FORMATS],
      tryHarder: true,
      tryRotate: true,
      maxNumberOfSymbols: 5,
    });
    for (const r of results) {
      const check = validateCameraBarcode(r.text || '', r.format);
      if (check.valid) return check;
    }
  } catch {
    // Try canvas ImageData path below
  } finally {
    bitmap?.close();
  }

  // 3. Final fallback: draw file onto canvas and scan ImageData (handles EXIF/unusual formats)
  if (typeof document !== 'undefined') {
    const url = URL.createObjectURL(file);
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('Invalid image'));
        el.src = url;
      });
      const maxDim = 1280;
      const scale = Math.min(1, maxDim / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
      const w = Math.max(1, Math.round((img.naturalWidth || 640) * scale));
      const h = Math.max(1, Math.round((img.naturalHeight || 480) * scale));
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (ctx) {
        ctx.drawImage(img, 0, 0, w, h);
        const data = ctx.getImageData(0, 0, w, h);
        return await decodeImageDataWithZxing(data);
      }
    } catch {
      return null;
    } finally {
      URL.revokeObjectURL(url);
    }
  }
  return null;
}

// Crisp short local confirmation beep via Web Audio API (no external audio files)
let sharedAudioCtx: AudioContext | null = null;

export function playLocalScanFeedback(kind: 'ok' | 'warn', muted: boolean): void {
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate(kind === 'ok' ? 60 : [40, 40, 40]);
    }
  } catch {
    // ignore vibration errors
  }

  if (muted || typeof window === 'undefined') return;

  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    if (!sharedAudioCtx || sharedAudioCtx.state === 'closed') {
      sharedAudioCtx = new AudioCtx();
    }
    if (sharedAudioCtx.state === 'suspended') {
      void sharedAudioCtx.resume();
    }
    const osc = sharedAudioCtx.createOscillator();
    const gain = sharedAudioCtx.createGain();
    osc.type = kind === 'ok' ? 'sine' : 'triangle';
    osc.frequency.setValueAtTime(kind === 'ok' ? 1040 : 320, sharedAudioCtx.currentTime);
    gain.gain.setValueAtTime(0.08, sharedAudioCtx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, sharedAudioCtx.currentTime + 0.09);
    osc.connect(gain);
    gain.connect(sharedAudioCtx.destination);
    osc.start();
    osc.stop(sharedAudioCtx.currentTime + 0.095);
  } catch {
    // ignore audio errors
  }
}
