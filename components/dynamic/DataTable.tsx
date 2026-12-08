// Generic table with the three states every screen needs: loading, error (with retry) and empty.
import React from 'react';
import { AlertTriangle, Inbox, RefreshCw } from 'lucide-react';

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

export function DataTable<T>({ columns, rows, rowKey, loading, error, onRetry, emptyTitle = 'لا توجد بيانات بعد', emptyHint, actions }: Props<T>) {
  const colSpan = columns.length + (actions ? 1 : 0);
  let body: React.ReactNode;
  if (error) {
    body = (
      <tr><td colSpan={colSpan} className="p-6 text-center">
        <div className="flex flex-col items-center gap-2 text-red-400" role="alert">
          <AlertTriangle size={28} />
          <p className="font-black">{error}</p>
          {onRetry && (
            <button type="button" onClick={onRetry} className="mt-1 inline-flex items-center gap-2 px-4 py-1.5 rounded-xl bg-red-500/10 border border-red-500/20 text-sm font-black">
              <RefreshCw size={14} /> إعادة المحاولة
            </button>
          )}
        </div>
      </td></tr>
    );
  } else if (loading && !rows) {
    body = [0, 1, 2].map((i) => (
      <tr key={i} className="border-b border-cardAccent/50">
        {Array.from({ length: colSpan }, (_, j) => <td key={j} className="p-3"><div className="h-4 rounded bg-background/60 animate-pulse" /></td>)}
      </tr>
    ));
  } else if (!rows?.length) {
    body = (
      <tr><td colSpan={colSpan} className="p-8 text-center text-secondary">
        <div className="flex flex-col items-center gap-2">
          <Inbox size={30} className="opacity-60" />
          <p className="font-black text-textPrimary">{emptyTitle}</p>
          {emptyHint && <p className="text-sm">{emptyHint}</p>}
        </div>
      </td></tr>
    );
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
    <div className="bg-surface rounded-3xl border border-cardAccent overflow-x-auto" aria-busy={loading || undefined}>
      <table className="w-full min-w-[600px]">
        <thead>
          <tr className="border-b border-cardAccent bg-background/50">
            {columns.map((c) => <th key={c.key} scope="col" className="text-right p-3 text-xs font-black text-secondary">{c.label}</th>)}
            {actions && <th scope="col" className="p-3"><span className="sr-only">إجراءات</span></th>}
          </tr>
        </thead>
        <tbody>{body}</tbody>
      </table>
    </div>
  );
}
