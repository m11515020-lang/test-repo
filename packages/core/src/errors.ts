/** Business-logic error with a stable machine code and an Arabic message. */
export class AppError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly status = 400,
    public readonly details?: unknown,
  ) {
    super(message);
    this.name = 'AppError';
  }
}

export const Errors = {
  unauthorized: (msg = 'يجب تسجيل الدخول') => new AppError('UNAUTHORIZED', msg, 401),
  forbidden: (msg = 'لا تملك صلاحية لهذا الإجراء') => new AppError('FORBIDDEN', msg, 403),
  notFound: (msg = 'العنصر غير موجود') => new AppError('NOT_FOUND', msg, 404),
  conflict: (msg: string) => new AppError('CONFLICT', msg, 409),
  validation: (msg: string, details?: unknown) =>
    new AppError('VALIDATION_ERROR', msg, 422, details),
  locked: (msg: string) => new AppError('LOCKED', msg, 423),
  notConfigured: (msg: string) => new AppError('NOT_CONFIGURED', msg, 412),
};
