import React, { useEffect, useState } from 'react';
import { AlertCircle, Clock } from 'lucide-react';

interface RateLimitErrorBoxProps {
  title: string;
  message: string;
  retryAfterSeconds?: number;
  onRetry?: () => void;
}

export const RateLimitErrorBox: React.FC<RateLimitErrorBoxProps> = ({
  title,
  message,
  retryAfterSeconds = 0,
  onRetry,
}) => {
  const [remainingSeconds, setRemainingSeconds] = useState<number>(
    retryAfterSeconds > 0 ? Math.ceil(retryAfterSeconds) : 0
  );

  useEffect(() => {
    const initial = retryAfterSeconds > 0 ? Math.ceil(retryAfterSeconds) : 0;
    setRemainingSeconds(initial);
    if (initial <= 0) return;

    const timer = window.setInterval(() => {
      setRemainingSeconds((prev) => {
        if (prev <= 1) {
          window.clearInterval(timer);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);

    return () => window.clearInterval(timer);
  }, [retryAfterSeconds, message]);

  return (
    <div className="m-5 p-4 bg-red-50 border border-red-200 rounded-lg text-red-900 text-sm flex flex-col gap-3">
      <div className="flex items-start gap-2.5">
        <AlertCircle className="w-4 h-4 text-red-700 mt-0.5 shrink-0" />
        <div className="space-y-1 flex-1 min-w-0">
          <p className="font-semibold">{title}</p>
          <p className="text-red-800 text-xs leading-relaxed">{message}</p>
          {remainingSeconds > 0 && (
            <div className="pt-1 flex items-center gap-1.5 text-xs font-medium text-red-900 tabular-nums">
              <Clock className="w-3.5 h-3.5 text-red-700 shrink-0" />
              <span>دەتوانیت دوای {remainingSeconds} چرکە دووبارە هەوڵ بدەیتەوە</span>
            </div>
          )}
        </div>
      </div>
      {onRetry && (
        <div>
          <button
            type="button"
            onClick={onRetry}
            className="px-3.5 py-1.5 bg-white border border-red-300 text-red-800 hover:bg-red-100 rounded-md text-xs font-medium transition-colors tabular-nums"
          >
            {remainingSeconds > 0
              ? `دووبارە هەوڵبدەرەوە (${remainingSeconds} چرکە)`
              : 'دووبارە هەوڵبدەرەوە'}
          </button>
        </div>
      )}
    </div>
  );
};
