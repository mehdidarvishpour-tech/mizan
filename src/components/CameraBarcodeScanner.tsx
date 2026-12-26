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
  Search,
  Volume2,
  VolumeX,
  X,
  XCircle,
  ZoomIn,
} from 'lucide-react';
import { toPersianDigits } from '../utils/format';
import type {
  BarcodeWorkerRequest,
  BarcodeWorkerResponse,
} from '../workers/barcodeDecoder.worker';

export interface CameraScanHitResult {
  ok: boolean;
  code: string;
  label: string;
  sublabel?: string;
}

export interface CameraBarcodeScannerProps {
  open: boolean;
  onClose: () => void;
  onScanCode: (code: string, multiplier: number) => CameraScanHitResult;
  soundEnabled?: boolean;
  /** 'modal' = desktop/overlay modal (default); 'docked' = portrait top-camera strip for one-handed mobile POS */
  variant?: 'modal' | 'docked';
  /** Defaults to true (continuous high-speed scanning) */
  defaultContinuous?: boolean;
  /** Optional callback when user clicks "جستجوی دستی" after an unknown barcode */
  onManualSearch?: (code: string) => void;
  /** Optional height class for docked viewport */
  dockedViewportClassName?: string;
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

type DecoderEngine = 'native' | 'wasm-worker' | 'zxing-js' | '';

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
  hints.set(DecodeHintType.TRY_HARDER, false);
  return new BrowserMultiFormatReader(hints);
}

// Single reusable AudioContext so iOS Safari stays unlocked across 50+ rapid scans
let sharedAudioCtx: AudioContext | null = null;

function unlockAndGetAudioContext(): AudioContext | null {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return null;
    if (!sharedAudioCtx) {
      sharedAudioCtx = new AudioCtx();
    }
    if (sharedAudioCtx.state === 'suspended') {
      void sharedAudioCtx.resume().catch(() => {});
    }
    return sharedAudioCtx;
  } catch {
    return null;
  }
}

function playFeedbackTone(kind: 'ok' | 'error') {
  try {
    const ctx = unlockAndGetAudioContext();
    if (!ctx) return;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    if (kind === 'ok') {
      osc.type = 'sine';
      osc.frequency.setValueAtTime(1280, ctx.currentTime);
      gain.gain.setValueAtTime(0.075, ctx.currentTime);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.055);
    } else {
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(220, ctx.currentTime);
      gain.gain.setValueAtTime(0.06, ctx.currentTime);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.14);
    }
  } catch {
    // Ignore audio context autoplay errors
  }
}

function triggerHaptic(kind: 'ok' | 'error') {
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate(kind === 'ok' ? 45 : [50, 40, 50]);
    }
  } catch {
    // iOS Safari does not support navigator.vibrate — ignore silently
  }
}

function getCameraErrorGuidance(err: unknown): { cause: string; solution: string } {
  if (typeof window !== 'undefined' && !window.isSecureContext) {
    return {
      cause: 'آدرس فعلی با HTTPS باز نشده است.',
      solution:
        'در Android Chrome و iPhone Safari دسترسی به دوربین فقط از طریق HTTPS یا localhost مجاز است. برنامه را از آدرس امن HTTPS باز کنید یا از جستجوی دستی بارکد استفاده نمایید.',
    };
  }
  const name = err instanceof Error ? err.name : '';
  if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
    return {
      cause: 'اجازه دسترسی به دوربین داده نشده یا مسدود شده است.',
      solution:
        'در Chrome اندروید روی آیکن قفل/تنظیمات کنار آدرس بزنید و Camera را Allow کنید. در Safari آیفون از Settings ← Safari ← Camera گزینه Allow را انتخاب کرده و دوباره تلاش کنید.',
    };
  }
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
    return {
      cause: 'دوربین فعالی روی این دستگاه پیدا نشد.',
      solution: 'مطمئن شوید دستگاه دوربین دارد یا از «اسکن از عکس» و «جستجوی دستی» استفاده کنید.',
    };
  }
  if (name === 'NotReadableError' || name === 'TrackStartError') {
    return {
      cause: 'دوربین در حال حاضر توسط برنامه یا تماس دیگری اشغال است.',
      solution: 'برنامه‌های دیگر دوربین را ببندید و روی دکمه «تلاش دوباره» بزنید.',
    };
  }
  return {
    cause: 'راه‌اندازی دوربین با خطا مواجه شد.',
    solution: 'صفحه را یک‌بار تازه کنید یا از «اسکن از عکس» و «جستجوی دستی» استفاده نمایید.',
  };
}

export const CameraBarcodeScanner: React.FC<CameraBarcodeScannerProps> = ({
  open,
  onClose,
  onScanCode,
  soundEnabled = true,
  variant = 'modal',
  defaultContinuous = true,
  onManualSearch,
  dockedViewportClassName,
}) => {
  const isDocked = variant === 'docked';

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number | null>(null);
  const activeRef = useRef(false);
  const busyDecodingRef = useRef(false);
  const pausedForBackgroundRef = useRef(false);

  // Decoder engines (100% offline — zero network/CDN calls)
  const nativeDetectorRef = useRef<NativeBarcodeDetectorInstance | null>(null);
  const workerRef = useRef<Worker | null>(null);
  const workerSeqRef = useRef(1);
  const workerPendingRef = useRef<Map<number, (res: BarcodeWorkerResponse) => void>>(new Map());
  const workerFailedRef = useRef(false);
  const zxingReaderRef = useRef<BrowserMultiFormatReader | null>(null);

  // Fast duplicate-suppression map: DIFFERENT barcodes scan with 0ms gap!
  const lastSeenByCodeRef = useRef<Map<string, number>>(new Map());
  const onScanCodeRef = useRef(onScanCode);
  onScanCodeRef.current = onScanCode;
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const [engineLabel, setEngineLabel] = useState<DecoderEngine>('');
  const [starting, setStarting] = useState(false);
  const [pausedByBackground, setPausedByBackground] = useState(false);
  const [cameraError, setCameraError] = useState<{ cause: string; solution: string } | null>(null);
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [activeDeviceId, setActiveDeviceId] = useState<string>('');
  const [continuousMode, setContinuousMode] = useState(defaultContinuous);
  const [cooldownMs, setCooldownMs] = useState<number>(isDocked ? 900 : 1100);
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

  const ensureWorker = useCallback((): Worker | null => {
    if (workerFailedRef.current || typeof Worker === 'undefined') return null;
    if (workerRef.current) return workerRef.current;
    try {
      const worker = new Worker(new URL('../workers/barcodeDecoder.worker.ts', import.meta.url), {
        type: 'module',
      });
      worker.onmessage = (ev: MessageEvent<BarcodeWorkerResponse>) => {
        const res = ev.data;
        const resolver = workerPendingRef.current.get(res.id);
        if (resolver) {
          workerPendingRef.current.delete(res.id);
          resolver(res);
        }
      };
      worker.onerror = () => {
        workerFailedRef.current = true;
        for (const [, resolver] of workerPendingRef.current) {
          resolver({ id: -1, ok: false, error: 'worker error' });
        }
        workerPendingRef.current.clear();
        workerRef.current?.terminate();
        workerRef.current = null;
      };
      workerRef.current = worker;
      return worker;
    } catch {
      workerFailedRef.current = true;
      return null;
    }
  }, []);

  const callWorker = useCallback(
    (req: BarcodeWorkerRequest, transfer: Transferable[] = [], timeoutMs = 4000) => {
      const worker = ensureWorker();
      if (!worker) return Promise.resolve<BarcodeWorkerResponse>({ id: -1, ok: false, error: 'no worker' });
      return new Promise<BarcodeWorkerResponse>((resolve) => {
        const timer = window.setTimeout(() => {
          workerPendingRef.current.delete(req.id);
          resolve({ id: req.id, ok: false, error: 'timeout' });
        }, timeoutMs);
        workerPendingRef.current.set(req.id, (res) => {
          window.clearTimeout(timer);
          resolve(res);
        });
        worker.postMessage(req, transfer);
      });
    },
    [ensureWorker]
  );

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

  const triggerHit = useCallback((rawCode: string) => {
    const code = rawCode.trim();
    if (!code) return;

    const now = performance.now();
    const prevTime = lastSeenByCodeRef.current.get(code) ?? 0;
    if (now - prevTime < cooldownRef.current) {
      return;
    }
    lastSeenByCodeRef.current.set(code, now);

    // Keep memory flat across 500+ consecutive scans
    if (lastSeenByCodeRef.current.size > 80) {
      const cutoff = now - 6000;
      for (const [k, t] of lastSeenByCodeRef.current.entries()) {
        if (t < cutoff) lastSeenByCodeRef.current.delete(k);
      }
    }

    const result = onScanCodeRef.current(code, multiplierRef.current);
    setLastHit(result);
    setFlashState(result.ok ? 'ok' : 'error');
    if (result.ok) {
      setScanCount((c) => c + 1);
      triggerHaptic('ok');
    } else {
      triggerHaptic('error');
    }
    if (localSoundRef.current) {
      playFeedbackTone(result.ok ? 'ok' : 'error');
    }
    window.setTimeout(() => {
      setFlashState((cur) => (cur !== 'idle' ? 'idle' : cur));
    }, 260);

    if (result.ok && !continuousRef.current) {
      window.setTimeout(() => {
        onCloseRef.current();
      }, 160);
    }
  }, []);

  const acquireCameraStream = useCallback(async (preferredDeviceId?: string): Promise<MediaStream> => {
    const baseConstraints: MediaTrackConstraints = preferredDeviceId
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

    try {
      return await navigator.mediaDevices.getUserMedia({ audio: false, video: baseConstraints });
    } catch (firstErr) {
      // Retry with relaxed constraints for older iOS Safari / Android Chrome drivers
      const errName = firstErr instanceof Error ? firstErr.name : '';
      if (errName === 'NotAllowedError' || errName === 'PermissionDeniedError') {
        throw firstErr;
      }
      try {
        return await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: preferredDeviceId
            ? { deviceId: { ideal: preferredDeviceId } }
            : { facingMode: 'environment' },
        });
      } catch {
        return await navigator.mediaDevices.getUserMedia({ audio: false, video: true });
      }
    }
  }, []);

  const startCamera = useCallback(
    async (preferredDeviceId?: string) => {
      stopCamera();
      setCameraError(null);
      setPausedByBackground(false);
      pausedForBackgroundRef.current = false;
      setStarting(true);

      // Unlock AudioContext on iOS Safari when camera opens via user gesture
      unlockAndGetAudioContext();

      if (typeof window !== 'undefined' && !window.isSecureContext) {
        setStarting(false);
        setCameraError(getCameraErrorGuidance(null));
        return;
      }

      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        setStarting(false);
        setCameraError({
          cause: 'مرورگر فعلی از دسترسی مستقیم به دوربین پشتیبانی نمی‌کند.',
          solution:
            'برنامه را در Android Chrome یا iPhone Safari به‌روز شده (با HTTPS) باز کنید، یا از «اسکن از عکس» و «جستجوی دستی» استفاده نمایید.',
        });
        return;
      }

      try {
        const stream = await acquireCameraStream(preferredDeviceId);
        if (!videoRef.current) {
          for (const t of stream.getTracks()) t.stop();
          setStarting(false);
          return;
        }

        streamRef.current = stream;
        const videoEl = videoRef.current;
        videoEl.srcObject = stream;
        videoEl.setAttribute('playsinline', 'true');
        videoEl.setAttribute('webkit-playsinline', 'true');
        videoEl.muted = true;
        await videoEl.play();

        // Inspect camera capabilities: continuous autofocus, torch, zoom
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

        // 3-tier 100% offline engine selection:
        // 1) Native BarcodeDetector (Android Chrome hardware speed)
        // 2) zxing-wasm inside local Web Worker (iOS Safari / Firefox fast offline WASM)
        // 3) @zxing/browser pure-JS ROI fallback
        let engine: DecoderEngine = '';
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
            engine = 'native';
          } catch {
            nativeDetectorRef.current = null;
          }
        }

        if (!engine) {
          const workerInit = await callWorker({ id: workerSeqRef.current++, type: 'init' }, [], 6000);
          if (workerInit.ok) {
            engine = 'wasm-worker';
          }
        }

        if (!engine) {
          if (!zxingReaderRef.current) {
            zxingReaderRef.current = createFastZxingReader();
          }
          engine = 'zxing-js';
        }

        setEngineLabel(engine);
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
              // Crop central horizontal aim strip (82% width × 40% height) for much faster decode
              const vw = v.videoWidth;
              const vh = v.videoHeight;
              const cropW = Math.floor(vw * 0.82);
              const cropH = Math.floor(vh * 0.4);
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

                if (engine === 'native' && nativeDetectorRef.current) {
                  let hits = await nativeDetectorRef.current.detect(c);
                  if (hits.length > 0 && hits[0].rawValue) {
                    triggerHit(hits[0].rawValue);
                  } else {
                    hits = await nativeDetectorRef.current.detect(v);
                    if (hits.length > 0 && hits[0].rawValue) {
                      triggerHit(hits[0].rawValue);
                    }
                  }
                } else if (engine === 'wasm-worker') {
                  const imgData = ctx.getImageData(0, 0, targetW, targetH);
                  const buf = imgData.data.buffer;
                  const res = await callWorker(
                    {
                      id: workerSeqRef.current++,
                      type: 'decode',
                      width: targetW,
                      height: targetH,
                      data: buf,
                      tryHarder: false,
                    },
                    [buf],
                    2500
                  );
                  if (res.ok && res.text) {
                    triggerHit(res.text);
                  } else if (!res.ok && workerFailedRef.current) {
                    // Seamlessly drop down to pure-JS fallback if WASM worker crashed
                    if (!zxingReaderRef.current) {
                      zxingReaderRef.current = createFastZxingReader();
                    }
                    engine = 'zxing-js';
                    setEngineLabel('zxing-js');
                  }
                } else if (zxingReaderRef.current) {
                  try {
                    const res = zxingReaderRef.current.decodeFromCanvas(c);
                    const text = res.getText();
                    if (text) triggerHit(text);
                  } catch {
                    // NotFoundException expected on frames without a barcode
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
        setCameraError(getCameraErrorGuidance(err));
      }
    },
    [acquireCameraStream, callWorker, stopCamera, triggerHit]
  );

  // Start / stop camera when `open` changes
  useEffect(() => {
    if (!open) {
      stopCamera();
      setLastHit(null);
      setFlashState('idle');
      setPausedByBackground(false);
      pausedForBackgroundRef.current = false;
      return;
    }
    setLocalSound(soundEnabled);
    setContinuousMode(defaultContinuous);
    lastSeenByCodeRef.current.clear();
    void startCamera(activeDeviceId || undefined);

    return () => {
      stopCamera();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // Shut off camera immediately when app goes to background (call, lock screen, app switch)
  useEffect(() => {
    if (!open) return;

    const handleVisibilityChange = () => {
      if (document.hidden) {
        if (activeRef.current || streamRef.current) {
          pausedForBackgroundRef.current = true;
          stopCamera();
          setPausedByBackground(true);
        }
      } else if (pausedForBackgroundRef.current) {
        pausedForBackgroundRef.current = false;
        setPausedByBackground(false);
        void startCamera(activeDeviceId || undefined);
      }
    };

    const handlePageHide = () => {
      if (activeRef.current || streamRef.current) {
        pausedForBackgroundRef.current = true;
        stopCamera();
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('pagehide', handlePageHide);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('pagehide', handlePageHide);
    };
  }, [open, activeDeviceId, startCamera, stopCamera]);

  // Clean up Web Worker on unmount
  useEffect(() => {
    return () => {
      workerPendingRef.current.clear();
      workerRef.current?.terminate();
      workerRef.current = null;
    };
  }, []);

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
        const bitmap = await createImageBitmap(file);
        const c = document.createElement('canvas');
        const scale = Math.min(1, 1280 / Math.max(bitmap.width || 1, bitmap.height || 1));
        c.width = Math.max(1, Math.round(bitmap.width * scale));
        c.height = Math.max(1, Math.round(bitmap.height * scale));
        const ctx = c.getContext('2d');
        if (ctx) {
          ctx.drawImage(bitmap, 0, 0, c.width, c.height);
          const imgData = ctx.getImageData(0, 0, c.width, c.height);
          const buf = imgData.data.buffer;
          const res = await callWorker(
            {
              id: workerSeqRef.current++,
              type: 'decode',
              width: c.width,
              height: c.height,
              data: buf,
              tryHarder: true,
            },
            [buf],
            6000
          );
          if (res.ok && res.text) decoded = res.text;
        }
        bitmap.close();
      }
      if (!decoded) {
        const reader = zxingReaderRef.current ?? createFastZxingReader();
        zxingReaderRef.current = reader;
        const res = await reader.decodeFromImageUrl(url);
        decoded = res.getText();
      }
      if (decoded) {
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

  const engineDisplay =
    engineLabel === 'native'
      ? 'سخت‌افزاری فوق‌سریع'
      : engineLabel === 'wasm-worker'
        ? 'ZXing-WASM آفلاین (Worker)'
        : engineLabel === 'zxing-js'
          ? 'ZXing آفلاین (برش ROI)'
          : 'در حال آماده‌سازی...';

  const scannerBody = (
    <div
      className={
        isDocked
          ? 'bg-slate-950 text-white overflow-hidden flex flex-col w-full'
          : 'bg-slate-950 text-white border border-slate-700 rounded-2xl shadow-2xl w-full max-w-2xl overflow-hidden flex flex-col max-h-[94vh]'
      }
    >
      {/* Header Bar */}
      <div
        className={`bg-slate-900 border-b border-slate-800 flex items-center justify-between gap-2 shrink-0 ${
          isDocked ? 'px-3 py-2' : 'px-4 py-3'
        }`}
      >
        <div className="flex items-center gap-2 min-w-0">
          <div className="w-7 h-7 sm:w-8 sm:h-8 rounded-lg bg-teal-600/20 border border-teal-500/40 flex items-center justify-center shrink-0">
            <Camera className="w-4 h-4 text-teal-400" />
          </div>
          <div className="min-w-0">
            <h2 className={`${isDocked ? 'text-xs' : 'text-sm'} font-extrabold truncate`}>
              {isDocked ? 'اسکنر بارکد آفلاین' : 'اسکن سریع بارکد با دوربین'}
            </h2>
            <div className="text-[10px] text-slate-400 flex items-center gap-1.5 tabular-nums truncate">
              <span>{engineDisplay}</span>
              <span>·</span>
              <span>اسکن: {toPersianDigits(scanCount)}</span>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => {
              unlockAndGetAudioContext();
              setLocalSound((s) => !s);
            }}
            title={localSound ? 'قطع صدای بوق' : 'فعال‌سازی صدای بوق'}
            aria-label={localSound ? 'قطع صدای بوق' : 'فعال‌سازی صدای بوق'}
            className="p-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200"
          >
            {localSound ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4 text-slate-400" />}
          </button>
          {torchSupported && (
            <button
              type="button"
              onClick={() => void handleToggleTorch()}
              title="چراغ‌قوه دوربین"
              aria-label="چراغ‌قوه دوربین"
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
              aria-label="تعویض دوربین"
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
      <div
        className={`relative bg-black flex items-center justify-center overflow-hidden ${
          isDocked
            ? dockedViewportClassName || 'h-[36vh] min-h-[210px] max-h-[300px]'
            : 'flex-1 min-h-[260px] max-h-[420px]'
        }`}
      >
        <video
          ref={videoRef}
          muted
          autoPlay
          playsInline
          className="w-full h-full object-cover"
        />
        <canvas ref={canvasRef} className="hidden" />

        {/* Aim Reticle Overlay matching ROI strip (82% x 40%) */}
        {!cameraError && !pausedByBackground && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
            <div
              className={`relative w-[82%] h-[40%] rounded-xl border-2 transition-colors duration-150 ${
                flashState === 'ok'
                  ? 'border-emerald-400 shadow-[0_0_0_9999px_rgba(2,6,23,0.42),0_0_24px_rgba(52,211,153,0.75)]'
                  : flashState === 'error'
                    ? 'border-rose-500 shadow-[0_0_0_9999px_rgba(2,6,23,0.42),0_0_24px_rgba(244,63,94,0.75)]'
                    : 'border-teal-400/90 shadow-[0_0_0_9999px_rgba(2,6,23,0.48)]'
              }`}
            >
              <div
                className={`absolute left-2 right-2 top-1/2 -translate-y-1/2 h-[2px] ${
                  flashState === 'ok'
                    ? 'bg-emerald-400'
                    : flashState === 'error'
                      ? 'bg-rose-500'
                      : 'bg-rose-400/90 animate-pulse'
                }`}
              />
              <span className="absolute -top-0.5 -right-0.5 w-5 h-5 border-t-4 border-r-4 border-white rounded-tr-lg" />
              <span className="absolute -top-0.5 -left-0.5 w-5 h-5 border-t-4 border-l-4 border-white rounded-tl-lg" />
              <span className="absolute -bottom-0.5 -right-0.5 w-5 h-5 border-b-4 border-r-4 border-white rounded-br-lg" />
              <span className="absolute -bottom-0.5 -left-0.5 w-5 h-5 border-b-4 border-l-4 border-white rounded-bl-lg" />
            </div>
            <div className="absolute bottom-2 left-1/2 -translate-x-1/2 px-2.5 py-0.5 rounded-full bg-slate-950/75 border border-slate-700 text-[10px] text-slate-200 whitespace-nowrap flex items-center gap-1">
              <ScanLine className="w-3 h-3 text-teal-400" />
              <span>بارکد را درون کادر قرار دهید</span>
            </div>
          </div>
        )}

        {pausedByBackground && !cameraError && (
          <div className="absolute inset-0 bg-slate-950/90 flex flex-col items-center justify-center gap-2 text-xs text-slate-200">
            <Camera className="w-6 h-6 text-amber-400" />
            <span>دوربین در پس‌زمینه متوقف شد (صرفه‌جویی باتری)</span>
            <button
              type="button"
              onClick={() => void startCamera(activeDeviceId || undefined)}
              className="px-3.5 py-1.5 rounded-lg bg-teal-700 text-xs font-bold"
            >
              راه‌اندازی دوباره دوربین
            </button>
          </div>
        )}

        {starting && (
          <div className="absolute inset-0 bg-slate-950/80 flex flex-col items-center justify-center gap-2 text-xs text-slate-200">
            <Loader2 className="w-6 h-6 animate-spin text-teal-400" />
            <span>در حال اتصال به دوربین پشت...</span>
          </div>
        )}

        {cameraError && (
          <div className="absolute inset-0 bg-slate-950/95 p-4 flex flex-col items-center justify-center text-center gap-2 overflow-y-auto">
            <XCircle className="w-7 h-7 text-rose-400 shrink-0" />
            <p className="text-xs font-bold text-rose-200">{cameraError.cause}</p>
            <p className="text-[11px] leading-5 text-slate-300 max-w-md">{cameraError.solution}</p>
            <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
              <button
                type="button"
                onClick={() => void startCamera(activeDeviceId || undefined)}
                className="px-3 py-1.5 rounded-lg bg-teal-700 hover:bg-teal-600 text-xs font-bold"
              >
                تلاش دوباره
              </button>
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-bold"
              >
                <ImagePlus className="w-3.5 h-3.5" />
                <span>اسکن از عکس</span>
              </button>
              {onManualSearch && (
                <button
                  type="button"
                  onClick={() => onManualSearch('')}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-500 text-xs font-bold text-white"
                >
                  <Search className="w-3.5 h-3.5" />
                  <span>جستجوی دستی</span>
                </button>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Last Scan Result Banner */}
      {lastHit && (
        <div
          className={`px-3 py-2 flex items-center justify-between gap-2 text-xs border-t shrink-0 ${
            lastHit.ok
              ? 'bg-emerald-950/90 border-emerald-700 text-emerald-100'
              : 'bg-rose-950/90 border-rose-700 text-rose-100'
          }`}
        >
          <div className="flex items-center gap-2 min-w-0 flex-1">
            {lastHit.ok ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
            ) : (
              <XCircle className="w-4 h-4 text-rose-400 shrink-0" />
            )}
            <div className="min-w-0 truncate">
              <strong className="font-bold">{lastHit.label}</strong>
              {lastHit.sublabel && (
                <span className="text-[11px] opacity-85 mr-1.5 tabular-nums">
                  ({lastHit.sublabel})
                </span>
              )}
            </div>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            {!lastHit.ok && onManualSearch && lastHit.code !== '—' && (
              <button
                type="button"
                onClick={() => onManualSearch(lastHit.code)}
                className="px-2 py-1 rounded bg-white/15 hover:bg-white/25 text-[10px] font-bold text-white"
              >
                جستجوی دستی
              </button>
            )}
            <span className="font-mono text-[10px] opacity-80" dir="ltr">
              {lastHit.code}
            </span>
          </div>
        </div>
      )}

      {/* Hidden file input reused for both docked and modal photo scan fallback */}
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        onChange={(e) => void handleImagePick(e)}
        className="hidden"
      />

      {/* Compact controls bar for docked portrait mobile OR full footer for modal */}
      {isDocked ? (
        <div className="px-3 py-2 bg-slate-900 border-t border-slate-800 flex items-center justify-between gap-2 text-[11px] shrink-0">
          <div className="flex items-center gap-1 overflow-x-auto">
            {[1, 2, 5].map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => setMultiplier(m)}
                className={`px-2 py-1 rounded-md font-bold tabular-nums border shrink-0 ${
                  multiplier === m
                    ? 'bg-amber-500 text-slate-950 border-amber-400'
                    : 'bg-slate-800 text-slate-300 border-slate-700'
                }`}
              >
                {toPersianDigits(m)}×
              </button>
            ))}
            <button
              type="button"
              onClick={() => setContinuousMode((v) => !v)}
              className={`px-2 py-1 rounded-md font-bold border whitespace-nowrap shrink-0 ${
                continuousMode
                  ? 'bg-teal-700 text-white border-teal-600'
                  : 'bg-slate-800 text-slate-300 border-slate-700'
              }`}
            >
              {continuousMode ? 'پیوسته' : 'تک‌اسکن'}
            </button>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-100 font-semibold"
            >
              <ImagePlus className="w-3.5 h-3.5 text-teal-400" />
              <span>عکس</span>
            </button>
            {zoomRange && (
              <button
                type="button"
                onClick={() =>
                  void handleZoomChange(zoomValue >= 2 ? 1 : Math.min(zoomRange.max, zoomValue + 0.5))
                }
                className="px-2 py-1 rounded-md bg-slate-800 border border-slate-700 text-slate-200 font-bold tabular-nums"
                dir="ltr"
              >
                {zoomValue.toFixed(1)}×
              </button>
            )}
          </div>
        </div>
      ) : (
        <div className="p-3.5 bg-slate-900 border-t border-slate-800 space-y-3 text-xs shrink-0">
          <div className="flex flex-wrap items-center justify-between gap-2">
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

          <div className="flex flex-wrap items-center gap-2">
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
      )}
    </div>
  );

  if (isDocked) {
    return scannerBody;
  }

  return (
    <div
      className="fixed inset-0 z-[85] bg-slate-950/80 backdrop-blur-[2px] flex items-center justify-center p-2 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="اسکنر سریع بارکد با دوربین"
    >
      {scannerBody}
    </div>
  );
};
