import { useEffect, useState } from 'react';

// Chrome/Edge/Samsung fire this event when the app can be installed. It can fire before React renders,
// so main.tsx stores it on window and we read it from there.
interface InstallPromptEvent extends Event { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> }
declare global { interface Window { __installPrompt?: InstallPromptEvent | null } }

export function captureInstallPrompt() {
  window.addEventListener('beforeinstallprompt', e => {
    e.preventDefault(); // we show our own button instead of the browser's mini-bar
    window.__installPrompt = e as InstallPromptEvent;
    window.dispatchEvent(new Event('installprompt-ready'));
  });
  window.addEventListener('appinstalled', () => { window.__installPrompt = null; window.dispatchEvent(new Event('installprompt-ready')); });
}

const isStandalone = () =>
  matchMedia('(display-mode: standalone)').matches || (navigator as unknown as { standalone?: boolean }).standalone === true;
const isIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

/** "Install app" button (Android/desktop) or Add-to-Home-Screen instructions (iPhone). Hidden once installed. */
export function InstallApp() {
  const [prompt, setPrompt] = useState(() => window.__installPrompt ?? null);
  useEffect(() => {
    const update = () => setPrompt(window.__installPrompt ?? null);
    window.addEventListener('installprompt-ready', update);
    return () => window.removeEventListener('installprompt-ready', update);
  }, []);

  if (isStandalone()) return null;
  if (prompt) return (
    <p className="install" style={{ textAlign: 'center' }}>
      <button className="btn ghost sm" id="installApp" onClick={async () => {
        await prompt.prompt();
        await prompt.userChoice;
        window.__installPrompt = null; setPrompt(null);
      }}>📲 Install app</button>
    </p>
  );
  if (isIOS()) return (
    <p className="small muted install" style={{ textAlign: 'center' }}>
      📲 To install on iPhone: open this page in <b>Safari</b>, tap <b>Share</b> <span aria-hidden>⬆️</span>, then <b>Add to Home Screen</b>.
    </p>
  );
  return null;
}
