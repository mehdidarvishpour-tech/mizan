/// <reference lib="webworker" />
import { prepareZXingModule, readBarcodes } from 'zxing-wasm/reader';

const LOCAL_WASM_URL = '/wasm/zxing_reader.wasm';

const RETAIL_FORMATS = [
  'EAN13',
  'EAN8',
  'UPCA',
  'UPCE',
  'Code128',
  'Code39',
  'Code93',
  'ITF',
  'Codabar',
  'QRCode',
] as const;

let initPromise: Promise<void> | null = null;

async function ensureModuleReady(): Promise<void> {
  if (!initPromise) {
    initPromise = prepareZXingModule({
      overrides: {
        // Strictly load WASM from local PWA-cached asset — zero CDN/internet dependency.
        locateFile: (file: string) => {
          if (file.endsWith('.wasm')) return LOCAL_WASM_URL;
          return file;
        },
      },
      fireImmediately: true,
    })
      .then(() => undefined)
      .catch((err) => {
        initPromise = null;
        throw err;
      });
  }
  return initPromise;
}

export interface BarcodeWorkerDecodeRequest {
  id: number;
  type: 'decode';
  width: number;
  height: number;
  data: ArrayBuffer;
  tryHarder?: boolean;
}

export interface BarcodeWorkerInitRequest {
  id: number;
  type: 'init';
}

export type BarcodeWorkerRequest = BarcodeWorkerDecodeRequest | BarcodeWorkerInitRequest;

export interface BarcodeWorkerResponse {
  id: number;
  ok: boolean;
  text?: string;
  format?: string;
  error?: string;
}

self.onmessage = async (event: MessageEvent<BarcodeWorkerRequest>) => {
  const msg = event.data;
  if (!msg) return;

  try {
    await ensureModuleReady();
    if (msg.type === 'init') {
      const reply: BarcodeWorkerResponse = { id: msg.id, ok: true };
      self.postMessage(reply);
      return;
    }

    const clamped = new Uint8ClampedArray(msg.data);
    const imageData = new ImageData(clamped, msg.width, msg.height);
    const results = await readBarcodes(imageData, {
      formats: [...RETAIL_FORMATS],
      tryHarder: Boolean(msg.tryHarder),
      tryRotate: true,
      tryInvert: false,
      maxNumberOfSymbols: 1,
    });

    const hit = results.find((r) => r.isValid && r.text && r.text.trim().length > 0) ?? results[0];
    const reply: BarcodeWorkerResponse = {
      id: msg.id,
      ok: true,
      text: hit?.text?.trim() || '',
      format: hit?.format || undefined,
    };
    self.postMessage(reply);
  } catch (err) {
    const reply: BarcodeWorkerResponse = {
      id: msg.id,
      ok: false,
      error: err instanceof Error ? err.message : 'WASM decode error',
    };
    self.postMessage(reply);
  }
};
