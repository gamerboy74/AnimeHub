import { useCallback, useEffect } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { UserService } from '../../services/user';
import { useCurrentUser } from '../auth/selectors';
import { queryKeys } from '../queryKeys';
import { useUserStatusStore } from '../../stores/userStatusStore';

const EMPTY_WATCHLIST: any[] = [];

export function useWatchlistActions() {
  const user = useCurrentUser();
  const queryClient = useQueryClient();

  const addToWatchlist = useCallback(async (animeId: string) => {
    if (!user?.id) {
      throw new Error('User not authenticated');
    }

    useUserStatusStore.getState().addWatchlistId(animeId);

    try {
      await UserService.addToWatchlist(user.id, animeId);
      await queryClient.invalidateQueries({ queryKey: queryKeys.user.watchlist(user.id) });
    } catch (err) {
      useUserStatusStore.getState().removeWatchlistId(animeId);
      throw new Error(err instanceof Error ? err.message : 'Failed to add to watchlist');
    }
  }, [user?.id, queryClient]);

  const removeFromWatchlist = useCallback(async (animeId: string) => {
    if (!user?.id) {
      throw new Error('User not authenticated');
    }

    useUserStatusStore.getState().removeWatchlistId(animeId);

    try {
      await UserService.removeFromWatchlist(user.id, animeId);
      await queryClient.invalidateQueries({ queryKey: queryKeys.user.watchlist(user.id) });
    } catch (err) {
      useUserStatusStore.getState().addWatchlistId(animeId);
      throw new Error(err instanceof Error ? err.message : 'Failed to remove from watchlist');
    }
  }, [user?.id, queryClient]);

  const isInWatchlist = useCallback((animeId: string) => {
    return useUserStatusStore.getState().watchlistIds.has(animeId);
  }, []);

  return {
    addToWatchlist,
    removeFromWatchlist,
    isInWatchlist,
  };
}

export function useWatchlist() {
  const user = useCurrentUser();
  const { addToWatchlist, removeFromWatchlist, isInWatchlist } = useWatchlistActions();

  const q = useQuery({
    queryKey: queryKeys.user.watchlist(user?.id ?? null),
    queryFn: () => UserService.getUserWatchlist(user!.id),
    enabled: !!user?.id,
    staleTime: 5 * 60 * 1000,
    gcTime: 10 * 60 * 1000,
  });

  // Sync to userStatusStore Set for O(1) membership lookups
  useEffect(() => {
    if (q.data) {
      useUserStatusStore.getState().setWatchlistIds(q.data.map((item: any) => item.id));
    } else if (!user?.id) {
      useUserStatusStore.getState().setWatchlistIds([]);
    }
  }, [q.data, user?.id]);

  return {
    watchlist: q.data ?? EMPTY_WATCHLIST,
    loading: q.isLoading,
    error: q.error ? (q.error as Error).message : null,
    addToWatchlist,
    removeFromWatchlist,
    isInWatchlist,
    refetch: q.refetch,
  };
}
