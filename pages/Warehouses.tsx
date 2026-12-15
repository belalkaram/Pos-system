
import React, { useState } from 'react';
import { useData } from '../context/DataContext';
import { useLanguage } from '../context/LanguageContext';
import { Plus, Trash2, MapPin, Warehouse as WarehouseIcon, Edit3, XCircle } from 'lucide-react';
import { Warehouse } from '../types';
import { Button, EmptyState, Input } from '../components/ui/Atoms';
import { Modal } from '../components/ui/Modal';
import { confirmDialog } from '../store/dialogStore';
import { showAlert } from '../store/toastStore';

const Warehouses: React.FC = () => {
  const { warehouses, addWarehouse, updateWarehouse, deleteWarehouse } = useData();
  const { t, language } = useLanguage();

  const [showModal, setShowModal] = useState(false);
  const [isEdit, setIsEdit] = useState(false);
  const [formData, setFormData] = useState<Warehouse>({ id: '', name: '', location: '' });

  const handleOpenAdd = () => {
    setFormData({ id: Date.now().toString(), name: '', location: '' });
    setIsEdit(false);
    setShowModal(true);
  };

  const handleOpenEdit = (w: Warehouse) => {
    setFormData(w);
    setIsEdit(true);
    setShowModal(true);
  };

  const handleSave = () => {
    if (!formData.name) return;
    if (isEdit) {
      updateWarehouse(formData);
    } else {
      addWarehouse({ ...formData, id: Date.now().toString() });
    }
    setShowModal(false);
  };

  const handleDelete = async (id: string) => {
    if (!(await confirmDialog(language === 'ar' ? 'هل تريد حذف هذا المخزن؟' : 'Delete this warehouse?'))) return;
    const res = deleteWarehouse(id);
    if (!res.ok) {
      showAlert(res.message || (language === 'ar' ? 'تعذر حذف المخزن' : 'Could not delete warehouse'));
    }
  };

  return (
    <div className="space-y-4 pb-6 font-cairo">
      <div className="flex flex-wrap gap-3 justify-between items-center">
        <div>
          <h2 className="text-xl sm:text-xl font-black text-white">{t('warehouses')}</h2>
          <p className="text-secondary text-xs mt-1 font-bold">{language === 'ar' ? 'إدارة مواقع التخزين والتوزيع المكاني' : 'Manage storage locations and distribution'}</p>
        </div>
        <Button onClick={handleOpenAdd} className="gap-2">
          <Plus size={20} /> {language === 'ar' ? 'إضافة مخزن' : 'Add Warehouse'}
        </Button>
      </div>

      {warehouses.length === 0 ? (
        <div className="bg-surface rounded-3xl border border-cardAccent">
          <EmptyState
            icon={WarehouseIcon}
            title={language === 'ar' ? 'لا توجد مخازن بعد' : 'No warehouses yet'}
            description={language === 'ar' ? 'ابدأ بإضافة أول مخزن لتنظيم مواقع التخزين والتوزيع' : 'Start by adding your first warehouse to organize storage and distribution'}
            actionLabel={language === 'ar' ? 'إضافة مخزن' : 'Add Warehouse'}
            onAction={handleOpenAdd}
          />
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
          {warehouses.map(w => (
            <div key={w.id} className="bg-surface p-3 sm:p-5 rounded-3xl border border-white/5 hover:border-primary/40 transition-all group flex flex-col justify-between">
              <div>
                <div className="flex items-center gap-4 mb-4">
                  <div className="w-11 h-11 rounded-2xl bg-background flex items-center justify-center text-primary border border-white/5 shadow-inner">
                    <WarehouseIcon size={24} />
                  </div>
                  <div>
                    <h3 className="font-black text-white text-lg">{w.name}</h3>
                    <p className="text-xs text-secondary font-bold flex items-center gap-1"><MapPin size={14} /> {w.location || (language === 'ar' ? 'غير محدد' : 'Unspecified')}</p>
                  </div>
                </div>
              </div>

              <div className="flex gap-2 mt-4 pt-4 border-t border-white/5">
                <button onClick={() => handleOpenEdit(w)} className="flex-1 py-2.5 bg-background border border-white/5 text-accentBlue rounded-xl hover:bg-accentBlue hover:text-white transition-all shadow-sm font-bold text-xs flex items-center justify-center gap-2">
                  <Edit3 size={14} /> {language === 'ar' ? 'تعديل' : 'Edit'}
                </button>
                {w.id !== '1' && (
                  <button onClick={() => handleDelete(w.id)} className="flex-1 py-2.5 bg-background border border-white/5 text-red-500 rounded-xl hover:bg-red-500 hover:text-white transition-all shadow-sm font-bold text-xs flex items-center justify-center gap-2">
                    <Trash2 size={14} /> {language === 'ar' ? 'حذف' : 'Delete'}
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {showModal && (
        <Modal isOpen={showModal} onClose={() => setShowModal(false)}>
          <Modal.Header title={isEdit ? (language === 'ar' ? 'تعديل بيانات المخزن' : 'Edit Warehouse') : (language === 'ar' ? 'إضافة مخزن جديد' : 'Add New Warehouse')} subtitle={language === 'ar' ? 'أدخل تفاصيل الموقع والمسمى' : 'Enter warehouse name and location'} />
          <Modal.Body>
            <div className="space-y-4">
              <div className="space-y-2">
                <label className="text-xs font-black text-secondary uppercase tracking-widest block mr-2">{t('name')}</label>
                <Input value={formData.name} onChange={e => setFormData({ ...formData, name: e.target.value })} placeholder={language === 'ar' ? 'مثال: المخزن الرئيسي' : 'e.g. Main Warehouse'} autoFocus />
              </div>
              <div className="space-y-2">
                <label className="text-xs font-black text-secondary uppercase tracking-widest block mr-2">{t('location')}</label>
                <Input value={formData.location} onChange={e => setFormData({ ...formData, location: e.target.value })} placeholder={language === 'ar' ? 'مثال: الطابق الأرضي - خلف المطبخ' : 'e.g. Ground Floor - Behind Kitchen'} />
              </div>
            </div>
          </Modal.Body>
          <Modal.Footer>
            <Button fullWidth size="lg" onClick={handleSave}>{isEdit ? (language === 'ar' ? 'حفظ التغييرات' : 'Save Changes') : (language === 'ar' ? 'إضافة المخزن' : 'Add Warehouse')}</Button>
          </Modal.Footer>
        </Modal>
      )}
    </div>
  );
};

export default Warehouses;
