import { auth } from './firebase';
import { ApiHttpError } from './apiErrors';

const SIGN_IN_REQUIRED_MESSAGE = 'تکایە سەرەتا بە ئەکاونتی Google بچۆ ژوورەوە.';

/**
 * Resolves fresh Firebase ID token Authorization headers for authenticated backend API calls.
 * Waits for Firebase Auth session restoration before checking auth.currentUser.
 */
export const getFirebaseAuthHeaders = async (
  forceRefresh = false
): Promise<Record<string, string>> => {
  if (typeof auth.authStateReady === 'function') {
    await auth.authStateReady();
  }

  const user = auth.currentUser;
  if (!user) {
    throw new ApiHttpError(SIGN_IN_REQUIRED_MESSAGE, 401);
  }

  const token = await user.getIdToken(forceRefresh);
  if (!token) {
    throw new ApiHttpError(SIGN_IN_REQUIRED_MESSAGE, 401);
  }

  return {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${token}`,
  };
};
