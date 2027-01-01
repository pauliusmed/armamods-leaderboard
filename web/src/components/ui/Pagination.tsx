interface PaginationProps {
  currentPage: number;
  totalPages: number;
  onPageChange: (page: number) => void;
  className?: string;
}

export function Pagination({
  currentPage,
  totalPages,
  onPageChange,
  className = '',
}: PaginationProps) {
  if (totalPages <= 1) return null;

  const getPageNumbers = () => {
    if (totalPages <= 7) return Array.from({ length: totalPages }, (_, i) => i + 1);
    if (currentPage <= 4) return Array.from({ length: 7 }, (_, i) => i + 1);
    if (currentPage >= totalPages - 3) return Array.from({ length: 7 }, (_, i) => totalPages - 6 + i);
    return Array.from({ length: 7 }, (_, i) => currentPage - 3 + i);
  };

  return (
    <div className={`flex flex-col items-center gap-4 sm:gap-6 ${className}`}>
      <div className="grid grid-cols-2 sm:flex sm:items-center sm:justify-center gap-3 sm:gap-4 w-full px-4 sm:px-0">
        <button
          onClick={() => onPageChange(Math.max(1, currentPage - 1))}
          disabled={currentPage === 1}
          className="w-full sm:w-auto min-h-11 px-6 border border-white/20 text-base font-bold text-white hover:border-copper-text hover:text-copper-text disabled:opacity-40 disabled:pointer-events-none transition-colors"
        >
          ← Previous
        </button>

        <div className="order-first sm:order-none col-span-2 flex justify-center gap-1 sm:gap-2">
          {getPageNumbers().map((pageNum) => {
            const isCurrentPage = pageNum === currentPage;
            return (
              <button
                key={pageNum}
                onClick={() => onPageChange(pageNum)}
                aria-label={`Page ${pageNum}`}
                aria-current={isCurrentPage ? 'page' : undefined}
                className={`
                  flex-1 sm:flex-none min-w-0 sm:min-w-[44px] h-11 sm:px-3 text-[15px] sm:text-base font-bold tabular-nums transition-colors
                  ${isCurrentPage
                    ? 'bg-copper-text text-black border border-copper-text'
                    : 'text-gray-300 border border-white/10 hover:border-copper-text hover:text-white'
                  }
                `}
              >
                {pageNum}
              </button>
            );
          })}
        </div>

        <button
          onClick={() => onPageChange(Math.min(totalPages, currentPage + 1))}
          disabled={currentPage === totalPages}
          className="w-full sm:w-auto min-h-11 px-6 border border-white/20 text-base font-bold text-white hover:border-copper-text hover:text-copper-text disabled:opacity-40 disabled:pointer-events-none transition-colors"
        >
          Next →
        </button>
      </div>

      <p className="text-sm text-gray-400 tabular-nums">
        Page <span className="text-white font-bold">{currentPage}</span> of {totalPages.toLocaleString('en-US')}
      </p>
    </div>
  );
}
