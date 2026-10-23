export function AnexoMark({
  size = 24,
  className = 'ax-mark',
}: {
  size?: number;
  className?: string;
}) {
  return (
    <span
      className={className}
      style={{ width: size, height: size, fontSize: Math.max(9, Math.round(size * 0.5)) }}
      aria-hidden="true"
    >
      A
    </span>
  );
}
