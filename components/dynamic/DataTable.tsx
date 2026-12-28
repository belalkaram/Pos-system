// Generic table with the three states every screen needs: loading, error (with retry) and empty.
import React from 'react';
import { EmptyState } from '../ui/Atoms';
import { useLanguageCode } from '../../context/LanguageContext';

export interface Column<T> {
  key: string;
  label: string;
  render?: (row: T) => React.ReactNode;
  className?: string;
}

interface Props<T> {
  columns: readonly Column<T>[];
  rows: readonly T[] | undefined;
  rowKey: (row: T) => string;
  loading?: boolean;
  error?: string | null;
  onRetry?: () => void;
  emptyTitle?: string;
  emptyHint?: string;
  actions?: (row: T) => React.ReactNode;
}

export function DataTable<T>({ columns, rows, rowKey, loading, error, onRetry, emptyTitle, emptyHint, actions }: Props<T>) {
  const language = useLanguageCode();
  const resolvedEmptyTitle = emptyTitle ?? (language === 'ar' ? 'لا توجد بيانات بعد' : 'No data yet');
  const colSpan = columns.length + (actions ? 1 : 0);
  let body: React.ReactNode = null;
  /** below the table, not inside it: a wide table would push the message off a phone screen */
  let message: React.ReactNode = null;
  if (error) {
    message = (
          <EmptyState
            variant="error"
            compact
            title={error}
            actionLabel={onRetry ? (language === 'ar' ? 'إعادة المحاولة' : 'Retry') : undefined}
            onAction={onRetry}
          />
        );
  } else if (loading && !rows) {
          body = [0, 1, 2].map((i) => (
            <tr key={i} className="border-b border-cardAccent/50">
              {Array.from({ length: colSpan }, (_, j) => <td key={j} className="p-3"><div className="h-4 rounded bg-background/60 animate-pulse" /></td>)}
            </tr>
          ));
  } else if (!rows?.length) {
          message = <EmptyState compact title={resolvedEmptyTitle} description={emptyHint} />;
  } else {
                body = rows.map((row) => (
                  <tr key={rowKey(row)} className="border-b border-cardAccent/50 hover:bg-background/30">
                    {columns.map((c) => (
                      <td key={c.key} className={`p-3 text-sm text-textPrimary ${c.className ?? ''}`}>
                        {c.render ? c.render(row) : String((row as any)[c.key] ?? '—')}
                      </td>
                    ))}
                    {actions && <td className="p-3 text-left whitespace-nowrap">{actions(row)}</td>}
                  </tr>
                ));
  }
              return (
              <div className="bg-surface rounded-3xl border border-cardAccent overflow-hidden" aria-busy={loading || undefined}>
                <div className="overflow-x-auto"><table className="w-full min-w-[600px]">
                  <thead>
                    <tr className="border-b border-cardAccent bg-background/50">
                      {columns.map((c) => <th key={c.key} scope="col" className="text-right p-3 text-xs font-black text-secondary">{c.label}</th>)}
                      {actions && <th scope="col" className="p-3"><span className="sr-only">{language === 'ar' ? 'إجراءات' : 'Actions'}</span></th>}
                    </tr>
                  </thead>
                  <tbody>{body}</tbody>
                </table></div>
                {message && <div className="p-2">{message}</div>}
              </div>
              );
}
