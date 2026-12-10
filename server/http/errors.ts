import type { NextFunction, Request, Response } from 'express';

/** Errors safe to show to clients. Anything else becomes a generic 500 (details only in server logs). */
export class AppError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly fields?: Record<string, string>,
  ) {
    super(message);
  }
}

export const notFound = () => new AppError(404, 'NOT_FOUND', 'غير موجود');
export const forbidden = () => new AppError(403, 'FORBIDDEN', 'ليس لديك صلاحية لهذا الإجراء');
export const unauthenticated = () => new AppError(401, 'UNAUTHENTICATED', 'يجب تسجيل الدخول');

export type Logger = (level: 'info' | 'warn' | 'error', msg: string, meta?: Record<string, unknown>) => void;

export function errorHandler(log: Logger) {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  return (err: unknown, req: Request, res: Response, _next: NextFunction) => {
    const requestId = res.locals.requestId as string | undefined;
    if (err instanceof AppError) {
      if (err.status >= 500) log('error', err.message, { requestId, code: err.code });
      res.status(err.status).json({ error: { code: err.code, message: err.message, fields: err.fields, requestId } });
      return;
    }
    const anyErr = err as { type?: string; status?: number; code?: string; message?: string };
    if (anyErr?.type === 'entity.too.large') {
      res.status(413).json({ error: { code: 'PAYLOAD_TOO_LARGE', message: 'حجم الطلب كبير جداً', requestId } });
      return;
    }
    if (anyErr?.type === 'entity.parse.failed') {
      res.status(400).json({ error: { code: 'BAD_JSON', message: 'صيغة JSON غير صالحة', requestId } });
      return;
    }
    if (anyErr?.code === '23505') {
      res.status(409).json({ error: { code: 'DUPLICATE', message: 'القيمة مستخدمة من قبل', requestId } });
      return;
    }
    // a reference to a row that does not exist (or is not an id at all) / a value the table refuses: the input is wrong
    if (anyErr?.code === '23503' || anyErr?.code === '22P02') {
      res.status(422).json({ error: { code: 'INVALID_REFERENCE', message: 'العنصر المرتبط غير موجود', requestId } });
      return;
    }
    if (anyErr?.code === '23514') {
      res.status(422).json({ error: { code: 'VALIDATION_FAILED', message: 'قيمة غير مسموحة', requestId } });
      return;
    }
    log('error', anyErr?.message ?? 'unknown error', { requestId, path: req.path });
    res.status(500).json({ error: { code: 'INTERNAL', message: 'حدث خطأ غير متوقع', requestId } });
  };
}
