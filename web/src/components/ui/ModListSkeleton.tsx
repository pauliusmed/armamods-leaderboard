import type { GameType } from '../../api/client';
import { ModLeaderboardHead } from './ModLeaderboardHead';

/** Shimmer block used for every placeholder cell. */
function Bar({ className = '' }: { className?: string }) {
  return <div className={`bg-white/10 ${className}`} />;
}

/** Desktop placeholder row — mirrors ModLeaderboardRow column-for-column. */
function ModRowSkeleton({ game }: { game: GameType }) {
  return (
    <tr className="border-b border-white/5" aria-hidden="true">
      {game === 'reforger' && <td className="pl-4 align-middle"><Bar className="h-5 w-5" /></td>}
      <td className="pl-4 pr-2 py-2.5 align-middle"><Bar className="h-4 w-6" /></td>
      <td className="px-4 py-2.5 align-middle">
        <div className="flex items-center gap-3">
          <Bar className="w-12 h-12 shrink-0" />
          <div className="flex-1">
            <Bar className="h-4 w-1/2" />
            <Bar className="mt-2 h-3 w-1/3" />
          </div>
        </div>
      </td>
      <td className="px-4 py-2.5 align-middle"><Bar className="h-4 w-14 ml-auto" /></td>
      <td className="px-4 py-2.5 align-middle">
        <Bar className="h-4 w-14 ml-auto" />
        <Bar className="mt-2 h-3 w-20 ml-auto" />
      </td>
      <td className="hidden px-4 py-2.5 align-middle xl:table-cell"><Bar className="h-7 w-28" /></td>
      {game === 'reforger' && (
        <td className="px-4 py-2.5 align-middle"><Bar className="h-4 w-16 ml-auto" /></td>
      )}
      <td className="px-4 py-2.5 align-middle"><Bar className="h-10 w-full" /></td>
    </tr>
  );
}

/** Mobile placeholder row — mirrors ModCard. */
function ModCardSkeleton() {
  return (
    <div className="flex items-center gap-3 px-4 py-3 border-b border-white/5" aria-hidden="true">
      <Bar className="h-4 w-6 shrink-0" />
      <Bar className="w-12 h-12 shrink-0" />
      <div className="flex-1">
        <Bar className="h-5 w-3/4" />
        <Bar className="mt-1 h-[19px] w-2/3" />
        <Bar className="mt-1 h-[17px] w-1/2" />
      </div>
    </div>
  );
}

export function ModListSkeleton({ count = 24, game = 'reforger' }: { count?: number; game?: GameType }) {
  return (
    <>
      {/* Breakpoint matches ModList's isMobile (1023px), so loading and loaded layouts agree. */}
      <div className="hidden lg:block border border-white/10 bg-surface-card animate-pulse" aria-hidden="true">
        <table className="w-full table-fixed border-collapse">
          <ModLeaderboardHead game={game} sortBy="overall" sortDir="asc" onSort={() => {}} />
          <tbody>
            {Array.from({ length: count }, (_, i) => (
              <ModRowSkeleton key={i} game={game} />
            ))}
          </tbody>
        </table>
      </div>

      <div className="lg:hidden border border-white/10 bg-surface-card animate-pulse" aria-hidden="true">
        {Array.from({ length: Math.min(count, 12) }, (_, i) => (
          <ModCardSkeleton key={i} />
        ))}
      </div>
    </>
  );
}
