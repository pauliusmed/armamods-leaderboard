/** Total players chart — separate file so Recharts loads only when it mounts. */
import { AreaChart, Area, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer } from 'recharts';
import type { PlayerChartPoint, PlayerRange } from '../../lib/playerStats';

interface PlayersChartProps {
  points: PlayerChartPoint[];
  range: PlayerRange;
}

const AXIS_TICK = { fontSize: 13, fill: '#A4ABB6', fontWeight: 500 };

function formatTick(seconds: number, range: PlayerRange): string {
  const date = new Date(seconds * 1000);
  return range === '24h'
    ? date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    : date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
}

function formatLabel(seconds: number, range: PlayerRange): string {
  const date = new Date(seconds * 1000);
  return range === '1y'
    ? `${date.toLocaleDateString('en-GB', { dateStyle: 'medium' })}, daily peak`
    : date.toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' });
}

export default function PlayersChart({ points, range }: PlayersChartProps) {
  return (
    <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={0}>
      <AreaChart data={points} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
        <CartesianGrid strokeDasharray="3 3" stroke="#2A3A4A" vertical={false} />
        <XAxis
          dataKey="time"
          type="number"
          scale="time"
          domain={['dataMin', 'dataMax']}
          tickFormatter={(value) => formatTick(Number(value), range)}
          tick={AXIS_TICK}
          axisLine={false}
          tickLine={false}
          minTickGap={36}
        />
        <YAxis
          domain={[0, 'auto']}
          tickFormatter={(value) => Number(value).toLocaleString('en-US')}
          tick={AXIS_TICK}
          axisLine={false}
          tickLine={false}
          width={56}
        />
        <Tooltip
          content={({ active, payload }) => {
            const point = payload?.[0]?.payload as PlayerChartPoint | undefined;
            if (!active || point?.players == null) return null;
            return (
              <div className="border border-white/10 bg-surface-elevated px-3 py-2 text-sm">
                <p className="text-gray-300">{formatLabel(point.time, range)}</p>
                <p className="mt-1 font-bold text-white">{point.players.toLocaleString('en-US')} players</p>
              </div>
            );
          }}
        />
        <Area
          type="monotone"
          dataKey="players"
          stroke="#D3935F"
          strokeWidth={2.5}
          fill="#D3935F"
          fillOpacity={0.12}
          dot={points.length < 3}
          activeDot={{ r: 5, fill: '#D3935F', stroke: '#101923', strokeWidth: 2 }}
          isAnimationActive={false}
        />
      </AreaChart>
    </ResponsiveContainer>
  );
}
