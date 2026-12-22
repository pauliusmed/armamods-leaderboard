import type { ReactNode } from 'react';

export interface FilterSelectOption {
  value: string;
  label: string;
}

export interface FilterSelectField {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: FilterSelectOption[];
  ariaLabel: string;
}

export interface FilterSearchField {
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  ariaLabel: string;
  hint?: ReactNode;
}

interface ListFilterBarProps {
  search: FilterSearchField;
  selects?: FilterSelectField[];
  footer?: ReactNode;
  sticky?: boolean;
  /** Tailwind md:grid-cols-N — 2–6 */
  columns?: 2 | 3 | 4 | 5 | 6;
}

const GRID_COLS: Record<NonNullable<ListFilterBarProps['columns']>, string> = {
  2: 'md:grid-cols-2',
  3: 'md:grid-cols-3',
  4: 'md:grid-cols-2 lg:grid-cols-4',
  5: 'md:grid-cols-2 lg:grid-cols-5',
  6: 'md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6',
};

const labelClass = 'block text-sm font-medium text-gray-300 mb-1.5';

// text-base (16px): iOS zooms the page when a focused control is smaller.
const controlClass =
  'w-full h-[46px] px-3.5 bg-[#0B121A] border border-white/20 focus:border-copper-text text-base text-white placeholder-gray-400 rounded-none outline-none [color-scheme:dark]';

const selectClass = `${controlClass} cursor-pointer`;

export function ListFilterBar({
  search,
  selects = [],
  footer,
  sticky = true,
  columns,
}: ListFilterBarProps) {
  const fieldCount = 1 + selects.length;
  const gridCols = columns ?? (fieldCount <= 2 ? 2 : fieldCount <= 3 ? 3 : fieldCount <= 4 ? 4 : fieldCount <= 5 ? 5 : 6);

  return (
    <div
      className={`bg-surface-base py-3 ${
        // Sticky only from md: stacked phone controls would cover half the list.
        sticky ? 'md:sticky md:top-[84px] z-40' : ''
      }`}
    >
      <div className={`grid grid-cols-2 gap-3 items-end ${GRID_COLS[gridCols]}`}>
        <div className="col-span-2 md:col-span-1">
          <label htmlFor="list-filter-search" className={labelClass}>
            {search.label}
          </label>
          <input
            id="list-filter-search"
            type="search"
            placeholder={search.placeholder}
            value={search.value}
            onChange={(e) => search.onChange(e.target.value)}
            aria-label={search.ariaLabel}
            className={controlClass}
          />
          {search.hint}
        </div>

        {selects.map((field) => (
          <div key={field.id}>
            <label htmlFor={`list-filter-${field.id}`} className={labelClass}>
              {field.label}
            </label>
            <select
              id={`list-filter-${field.id}`}
              value={field.value}
              onChange={(e) => field.onChange(e.target.value)}
              aria-label={field.ariaLabel}
              className={selectClass}
            >
              {field.options.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>
        ))}
      </div>
      {footer && <div className="mt-3">{footer}</div>}
    </div>
  );
}
