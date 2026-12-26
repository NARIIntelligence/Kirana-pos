import dns from 'node:dns/promises';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import type { Worker } from 'tesseract.js';
import type { OcrBarcodeResult } from '../src/types/models.ts';
import {
  extractOcrBarcodeCandidates,
  normalizeDecodedBarcode,
} from '../src/utils/barcodeValidator.ts';
import { isSafeExternalHttpsUrl } from '../src/utils/blinkitNormalizer.ts';
import { KeyedTtlCache } from './ttlCache.ts';

const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const IMAGE_FETCH_TIMEOUT_MS = 4000;
const FAST_SCAN_MAX_IMAGES = 3;
const FAST_MAX_WIDTH = 1200;

const OCR_MAX_IMAGES = 2;
const OCR_MIN_WIDTH = 1000;
const OCR_MAX_WIDTH = 1400;
const OCR_ITEM_BUDGET_MS = 8000;
const MAX_OCR_WORKERS = 2;

const CACHE_TTL_MS = 10 * 60 * 1000;
const CACHE_MAX_ENTRIES = 500;

// Short-TTL caches (10 min, max 500 entries) keyed by image URL
const fastScanCache = new KeyedTtlCache<string | null>(CACHE_TTL_MS, CACHE_MAX_ENTRIES);
const ocrImageCache = new KeyedTtlCache<string[]>(CACHE_TTL_MS, CACHE_MAX_ENTRIES);

type SharpFactory = typeof import('sharp').default;
type TesseractModule = typeof import('tesseract.js');
type ZXingReaderModule = typeof import('zxing-wasm/reader');

let sharpFactoryPromise: Promise<SharpFactory> | null = null;
async function getSharp(): Promise<SharpFactory> {
  if (!sharpFactoryPromise) {
    sharpFactoryPromise = import('sharp').then((m) => m.default);
  }
  return sharpFactoryPromise;
}

let tesseractModulePromise: Promise<TesseractModule> | null = null;
async function getTesseract(): Promise<TesseractModule> {
  if (!tesseractModulePromise) {
    tesseractModulePromise = import('tesseract.js');
  }
  return tesseractModulePromise;
}

let zxingModulePromise: Promise<ZXingReaderModule> | null = null;
async function ensureZXingInitialized(): Promise<ZXingReaderModule> {
  if (!zxingModulePromise) {
    zxingModulePromise = (async () => {
      const zxing = await import('zxing-wasm/reader');
      const wasmPath = path.resolve(
        process.cwd(),
        'node_modules/zxing-wasm/dist/reader/zxing_reader.wasm',
      );
      const wasmBuffer = fs.readFileSync(wasmPath);
      const wasmBinary = wasmBuffer.buffer.slice(
        wasmBuffer.byteOffset,
        wasmBuffer.byteOffset + wasmBuffer.byteLength,
      );
      await zxing.prepareZXingModule({
        overrides: {
          wasmBinary,
        },
        fireImmediately: true,
      });
      return zxing;
    })().catch((err) => {
      zxingModulePromise = null;
      throw err;
    });
  }
  return zxingModulePromise;
}

// Reusable singleton Tesseract worker pool (lazily initialized, max 2 workers, never terminated per request)
const idleWorkers: Worker[] = [];
let createdWorkerCount = 0;
const workerWaiters: Array<(worker: Worker) => void> = [];

const OCR_BORDER_PX = 24;
const OCR_MIN_DIMENSION = 48;
const OCR_MAX_ASPECT_RATIO = 12;

async function createConfiguredWorker(): Promise<Worker> {
  const { createWorker, PSM } = await getTesseract();
  const worker = await createWorker('eng');
  await worker.setParameters({
    tessedit_char_whitelist: '0123456789 ',
    tessedit_pageseg_mode: PSM.SINGLE_BLOCK,
    user_defined_dpi: '300',
  });
  return worker;
}

async function acquireOcrWorker(): Promise<Worker> {
  const idle = idleWorkers.pop();
  if (idle) return idle;

  if (createdWorkerCount < MAX_OCR_WORKERS) {
    createdWorkerCount++;
    try {
      return await createConfiguredWorker();
    } catch (err) {
      createdWorkerCount--;
      throw err;
    }
  }

  return new Promise<Worker>((resolve) => {
    workerWaiters.push(resolve);
  });
}

function releaseOcrWorker(worker: Worker): void {
  const waiter = workerWaiters.shift();
  if (waiter) {
    waiter(worker);
    return;
  }
  idleWorkers.push(worker);
}

async function withOcrWorker<T>(task: (worker: Worker) => Promise<T>): Promise<T> {
  const worker = await acquireOcrWorker();
  try {
    return await task(worker);
  } finally {
    releaseOcrWorker(worker);
  }
}

function isPrivateIpAddress(ip: string): boolean {
  const normalized = ip.trim().toLowerCase();
  if (normalized.startsWith('::ffff:')) {
    return isPrivateIpAddress(normalized.slice(7));
  }
  const version = net.isIP(normalized);
  if (version === 4) {
    const parts = normalized.split('.').map(Number);
    const [a, b] = parts;
    if (a === 10 || a === 127 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 192 && b === 168) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a >= 224) return true;
    return false;
  }
  if (version === 6) {
    if (normalized === '::' || normalized === '::1') return true;
    if (normalized.startsWith('fc') || normalized.startsWith('fd') || normalized.startsWith('fe80')) {
      return true;
    }
    if (normalized.startsWith('ff')) return true;
    return false;
  }
  return true;
}

async function assertPublicSafeUrl(rawUrl: string): Promise<URL> {
  if (!isSafeExternalHttpsUrl(rawUrl)) {
    throw new Error('Blocked unsafe or non-HTTPS URL.');
  }
  const parsed = new URL(rawUrl);
  if (net.isIP(parsed.hostname)) {
    if (isPrivateIpAddress(parsed.hostname)) {
      throw new Error('Blocked private IP target.');
    }
    return parsed;
  }
  const records = await dns.lookup(parsed.hostname, { all: true });
  if (!records || records.length === 0) {
    throw new Error('Unable to resolve host.');
  }
  for (const record of records) {
    if (isPrivateIpAddress(record.address)) {
      throw new Error('Blocked hostname resolving to private/local address.');
    }
  }
  return parsed;
}

/**
 * SSRF-safe image downloader enforcing HTTPS, DNS public-IP resolution,
 * bounded size (8MB), and strict 4000ms timeout per image.
 */
export async function fetchPublicImageBuffer(rawUrl: string): Promise<Buffer | null> {
  let currentUrl = rawUrl;

  for (let hop = 0; hop <= 2; hop++) {
    try {
      await assertPublicSafeUrl(currentUrl);
      const res = await fetch(currentUrl, {
        method: 'GET',
        redirect: 'manual',
        signal: AbortSignal.timeout(IMAGE_FETCH_TIMEOUT_MS),
        headers: {
          Accept: 'image/*',
        },
      });

      if (res.status >= 300 && res.status < 400) {
        const location = res.headers.get('location');
        if (!location) return null;
        currentUrl = new URL(location, currentUrl).toString();
        continue;
      }

      if (!res.ok) return null;

      const contentType = (res.headers.get('content-type') || '').toLowerCase();
      if (contentType && !contentType.startsWith('image/') && !contentType.includes('octet-stream')) {
        return null;
      }

      const contentLength = Number(res.headers.get('content-length') || '0');
      if (Number.isFinite(contentLength) && contentLength > MAX_IMAGE_BYTES) {
        return null;
      }

      const arrBuf = await res.arrayBuffer();
      if (arrBuf.byteLength === 0 || arrBuf.byteLength > MAX_IMAGE_BYTES) {
        return null;
      }
      return Buffer.from(arrBuf);
    } catch {
      return null;
    }
  }

  return null;
}

async function scanWithZXing(imageBytes: Uint8Array): Promise<string | null> {
  try {
    const zxing = await ensureZXingInitialized();
    const results = await zxing.readBarcodes(imageBytes, {
      formats: ['EAN13', 'EAN8', 'UPCA', 'UPCE'],
      tryHarder: true,
      tryRotate: false,
      tryInvert: true,
      tryDownscale: true,
    });
    for (const hit of results) {
      const valid = normalizeDecodedBarcode(hit.text, hit.format);
      if (valid) return valid;
    }
  } catch {
    // Ignore decode failure on individual pass
  }
  return null;
}

/**
 * Fast zxing-wasm decode on a single image:
 * - Downscales oversized images to max 1200px width.
 * - Tries 0° first, then 90° rotated grayscale sharpened only if 0° misses.
 */
async function fastScanSingleImage(url: string, buffer: Buffer): Promise<string | null> {
  const cached = fastScanCache.get(url);
  if (cached !== undefined) return cached;

  const sharp = await getSharp();
  await ensureZXingInitialized();

  let baseBuffer: Buffer = buffer;
  try {
    const meta = await sharp(buffer).metadata();
    if ((meta.width ?? 0) > FAST_MAX_WIDTH) {
      baseBuffer = await sharp(buffer)
        .resize({ width: FAST_MAX_WIDTH, withoutEnlargement: true })
        .png()
        .toBuffer();
    }
  } catch {
    baseBuffer = buffer;
  }

  // Pass 1: 0° direct
  const directHit = await scanWithZXing(new Uint8Array(baseBuffer));
  if (directHit) {
    fastScanCache.set(url, directHit);
    return directHit;
  }

  // Pass 2: 90° rotated grayscale sharpened only if 0° misses
  try {
    const rotated90 = await sharp(baseBuffer)
      .rotate()
      .flatten({ background: { r: 255, g: 255, b: 255 } })
      .rotate(90)
      .grayscale()
      .normalize()
      .sharpen({ sigma: 1.2 })
      .png()
      .toBuffer();
    const rotatedHit = await scanWithZXing(new Uint8Array(rotated90));
    fastScanCache.set(url, rotatedHit);
    return rotatedHit;
  } catch {
    fastScanCache.set(url, null);
    return null;
  }
}

interface PreprocessedOcrImage {
  buffer: Buffer;
  width: number;
  height: number;
}

/**
 * Prepares an image safely for Tesseract/Leptonica OCR:
 * - Auto-orients EXIF, flattens alpha transparency onto pure white, then rotates by `angle`.
 * - Rejects tiny, extreme-aspect-ratio, or blank/low-variance images.
 * - Fits cleanly inside the 1000px–1400px band with grayscale + normalize + 3-channel RGB PNG.
 * - Adds a 24px white quiet-zone border & 300 DPI metadata to prevent Leptonica
 *   `boxClipToRectangle` / `pixScanForForeground` out-of-bounds box errors.
 */
async function preprocessForOcr(
  buffer: Buffer,
  angle: number,
): Promise<PreprocessedOcrImage | null> {
  const sharp = await getSharp();
  // Step 1: EXIF auto-orient + remove alpha transparency against solid white
  const oriented = await sharp(buffer)
    .rotate()
    .flatten({ background: { r: 255, g: 255, b: 255 } })
    .toBuffer({ resolveWithObject: true });

  // Step 2: Optional explicit rotation for curved/sideways barcodes
  const rotated =
    angle !== 0
      ? await sharp(oriented.data).rotate(angle).toBuffer({ resolveWithObject: true })
      : oriented;

  const { width, height } = rotated.info;
  if (width < OCR_MIN_DIMENSION || height < OCR_MIN_DIMENSION) {
    return null;
  }
  const aspectRatio = Math.max(width / height, height / width);
  if (!Number.isFinite(aspectRatio) || aspectRatio > OCR_MAX_ASPECT_RATIO) {
    return null;
  }

  // Step 3: Resize into safe OCR dimensions preserving aspect ratio
  let pipeline = sharp(rotated.data);
  if (width > OCR_MAX_WIDTH || height > OCR_MAX_WIDTH) {
    pipeline = pipeline.resize({
      width: OCR_MAX_WIDTH,
      height: OCR_MAX_WIDTH,
      fit: 'inside',
      withoutEnlargement: true,
    });
  } else if (width < OCR_MIN_WIDTH) {
    pipeline = pipeline.resize({
      width: OCR_MIN_WIDTH,
      height: OCR_MAX_WIDTH,
      fit: 'inside',
      withoutEnlargement: false,
    });
  }

  // Step 4: Normalize grayscale contrast and check image actually contains foreground detail
  const normalized = await pipeline
    .grayscale()
    .normalize()
    .toBuffer({ resolveWithObject: true });

  const stats = await sharp(normalized.data).stats();
  const luminanceStdDev = stats.channels[0]?.stdev ?? 0;
  if (!Number.isFinite(luminanceStdDev) || luminanceStdDev < 2.5) {
    return null;
  }

  // Step 5: Add solid white quiet-zone border + convert to opaque RGB PNG @ 300 DPI
  const finalImg = await sharp(normalized.data)
    .extend({
      top: OCR_BORDER_PX,
      bottom: OCR_BORDER_PX,
      left: OCR_BORDER_PX,
      right: OCR_BORDER_PX,
      background: { r: 255, g: 255, b: 255 },
    })
    .flatten({ background: { r: 255, g: 255, b: 255 } })
    .toColourspace('srgb')
    .withMetadata({ density: 300 })
    .png()
    .toBuffer({ resolveWithObject: true });

  if (finalImg.info.width < 80 || finalImg.info.height < 80) {
    return null;
  }

  return {
    buffer: finalImg.data,
    width: finalImg.info.width,
    height: finalImg.info.height,
  };
}

async function recognizeDigitsWithBudget(
  url: string,
  buffer: Buffer,
  deadlineMs: number,
): Promise<string[]> {
  const cached = ocrImageCache.get(url);
  if (cached !== undefined) return cached;

  const angles = [0, 90];
  const collected = new Set<string>();

  for (const angle of angles) {
    if (Date.now() >= deadlineMs) break;

    let prepared: PreprocessedOcrImage | null;
    try {
      prepared = await preprocessForOcr(buffer, angle);
    } catch {
      continue;
    }

    if (!prepared || Date.now() >= deadlineMs) continue;

    const safeRect = {
      left: 0,
      top: 0,
      width: prepared.width,
      height: prepared.height,
    };

    const { PSM } = await getTesseract();
    const candidates = await withOcrWorker(async (worker) => {
      if (Date.now() >= deadlineMs) return [] as string[];
      await worker.setParameters({
        tessedit_char_whitelist: '0123456789 ',
        tessedit_pageseg_mode: PSM.SINGLE_BLOCK,
        user_defined_dpi: '300',
      });
      const res6 = await worker.recognize(prepared.buffer, { rectangle: safeRect });
      let found = extractOcrBarcodeCandidates(res6.data?.text ?? '', 3);

      // Sparse text fallback only if budget still permits
      if (found.length === 0 && deadlineMs - Date.now() > 1200) {
        await worker.setParameters({
          tessedit_char_whitelist: '0123456789 ',
          tessedit_pageseg_mode: PSM.SPARSE_TEXT,
          user_defined_dpi: '300',
        });
        const res11 = await worker.recognize(prepared.buffer, { rectangle: safeRect });
        found = extractOcrBarcodeCandidates(res11.data?.text ?? '', 3);
      }
      return found;
    }).catch(() => [] as string[]);

    for (const c of candidates) {
      collected.add(c);
    }

    // Stop immediately on first check-digit-valid GS1 India (890*) EAN-13 hit
    if (candidates.some((c) => c.length === 13 && c.startsWith('890'))) {
      const top = extractOcrBarcodeCandidates(Array.from(collected).join('\n'), 3);
      ocrImageCache.set(url, top);
      return top;
    }
    if (collected.size > 0) {
      break;
    }
  }

  const finalList = extractOcrBarcodeCandidates(Array.from(collected).join('\n'), 3);
  ocrImageCache.set(url, finalList);
  return finalList;
}

/**
 * Picks up to `count` gallery images from the end (back-of-pack barcode photos appear last),
 * ordered last-to-first. Falls back to all available images if gallery <= count.
 */
function pickTailImagesLastFirst(imageUrls: string[], count: number): string[] {
  const unique: string[] = [];
  for (const raw of imageUrls) {
    const u = String(raw ?? '').trim();
    if (u && isSafeExternalHttpsUrl(u) && !unique.includes(u)) {
      unique.push(u);
    }
  }
  if (unique.length === 0) return [];
  return unique.slice(-count).reverse();
}

export type ExtractBarcodeMode = 'fast' | 'auto' | 'ocr';

/**
 * Optimized barcode extractor:
 * - `mode: 'fast'` (default for Enrich): ONLY `zxing-wasm` on last 3 images fetched in parallel (4s timeout),
 *   downscaled <=1200px, 0° then 90° grayscale. Typically < 1s per item.
 * - `mode: 'auto'`: Fast Pass first, then OCR fallback (max 2 images, 0°/90°, hard 8000ms budget).
 * - `mode: 'ocr'`: Fast cache/scan check + OCR on last 2 images with hard 8000ms budget.
 */
export async function extractBarcodeFromImages(
  imageUrls: string[],
  options?: { mode?: ExtractBarcodeMode; runOcr?: boolean },
): Promise<OcrBarcodeResult> {
  if (!Array.isArray(imageUrls) || imageUrls.length === 0) {
    return {
      decodedBarcode: null,
      barcodeImageUrl: null,
      barcodeMethod: 'none',
      ocrCandidates: [],
    };
  }

  const mode: ExtractBarcodeMode =
    options?.mode ?? (options?.runOcr === false ? 'fast' : 'auto');

  const scanTargets = pickTailImagesLastFirst(
    imageUrls,
    mode === 'ocr' ? OCR_MAX_IMAGES : FAST_SCAN_MAX_IMAGES,
  );

  if (scanTargets.length === 0) {
    return {
      decodedBarcode: null,
      barcodeImageUrl: null,
      barcodeMethod: 'none',
      ocrCandidates: [],
    };
  }

  // Fast cache check BEFORE downloading any bytes
  for (const url of scanTargets) {
    const cachedFast = fastScanCache.get(url);
    if (cachedFast) {
      return {
        decodedBarcode: cachedFast,
        barcodeImageUrl: url,
        barcodeMethod: 'barcode_scan',
        ocrCandidates: [cachedFast],
      };
    }
  }

  // Fetch target images in parallel (strict 4000ms timeout per image)
  const fetched = await Promise.all(
    scanTargets.map(async (url) => ({
      url,
      buffer: fastScanCache.get(url) === null && mode === 'fast'
        ? null
        : await fetchPublicImageBuffer(url),
    })),
  );

  // Stage 1: Fast zxing-wasm scan (last-to-first order)
  const downloadable: Array<{ url: string; buffer: Buffer }> = [];
  for (const entry of fetched) {
    if (!entry.buffer) continue;
    downloadable.push({ url: entry.url, buffer: entry.buffer });

    const hit = await fastScanSingleImage(entry.url, entry.buffer);
    if (hit) {
      return {
        decodedBarcode: hit,
        barcodeImageUrl: entry.url,
        barcodeMethod: 'barcode_scan',
        ocrCandidates: [hit],
      };
    }
  }

  // Fast mode skips Tesseract completely
  if (mode === 'fast') {
    return {
      decodedBarcode: null,
      barcodeImageUrl: null,
      barcodeMethod: 'none',
      ocrCandidates: [],
    };
  }

  // Stage 2: Bounded OCR on at most last 2 images with hard 8000ms per-item budget
  const deadlineMs = Date.now() + OCR_ITEM_BUDGET_MS;
  const ocrTargets = downloadable.slice(0, OCR_MAX_IMAGES);
  const fallbackCandidates: Array<{ code: string; url: string }> = [];

  for (const entry of ocrTargets) {
    if (Date.now() >= deadlineMs) break;
    const found = await recognizeDigitsWithBudget(entry.url, entry.buffer, deadlineMs);
    if (found.length > 0) {
      if (found[0].length === 13 && found[0].startsWith('890')) {
        return {
          decodedBarcode: found[0],
          barcodeImageUrl: entry.url,
          barcodeMethod: 'ocr_digits',
          ocrCandidates: found.slice(0, 3),
        };
      }
      for (const code of found) {
        if (!fallbackCandidates.some((x) => x.code === code)) {
          fallbackCandidates.push({ code, url: entry.url });
        }
      }
    }
  }

  if (fallbackCandidates.length > 0) {
    const ranked = extractOcrBarcodeCandidates(
      fallbackCandidates.map((x) => x.code).join('\n'),
      3,
    );
    const best = ranked[0] ?? fallbackCandidates[0].code;
    const match = fallbackCandidates.find((x) => x.code === best) ?? fallbackCandidates[0];
    return {
      decodedBarcode: best,
      barcodeImageUrl: match.url,
      barcodeMethod: 'ocr_digits',
      ocrCandidates: ranked.length > 0 ? ranked : fallbackCandidates.map((x) => x.code).slice(0, 3),
    };
  }

  return {
    decodedBarcode: null,
    barcodeImageUrl: null,
    barcodeMethod: 'none',
    ocrCandidates: [],
  };
}
