import { useEffect, useRef, useState } from 'react';
import { Camera, Search, X } from 'lucide-react';
import { Html5Qrcode } from 'html5-qrcode';

interface BarcodeScannerModalProps {
  onDetected: (barcode: string) => void;
  onFallbackLabelPhoto: () => void;
  onClose: () => void;
}

interface NativeBarcodeDetector {
  detect(source: HTMLVideoElement): Promise<{ rawValue?: string }[]>;
}

interface WindowWithBarcodeDetector extends Window {
  BarcodeDetector?: new (opts?: { formats?: string[] }) => NativeBarcodeDetector;
}

const READER_ELEMENT_ID = 'fitos-html5-qrcode-reader';

export function BarcodeScannerModal({
  onDetected,
  onFallbackLabelPhoto,
  onClose,
}: BarcodeScannerModalProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const html5Ref = useRef<Html5Qrcode | null>(null);
  const detectedRef = useRef(false);

  const [manualCode, setManualCode] = useState('');
  const [statusText, setStatusText] = useState('Запускаю камеру…');
  const [errorText, setErrorText] = useState<string | null>(null);
  const [mode, setMode] = useState<'native' | 'html5' | 'manual'>('native');

  function handleFound(raw: string) {
    const clean = raw.replace(/\s+/g, '').trim();
    if (!clean || detectedRef.current) return;
    detectedRef.current = true;
    onDetected(clean);
  }

  useEffect(() => {
    let cancelled = false;
    let rafId = 0;

    async function stopAll() {
      if (rafId) window.cancelAnimationFrame(rafId);
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
      }
      if (html5Ref.current) {
        try {
          if (html5Ref.current.isScanning) {
            await html5Ref.current.stop();
          }
          html5Ref.current.clear();
        } catch {
          // ignore cleanup errors
        }
        html5Ref.current = null;
      }
    }

    async function startHtml5Fallback() {
      if (cancelled) return;
      setMode('html5');
      setStatusText('Сканер (html5-qrcode): наведи на штрих-код');
      try {
        const scanner = new Html5Qrcode(READER_ELEMENT_ID);
        html5Ref.current = scanner;
        await scanner.start(
          { facingMode: 'environment' },
          { fps: 10, qrbox: { width: 240, height: 120 } },
          (decodedText) => {
            if (!cancelled) handleFound(decodedText);
          },
          () => {
            // ignore frame read errors
          },
        );
      } catch {
        if (!cancelled) {
          setMode('manual');
          setErrorText('Камера недоступна — введи код вручную или сфоткай этикетку.');
        }
      }
    }

    async function startNative() {
      const Detector = (window as WindowWithBarcodeDetector).BarcodeDetector;
      if (!Detector || !navigator.mediaDevices?.getUserMedia) {
        await startHtml5Fallback();
        return;
      }
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' } },
          audio: false,
        });
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play();
        }
        const detector = new Detector({
          formats: ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128'],
        });
        setMode('native');
        setStatusText('Наведи камеру на штрих-код');

        const scanLoop = async () => {
          if (cancelled || detectedRef.current) return;
          if (videoRef.current && videoRef.current.readyState >= 2) {
            try {
              const results = await detector.detect(videoRef.current);
              const first = results.find((r) => r.rawValue);
              if (first?.rawValue) {
                handleFound(first.rawValue);
                return;
              }
            } catch {
              // ignore single-frame error
            }
          }
          rafId = window.requestAnimationFrame(() => {
            void scanLoop();
          });
        };
        rafId = window.requestAnimationFrame(() => {
          void scanLoop();
        });
      } catch {
        await startHtml5Fallback();
      }
    }

    void startNative();
    return () => {
      cancelled = true;
      void stopAll();
    };
  }, []);

  function handleManualSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (manualCode.trim()) handleFound(manualCode);
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/85 p-4">
      <div className="w-full max-w-md rounded-2xl border border-zinc-800 bg-zinc-900 p-4">
        <div className="flex items-center justify-between">
          <h3 className="text-base font-bold text-zinc-50">Сканер штрих-кода</h3>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg bg-zinc-800 p-1.5 text-zinc-400"
            aria-label="Закрыть сканер"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <p className="mt-1 text-xs text-zinc-400">{errorText ?? statusText}</p>

        <div className="relative mt-3 overflow-hidden rounded-xl border border-zinc-800 bg-black">
          {mode === 'native' && (
            <video
              ref={videoRef}
              playsInline
              muted
              className="aspect-video w-full object-cover"
            />
          )}
          <div
            id={READER_ELEMENT_ID}
            className={mode === 'html5' ? 'w-full' : 'hidden'}
          />
          {mode === 'manual' && (
            <div className="flex aspect-video items-center justify-center px-6 text-center text-xs text-zinc-500">
              Камера не запустилась. Используй ввод кода ниже или фото этикетки.
            </div>
          )}
        </div>

        <form onSubmit={handleManualSubmit} className="mt-3 flex gap-2">
          <input
            type="text"
            inputMode="numeric"
            placeholder="Ввести штрих-код вручную"
            value={manualCode}
            onChange={(e) => setManualCode(e.target.value)}
            className="min-w-0 flex-1 rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2.5 text-sm text-zinc-100 placeholder:text-zinc-500 outline-none focus:border-emerald-500"
          />
          <button
            type="submit"
            className="inline-flex shrink-0 items-center gap-1 rounded-xl bg-emerald-500 px-3 py-2.5 text-xs font-bold text-zinc-950"
          >
            <Search className="h-4 w-4" />
            Найти
          </button>
        </form>

        <button
          type="button"
          onClick={onFallbackLabelPhoto}
          className="mt-2.5 flex w-full items-center justify-center gap-2 rounded-xl border border-zinc-700 bg-zinc-800 py-2.5 text-xs font-semibold text-zinc-200"
        >
          <Camera className="h-4 w-4 text-emerald-400" />
          Не нашёлся? Сфоткать этикетку (КБЖУ)
        </button>
      </div>
    </div>
  );
}
