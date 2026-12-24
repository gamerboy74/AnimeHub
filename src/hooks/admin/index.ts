import { useCallback } from 'react';
import { useQuery, useMutation, useQueryClient, keepPreviousData } from '@tanstack/react-query';
import { AdminService, type AdminStats, type UserManagement, type SystemHealth } from '../../services/admin';
import { useCurrentUser, useAuthLoading } from '../auth/selectors';
import { useAuthStore } from '../../stores/authStore';

export function useAdmin() {
  const user = useCurrentUser();
  const authLoading = useAuthLoading();
  const isInitialized = useAuthStore((state) => state.isInitialized);

  const isAdmin = user?.role === 'admin';
  const loading = authLoading || !isInitialized;

  return {
    isAdmin,
    loading,
    error: null,
    refetch: async () => {},
  };
}

export function useAdminStats() {
  const q = useQuery<AdminStats>({
    queryKey: ['admin', 'stats'],
    queryFn: () => AdminService.getAdminStats(),
    staleTime: 5 * 60 * 1000,
    gcTime: 10 * 60 * 1000,
    retry: 1,
  });

  return {
    stats: q.data || null,
    loading: q.isLoading,
    error: q.error ? (q.error as Error).message : null,
    refetch: () => q.refetch(),
  };
}

export function useUserManagement(page: number = 1, limit: number = 20) {
  const queryClient = useQueryClient();

  const q = useQuery<{ users: UserManagement[]; total: number }>({
    queryKey: ['admin', 'users', page, limit],
    queryFn: () => AdminService.getAllUsers(page, limit),
    placeholderData: keepPreviousData,
    staleTime: 60 * 1000,
  });

  const updateMutation = useMutation({
    mutationFn: ({ userId, updates }: { userId: string; updates: Partial<UserManagement> }) =>
      AdminService.updateUser(userId, updates),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['admin', 'users'] });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (userId: string) => AdminService.deleteUser(userId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['admin', 'users'] });
    },
  });

  const updateUser = useCallback(
    async (userId: string, updates: Partial<UserManagement>) => {
      await updateMutation.mutateAsync({ userId, updates });
    },
    [updateMutation]
  );

  const deleteUser = useCallback(
    async (userId: string) => {
      await deleteMutation.mutateAsync(userId);
    },
    [deleteMutation]
  );

  return {
    users: q.data?.users || [],
    total: q.data?.total || 0,
    loading: q.isLoading,
    error: q.error ? (q.error as Error).message : null,
    updateUser,
    deleteUser,
    refetch: () => q.refetch(),
  };
}

export function useSystemHealth() {
  const q = useQuery<SystemHealth>({
    queryKey: ['admin', 'health'],
    queryFn: () => AdminService.getSystemHealth(),
    staleTime: 15 * 1000,
    refetchInterval: 30 * 1000, // declarative polling every 30 seconds
  });

  return {
    health: q.data || null,
    loading: q.isLoading,
    error: q.error ? (q.error as Error).message : null,
    refetch: () => q.refetch(),
  };
}

export function useRecentActivity(limit: number = 10) {
  const q = useQuery<any[]>({
    queryKey: ['admin', 'recentActivity', limit],
    queryFn: () => AdminService.getRecentActivity(limit),
    staleTime: 30 * 1000,
    refetchInterval: 60 * 1000, // declarative polling every 60 seconds
  });

  return {
    activities: q.data || [],
    loading: q.isLoading,
    error: q.error ? (q.error as Error).message : null,
    refetch: () => q.refetch(),
  };
}

export function useAdminActions() {
  const queryClient = useQueryClient();

  const createAdminUserMutation = useMutation({
    mutationFn: ({
      email,
      password,
      username,
    }: {
      email: string;
      password: string;
      username: string;
    }) => AdminService.createAdminUser(email, password, username),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['admin', 'users'] });
      queryClient.invalidateQueries({ queryKey: ['admin', 'stats'] });
    },
  });

  const createAdminUser = useCallback(
    async (email: string, password: string, username: string) => {
      await createAdminUserMutation.mutateAsync({ email, password, username });
    },
    [createAdminUserMutation]
  );

  return {
    createAdminUser,
    loading: createAdminUserMutation.isPending,
    error: createAdminUserMutation.error
      ? (createAdminUserMutation.error as Error).message
      : null,
  };
}
