/** Soft countdown ring for the presenter stage (no Lucide equivalent — permitted SVG). */
export function SoftTimerArc({ pct, remaining }: { pct: number; remaining: number }) {
  return (
    <div className="absolute top-[20px] right-[64px] z-10 flex items-center gap-3">
      <div className="relative w-[60px] h-[60px]">
        <svg viewBox="0 0 60 60" className="w-full h-full -rotate-90">
          <circle cx="30" cy="30" r="26" fill="none" stroke="var(--canvas-border)" strokeWidth="5" />
          <circle
            cx="30" cy="30" r="26" fill="none"
            stroke={pct > 0.25 ? 'var(--canvas-accent)' : '#EF4444'}
            strokeWidth="5"
            strokeDasharray={`${2 * Math.PI * 26}`}
            strokeDashoffset={`${2 * Math.PI * 26 * (1 - pct)}`}
            strokeLinecap="round"
            className="transition-[stroke-dashoffset] duration-1000"
          />
        </svg>
        <span className="absolute inset-0 flex items-center justify-center text-[14px] font-bold tabular-nums" style={{ color: 'var(--canvas-text)' }}>
          {Math.floor(remaining / 60)}:{String(remaining % 60).padStart(2, '0')}
        </span>
      </div>
    </div>
  )
}
