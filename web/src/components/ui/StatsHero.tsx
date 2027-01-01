import { Link } from 'react-router-dom';

interface StatItem {
  label: string;
  value: string | number;
  /** Page with more about this number. */
  to?: string;
}

interface StatsHeroProps {
  title: string;
  subtitle: string;
  stats: StatItem[];
  /** Optional freshness line (e.g. stale snapshot age). */
  note?: string | null;
  noteTone?: 'default' | 'warning';
}

/**
 * Compact page header — one row of title + inline stats.
 * Replaced the old ~250px hero block (giant h1 + 4 stat boxes) so the actual
 * list/table content sits above the fold instead of being pushed down.
 */
export function StatsHero({ title, subtitle, stats, note, noteTone = 'default' }: StatsHeroProps) {
  return (
    <div className="mb-4 flex flex-col lg:flex-row lg:items-end lg:justify-between gap-x-10 gap-y-3">
      <div className="min-w-0">
        <h1 className="text-[26px] sm:text-4xl font-black text-white leading-[1.1]">{title}</h1>
        <p className="mt-1.5 text-[15px] sm:text-[17px] leading-snug text-gray-300">{subtitle}</p>
        {note && (
          <p className={`mt-1.5 text-sm ${noteTone === 'warning' ? 'text-amber-400' : 'text-gray-400'}`}>
            {note}
          </p>
        )}
      </div>

      {/* min-h reserves the row while stats load (CLS). */}
      <div className="flex flex-wrap items-baseline gap-x-5 gap-y-1 min-h-6 text-[15px] text-gray-400">
        {stats.map((stat) => (
          <span key={stat.label} className="whitespace-nowrap">
            <span className="font-bold text-white tabular-nums">
              {typeof stat.value === 'number' ? stat.value.toLocaleString('en-US') : stat.value}
            </span>{' '}
            {stat.to ? (
              <Link to={stat.to} className="text-copper-text underline underline-offset-4 hover:text-white">
                {stat.label}
              </Link>
            ) : (
              stat.label
            )}
          </span>
        ))}
      </div>
    </div>
  );
}
