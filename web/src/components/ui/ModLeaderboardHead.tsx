import type { GameType } from '../../api/client';
import type { ModSortBy } from '../../hooks/useMods';
import { SortableTh } from './SortableTh';

interface ModLeaderboardHeadProps {
  game?: GameType;
  sortBy: ModSortBy;
  sortDir: 'asc' | 'desc';
  onSort: (key: ModSortBy) => void;
}

/** Shared thead so favorites rows and main list share identical column widths. */
export function ModLeaderboardHead({ game = 'reforger', sortBy, sortDir, onSort }: ModLeaderboardHeadProps) {
  const sort = {
    activeSort: sortBy,
    sortDir,
    onSort: (key: string) => onSort(key as ModSortBy),
  };

  return (
    <thead>
      <tr className="border-b border-white/15">
        {game === 'reforger' && (
          <th scope="col" className="w-[3.5rem] pl-3.5 py-3 text-left text-sm font-medium text-gray-400">Add</th>
        )}
        <SortableTh label="Rank" sortKey="overall" {...sort} className="w-[5rem] pl-4 pr-2" />
        <SortableTh label="Mod" sortKey="name" {...sort} className="px-4" />
        <SortableTh label="Players" sortKey="players" {...sort} align="right" className="w-[8rem] px-4" />
        <SortableTh label="Servers" sortKey="servers" {...sort} align="right" className="w-[8rem] px-4" />
        <th scope="col" className="hidden w-[11rem] px-4 py-3 text-left text-sm font-medium text-gray-400 xl:table-cell">
          Servers, 7 days
        </th>
        {game === 'reforger' && (
          <SortableTh label="Size" sortKey="size" {...sort} align="right" className="w-[7.5rem] px-4" />
        )}
        <th
          scope="col"
          className={`${game === 'reforger' ? 'w-[13rem] 2xl:w-[20rem]' : 'w-[13rem]'} px-4 py-3 text-right text-sm font-medium text-gray-400`}
        >
          Copy and save
        </th>
      </tr>
    </thead>
  );
}
