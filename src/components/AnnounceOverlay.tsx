import { useEffect, useState } from 'react';
import confetti from 'canvas-confetti';
import type { Category } from '../lib';
import { DEFAULT_ANNOUNCE_HEADING } from '../lib';

const PHOTO = `${import.meta.env.BASE_URL}images/baby-girl.jpg`;

// Separate copy of the reveal screen, for the host's own choice. It has its own data (`announce`)
// and never touches voting or the vote-based reveal.
const COUNTDOWN_MS = 3000;
const SHOW_WITHIN_MS = 30_000; // people who open the page later than this just see it on the card

/** Which announced category (if any) should be shown full-screen right now. */
export function useAnnounceQueue(categories: Record<string, Category>, serverNow: () => number) {
  const [seen, setSeen] = useState<Set<string>>(new Set());
  const now = serverNow();
  const next = Object.entries(categories)
    .filter(([cid, c]) => typeof c.announce?.at === 'number' && now - c.announce.at < SHOW_WITHIN_MS && !seen.has(`${cid}:${c.announce.at}`))
    .sort((a, b) => a[1].announce!.at - b[1].announce!.at)[0];
  return {
    cat: next?.[1] ?? null,
    close: () => next && setSeen(s => new Set(s).add(`${next[0]}:${next[1].announce!.at}`)),
  };
}

/** Full-screen "And the winner is… 3, 2, 1" ending on the host's chosen name. No vote numbers. */
export function AnnounceOverlay({ cat, serverNow, onClose }: { cat: Category; serverNow: () => number; onClose: () => void }) {
  const announce = cat.announce!;
  const endsAt = announce.at + COUNTDOWN_MS;
  const [now, setNow] = useState(serverNow);
  useEffect(() => {
    const t = setInterval(() => {
      const n = serverNow();
      setNow(n);
      if (n >= endsAt) clearInterval(t);
    }, 100);
    return () => clearInterval(t);
  }, [endsAt, serverNow]);

  const done = now >= endsAt;
  useEffect(() => {
    if (!done || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const fire = (x: number) => confetti({ particleCount: 90, spread: 75, startVelocity: 45, origin: { x, y: 0.7 }, zIndex: 60 });
    fire(0.25); fire(0.75);
    const t = setTimeout(() => fire(0.5), 450);
    return () => clearTimeout(t);
  }, [done]);

  const name = cat.options?.[announce.winner]?.label ?? '';
  const heading = announce.heading || DEFAULT_ANNOUNCE_HEADING; // the host's own text, e.g. "Name is"
  const secondsLeft = Math.max(1, Math.min(3, Math.ceil((endsAt - now) / 1000)));
  return (
    <div className="reveal announce" role="dialog" aria-modal="true" aria-live="assertive">
      <div className="reveal-inner">
        {!done ? (
          <>
            <p className="reveal-lead announce-heading">{heading}…</p>
            <div className="reveal-count" key={secondsLeft}>{secondsLeft}</div>
          </>
        ) : (
          <div className="reveal-step">
            <p className="reveal-lead announce-heading top">{heading}</p>
            <img className="reveal-photo" src={PHOTO} alt="Baby girl" />
            <p className="reveal-name">{name}</p>
            <div style={{ height: 22 }} />
          </div>
        )}
        {!done && <img src={PHOTO} alt="" hidden />}{/* starts loading during the countdown */}
        {done && <button className="btn ghost" onClick={onClose} autoFocus>Close</button>}
      </div>
    </div>
  );
}
