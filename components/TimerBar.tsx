export function TimerBar({ fraction, height }: { fraction: number; height: string }) {
  return (
    <div aria-hidden="true" className="timerbar" style={{ height }}>
      <div style={{ width: `${Math.max(0, Math.min(1, fraction)) * 100}%`, height }} />
    </div>
  );
}
