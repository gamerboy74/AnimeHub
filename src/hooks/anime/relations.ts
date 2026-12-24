import { useQuery } from '@tanstack/react-query';
import { AnimeRelationsService } from '../../services/anime/relations';
import type { AnimeRelation, AnimeCharacter } from '../../services/anime/relations';

export interface UseAnimeRelationsResult {
  relatedAnime: AnimeRelation[];
  similarAnime: any[];
  characters: AnimeCharacter[];
  studios: any[];
  loading: boolean;
  error: string | null;
  refetch: () => Promise<any>;
}

export function useAnimeRelations(animeId: string): UseAnimeRelationsResult {
  const q = useQuery({
    queryKey: ['anime', 'relationsBundle', animeId],
    queryFn: async () => {
      const [related, similar, chars, studioData] = await Promise.all([
        AnimeRelationsService.getRelatedAnime(animeId),
        AnimeRelationsService.getSimilarAnime(animeId, 8),
        AnimeRelationsService.getAnimeCharacters(animeId),
        AnimeRelationsService.getAnimeStudios(animeId),
      ]);
      return {
        relatedAnime: related,
        similarAnime: similar,
        characters: chars,
        studios: studioData,
      };
    },
    enabled: !!animeId,
    staleTime: 10 * 60 * 1000,
    gcTime: 30 * 60 * 1000,
    retry: 1,
  });

  return {
    relatedAnime: q.data?.relatedAnime || [],
    similarAnime: q.data?.similarAnime || [],
    characters: q.data?.characters || [],
    studios: q.data?.studios || [],
    loading: q.isLoading,
    error: q.error ? (q.error as Error).message : null,
    refetch: () => q.refetch(),
  };
}

export function useAnimeByTitleSimilarity(baseTitle: string, excludeId: string, limit: number = 10) {
  const enabled = !!baseTitle && !!excludeId;

  const q = useQuery({
    queryKey: ['anime', 'byTitleSimilarity', baseTitle, excludeId, limit],
    queryFn: () => AnimeRelationsService.getAnimeByTitleSimilarity(baseTitle, excludeId, limit),
    enabled,
    staleTime: 5 * 60 * 1000,
    retry: 1,
  });

  return {
    anime: q.data || [],
    loading: q.isLoading,
    error: q.error ? (q.error as Error).message : null,
    refetch: () => q.refetch(),
  };
}

export function useAnimeCharacters(animeId: string) {
  const q = useQuery<AnimeCharacter[]>({
    queryKey: ['anime', 'characters', animeId],
    queryFn: () => AnimeRelationsService.getAnimeCharacters(animeId),
    enabled: !!animeId,
    staleTime: 10 * 60 * 1000,
    gcTime: 30 * 60 * 1000,
    retry: 1,
  });

  return {
    characters: q.data || [],
    loading: q.isLoading,
    error: q.error ? (q.error as Error).message : null,
    refetch: () => q.refetch(),
  };
}

export function useAnimeSearch(criteria: {
  genres?: string[];
  studios?: string[];
  year?: number;
  type?: string;
  status?: string;
  minRating?: number;
  limit?: number;
}) {
  const enabled = !!(
    criteria.genres?.length ||
    criteria.studios?.length ||
    criteria.year ||
    criteria.type ||
    criteria.status ||
    criteria.minRating
  );

  const q = useQuery({
    queryKey: ['anime', 'searchByCriteria', criteria],
    queryFn: () => AnimeRelationsService.searchAnimeByCriteria(criteria),
    enabled,
    staleTime: 3 * 60 * 1000,
    retry: 0,
  });

  return {
    results: q.data || [],
    loading: q.isLoading,
    error: q.error ? (q.error as Error).message : null,
    refetch: () => q.refetch(),
  };
}
