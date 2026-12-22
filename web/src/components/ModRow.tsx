import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Copy, Check } from 'lucide-react';
import type { Mod } from '../types';
import type { GameType } from '../api/client';
import { ModThumbnail } from './ui/ModThumbnail';
import { ModAuthorCell } from './ui/ModAuthorCell';
import { useWorkshopStatus } from '../hooks/useWorkshopStatus';
import { ModWorkshopStatusBadge } from './ui/ModWorkshopStatus';
import { ModActions } from './ui/ModActions';
import { formatBytes } from '../lib/formatBytes';

interface ModRowProps {
  mod: Mod;
  rank?: number;
  game?: GameType;
  /** Leaderboard shows author + workshop CTA; embedded tables on mod detail stay compact. */
  variant?: 'leaderboard' | 'embedded';
  isFavorite?: boolean;
  onToggleFavorite?: () => void;
  /** Pin row styling on favorites block */
  pinned?: boolean;
  /** Load thumbnail immediately — set for first visible rows */
  priority?: 'eager' | 'lazy';
}

export function ModRow({
  mod,
  rank,
  game = 'reforger',
  variant = 'leaderboard',
  isFavorite = false,
  onToggleFavorite,
  pinned = false,
  priority = 'lazy',
}: ModRowProps) {
  const gp = game === 'reforger' ? '' : `/${game}`;
  const isTop3 = rank != null && rank <= 3;
  const share = mod.marketShare ?? 0;
  const isLeaderboard = variant === 'leaderboard';
  const { status: workshopStatus, isUnavailable: workshopUnavailable } = useWorkshopStatus(
    mod.id,
    game,
    mod.workshopStatus !== undefined ? { initialStatus: mod.workshopStatus } : undefined
  );
  const [copiedGui, setCopiedGui] = useState(false);

  return (
    <tr
      className={`group border-b border-white/5 hover:bg-white/[0.03] transition-colors ${
        pinned ? 'bg-tactical-orange/[0.04]' : ''
      }`}
    >
      <td className="w-14 py-3 md:py-2.5 pl-4 pr-2 align-middle">
        <span
          className={`font-mono text-sm tabular-nums ${
            isTop3 ? 'text-tactical-orange font-bold' : 'text-gray-400'
          }`}
        >
          {rank != null ? String(rank).padStart(2, '0') : '–'}
        </span>
      </td>

      <td className="py-3 md:py-2.5 pr-4 align-middle">
        <div className="flex items-center gap-2.5 min-w-0">
          <ModThumbnail
            modId={mod.id}
            modName={mod.name}
            game={game}
            size="sm"
            thumbnailUrl={mod.thumbnail}
            priority={priority}
          />
          <div className="min-w-0">
            <Link
              to={`${gp}/mod/${mod.id}`}
              className="block text-[13px] font-bold tracking-tight text-white group-hover:text-tactical-orange transition-colors line-clamp-1"
              title={mod.name}
            >
              {mod.name}
            </Link>
            <ModWorkshopStatusBadge status={workshopStatus} game={game} className="mt-1" />
            <div className="mt-1 flex items-center gap-1 md:hidden">
              <code className="px-1 py-0.5 bg-zinc-900 border border-white/10 text-[8px] font-mono text-gray-400 tracking-widest select-all max-w-[110px] truncate" title={mod.id}>
                {mod.id}
              </code>
              <button
                type="button"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(mod.id);
                    setCopiedGui(true);
                    setTimeout(() => setCopiedGui(false), 1200);
                  } catch {}
                }}
                className="inline-flex items-center justify-center w-4 h-4 bg-zinc-900 border border-white/10 text-gray-400 hover:text-white transition-colors"
                aria-label="Copy GUID"
              >
                {copiedGui ? <Check className="w-2.5 h-2.5" /> : <Copy className="w-2.5 h-2.5" />}
              </button>
            </div>
            {isLeaderboard && (
              <>
                <span className="md:hidden">
                  <ModAuthorCell modId={mod.id} game={game} author={mod.author} className="mt-0.5" />
                </span>
                <p className="md:hidden mt-1 flex flex-wrap gap-x-2 gap-y-0.5 text-[10px] font-mono tabular-nums text-gray-400">
                  <span>{mod.serverCount} deploy</span>
                  <span>{share.toFixed(1)}% share</span>
                  {game === 'reforger' && mod.sizeBytes != null && (
                    <span>{formatBytes(mod.sizeBytes)}</span>
                  )}
                </p>
              </>
            )}
          </div>
        </div>
      </td>

      {isLeaderboard && (
        <td className="hidden md:table-cell w-[140px] max-w-[140px] py-3 md:py-2.5 px-3 align-middle">
          <ModAuthorCell modId={mod.id} game={game} author={mod.author} />
        </td>
      )}

      {isLeaderboard && (
        <td className="hidden md:table-cell w-[132px] py-3 md:py-2.5 px-3 align-middle">
          <div className="flex items-center justify-center gap-1">
            <code className="px-1.5 py-0.5 bg-zinc-900 border border-white/10 text-[9px] font-mono text-gray-400 tracking-widest select-all max-w-[86px] truncate" title={mod.id}>
              {mod.id}
            </code>
            <button
              type="button"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(mod.id);
                  setCopiedGui(true);
                  setTimeout(() => setCopiedGui(false), 1200);
                } catch {}
              }}
              className="inline-flex items-center justify-center w-5 h-5 bg-zinc-900 border border-white/10 text-gray-400 hover:text-white hover:border-white/20 transition-colors shrink-0"
              aria-label="Copy GUID"
              title="Copy GUID"
            >
              {copiedGui ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
            </button>
          </div>
        </td>
      )}

      <td className="w-[4.25rem] sm:w-[5.5rem] py-3 md:py-2.5 px-2 sm:px-4 text-right align-middle tabular-nums">
        <span className="font-mono text-sm tabular-nums text-white">
          {(mod.totalPlayers || 0).toLocaleString()}
        </span>
      </td>

      <td className="hidden md:table-cell w-[4.5rem] py-3 md:py-2.5 px-4 text-right align-middle tabular-nums">
        <span className="font-mono text-sm tabular-nums text-gray-300">{mod.serverCount}</span>
      </td>

      <td className="hidden md:table-cell w-[5rem] py-3 md:py-2.5 px-4 text-right align-middle tabular-nums">
        <span className="font-mono text-xs tabular-nums text-gray-400">
          {formatBytes(mod.sizeBytes)}
        </span>
      </td>

      <td className="hidden md:table-cell w-[7.5rem] py-3 md:py-2.5 pl-4 pr-4 align-middle">
        <div className="flex items-center justify-end gap-3">
          <span className="font-mono text-xs tabular-nums text-tactical-orange/80">
            {share.toFixed(1)}%
          </span>
          <div className="w-16 h-[3px] bg-white/5 overflow-hidden">
            <div
              className="h-full bg-tactical-orange/60 group-hover:bg-tactical-orange transition-colors"
              style={{ width: `${Math.min(share, 100)}%` }}
            />
          </div>
        </div>
      </td>

      {isLeaderboard && (
        <td className="w-[6.5rem] sm:w-[9rem] md:w-[13.5rem] py-3 md:py-2.5 pl-1 sm:pl-2 pr-2 sm:pr-4 text-right align-middle">
          <ModActions
            modId={mod.id}
            modName={mod.name}
            game={game}
            workshopStatus={{ isUnavailable: workshopUnavailable }}
            isFavorite={isFavorite}
            onToggleFavorite={onToggleFavorite}
          />
        </td>
      )}
    </tr>
  );
}
