// Drop-in replacements for <input type="date"> (DateInput) and <input type="month"> (MonthInput).
// Value format stays the native one ("YYYY-MM-DD" / "YYYY-MM"), so existing state and
// validation keep working. Gregorian calendar, Latin digits, dd/mm/yyyy display.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { CalendarDays, ChevronDown, ChevronLeft, ChevronRight } from 'lucide-react';
import { useLanguageCode } from '../../../context/LanguageContext';
import {
  addMonths,
  buildMonthGrid,
  defaultWeekStart,
  fieldClassName,
  fieldWrapperClassName,
  formatDisplayDate,
  formatMonthValue,
  isDateOutOfRange,
  monthName,
  MonthYM,
  parseISODate,
  parseMonthValue,
  shiftISODate,
  syntheticChange,
  todayISO,
  weekdayLabels,
} from './logic';
import { usePopover } from './usePopover';

const LABELS = {
  ar: {
    pickDate: 'اختر التاريخ',
    pickMonth: 'اختر الشهر',
    today: 'اليوم',
    clear: 'مسح',
    prevMonth: 'الشهر السابق',
    nextMonth: 'الشهر التالي',
    prevYear: 'السنة السابقة',
    nextYear: 'السنة التالية',
    selectYear: 'اختر السنة',
    prevYears: 'السنوات السابقة',
    nextYears: 'السنوات التالية',
    calendar: 'التقويم',
  },
  en: {
    pickDate: 'Pick a date',
    pickMonth: 'Pick a month',
    today: 'Today',
    clear: 'Clear',
    prevMonth: 'Previous month',
    nextMonth: 'Next month',
    prevYear: 'Previous year',
    nextYear: 'Next year',
    selectYear: 'Select year',
    prevYears: 'Previous years',
    nextYears: 'Next years',
    calendar: 'Calendar',
  },
} as const;

const PANEL_WIDTH = 296;
const PANEL_HEIGHT = 380;

function mergeRefs<T>(...refs: Array<React.Ref<T> | undefined>) {
  return (node: T | null) => {
    for (const r of refs) {
      if (typeof r === 'function') r(node);
      else if (r && typeof r === 'object') (r as React.MutableRefObject<T | null>).current = node;
    }
  };
}

const navBtnCls =
  'h-8 w-8 shrink-0 flex items-center justify-center rounded-xl text-textPrimary hover:bg-cardAccent/70 transition-colors';

interface NavButtonProps {
  label: string;
  onClick: () => void;
  icon: 'prev' | 'next';
  rtl: boolean;
}

const NavButton: React.FC<NavButtonProps> = ({ label, onClick, icon, rtl }) => {
  // "previous" sits on the start side; flip the chevron for RTL
  const pointsLeft = (icon === 'prev') !== rtl;
  return (
    <button type="button" aria-label={label} title={label} onClick={onClick} className={navBtnCls}>
      {pointsLeft ? <ChevronLeft size={16} /> : <ChevronRight size={16} />}
    </button>
  );
};

// ---------------------------------------------------------------- DateInput

export interface DateInputProps
  extends Omit<React.InputHTMLAttributes<HTMLInputElement>, 'type' | 'value' | 'defaultValue' | 'onChange' | 'min' | 'max' | 'list' | 'size'> {
  value?: string | null;
  onChange?: (e: React.ChangeEvent<HTMLInputElement>) => void;
  /** ISO "YYYY-MM-DD" lower bound (inclusive) */
  min?: string;
  /** ISO "YYYY-MM-DD" upper bound (inclusive) */
  max?: string;
  placeholder?: string;
  /** show a "clear" action in the calendar footer (default true) */
  clearable?: boolean;
}

export const DateInput = React.forwardRef<HTMLButtonElement, DateInputProps>(function DateInput(props, forwardedRef) {
  const { value, onChange, min, max, placeholder, clearable = true, className = '', name, disabled, style, ...rest } = props;
  const lang = useLanguageCode();
  const L = LABELS[lang];
  const locale = lang === 'ar' ? 'ar' : 'en-US';
  const rtl = lang === 'ar';
  const weekStart = defaultWeekStart(locale);
  const iso = parseISODate(value) ? String(value) : '';
  const buttonProps = rest as unknown as React.ButtonHTMLAttributes<HTMLButtonElement>;

  const { open, setOpen, anchorRef, panelRef, style: panelStyle } = usePopover({
    width: PANEL_WIDTH,
    estimatedHeight: PANEL_HEIGHT,
  });
  const [view, setView] = useState<MonthYM>({ year: 0, month: 1 });
  const [focusIso, setFocusIso] = useState('');
  const [showYears, setShowYears] = useState(false);
  const [yearRangeStart, setYearRangeStart] = useState(() => Math.floor(new Date().getFullYear() / 12) * 12);
  const keyNav = useRef(false);

  const emit = (next: string) => onChange?.(syntheticChange<HTMLInputElement>(next, name, rest.id));

  const openPanel = () => {
    const base = parseISODate(iso) ?? parseISODate(todayISO());
    if (base) {
      setView({ year: base.year, month: base.month });
      setYearRangeStart(Math.floor(base.year / 12) * 12);
    }
    setShowYears(false);
    setFocusIso(iso || todayISO());
    keyNav.current = false;
    setOpen(true);
  };

  const pick = (next: string) => {
    if (isDateOutOfRange(next, min, max)) return;
    setOpen(false);
    if (next !== iso) emit(next);
    anchorRef.current?.focus();
  };

  // move DOM focus to the focused day after keyboard navigation
  useEffect(() => {
    if (!open || !keyNav.current || !focusIso) return;
    panelRef.current?.querySelector<HTMLElement>(`[data-iso="${focusIso}"]`)?.focus();
  }, [open, focusIso, view.year, view.month, panelRef]);

  const moveFocus = (deltaDays: number) => {
    keyNav.current = true;
    const next = shiftISODate(focusIso || todayISO(), deltaDays);
    setFocusIso(next);
    const ymd = parseISODate(next);
    if (ymd) setView({ year: ymd.year, month: ymd.month });
  };

  const onPanelKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    switch (e.key) {
      case 'ArrowRight':
        e.preventDefault();
        moveFocus(rtl ? -1 : 1);
        break;
      case 'ArrowLeft':
        e.preventDefault();
        moveFocus(rtl ? 1 : -1);
        break;
      case 'ArrowDown':
        e.preventDefault();
        moveFocus(7);
        break;
      case 'ArrowUp':
        e.preventDefault();
        moveFocus(-7);
        break;
      case 'PageDown':
        e.preventDefault();
        moveFocus(30);
        break;
      case 'PageUp':
        e.preventDefault();
        moveFocus(-30);
        break;
      case 'Escape':
        e.preventDefault();
        setOpen(false);
        anchorRef.current?.focus();
        break;
    }
  };

  const grid = useMemo(() => (view.year ? buildMonthGrid(view.year, view.month, weekStart) : []), [view.year, view.month, weekStart]);
  const weekdays = useMemo(() => weekdayLabels(locale, weekStart), [locale, weekStart]);
  const today = todayISO();

  return (
    <div className={fieldWrapperClassName(className)}>
      <button
        {...buttonProps}
        ref={mergeRefs(anchorRef as React.Ref<HTMLButtonElement>, forwardedRef)}
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        disabled={disabled}
        style={style}
        className={fieldClassName(className)}
        onClick={() => (open ? setOpen(false) : openPanel())}
        onKeyDown={(e) => {
          buttonProps.onKeyDown?.(e);
          if (!e.defaultPrevented && e.key === 'ArrowDown' && !open && !disabled) {
            e.preventDefault();
            openPanel();
          }
        }}
        data-name={name}
        data-field-trigger="true"
      >
        <span className={`truncate min-w-0 flex-1 ${iso ? '' : 'text-secondary/60'}`}>
          {iso ? formatDisplayDate(iso) : placeholder ?? L.pickDate}
        </span>
        <CalendarDays size={14} className="shrink-0 opacity-60" />
      </button>

      {open && !disabled &&
        createPortal(
          <div
            ref={panelRef}
            role="dialog"
            aria-label={L.calendar}
            style={panelStyle}
            onClick={(e) => e.stopPropagation()}
            onKeyDown={onPanelKeyDown}
            className="p-2 bg-surface border border-cardAccent rounded-2xl shadow-2xl shadow-black/30 text-textPrimary"
          >
            {showYears ? (
              <>
                <div className="flex items-center justify-between gap-1 mb-2 px-1">
                  <NavButton icon="prev" rtl={rtl} label={L.prevYears} onClick={() => setYearRangeStart((y) => y - 12)} />
                  <button
                    type="button"
                    onClick={() => setShowYears(false)}
                    className="px-2.5 py-1 rounded-xl text-sm font-black tabular-nums hover:bg-cardAccent/70 transition-colors"
                  >
                    {yearRangeStart} - {yearRangeStart + 11}
                  </button>
                  <NavButton icon="next" rtl={rtl} label={L.nextYears} onClick={() => setYearRangeStart((y) => y + 12)} />
                </div>
                <div className="grid grid-cols-3 gap-2 py-1">
                  {Array.from({ length: 12 }, (_, i) => yearRangeStart + i).map((y) => {
                    const isSelectedYear = y === view.year;
                    const isCurrentYear = y === new Date().getFullYear();
                    return (
                      <button
                        key={y}
                        type="button"
                        onClick={() => {
                          setView((v) => ({ ...v, year: y }));
                          setShowYears(false);
                        }}
                        aria-pressed={isSelectedYear}
                        className={[
                          'py-2 px-2 rounded-xl text-xs font-bold tabular-nums transition-colors',
                          isSelectedYear ? 'bg-primary text-white shadow-md shadow-primary/30' : 'hover:bg-cardAccent/70',
                          !isSelectedYear && isCurrentYear ? 'ring-1 ring-primary/60 text-primary' : '',
                        ].join(' ')}
                      >
                        {y}
                      </button>
                    );
                  })}
                </div>
              </>
            ) : (
              <>
                <div className="flex items-center justify-between gap-1 mb-2 px-1">
                  <NavButton icon="prev" rtl={rtl} label={L.prevMonth} onClick={() => setView(addMonths(view, -1))} />
                  <button
                    type="button"
                    onClick={() => {
                      setYearRangeStart(Math.floor(view.year / 12) * 12);
                      setShowYears(true);
                    }}
                    aria-label={L.selectYear}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl text-sm font-black text-center hover:bg-cardAccent/70 transition-colors truncate"
                  >
                    <span className="truncate">{monthName(locale, view.month)} {view.year}</span>
                    <ChevronDown size={13} className="opacity-60 shrink-0" />
                  </button>
                  <NavButton icon="next" rtl={rtl} label={L.nextMonth} onClick={() => setView(addMonths(view, 1))} />
                </div>

                <div className="grid grid-cols-7 gap-1 mb-1">
                  {weekdays.map((w) => (
                    <div key={w} className="h-7 flex items-center justify-center text-[11px] font-black text-secondary">
                      {w}
                    </div>
                  ))}
                </div>

                <div className="grid grid-cols-7 gap-1">
                  {grid.map((cell) => {
                    const selected = cell.iso === iso;
                    const isToday = cell.iso === today;
                    const blocked = isDateOutOfRange(cell.iso, min, max);
                    const tabbable = cell.iso === (focusIso || iso || today);
                    return (
                      <button
                        key={cell.iso}
                        type="button"
                        data-iso={cell.iso}
                        tabIndex={tabbable ? 0 : -1}
                        disabled={blocked}
                        onClick={() => pick(cell.iso)}
                        onFocus={() => setFocusIso(cell.iso)}
                        aria-pressed={selected}
                        aria-label={formatDisplayDate(cell.iso)}
                        className={[
                          'h-9 w-9 mx-auto flex items-center justify-center rounded-xl text-xs font-bold tabular-nums transition-colors',
                          selected ? 'bg-primary text-white shadow-md shadow-primary/30' : 'hover:bg-cardAccent/70',
                          !selected && !cell.inMonth ? 'text-secondary/40' : '',
                          !selected && isToday ? 'ring-1 ring-primary/60 text-primary' : '',
                          blocked ? 'opacity-30 cursor-not-allowed hover:bg-transparent' : '',
                          'outline-none focus-visible:ring-2 focus-visible:ring-primary/60',
                        ].join(' ')}
                      >
                        {cell.day}
                      </button>
                    );
                  })}
                </div>
              </>
            )}

            <div className="flex items-center justify-between gap-2 mt-3 pt-2 border-t border-cardAccent">
              <button
                type="button"
                onClick={() => pick(today)}
                disabled={isDateOutOfRange(today, min, max)}
                className="px-3 py-1.5 rounded-xl text-xs font-black text-primary hover:bg-primary/10 disabled:opacity-40"
              >
                {L.today}
              </button>
              {clearable && (
                <button
                  type="button"
                  onClick={() => {
                    setOpen(false);
                    emit('');
                    anchorRef.current?.focus();
                  }}
                  disabled={!iso}
                  className="px-3 py-1.5 rounded-xl text-xs font-black text-secondary hover:bg-cardAccent/70 disabled:opacity-40"
                >
                  {L.clear}
                </button>
              )}
            </div>
          </div>,
          document.body,
        )}
    </div>
  );
});

DateInput.displayName = 'DateInput';

// ---------------------------------------------------------------- MonthInput

export interface MonthInputProps
  extends Omit<React.InputHTMLAttributes<HTMLInputElement>, 'type' | 'value' | 'defaultValue' | 'onChange' | 'min' | 'max' | 'list' | 'size'> {
  /** "YYYY-MM" */
  value?: string | null;
  onChange?: (e: React.ChangeEvent<HTMLInputElement>) => void;
  placeholder?: string;
}

export const MonthInput = React.forwardRef<HTMLButtonElement, MonthInputProps>(function MonthInput(props, forwardedRef) {
  const { value, onChange, placeholder, className = '', name, disabled, style, ...rest } = props;
  const lang = useLanguageCode();
  const L = LABELS[lang];
  const locale = lang === 'ar' ? 'ar' : 'en-US';
  const rtl = lang === 'ar';
  const ym = parseMonthValue(value);
  const buttonProps = rest as unknown as React.ButtonHTMLAttributes<HTMLButtonElement>;

  const { open, setOpen, anchorRef, panelRef, style: panelStyle } = usePopover({ width: PANEL_WIDTH, estimatedHeight: 260 });
  const [year, setYear] = useState(new Date().getFullYear());
  const [showYears, setShowYears] = useState(false);
  const [yearRangeStart, setYearRangeStart] = useState(() => Math.floor(new Date().getFullYear() / 12) * 12);

  const emit = (next: string) => onChange?.(syntheticChange<HTMLInputElement>(next, name, rest.id));

  const openPanel = () => {
    const targetYear = ym?.year ?? new Date().getFullYear();
    setYear(targetYear);
    setYearRangeStart(Math.floor(targetYear / 12) * 12);
    setShowYears(false);
    setOpen(true);
  };

  const pick = (month: number) => {
    setOpen(false);
    const next = formatMonthValue({ year, month });
    if (next !== formatMonthValue(ym ?? { year: 0, month: 0 })) emit(next);
    anchorRef.current?.focus();
  };

  const currentIndex = ym && ym.year === year ? ym.month : 0;
  const todayYM = new Date();
  const label = ym ? `${monthName(locale, ym.month)} ${ym.year}` : '';

  return (
    <div className={fieldWrapperClassName(className)}>
      <button
        {...buttonProps}
        ref={mergeRefs(anchorRef as React.Ref<HTMLButtonElement>, forwardedRef)}
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        disabled={disabled}
        style={style}
        className={fieldClassName(className)}
        onClick={() => (open ? setOpen(false) : openPanel())}
        data-name={name}
        data-field-trigger="true"
      >
        <span className={`truncate min-w-0 flex-1 ${ym ? '' : 'text-secondary/60'}`}>{label || placeholder || L.pickMonth}</span>
        <CalendarDays size={14} className="shrink-0 opacity-60" />
      </button>

      {open && !disabled &&
        createPortal(
          <div
            ref={panelRef}
            role="dialog"
            aria-label={L.calendar}
            style={panelStyle}
            onClick={(e) => e.stopPropagation()}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.preventDefault();
                setOpen(false);
                anchorRef.current?.focus();
              }
            }}
            className="p-2 bg-surface border border-cardAccent rounded-2xl shadow-2xl shadow-black/30 text-textPrimary"
          >
            {showYears ? (
              <>
                <div className="flex items-center justify-between gap-1 mb-3 px-1">
                  <NavButton icon="prev" rtl={rtl} label={L.prevYears} onClick={() => setYearRangeStart((y) => y - 12)} />
                  <button
                    type="button"
                    onClick={() => setShowYears(false)}
                    className="px-2.5 py-1 rounded-xl text-sm font-black tabular-nums hover:bg-cardAccent/70 transition-colors"
                  >
                    {yearRangeStart} - {yearRangeStart + 11}
                  </button>
                  <NavButton icon="next" rtl={rtl} label={L.nextYears} onClick={() => setYearRangeStart((y) => y + 12)} />
                </div>
                <div className="grid grid-cols-3 gap-2">
                  {Array.from({ length: 12 }, (_, i) => yearRangeStart + i).map((y) => {
                    const isSelectedYear = y === year;
                    const isCurrentYear = y === todayYM.getFullYear();
                    return (
                      <button
                        key={y}
                        type="button"
                        onClick={() => {
                          setYear(y);
                          setShowYears(false);
                        }}
                        aria-pressed={isSelectedYear}
                        className={[
                          'py-2 px-2.5 rounded-[16px] text-xs font-bold tabular-nums transition-colors',
                          isSelectedYear ? 'bg-primary text-white shadow-md shadow-primary/30' : 'hover:bg-cardAccent/70',
                          !isSelectedYear && isCurrentYear ? 'ring-1 ring-primary/60 text-primary' : '',
                        ].join(' ')}
                      >
                        {y}
                      </button>
                    );
                  })}
                </div>
              </>
            ) : (
              <>
                <div className="flex items-center justify-between gap-1 mb-3 px-1">
                  <NavButton icon="prev" rtl={rtl} label={L.prevYear} onClick={() => setYear(year - 1)} />
                  <button
                    type="button"
                    onClick={() => {
                      setYearRangeStart(Math.floor(year / 12) * 12);
                      setShowYears(true);
                    }}
                    aria-label={L.selectYear}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl text-sm font-black tabular-nums hover:bg-cardAccent/70 transition-colors"
                  >
                    <span>{year}</span>
                    <ChevronDown size={13} className="opacity-60 shrink-0" />
                  </button>
                  <NavButton icon="next" rtl={rtl} label={L.nextYear} onClick={() => setYear(year + 1)} />
                </div>
                <div className="grid grid-cols-3 gap-2">
                  {Array.from({ length: 12 }, (_, i) => i + 1).map((m) => {
                    const selected = m === currentIndex;
                    const isNow = year === todayYM.getFullYear() && m === todayYM.getMonth() + 1;
                    return (
                      <button
                        key={m}
                        type="button"
                        onClick={() => pick(m)}
                        aria-pressed={selected}
                        className={[
                          'py-2 px-2.5 rounded-[16px] text-xs font-bold truncate transition-colors',
                          selected ? 'bg-primary text-white shadow-md shadow-primary/30' : 'hover:bg-cardAccent/70',
                          !selected && isNow ? 'ring-1 ring-primary/60 text-primary' : '',
                        ].join(' ')}
                      >
                        {monthName(locale, m)}
                      </button>
                    );
                  })}
                </div>
              </>
            )}
            <div className="flex items-center justify-between mt-3 pt-2 border-t border-cardAccent">
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  const now = new Date();
                  const next = formatMonthValue({ year: now.getFullYear(), month: now.getMonth() + 1 });
                  if (next !== value) emit(next);
                  anchorRef.current?.focus();
                }}
                className="px-3 py-1.5 rounded-xl text-xs font-black text-primary hover:bg-primary/10"
              >
                {L.today}
              </button>
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  emit('');
                  anchorRef.current?.focus();
                }}
                disabled={!ym}
                className="px-3 py-1.5 rounded-xl text-xs font-black text-secondary hover:bg-cardAccent/70 disabled:opacity-40"
              >
                {L.clear}
              </button>
            </div>
          </div>,
          document.body,
        )}
    </div>
  );
});

MonthInput.displayName = 'MonthInput';
