import { useEffect, useRef, useState } from 'react';

/**
 * Reads a join code from scanned text. Accepts a LiveVote join link (…?join=ABC123) or a bare 6-character code.
 * Anything else (other websites, random text) is rejected, so a fake QR code can't send people to another site.
 */
export function parseJoinCode(text: string): string | null {
  const t = text.trim();
  try {
    const code = new URL(t).searchParams.get('join');
    if (code && /^[A-Z0-9]{6}$/i.test(code)) return code.toUpperCase();
  } catch { /* not a URL */ }
  return /^[A-Z0-9]{6}$/i.test(t) ? t.toUpperCase() : null;
}

/** Full-screen camera view that scans for a LiveVote QR code. */
export function QrScanner({ onCode, onClose }: { onCode: (code: string) => void; onClose: () => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const [error, setError] = useState('');
  const [hint, setHint] = useState('Point the camera at the QR code on the host’s screen');

  useEffect(() => {
    let stream: MediaStream | null = null;
    let frame = 0;
    let stopped = false;
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d', { willReadFrequently: true })!;

    (async () => {
      if (!navigator.mediaDevices?.getUserMedia) { setError('This browser can’t use the camera. Type the code instead.'); return; }
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
      } catch (e) {
        const name = (e as DOMException).name;
        setError(name === 'NotAllowedError'
          ? 'Camera access is blocked. Allow the camera for this site in your browser settings, or type the code instead.'
          : 'No camera found. Type the code instead.');
        return;
      }
      if (stopped) { stream.getTracks().forEach(t => t.stop()); return; }
      const v = video.current!;
      v.srcObject = stream;
      await v.play().catch(() => {});
      const jsQR = (await import('jsqr')).default; // loaded only when someone scans

      const tick = () => {
        if (stopped) return;
        if (v.readyState >= 2 && v.videoWidth) {
          const scale = Math.min(1, 640 / Math.max(v.videoWidth, v.videoHeight)); // smaller image = faster on phones
          canvas.width = Math.round(v.videoWidth * scale); canvas.height = Math.round(v.videoHeight * scale);
          ctx.drawImage(v, 0, 0, canvas.width, canvas.height);
          const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
          const found = jsQR(img.data, img.width, img.height, { inversionAttempts: 'dontInvert' });
          if (found?.data) {
            const code = parseJoinCode(found.data);
            if (code) { stopped = true; navigator.vibrate?.(60); onCode(code); return; }
            setHint('That isn’t a LiveVote QR code. Scan the code shown by the host.');
          }
        }
        frame = requestAnimationFrame(tick);
      };
      tick();
    })();

    return () => { stopped = true; cancelAnimationFrame(frame); stream?.getTracks().forEach(t => t.stop()); };
  }, [onCode]);

  return (
    <div className="scanner" role="dialog" aria-modal="true" aria-label="Scan QR code">
      {error ? (
        <div className="scanner-msg">
          <div style={{ fontSize: '2.4rem' }}>📷</div>
          <p>{error}</p>
        </div>
      ) : (
        <>
          <video ref={video} className="scanner-video" playsInline muted />
          <div className="scanner-frame" aria-hidden />
          <p className="scanner-hint" id="scanHint">{hint}</p>
        </>
      )}
      <button className="btn scanner-close" id="scanClose" onClick={onClose}>Cancel</button>
    </div>
  );
}
