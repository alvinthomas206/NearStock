'use client';

import { useEffect, useRef, useState } from 'react';
import { normalizeCheckoutCode } from '@/lib/checkout-code';
import { Button } from '@/components/ui/button';

export function CheckoutScanner({ onCode, onClose }: { onCode: (code: string) => void; onClose: () => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const onScan = useRef(onCode);
  onScan.current = onCode;
  const [status, setStatus] = useState('Starting camera…');

  useEffect(() => {
    const target = video.current;
    if (!target) return;
    let active = true;
    let stream: MediaStream | undefined;
    let stop: (() => void) | undefined;
    const closeCamera = () => {
      stop?.();
      stream?.getTracks().forEach((track) => track.stop());
      target.srcObject = null;
    };

    async function scan() {
      try {
        if (!navigator.mediaDevices?.getUserMedia) {
          setStatus('Camera access requires HTTPS or localhost. You can still paste the code.');
          return;
        }
        const [{ BrowserMultiFormatReader }, { BarcodeFormat, DecodeHintType }] = await Promise.all([
          import('@zxing/browser'), import('@zxing/library'),
        ]);
        if (!active) return;
        const media = await navigator.mediaDevices.getUserMedia({
          audio: false, video: { facingMode: { ideal: 'environment' } },
        });
        if (!active) {
          media.getTracks().forEach((track) => track.stop());
          return;
        }
        stream = media;
        const reader = new BrowserMultiFormatReader(new Map([
          [DecodeHintType.POSSIBLE_FORMATS, [BarcodeFormat.QR_CODE, BarcodeFormat.CODE_128]],
        ]));
        const controls = await reader.decodeFromStream(media, target!, (result, _error, scanner) => {
          if (!active || !result) return;
          const code = normalizeCheckoutCode(result.getText());
          if (!code) {
            setStatus('Show a NearStock customer checkout QR or barcode.');
            return;
          }
          active = false;
          scanner.stop();
          closeCamera();
          onScan.current(code);
        });
        stop = () => controls.stop();
        if (active) setStatus('Align the customer QR or barcode in the camera.');
        else closeCamera();
      } catch {
        closeCamera();
        if (active) setStatus('Could not open the camera. Check browser permission or paste the code.');
      }
    }
    void scan();
    return () => { active = false; closeCamera(); };
  }, []);

  return <div className="space-y-2">
    <video ref={video} muted playsInline aria-label="Checkout code camera" className="aspect-video w-full max-w-sm rounded-xl bg-slate-900 object-cover" />
    <p role="status" className="text-sm text-slate-700">{status}</p>
    <Button type="button" variant="outline" size="sm" onClick={onClose}>Close camera</Button>
  </div>;
}
