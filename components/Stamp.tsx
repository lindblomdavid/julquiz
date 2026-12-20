const SHAPES = [
  { color: "var(--red)", fill: "var(--card)", label: "hjärta",
    svg: <path d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z" /> },
  { color: "var(--green)", fill: "var(--card)", label: "gran",
    svg: <path d="M12 1.5l5 7h-2.5l4.5 6h-3.5l4.5 5.5h-6.5V23h-3v-3H4l4.5-5.5H5l4.5-6H7z" /> },
  { color: "var(--ochre)", fill: "var(--ink)", label: "stjärna",
    svg: <path d="M12 17.27L18.18 21l-1.64-7.03L22 9.24l-7.19-.61L12 2 9.19 8.63 2 9.24l5.46 4.73L5.82 21z" /> },
  { color: "var(--blue)", fill: "var(--card)", label: "kula",
    svg: <><rect x="10" y="1.5" width="4" height="4" rx="1" /><circle cx="12" cy="14" r="8.5" /></> },
];

/**
 * A participant's Christmas seal. `n` is the participant's join order (0-based).
 * `size` is the width in px (or rem when `rem` is set). `empty` draws the dotted
 * outline used for someone who has not answered yet.
 */
export function Stamp({ n, size, rem = false, tilt = 0, empty = false, bg = "var(--paper)", className }: {
  n: number; size: number; rem?: boolean; tilt?: number; empty?: boolean; bg?: string; className?: string;
}) {
  const s = SHAPES[((n % 4) + 4) % 4];
  const u = (v: number) => (rem ? `${v / 16}rem` : `${v}px`);
  const border = Math.max(3, Math.round(size / 14));
  return (
    <span
      aria-hidden="true"
      className={className}
      style={{
        width: u(size), height: u(size * 1.17), flex: "none", boxSizing: "border-box",
        display: "inline-flex", alignItems: "center", justifyContent: "center",
        background: empty ? "transparent" : s.color,
        border: empty ? `${u(border)} dotted var(--muted)` : `${u(border)} dotted ${bg}`,
        transform: tilt ? `rotate(${tilt}deg)` : undefined,
      }}
    >
      {!empty && (
        <svg viewBox="0 0 24 24" width="50%" height="50%" fill={s.fill}>{s.svg}</svg>
      )}
    </span>
  );
}

export const tiltFor = (n: number) => [-3, 2, -1, 3, -2, 1][n % 6];
