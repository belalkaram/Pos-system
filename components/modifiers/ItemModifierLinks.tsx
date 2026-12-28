// Item form section: which modifier groups the sales screen asks about for this item.
import React, { useEffect, useState } from 'react';
import { useLanguage } from '../../context/LanguageContext';
import { api } from '../../services/web/apiClient';
import type { AdminModifierGroup } from '../../server/pos/modifiers';

interface Props {
  itemId: string;
  /** reports the chosen ids once the current links are loaded; the form saves them with the item */
  onChange: (groupIds: string[]) => void;
}

export const ItemModifierLinks: React.FC<Props> = ({ itemId, onChange }) => {
  const ar = useLanguage().language === 'ar';
  const [groups, setGroups] = useState<AdminModifierGroup[] | null>(null);
  const [chosen, setChosen] = useState<string[]>([]);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let stopped = false;
    api<{ data: { groups: AdminModifierGroup[]; items: Record<string, string[]> } }>('GET', '/api/pos/modifiers/admin')
      .then(({ data }) => { if (!stopped) { setGroups(data.groups); setChosen(data.items[itemId] ?? []); } })
      .catch(() => { if (!stopped) setFailed(true); });
    return () => { stopped = true; };
  }, [itemId]);

  const toggle = (id: string) => {
    const next = chosen.includes(id) ? chosen.filter((x) => x !== id) : [...chosen, id];
    setChosen(next);
    onChange(next);
  };

  return (
    <div className="bg-background/50 rounded-3xl p-4 border border-cardAccent space-y-2">
      <h4 className="text-xs font-black text-primary uppercase">{ar ? 'مجموعات الإضافات' : 'Modifier groups'}</h4>
      {failed && <p role="alert" className="text-xs font-bold text-red-500">{ar ? 'تعذر تحميل المجموعات؛ لن تتغير مجموعات هذا الصنف' : 'Could not load the groups; this item keeps its current ones'}</p>}
      {groups && !groups.length && <p className="text-xs font-bold text-secondary">{ar ? 'لا توجد مجموعات بعد: أنشئها من «مجموعات الإضافات»' : 'No groups yet: create them under Modifier Groups'}</p>}
      <div className="flex flex-wrap gap-2">
        {groups?.map((g) => {
          const at = chosen.indexOf(g.id);
          return (
            <button key={g.id} type="button" aria-pressed={at >= 0} onClick={() => toggle(g.id)}
              className={`px-3 py-2 rounded-xl border-2 text-xs font-black ${at >= 0 ? 'border-primary bg-primary/10 text-textPrimary' : 'border-cardAccent text-secondary'}`}>
              {at >= 0 ? `${at + 1}. ` : ''}{ar ? g.nameAr : g.nameEn}{g.active ? '' : (ar ? ' (موقوفة)' : ' (inactive)')}
            </button>
          );
        })}
      </div>
    </div>
  );
};
