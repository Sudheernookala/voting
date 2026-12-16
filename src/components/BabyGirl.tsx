/** Baby girl illustration for the Announce screen (drawn for this app; no external image). */
export function BabyGirl({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 220 220" role="img" aria-label="Baby girl">
      <defs><clipPath id="babyFrame"><circle cx="110" cy="110" r="104" /></clipPath></defs>
      {/* round frame */}
      <circle cx="110" cy="110" r="104" fill="#ffe3ef" opacity=".3" />
      <g clipPath="url(#babyFrame)">
      {/* swaddle blanket */}
      <path d="M30 230 C34 162 68 136 110 136 C152 136 186 162 190 230 Z" fill="#ff8fbd" />
      <path d="M56 230 C66 178 90 160 110 160 C130 160 154 178 164 230 Z" fill="#ffb8d6" />
      <path d="M84 168 Q110 182 136 168" fill="none" stroke="#ff8fbd" strokeWidth="5" strokeLinecap="round" />
      {/* ears */}
      <circle cx="56" cy="100" r="13" fill="#f6c7aa" />
      <circle cx="164" cy="100" r="13" fill="#f6c7aa" />
      {/* head */}
      <circle cx="110" cy="96" r="56" fill="#ffd9c2" />
      {/* hair curl */}
      <path d="M108 42 C98 30 112 22 120 30 C126 36 118 44 112 40" fill="none" stroke="#7a4a2e" strokeWidth="5" strokeLinecap="round" />
      {/* bow */}
      <g transform="translate(70 52) rotate(-18)">
        <path d="M0 0 L-24 -14 L-24 14 Z" fill="#ff4f97" stroke="#ff4f97" strokeWidth="6" strokeLinejoin="round" />
        <path d="M0 0 L24 -14 L24 14 Z" fill="#ff4f97" stroke="#ff4f97" strokeWidth="6" strokeLinejoin="round" />
        <circle r="8" fill="#ff2e80" />
      </g>
      {/* closed, happy eyes */}
      <path d="M80 98 Q90 108 100 98" fill="none" stroke="#5a3a2e" strokeWidth="5" strokeLinecap="round" />
      <path d="M120 98 Q130 108 140 98" fill="none" stroke="#5a3a2e" strokeWidth="5" strokeLinecap="round" />
      {/* cheeks */}
      <ellipse cx="76" cy="118" rx="11" ry="7" fill="#ff8fa8" opacity=".55" />
      <ellipse cx="144" cy="118" rx="11" ry="7" fill="#ff8fa8" opacity=".55" />
      {/* smile */}
      <path d="M100 124 Q110 132 120 124" fill="none" stroke="#c45a5a" strokeWidth="4.5" strokeLinecap="round" />
      </g>
      <circle cx="110" cy="110" r="104" fill="none" stroke="#ffb8d6" strokeWidth="4" />
    </svg>
  );
}
