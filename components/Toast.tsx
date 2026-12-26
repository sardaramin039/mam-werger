import React, { useEffect } from 'react';
import { CheckCircle2, AlertCircle, Info, X } from 'lucide-react';

export interface ToastMessage {
  id: number;
  text: string;
  tone?: 'success' | 'info' | 'error';
}

interface ToastProps {
  toast: ToastMessage | null;
  onDismiss: () => void;
}

export const Toast: React.FC<ToastProps> = ({ toast, onDismiss }) => {
  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(onDismiss, 2800);
    return () => window.clearTimeout(timer);
  }, [toast, onDismiss]);

  if (!toast) return null;

  const tone = toast.tone || 'info';
  const Icon =
    tone === 'success' ? CheckCircle2 : tone === 'error' ? AlertCircle : Info;
  const iconColor =
    tone === 'success'
      ? 'text-emerald-600'
      : tone === 'error'
      ? 'text-[#7F1D1D]'
      : 'text-slate-600';

  return (
    <div
      className="fixed bottom-20 md:bottom-6 left-1/2 -translate-x-1/2 z-50 px-3 w-full max-w-sm pointer-events-none"
      dir="rtl"
      role="status"
      aria-live="polite"
    >
      <div className="pointer-events-auto bg-white border border-slate-200 rounded-xl shadow-lg px-4 py-3 flex items-center gap-2.5 text-sm text-slate-900">
        <Icon className={`w-4 h-4 shrink-0 ${iconColor}`} />
        <span className="flex-1 min-w-0 leading-snug">{toast.text}</span>
        <button
          type="button"
          onClick={onDismiss}
          className="p-1 text-slate-400 hover:text-slate-700 rounded shrink-0"
          aria-label="داخستن"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
};
