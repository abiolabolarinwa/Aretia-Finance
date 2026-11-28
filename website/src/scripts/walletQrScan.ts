/**
 * Pay > Send: scan a QR code to fill in who to pay. Inside the Android or iPhone app, Google's ML Kit scanner (the
 * @capacitor-mlkit/barcode-scanning plugin) opens its own full-screen camera; in a phone browser that has a built-in QR reader
 * (BarcodeDetector), the camera opens over the page. Nothing scanned leaves the phone: the code is read on the device and only fills the
 * recipient box (and the amount, when a Solana Pay code carries one), and the usual checks and review still apply.
 */
import { isSolanaAddress } from './walletTools';

export interface Scanned {
  address: string;
  /** 'solana' for a Solana address or name, 'evm' for a 0x address. */
  kind: 'solana' | 'evm';
  /** An amount the code asks for (Solana Pay only), as typed text. */
  amount: string | null;
  /** The token the code asks for (Solana Pay `spl-token`), when it names one. */
  token: string | null;
}

const EVM = /^0x[0-9a-fA-F]{40}$/;

/** What a scanned code means for a payment, or null when it holds no address. Pure. */
export function parseScanned(raw: string): Scanned | null {
  const v = raw.trim();
  if (!v || v.length > 2048) return null;
  if (EVM.test(v)) return { address: v, kind: 'evm', amount: null, token: null };
  if (isSolanaAddress(v)) return { address: v, kind: 'solana', amount: null, token: null };
  // Solana Pay: solana:<recipient>?amount=1.5&spl-token=<mint>
  const sol = /^solana:([1-9A-HJ-NP-Za-km-z]{32,44})(?:\?(.*))?$/i.exec(v);
  if (sol && isSolanaAddress(sol[1]!)) {
    const q = new URLSearchParams(sol[2] ?? '');
    const amount = q.get('amount');
    const token = q.get('spl-token');
    return { address: sol[1]!, kind: 'solana', amount: amount && /^\d*\.?\d+$/.test(amount) ? amount : null, token: token && isSolanaAddress(token) ? token : null };
  }
  // Ethereum-style payment links: ethereum:<address>[@chainId][/function][?...]. Only the address is taken: an amount in such a link is
  // in the token's smallest unit and is left for the person to type.
  const eth = /^ethereum:(?:pay-)?(0x[0-9a-fA-F]{40})(?:[@/?].*)?$/i.exec(v);
  if (eth) return { address: eth[1]!, kind: 'evm', amount: null, token: null };
  return null;
}

interface MlKit {
  isSupported(): Promise<{ supported: boolean }>;
  startScan?(o: { formats: string[]; lensFacing?: string }): Promise<void>;
  stopScan?(): Promise<void>;
  addListener?(event: 'barcodesScanned', fn: (e: { barcodes: { rawValue?: string }[] }) => void): Promise<{ remove(): Promise<void> | void }> | { remove(): Promise<void> | void };
  isGoogleBarcodeScannerModuleAvailable?(): Promise<{ available: boolean }>;
  installGoogleBarcodeScannerModule?(): Promise<void>;
  requestPermissions?(): Promise<{ camera: string }>;
  scan(o: { formats: string[] }): Promise<{ barcodes: { rawValue?: string }[] }>;
}

const native = (): { platform: string; kit: MlKit } | null => {
  const cap = (window as unknown as { Capacitor?: { isNativePlatform?: () => boolean; getPlatform?: () => string; Plugins?: { BarcodeScanner?: MlKit } } }).Capacitor;
  const kit = cap?.Plugins?.BarcodeScanner;
  return cap?.isNativePlatform?.() && kit ? { platform: cap.getPlatform?.() ?? '', kit } : null;
};

interface Detector {
  detect(source: CanvasImageSource): Promise<{ rawValue: string }[]>;
}
type DetectorCtor = new (o: { formats: string[] }) => Detector;
const browserDetector = (): DetectorCtor | null => {
  const D = (window as unknown as { BarcodeDetector?: DetectorCtor }).BarcodeDetector;
  return D && typeof navigator.mediaDevices?.getUserMedia === 'function' ? D : null;
};

/** Whether this phone can scan here (the app with its scanner, or a browser with a QR reader and a camera). */
export const canScan = (): boolean => native() !== null || browserDetector() !== null;

export type ScanResult = { ok: true; text: string } | { ok: false; reason: string };

/** Opens the camera and resolves with the first QR code read, or the plain reason there is none (closed, no permission...). */
export async function scanQr(): Promise<ScanResult> {
  const n = native();
  if (n) {
    // Aretia's own camera screen first (no Google wording on it); Google's ready-made scanner only if that cannot start.
    if (n.kit.startScan && n.kit.addListener) {
      const own = await appScan(n.kit);
      if (own) return own;
    }
    try {
      if (n.platform === 'android' && n.kit.isGoogleBarcodeScannerModuleAvailable) {
        const { available } = await n.kit.isGoogleBarcodeScannerModuleAvailable();
        if (!available) {
          await n.kit.installGoogleBarcodeScannerModule?.();
          return { ok: false, reason: 'The scanner is being added to your phone by Google Play. Try again in a moment.' };
        }
      } else if (n.kit.requestPermissions) {
        const { camera } = await n.kit.requestPermissions();
        if (camera !== 'granted' && camera !== 'limited') return { ok: false, reason: 'Allow Aretia to use the camera in your phone settings, then try again.' };
      }
      const { barcodes } = await n.kit.scan({ formats: ['QR_CODE'] });
      const text = barcodes.find((b) => b.rawValue)?.rawValue;
      return text ? { ok: true, text } : { ok: false, reason: '' };
    } catch (e) {
      const m = String((e as Error)?.message ?? e);
      return { ok: false, reason: /cancel/i.test(m) ? '' : 'The scanner could not start. Paste the address instead.' };
    }
  }
  const D = browserDetector();
  if (!D) return { ok: false, reason: 'Scanning is not available here. Paste the address instead.' };
  return browserScan(D);
}

/** A frame, a line of help and Close, drawn over the camera (the browser's view, or the app's camera behind the page). */
function scanFrame(onClose: () => void, app: boolean): { box: HTMLElement; video: HTMLVideoElement } {
  const box = document.createElement('div');
  box.className = app ? 'wqr wqr--app' : 'wqr';
  const video = document.createElement('video');
  video.className = 'wqr__video';
  video.muted = true;
  video.playsInline = true;
  video.setAttribute('playsinline', '');
  const frame = document.createElement('div');
  frame.className = 'wqr__frame';
  const hint = document.createElement('p');
  hint.className = 'wqr__hint';
  hint.textContent = 'Point the camera at a QR code';
  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'wqr__close';
  close.textContent = 'Close';
  close.addEventListener('click', onClose);
  box.append(...(app ? [] : [video]), frame, hint, close);
  document.body.append(box);
  return { box, video };
}

/**
 * In the app: the camera runs behind the page (the plugin's startScan) and the page shows only Aretia's frame over it, so there is no
 * Google screen. Returns null when this way cannot start (no camera permission given, or the plugin refuses), and the caller falls back.
 */
async function appScan(kit: MlKit): Promise<ScanResult | null> {
  try {
    const perm = await Promise.resolve(kit.requestPermissions?.());
    if (perm && perm.camera !== 'granted' && perm.camera !== 'limited') return { ok: false, reason: 'Allow Aretia to use the camera in your phone settings, then try again.' };
  } catch {
    return null;
  }
  return new Promise<ScanResult | null>((resolve) => {
    const html = document.documentElement;
    let done = false;
    let handle: { remove(): Promise<void> | void } | null = null;
    const finish = (r: ScanResult | null): void => {
      if (done) return;
      done = true;
      html.classList.remove('is-qr-scanning');
      ui.box.remove();
      window.removeEventListener('hashchange', onLeave);
      try {
        void Promise.resolve(handle?.remove()).catch(() => undefined);
        void Promise.resolve(kit.stopScan?.()).catch(() => undefined);
      } catch {
        // the camera stops with the page anyway
      }
      resolve(r);
    };
    // The phone's Back button moves the page: the scan ends with it.
    const onLeave = (): void => finish({ ok: false, reason: '' });
    const ui = scanFrame(() => finish({ ok: false, reason: '' }), true);
    html.classList.add('is-qr-scanning');
    window.addEventListener('hashchange', onLeave);
    Promise.resolve(
      kit.addListener!('barcodesScanned', (e) => {
        const text = e?.barcodes?.find((b) => b.rawValue)?.rawValue;
        if (text) finish({ ok: true, text });
      }),
    )
      .then((h) => {
        handle = h;
        if (done) void Promise.resolve(h.remove()).catch(() => undefined);
        return kit.startScan!({ formats: ['QR_CODE'], lensFacing: 'BACK' });
      })
      .catch(() => finish(null));
  });
}

/** A camera view over the page that reads QR codes with the browser's own reader. Tap Close or anywhere outside the frame to stop. */
function browserScan(D: DetectorCtor): Promise<ScanResult> {
  return new Promise((resolve) => {
    const { box, video } = scanFrame(() => finish({ ok: false, reason: '' }), false);
    let stream: MediaStream | null = null;
    let done = false;
    const finish = (r: ScanResult): void => {
      if (done) return;
      done = true;
      stream?.getTracks().forEach((t) => t.stop());
      box.remove();
      resolve(r);
    };
    const detector = new D({ formats: ['qr_code'] });
    navigator.mediaDevices
      .getUserMedia({ video: { facingMode: 'environment' }, audio: false })
      .then(async (s) => {
        stream = s;
        video.srcObject = s;
        await video.play();
        const tick = async (): Promise<void> => {
          if (done) return;
          try {
            const found = await detector.detect(video);
            const text = found.find((f) => f.rawValue)?.rawValue;
            if (text) return finish({ ok: true, text });
          } catch {
            // a frame that could not be read; try the next
          }
          window.setTimeout(() => void tick(), 180);
        };
        void tick();
      })
      .catch(() => finish({ ok: false, reason: 'Allow the camera for this site, then try again.' }));
  });
}
