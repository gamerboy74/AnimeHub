import { QueryClient } from '@tanstack/react-query';
import { AnimeService } from '../../services/anime';

/**
 * Invalidate all anime-related React Query caches in a single hierarchical pass.
 * Use this after creating, updating, or deleting anime/episodes.
 */
export async function invalidateAllAnimeCaches(queryClient: QueryClient): Promise<void> {
  await queryClient.invalidateQueries({ queryKey: ['anime'] });
  AnimeService.clearCache();
}

/**
 * Invalidate caches for a specific anime or list caches.
 */
export async function invalidateAnimeCaches(
  queryClient: QueryClient,
  animeId?: string
): Promise<void> {
  if (animeId) {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['anime', 'byId', animeId] }),
      queryClient.invalidateQueries({ queryKey: ['anime', 'list'] }),
      queryClient.invalidateQueries({ queryKey: ['anime', 'recent'] }),
      queryClient.invalidateQueries({ queryKey: ['anime', 'trending'] }),
    ]);
  } else {
    await invalidateAllAnimeCaches(queryClient);
  }
}
