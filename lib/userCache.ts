export const USER_DATA_LOCAL_KEYS = [
  'translation_history',
  'mam_werger_projects',
  'mam_werger_library',
  'mam_werger_glossary',
  'saved_text_content',
  'saved_link_content',
] as const;

export const SIGNED_OUT_EVENT = 'mam-werger:signed-out';

/**
 * Removes user-owned content and cached records from localStorage on sign-out
 * while preserving harmless UI preferences (language/style/voice).
 */
export function clearUserLocalCaches(): void {
  if (typeof localStorage !== 'undefined') {
    for (const key of USER_DATA_LOCAL_KEYS) {
      try {
        localStorage.removeItem(key);
      } catch {
        // Ignore storage access errors
      }
    }
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event(SIGNED_OUT_EVENT));
  }
}
