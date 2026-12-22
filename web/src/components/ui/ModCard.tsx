import { Link } from 'react-router-dom';
import type { Mod } from '../../types';
import type { GameType } from '../../api/client';
import { formatBytes } from '../../lib/formatBytes';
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
    mod.author,
    game === 'reforger' && mod.sizeBytes ? formatBytes(mod.sizeBytes) : null,
  ].filter(Boolean);

  return (
    <Link
      to={`${gp}/mod/${mod.id}`}
      className={`flex items-center gap-3 px-4 py-3 border-b border-white/5 hover:bg-surface-elevated transition-colors ${pinned ? 'bg-tactical-orange/[0.06]' : ''}`}
    >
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
  );
}
