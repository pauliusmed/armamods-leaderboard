import { Link } from 'react-router-dom';
import type { Mod } from '../types';
import type { GameType } from '../api/client';
import { ModThumbnail } from './ui/ModThumbnail';
import { ModAuthorLink } from './ui/ModAuthorLink';
import { ModSelectBox } from './ui/ModSelectBox';
import { ServerTrend } from './ui/ServerTrend';
import { ModCopyButton } from './ui/ModCopyButton';
import { FavoriteModButton } from './ui/FavoriteModButton';
import { ModWorkshopStatusBadge } from './ui/ModWorkshopStatus';
import { useWorkshopStatus } from '../hooks/useWorkshopStatus';
import { formatBytes } from '../lib/formatBytes';
import { formatModConfigSnippet } from '../lib/modConfig';

interface ModLeaderboardRowProps {
  mod: Mod;
  rank?: number;
  game?: GameType;
  isFavorite: boolean;
  onToggleFavorite: () => void;
  /** Row styling inside the favorites block. */
  pinned?: boolean;
  /** Load the thumbnail immediately — set for the first visible rows. */
  priority?: 'eager' | 'lazy';
}

const NUMBER_CELL = 'px-4 py-2.5 text-right align-middle whitespace-nowrap font-mono tabular-nums';

/** Desktop row of the main mod leaderboard; columns match ModLeaderboardHead. */
export function ModLeaderboardRow({
  mod,
  rank,
  game = 'reforger',
  isFavorite,
  onToggleFavorite,
  pinned = false,
  priority = 'lazy',
}: ModLeaderboardRowProps) {
  const gp = game === 'reforger' ? '' : `/${game}`;
  const { status: workshopStatus } = useWorkshopStatus(
    mod.id,
    game,
    mod.workshopStatus !== undefined ? { initialStatus: mod.workshopStatus } : undefined
  );

  return (
    <tr
      className={`border-b border-white/5 hover:bg-surface-elevated transition-colors ${
        pinned ? 'bg-tactical-orange/[0.06]' : ''
      }`}
    >
      {game === 'reforger' && (
        <td className="pl-1.5 align-middle">
          <ModSelectBox mod={mod} />
        </td>
      )}
      <td className="pl-4 pr-2 py-2.5 align-middle font-mono text-[15px] tabular-nums text-gray-300">
        {rank ?? '–'}
      </td>

      <td className="px-4 py-2.5 align-middle">
        <div className="flex items-center gap-3 min-w-0">
          <ModThumbnail
            modId={mod.id}
            modName={mod.name}
            game={game}
            size="md"
            thumbnailUrl={mod.thumbnail ?? undefined}
            priority={priority}
          />
          <div className="min-w-0">
            <div className="flex items-center gap-2 min-w-0">
              <Link
                to={`${gp}/mod/${mod.id}`}
                className="text-base font-bold text-white hover:text-copper-text transition-colors line-clamp-1"
                title={mod.name}
              >
                {mod.name}
              </Link>
              <ModWorkshopStatusBadge status={workshopStatus} game={game} className="shrink-0" />
            </div>
            {mod.author && (
              <ModAuthorLink
                author={mod.author}
                game={game}
                className="block truncate text-sm text-gray-400"
              />
            )}
          </div>
        </div>
      </td>

      <td className={`${NUMBER_CELL} text-base font-bold text-white`}>
        {(mod.totalPlayers || 0).toLocaleString('en-US')}
      </td>

      <td className={NUMBER_CELL}>
        <span className="block text-base text-white">
          {(mod.serverCount || 0).toLocaleString('en-US')}
        </span>
        <span className="block font-sans text-sm text-gray-400">
          {(mod.marketShare ?? 0).toFixed(1)}% of all
        </span>
      </td>

      <td className="hidden px-4 py-2.5 align-middle xl:table-cell">
        <ServerTrend values={mod.serverTrend} />
      </td>

      {game === 'reforger' && (
        <td className={`${NUMBER_CELL} text-[15px] text-gray-300`}>{formatBytes(mod.sizeBytes)}</td>
      )}

      <td className="pl-4 pr-4 py-2.5 align-middle">
        <div className="flex items-center justify-end gap-2">
          <ModCopyButton
            label={game === 'reforger' ? 'Copy GUID' : 'Copy ID'}
            text={mod.id}
            ariaLabel={`Copy ${game === 'reforger' ? 'GUID' : 'ID'} of ${mod.name}`}
            // Narrow desktops keep the width for the mod name; the config snippet holds the GUID too.
            className={game === 'reforger' ? 'hidden 2xl:block' : ''}
          />
          {game === 'reforger' && (
            <ModCopyButton
              label="Copy config"
              // Leading comma — the block is appended after an existing entry in game.mods[].
              text={formatModConfigSnippet(mod.id, mod.name, { leadingComma: true })}
              ariaLabel={`Copy ${mod.name} config snippet`}
            />
          )}
          <FavoriteModButton
            active={isFavorite}
            modName={mod.name}
            onToggle={onToggleFavorite}
            className="h-10 w-10"
          />
        </div>
      </td>
    </tr>
  );
}
