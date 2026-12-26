import React from 'react';
import {
  FileText,
  Image as ImageIcon,
  Headphones,
  FolderKanban,
  Library,
  History,
  BookOpenCheck,
  LogIn,
  LogOut,
  Loader2,
  Cloud,
} from 'lucide-react';
import { TranslationMode } from '../types';
import { useAuth } from '../contexts/AuthContext';

interface LayoutProps {
  children: React.ReactNode;
  currentMode: TranslationMode;
  setMode: (mode: TranslationMode) => void;
  onOpenHistory?: () => void;
  historyCount?: number;
}

const MODE_TITLES: Record<TranslationMode, { title: string; subtitle: string }> = {
  [TranslationMode.UNIFIED]: {
    title: 'دەق و بەڵگەنامە',
    subtitle: 'دەق بنووسە یان فایلی PDF، Word و TXT بار بکە',
  },
  [TranslationMode.IMAGE]: {
    title: 'وێنە و OCR',
    subtitle: 'وێنە، پەڕەی سکێنکراو یان هێڵکاری دەربهێنە و وەربگێڕە',
  },
  [TranslationMode.MEDIA]: {
    title: 'دەنگ و ڤیدیۆ',
    subtitle: 'فایلی دەنگی، ڤیدیۆ، یوتیوب یان تۆماری ڕاستەوخۆ بە ئۆتۆماتیکی وەربگێڕە',
  },
  [TranslationMode.PROJECTS]: {
    title: 'پڕۆژەکان',
    subtitle: 'بەڕێوەبردنی کتێب و بەڵگەنامە درێژەکان لە یەک شوێندا',
  },
  [TranslationMode.LIBRARY]: {
    title: 'کتێبخانە',
    subtitle: 'وەرگێڕانە پاشەکەوتکراوەکانی پێشووت لێرە بدۆزەرەوە',
  },
};

const NAV_ITEMS: Array<{
  mode: TranslationMode;
  icon: React.ElementType;
  label: string;
  shortLabel: string;
}> = [
  { mode: TranslationMode.UNIFIED, icon: FileText, label: 'دەق و بەڵگەنامە', shortLabel: 'دەق' },
  { mode: TranslationMode.IMAGE, icon: ImageIcon, label: 'وێنە و OCR', shortLabel: 'وێنە' },
  { mode: TranslationMode.MEDIA, icon: Headphones, label: 'دەنگ و ڤیدیۆ', shortLabel: 'میدیا' },
  { mode: TranslationMode.PROJECTS, icon: FolderKanban, label: 'پڕۆژەکان', shortLabel: 'پڕۆژە' },
  { mode: TranslationMode.LIBRARY, icon: Library, label: 'کتێبخانە', shortLabel: 'کتێبخانە' },
];

export const Layout: React.FC<LayoutProps> = ({
  children,
  currentMode,
  setMode,
  onOpenHistory,
  historyCount = 0,
}) => {
  const meta = MODE_TITLES[currentMode];
  const { user, authReady, signingIn, signInWithGoogle, signOutUser } = useAuth();
  const userInitial = (user?.displayName || user?.email || 'U').trim().charAt(0).toUpperCase();

  return (
    <div className="flex h-[100dvh] bg-[#F8FAFC] text-[#0F172A] overflow-hidden" dir="rtl">
      {/* Desktop Sidebar */}
      <aside className="hidden md:flex fixed inset-y-0 right-0 z-30 w-60 bg-white border-l border-slate-200 flex-col">
        <div className="h-16 px-5 border-b border-slate-200 flex items-center gap-2.5 shrink-0">
          <div className="w-8 h-8 rounded-lg bg-[#7F1D1D] text-white flex items-center justify-center shrink-0">
            <BookOpenCheck className="w-4 h-4" />
          </div>
          <span className="font-bold text-base tracking-tight text-slate-900 whitespace-nowrap shrink-0">
            مام وەرگێڕ
          </span>
        </div>

        <nav className="flex-1 p-3 space-y-1 overflow-y-auto" aria-label="بەشەکانی سیستەم">
          {NAV_ITEMS.map(({ mode, icon: Icon, label }) => {
            const isActive = currentMode === mode;
            return (
              <button
                key={mode}
                type="button"
                onClick={() => setMode(mode)}
                aria-current={isActive ? 'page' : undefined}
                className={`w-full flex items-center gap-3 px-3.5 py-2.5 rounded-lg text-sm font-medium transition-colors whitespace-nowrap focus-visible:outline-2 focus-visible:outline-[#7F1D1D] min-h-[44px] ${
                  isActive
                    ? 'bg-[#7F1D1D] text-white'
                    : 'text-slate-700 hover:bg-slate-100 hover:text-slate-900'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span className="truncate">{label}</span>
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-slate-200 shrink-0 space-y-2">
          <div className="flex items-center gap-1.5 text-xs text-slate-600">
            <Cloud className={`w-3.5 h-3.5 shrink-0 ${user ? 'text-emerald-600' : 'text-slate-400'}`} />
            <span>{user ? 'هاوکاتکردنی هەوری چالاکە' : 'پاشەکەوتی ناوخۆیی'}</span>
          </div>
          <p className="text-[11px] text-slate-400 leading-relaxed">
            وەرگێڕانی ئەکادیمی بە پاراستنی ژمارە، سەرچاوە و کات‌ژمار.
          </p>
        </div>
      </aside>

      {/* Main Content Shell */}
      <div className="flex-1 flex flex-col md:mr-60 min-w-0 h-full">
        {/* Compact Sticky Top Bar */}
        <header className="h-14 md:h-16 bg-white border-b border-slate-200 px-3.5 sm:px-6 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="md:hidden w-8 h-8 rounded-lg bg-[#7F1D1D] text-white flex items-center justify-center shrink-0">
              <BookOpenCheck className="w-4 h-4" />
            </div>
            <h1 className="text-sm sm:text-base md:text-lg font-semibold text-slate-900 truncate whitespace-nowrap">
              {meta.title}
            </h1>
            <span className="hidden lg:inline text-slate-300" aria-hidden="true">
              /
            </span>
            <p className="hidden lg:block text-xs text-slate-500 truncate">
              {meta.subtitle}
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {onOpenHistory && (
              <button
                type="button"
                onClick={onOpenHistory}
                aria-label="مێژووی وەرگێڕانەکان"
                title="مێژووی وەرگێڕانەکان"
                className="flex items-center gap-1.5 sm:gap-2 px-3 py-2 text-xs sm:text-sm font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 hover:text-slate-900 transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-[#7F1D1D] min-h-[40px]"
              >
                <History className="w-4 h-4 text-slate-500 shrink-0" />
                <span className="hidden sm:inline">مێژوو</span>
                {historyCount > 0 && (
                  <span className="text-xs text-slate-500 font-mono tabular-nums">
                    {historyCount}
                  </span>
                )}
              </button>
            )}
            {authReady && (
              user ? (
                <div className="flex items-center gap-1.5 shrink-0">
                  <div
                    className="flex items-center gap-2 pl-1 pr-2 py-1 border border-slate-200 bg-white rounded-lg min-h-[40px]"
                    title={user.displayName || user.email || ''}
                  >
                    {user.photoURL ? (
                      <img
                        src={user.photoURL}
                        alt=""
                        className="w-6 h-6 rounded-full object-cover shrink-0"
                        referrerPolicy="no-referrer"
                      />
                    ) : (
                      <div className="w-6 h-6 rounded-full bg-[#7F1D1D] text-white text-xs font-semibold flex items-center justify-center shrink-0">
                        {userInitial}
                      </div>
                    )}
                    <span className="hidden sm:inline text-xs font-medium text-slate-800 max-w-[110px] truncate">
                      {user.displayName || user.email?.split('@')[0]}
                    </span>
                    <button
                      type="button"
                      onClick={() => signOutUser()}
                      className="p-1.5 text-slate-500 hover:text-[#7F1D1D] hover:bg-slate-100 rounded-md transition-colors"
                      aria-label="چوونەدەرەوە"
                      title="چوونەدەرەوە"
                    >
                      <LogOut className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => signInWithGoogle()}
                  disabled={signingIn}
                  aria-label="چوونەژوورەوە بە Google"
                  title="چوونەژوورەوە بە Google"
                  className="flex items-center gap-1.5 px-3 py-2 text-xs sm:text-sm font-medium text-[#7F1D1D] bg-white border border-[#7F1D1D]/30 rounded-lg hover:bg-[#7F1D1D]/5 transition-colors whitespace-nowrap shrink-0 min-h-[40px] disabled:opacity-60"
                >
                  {signingIn ? (
                    <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                  ) : (
                    <LogIn className="w-4 h-4 shrink-0" />
                  )}
                  <span className="hidden sm:inline">چوونەژوورەوە</span>
                </button>
              )
            )}
          </div>
        </header>

        {/* Scrollable Workspace (leaves room for mobile bottom bar) */}
        <main className="flex-1 overflow-y-auto px-3 py-4 pb-24 sm:px-6 sm:py-6 md:pb-6">
          <div className="max-w-[1380px] mx-auto min-h-full flex flex-col">
            {children}
          </div>
        </main>
      </div>

      {/* Mobile Bottom Tab Bar */}
      <nav
        className="md:hidden fixed bottom-0 inset-x-0 z-40 h-16 grid grid-cols-5 bg-white/95 backdrop-blur-md border-t border-slate-200 px-1"
        aria-label="گەشتن لە مۆبایل"
      >
        {NAV_ITEMS.map(({ mode, icon: Icon, shortLabel }) => {
          const isActive = currentMode === mode;
          return (
            <button
              key={mode}
              type="button"
              onClick={() => setMode(mode)}
              aria-current={isActive ? 'page' : undefined}
              className={`flex flex-col items-center justify-center gap-1 min-h-[44px] rounded-lg transition-colors focus-visible:outline-2 focus-visible:outline-[#7F1D1D] ${
                isActive ? 'text-[#7F1D1D]' : 'text-slate-500 hover:text-slate-800'
              }`}
            >
              <Icon className={`w-5 h-5 shrink-0 ${isActive ? 'stroke-[2.25]' : ''}`} />
              <span className={`text-[11px] leading-none whitespace-nowrap ${isActive ? 'font-semibold' : 'font-medium'}`}>
                {shortLabel}
              </span>
            </button>
          );
        })}
      </nav>
    </div>
  );
};