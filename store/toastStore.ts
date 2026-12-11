import { create } from 'zustand';

export type ToastType = 'success' | 'error' | 'info' | 'warning';

export interface Toast {
  id: string;
  message: string;
  type: ToastType;
}

interface ToastState {
  toasts: Toast[];
  addToast: (message: string, type?: ToastType) => void;
  removeToast: (id: string) => void;
}

export function inferToastType(message: string): ToastType {
  const m = message.toLowerCase();
  if (/(تعذر|خطأ|فشل|مرفوض|لا يمكن|غير صالح|غير متاح|مغلق|مقفل|مستخدم مسبق|مستخدم بالفعل|error|failed|cannot|rejected|invalid|denied)/.test(m)) {
    return 'error';
  }
  if (/(يرجى|أدخل|اختر|أضف|تحذير|تنبيه|مطلوب|بالفعل|مسبقاً|لا يوجد|لا توجد|please|select|enter|required|already|warning)/.test(m)) {
    return 'warning';
  }
  if (/(^تم|بنجاح|saved|success|posted|created|updated|deleted)/.test(m)) {
    return 'success';
  }
  return 'info';
}

export const useToastStore = create<ToastState>((set) => ({
  toasts: [],
  addToast: (message, type = 'success') => {
    const text = String(message ?? '').trim();
    if (!text) return;
    const id = `${Date.now().toString(36)}-${Math.random().toString(36).substring(2, 8)}`;
    set((state) => ({
      toasts: [...state.toasts.slice(-4), { id, message: text, type }],
    }));
    const duration = type === 'error' ? 5000 : type === 'warning' ? 4200 : 3400;
    setTimeout(() => {
      set((state) => ({
        toasts: state.toasts.filter((t) => t.id !== id),
      }));
    }, duration);
  },
  removeToast: (id) =>
    set((state) => ({
      toasts: state.toasts.filter((t) => t.id !== id),
    })),
}));

/** Imperative frontend alert helper (replaces native browser alert()). */
export function showAlert(message: string, type?: ToastType) {
  const text = String(message ?? '').trim();
  if (!text) return;
  useToastStore.getState().addToast(text, type ?? inferToastType(text));
}
