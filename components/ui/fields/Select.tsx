// Drop-in replacement for the native <select>.
// Same props as a select (value, onChange(e), name, id, disabled, aria-*) and the same <option>
// children, so existing call sites only change the tag name. Renders a styled dropdown with
// keyboard support (arrows, Home/End, Enter/Space, Escape, typeahead) and RTL-aware placement.
import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown } from 'lucide-react';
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
  const listRef = useRef<HTMLDivElement | null>(null);
  const listId = useId();
  const emptyText = lang === 'en' ? 'No options' : 'لا توجد خيارات';

  const emit = (next: string) => {
    onChange?.(syntheticChange<HTMLSelectElement>(next, name, rest.id));
  };

  const openList = () => {
    setActive(selectedIndex >= 0 ? selectedIndex : firstEnabledIndex(items));
    setOpen(true);
  };

  const commit = (index: number) => {
    const item = items[index];
    if (!item || item.disabled) return;
    setOpen(false);
    if (item.value !== current) emit(item.value);
    anchorRef.current?.focus();
  };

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
        setActive((i) => nextEnabledIndex(items, i, 1));
        break;
      case 'ArrowUp':
        e.preventDefault();
        setActive((i) => nextEnabledIndex(items, i, -1));
        break;
      case 'Home':
        e.preventDefault();
        setActive(firstEnabledIndex(items));
        break;
      case 'End':
        e.preventDefault();
        setActive(lastEnabledIndex(items));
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
          const idx = findByTypeahead(items, e.key, active);
          if (idx >= 0) setActive(idx);
        }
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
            {items.length === 0 && <div className="px-4 py-2.5 text-xs font-bold text-secondary">{emptyText}</div>}
            {items.map((o, i) => {
              const isSelected = i === selectedIndex;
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
