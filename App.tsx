import React, { useState, useEffect, useCallback, useRef, lazy, Suspense } from 'react';
import { Layout } from './components/Layout';
import { ErrorBoundary } from './components/ErrorBoundary';
import { Toast, ToastMessage } from './components/Toast';
import { AuthProvider, useAuth } from './contexts/AuthContext';
import { TranslationLab } from './views/TranslationLab';
import { HistoryItem, LibraryItem, Language, SourceLanguage, TranslationMode } from './types';

const MediaStudio = lazy(() =>
  import('./views/MediaStudio').then((m) => ({ default: m.MediaStudio }))
);
const LibraryView = lazy(() =>
  import('./views/LibraryView').then((m) => ({ default: m.LibraryView }))
);
const ProjectsView = lazy(() =>
  import('./views/ProjectsView').then((m) => ({ default: m.ProjectsView }))
);
const HistoryDrawer = lazy(() =>
  import('./components/translationLab/HistoryDrawer').then((m) => ({
    default: m.HistoryDrawer,
  }))
);

const ViewLoadingFallback: React.FC = () => (
  <div className="flex items-center justify-center min-h-[40vh] text-sm text-slate-500">
    لە بارکردندایە...
  </div>
);
import { syncLocalLibraryToCloud } from './services/libraryService';
import { syncGlossaryWithCloud } from './services/glossaryService';
import { SIGNED_OUT_EVENT } from './lib/userCache';

const AppShell: React.FC = () => {
  const { user, authReady, authError, clearAuthError } = useAuth();
  const [currentMode, setCurrentMode] = useState<TranslationMode>(TranslationMode.UNIFIED);
  const [visitedImageTab, setVisitedImageTab] = useState(false);
  const [visitedMediaTab, setVisitedMediaTab] = useState(false);
  const [visitedProjectsTab, setVisitedProjectsTab] = useState(false);
  const [visitedLibraryTab, setVisitedLibraryTab] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [selectedHistoryItem, setSelectedHistoryItem] = useState<HistoryItem | null>(null);
  const [toast, setToast] = useState<ToastMessage | null>(null);
  const syncedUidRef = useRef<string | null>(null);

  useEffect(() => {
    if (currentMode === TranslationMode.IMAGE && !visitedImageTab) setVisitedImageTab(true);
    if (currentMode === TranslationMode.MEDIA && !visitedMediaTab) setVisitedMediaTab(true);
    if (currentMode === TranslationMode.PROJECTS && !visitedProjectsTab) setVisitedProjectsTab(true);
    if (currentMode === TranslationMode.LIBRARY && !visitedLibraryTab) setVisitedLibraryTab(true);
  }, [currentMode, visitedImageTab, visitedMediaTab, visitedProjectsTab, visitedLibraryTab]);

  const [history, setHistory] = useState<HistoryItem[]>(() => {
    const saved = localStorage.getItem('translation_history');
    if (!saved || saved === 'undefined') return [];
    try {
      const parsed = JSON.parse(saved);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  });

  useEffect(() => {
    try {
      localStorage.setItem('translation_history', JSON.stringify(history));
    } catch {
      // Ignore storage quota errors
    }
  }, [history]);

  useEffect(() => {
    const onSignedOut = () => {
      setHistory([]);
      setSelectedHistoryItem(null);
      setShowHistory(false);
    };
    window.addEventListener(SIGNED_OUT_EVENT, onSignedOut);
    return () => window.removeEventListener(SIGNED_OUT_EVENT, onSignedOut);
  }, []);

  // Surface auth errors via non-blocking toast
  useEffect(() => {
    if (authError) {
      setToast({ id: Date.now(), text: authError, tone: 'error' });
      clearAuthError();
    }
  }, [authError, clearAuthError]);

  // Sync local library & glossary once per verified Google sign-in
  useEffect(() => {
    if (!authReady) return;
    if (!user || !user.emailVerified) {
      syncedUidRef.current = null;
      return;
    }
    if (syncedUidRef.current === user.uid) return;
    syncedUidRef.current = user.uid;

    let cancelled = false;
    Promise.all([syncLocalLibraryToCloud(), syncGlossaryWithCloud()])
      .then(() => {
        if (!cancelled) {
          window.dispatchEvent(new Event('mam-werger:glossary-synced'));
          setToast({
            id: Date.now(),
            text: 'هاوکاتکردنی هەوری چالاک کرا (کتێبخانە و فەرهەنگۆک).',
            tone: 'success',
          });
        }
      })
      .catch(() => {
        if (!cancelled) {
          setToast({
            id: Date.now(),
            text: 'نەتوانرا هەموو داتاکان لەگەڵ هەور هاوکات بکرێن.',
            tone: 'error',
          });
        }
      });

    return () => {
      cancelled = true;
    };
  }, [authReady, user]);

  const handleAddHistory = useCallback((item: HistoryItem) => {
    setHistory((prev) => [item, ...prev.slice(0, 99)]);
  }, []);

  const handleDeleteHistoryItem = useCallback((id: string) => {
    setHistory((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const handleSelectHistory = useCallback((item: HistoryItem) => {
    setSelectedHistoryItem(item);
    if (item.inputType === 'audio' || item.inputType === 'video') {
      setCurrentMode(TranslationMode.MEDIA);
    } else if (item.inputType === 'live') {
      setCurrentMode(TranslationMode.IMAGE);
    } else {
      setCurrentMode(TranslationMode.UNIFIED);
    }
    setShowHistory(false);
  }, []);

  const handleClearSelectedHistory = useCallback(() => {
    setSelectedHistoryItem(null);
  }, []);

  const handleOpenLibraryItemInLab = useCallback((item: LibraryItem) => {
    const historyItem: HistoryItem = {
      id: item.id,
      sourceContent: item.source_content,
      translatedContent: item.translated_content,
      sourceLang: (item.source_lang as SourceLanguage) || SourceLanguage.AUTO,
      targetLang: (item.target_lang as Language) || Language.KURDISH,
      inputType: item.input_type === 'file' ? 'file' : item.input_type === 'link' ? 'link' : 'text',
      timestamp:
        typeof item.created_at === 'number'
          ? item.created_at
          : Date.parse(String(item.created_at || '')) || Date.now(),
    };
    setSelectedHistoryItem(historyItem);
    setCurrentMode(TranslationMode.UNIFIED);
    setToast({
      id: Date.now(),
      text: 'وەرگێڕانەکە لە تاقیگەدا کرایەوە بۆ دەستکاری و پشکنین.',
      tone: 'info',
    });
  }, []);

  return (
    <Layout
      currentMode={currentMode}
      setMode={setCurrentMode}
      onOpenHistory={() => setShowHistory(true)}
      historyCount={history.length}
    >
      <div className={currentMode === TranslationMode.UNIFIED ? 'block' : 'hidden'}>
        <TranslationLab
          studioMode="text-doc"
          history={history}
          onAddHistory={handleAddHistory}
          selectedHistoryItem={
            currentMode === TranslationMode.UNIFIED ? selectedHistoryItem : null
          }
          onClearSelectedHistory={handleClearSelectedHistory}
        />
      </div>

      {(visitedImageTab || currentMode === TranslationMode.IMAGE) && (
        <div className={currentMode === TranslationMode.IMAGE ? 'block' : 'hidden'}>
          <TranslationLab
            studioMode="image"
            history={history}
            onAddHistory={handleAddHistory}
            selectedHistoryItem={
              currentMode === TranslationMode.IMAGE ? selectedHistoryItem : null
            }
            onClearSelectedHistory={handleClearSelectedHistory}
          />
        </div>
      )}

      {(visitedMediaTab || currentMode === TranslationMode.MEDIA) && (
        <div className={currentMode === TranslationMode.MEDIA ? 'block' : 'hidden'}>
          <Suspense fallback={<ViewLoadingFallback />}>
            <MediaStudio
              onAddHistory={handleAddHistory}
              selectedHistoryItem={
                currentMode === TranslationMode.MEDIA ? selectedHistoryItem : null
              }
              onClearSelectedHistory={handleClearSelectedHistory}
            />
          </Suspense>
        </div>
      )}

      {(visitedProjectsTab || currentMode === TranslationMode.PROJECTS) && (
        <div className={currentMode === TranslationMode.PROJECTS ? 'block' : 'hidden'}>
          <Suspense fallback={<ViewLoadingFallback />}>
            <ProjectsView />
          </Suspense>
        </div>
      )}

      {(visitedLibraryTab || currentMode === TranslationMode.LIBRARY) && (
        <div className={currentMode === TranslationMode.LIBRARY ? 'block' : 'hidden'}>
          <Suspense fallback={<ViewLoadingFallback />}>
            <LibraryView onOpenInLab={handleOpenLibraryItemInLab} />
          </Suspense>
        </div>
      )}

      {showHistory && (
        <Suspense fallback={null}>
          <HistoryDrawer
            history={history}
            onClose={() => setShowHistory(false)}
            onSelectHistory={handleSelectHistory}
            onDeleteHistoryItem={handleDeleteHistoryItem}
            onClearHistory={() => setHistory([])}
          />
        </Suspense>
      )}

      <Toast toast={toast} onDismiss={() => setToast(null)} />
    </Layout>
  );
};

const App: React.FC = () => {
  return (
    <ErrorBoundary>
      <AuthProvider>
        <AppShell />
      </AuthProvider>
    </ErrorBoundary>
  );
};

export default App;