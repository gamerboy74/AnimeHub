import { create } from 'zustand';
import { subscribeWithSelector } from 'zustand/middleware';

export interface UserStatusState {
  watchlistIds: Set<string>;
  favoriteIds: Set<string>;
}

export interface UserStatusActions {
  setWatchlistIds: (ids: string[] | Set<string>) => void;
  setFavoriteIds: (ids: string[] | Set<string>) => void;
  addWatchlistId: (id: string) => void;
  removeWatchlistId: (id: string) => void;
  addFavoriteId: (id: string) => void;
  removeFavoriteId: (id: string) => void;
  clear: () => void;
}

export type UserStatusStore = UserStatusState & UserStatusActions;

export const useUserStatusStore = create<UserStatusStore>()(
  subscribeWithSelector((set) => ({
    watchlistIds: new Set<string>(),
    favoriteIds: new Set<string>(),

    setWatchlistIds: (ids) => {
      set({ watchlistIds: new Set(ids) });
    },

    setFavoriteIds: (ids) => {
      set({ favoriteIds: new Set(ids) });
    },

    addWatchlistId: (id) => {
      set((state) => {
        if (state.watchlistIds.has(id)) return state;
        const next = new Set(state.watchlistIds);
        next.add(id);
        return { watchlistIds: next };
      });
    },

    removeWatchlistId: (id) => {
      set((state) => {
        if (!state.watchlistIds.has(id)) return state;
        const next = new Set(state.watchlistIds);
        next.delete(id);
        return { watchlistIds: next };
      });
    },

    addFavoriteId: (id) => {
      set((state) => {
        if (state.favoriteIds.has(id)) return state;
        const next = new Set(state.favoriteIds);
        next.add(id);
        return { favoriteIds: next };
      });
    },

    removeFavoriteId: (id) => {
      set((state) => {
        if (!state.favoriteIds.has(id)) return state;
        const next = new Set(state.favoriteIds);
        next.delete(id);
        return { favoriteIds: next };
      });
    },

    clear: () => {
      set({
        watchlistIds: new Set<string>(),
        favoriteIds: new Set<string>(),
      });
    },
  }))
);

/**
 * Fast O(1) selector hook for checking if an anime is in watchlist.
 * Only re-renders the component when the boolean membership of THIS SPECIFIC ID changes!
 */
export function useIsInWatchlist(animeId: string): boolean {
  return useUserStatusStore((state) => state.watchlistIds.has(animeId));
}

/**
 * Fast O(1) selector hook for checking if an anime is favorited.
 * Only re-renders the component when the boolean membership of THIS SPECIFIC ID changes!
 */
export function useIsFavorite(animeId: string): boolean {
  return useUserStatusStore((state) => state.favoriteIds.has(animeId));
}
