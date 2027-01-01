import { Link } from 'react-router-dom';
import type { Mod } from '../../types';
import type { GameType } from '../../api/client';
import { formatBytes } from '../../lib/formatBytes';
import { ModSelectBox } from './ModSelectBox';
import { ModThumbnail } from './ModThumbnail';

interface ModCardProps {
  mod: Mod;
  rank?: number;
  game?: GameType;
  pinned?: boolean;
  priority?: 'eager' | 'lazy';
}

export function ModCard({
  mod,
  rank,
  game = 'reforger',
  pinned = false,
  priority = 'lazy',
}: ModCardProps) {
  const gp = game === 'reforger' ? '' : `/${game}`;
  const details = [
    // Size first: a long author name is cut off, not the size.
    game === 'reforger' && mod.sizeBytes ? formatBytes(mod.sizeBytes) : null,
    mod.author,
  ].filter(Boolean);

  return (
    <div className={`flex items-center border-b border-white/5 hover:bg-surface-elevated transition-colors ${pinned ? 'bg-tactical-orange/[0.06]' : ''}`}>
      <Link to={`${gp}/mod/${mod.id}`} className="flex min-w-0 flex-1 items-center gap-3 py-3 pl-4 pr-2">
        <span className="font-mono text-[15px] tabular-nums shrink-0 min-w-6 text-gray-300">
          {rank ?? '–'}
        </span>
        <ModThumbnail modId={mod.id} modName={mod.name} game={game} size="md" thumbnailUrl={mod.thumbnail ?? undefined} priority={priority} />
        <div className="min-w-0 flex-1">
          <p className="text-base leading-tight font-bold text-white line-clamp-1" title={mod.name}>
            {mod.name}
          </p>
          <p className="mt-1 text-[15px] leading-tight text-gray-300">
            <span className="font-bold text-white">{(mod.totalPlayers || 0).toLocaleString('en-US')}</span> players
            {' · '}
            {(mod.serverCount || 0).toLocaleString('en-US')} servers
          </p>
          {details.length > 0 && (
            <p className="mt-1 text-sm leading-tight text-gray-400 line-clamp-1">{details.join(' · ')}</p>
          )}
        </div>
      </Link>
      {game === 'reforger' && <div className="pr-1.5"><ModSelectBox mod={mod} /></div>}
    </div>
  );
}
