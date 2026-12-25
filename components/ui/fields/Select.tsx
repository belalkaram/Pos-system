// Drop-in replacement for the native <select>.
// Same props as a select (value, onChange(e), name, id, disabled, aria-*) and the same <option>
// children, so existing call sites only change the tag name. Renders a styled dropdown with
// keyboard support (arrows, Home/End, Enter/Space, Escape, typeahead) and RTL-aware placement.
import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown, Search } from 'lucide-react';
import { useLanguageCode } from '../../../context/LanguageContext';
import {
  collectOptions,
  fieldClassName,
  fieldWrapperClassName,
  findByTypeahead,
  firstEnabledIndex,
  lastEnabledIndex,
  nextEnabledIndex,
  syntheticChange,
} from './logic';
import { usePopover } from './usePopover';

export interface SelectProps
  extends Omit<React.SelectHTMLAttributes<HTMLSelectElement>, 'onChange' | 'value' | 'defaultValue' | 'multiple' | 'size'> {
  value?: string | number | null;
  onChange?: (e: React.ChangeEvent<HTMLSelectElement>) => void;
  /** text shown when the value matches no option */
  placeholder?: string;
  children?: React.ReactNode;
}

const PANEL_ESTIMATED_HEIGHT = 300;
/** Rows drawn at once: thousands of items stay fast, the search looks through all of them. */
const MAX_ROWS = 200;

function mergeRefs<T>(...refs: Array<React.Ref<T> | undefined>) {
  return (node: T | null) => {
    for (const r of refs) {
      if (typeof r === 'function') r(node);
      else if (r && typeof r === 'object') (r as React.MutableRefObject<T | null>).current = node;
    }
  };
}

export const Select = React.forwardRef<HTMLButtonElement, SelectProps>(function Select(props, forwardedRef) {
  const { value, onChange, children, className = '', placeholder, name, disabled, style, ...rest } = props;
  const lang = useLanguageCode();
  const items = useMemo(() => collectOptions(children), [children]);
  const current = value === null || value === undefined ? '' : String(value);
  const selectedIndex = items.findIndex((o) => o.value === current);
  const selected = selectedIndex >= 0 ? items[selectedIndex] : undefined;

  const { open, setOpen, anchorRef, panelRef, style: panelStyle } = usePopover({
    width: 'anchor',
    estimatedHeight: PANEL_ESTIMATED_HEIGHT,
  });
  const [active, setActive] = useState(-1);
  const [query, setQuery] = useState('');
  const listRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const listId = useId();
  const searchable = items.length > 8;
  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!searchable || !q) return items;
    return items.filter((o) => o.label.toLowerCase().includes(q) || o.value.toLowerCase().includes(q));
  }, [items, query, searchable]);
  const filteredItems = useMemo(() => (matches.length > MAX_ROWS ? matches.slice(0, MAX_ROWS) : matches), [matches]);
  const emptyText = items.length === 0
    ? (lang === 'en' ? 'No options' : 'لا توجد خيارات')
    : (lang === 'en' ? 'No matching options' : 'لا توجد نتائج مطابقة');

  const emit = (next: string) => {
    onChange?.(syntheticChange<HTMLSelectElement>(next, name, rest.id));
  };

  const openList = () => {
    setQuery('');
    setActive(selectedIndex >= 0 && selectedIndex < MAX_ROWS ? selectedIndex : firstEnabledIndex(items));
    setOpen(true);
  };

  const commit = (index: number) => {
    const item = filteredItems[index];
    if (!item || item.disabled) return;
    setOpen(false);
    if (item.value !== current) emit(item.value);
    anchorRef.current?.focus();
  };

  useEffect(() => {
    if (!open || !searchable) return;
    const id = requestAnimationFrame(() => searchInputRef.current?.focus());
    return () => cancelAnimationFrame(id);
  }, [open, searchable]);

  // keep the active option visible while navigating with the keyboard
  useEffect(() => {
    if (!open || active < 0) return;
    listRef.current?.querySelector<HTMLElement>(`[data-idx="${active}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [open, active]);

  const onKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>) => {
    if (disabled) return;
    if (!open) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        openList();
        return;
      }
      if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
        const idx = findByTypeahead(items, e.key, selectedIndex);
        if (idx >= 0) emit(items[idx].value);
      }
      return;
    }
    switch (e.key) {
      case 'ArrowDown':
        e.preventDefault();
        setActive((i) => nextEnabledIndex(filteredItems, i, 1));
        break;
      case 'ArrowUp':
        e.preventDefault();
        setActive((i) => nextEnabledIndex(filteredItems, i, -1));
        break;
      case 'Home':
        e.preventDefault();
        setActive(firstEnabledIndex(filteredItems));
        break;
      case 'End':
        e.preventDefault();
        setActive(lastEnabledIndex(filteredItems));
        break;
      case 'Enter':
      case ' ':
        e.preventDefault();
        commit(active);
        break;
      case 'Escape':
        e.preventDefault();
        setOpen(false);
        break;
      case 'Tab':
        setOpen(false);
        break;
      default:
        if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
          const idx = findByTypeahead(filteredItems, e.key, active);
          if (idx >= 0) setActive(idx);
        }
    }
  };

  const onSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    switch (e.key) {
      case 'ArrowDown':
        e.preventDefault();
        setActive((i) => nextEnabledIndex(filteredItems, i, 1));
        break;
      case 'ArrowUp':
        e.preventDefault();
        setActive((i) => nextEnabledIndex(filteredItems, i, -1));
        break;
      case 'Enter':
        e.preventDefault();
        commit(active);
        break;
      case 'Escape':
        e.preventDefault();
        setOpen(false);
        anchorRef.current?.focus();
        break;
    }
  };

  // remaining props are select-typed in React's typings; they are forwarded to the trigger button
  const buttonProps = rest as unknown as React.ButtonHTMLAttributes<HTMLButtonElement>;

  return (
    <div className={fieldWrapperClassName(className)}>
      <button
        {...buttonProps}
        ref={mergeRefs(anchorRef as React.Ref<HTMLButtonElement>, forwardedRef)}
        type="button"
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        disabled={disabled}
        style={style}
        className={fieldClassName(className)}
        onClick={() => (open ? setOpen(false) : openList())}
        onKeyDown={(e) => {
          buttonProps.onKeyDown?.(e);
          if (!e.defaultPrevented) onKeyDown(e);
        }}
        data-name={name}
        data-field-trigger="true"
      >
        <span className="truncate min-w-0 flex-1">
          {selected ? selected.label : <span className="text-secondary/60">{placeholder ?? (lang === 'en' ? 'Select...' : 'اختر...')}</span>}
        </span>
        <ChevronDown size={14} className={`shrink-0 opacity-60 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>

      {open && !disabled &&
        createPortal(
          <div
            ref={(el) => {
              panelRef.current = el;
              listRef.current = el;
            }}
            id={listId}
            role="listbox"
            style={panelStyle}
            onClick={(e) => e.stopPropagation()}
            className="max-h-72 overflow-y-auto overflow-x-hidden p-2 bg-surface border border-cardAccent rounded-2xl shadow-2xl shadow-black/30 text-textPrimary custom-scrollbar"
          >
            {searchable && (
              <div className="sticky top-0 z-10 bg-surface pb-1.5 mb-1 border-b border-cardAccent/70">
                <div className="relative">
                  <Search size={13} className="absolute start-2.5 top-1/2 -translate-y-1/2 text-secondary pointer-events-none" />
                  <input
                    ref={searchInputRef}
                    type="text"
                    value={query}
                    onChange={(e) => {
                      const nextQ = e.target.value;
                      setQuery(nextQ);
                      const qLower = nextQ.trim().toLowerCase();
                      const nextList = qLower
                        ? items.filter((o) => o.label.toLowerCase().includes(qLower) || o.value.toLowerCase().includes(qLower))
                        : items;
                      setActive(firstEnabledIndex(nextList));
                    }}
                    onKeyDown={onSearchKeyDown}
                    placeholder={lang === 'en' ? 'Search...' : 'بحث...'}
                    className="w-full ps-8 pe-2.5 py-1.5 bg-background border border-cardAccent rounded-xl text-xs font-bold text-textPrimary outline-none focus:ring-1 focus:ring-primary/50"
                  />
                </div>
              </div>
            )}
            {matches.length > MAX_ROWS && (
              <div className="px-4 py-1.5 text-[11px] font-bold text-secondary">
                {lang === 'en' ? `First ${MAX_ROWS} of ${matches.length}: type to search` : `أول ${MAX_ROWS} من ${matches.length}: اكتب للبحث`}
              </div>
            )}
            {filteredItems.length === 0 && <div className="px-4 py-2.5 text-xs font-bold text-secondary">{emptyText}</div>}
            {filteredItems.map((o, i) => {
              const isSelected = o.value === current;
              const isActive = i === active;
              return (
                <div
                  key={`${o.value}-${i}`}
                  role="option"
                  aria-selected={isSelected}
                  aria-disabled={o.disabled || undefined}
                  data-idx={i}
                  onMouseEnter={() => !o.disabled && setActive(i)}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => commit(i)}
                  className={[
                    'flex items-center justify-between gap-2.5 px-4 py-2.5 rounded-[16px] text-sm font-bold select-none transition-colors',
                    o.disabled ? 'opacity-40 cursor-not-allowed' : 'cursor-pointer',
                    isActive ? 'bg-cardAccent/70' : '',
                    isSelected ? 'text-primary bg-primary/10' : '',
                  ].join(' ')}
                >
                  <span className="min-w-0 flex-1 truncate">{o.label}</span>
                  {isSelected && <Check size={14} className="shrink-0" />}
                </div>
              );
            })}
          </div>,
          document.body,
        )}
    </div>
  );
});

Select.displayName = 'Select';
