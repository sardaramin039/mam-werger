import { useEffect, useMemo, useState } from 'react';
import { LockedTerm, loadGlossary } from '../services/glossaryService';

export function useGlossaryState() {
  const [glossaryTerms, setGlossaryTerms] = useState<LockedTerm[]>(() => loadGlossary());

  useEffect(() => {
    const refresh = () => setGlossaryTerms(loadGlossary());
    window.addEventListener('mam-werger:glossary-synced', refresh);
    return () => window.removeEventListener('mam-werger:glossary-synced', refresh);
  }, []);

  const activeGlossaryCount = useMemo(
    () =>
      glossaryTerms.filter(
        (t) => t.enabled && t.source.trim().length > 0 && t.target.trim().length > 0
      ).length,
    [glossaryTerms]
  );

  return { glossaryTerms, setGlossaryTerms, activeGlossaryCount };
}
