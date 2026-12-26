const GUEST_ID_STORAGE_KEY = 'mam_werger_guest_id';
const SAFE_GUEST_ID_REGEX = /^[a-zA-Z0-9_-]{3,80}$/;

function generateGuestId(): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 16)
      : Math.random().toString(36).slice(2, 14);
  return `guest_${rand}`;
}

/**
 * Returns a persistent local guest identifier stored in localStorage.
 * Falls back safely to 'guest-local' when storage is unavailable.
 */
export function getLocalGuestId(): string {
  if (typeof localStorage === 'undefined') {
    return 'guest-local';
  }
  try {
    const existing = localStorage.getItem(GUEST_ID_STORAGE_KEY)?.trim() || '';
    if (SAFE_GUEST_ID_REGEX.test(existing)) {
      return existing;
    }
    const next = generateGuestId();
    localStorage.setItem(GUEST_ID_STORAGE_KEY, next);
    return next;
  } catch {
    return 'guest-local';
  }
}

/**
 * Returns standard JSON headers with a persistent local X-Guest-Id header.
 * No sign-in or Firebase Auth token is required.
 */
export const getFirebaseAuthHeaders = async (
  _forceRefresh = false
): Promise<Record<string, string>> => {
  return {
    'Content-Type': 'application/json',
    'X-Guest-Id': getLocalGuestId(),
  };
};
