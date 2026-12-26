import React, { useCallback, useEffect, useRef, useState } from 'react';
import { BrowserMultiFormatReader } from '@zxing/browser';
import { BarcodeFormat, DecodeHintType } from '@zxing/library';
import {
  Camera,
  CheckCircle2,
  Flashlight,
  ImagePlus,
  Loader2,
  RefreshCw,
  ScanLine,
  Volume2,
  VolumeX,
  X,
  XCircle,
  ZoomIn,
} from 'lucide-react';
import { toPersianDigits } from '../utils/format';

export interface CameraScanHitResult {
  ok: boolean;
  code: string;
  label: string;
  sublabel?: string;
}

interface CameraBarcodeScannerProps {
  open: boolean;
  onClose: () => void;
  onScanCode: (code: string, multiplier: number) => CameraScanHitResult;
  soundEnabled?: boolean;
}

interface NativeBarcodeDetectorResult {
  rawValue?: string;
}

interface NativeBarcodeDetectorInstance {
  detect(source: ImageBitmapSource): Promise<NativeBarcodeDetectorResult[]>;
}

interface NativeBarcodeDetectorCtor {
  new (options?: { formats?: string[] }): NativeBarcodeDetectorInstance;
  getSupportedFormats?: () => Promise<string[]>;
}

interface ExtendedTrackCapabilities extends MediaTrackCapabilities {
  torch?: boolean;
  focusMode?: string[];
  zoom?: { min: number; max: number; step: number };
}

const DESIRED_NATIVE_FORMATS = [
  'ean_13',
  'ean_8',
  'upc_a',
  'upc_e',
  'code_128',
  'code_39',
  'code_93',
  'itf',
  'codabar',
  'qr_code',
];

const ZXING_RETAIL_FORMATS = [
  BarcodeFormat.EAN_13,
  BarcodeFormat.EAN_8,
  BarcodeFormat.UPC_A,
  BarcodeFormat.UPC_E,
  BarcodeFormat.CODE_128,
  BarcodeFormat.CODE_39,
  BarcodeFormat.ITF,
  BarcodeFormat.QR_CODE,
];

function createFastZxingReader(): BrowserMultiFormatReader {
  const hints = new Map<DecodeHintType, unknown>();
  hints.set(DecodeHintType.POSSIBLE_FORMATS, ZXING_RETAIL_FORMATS);
  // Keep TRY_HARDER off for minimal per-frame latency during rapid POS scanning
  hints.set(DecodeHintType.TRY_HARDER, false);
  return new BrowserMultiFormatReader(hints);
}

function playFeedbackTone(kind: 'ok' | 'error') {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    if (kind === 'ok') {
      osc.type = 'sine';
      osc.frequency.setValueAtTime(1280, ctx.currentTime);
      gain.gain.setValueAtTime(0.06, ctx.currentTime);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.055);
    } else {
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(220, ctx.currentTime);
      gain.gain.setValueAtTime(0.05, ctx.currentTime);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.14);
    }
  } catch {
    // Ignore audio context autoplay errors
  }
}

export const CameraBarcodeScanner: React.FC<CameraBarcodeScannerProps> = ({
  open,
  onClose,
  onScanCode,
  soundEnabled = true,
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number | null>(null);
  const zxingReaderRef = useRef<BrowserMultiFormatReader | null>(null);
  const nativeDetectorRef = useRef<NativeBarcodeDetectorInstance | null>(null);
  const activeRef = useRef(false);
  const busyDecodingRef = useRef(false);

  // Fast duplicate-suppression map: DIFFERENT barcodes scan with 0ms gap!
  const lastSeenByCodeRef = useRef<Map<string, number>>(new Map());
  const onScanCodeRef = useRef(onScanCode);
  onScanCodeRef.current = onScanCode;

  const [engineLabel, setEngineLabel] = useState<'native' | 'zxing' | ''>('');
  const [starting, setStarting] = useState(false);
  const [cameraError, setCameraError] = useState('');
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [activeDeviceId, setActiveDeviceId] = useState<string>('');
  const [continuousMode, setContinuousMode] = useState(true);
  const [cooldownMs, setCooldownMs] = useState<number>(1100);
  const [multiplier, setMultiplier] = useState<number>(1);
  const [localSound, setLocalSound] = useState<boolean>(soundEnabled);
  const [torchSupported, setTorchSupported] = useState(false);
  const [torchOn, setTorchOn] = useState(false);
  const [zoomRange, setZoomRange] = useState<{ min: number; max: number; step: number } | null>(
    null
  );
  const [zoomValue, setZoomValue] = useState(1);
  const [scanCount, setScanCount] = useState(0);
  const [lastHit, setLastHit] = useState<CameraScanHitResult | null>(null);
  const [flashState, setFlashState] = useState<'idle' | 'ok' | 'error'>('idle');
  const [manualCode, setManualCode] = useState('');

  const continuousRef = useRef(continuousMode);
  continuousRef.current = continuousMode;
  const cooldownRef = useRef(cooldownMs);
  cooldownRef.current = cooldownMs;
  const multiplierRef = useRef(multiplier);
  multiplierRef.current = multiplier;
  const localSoundRef = useRef(localSound);
  localSoundRef.current = localSound;

  const stopCamera = useCallback(() => {
    activeRef.current = false;
    busyDecodingRef.current = false;
    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        track.stop();
      }
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setTorchOn(false);
  }, []);

  const triggerHit = useCallback(
    (rawCode: string) => {
      const code = rawCode.trim();
      if (!code) return;

      const now = performance.now();
      const prevTime = lastSeenByCodeRef.current.get(code) ?? 0;
      if (now - prevTime < cooldownRef.current) {
        return;
      }
      lastSeenByCodeRef.current.set(code, now);

      // Trim map occasionally so memory stays flat on long shifts
      if (lastSeenByCodeRef.current.size > 60) {
        const cutoff = now - 5000;
        for (const [k, t] of lastSeenByCodeRef.current.entries()) {
          if (t < cutoff) lastSeenByCodeRef.current.delete(k);
        }
      }

      const result = onScanCodeRef.current(code, multiplierRef.current);
      setLastHit(result);
      setFlashState(result.ok ? 'ok' : 'error');
      if (result.ok) {
        setScanCount((c) => c + 1);
        if (navigator.vibrate) {
          try {
            navigator.vibrate(40);
          } catch {
            // ignore unsupported vibration
          }
        }
      }
      if (localSoundRef.current) {
        playFeedbackTone(result.ok ? 'ok' : 'error');
      }
      window.setTimeout(() => {
        setFlashState((cur) => (cur !== 'idle' ? 'idle' : cur));
      }, 280);

      if (result.ok && !continuousRef.current) {
        window.setTimeout(() => {
          onClose();
        }, 160);
      }
    },
    [onClose]
  );

  const startCamera = useCallback(
    async (preferredDeviceId?: string) => {
      stopCamera();
      setCameraError('');
      setStarting(true);

      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        setStarting(false);
        setCameraError(
          'مرورگر یا اتصال فعلی از دسترسی مستقیم به دوربین پشتیبانی نمی‌کند (HTTPS لازم است). می‌توانید از «انتخاب تصویر بارکد» یا ورود دستی استفاده کنید.'
        );
        return;
      }

      try {
        const videoConstraints: MediaTrackConstraints = preferredDeviceId
          ? {
              deviceId: { exact: preferredDeviceId },
              width: { ideal: 1280 },
              height: { ideal: 720 },
              frameRate: { ideal: 30, max: 60 },
            }
          : {
              facingMode: { ideal: 'environment' },
              width: { ideal: 1280 },
              height: { ideal: 720 },
              frameRate: { ideal: 30, max: 60 },
            };

        const stream = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: videoConstraints,
        });

        streamRef.current = stream;
        const videoEl = videoRef.current;
        if (!videoEl) {
          stopCamera();
          setStarting(false);
          return;
        }

        videoEl.srcObject = stream;
        videoEl.setAttribute('playsinline', 'true');
        await videoEl.play();

        // Inspect camera capabilities: autofocus, torch, zoom
        const track = stream.getVideoTracks()[0];
        if (track && typeof track.getCapabilities === 'function') {
          const caps = track.getCapabilities() as ExtendedTrackCapabilities;
          if (Array.isArray(caps.focusMode) && caps.focusMode.includes('continuous')) {
            void track
              .applyConstraints({
                advanced: [{ focusMode: 'continuous' } as unknown as MediaTrackConstraintSet],
              })
              .catch(() => {});
          }
          setTorchSupported(Boolean(caps.torch));
          if (caps.zoom && caps.zoom.max > caps.zoom.min) {
            setZoomRange({
              min: caps.zoom.min,
              max: Math.min(4, caps.zoom.max),
              step: caps.zoom.step || 0.1,
            });
            setZoomValue(Math.max(caps.zoom.min, Math.min(1, caps.zoom.max)));
          } else {
            setZoomRange(null);
          }
        } else {
          setTorchSupported(false);
          setZoomRange(null);
        }

        // Refresh camera list (labels available only after permission grant)
        try {
          const allDevs = await navigator.mediaDevices.enumerateDevices();
          const videoDevs = allDevs.filter((d) => d.kind === 'videoinput');
          setDevices(videoDevs);
          const currentSettings = track?.getSettings?.();
          if (currentSettings?.deviceId) {
            setActiveDeviceId(currentSettings.deviceId);
          }
        } catch {
          // ignore enumerateDevices failure
        }

        // Pick fastest available decoding engine: Native BarcodeDetector -> ZXing cropped ROI
        let useNative = false;
        const winAny = window as unknown as { BarcodeDetector?: NativeBarcodeDetectorCtor };
        if (typeof winAny.BarcodeDetector === 'function') {
          try {
            let formats = DESIRED_NATIVE_FORMATS;
            if (typeof winAny.BarcodeDetector.getSupportedFormats === 'function') {
              const supported = await winAny.BarcodeDetector.getSupportedFormats();
              const filtered = DESIRED_NATIVE_FORMATS.filter((f) => supported.includes(f));
              if (filtered.length > 0) formats = filtered;
            }
            nativeDetectorRef.current = new winAny.BarcodeDetector({ formats });
            useNative = true;
            setEngineLabel('native');
          } catch {
            nativeDetectorRef.current = null;
          }
        }

        if (!useNative) {
          if (!zxingReaderRef.current) {
            zxingReaderRef.current = createFastZxingReader();
          }
          setEngineLabel('zxing');
        }

        setStarting(false);
        activeRef.current = true;

        // Ultra-fast ROI decode loop driven by requestAnimationFrame
        const tick = async () => {
          if (!activeRef.current) return;
          const v = videoRef.current;
          const c = canvasRef.current;

          if (v && c && v.readyState >= 2 && v.videoWidth > 0 && !busyDecodingRef.current) {
            busyDecodingRef.current = true;
            try {
              // Crop central horizontal aim strip (78% width × 38% height) for ~65% faster decoding
              const vw = v.videoWidth;
              const vh = v.videoHeight;
              const cropW = Math.floor(vw * 0.78);
              const cropH = Math.floor(vh * 0.38);
              const sx = Math.floor((vw - cropW) / 2);
              const sy = Math.floor((vh - cropH) / 2);
              const targetW = Math.min(720, cropW);
              const targetH = Math.max(120, Math.round((cropH / cropW) * targetW));

              if (c.width !== targetW || c.height !== targetH) {
                c.width = targetW;
                c.height = targetH;
              }
              const ctx = c.getContext('2d', { willReadFrequently: true });
              if (ctx) {
                ctx.drawImage(v, sx, sy, cropW, cropH, 0, 0, targetW, targetH);

                if (useNative && nativeDetectorRef.current) {
                  let hits = await nativeDetectorRef.current.detect(c);
                  // Fallback check on full video frame only if ROI missed nothing? Skip full frame to stay fast;
                  // native BarcodeDetector on ROI is ~10ms.
                  if (hits.length > 0 && hits[0].rawValue) {
                    triggerHit(hits[0].rawValue);
                  } else {
                    // Occasional full-frame check if barcode is slightly outside ROI
                    hits = await nativeDetectorRef.current.detect(v);
                    if (hits.length > 0 && hits[0].rawValue) {
                      triggerHit(hits[0].rawValue);
                    }
                  }
                } else if (zxingReaderRef.current) {
                  try {
                    const res = zxingReaderRef.current.decodeFromCanvas(c);
                    const text = res.getText();
                    if (text) triggerHit(text);
                  } catch {
                    // NotFoundException is expected on frames without a barcode
                  }
                }
              }
            } catch {
              // Keep loop running seamlessly on transient frame errors
            } finally {
              busyDecodingRef.current = false;
            }
          }

          if (activeRef.current) {
            rafRef.current = window.requestAnimationFrame(() => {
              void tick();
            });
          }
        };

        rafRef.current = window.requestAnimationFrame(() => {
          void tick();
        });
      } catch (err) {
        setStarting(false);
        const name = err instanceof Error ? err.name : '';
        if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
          setCameraError(
            'دسترسی به دوربین توسط کاربر یا مرورگر رد شده است. مجوز Camera را در نوار آدرس مرورگر فعال کرده و دوباره تلاش کنید.'
          );
        } else if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
          setCameraError(
            'هیچ دوربینی روی این دستگاه شناسایی نشد. می‌توانید از «انتخاب تصویر بارکد» یا اسکنر دستی استفاده کنید.'
          );
        } else {
          setCameraError(
            'راه‌اندازی دوربین با خطا مواجه شد. مطمئن شوید دوربین توسط برنامه دیگری اشغال نشده است.'
          );
        }
      }
    },
    [stopCamera, triggerHit]
  );

  useEffect(() => {
    if (!open) {
      stopCamera();
      setLastHit(null);
      setFlashState('idle');
      return;
    }
    setLocalSound(soundEnabled);
    lastSeenByCodeRef.current.clear();
    void startCamera(activeDeviceId || undefined);

    return () => {
      stopCamera();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const handleSwitchCamera = () => {
    if (devices.length < 2) return;
    const idx = devices.findIndex((d) => d.deviceId === activeDeviceId);
    const next = devices[(idx + 1) % devices.length];
    if (next) {
      setActiveDeviceId(next.deviceId);
      void startCamera(next.deviceId);
    }
  };

  const handleToggleTorch = async () => {
    const track = streamRef.current?.getVideoTracks()[0];
    if (!track || !torchSupported) return;
    const next = !torchOn;
    try {
      await track.applyConstraints({
        advanced: [{ torch: next } as unknown as MediaTrackConstraintSet],
      });
      setTorchOn(next);
    } catch {
      setTorchOn(false);
    }
  };

  const handleZoomChange = async (val: number) => {
    setZoomValue(val);
    const track = streamRef.current?.getVideoTracks()[0];
    if (!track || !zoomRange) return;
    try {
      await track.applyConstraints({
        advanced: [{ zoom: val } as unknown as MediaTrackConstraintSet],
      });
    } catch {
      // ignore unsupported zoom adjustment
    }
  };

  const handleImagePick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    const url = URL.createObjectURL(file);
    try {
      let decoded = '';
      if (nativeDetectorRef.current) {
        const bitmap = await createImageBitmap(file);
        const hits = await nativeDetectorRef.current.detect(bitmap);
        bitmap.close();
        decoded = hits[0]?.rawValue || '';
      }
      if (!decoded) {
        const reader = zxingReaderRef.current ?? createFastZxingReader();
        zxingReaderRef.current = reader;
        const res = await reader.decodeFromImageUrl(url);
        decoded = res.getText();
      }
      if (decoded) {
        // Bypass cooldown for explicit image picks
        lastSeenByCodeRef.current.delete(decoded.trim());
        triggerHit(decoded);
      } else {
        setLastHit({
          ok: false,
          code: '—',
          label: 'بارکدی در تصویر انتخاب‌شده شناسایی نشد.',
        });
      }
    } catch {
      setLastHit({
        ok: false,
        code: '—',
        label: 'بارکد در تصویر واضح نبود یا فرمت آن پشتیبانی نمی‌شود.',
      });
    } finally {
      URL.revokeObjectURL(url);
    }
  };

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[85] bg-slate-950/80 backdrop-blur-[2px] flex items-center justify-center p-2 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="اسکنر سریع بارکد با دوربین"
    >
      <div className="bg-slate-950 text-white border border-slate-700 rounded-2xl shadow-2xl w-full max-w-2xl overflow-hidden flex flex-col max-h-[94vh]">
        {/* Header Bar */}
        <div className="px-4 py-3 bg-slate-900 border-b border-slate-800 flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-teal-600/20 border border-teal-500/40 flex items-center justify-center shrink-0">
              <Camera className="w-4 h-4 text-teal-400" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm font-extrabold truncate">اسکن سریع بارکد با دوربین</h2>
              <div className="text-[10px] text-slate-400 flex items-center gap-2 tabular-nums">
                <span>
                  موتور:{' '}
                  {engineLabel === 'native'
                    ? 'سخت‌افزاری فوق‌سریع'
                    : engineLabel === 'zxing'
                      ? 'ZXing بهینه‌شده (برش ROI)'
                      : 'در حال آماده‌سازی...'}
                </span>
                <span>·</span>
                <span>ثبت‌شده: {toPersianDigits(scanCount)}</span>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => setLocalSound((s) => !s)}
              title={localSound ? 'قطع صدای بوق' : 'فعال‌سازی صدای بوق'}
              className="p-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200"
            >
              {localSound ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4 text-slate-400" />}
            </button>
            {torchSupported && (
              <button
                type="button"
                onClick={() => void handleToggleTorch()}
                title="چراغ‌قوه دوربین"
                className={`p-2 rounded-lg ${
                  torchOn
                    ? 'bg-amber-500 text-slate-950'
                    : 'bg-slate-800 hover:bg-slate-700 text-slate-200'
                }`}
              >
                <Flashlight className="w-4 h-4" />
              </button>
            )}
            {devices.length > 1 && (
              <button
                type="button"
                onClick={handleSwitchCamera}
                title="تعویض دوربین"
                className="p-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200"
              >
                <RefreshCw className="w-4 h-4" />
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                stopCamera();
                onClose();
              }}
              aria-label="بستن اسکنر"
              className="p-2 rounded-lg bg-slate-800 hover:bg-rose-700 text-white"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Live Camera Viewport */}
        <div className="relative bg-black flex-1 min-h-[260px] max-h-[420px] flex items-center justify-center overflow-hidden">
          <video
            ref={videoRef}
            muted
            autoPlay
            playsInline
            className="w-full h-full object-cover"
          />
          <canvas ref={canvasRef} className="hidden" />

          {/* Aim Reticle Overlay matching ROI strip (78% x 38%) */}
          {!cameraError && (
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
              <div
                className={`relative w-[78%] h-[38%] rounded-xl border-2 transition-colors duration-150 ${
                  flashState === 'ok'
                    ? 'border-emerald-400 shadow-[0_0_0_9999px_rgba(2,6,23,0.42),0_0_24px_rgba(52,211,153,0.75)]'
                    : flashState === 'error'
                      ? 'border-rose-500 shadow-[0_0_0_9999px_rgba(2,6,23,0.42),0_0_24px_rgba(244,63,94,0.75)]'
                      : 'border-teal-400/90 shadow-[0_0_0_9999px_rgba(2,6,23,0.48)]'
                }`}
              >
                {/* Animated Laser Line */}
                <div
                  className={`absolute left-2 right-2 top-1/2 -translate-y-1/2 h-[2px] ${
                    flashState === 'ok'
                      ? 'bg-emerald-400'
                      : flashState === 'error'
                        ? 'bg-rose-500'
                        : 'bg-rose-400/90 animate-pulse'
                  }`}
                />
                {/* Corner markers */}
                <span className="absolute -top-0.5 -right-0.5 w-5 h-5 border-t-4 border-r-4 border-white rounded-tr-lg" />
                <span className="absolute -top-0.5 -left-0.5 w-5 h-5 border-t-4 border-l-4 border-white rounded-tl-lg" />
                <span className="absolute -bottom-0.5 -right-0.5 w-5 h-5 border-b-4 border-r-4 border-white rounded-br-lg" />
                <span className="absolute -bottom-0.5 -left-0.5 w-5 h-5 border-b-4 border-l-4 border-white rounded-bl-lg" />
              </div>
              <div className="absolute bottom-3 left-1/2 -translate-x-1/2 px-3 py-1 rounded-full bg-slate-950/75 border border-slate-700 text-[11px] text-slate-200 whitespace-nowrap flex items-center gap-1.5">
                <ScanLine className="w-3.5 h-3.5 text-teal-400" />
                <span>بارکد را درون کادر قرار دهید</span>
              </div>
            </div>
          )}

          {starting && (
            <div className="absolute inset-0 bg-slate-950/80 flex flex-col items-center justify-center gap-2 text-xs text-slate-200">
              <Loader2 className="w-6 h-6 animate-spin text-teal-400" />
              <span>در حال اتصال به دوربین...</span>
            </div>
          )}

          {cameraError && (
            <div className="absolute inset-0 bg-slate-950/95 p-6 flex flex-col items-center justify-center text-center gap-3">
              <XCircle className="w-9 h-9 text-rose-400" />
              <p className="text-xs leading-6 text-slate-200 max-w-md">{cameraError}</p>
              <div className="flex flex-wrap items-center justify-center gap-2">
                <button
                  type="button"
                  onClick={() => void startCamera(activeDeviceId || undefined)}
                  className="px-3.5 py-2 rounded-lg bg-teal-700 hover:bg-teal-600 text-xs font-bold"
                >
                  تلاش دوباره
                </button>
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-bold"
                >
                  <ImagePlus className="w-4 h-4" />
                  <span>انتخاب تصویر بارکد</span>
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Last Scan Result Banner */}
        {lastHit && (
          <div
            className={`px-4 py-2.5 flex items-center justify-between gap-2 text-xs border-t shrink-0 ${
              lastHit.ok
                ? 'bg-emerald-950/90 border-emerald-700 text-emerald-100'
                : 'bg-rose-950/90 border-rose-700 text-rose-100'
            }`}
          >
            <div className="flex items-center gap-2 min-w-0">
              {lastHit.ok ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
              ) : (
                <XCircle className="w-4 h-4 text-rose-400 shrink-0" />
              )}
              <div className="min-w-0 truncate">
                <strong className="font-bold">{lastHit.label}</strong>
                {lastHit.sublabel && (
                  <span className="text-[11px] opacity-85 mr-2 tabular-nums">
                    ({lastHit.sublabel})
                  </span>
                )}
              </div>
            </div>
            <span className="font-mono text-[11px] opacity-80 shrink-0" dir="ltr">
              {lastHit.code}
            </span>
          </div>
        )}

        {/* Speed Controls & Fallback Footer */}
        <div className="p-3.5 bg-slate-900 border-t border-slate-800 space-y-3 text-xs shrink-0">
          <div className="flex flex-wrap items-center justify-between gap-2">
            {/* Continuous vs Single */}
            <div className="inline-flex rounded-lg border border-slate-700 overflow-hidden">
              <button
                type="button"
                onClick={() => setContinuousMode(true)}
                className={`px-3 py-1.5 font-bold ${
                  continuousMode ? 'bg-teal-700 text-white' : 'bg-slate-800 text-slate-300'
                }`}
              >
                اسکن پیوسته
              </button>
              <button
                type="button"
                onClick={() => setContinuousMode(false)}
                className={`px-3 py-1.5 font-bold ${
                  !continuousMode ? 'bg-teal-700 text-white' : 'bg-slate-800 text-slate-300'
                }`}
              >
                تک‌اسکن
              </button>
            </div>

            {/* Multiplier chips */}
            <div className="flex items-center gap-1">
              <span className="text-[11px] text-slate-400 ml-1">ضریب تعداد:</span>
              {[1, 2, 5, 10].map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setMultiplier(m)}
                  className={`px-2 py-1 rounded-md text-[11px] font-bold tabular-nums border ${
                    multiplier === m
                      ? 'bg-amber-500 text-slate-950 border-amber-400'
                      : 'bg-slate-800 text-slate-300 border-slate-700 hover:bg-slate-700'
                  }`}
                >
                  {toPersianDigits(m)}×
                </button>
              ))}
            </div>

            {/* Cooldown selector */}
            <div className="flex items-center gap-1.5">
              <span className="text-[11px] text-slate-400">تأخیر تکرار:</span>
              <select
                value={cooldownMs}
                onChange={(e) => setCooldownMs(Number(e.target.value))}
                className="bg-slate-800 border border-slate-700 rounded-md px-2 py-1 text-[11px] font-bold text-slate-100"
              >
                <option value={500}>۰٫۵ ثانیه (فوق‌سریع)</option>
                <option value={1100}>۱٫۱ ثانیه (استاندارد)</option>
                <option value={2000}>۲ ثانیه (مطمئن)</option>
              </select>
            </div>
          </div>

          {zoomRange && (
            <div className="flex items-center gap-2 text-[11px] text-slate-300">
              <ZoomIn className="w-3.5 h-3.5 text-teal-400 shrink-0" />
              <span>زوم:</span>
              <input
                type="range"
                min={zoomRange.min}
                max={zoomRange.max}
                step={zoomRange.step}
                value={zoomValue}
                onChange={(e) => void handleZoomChange(Number(e.target.value))}
                className="flex-1 accent-teal-500"
              />
              <span className="tabular-nums w-9 text-left" dir="ltr">
                {zoomValue.toFixed(1)}×
              </span>
            </div>
          )}

          {/* Photo Scan + Quick Manual Submit */}
          <div className="flex flex-wrap items-center gap-2">
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              capture="environment"
              onChange={(e) => void handleImagePick(e)}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-bold text-slate-100 shrink-0"
            >
              <ImagePlus className="w-3.5 h-3.5 text-teal-400" />
              <span>اسکن از عکس</span>
            </button>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!manualCode.trim()) return;
                lastSeenByCodeRef.current.delete(manualCode.trim());
                triggerHit(manualCode.trim());
                setManualCode('');
              }}
              className="flex-1 flex gap-1.5 min-w-[180px]"
            >
              <input
                type="text"
                value={manualCode}
                onChange={(e) => setManualCode(e.target.value)}
                placeholder="ورود دستی بارکد..."
                className="flex-1 bg-slate-800 border border-slate-700 rounded-lg px-3 py-2 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-teal-500"
              />
              <button
                type="submit"
                className="px-3 py-2 rounded-lg bg-teal-700 hover:bg-teal-600 text-xs font-bold shrink-0"
              >
                ثبت
              </button>
            </form>

            <button
              type="button"
              onClick={() => {
                stopCamera();
                onClose();
              }}
              className="px-3.5 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-600 text-xs font-bold shrink-0"
            >
              بستن
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
