'use client';

import type { ListPageMetadata } from './list-pagination';

interface PaginationBarProps {
  page?: ListPageMetadata;
  label: string;
  count: number;
  busy: boolean;
  onLoadMore: () => void;
}

export function PaginationBar({ page, label, count, busy, onLoadMore }: PaginationBarProps) {
  if (!page || page.total === null) return null;
  return (
    <div>
      <p className="muted">
        Showing {count} of {page.total} {label}
      </p>
      {page.nextOffset !== null && count < page.total && (
        <button type="button" className="secondary" disabled={busy} onClick={onLoadMore}>
          Load next 100 {label}
        </button>
      )}
    </div>
  );
}
