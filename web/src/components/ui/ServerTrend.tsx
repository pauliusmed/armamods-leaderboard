const WIDTH = 72;
const HEIGHT = 28;
/** One server more or less is a huge percentage of a small count. */
const MIN_SERVERS_FOR_PERCENT = 20;

function linePoints(values: number[]): string {
  const high = Math.max(...values);
  const low = Math.min(...values);
  // At least 5% of the height range, so that tiny changes do not look like a crash.
  const range = Math.max(high - low, high * 0.05, 1);
  const middle = (high + low) / 2;
  return values
    .map((value, i) => {
      const x = 2 + (i * (WIDTH - 4)) / (values.length - 1);
      const y = HEIGHT / 2 - ((value - middle) / range) * (HEIGHT - 6);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');
}

/** Line and change of a mod's server count over the last 7 full days. */
export function ServerTrend({ values }: { values?: number[] }) {
  if (!values || values.length < 2) return <span className="text-gray-400">–</span>;
  const first = values[0];
  const last = values[values.length - 1];
  const percent = first >= MIN_SERVERS_FOR_PERCENT ? ((last - first) / first) * 100 : null;
  const rounded = percent === null ? null : Math.abs(percent).toFixed(1);
  const arrow = rounded === '0.0' ? '' : last > first ? '↑ ' : '↓ ';
  const label = `Servers: ${first.toLocaleString('en-US')} to ${last.toLocaleString('en-US')} in ${values.length} days`;

  return (
    <span role="img" aria-label={label} title={label} className="flex items-center gap-2.5">
      <svg width={WIDTH} height={HEIGHT} viewBox={`0 0 ${WIDTH} ${HEIGHT}`} aria-hidden="true" className="shrink-0 text-copper-text">
        <polyline points={linePoints(values)} fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
      </svg>
      {rounded !== null && (
        <span className="whitespace-nowrap font-mono text-sm tabular-nums text-gray-300">{arrow}{rounded}%</span>
      )}
    </span>
  );
}
