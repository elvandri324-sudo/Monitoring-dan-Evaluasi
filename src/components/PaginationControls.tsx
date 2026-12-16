import { ChevronLeft, ChevronRight } from 'lucide-react';

interface PaginationControlsProps {
  currentPage: number;
  totalItems: number;
  itemsPerPage: number;
  onPageChange: (page: number) => void;
  onItemsPerPageChange?: (size: number) => void;
  pageSizeOptions?: number[];
  itemLabel?: string;
  language: 'id' | 'en';
  compact?: boolean;
  className?: string;
}

type PageToken = number | 'ellipsis-left' | 'ellipsis-right';

function getPageTokens(currentPage: number, totalPages: number, compact: boolean): PageToken[] {
  const maxDirectButtons = compact ? 5 : 7;
  if (totalPages <= maxDirectButtons) {
    return Array.from({ length: totalPages }, (_, i) => i + 1);
  }

  const tokens: PageToken[] = [1];
  const siblingCount = compact ? 0 : 1;
  const leftSibling = Math.max(2, currentPage - siblingCount);
  const rightSibling = Math.min(totalPages - 1, currentPage + siblingCount);

  if (leftSibling > 2) {
    tokens.push('ellipsis-left');
  } else if (leftSibling === 2) {
    tokens.push(2);
  }

  for (let p = leftSibling; p <= rightSibling; p++) {
    if (p !== 1 && p !== totalPages && !tokens.includes(p)) {
      tokens.push(p);
    }
  }

  if (rightSibling < totalPages - 1) {
    tokens.push('ellipsis-right');
  } else if (rightSibling === totalPages - 1 && !tokens.includes(totalPages - 1)) {
    tokens.push(totalPages - 1);
  }

  if (!tokens.includes(totalPages)) {
    tokens.push(totalPages);
  }

  return tokens;
}

export default function PaginationControls({
  currentPage,
  totalItems,
  itemsPerPage,
  onPageChange,
  onItemsPerPageChange,
  pageSizeOptions = [10, 20, 50, 100],
  itemLabel,
  language,
  compact = false,
  className = '',
}: PaginationControlsProps) {
  if (totalItems <= 0) return null;

  const isId = language === 'id';
  const totalPages = Math.max(1, Math.ceil(totalItems / itemsPerPage));
  const safePage = Math.min(Math.max(1, currentPage), totalPages);
  const startItem = (safePage - 1) * itemsPerPage + 1;
  const endItem = Math.min(safePage * itemsPerPage, totalItems);
  const pageTokens = getPageTokens(safePage, totalPages, compact);

  return (
    <div
      className={`${
        compact ? 'px-3 py-2.5 gap-2' : 'px-4 py-3 gap-3'
      } border-t border-orange-100 bg-orange-50/20 flex flex-col sm:flex-row sm:items-center justify-between text-xs text-slate-600 ${className}`}
    >
      {/* Left: Range summary & page size selector */}
      <div className="flex flex-wrap items-center gap-2.5">
        <span className="tabular-nums">
          {isId ? 'Menampilkan' : 'Showing'}{' '}
          <strong className="text-slate-900">{startItem.toLocaleString('id-ID')}</strong>–
          <strong className="text-slate-900">{endItem.toLocaleString('id-ID')}</strong>{' '}
          {isId ? 'dari' : 'of'}{' '}
          <strong className="text-slate-900">{totalItems.toLocaleString('id-ID')}</strong>
          {itemLabel ? ` ${itemLabel}` : ''}
        </span>

        {onItemsPerPageChange && (
          <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-500">
            <span aria-hidden="true" className="text-slate-300">·</span>
            <span>{isId ? 'Baris:' : 'Rows:'}</span>
            <select
              value={itemsPerPage}
              onChange={(e) => onItemsPerPageChange(Number(e.target.value))}
              aria-label={isId ? 'Jumlah data per halaman' : 'Items per page'}
              className="bg-white border border-orange-200 rounded-lg px-2 py-1 text-[11px] font-semibold text-slate-700 focus:outline-hidden focus:ring-2 focus:ring-orange-500 tabular-nums cursor-pointer"
            >
              {pageSizeOptions.map((opt) => (
                <option key={opt} value={opt}>
                  {opt}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>

      {/* Right: Page navigation buttons */}
      {totalPages > 1 && (
        <nav
          aria-label={isId ? 'Navigasi halaman' : 'Pagination navigation'}
          className="flex flex-wrap items-center gap-1"
        >
          <button
            type="button"
            disabled={safePage <= 1}
            onClick={() => onPageChange(Math.max(1, safePage - 1))}
            className="h-7 px-2 rounded-lg border border-orange-200 bg-white hover:bg-orange-50 disabled:opacity-40 disabled:pointer-events-none inline-flex items-center gap-1 text-[11px] font-semibold text-slate-700 transition whitespace-nowrap shrink-0"
            title={isId ? 'Halaman sebelumnya' : 'Previous page'}
          >
            <ChevronLeft className="w-3.5 h-3.5" />
            {!compact && <span>{isId ? 'Sebelumnya' : 'Prev'}</span>}
          </button>

          {pageTokens.map((token) => {
            if (token === 'ellipsis-left' || token === 'ellipsis-right') {
              return (
                <span
                  key={token}
                  className="px-1 text-slate-400 select-none text-[11px]"
                  aria-hidden="true"
                >
                  ...
                </span>
              );
            }

            const isActive = token === safePage;
            return (
              <button
                key={token}
                type="button"
                onClick={() => onPageChange(token)}
                aria-current={isActive ? 'page' : undefined}
                className={`min-w-[28px] h-7 px-2 rounded-lg border text-[11px] tabular-nums transition whitespace-nowrap shrink-0 ${
                  isActive
                    ? 'bg-orange-600 text-white border-orange-600 font-bold shadow-2xs'
                    : 'bg-white hover:bg-orange-50 text-slate-700 border-orange-200 font-semibold'
                }`}
              >
                {token}
              </button>
            );
          })}

          <button
            type="button"
            disabled={safePage >= totalPages}
            onClick={() => onPageChange(Math.min(totalPages, safePage + 1))}
            className="h-7 px-2 rounded-lg border border-orange-200 bg-white hover:bg-orange-50 disabled:opacity-40 disabled:pointer-events-none inline-flex items-center gap-1 text-[11px] font-semibold text-slate-700 transition whitespace-nowrap shrink-0"
            title={isId ? 'Halaman berikutnya' : 'Next page'}
          >
            {!compact && <span>{isId ? 'Berikutnya' : 'Next'}</span>}
            <ChevronRight className="w-3.5 h-3.5" />
          </button>
        </nav>
      )}
    </div>
  );
}
