export class HttpError extends Error {
  constructor(
    public status: number,
    public code: string,
    message?: string,
    /** 额外返回给前端的字段，比如 429 的 retryAfter */
    public details?: Record<string, unknown>,
  ) {
    super(message ?? code)
  }
}
