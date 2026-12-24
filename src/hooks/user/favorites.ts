import { useCallback, useEffect } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { UserService } from '../../services/user';
import { useCurrentUser } from '../auth/selectors';
import { queryKeys } from '../queryKeys';
import { useUserStatusStore } from '../../stores/userStatusStore';

const EMPTY_FAVORITES: any[] = [];

export function useFavoriteActions() {
  const user = useCurrentUser();
  const queryClient = useQueryClient();

  const addToFavorites = useCallback(async (animeId: string) => {
    if (!user?.id) {
      throw new Error('User not authenticated');
    }

    useUserStatusStore.getState().addFavoriteId(animeId);

    try {
      await UserService.addToFavorites(user.id, animeId);
      await queryClient.invalidateQueries({ queryKey: queryKeys.user.favorites(user.id) });
    } catch (err) {
      useUserStatusStore.getState().removeFavoriteId(animeId);
      throw new Error(err instanceof Error ? err.message : 'Failed to add to favorites');
    }
  }, [user?.id, queryClient]);

  const removeFromFavorites = useCallback(async (animeId: string) => {
    if (!user?.id) {
      throw new Error('User not authenticated');
    }

    useUserStatusStore.getState().removeFavoriteId(animeId);

    try {
      await UserService.removeFromFavorites(user.id, animeId);
      await queryClient.invalidateQueries({ queryKey: queryKeys.user.favorites(user.id) });
    } catch (err) {
      useUserStatusStore.getState().addFavoriteId(animeId);
      throw new Error(err instanceof Error ? err.message : 'Failed to remove from favorites');
    }
  }, [user?.id, queryClient]);

  const isInFavorites = useCallback((animeId: string) => {
    return useUserStatusStore.getState().favoriteIds.has(animeId);
  }, []);

  return {
    addToFavorites,
    removeFromFavorites,
    isInFavorites,
  };
}

export function useFavorites() {
  const user = useCurrentUser();
  const { addToFavorites, removeFromFavorites, isInFavorites } = useFavoriteActions();

  const q = useQuery({
    queryKey: queryKeys.user.favorites(user?.id ?? null),
    queryFn: () => UserService.getUserFavorites(user!.id),
    enabled: !!user?.id,
    staleTime: 5 * 60 * 1000,
    gcTime: 10 * 60 * 1000,
  });

  // Sync to userStatusStore Set for O(1) membership lookups
  useEffect(() => {
    if (q.data) {
      useUserStatusStore.getState().setFavoriteIds(q.data.map((item: any) => item.id));
    } else if (!user?.id) {
      useUserStatusStore.getState().setFavoriteIds([]);
    }
  }, [q.data, user?.id]);

  return {
    favorites: q.data ?? EMPTY_FAVORITES,
    loading: q.isLoading,
    error: q.error ? (q.error as Error).message : null,
    addToFavorites,
    removeFromFavorites,
    isInFavorites,
    refetch: q.refetch,
  };
}
