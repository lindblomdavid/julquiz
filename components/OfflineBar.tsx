export function OfflineBar({ show }: { show: boolean }) {
  if (!show) return null;
  return <div className="offline" role="status">Tappade kontakten. Försöker igen …</div>;
}
