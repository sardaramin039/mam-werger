export class ApiHttpError extends Error {
  public readonly status: number;
  public readonly retryAfterSeconds: number;

  constructor(message: string, status: number, retryAfterSeconds = 0) {
    super(message);
    this.name = 'ApiHttpError';
    this.status = status;
    this.retryAfterSeconds = Math.max(0, Math.ceil(retryAfterSeconds));
  }
}

export const extractRetryAfterSeconds = (err: unknown): number => {
  if (!err || typeof err !== 'object') return 0;
  const candidate = (err as any).retryAfterSeconds;
  if (typeof candidate === 'number' && Number.isFinite(candidate) && candidate > 0) {
    return Math.ceil(candidate);
  }
  return 0;
};

export const parseApiErrorFromResponse = async (
  response: Response,
  fallbackMessage: string
): Promise<ApiHttpError> => {
  const errData = await response.json().catch(() => ({} as any));

  let retryAfterSeconds = 0;
  if (typeof errData?.retryAfterSeconds === 'number' && Number.isFinite(errData.retryAfterSeconds)) {
    retryAfterSeconds = Math.max(0, Math.ceil(errData.retryAfterSeconds));
  } else {
    const headerVal = response.headers.get('retry-after');
    if (headerVal && /^\d+$/.test(headerVal.trim())) {
      retryAfterSeconds = Math.max(0, parseInt(headerVal.trim(), 10));
    }
  }

  let message = typeof errData?.error === 'string' && errData.error.trim() ? errData.error.trim() : '';

  if (!message) {
    if (response.status === 429) {
      message =
        retryAfterSeconds > 0
          ? `داواکارییەکان کاتێکی پڕبوون. تکایە دوای ${retryAfterSeconds} چرکە دووبارە هەوڵ بدەرەوە.`
          : 'داواکارییەکان کاتێکی پڕبوون. تکایە کەمێک چاوەڕوان بە و دووبارە هەوڵ بدەرەوە.';
    } else if (response.status === 503) {
      message = 'خزمەتگوزاری لەم کاتەدا بەردەست نییە. تکایە کەمێک دواتر هەوڵ بدەرەوە.';
    } else {
      message = fallbackMessage;
    }
  }

  return new ApiHttpError(message, response.status, retryAfterSeconds);
};
