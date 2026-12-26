import { LibraryItem } from '../types';

const LIBRARY_STORAGE_KEY = 'mam_werger_library';
const MAX_LIBRARY_ITEMS = 150;
const ALLOWED_INPUT_TYPES = new Set(['text', 'file', 'link', 'live', 'audio', 'video']);

const safeId = (raw?: string): string => {
  const cleaned = (raw || '').replace(/[^a-zA-Z0-9_\-]/g, '_').slice(0, 120);
  if (cleaned) return cleaned;
  return `lib_${Date.now()}_${Math.random().toString(36).substring(2, 8)}`;
};

const normalizeInputType = (value?: string): string => {
  const lower = (value || 'text').toLowerCase();
  return ALLOWED_INPUT_TYPES.has(lower) ? lower : 'text';
};

const readLocalLibrary = (): LibraryItem[] => {
  if (typeof localStorage === 'undefined') return [];
  try {
    const raw = localStorage.getItem(LIBRARY_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch (err) {
    console.error('Failed to read local library:', err);
    return [];
  }
};

const writeLocalLibrary = (items: LibraryItem[]) => {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(LIBRARY_STORAGE_KEY, JSON.stringify(items.slice(0, MAX_LIBRARY_ITEMS)));
  } catch (err) {
    console.error('Failed to save local library:', err);
  }
};

export const saveTranslation = async (
  sourceContentOrObj:
    | string
    | {
        source_content: string;
        translated_content: string;
        source_lang: string;
        target_lang: string;
        input_type: string;
        file_url?: string;
      },
  translatedContent?: string,
  sourceLang?: string,
  targetLang?: string,
  inputType?: string,
  fileUrl?: string
): Promise<LibraryItem[]> => {
  const entry =
    typeof sourceContentOrObj === 'object'
      ? {
          source_content: sourceContentOrObj.source_content,
          translated_content: sourceContentOrObj.translated_content,
          source_lang: sourceContentOrObj.source_lang,
          target_lang: sourceContentOrObj.target_lang,
          input_type: sourceContentOrObj.input_type,
          file_url: sourceContentOrObj.file_url,
        }
      : {
          source_content: sourceContentOrObj,
          translated_content: translatedContent || '',
          source_lang: sourceLang || '',
          target_lang: targetLang || '',
          input_type: inputType || 'text',
          file_url: fileUrl,
        };

  const newItem: LibraryItem = {
    id: safeId(),
    source_content: (entry.source_content || 'بێ ناوەڕۆک').slice(0, 500000),
    translated_content: (entry.translated_content || 'بێ وەرگێڕان').slice(0, 500000),
    source_lang: (entry.source_lang || 'auto').slice(0, 80),
    target_lang: (entry.target_lang || 'Kurdish').slice(0, 80),
    input_type: normalizeInputType(entry.input_type),
    file_url: entry.file_url,
    created_at: new Date().toISOString(),
  };

  const existing = readLocalLibrary();
  writeLocalLibrary([newItem, ...existing].slice(0, MAX_LIBRARY_ITEMS));
  return [newItem];
};

export const getLibraryItems = async (): Promise<LibraryItem[]> => {
  return readLocalLibrary();
};

export const deleteLibraryItem = async (id: string): Promise<void> => {
  const existing = readLocalLibrary();
  writeLocalLibrary(existing.filter((item) => item.id !== id));
};

export const syncLocalLibraryToCloud = async (): Promise<LibraryItem[]> => {
  return readLocalLibrary();
};
