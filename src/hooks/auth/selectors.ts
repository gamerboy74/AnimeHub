// Optimized auth selector hooks powered by Zustand
// Subscribes only to exact slices of state to eliminate unnecessary re-renders

import { useAuthStore } from '../../stores/authStore';

// Hook to get only the current user
export const useCurrentUser = () => useAuthStore((state) => state.user);

// Hook to get only authentication status
export const useIsAuthenticated = () => useAuthStore((state) => !!state.user);

// Hook to get only loading state
export const useAuthLoading = () => useAuthStore((state) => state.loading);

// Hook to get only error state
export const useAuthError = () => useAuthStore((state) => state.error);

// Hook to get only user ID
export const useUserId = () => useAuthStore((state) => state.user?.id || null);

// Hook to get only user email
export const useUserEmail = () => useAuthStore((state) => state.user?.email || null);

// Hook to get only username
export const useUsername = () => useAuthStore((state) => state.user?.username || null);

// Hook to get only subscription type
export const useSubscriptionType = () =>
  useAuthStore((state) => state.user?.subscription_type || 'free');

// Hook to check if user is admin
export const useIsAdmin = () =>
  useAuthStore((state) => state.user?.role === 'admin');

// Hook to check if user is premium
export const useIsPremium = () =>
  useAuthStore((state) => {
    const sub = state.user?.subscription_type;
    return sub === 'premium' || sub === 'vip';
  });

// Hook to get auth actions
export const useAuthActions = () => {
  const store = useAuthStore.getState();
  return {
    signUp: store.signUp,
    signIn: store.signIn,
    signInWithGoogle: store.signInWithGoogle,
    signInWithGitHub: store.signInWithGitHub,
    signOut: store.signOut,
    resetPassword: store.resetPassword,
    updatePassword: store.updatePassword,
    refreshSession: store.refreshSession,
    isSessionValid: store.isSessionValid,
  };
};

export const useSignIn = () => useAuthStore((state) => state.signIn);
export const useSignOut = () => useAuthStore((state) => state.signOut);
export const useSignUp = () => useAuthStore((state) => state.signUp);
export const useResetPassword = () => useAuthStore((state) => state.resetPassword);
export const useUpdatePassword = () => useAuthStore((state) => state.updatePassword);
export const useRefreshSession = () => useAuthStore((state) => state.refreshSession);
export const useIsSessionValid = () => useAuthStore((state) => state.isSessionValid);
