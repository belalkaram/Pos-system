// Date and time range filter used by the dashboard sections and report pages.
// Presets for common periods, plus a custom range with date and time for both bounds.
import React from 'react';
import { DateInput, Select } from '../ui/fields';
import { PRESETS, RangePreset, RangeSpec, RangeError, CustomRangeInput, resolveSpec } from '../../services/dashboard/range';

const PRESET_LABEL: Record<RangePreset, [string, string]> = {
  today: ['اليوم', 'Today'],
  yesterday: ['أمس', 'Yesterday'],
  last7: ['آخر 7 أيام', 'Last 7 days'],
  last10: ['آخر 10 أيام', 'Last 10 days'],
  last30: ['آخر 30 يوماً', 'Last 30 days'],
  thisMonth: ['هذا الشهر', 'This month'],
  lastMonth: ['الشهر الماضي', 'Last month'],
  all: ['كل الفترات', 'All time'],
  custom: ['فترة مخصصة', 'Custom range'],
};

const ERROR_TEXT: Record<RangeError, [string, string]> = {
  INVALID_DATE: ['التاريخ أو الوقت غير صحيح', 'Invalid date or time'],
  FROM_AFTER_TO: ['بداية الفترة بعد نهايتها', 'Start is after the end'],
};

const pad = (n: number) => String(n).padStart(2, '0');
const HOURS = Array.from({ length: 24 }, (_, i) => pad(i));
const MINUTES = Array.from({ length: 60 }, (_, i) => pad(i));

/** Hour and minute selects that edit one "HH:mm" value. */
const TimeParts: React.FC<{ value: string; onChange: (v: string) => void; label: string; ar: boolean }> = ({ value, onChange, label, ar }) => {
  const [hh = '00', mm = '00'] = value.split(':');
  return (
    <div className="flex items-center gap-1" role="group" aria-label={label}>
      <Select aria-label={ar ? `${label}: ساعة` : `${label}: hour`} value={hh} onChange={(e) => onChange(`${e.target.value}:${mm}`)} className="w-20">
        {HOURS.map((h) => <option key={h} value={h}>{h}</option>)}
      </Select>
      <span className="text-secondary font-black">:</span>
      <Select aria-label={ar ? `${label}: دقيقة` : `${label}: minute`} value={mm} onChange={(e) => onChange(`${hh}:${e.target.value}`)} className="w-20">
        {MINUTES.map((m) => <option key={m} value={m}>{m}</option>)}
      </Select>
    </div>
  );
};

export interface RangeFilterProps {
  value: RangeSpec;
  onChange: (next: RangeSpec) => void;
  language: 'ar' | 'en';
  /** the presets to offer (default: all) */
  presets?: RangePreset[];
  /** accessible name of the whole filter, e.g. the section it controls */
  label: string;
}

export const RangeFilter: React.FC<RangeFilterProps> = ({ value, onChange, language, presets = PRESETS, label }) => {
  const ar = language === 'ar';
  const { error } = resolveSpec(value);
  const setCustom = (patch: Partial<CustomRangeInput>) => onChange({ ...value, custom: { ...value.custom, ...patch } });

  return (
    <div className="flex flex-wrap items-center gap-2" role="group" aria-label={label}>
      <Select
        aria-label={ar ? `${label}: الفترة` : `${label}: period`}
        value={value.preset}
        onChange={(e) => onChange({ ...value, preset: e.target.value as RangePreset })}
        className="min-w-[10rem]"
      >
        {presets.map((p) => (
          <option key={p} value={p}>{ar ? PRESET_LABEL[p][0] : PRESET_LABEL[p][1]}</option>
        ))}
      </Select>

      {value.preset === 'custom' && (
        <>
          <div className="flex flex-wrap items-center gap-2 bg-background/50 p-1.5 rounded-2xl border border-cardAccent">
            <span className="text-xs font-black text-secondary px-1">{ar ? 'من' : 'From'}</span>
            <DateInput
              aria-label={ar ? 'من تاريخ' : 'From date'}
              value={value.custom.fromDate}
              onChange={(e) => setCustom({ fromDate: e.target.value })}
              placeholder={ar ? 'اختر التاريخ' : 'Pick a date'}
            />
            <TimeParts ar={ar} label={ar ? 'وقت البداية' : 'Start time'} value={value.custom.fromTime} onChange={(v) => setCustom({ fromTime: v })} />
          </div>
          <div className="flex flex-wrap items-center gap-2 bg-background/50 p-1.5 rounded-2xl border border-cardAccent">
            <span className="text-xs font-black text-secondary px-1">{ar ? 'إلى' : 'To'}</span>
            <DateInput
              aria-label={ar ? 'إلى تاريخ' : 'To date'}
              value={value.custom.toDate}
              onChange={(e) => setCustom({ toDate: e.target.value })}
              placeholder={ar ? 'اختر التاريخ' : 'Pick a date'}
            />
            <TimeParts ar={ar} label={ar ? 'وقت النهاية' : 'End time'} value={value.custom.toTime} onChange={(v) => setCustom({ toTime: v })} />
          </div>
        </>
      )}

      {error && (
        <span role="alert" className="text-xs font-black text-red-500 bg-red-500/10 border border-red-500/20 rounded-xl px-3 py-1.5">
          {ar ? ERROR_TEXT[error][0] : ERROR_TEXT[error][1]}
        </span>
      )}
    </div>
  );
};

export default RangeFilter;
