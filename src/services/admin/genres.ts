import { apiClient } from '../../utils/api/client';

export interface GenreStats {
  totalAnime: number;
  healthScore: number;
  emptyGenresCount: number;
  underTaggedCount: number;
  formattingIssuesCount: number;
  uniqueGenresCount: number;
  franchiseDivergenceCount: number;
}

export interface GenreBreakdownItem {
  name: string;
  count: number;
  isCanonical: boolean;
}

export interface IssueAnimeItem {
  id: string;
  title: string;
  mal_id?: number | null;
  poster_url?: string | null;
  genres: string[];
  issue: string;
}

export interface FranchiseDivergence {
  franchiseBase: string;
  totalSeasons: number;
  franchiseGenres: string[];
  mismatchedCount: number;
  anime: Array<{
    id: string;
    title: string;
    currentGenres: string[];
    missingFranchiseGenres: string[];
  }>;
}

export interface GenresScanResult {
  success: boolean;
  stats: GenreStats;
  genreBreakdown: GenreBreakdownItem[];
  issueAnime: IssueAnimeItem[];
  franchiseDivergences: FranchiseDivergence[];
  error?: string;
}

export class AdminGenresService {
  /**
   * Run full diagnostics on the anime catalog genres
   */
  static async scanGenres(): Promise<GenresScanResult> {
    try {
      const response = await apiClient.get<GenresScanResult>('/api/admin/genres/scan');
      if (response && response.success) {
        return response;
      }
      throw new Error(response?.error || 'Failed to scan genres');
    } catch (err: any) {
      console.error('Error scanning genres:', err);
      return {
        success: false,
        stats: {
          totalAnime: 0,
          healthScore: 0,
          emptyGenresCount: 0,
          underTaggedCount: 0,
          formattingIssuesCount: 0,
          uniqueGenresCount: 0,
          franchiseDivergenceCount: 0
        },
        genreBreakdown: [],
        issueAnime: [],
        franchiseDivergences: [],
        error: err.message || 'Unknown scan error'
      };
    }
  }

  /**
   * Sanitize & Normalize formatting across catalog
   */
  static async sanitizeGenres(): Promise<{ success: boolean; fixedCount?: number; message?: string; error?: string }> {
    try {
      const response = await apiClient.post<{ success: boolean; fixedCount?: number; message?: string; error?: string }>(
        '/api/admin/genres/sanitize'
      );
      return response;
    } catch (err: any) {
      console.error('Error sanitizing genres:', err);
      return { success: false, error: err.message || 'Sanitize failed' };
    }
  }

  /**
   * Harmonize genres across franchise seasons
   */
  static async harmonizeFranchises(): Promise<{
    success: boolean;
    updatedAnimeCount?: number;
    harmonizedGroupsCount?: number;
    message?: string;
    error?: string;
  }> {
    try {
      const response = await apiClient.post<{
        success: boolean;
        updatedAnimeCount?: number;
        harmonizedGroupsCount?: number;
        message?: string;
        error?: string;
      }>('/api/admin/genres/harmonize-franchises');
      return response;
    } catch (err: any) {
      console.error('Error harmonizing franchise genres:', err);
      return { success: false, error: err.message || 'Harmonize failed' };
    }
  }

  /**
   * Enrich genres from AniList GraphQL for under-tagged anime
   */
  static async enrichFromAniList(limit: number = 20, animeId?: string): Promise<{
    success: boolean;
    enrichedCount?: number;
    message?: string;
    details?: any[];
    error?: string;
  }> {
    try {
      const response = await apiClient.post<{
        success: boolean;
        enrichedCount?: number;
        message?: string;
        details?: any[];
        error?: string;
      }>('/api/admin/genres/enrich-external', { limit, animeId });
      return response;
    } catch (err: any) {
      console.error('Error enriching genres from AniList:', err);
      return { success: false, error: err.message || 'Enrichment failed' };
    }
  }

  /**
   * Rename or merge a genre across all anime in the database
   */
  static async mergeOrRenameGenre(sourceGenre: string, targetGenre: string): Promise<{
    success: boolean;
    updatedCount?: number;
    message?: string;
    error?: string;
  }> {
    try {
      const response = await apiClient.post<{
        success: boolean;
        updatedCount?: number;
        message?: string;
        error?: string;
      }>('/api/admin/genres/merge-rename', { sourceGenre, targetGenre });
      return response;
    } catch (err: any) {
      console.error('Error merging/renaming genre:', err);
      return { success: false, error: err.message || 'Merge/rename failed' };
    }
  }

  /**
   * Batch add or remove a genre
   */
  static async batchModifyGenre(action: 'add' | 'remove', genre: string, animeIds: string[]): Promise<{
    success: boolean;
    modifiedCount?: number;
    message?: string;
    error?: string;
  }> {
    try {
      const response = await apiClient.post<{
        success: boolean;
        modifiedCount?: number;
        message?: string;
        error?: string;
      }>('/api/admin/genres/batch-modify', { action, genre, animeIds });
      return response;
    } catch (err: any) {
      console.error('Error modifying genres in batch:', err);
      return { success: false, error: err.message || 'Batch modify failed' };
    }
  }

  /**
   * Update genres array for a single anime
   */
  static async updateAnimeGenres(animeId: string, genres: string[]): Promise<{
    success: boolean;
    genres?: string[];
    message?: string;
    error?: string;
  }> {
    try {
      const response = await apiClient.put<{
        success: boolean;
        genres?: string[];
        message?: string;
        error?: string;
      }>(`/api/admin/genres/anime/${animeId}`, { genres });
      return response;
    } catch (err: any) {
      console.error('Error updating anime genres:', err);
      return { success: false, error: err.message || 'Update failed' };
    }
  }

  /**
   * Get canonical anime genres list
   */
  static async getCanonicalGenres(): Promise<string[]> {
    try {
      const response = await apiClient.get<{ success: boolean; canonicalGenres: string[] }>('/api/admin/genres/canonical');
      return response?.canonicalGenres || [];
    } catch {
      return [
        'Action', 'Adventure', 'Award Winning', 'Comedy', 'Drama', 'Ecchi', 'Fantasy',
        'Gourmet', 'Horror', 'Mahou Shoujo', 'Mecha', 'Music', 'Mystery',
        'Psychological', 'Romance', 'Sci-Fi', 'Slice of Life', 'Sports',
        'Supernatural', 'Suspense', 'Thriller'
      ];
    }
  }
}
