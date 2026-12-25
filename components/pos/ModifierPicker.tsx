// Modifier groups inside the POS "customize item" window: a "pick one" or "pick up to N" list per group.
import React from 'react';
import { useLanguage } from '../../context/LanguageContext';
import { toggleOption, type ModifierGroup } from '../../services/pos/modifiers';

interface Props {
  groups: ModifierGroup[];
  selected: ReadonlySet<string>;
  onChange: (next: Set<string>) => void;
  currency: string;
}

export const ModifierPicker: React.FC<Props> = ({ groups, selected, onChange, currency }) => {
  const ar = useLanguage().language === 'ar';
  return (
  <>
    {groups.map((g) => {
      const missing = g.options.filter((o) => selected.has(o.id)).length < Math.min(g.min, g.options.length);
      const rule = g.max === 1
        ? (g.min > 0 ? (ar ? 'اختر واحداً' : 'Pick one') : (ar ? 'اختياري: واحد' : 'Optional: one'))
        : g.min > 0 ? (ar ? `من ${g.min} إلى ${g.max}` : `${g.min} to ${g.max}`) : (ar ? `حتى ${g.max}` : `Up to ${g.max}`);
      return (
        <div key={g.id} className="space-y-2" role="group" aria-label={ar ? g.nameAr : g.nameEn}>
          <h4 className="text-xs font-black text-secondary uppercase flex justify-between gap-2">
            <span>{ar ? g.nameAr : (g.nameEn || g.nameAr)}</span>
            <span className={missing ? 'text-red-500' : ''}>{missing ? `${ar ? 'مطلوب' : 'Required'} · ` : ''}{rule}</span>
          </h4>
          <div className="grid grid-cols-2 gap-2">
            {g.options.map((o) => {
              const on = selected.has(o.id);
              return (
                <button
                  key={o.id}
                  type="button"
                  aria-pressed={on}
                  onClick={() => onChange(toggleOption(g, selected, o.id))}
                  className={`p-3 rounded-xl border-2 text-start transition-all ${on ? 'border-accentGreen bg-accentGreen/5 text-textPrimary font-black' : 'border-cardAccent text-secondary'}`}
                >
                  <p className="text-sm">{ar ? o.nameAr : (o.nameEn || o.nameAr)}</p>
                  {o.price > 0 && <p className="text-xs opacity-60">+{o.price.toFixed(2)} {currency}</p>}
                </button>
              );
            })}
          </div>
        </div>
      );
    })}
  </>
  );
};
