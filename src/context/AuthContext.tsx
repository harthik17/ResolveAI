import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { api, extractApiError, setAuthToken } from '../lib/api.ts';
import { firebaseSignOut, signInWithGoogle } from '../lib/firebase.ts';
import type { AuthUser, UserRole } from '../types.ts';

interface AuthContextValue {
  user: AuthUser | null;
  token: string | null;
  theme: 'light' | 'dark';
  isLoading: boolean;
  toggleTheme: () => void;
  setTheme: (theme: 'light' | 'dark') => void;
  loginWithEmail: (email: string, password: string) => Promise<AuthUser>;
  registerCustomer: (fullName: string, email: string, password: string, phone?: string) => Promise<AuthUser>;
  loginDemo: (role: UserRole) => Promise<AuthUser>;
  loginWithGoogle: () => Promise<AuthUser>;
  logout: () => Promise<void>;
  updateUser: (updated: AuthUser) => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

const THEME_STORAGE_KEY = 'resolveai_theme_pref';

function getInitialTheme(): 'light' | 'dark' {
  try {
    const saved = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (saved === 'dark' || saved === 'light') return saved;
  } catch {
    // ignore storage errors
  }
  return 'light';
}

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [theme, setThemeState] = useState<'light' | 'dark'>(getInitialTheme);
  const [isLoading, setIsLoading] = useState(false);

  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch {
      // ignore storage errors
    }
  }, [theme]);

  const setTheme = useCallback((next: 'light' | 'dark') => {
    setThemeState(next);
  }, []);

  const toggleTheme = useCallback(() => {
    setThemeState((prev) => (prev === 'dark' ? 'light' : 'dark'));
  }, []);

  const applySession = useCallback((nextToken: string, nextUser: AuthUser) => {
    setAuthToken(nextToken);
    setToken(nextToken);
    setUser(nextUser);
    if (nextUser.theme === 'dark' || nextUser.theme === 'light') {
      setThemeState(nextUser.theme);
    }
  }, []);

  const loginWithEmail = useCallback(
    async (email: string, password: string) => {
      setIsLoading(true);
      try {
        const res = await api.post('/auth/login', { email, password });
        applySession(res.data.token, res.data.user);
        return res.data.user as AuthUser;
      } catch (err) {
        throw new Error(extractApiError(err, 'Unable to sign in.'));
      } finally {
        setIsLoading(false);
      }
    },
    [applySession],
  );

  const registerCustomer = useCallback(
    async (fullName: string, email: string, password: string, phone?: string) => {
      setIsLoading(true);
      try {
        const res = await api.post('/auth/register', { fullName, email, password, phone });
        applySession(res.data.token, res.data.user);
        return res.data.user as AuthUser;
      } catch (err) {
        throw new Error(extractApiError(err, 'Unable to create account.'));
      } finally {
        setIsLoading(false);
      }
    },
    [applySession],
  );

  const loginDemo = useCallback(
    async (role: UserRole) => {
      setIsLoading(true);
      try {
        const res = await api.post('/auth/demo-session', { role });
        applySession(res.data.token, res.data.user);
        return res.data.user as AuthUser;
      } catch (err) {
        throw new Error(extractApiError(err, 'Unable to open demo portal.'));
      } finally {
        setIsLoading(false);
      }
    },
    [applySession],
  );

  const loginWithGoogle = useCallback(async () => {
    setIsLoading(true);
    try {
      const cred = await signInWithGoogle();
      const idToken = await cred.user.getIdToken();
      const res = await api.post('/auth/google', { idToken });
      applySession(res.data.token, res.data.user);
      return res.data.user as AuthUser;
    } catch (err) {
      throw new Error(extractApiError(err, 'Google sign-in was cancelled or failed.'));
    } finally {
      setIsLoading(false);
    }
  }, [applySession]);

  const logout = useCallback(async () => {
    setAuthToken(null);
    setToken(null);
    setUser(null);
    try {
      await firebaseSignOut();
    } catch {
      // ignore if not signed into firebase
    }
  }, []);

  const updateUser = useCallback((updated: AuthUser) => {
    setUser(updated);
    if (updated.theme === 'dark' || updated.theme === 'light') {
      setThemeState(updated.theme);
    }
  }, []);

  return (
    <AuthContext.Provider
      value={{
        user,
        token,
        theme,
        isLoading,
        toggleTheme,
        setTheme,
        loginWithEmail,
        registerCustomer,
        loginDemo,
        loginWithGoogle,
        logout,
        updateUser,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
