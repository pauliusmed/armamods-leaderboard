import { Link } from 'react-router-dom';
import type { TrendingMod } from '../types';
import type { GameType } from '../api/client';
import { ModThumbnail } from './ui/ModThumbnail';
import { ModAuthorCell } from './ui/ModAuthorCell';
import { useWorkshopStatus } from '../hooks/useWorkshopStatus';
import { ModWorkshopStatusBadge } from './ui/ModWorkshopStatus';
import { ModActions } from './ui/ModActions';

type TrendCategory = 'rising' | 'falling' | 'new';

interface TrendRowProps {
  mod: TrendingMod;
  category: TrendCategory;
  game?: GameType;
  isFavorite?: boolean;
  onToggleFavorite?: () => void;
  pinned?: boolean;
}

/**
 * Dense trending row — mirrors the mod/server tables, with a Change column
 * that is the whole point of trending: rank movement (green up / red down),
 * or a "New" badge for freshly detected mods.
 */
export function TrendRow({
  mod,
  category,
  game = 'reforger',
  isFavorite = false,
  onToggleFavorite,
  pinned = false,
}: TrendRowProps) {
  const gp = game === 'reforger' ? '' : `/${game}`;
  const rank = mod.overallRank ?? mod.currentRank;
  const isTop3 = rank != null && rank <= 3;

  const prevRank = mod.prevRank;
  const currentRank = mod.currentRank;
  const hasChange = category !== 'new' && prevRank != null && currentRank != null;
  const delta = hasChange ? (prevRank as number) - (currentRank as number) : 0; // positive = rising
  const magnitude = Math.abs(delta);
  const { status: workshopStatus, isUnavailable: workshopUnavailable } = useWorkshopStatus(
    mod.id,
    game,
    mod.workshopStatus !== undefined ? { initialStatus: mod.workshopStatus } : undefined
  );

  return (
    <tr
      className={`group border-b border-white/5 hover:bg-surface-elevated transition-colors ${
        pinned ? 'bg-tactical-orange/[0.04]' : ''
      }`}
    >
      {/* Rank */}
      <td className="py-3 md:py-2.5 pl-4 pr-2 align-middle">
        <span
          className={`font-mono text-sm tabular-nums ${
            isTop3 ? 'text-copper-text font-bold' : 'text-gray-400'
          }`}
        >
          {rank ?? '–'}
        </span>
      </td>

      {/* Module name — thumbnail + primary CTA */}
      <td className="py-3 md:py-2.5 pr-4 align-middle">
        <div className="flex items-center gap-2.5 min-w-0">
          <ModThumbnail modId={mod.id} modName={mod.name} game={game} size="sm" thumbnailUrl={mod.thumbnail} />
          <div className="min-w-0">
            <Link
              to={`${gp}/mod/${mod.id}`}
              className="block text-[15px] font-bold text-white group-hover:text-copper-text transition-colors line-clamp-1"
              title={mod.name}
            >
              {mod.name}
            </Link>
            <ModAuthorCell
              modId={mod.id}
              game={game}
              author={mod.author}
              className="mt-0.5"
            />
            <ModWorkshopStatusBadge status={workshopStatus} game={game} className="mt-0.5" />
          </div>
        </div>
      </td>

      {/* Change — the trending signal */}
      <td className="py-3 md:py-2.5 px-4 align-middle whitespace-nowrap">
        {category === 'new' ? (
          <span className="text-sm font-medium text-copper-text">New</span>
        ) : hasChange ? (
          <span
            title={`#${prevRank} → #${currentRank}`}
            className={`font-mono text-sm font-bold tabular-nums ${
              delta > 0 ? 'text-signal-ok' : 'text-signal-critical'
            }`}
          >
            {delta > 0 ? '↑' : '↓'} {magnitude}
          </span>
        ) : (
          <span className="text-gray-400">–</span>
        )}
      </td>

      {/* Personnel */}
      <td className="py-3 md:py-2.5 px-4 text-right align-middle">
        <span className="font-mono text-sm tabular-nums text-white">
          {(mod.totalPlayers || 0).toLocaleString()}
        </span>
      </td>

      {/* Deployments — hidden on mobile */}
      <td className="hidden md:table-cell py-3 md:py-2.5 px-4 text-right align-middle">
        <span className="font-mono text-sm tabular-nums text-gray-300">{(mod.serverCount || 0).toLocaleString('en-US')}</span>
      </td>

      {/* Actions */}
      <td className="py-3 md:py-2.5 pl-2 pr-4 text-right align-middle whitespace-nowrap">
        <ModActions
          modId={mod.id}
          modName={mod.name}
          game={game}
          workshopStatus={{ isUnavailable: workshopUnavailable }}
          isFavorite={isFavorite}
          onToggleFavorite={onToggleFavorite}
        />
      </td>
    </tr>
  );
}
