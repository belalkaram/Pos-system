import { create } from 'zustand';

export interface ConfirmOptions {
  title?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
}

export interface PromptOptions {
  title?: string;
  placeholder?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  defaultValue?: string;
}

type ActiveDialog =
  | {
      kind: 'confirm';
      message: string;
      title: string;
      confirmLabel: string;
      cancelLabel: string;
      danger: boolean;
      resolve: (ok: boolean) => void;
    }
  | {
      kind: 'prompt';
      message: string;
      title: string;
      placeholder: string;
      defaultValue: string;
      confirmLabel: string;
      cancelLabel: string;
      resolve: (value: string | null) => void;
    };

interface DialogState {
  current: ActiveDialog | null;
  queue: ActiveDialog[];
  enqueue: (dialog: ActiveDialog) => void;
  closeCurrent: () => void;
}

export const useDialogStore = create<DialogState>((set) => ({
  current: null,
  queue: [],
  enqueue: (dialog) =>
    set((state) => (state.current ? { queue: [...state.queue, dialog] } : { current: dialog })),
  closeCurrent: () =>
    set((state) => {
      const [next, ...rest] = state.queue;
      return { current: next ?? null, queue: rest };
    }),
}));

const isDestructive = (msg: string) =>
  /(حذف|مسح|إلغاء|إيقاف|تصفير|استبدال|تحذير|delete|remove|cancel|suspend|reset|replace)/i.test(msg);

/** Styled frontend confirmation dialog (replaces native window.confirm()). */
export function confirmDialog(message: string, options: ConfirmOptions = {}): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    const danger = options.danger ?? isDestructive(message);
    useDialogStore.getState().enqueue({
      kind: 'confirm',
      message,
      title: options.title ?? (danger ? 'تأكيد الإجراء' : 'تأكيد'),
      confirmLabel: options.confirmLabel ?? 'تأكيد',
      cancelLabel: options.cancelLabel ?? 'إلغاء',
      danger,
      resolve,
    });
  });
}

/** Styled frontend prompt dialog (replaces native window.prompt()). */
export function promptDialog(message: string, defaultValue = '', options: PromptOptions = {}): Promise<string | null> {
  return new Promise<string | null>((resolve) => {
    useDialogStore.getState().enqueue({
      kind: 'prompt',
      message,
      title: options.title ?? 'إدخال بيانات',
      placeholder: options.placeholder ?? '',
      defaultValue: options.defaultValue ?? defaultValue,
      confirmLabel: options.confirmLabel ?? 'تأكيد',
      cancelLabel: options.cancelLabel ?? 'إلغاء',
      resolve,
    });
  });
}

