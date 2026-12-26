import React from 'react';
import { Languages, Loader2, Square } from 'lucide-react';

interface LabActionBarProps {
  loading: boolean;
  canTranslate: boolean;
  translateLabel: string;
  loadingLabel?: string;
  onTranslate: () => void;
  onCancel: () => void;
  leftContent: React.ReactNode;
}

export const LabActionBar: React.FC<LabActionBarProps> = ({
  loading,
  canTranslate,
  translateLabel,
  loadingLabel = 'خەریکی وەرگێڕان...',
  onTranslate,
  onCancel,
  leftContent,
}) => {
  return (
    <div className="px-4 py-3 border-t border-slate-200 bg-slate-50/70 flex items-center justify-between gap-3 shrink-0">
      <div className="min-w-0">{leftContent}</div>
      <div className="flex items-center gap-2 shrink-0">
        {loading && (
          <button
            type="button"
            onClick={onCancel}
            className="flex items-center gap-1.5 px-3.5 py-2.5 bg-white border border-red-200 hover:bg-red-50 text-[#7F1D1D] text-sm font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 min-h-[42px]"
          >
            <Square className="w-3.5 h-3.5 fill-current shrink-0" />
            <span>هەڵوەشاندنەوە</span>
          </button>
        )}
        <button
          type="button"
          onClick={onTranslate}
          disabled={loading || !canTranslate}
          className="flex items-center gap-2 px-5 py-2.5 bg-[#7F1D1D] hover:bg-[#991B1B] disabled:opacity-50 disabled:cursor-not-allowed text-white text-sm font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 min-h-[42px]"
        >
          {loading ? (
            <Loader2 className="w-4 h-4 animate-spin shrink-0" />
          ) : (
            <Languages className="w-4 h-4 shrink-0" />
          )}
          <span>{loading ? loadingLabel : translateLabel}</span>
        </button>
      </div>
    </div>
  );
};
