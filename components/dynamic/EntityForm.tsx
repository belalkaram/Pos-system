// Form generated from an EntityDef. Same validation as the server (core/forms/schema), field-level permissions
// applied (hidden fields are not rendered, read-only ones are disabled), server field errors shown inline.
import React, { useMemo, useState } from 'react';
import { validateRecord, type EntityDef, type FieldDef } from '../../core/forms/schema';
import type { FieldAccess } from '../../core/permissions/engine';
import { DateInput, Select } from '../ui/fields';
import { useLanguage } from '../../context/LanguageContext';

interface Props {
  entity: EntityDef;
  initial?: Record<string, unknown>;
  mode: 'create' | 'update';
  /** field-level permission; default: everything writable */
  access?: (field: string) => FieldAccess;
  /** extra errors from the server (422 fields) */
  serverErrors?: Record<string, string>;
  submitLabel?: string;
  busy?: boolean;
  onSubmit: (value: Record<string, unknown>) => void;
  onCancel?: () => void;
  /** choices for relation fields, by field name (value = target id) */
  relationOptions?: Record<string, { value: string; label: string }[]>;
}

const inputCls = 'w-full px-[18px] py-2.5 bg-background border border-cardAccent rounded-xl text-textPrimary font-bold disabled:opacity-60 aria-[invalid=true]:border-red-500/60';

function toInput(f: FieldDef, v: unknown): string | boolean {
  if (f.type === 'boolean') return !!v;
  return v === undefined || v === null ? '' : String(v);
}

export const EntityForm: React.FC<Props> = ({ entity, initial = {}, mode, access, serverErrors, submitLabel, busy, onSubmit, onCancel, relationOptions }) => {
  const { language } = useLanguage();
  const fields = useMemo(() => entity.fields.filter((f) => !f.readOnly && (access ? access(f.name) !== 'hidden' : true)), [entity, access]);
  const [values, setValues] = useState<Record<string, string | boolean>>(() =>
    Object.fromEntries(fields.map((f) => [f.name, toInput(f, initial[f.name] ?? f.defaultValue)])));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const shown = { ...errors, ...(serverErrors ?? {}) };

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const writable = fields.filter((f) => !access || access(f.name) === 'write');
    const input: Record<string, unknown> = {};
    for (const f of writable) {
      const v = values[f.name];
      if (mode === 'update' && toInput(f, initial[f.name]) === v) continue; // send only what changed
      input[f.name] = v === '' ? null : v;
    }
    const r = validateRecord({ ...entity, fields: writable }, input, mode);
    if (r.ok === false) { setErrors((r as { errors: Record<string, string> }).errors); return; }
    setErrors({});
    onSubmit(r.value as Record<string, unknown>);
  };

  return (
    <form onSubmit={submit} noValidate className="space-y-3">
      {(shown._form || shown._) && <p role="alert" className="text-sm font-bold text-red-400 bg-red-500/10 border border-red-500/20 rounded-2xl p-3">{shown._form || shown._}</p>}
      {fields.map((f) => {
        const id = `f-${entity.resource}-${f.name}`;
        const ro = !!access && access(f.name) !== 'write';
        const err = shown[f.name];
        const common = { id, disabled: ro || busy, 'aria-invalid': err ? true : undefined, 'aria-describedby': err ? `${id}-err` : undefined };
        const fieldLabel = language === 'ar' ? f.labelAr : f.labelEn;
        let control: React.ReactNode;
        if (f.type === 'boolean') {
          control = <input type="checkbox" {...common} checked={!!values[f.name]} onChange={(e) => setValues({ ...values, [f.name]: e.target.checked })} className="w-5 h-5 accent-primary" />;
        } else if (f.type === 'relation' && relationOptions?.[f.name]) {
          control = (
            <Select {...common} placeholder={language === 'ar' ? `اختر ${fieldLabel}...` : `Select ${fieldLabel}...`} value={String(values[f.name] ?? '')} onChange={(e) => setValues({ ...values, [f.name]: e.target.value })} className={inputCls}>
              <option value="">—</option>
              {relationOptions[f.name].map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </Select>
          );
        } else if (f.type === 'select' && f.options) {
          control = (
            <Select {...common} placeholder={language === 'ar' ? `اختر ${fieldLabel}...` : `Select ${fieldLabel}...`} value={String(values[f.name] ?? '')} onChange={(e) => setValues({ ...values, [f.name]: e.target.value })} className={inputCls}>
              <option value="">—</option>
              {f.options.map((o) => <option key={o.value} value={o.value}>{language === 'ar' ? o.labelAr : o.labelEn}</option>)}
            </Select>
          );
        } else if (f.type === 'textarea') {
          control = <textarea {...common} rows={3} maxLength={f.maxLength} placeholder={language === 'ar' ? `أدخل ${fieldLabel}...` : `Enter ${fieldLabel}...`} value={String(values[f.name] ?? '')} onChange={(e) => setValues({ ...values, [f.name]: e.target.value })} className={inputCls} />;
        } else if (f.type === 'date') {
          control = (
            <DateInput
              {...common}
              placeholder={language === 'ar' ? `اختر ${fieldLabel}` : `Select ${fieldLabel}`}
              value={String(values[f.name] ?? '')}
              onChange={(e) => setValues({ ...values, [f.name]: e.target.value })}
              className={inputCls}
            />
          );
        } else {
          const numeric = ['number', 'integer', 'money', 'percent'].includes(f.type);
          const autoPlaceholder = f.type === 'email'
            ? 'example@domain.com'
            : f.type === 'phone'
              ? '05xxxxxxxx'
              : numeric
                ? '0.00'
                : (language === 'ar' ? `أدخل ${fieldLabel}...` : `Enter ${fieldLabel}...`);
          control = (
            <input
              {...common}
              type={f.type === 'email' ? 'email' : 'text'}
              inputMode={numeric ? 'decimal' : f.type === 'phone' ? 'tel' : undefined}
              dir={numeric || ['email', 'phone', 'vatNumber', 'crNumber', 'barcode'].includes(f.type) ? 'ltr' : undefined}
              maxLength={f.maxLength}
              placeholder={autoPlaceholder}
              value={String(values[f.name] ?? '')}
              onChange={(e) => setValues({ ...values, [f.name]: e.target.value })}
              className={`${inputCls} ${numeric ? 'text-left' : ''}`}
            />
          );
        }
        return (
          <div key={f.name} className={f.type === 'boolean' ? 'flex items-center gap-3' : 'space-y-1'}>
            <label htmlFor={id} className="text-xs font-black text-secondary block">
              {fieldLabel}{f.required && mode === 'create' ? <span className="text-red-400"> *</span> : null}
            </label>
            {control}
            {err && <p id={`${id}-err`} className="text-xs font-bold text-red-400">{err}</p>}
          </div>
        );
      })}
      <div className="flex gap-2 pt-2">
        <button type="submit" disabled={busy} className="flex-1 bg-primary text-background py-2.5 rounded-2xl font-black disabled:opacity-60">
          {busy ? '...' : submitLabel ?? (mode === 'create' ? (language === 'ar' ? 'إضافة' : 'Add') : (language === 'ar' ? 'حفظ التغييرات' : 'Save Changes'))}
        </button>
        {onCancel && <button type="button" onClick={onCancel} className="px-5 py-2.5 rounded-2xl border border-cardAccent font-black text-secondary">{language === 'ar' ? 'إلغاء' : 'Cancel'}</button>}
      </div>
    </form>
  );
};
