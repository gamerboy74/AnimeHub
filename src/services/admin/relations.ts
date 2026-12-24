import { supabase } from '../../lib/database/supabase'
import { AnimeRelationsService } from '../anime/relations'
import { apiClient } from '../../utils/api/client'

export class AdminRelationsService {
  // Add anime relation
  static async addAnimeRelation(
    animeId: string, 
    relatedAnimeId: string, 
    relationType: string
  ): Promise<{ success: boolean; error?: string }> {
    try {
      const success = await AnimeRelationsService.createAnimeRelation(animeId, relatedAnimeId, relationType)
      
      if (success) {
        return { success: true }
      } else {
        return { success: false, error: 'Failed to create anime relation' }
      }
    } catch (error) {
      console.error('Error adding anime relation:', error)
      return { 
        success: false, 
        error: error instanceof Error ? error.message : 'Unknown error' 
      }
    }
  }

  // Remove anime relation
  static async removeAnimeRelation(relationId: string): Promise<{ success: boolean; error?: string }> {
    try {
      const { error } = await supabase
        .from('anime_relations')
        .delete()
        .eq('id', relationId)

      if (error) {
        console.error('Error removing anime relation:', error)
        return { success: false, error: error.message }
      }

      return { success: true }
    } catch (error) {
      console.error('Error removing anime relation:', error)
      return { 
        success: false, 
        error: error instanceof Error ? error.message : 'Unknown error' 
      }
    }
  }

  // Add anime character
  static async addAnimeCharacter(
    animeId: string,
    characterData: {
      name: string
      name_japanese?: string
      name_romaji?: string
      image_url?: string
      role: string
      description?: string
      voice_actor?: string
      voice_actor_japanese?: string
    }
  ): Promise<{ success: boolean; error?: string }> {
    try {
      const success = await AnimeRelationsService.createAnimeCharacter({
        anime_id: animeId,
        ...characterData
      })

      if (success) {
        return { success: true }
      } else {
        return { success: false, error: 'Failed to create anime character' }
      }
    } catch (error) {
      console.error('Error adding anime character:', error)
      return { 
        success: false, 
        error: error instanceof Error ? error.message : 'Unknown error' 
      }
    }
  }

  // Update anime character
  static async updateAnimeCharacter(
    characterId: string,
    characterData: {
      name?: string
      name_japanese?: string
      name_romaji?: string
      image_url?: string
      role?: string
      description?: string
      voice_actor?: string
      voice_actor_japanese?: string
    }
  ): Promise<{ success: boolean; error?: string }> {
    try {
      const { error } = await supabase
        .from('anime_characters')
        .update(characterData)
        .eq('id', characterId)

      if (error) {
        console.error('Error updating anime character:', error)
        return { success: false, error: error.message }
      }

      return { success: true }
    } catch (error) {
      console.error('Error updating anime character:', error)
      return { 
        success: false, 
        error: error instanceof Error ? error.message : 'Unknown error' 
      }
    }
  }

  // Delete anime character
  static async deleteAnimeCharacter(characterId: string): Promise<{ success: boolean; error?: string }> {
    try {
      const { error } = await supabase
        .from('anime_characters')
        .delete()
        .eq('id', characterId)

      if (error) {
        console.error('Error deleting anime character:', error)
        return { success: false, error: error.message }
      }

      return { success: true }
    } catch (error) {
      console.error('Error deleting anime character:', error)
      return { 
        success: false, 
        error: error instanceof Error ? error.message : 'Unknown error' 
      }
    }
  }

  // Bulk import anime relations from external APIs
  // Scan relations diagnostics via backend
  static async scanRelations(): Promise<{ success: boolean; stats?: any; linkableList?: any[]; missingReciprocalList?: any[]; animeWithoutRelations?: any[]; orphans?: any[]; error?: string }> {
    try {
      const res = await apiClient.get<any>('/api/admin/relations/scan');
      return res;
    } catch (error) {
      console.error('Error scanning relations:', error);
      return { success: false, error: error instanceof Error ? error.message : 'Unknown error' };
    }
  }

  // Auto-link relations to local anime
  static async autoLinkLocalAnime(): Promise<{ success: boolean; linkedCount?: number; mergedCount?: number; message?: string; error?: string }> {
    try {
      const res = await apiClient.post<any>('/api/admin/relations/auto-link');
      return res;
    } catch (error) {
      console.error('Error auto-linking relations:', error);
      return { success: false, error: error instanceof Error ? error.message : 'Unknown error' };
    }
  }

  // Fix reciprocal relations
  static async fixReciprocalRelations(): Promise<{ success: boolean; createdCount?: number; message?: string; error?: string }> {
    try {
      const res = await apiClient.post<any>('/api/admin/relations/fix-bidirectional');
      return res;
    } catch (error) {
      console.error('Error fixing reciprocal relations:', error);
      return { success: false, error: error.message || 'Unknown error' };
    }
  }

  // Auto franchise links
  static async autoFranchiseRelations(): Promise<{ success: boolean; createdCount?: number; message?: string; error?: string }> {
    try {
      const res = await apiClient.post<any>('/api/admin/relations/auto-franchise');
      return res;
    } catch (error) {
      console.error('Error auto-franchise relations:', error);
      return { success: false, error: error instanceof Error ? error.message : 'Unknown error' };
    }
  }

  // Sync external relations for a specific anime
  static async fetchExternalRelations(animeId: string, malId?: number, title?: string): Promise<{ success: boolean; relationsAdded?: number; message?: string; error?: string }> {
    try {
      const res = await apiClient.post<any>('/api/admin/relations/fetch-external', { animeId, malId, title });
      return res;
    } catch (error) {
      console.error('Error syncing external relations:', error);
      return { success: false, error: error instanceof Error ? error.message : 'Unknown error' };
    }
  }

  // Batch sync missing relations
  static async batchSyncMissingRelations(limit = 10): Promise<{ success: boolean; processedCount?: number; totalRelationsAdded?: number; message?: string; error?: string }> {
    try {
      const res = await apiClient.post<any>('/api/admin/relations/batch-sync-missing', { limit });
      return res;
    } catch (error) {
      console.error('Error batch syncing missing relations:', error);
      return { success: false, error: error instanceof Error ? error.message : 'Unknown error' };
    }
  }

  // Get single anime relation tree
  static async getAnimeRelationsTree(animeId: string): Promise<{ success: boolean; anime?: any; outgoing?: any[]; incoming?: any[]; totalRelations?: number; error?: string }> {
    try {
      const res = await apiClient.get<any>(`/api/admin/relations/anime/${animeId}`);
      return res;
    } catch (error) {
      console.error('Error fetching anime relation tree:', error);
      return { success: false, error: error instanceof Error ? error.message : 'Unknown error' };
    }
  }

  // Create manual relation
  static async createRelation(sourceAnimeId: string, targetAnimeId: string, relationType: string, createReciprocal = true): Promise<{ success: boolean; message?: string; error?: string }> {
    try {
      const res = await apiClient.post<any>('/api/admin/relations/create', { sourceAnimeId, targetAnimeId, relationType, createReciprocal });
      return res;
    } catch (error) {
      console.error('Error creating relation:', error);
      return { success: false, error: error instanceof Error ? error.message : 'Unknown error' };
    }
  }

  // Delete relation with optional reciprocal
  static async deleteRelation(relationId: string, deleteReciprocal = true): Promise<{ success: boolean; message?: string; error?: string }> {
    try {
      const res = await apiClient.delete<any>(`/api/admin/relations/${relationId}`, { params: { deleteReciprocal } });
      return res;
    } catch (error) {
      console.error('Error deleting relation:', error);
      return { success: false, error: error instanceof Error ? error.message : 'Unknown error' };
    }
  }

  // Get all anime relations for admin management (without crashing on foreign keys)
  static async getAllAnimeRelations(
    page: number = 1, 
    limit: number = 20,
    search?: string,
    relationType?: string
  ): Promise<{ 
    data: any[]; 
    total: number; 
    error?: string 
  }> {
    try {
      const from = (page - 1) * limit
      const to = from + limit - 1

      let query = supabase
        .from('anime_relations')
        .select(`
          *,
          anime:anime!anime_relations_anime_id_fkey (id, title, poster_url)
        `, { count: 'exact' })

      if (relationType && relationType !== 'ALL') {
        query = query.eq('relation_type', relationType.toUpperCase())
      }

      if (search && search.trim() !== '') {
        const cleanSearch = search.trim().replace(/[,()]/g, ' ').trim()
        if (cleanSearch) {
          // Find matching anime IDs to allow searching by source or target title
          const { data: matchedAnime } = await supabase
            .from('anime')
            .select('id')
            .or(`title.ilike.%${cleanSearch}%,title_english.ilike.%${cleanSearch}%,title_japanese.ilike.%${cleanSearch}%`)
            .limit(100)

          const matchedIds = (matchedAnime || []).map(a => a.id)

          if (matchedIds.length > 0) {
            query = query.or(`title.ilike.%${cleanSearch}%,anime_id.in.(${matchedIds.join(',')}),related_anime_id.in.(${matchedIds.join(',')})`)
          } else {
            query = query.ilike('title', `%${cleanSearch}%`)
          }
        }
      }

      const { data, error, count } = await query
        .range(from, to)
        .order('created_at', { ascending: false })

      if (error) {
        console.error('Error fetching anime relations:', error)
        return { data: [], total: 0, error: error.message }
      }

      const rawList = data || []
      const isUuid = (s: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s || '')

      // Collect target UUIDs and MAL IDs to resolve local anime
      const targetUuids = rawList.filter(r => isUuid(r.related_anime_id)).map(r => r.related_anime_id)
      const targetMalIds = rawList.filter(r => r.mal_id).map(r => Number(r.mal_id))

      let localAnimeMap = new Map<string, any>()
      let malAnimeMap = new Map<number, any>()

      if (targetUuids.length > 0 || targetMalIds.length > 0) {
        const filters: string[] = []
        if (targetUuids.length > 0) filters.push(`id.in.(${targetUuids.join(',')})`)
        if (targetMalIds.length > 0) filters.push(`mal_id.in.(${targetMalIds.join(',')})`)

        const { data: matchedAnime } = await supabase
          .from('anime')
          .select('id, title, poster_url, year, type, status, mal_id')
          .or(filters.join(','))

        if (matchedAnime) {
          matchedAnime.forEach(a => {
            localAnimeMap.set(a.id, a)
            if (a.mal_id) malAnimeMap.set(Number(a.mal_id), a)
          })
        }
      }

      const enriched = rawList.map(r => {
        let localTarget = null
        if (isUuid(r.related_anime_id) && localAnimeMap.has(r.related_anime_id)) {
          localTarget = localAnimeMap.get(r.related_anime_id)
        } else if (r.mal_id && malAnimeMap.has(Number(r.mal_id))) {
          localTarget = malAnimeMap.get(Number(r.mal_id))
        }

        return {
          ...r,
          is_local: !!localTarget,
          related_anime: localTarget ? {
            id: localTarget.id,
            title: localTarget.title,
            poster_url: localTarget.poster_url,
          } : {
            id: r.related_anime_id,
            title: r.title || 'External Media',
            poster_url: r.poster_url,
          }
        }
      })

      return {
        data: enriched,
        total: count || 0
      }
    } catch (error) {
      console.error('Error in getAllAnimeRelations:', error)
      return {
        data: [],
        total: 0,
        error: error instanceof Error ? error.message : 'Unknown error'
      }
    }
  }

  // Get all anime characters for admin management
  static async getAllAnimeCharacters(
    animeId?: string,
    page: number = 1, 
    limit: number = 20
  ): Promise<{ 
    data: any[]; 
    total: number; 
    error?: string 
  }> {
    try {
      const from = (page - 1) * limit
      const to = from + limit - 1

      let query = supabase
        .from('anime_characters')
        .select(`
          *,
          anime:anime!anime_characters_anime_id_fkey (id, title, poster_url)
        `, { count: 'exact' })

      if (animeId) {
        query = query.eq('anime_id', animeId)
      }

      const { data, error, count } = await query
        .range(from, to)
        .order('created_at', { ascending: false })

      if (error) {
        console.error('Error fetching anime characters:', error)
        return { data: [], total: 0, error: error.message }
      }

      return {
        data: data || [],
        total: count || 0
      }
    } catch (error) {
      console.error('Error in getAllAnimeCharacters:', error)
      return {
        data: [],
        total: 0,
        error: error instanceof Error ? error.message : 'Unknown error'
      }
    }
  }

  // Search anime for relation management
  static async searchAnimeForRelations(
    query: string, 
    limit: number = 10
  ): Promise<{ 
    data: any[]; 
    error?: string 
  }> {
    try {
      const { data, error } = await supabase
        .from('anime')
        .select('id, title, title_japanese, poster_url, year, type, status')
        .or(`title.ilike.%${query}%,title_japanese.ilike.%${query}%`)
        .order('title')
        .limit(limit)

      if (error) {
        console.error('Error searching anime:', error)
        return { data: [], error: error.message }
      }

      return {
        data: data || []
      }
    } catch (error) {
      console.error('Error in searchAnimeForRelations:', error)
      return {
        data: [],
        error: error instanceof Error ? error.message : 'Unknown error'
      }
    }
  }
}
