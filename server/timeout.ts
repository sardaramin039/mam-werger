export class RequestTimeoutError extends Error {
  public readonly statusCode = 504;
  public readonly retryAfterSeconds = 5;

  constructor(label: string, timeoutMs: number) {
    super(`داواکارییەکە (${label}) زیاتر لە ${Math.round(timeoutMs / 1000)} چرکەی خایاند و کاتەکەی بەسەرچوو. تکایە دووبارە هەوڵ بدەرەوە.`);
    this.name = "RequestTimeoutError";
  }
}

export function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  if (!ms || ms <= 0) {
    return promise;
  }

  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new RequestTimeoutError(label, ms));
    }, ms);

    if (typeof (timer as any).unref === "function") {
      (timer as any).unref();
    }

    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}
