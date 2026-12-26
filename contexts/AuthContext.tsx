import React, { createContext, useContext, useMemo, useCallback } from 'react';
import { getLocalGuestId } from '../lib/authHeaders';
import { clearUserLocalCaches } from '../lib/userCache';

export interface LocalGuestUser {
  uid: string;
  displayName: string;
  email: string | null;
  emailVerified: boolean;
  isAnonymous: boolean;
  photoURL: string | null;
}

interface AuthContextValue {
  user: LocalGuestUser;
  authReady: boolean;
  signingIn: boolean;
  authError: string | null;
  signInWithGoogle: () => Promise<boolean>;
  signOutUser: () => Promise<void>;
  clearAuthError: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const user = useMemo<LocalGuestUser>(
    () => ({
      uid: getLocalGuestId(),
      displayName: 'میوان',
      email: null,
      emailVerified: false,
      isAnonymous: true,
      photoURL: null,
    }),
    []
  );

  const signInWithGoogle = useCallback(async (): Promise<boolean> => true, []);
  const signOutUser = useCallback(async () => {
    clearUserLocalCaches();
  }, []);
  const clearAuthError = useCallback(() => undefined, []);

  return (
    <AuthContext.Provider
      value={{
        user,
        authReady: true,
        signingIn: false,
        authError: null,
        signInWithGoogle,
        signOutUser,
        clearAuthError,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = (): AuthContextValue => {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider');
  }
  return ctx;
};
