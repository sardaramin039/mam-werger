import {
  collection,
  doc,
  getDocs,
  setDoc,
  deleteDoc,
  query,
  where,
  limit,
  serverTimestamp,
  Timestamp,
} from 'firebase/firestore';
import { LibraryItem } from '../types';
import { db, handleFirestoreError, isVerifiedCloudUser, OperationType } from '../lib/firebase';

const LIBRARY_STORAGE_KEY = 'mam_werger_library';
const MAX_LIBRARY_ITEMS = 150;
const COLLECTION_NAME = 'translations';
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

const toIsoString = (val: unknown): string => {
  if (val instanceof Timestamp) return val.toDate().toISOString();
  if (typeof val === 'string' && val) return val;
  return new Date().toISOString();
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

const buildCloudPayload = (uid: string, item: LibraryItem) => {
  const sourceContent = (item.source_content || 'بێ ناوەڕۆک').slice(0, 500000);
  const translatedContent = (item.translated_content || '').slice(0, 500000);
  const payload: Record<string, unknown> = {
    id: item.id,
    ownerId: uid,
    source_content: sourceContent,
    translated_content: translatedContent,
    source_lang: (item.source_lang || 'auto').slice(0, 80),
    target_lang: (item.target_lang || 'Kurdish').slice(0, 80),
    input_type: normalizeInputType(item.input_type),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  if (item.file_url && /^https:\/\//.test(item.file_url)) {
    payload.file_url = item.file_url.slice(0, 2048);
  }
  return payload;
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

  // Always update local cache immediately for offline resilience
  const existing = readLocalLibrary();
  writeLocalLibrary([newItem, ...existing].slice(0, MAX_LIBRARY_ITEMS));

  const uid = isVerifiedCloudUser();
  if (uid) {
    try {
      await setDoc(doc(db, COLLECTION_NAME, newItem.id), buildCloudPayload(uid, newItem));
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, `${COLLECTION_NAME}/${newItem.id}`);
    }
  }

  return [newItem];
};

export const getLibraryItems = async (): Promise<LibraryItem[]> => {
  const uid = isVerifiedCloudUser();
  if (!uid) {
    return readLocalLibrary();
  }

  try {
    const q = query(
      collection(db, COLLECTION_NAME),
      where('ownerId', '==', uid),
      limit(100)
    );
    const snap = await getDocs(q);
    const cloudItems: LibraryItem[] = snap.docs.map((d) => {
      const data = d.data();
      return {
        id: data.id || d.id,
        source_content: data.source_content || '',
        translated_content: data.translated_content || '',
        source_lang: data.source_lang || '',
        target_lang: data.target_lang || '',
        input_type: data.input_type || 'text',
        file_url: data.file_url,
        created_at: toIsoString(data.createdAt),
      };
    });

    cloudItems.sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
    writeLocalLibrary(cloudItems);
    return cloudItems;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, COLLECTION_NAME);
  }
};

export const deleteLibraryItem = async (id: string): Promise<void> => {
  const existing = readLocalLibrary();
  writeLocalLibrary(existing.filter((item) => item.id !== id));

  const uid = isVerifiedCloudUser();
  if (uid) {
    const docId = safeId(id);
    try {
      await deleteDoc(doc(db, COLLECTION_NAME, docId));
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, `${COLLECTION_NAME}/${docId}`);
    }
  }
};

/**
 * Uploads any unsynced local library records into the signed-in user's Firestore library
 * and returns the merged cloud list. Uses existing doc IDs so repeats are idempotent.
 */
export const syncLocalLibraryToCloud = async (): Promise<LibraryItem[]> => {
  const uid = isVerifiedCloudUser();
  if (!uid) return readLocalLibrary();

  const localItems = readLocalLibrary();
  const cloudItems = await getLibraryItems();
  const cloudIds = new Set(cloudItems.map((i) => i.id));

  const toUpload = localItems.filter((item) => item.id && !cloudIds.has(item.id)).slice(0, 25);
  for (const item of toUpload) {
    const docId = safeId(item.id);
    try {
      await setDoc(doc(db, COLLECTION_NAME, docId), buildCloudPayload(uid, { ...item, id: docId }));
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, `${COLLECTION_NAME}/${docId}`);
    }
  }

  return toUpload.length > 0 ? getLibraryItems() : cloudItems;
};
