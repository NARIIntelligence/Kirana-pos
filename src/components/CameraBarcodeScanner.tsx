import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  Flashlight,
  FlashlightOff,
  HelpCircle,
  ImageUp,
  Loader2,
  RefreshCw,
  SwitchCamera,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import {
  BarcodeCooldownTracker,
  DEFAULT_SCAN_COOLDOWN_MS,
  ScannerEngine,
  ZXING_FALLBACK_INTERVAL_MS,
  createNativeBarcodeDetector,
  decodeImageDataWithZxing,
  decodePhotoFileLocally,
  decodeWithNativeDetector,
  playLocalScanFeedback,
  warmupZxingFallback,
} from '../utils/cameraBarcodeDecoder';

import {
  type CameraErrorState,
  type CameraPermissionQueryState,
  buildBlockedCameraError,
  classifyCameraError,
  markCameraPermissionGranted,
  queryCameraPermissionState,
} from '../utils/cameraPermission';
import { useLanguage } from '../i18n/LanguageContext';

export interface ScanFeedback {
  status: 'ok' | 'not_found' | 'error';
  title: string;
  subtitle?: string;
  barcode?: string;
  quickAddLabel?: string;
  onQuickAdd?: () => void;
}

export interface CameraBarcodeScannerProps {
  open: boolean;
  mode: 'single' | 'continuous';
  title?: string;
  subtitle?: string;
  cooldownMs?: number;
  onPermissionGranted?: () => void;
  onScan: (
    barcode: string,
    meta: { format?: string; engine: ScannerEngine | 'photo' },
  ) => ScanFeedback | void | Promise<ScanFeedback | void>;
  onClose: () => void;
}

const MUTE_STORAGE_KEY = 'quickbill_scanner_muted';

function readInitialMuted(): boolean {
  try {
    return localStorage.getItem(MUTE_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

function isCameraContextAllowed(): boolean {
  if (typeof window === 'undefined') return false;
  if (window.isSecureContext) return true;
  const host = window.location.hostname;
  return host === 'localhost' || host === '127.0.0.1' || host === '[::1]';
}

export function CameraBarcodeScanner({
  open,
  mode,
  title,
  subtitle,
  cooldownMs = DEFAULT_SCAN_COOLDOWN_MS,
  onPermissionGranted,
  onScan,
  onClose,
}: CameraBarcodeScannerProps) {
  const { t } = useLanguage();
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const rafRef = useRef<number | null>(null);
  const intervalRef = useRef<number | null>(null);
  const isDecodingRef = useRef(false);
  const closedRef = useRef(true);
  const singleCompletedRef = useRef(false);
  const cooldownRef = useRef<BarcodeCooldownTracker>(new BarcodeCooldownTracker(cooldownMs));
  const onScanRef = useRef(onScan);
  const onCloseRef = useRef(onClose);
  const onPermissionGrantedRef = useRef(onPermissionGranted);
  const mutedRef = useRef(readInitialMuted());
  const sessionIdRef = useRef(0);

  const [muted, setMuted] = useState<boolean>(() => mutedRef.current);
  const [starting, setStarting] = useState(false);
  const [engine, setEngine] = useState<ScannerEngine | null>(null);
  const [cameraError, setCameraError] = useState<CameraErrorState | null>(null);
  const [, setPermissionState] = useState<CameraPermissionQueryState>('unsupported');
  const [showSettingsHelp, setShowSettingsHelp] = useState(false);
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [activeDeviceId, setActiveDeviceId] = useState<string | null>(null);
  const [facingPreference, setFacingPreference] = useState<'environment' | 'user'>('environment');
  const [torchSupported, setTorchSupported] = useState(false);
  const [torchOn, setTorchOn] = useState(false);
  const [lastFeedback, setLastFeedback] = useState<ScanFeedback | null>(null);
  const [scanCount, setScanCount] = useState(0);
  const [photoBusy, setPhotoBusy] = useState(false);
  const [photoMessage, setPhotoMessage] = useState<string | null>(null);
  const [pulseOk, setPulseOk] = useState(false);
  const pulseTimerRef = useRef<number | null>(null);

  useEffect(() => {
    onScanRef.current = onScan;
  }, [onScan]);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    onPermissionGrantedRef.current = onPermissionGranted;
  }, [onPermissionGranted]);

  useEffect(() => {
    cooldownRef.current = new BarcodeCooldownTracker(cooldownMs);
  }, [cooldownMs]);

  const stopLoops = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (intervalRef.current !== null) {
      window.clearInterval(intervalRef.current);
      intervalRef.current = null;
    }
    isDecodingRef.current = false;
  }, []);

  const stopStream = useCallback(() => {
    stopLoops();
    const activeStream = streamRef.current;
    if (activeStream) {
      for (const track of activeStream.getTracks()) {
        try {
          track.stop();
        } catch {
          // ignore
        }
      }
      streamRef.current = null;
    }
    const video = videoRef.current;
    if (video) {
      try {
        video.pause();
      } catch {
        // ignore
      }
      video.srcObject = null;
    }
    setTorchOn(false);
    setTorchSupported(false);
  }, [stopLoops]);

  const triggerPulse = useCallback(() => {
    if (pulseTimerRef.current !== null) window.clearTimeout(pulseTimerRef.current);
    setPulseOk(true);
    pulseTimerRef.current = window.setTimeout(() => {
      setPulseOk(false);
      pulseTimerRef.current = null;
    }, 320);
  }, []);

  const handleDecodedBarcode = useCallback(
    async (code: string, format: string | undefined, sourceEngine: ScannerEngine | 'photo') => {
      if (closedRef.current || singleCompletedRef.current) return;
      if (mode === 'continuous' && sourceEngine !== 'photo') {
        if (!cooldownRef.current.shouldAccept(code)) return;
      }

      if (mode === 'single') {
        singleCompletedRef.current = true;
      }

      const rawResult = await Promise.resolve(
        onScanRef.current(code, { format, engine: sourceEngine }),
      );

      const feedback: ScanFeedback =
        rawResult ||
        ({
          status: 'ok',
          title: `Scanned: ${code}`,
          barcode: code,
        } satisfies ScanFeedback);

      if (feedback.status === 'ok') {
        playLocalScanFeedback('ok', mutedRef.current);
        triggerPulse();
        setScanCount((c) => c + 1);
      } else {
        playLocalScanFeedback('warn', mutedRef.current);
      }

      setLastFeedback({ ...feedback, barcode: feedback.barcode || code });
      setPhotoMessage(null);

      if (mode === 'single') {
        stopStream();
        window.setTimeout(() => {
          onCloseRef.current();
        }, 120);
      }
    },
    [mode, stopStream, triggerPulse],
  );

  const startScanner = useCallback(
    async (opts?: { deviceId?: string | null; facing?: 'environment' | 'user'; isRetry?: boolean }) => {
      const mySession = ++sessionIdRef.current;
      stopStream();
      setCameraError(null);
      setPhotoMessage(null);
      setShowSettingsHelp(false);
      setStarting(true);

      if (!isCameraContextAllowed()) {
        setStarting(false);
        setCameraError({
          kind: 'insecure',
          title: 'Camera requires HTTPS',
          detail:
            'Browser camera access is only available on HTTPS or localhost. Use Scan from Photo below or your USB/Bluetooth scanner.',
        });
        return;
      }

      if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
        setStarting(false);
        setCameraError({
          kind: 'not_found',
          title: 'Camera API unavailable',
          detail:
            'This browser does not support live camera access. Upload or capture a barcode photo below instead.',
        });
        return;
      }

      // Safely check current browser permission state before starting or retrying
      const prePermission = await queryCameraPermissionState();
      if (mySession !== sessionIdRef.current || closedRef.current) return;
      setPermissionState(prePermission);

      // On initial open, if browser already reports site-level 'denied', show clear guidance immediately.
      // On explicit Retry, still attempt a fresh getUserMedia call below so updated OS/WebView permissions
      // are never trapped behind a cached permission query result.
      if (prePermission === 'denied' && !opts?.isRetry) {
        setStarting(false);
        setCameraError(buildBlockedCameraError('denied'));
        return;
      }

      const targetDeviceId = opts?.deviceId ?? null;
      const targetFacing = opts?.facing ?? facingPreference;

      const videoConstraints: MediaTrackConstraints = targetDeviceId
        ? {
            deviceId: { exact: targetDeviceId },
            width: { ideal: 1280 },
            height: { ideal: 720 },
          }
        : {
            facingMode: { ideal: targetFacing },
            width: { ideal: 1280 },
            height: { ideal: 720 },
          };

      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: videoConstraints,
          audio: false,
        });
      } catch (firstErr) {
        // Retry with minimal constraints if exact device/resolution fails
        if (targetDeviceId) {
          try {
            stream = await navigator.mediaDevices.getUserMedia({
              video: { facingMode: { ideal: targetFacing } },
              audio: false,
            });
          } catch (retryErr) {
            if (mySession !== sessionIdRef.current || closedRef.current) return;
            const postPermission = await queryCameraPermissionState();
            if (mySession !== sessionIdRef.current || closedRef.current) return;
            setPermissionState(postPermission);
            setStarting(false);
            setCameraError(classifyCameraError(retryErr, postPermission));
            return;
          }
        } else {
          if (mySession !== sessionIdRef.current || closedRef.current) return;
          const postPermission = await queryCameraPermissionState();
          if (mySession !== sessionIdRef.current || closedRef.current) return;
          setPermissionState(postPermission);
          setStarting(false);
          setCameraError(classifyCameraError(firstErr, postPermission));
          return;
        }
      }

      if (mySession !== sessionIdRef.current || closedRef.current) {
        for (const track of stream.getTracks()) track.stop();
        return;
      }

      // Permission succeeded — persist granted flag so one-time setup banner never reappears
      markCameraPermissionGranted();
      setPermissionState('granted');
      onPermissionGrantedRef.current?.();

      streamRef.current = stream;

      const videoTrack = stream.getVideoTracks()[0];
      if (videoTrack) {
        // Try continuous autofocus & read torch capability silently
        const caps = (
          typeof videoTrack.getCapabilities === 'function' ? videoTrack.getCapabilities() : {}
        ) as MediaTrackCapabilities & { torch?: boolean; focusMode?: string[] };

        setTorchSupported(Boolean(caps.torch));
        setTorchOn(false);

        const settings = videoTrack.getSettings?.() || {};
        if (settings.deviceId) {
          setActiveDeviceId(settings.deviceId);
        }

        if (Array.isArray(caps.focusMode) && caps.focusMode.includes('continuous')) {
          void videoTrack
            .applyConstraints({
              advanced: [{ focusMode: 'continuous' } as unknown as MediaTrackConstraintSet],
            })
            .catch(() => {
              // ignore unsupported constraint
            });
        }
      }

      // Enumerate available video cameras after permission is granted
      try {
        const list = await navigator.mediaDevices.enumerateDevices();
        if (mySession === sessionIdRef.current && !closedRef.current) {
          setDevices(list.filter((d) => d.kind === 'videoinput'));
        }
      } catch {
        // ignore
      }

      const video = videoRef.current;
      if (!video) {
        stopStream();
        setStarting(false);
        return;
      }

      video.srcObject = stream;
      video.setAttribute('playsinline', 'true');
      try {
        await video.play();
      } catch {
        // Some browsers reject play() briefly if stream is switching
      }

      if (mySession !== sessionIdRef.current || closedRef.current) {
        stopStream();
        return;
      }

      // Initialize dual-engine local decoder: native BarcodeDetector first, zxing-wasm fallback
      const nativeDetector = await createNativeBarcodeDetector();
      if (mySession !== sessionIdRef.current || closedRef.current) {
        stopStream();
        return;
      }

      if (nativeDetector) {
        setEngine('native');
        setStarting(false);
        let lastRunAt = 0;

        const tick = (ts: number) => {
          if (closedRef.current || mySession !== sessionIdRef.current) return;
          rafRef.current = requestAnimationFrame(tick);
          if (isDecodingRef.current || ts - lastRunAt < 110) return;
          if (!video || video.readyState < 2 || video.videoWidth === 0) return;

          isDecodingRef.current = true;
          lastRunAt = ts;
          void decodeWithNativeDetector(nativeDetector, video)
            .then((hit) => {
              if (hit && !closedRef.current && mySession === sessionIdRef.current) {
                void handleDecodedBarcode(hit.code, hit.format, 'native');
              }
            })
            .finally(() => {
              isDecodingRef.current = false;
            });
        };
        rafRef.current = requestAnimationFrame(tick);
      } else {
        setEngine('zxing-wasm');
        const warmed = await warmupZxingFallback();
        if (mySession !== sessionIdRef.current || closedRef.current) {
          stopStream();
          return;
        }
        setStarting(false);

        if (!warmed) {
          setCameraError({
            kind: 'unknown',
            title: 'Local barcode engine failed to load',
            detail:
              'Please check that the app finished loading and try again, or use Scan from Photo.',
          });
          return;
        }

        const offscreen = canvasRef.current || document.createElement('canvas');
        canvasRef.current = offscreen;

        intervalRef.current = window.setInterval(() => {
          if (closedRef.current || mySession !== sessionIdRef.current) return;
          if (isDecodingRef.current) return;
          if (!video || video.readyState < 2 || video.videoWidth === 0) return;

          const vw = video.videoWidth;
          const vh = video.videoHeight;
          // Center-weighted crop scaled to <= 960px keeps zxing-wasm snappy on phones
          const targetW = Math.min(960, vw);
          const scale = targetW / vw;
          const targetH = Math.max(1, Math.round(vh * scale));

          if (offscreen.width !== targetW || offscreen.height !== targetH) {
            offscreen.width = targetW;
            offscreen.height = targetH;
          }
          const ctx = offscreen.getContext('2d', { willReadFrequently: true });
          if (!ctx) return;

          ctx.drawImage(video, 0, 0, targetW, targetH);
          let imageData: ImageData;
          try {
            imageData = ctx.getImageData(0, 0, targetW, targetH);
          } catch {
            return;
          }

          isDecodingRef.current = true;
          void decodeImageDataWithZxing(imageData)
            .then((hit) => {
              if (hit && !closedRef.current && mySession === sessionIdRef.current) {
                void handleDecodedBarcode(hit.code, hit.format, 'zxing-wasm');
              }
            })
            .finally(() => {
              isDecodingRef.current = false;
            });
        }, ZXING_FALLBACK_INTERVAL_MS);
      }
    },
    [facingPreference, handleDecodedBarcode, stopStream],
  );

  // Lifecycle: open/close + Escape + visibilitychange cleanup
  useEffect(() => {
    if (!open) {
      closedRef.current = true;
      sessionIdRef.current += 1;
      stopStream();
      return;
    }

    closedRef.current = false;
    singleCompletedRef.current = false;
    cooldownRef.current.reset();
    setLastFeedback(null);
    setScanCount(0);
    setPhotoMessage(null);
    setCameraError(null);
    setEngine(null);

    void startScanner({ facing: 'environment' });

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onCloseRef.current();
      }
    };

    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        stopStream();
      } else if (!closedRef.current && !singleCompletedRef.current) {
        void startScanner({ deviceId: activeDeviceId, facing: facingPreference });
      }
    };

    window.addEventListener('keydown', onKeyDown);
    document.addEventListener('visibilitychange', onVisibilityChange);

    return () => {
      closedRef.current = true;
      sessionIdRef.current += 1;
      window.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      if (pulseTimerRef.current !== null) {
        window.clearTimeout(pulseTimerRef.current);
        pulseTimerRef.current = null;
      }
      stopStream();
    };
    // Intentionally start/stop cleanly when `open` toggles
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const handleToggleMute = () => {
    const next = !muted;
    mutedRef.current = next;
    setMuted(next);
    try {
      localStorage.setItem(MUTE_STORAGE_KEY, next ? '1' : '0');
    } catch {
      // ignore
    }
  };

  const handleToggleTorch = async () => {
    const track = streamRef.current?.getVideoTracks()[0];
    if (!track) return;
    const next = !torchOn;
    try {
      await track.applyConstraints({
        advanced: [{ torch: next } as unknown as MediaTrackConstraintSet],
      });
      setTorchOn(next);
    } catch {
      setTorchSupported(false);
    }
  };

  const handleSwitchCamera = () => {
    if (devices.length > 1) {
      const idx = devices.findIndex((d) => d.deviceId === activeDeviceId);
      const nextDevice = devices[(idx + 1) % devices.length];
      setActiveDeviceId(nextDevice.deviceId);
      void startScanner({ deviceId: nextDevice.deviceId });
      return;
    }
    const nextFacing = facingPreference === 'environment' ? 'user' : 'environment';
    setFacingPreference(nextFacing);
    void startScanner({ facing: nextFacing });
  };

  const handlePhotoChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setPhotoBusy(true);
    setPhotoMessage(null);
    try {
      const hit = await decodePhotoFileLocally(file);
      if (!hit) {
        playLocalScanFeedback('warn', mutedRef.current);
        setPhotoMessage(t('scanner.noBarcodePhoto'));
        return;
      }
      await handleDecodedBarcode(hit.code, hit.format, 'photo');
    } finally {
      setPhotoBusy(false);
    }
  };

  if (!open) return null;

  const resolvedTitle =
    title ||
    (mode === 'continuous'
      ? t('scanner.defaultTitleContinuous')
      : t('scanner.defaultTitleSingle'));
  const resolvedSubtitle =
    subtitle ||
    (mode === 'continuous'
      ? t('scanner.defaultSubContinuous')
      : t('scanner.defaultSubSingle'));

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={resolvedTitle}
      className="fixed inset-0 z-[70] flex items-end sm:items-center justify-center bg-slate-950/80 backdrop-blur-[2px] p-0 sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="relative w-full h-[100dvh] sm:h-auto sm:max-h-[92vh] sm:max-w-lg bg-slate-950 text-white sm:rounded-2xl overflow-hidden flex flex-col border-0 sm:border sm:border-slate-800 shadow-2xl">
        {/* Top Bar */}
        <div className="flex items-center justify-between gap-3 px-4 py-3 bg-slate-900/95 border-b border-slate-800 shrink-0">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <Camera className="w-4 h-4 text-emerald-400 shrink-0" />
              <h2 className="text-sm font-semibold truncate">{resolvedTitle}</h2>
              {mode === 'continuous' && scanCount > 0 && (
                <span className="inline-flex items-center px-2 py-0.5 text-[11px] font-semibold tabular-nums rounded bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 shrink-0">
                  {t('scanner.scannedCount', { count: scanCount })}
                </span>
              )}
            </div>
            <p className="text-[11px] text-slate-400 truncate mt-0.5">{resolvedSubtitle}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close camera scanner"
            className="p-2 rounded-lg text-slate-300 hover:text-white hover:bg-slate-800 transition-colors shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Hidden local photo input */}
        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          capture="environment"
          className="sr-only"
          onChange={(e) => void handlePhotoChange(e)}
        />

        {/* Viewfinder */}
        <div className="relative flex-1 min-h-[300px] sm:aspect-[4/3] sm:flex-none bg-black overflow-hidden">
          <video
            ref={videoRef}
            autoPlay
            muted
            playsInline
            className="w-full h-full object-cover"
          />

          {/* Targeting Reticle */}
          {!cameraError && (
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center p-6">
              <div
                className={`relative w-full max-w-[300px] aspect-[16/9] rounded-xl transition-transform duration-150 ${
                  pulseOk ? 'scale-105' : 'scale-100'
                }`}
              >
                {/* Dimmed frame corners */}
                <span
                  className={`absolute top-0 left-0 w-7 h-7 border-t-[3px] border-l-[3px] rounded-tl-lg transition-colors ${
                    pulseOk ? 'border-emerald-300' : 'border-emerald-400'
                  }`}
                />
                <span
                  className={`absolute top-0 right-0 w-7 h-7 border-t-[3px] border-r-[3px] rounded-tr-lg transition-colors ${
                    pulseOk ? 'border-emerald-300' : 'border-emerald-400'
                  }`}
                />
                <span
                  className={`absolute bottom-0 left-0 w-7 h-7 border-b-[3px] border-l-[3px] rounded-bl-lg transition-colors ${
                    pulseOk ? 'border-emerald-300' : 'border-emerald-400'
                  }`}
                />
                <span
                  className={`absolute bottom-0 right-0 w-7 h-7 border-b-[3px] border-r-[3px] rounded-br-lg transition-colors ${
                    pulseOk ? 'border-emerald-300' : 'border-emerald-400'
                  }`}
                />
                {/* Center laser line */}
                <span
                  className={`absolute left-3 right-3 top-1/2 -translate-y-1/2 h-[2px] rounded-full transition-colors ${
                    pulseOk
                      ? 'bg-emerald-300 shadow-[0_0_12px_rgba(110,231,183,0.95)]'
                      : 'bg-emerald-400/80 shadow-[0_0_8px_rgba(52,211,153,0.75)]'
                  }`}
                />
              </div>
            </div>
          )}

          {/* Top-right floating camera quick controls */}
          {!cameraError && (
            <div className="absolute top-3 right-3 flex items-center gap-1.5">
              {torchSupported && (
                <button
                  type="button"
                  onClick={() => void handleToggleTorch()}
                  aria-label={torchOn ? 'Turn off flashlight' : 'Turn on flashlight'}
                  className={`h-9 w-9 rounded-full flex items-center justify-center border backdrop-blur-sm transition-colors ${
                    torchOn
                      ? 'bg-amber-400 text-slate-950 border-amber-300'
                      : 'bg-slate-950/65 text-white border-white/20 hover:bg-slate-900/85'
                  }`}
                >
                  {torchOn ? <Flashlight className="w-4 h-4" /> : <FlashlightOff className="w-4 h-4" />}
                </button>
              )}
              <button
                type="button"
                onClick={handleToggleMute}
                aria-label={muted ? 'Unmute scan beep' : 'Mute scan beep'}
                className="h-9 w-9 rounded-full flex items-center justify-center bg-slate-950/65 text-white border border-white/20 hover:bg-slate-900/85 backdrop-blur-sm transition-colors"
              >
                {muted ? <VolumeX className="w-4 h-4 text-slate-300" /> : <Volume2 className="w-4 h-4" />}
              </button>
              <button
                type="button"
                onClick={handleSwitchCamera}
                aria-label="Switch camera"
                className="h-9 w-9 rounded-full flex items-center justify-center bg-slate-950/65 text-white border border-white/20 hover:bg-slate-900/85 backdrop-blur-sm transition-colors"
              >
                <SwitchCamera className="w-4 h-4" />
              </button>
            </div>
          )}

          {/* Subtle top-left offline local badge */}
          {!cameraError && engine && (
            <div className="absolute top-3 left-3 px-2.5 py-1 rounded-full bg-slate-950/65 border border-white/15 text-[10px] font-medium text-emerald-200 backdrop-blur-sm">
              {engine === 'native' ? t('scanner.onDevice') : t('scanner.localWasm')}
            </div>
          )}

          {/* Loading overlay */}
          {starting && !cameraError && (
            <div className="absolute inset-0 bg-slate-950/75 flex flex-col items-center justify-center gap-2.5 p-6 text-center">
              <Loader2 className="w-7 h-7 animate-spin text-emerald-400" />
              <p className="text-sm font-medium text-slate-100">{t('scanner.starting')}</p>
              <p className="text-xs text-slate-400">{t('scanner.localDecodeNote')}</p>
            </div>
          )}

          {/* Error fallback overlay */}
          {cameraError && (
            <div className="absolute inset-0 bg-slate-950 overflow-y-auto flex flex-col items-center justify-center gap-3 p-5 text-center">
              <div className="w-12 h-12 rounded-full bg-amber-500/15 border border-amber-500/35 flex items-center justify-center shrink-0">
                <AlertTriangle className="w-6 h-6 text-amber-400" />
              </div>
              <div className="space-y-1.5 max-w-sm">
                <h3 className="text-sm font-semibold text-white">{cameraError.title}</h3>
                <p className="text-xs text-slate-300 leading-relaxed">{cameraError.detail}</p>
              </div>
              <div className="flex flex-wrap items-center justify-center gap-2 mt-1 w-full max-w-sm">
                {cameraError.kind !== 'insecure' && (
                  <button
                    type="button"
                    disabled={starting}
                    onClick={() => void startScanner({ facing: facingPreference, isRetry: true })}
                    className="inline-flex items-center justify-center gap-1.5 min-h-[44px] px-4 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-xs font-semibold text-white disabled:opacity-60 transition-colors"
                  >
                    <RefreshCw className={`w-4 h-4 ${starting ? 'animate-spin' : ''}`} />
                    {t('scanner.retryCamera')}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  disabled={photoBusy}
                  className="inline-flex items-center justify-center gap-1.5 min-h-[44px] px-4 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-white border border-slate-700 disabled:opacity-60 transition-colors"
                >
                  {photoBusy ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <ImageUp className="w-4 h-4 text-emerald-400" />
                  )}
                  {t('scanner.scanFromPhoto')}
                </button>
              </div>

              {cameraError.kind === 'denied' && cameraError.permissionState !== 'prompt' && (
                <div className="w-full max-w-sm mt-1">
                  <button
                    type="button"
                    aria-expanded={showSettingsHelp}
                    onClick={() => setShowSettingsHelp((prev) => !prev)}
                    className="inline-flex items-center justify-center gap-1.5 min-h-[38px] px-3 text-xs font-medium text-amber-300 hover:text-amber-200 underline underline-offset-2"
                  >
                    <HelpCircle className="w-3.5 h-3.5" />
                    {showSettingsHelp ? t('scanner.hideSettingsHelp') : t('scanner.showSettingsHelp')}
                  </button>

                  {showSettingsHelp && (
                    <div className="mt-2 rounded-xl bg-slate-900 border border-slate-800 p-3.5 text-left text-[11px] text-slate-300 space-y-2 leading-relaxed">
                      <p className="font-semibold text-white">{t('scanner.settingsHeading')}</p>
                      <ul className="space-y-1.5 list-disc pl-4">
                        <li>
                          <span className="text-white font-medium">Chrome (Android):</span> Tap the
                          lock or settings icon in the address bar → <span className="text-white">Permissions</span> →{' '}
                          <span className="text-white">Camera</span> → <span className="text-white">Allow</span>.
                        </li>
                        <li>
                          <span className="text-white font-medium">Safari (iPhone):</span> Tap{' '}
                          <span className="text-white">AA</span> / page menu →{' '}
                          <span className="text-white">Website Settings</span> →{' '}
                          <span className="text-white">Camera</span> → <span className="text-white">Allow</span>.
                        </li>
                        <li>
                          <span className="text-white font-medium">Installed App / WebView:</span>{' '}
                          Phone <span className="text-white">Settings</span> →{' '}
                          <span className="text-white">Apps</span> → select browser/app →{' '}
                          <span className="text-white">Permissions</span> → <span className="text-white">Camera</span>.
                        </li>
                      </ul>
                      <p className="text-emerald-300 pt-0.5">{t('scanner.settingsFooter')}</p>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Continuous-mode live Last Scanned Banner */}
          {lastFeedback && !cameraError && (
            <div className="absolute left-3 right-3 bottom-3">
              <div
                className={`rounded-xl px-3.5 py-2.5 backdrop-blur-md border flex items-center justify-between gap-3 ${
                  lastFeedback.status === 'ok'
                    ? 'bg-emerald-950/85 border-emerald-500/50 text-emerald-50'
                    : 'bg-amber-950/90 border-amber-400/55 text-amber-50'
                }`}
              >
                <div className="flex items-start gap-2.5 min-w-0">
                  {lastFeedback.status === 'ok' ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                  ) : (
                    <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                  )}
                  <div className="min-w-0">
                    <div className="text-xs font-semibold truncate">{lastFeedback.title}</div>
                    {(lastFeedback.subtitle || lastFeedback.barcode) && (
                      <div className="text-[11px] opacity-85 truncate">
                        {lastFeedback.subtitle}
                        {lastFeedback.subtitle && lastFeedback.barcode ? ' · ' : ''}
                        {lastFeedback.barcode && (
                          <span className="font-mono">{lastFeedback.barcode}</span>
                        )}
                      </div>
                    )}
                  </div>
                </div>
                {lastFeedback.onQuickAdd && (
                  <button
                    type="button"
                    onClick={() => {
                      const action = lastFeedback.onQuickAdd;
                      onClose();
                      action?.();
                    }}
                    className="h-8 px-2.5 rounded-lg bg-amber-400 hover:bg-amber-300 text-slate-950 text-[11px] font-semibold whitespace-nowrap shrink-0"
                  >
                    {lastFeedback.quickAddLabel || t('scanner.quickAdd')}
                  </button>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Photo error message */}
        {photoMessage && (
          <div className="px-4 py-2 bg-amber-950/90 border-t border-amber-500/30 text-xs text-amber-200 flex items-center justify-between gap-2 shrink-0">
            <span>{photoMessage}</span>
            <button
              type="button"
              onClick={() => setPhotoMessage(null)}
              className="text-amber-300 hover:text-white p-0.5"
              aria-label="Dismiss message"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* Footer Controls */}
        <div className="px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] bg-slate-900 border-t border-slate-800 flex items-center justify-between gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            disabled={photoBusy}
            className="inline-flex items-center justify-center gap-1.5 min-h-[44px] px-3.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-medium text-slate-100 border border-slate-700 disabled:opacity-60 whitespace-nowrap"
          >
            {photoBusy ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <ImageUp className="w-4 h-4 text-emerald-400" />
            )}
            {t('scanner.scanFromPhoto')}
          </button>

          <button
            type="button"
            onClick={onClose}
            className={`min-h-[44px] px-4 rounded-lg text-xs font-semibold whitespace-nowrap transition-colors ${
              mode === 'continuous'
                ? 'bg-emerald-600 hover:bg-emerald-500 text-white'
                : 'bg-slate-800 hover:bg-slate-700 text-slate-100 border border-slate-700'
            }`}
          >
            {mode === 'continuous' ? t('scanner.doneBack') : t('common.cancel')}
          </button>
        </div>
      </div>
    </div>
  );
}
