import { create } from 'zustand';
import { subscribeWithSelector } from 'zustand/middleware';
import { sessionManager, type SessionState } from '../utils/session/manager';
import type { Tables } from '../lib/database/supabase';

export type User = Tables<'users'>;

export interface AuthState {
  user: User | null;
  loading: boolean;
  isInitialized: boolean;
  error: string | null;
}

export interface AuthActions {
  signUp: (email: string, password: string, username?: string) => Promise<void>;
  signIn: (email: string, password: string) => Promise<void>;
  signInWithGoogle: () => Promise<void>;
  signInWithGitHub: () => Promise<void>;
  signOut: () => Promise<void>;
  resetPassword: (email: string) => Promise<void>;
  updatePassword: (newPassword: string) => Promise<void>;
  refreshSession: () => Promise<void>;
  isSessionValid: () => boolean;
  setSessionState: (state: Partial<SessionState>) => void;
}

export type AuthStore = AuthState & AuthActions;

// Read initial state safely from SessionManager
const initialSessionState = sessionManager.getCurrentState();

export const useAuthStore = create<AuthStore>()(
  subscribeWithSelector((set) => ({
    user: initialSessionState.user,
    loading: initialSessionState.loading,
    isInitialized: initialSessionState.isInitialized,
    error: initialSessionState.error,

    setSessionState: (newState) => {
      set((state) => ({ ...state, ...newState }));
    },

    signUp: async (email, password, username) => {
      await sessionManager.signUp(email, password, username);
    },

    signIn: async (email, password) => {
      await sessionManager.signIn(email, password);
    },

    signInWithGoogle: async () => {
      await sessionManager.signInWithGoogle();
    },

    signInWithGitHub: async () => {
      await sessionManager.signInWithGitHub();
    },

    signOut: async () => {
      await sessionManager.signOut();
    },

    resetPassword: async (email) => {
      await sessionManager.resetPassword(email);
    },

    updatePassword: async (newPassword) => {
      await sessionManager.updatePassword(newPassword);
    },

    refreshSession: async () => {
      await sessionManager.forceRefresh();
    },

    isSessionValid: () => {
      return sessionManager.isSessionValid();
    },
  }))
);

// Keep authStore in continuous sync with SessionManager's pub/sub events
sessionManager.subscribe((sessionState) => {
  useAuthStore.getState().setSessionState({
    user: sessionState.user,
    loading: sessionState.loading,
    isInitialized: sessionState.isInitialized,
    error: sessionState.error,
  });
});
