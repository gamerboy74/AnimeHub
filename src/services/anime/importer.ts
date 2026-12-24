import { supabase } from '../../lib/database/supabase'
import type { Tables } from '../../lib/database/supabase'

type Anime = Tables<'anime'>

// External API Types
interface JikanAnime {
  mal_id: number
  title: string
  title_english?: string
  title_japanese?: string
  title_synonyms?: string[]
  images?: {
    jpg?: {
      image_url?: string
      small_image_url?: string
      large_image_url?: string
    }
    webp?: {
      image_url?: string
      small_image_url?: string
      large_image_url?: string
    }
  }
  trailer?: {
    youtube_id?: string
    url?: string
    embed_url?: string
  }
  type?: string
  source?: string
  episodes?: number
  status?: string
  airing?: boolean
  aired?: {
    from?: string
    to?: string
    prop?: {
      from?: { year?: number; month?: number; day?: number }
      to?: { year?: number; month?: number; day?: number }
    }
  }
  duration?: string
  rating?: string
  score?: number
  scored_by?: number
  rank?: number
  popularity?: number
  members?: number
  favorites?: number
  synopsis?: string
  background?: string
  season?: string
  year?: number
  broadcast?: {
    day?: string
    time?: string
    timezone?: string
    string?: string
  }
  producers?: Array<{ mal_id: number; type: string; name: string; url: string }>
  licensors?: Array<{ mal_id: number; type: string; name: string; url: string }>
  studios?: Array<{ mal_id: number; type: string; name: string; url: string }>
  genres?: Array<{ mal_id: number; type: string; name: string; url: string }>
  explicit_genres?: Array<{ mal_id: number; type: string; name: string; url: string }>
  themes?: Array<{ mal_id: number; type: string; name: string; url: string }>
  demographics?: Array<{ mal_id: number; type: string; name: string; url: string }>
}

interface AniListAnime {
  id: number
  idMal?: number | null
  title: {
    romaji?: string
    english?: string
    native?: string
    userPreferred?: string
  }
  description?: string
  format?: string
  status?: string
  startDate?: {
    year?: number
    month?: number
    day?: number
  }
  endDate?: {
    year?: number
    month?: number
    day?: number
  }
  season?: string
  seasonYear?: number
  seasonInt?: number
  episodes?: number
  duration?: number
  source?: string
  trailer?: {
    id?: string
    site?: string
    thumbnail?: string
  }
  coverImage?: {
    extraLarge?: string
    large?: string
    medium?: string
    color?: string
  }
  bannerImage?: string
  genres?: string[]
  synonyms?: string[]
  averageScore?: number
  meanScore?: number
  popularity?: number
  trending?: number
  favourites?: number
  studios?: {
    nodes: Array<{
      id: number
      name: string
    }>
  }
  externalLinks?: Array<{
    id: number
    url: string
    site: string
    type?: string
    language?: string
  }>
}

interface ImportResult {
  success: boolean
  imported: number
  skipped: number
  errors: string[]
  duplicates: string[]
}

export class AnimeImporterService {
  private static readonly JIKAN_BASE_URL = 'https://api.jikan.moe/v4'
  private static readonly ANILIST_BASE_URL = 'https://graphql.anilist.co'

  /**
   * Fetch from Jikan API with a per-attempt timeout + automatic retry/backoff.
   * - timeoutMs: each individual attempt is aborted if it takes longer than this.
   *   Default 5 s — prevents a slow 504 from hanging the spinner for 30+ s.
   * - maxRetries: how many attempts before giving up.
   *   Pass 1 for UI-critical paths (trending/seasonal) so fallback is instant.
   *   Pass 3 for import paths where data completeness matters more than speed.
   */
  private static async jikanFetch(url: string, maxRetries = 3, timeoutMs = 5000): Promise<Response> {
    let lastError: Error | null = null
    for (let attempt = 1; attempt <= maxRetries; attempt++) {
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), timeoutMs)
      try {
        const response = await fetch(url, { signal: controller.signal })
        clearTimeout(timer)
        // Success or client errors that won't benefit from retry (400, 404)
        if (response.ok || response.status === 400 || response.status === 404) return response
        // Rate limited — respect Retry-After header or use exponential backoff
        if (response.status === 429) {
          const retryAfterHeader = response.headers.get('Retry-After')
          const waitMs = retryAfterHeader ? parseInt(retryAfterHeader) * 1000 : Math.pow(2, attempt) * 1000
          console.warn(`⚠️ Jikan 429 rate limit (attempt ${attempt}/${maxRetries}). Waiting ${waitMs / 1000}s…`)
          if (attempt < maxRetries) { await new Promise(r => setTimeout(r, waitMs)); continue }
          lastError = new Error('Jikan API is rate limited. Please wait a moment and try again.')
          break
        }
        // Server errors — retry with backoff
        if (response.status >= 500) {
          const waitMs = Math.pow(2, attempt) * 500
          console.warn(`⚠️ Jikan ${response.status} server error (attempt ${attempt}/${maxRetries}). Retrying in ${waitMs / 1000}s…`)
          if (attempt < maxRetries) { await new Promise(r => setTimeout(r, waitMs)); continue }
          lastError = new Error(`Jikan API server error: ${response.status}. Try again later.`)
          break
        }
        lastError = new Error(`Jikan API error: ${response.status}`)
        break
      } catch (err: any) {
        clearTimeout(timer)
        // AbortError = our 5s timeout fired
        if (err?.name === 'AbortError') {
          console.warn(`⚠️ Jikan request timed out after ${timeoutMs / 1000}s (attempt ${attempt}/${maxRetries}): ${url}`)
          lastError = new Error(`Jikan API timed out after ${timeoutMs / 1000}s`)
        } else {
          lastError = err instanceof Error ? err : new Error(String(err))
        }
        if (attempt < maxRetries) await new Promise(r => setTimeout(r, Math.pow(2, attempt) * 500))
      }
    }
    throw lastError || new Error('Jikan API request failed')
  }

  static async getJikanAnimeByMalId(malId: number): Promise<JikanAnime | null> {
    try {
      const response = await this.jikanFetch(`${this.JIKAN_BASE_URL}/anime/${malId}/full`)

      if (!response.ok) {
        throw new Error(`Jikan API error: ${response.status}`)
      }

      const data = await response.json()
      return data.data || null
    } catch (error) {
      console.error('Error fetching Jikan anime by MAL ID:', error)
      return null
    }
  }
  
  // Search anime from Jikan API with automatic AniList fallback if Jikan times out or fails (e.g. 504 Gateway Timeout)
  static async searchJikanAnime(query: string, limit: number = 20, page: number = 1): Promise<JikanAnime[]> {
    try {
      // Jikan API has a maximum limit of 25 for search requests
      const safeLimit = Math.min(limit, 25)
      // Fast single attempt with 3500ms timeout to avoid hanging if Jikan is experiencing 504 Gateway Timeout
      const response = await this.jikanFetch(
        `${this.JIKAN_BASE_URL}/anime?q=${encodeURIComponent(query)}&limit=${safeLimit}&page=${page}`,
        1,
        3500
      )
      
      if (!response.ok) {
        if (response.status === 400) {
          throw new Error(`Jikan API error: Invalid request parameters. Please check your search query and try again.`)
        }
        throw new Error(`Jikan API error: ${response.status}`)
      }
      
      const data = await response.json()
      const items = data.data || []
      ;(items as any).pageInfo = { hasNextPage: Boolean(data.pagination?.has_next_page) }
      return items
    } catch (error) {
      console.warn('⚠️ Jikan search failed or timed out. Falling back to AniList search:', error)
      try {
        const aniListItems = await this.searchAniListAnime(query, limit, page)
        const mappedItems: JikanAnime[] = aniListItems.map(item => this.mapAniListToJikan(item))
        ;(mappedItems as any).pageInfo = (aniListItems as any).pageInfo || { hasNextPage: false }
        return mappedItems
      } catch (fallbackError) {
        console.error('Error in AniList fallback search:', fallbackError)
        throw new Error(`Failed to search anime: ${error instanceof Error ? error.message : 'Unknown error'}`)
      }
    }
  }

  // Search anime from AniList API (optimized: excludes heavy character & relation sub-trees for instant response)
  static async searchAniListAnime(query: string, limit: number = 20, page: number = 1): Promise<AniListAnime[]> {
    try {
      const graphqlQuery = `
        query ($search: String, $perPage: Int, $page: Int) {
          Page(page: $page, perPage: $perPage) {
            pageInfo {
              currentPage
              hasNextPage
              total
              perPage
              lastPage
            }
            media(search: $search, type: ANIME) {
              id
              idMal
              title {
                romaji
                english
                native
              }
              description
              format
              status
              startDate {
                year
                month
                day
              }
              endDate {
                year
                month
                day
              }
              season
              seasonYear
              seasonInt
              episodes
              duration
              source
              trailer {
                id
                site
                thumbnail
              }
              coverImage {
                extraLarge
                large
                medium
                color
              }
              bannerImage
              genres
              synonyms
              averageScore
              meanScore
              popularity
              trending
              favourites
              studios {
                nodes {
                  id
                  name
                }
              }
            }
          }
        }
      `

      const response = await fetch(this.ANILIST_BASE_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          query: graphqlQuery,
          variables: {
            search: query,
            perPage: limit,
            page
          }
        })
      })

      if (!response.ok) {
        throw new Error(`AniList API error: ${response.status}`)
      }

      const data = await response.json()
      const mediaList = data.data?.Page?.media || []
      ;(mediaList as any).pageInfo = data.data?.Page?.pageInfo || { hasNextPage: mediaList.length >= limit }
      return mediaList
    } catch (error) {
      console.error('Error searching AniList anime:', error)
      throw new Error(`Failed to search anime: ${error instanceof Error ? error.message : 'Unknown error'}`)
    }
  }

  // Convert Jikan anime data to our database format
  static mapJikanToDatabase(jikanAnime: JikanAnime): Partial<Anime> {
    const duration = jikanAnime.duration ? this.parseDuration(jikanAnime.duration) : null
    
    // Debug trailer data
    console.log('🎬 Jikan trailer debug:', {
      title: jikanAnime.title,
      trailer: jikanAnime.trailer,
      hasEmbedUrl: !!jikanAnime.trailer?.embed_url,
      hasYoutubeId: !!jikanAnime.trailer?.youtube_id,
      embedUrl: jikanAnime.trailer?.embed_url,
      youtubeId: jikanAnime.trailer?.youtube_id
    })
    
    // Fallback image for poster if not available
    const fallbackPoster = '/assets/images/default-anime-poster.jpg'
    const posterUrl = jikanAnime.images?.jpg?.large_image_url || jikanAnime.images?.webp?.large_image_url || fallbackPoster
    
    return {
      title: jikanAnime.title_english || jikanAnime.title,
      title_english: jikanAnime.title_english || null,
      title_romaji: jikanAnime.title,
      title_japanese: jikanAnime.title_japanese || null,
      title_synonyms: jikanAnime.title_synonyms || [],
      mal_id: jikanAnime.mal_id || null,
      description: jikanAnime.synopsis || null,
      poster_url: posterUrl,
      banner_url: null, // Jikan doesn't provide banner images
      trailer_url: jikanAnime.trailer?.embed_url || (jikanAnime.trailer?.youtube_id ? `https://www.youtube.com/embed/${jikanAnime.trailer.youtube_id}` : null),
      rating: jikanAnime.score || null,
      year: jikanAnime.year || jikanAnime.aired?.prop?.from?.year || null,
      status: this.mapJikanStatus(jikanAnime.status),
      type: this.mapJikanType(jikanAnime.type),
      genres: jikanAnime.genres?.map(g => g.name) || [],
      studios: jikanAnime.studios?.map(s => s.name) || [],
      total_episodes: jikanAnime.episodes || null,
      duration: duration,
      age_rating: this.mapJikanRating(jikanAnime.rating),
      // Stash full studio objects for importJikanStudios (not persisted to DB)
      __jikan_studios: jikanAnime.studios || [],
    } as any
  }

  // Convert AniList anime data to our database format
  static mapAniListToDatabase(aniListAnime: AniListAnime): Partial<Anime> {
    const title = aniListAnime.title?.english || aniListAnime.title?.romaji || aniListAnime.title?.native || ''
    const year = aniListAnime.startDate?.year || aniListAnime.seasonYear || null
    
    // Debug trailer data
    console.log('🎬 AniList trailer debug:', {
      title: title,
      trailer: aniListAnime.trailer,
      hasTrailer: !!aniListAnime.trailer?.id,
      trailerId: aniListAnime.trailer?.id,
      trailerSite: aniListAnime.trailer?.site
    })
    
    const trailerUrl = aniListAnime.trailer?.id ? this.formatTrailerUrl(aniListAnime.trailer.id, aniListAnime.trailer.site) : null
    
    // Fallback image for poster if not available
    const fallbackPoster = '/assets/images/default-anime-poster.jpg'
    const posterUrl = aniListAnime.coverImage?.large || aniListAnime.coverImage?.medium || fallbackPoster
    
    return {
      title: title,
      title_english: aniListAnime.title?.english || null,
      title_romaji: aniListAnime.title?.romaji || null,
      title_japanese: aniListAnime.title?.native || null,
      title_synonyms: aniListAnime.synonyms || [],
      mal_id: (aniListAnime as any).idMal || null,
      description: aniListAnime.description ? this.stripHtmlTags(aniListAnime.description) : null,
      poster_url: posterUrl,
      banner_url: aniListAnime.bannerImage || null,
      trailer_url: trailerUrl,
      rating: aniListAnime.averageScore ? aniListAnime.averageScore / 10 : null, // AniList uses 0-100 scale
      year: year,
      status: this.mapAniListStatus(aniListAnime.status),
      type: this.mapAniListType(aniListAnime.format),
      genres: aniListAnime.genres || [],
      studios: aniListAnime.studios?.nodes?.map(s => s.name) || [],
      total_episodes: aniListAnime.episodes || null,
      duration: aniListAnime.duration || null,
      age_rating: null // AniList doesn't provide age rating in this query
    }
  }

  // Convert AniList anime to JikanAnime format for compatibility/fallback
  static mapAniListToJikan(ani: AniListAnime): JikanAnime {
    const title = ani.title?.english || ani.title?.romaji || ani.title?.native || 'Untitled Anime'
    const poster = ani.coverImage?.extraLarge || ani.coverImage?.large || ani.coverImage?.medium
    const year = ani.startDate?.year || ani.seasonYear || undefined
    const youtubeId = ani.trailer?.site === 'youtube' ? ani.trailer.id : undefined

    return {
      mal_id: ani.idMal || ani.id,
      title: title,
      title_english: ani.title?.english,
      title_japanese: ani.title?.native,
      title_synonyms: ani.synonyms || [],
      images: {
        jpg: {
          image_url: poster,
          small_image_url: ani.coverImage?.medium,
          large_image_url: ani.coverImage?.extraLarge || ani.coverImage?.large
        },
        webp: {
          image_url: poster,
          small_image_url: ani.coverImage?.medium,
          large_image_url: ani.coverImage?.extraLarge || ani.coverImage?.large
        }
      },
      trailer: youtubeId ? {
        youtube_id: youtubeId,
        embed_url: `https://www.youtube.com/embed/${youtubeId}`,
        url: `https://www.youtube.com/watch?v=${youtubeId}`
      } : undefined,
      type: ani.format || undefined,
      episodes: ani.episodes || undefined,
      status: ani.status || undefined,
      airing: ani.status === 'RELEASING',
      duration: ani.duration ? `${ani.duration} min` : undefined,
      score: ani.averageScore ? ani.averageScore / 10 : undefined,
      synopsis: ani.description ? this.stripHtmlTags(ani.description) : undefined,
      year: year,
      genres: (ani.genres || []).map((name, idx) => ({ mal_id: idx, type: 'genre', name, url: '' })),
      studios: (ani.studios?.nodes || []).map((s) => ({ mal_id: s.id, type: 'studio', name: s.name, url: '' }))
    } as JikanAnime
  }

  // Helper to check duplicate anime by MAL ID or case-insensitive titles (title, title_english, title_romaji, title_japanese)
  static async checkDuplicateAnime(animeData: Partial<Anime>): Promise<any | null> {
    try {
      // 1. Check by MAL ID if present
      const malId = (animeData as any).mal_id
      if (malId) {
        const { data } = await supabase
          .from('anime')
          .select('id, title, mal_id')
          .eq('mal_id', malId)
          .maybeSingle()
        if (data) return data
      }

      // 2. Check by titles
      const titles = [
        animeData.title,
        animeData.title_english,
        animeData.title_romaji,
        animeData.title_japanese
      ].filter((t): t is string => Boolean(t && t.trim()))

      if (titles.length > 0) {
        const queries = [
          supabase.from('anime').select('id, title').in('title', titles),
          supabase.from('anime').select('id, title').in('title_english', titles),
          supabase.from('anime').select('id, title').in('title_romaji', titles),
          supabase.from('anime').select('id, title').in('title_japanese', titles)
        ]
        
        const results = await Promise.all(queries)
        for (const { data } of results) {
          if (data && data.length > 0) {
            return data[0]
          }
        }
      }
    } catch (err) {
      console.warn('Error checking duplicate anime:', err)
    }
    return null
  }

  // Fast bulk duplicate checking for multiple anime candidates in 1-2 SQL queries
  static async bulkCheckDuplicateAnime(candidates: Array<{ mal_id?: number | null; title?: string | null; title_english?: string | null; title_romaji?: string | null; title_japanese?: string | null }>): Promise<{ existingMalIds: Set<number>; existingTitles: Set<string> }> {
    const existingMalIds = new Set<number>()
    const existingTitles = new Set<string>()

    const malIds = candidates.map(c => c.mal_id).filter((id): id is number => Boolean(id))
    const titles = Array.from(new Set(
      candidates.flatMap(c => [c.title, c.title_english, c.title_romaji, c.title_japanese])
        .filter((t): t is string => Boolean(t && t.trim()))
    ))

    if (malIds.length === 0 && titles.length === 0) {
      return { existingMalIds, existingTitles }
    }

    try {
      const queries = []
      if (malIds.length > 0) {
        queries.push(
          supabase.from('anime').select('mal_id, title, title_english, title_romaji, title_japanese').in('mal_id', malIds)
        )
      }
      if (titles.length > 0) {
        queries.push(
          supabase.from('anime').select('mal_id, title, title_english, title_romaji, title_japanese').in('title', titles)
        )
        queries.push(
          supabase.from('anime').select('mal_id, title, title_english, title_romaji, title_japanese').in('title_english', titles)
        )
      }

      const results = await Promise.all(queries)
      for (const { data } of results) {
        if (data) {
          for (const row of data) {
            if (row.mal_id) existingMalIds.add(row.mal_id)
            if (row.title) existingTitles.add(row.title.toLowerCase().trim())
            if (row.title_english) existingTitles.add(row.title_english.toLowerCase().trim())
            if (row.title_romaji) existingTitles.add(row.title_romaji.toLowerCase().trim())
            if (row.title_japanese) existingTitles.add(row.title_japanese.toLowerCase().trim())
          }
        }
      }
    } catch (err) {
      console.warn('Error in bulkCheckDuplicateAnime:', err)
    }

    return { existingMalIds, existingTitles }
  }

  // Import anime from external API
  static async importAnime(
    animeData: Partial<Anime>, 
    options?: { 
      skipAutoScrape?: boolean; 
      awaitSecondaryData?: boolean;
      skipDuplicateCheck?: boolean;
      isNewAnime?: boolean;
      skipTitleEnrichment?: boolean;
    }
  ): Promise<Anime | null> {
    try {
      if (!options?.skipDuplicateCheck) {
        // Check for duplicates by title or MAL ID
        const existingAnime = await this.checkDuplicateAnime(animeData)

        if (existingAnime) {
          console.log(`Anime "${animeData.title}" already exists, skipping import`)
          return existingAnime as Anime
        }
      }

      // Insert new anime (strip internal fields before sending to DB)
      const { __jikan_studios, ...dbData } = animeData as any
      const { data, error } = await supabase
        .from('anime')
        .insert({
          ...dbData,
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString()
        })
        .select()
        .single()

      if (error) {
        console.error('Error importing anime:', error)
        throw new Error(`Failed to import anime: ${error.message}`)
      }

      console.log(`Successfully imported anime: ${animeData.title}`)

      // Auto-create episode stubs from Jikan if mal_id is available
      if (data && (animeData as any).mal_id) {
        try {
          const episodeResult = await this.autoCreateEpisodeStubs(
            data.id,
            (animeData as any).mal_id,
            animeData.title || '',
            data.total_episodes || (animeData as any).total_episodes,
            { isNewAnime: true, skipTitleEnrichment: options?.skipTitleEnrichment }
          )
          console.log(`📺 Episode stubs: ${episodeResult.created} created, ${episodeResult.skipped} skipped`)

          // If Jikan returned zero episodes, we used to delete the anime here.
          // However, we should keep it because it might just not be aired yet or Jikan is missing data.
          if (episodeResult.total === 0) {
            console.log(`⚠️ No episode stubs found for "${animeData.title}" on Jikan, but keeping the anime record.`)
          }

          // Auto-scrape stream URLs in the background (unless caller will do it)
          if (!options?.skipAutoScrape) {
            this.triggerBatchScrape(data.id, animeData.title || '', episodeResult.total)
          }
        } catch (epErr) {
          console.warn('⚠️ Auto episode stub creation failed (non-fatal):', epErr)
        }

        // Import characters, relations, and studios in background (non-blocking for ultra-fast import)
        const syncSecondaryData = async () => {
          try {
            const [charResult, relResult, studioResult] = await Promise.all([
              this.fetchAndImportJikanCharacters(data.id, (animeData as any).mal_id),
              this.fetchAndImportJikanRelations(data.id, (animeData as any).mal_id, animeData.title || ''),
              this.importJikanStudios(data.id, (animeData as any).__jikan_studios || []),
            ])
            console.log(`👥 Jikan characters: ${charResult.success} imported, ${charResult.errors} errors`)
            console.log(`🔗 Jikan relations: ${relResult.success} imported, ${relResult.errors} errors`)
            console.log(`🏢 Jikan studios: ${studioResult.success} imported, ${studioResult.errors} errors`)
          } catch (importErr) {
            console.warn('⚠️ Jikan characters/relations/studios import failed (non-fatal):', importErr)
          }
        }

        if (options?.awaitSecondaryData) {
          await syncSecondaryData()
        } else {
          // Fire and forget in background so UI finishes in < 1 second!
          syncSecondaryData()
        }
      }

      return data
    } catch (error) {
      console.error('Import anime error:', error)
      throw error
    }
  }

  /**
   * Fetch episode metadata from Jikan API and create episode stubs in the DB.
   * Episodes are created with title + air_date but NO video_url — that comes from scraping.
   */
  static async autoCreateEpisodeStubs(
    animeId: string,
    malId: number,
    animeTitle: string,
    knownTotalEpisodes?: number,
    options?: { isNewAnime?: boolean; skipTitleEnrichment?: boolean }
  ): Promise<{ created: number; skipped: number; total: number }> {
    let created = 0
    let skipped = 0
    let total = 0

    // ── Step 1: Figure out how many episodes we need ─────────────
    let expectedTotal = knownTotalEpisodes || 0

    // Check DB first only if not provided and not a brand-new insert
    if (expectedTotal <= 0 && !options?.isNewAnime) {
      const { data: animeRow } = await supabase
        .from('anime')
        .select('total_episodes')
        .eq('id', animeId)
        .single()
      expectedTotal = animeRow?.total_episodes || 0
    }

    // If still 0, ask Jikan with a safe timeout
    if (expectedTotal === 0) {
      try {
        const infoResp = await this.jikanFetch(`${this.JIKAN_BASE_URL}/anime/${malId}`, 1, 2500)
        if (infoResp.ok) {
          const infoJson = await infoResp.json()
          expectedTotal = infoJson.data?.episodes || 0
          if (expectedTotal > 0) {
            await supabase.from('anime').update({ total_episodes: expectedTotal }).eq('id', animeId)
            console.log(`📺 ${animeTitle}: set total_episodes=${expectedTotal} from Jikan`)
          }
        }
      } catch { /* ignore */ }
    }

    if (expectedTotal <= 0) {
      console.warn(`📺 ${animeTitle}: total_episodes is unknown, cannot create stubs`)
      return { created: 0, skipped: 0, total: 0 }
    }

    // ── Step 2: Find missing episode numbers ─────────────────────
    const existingSet = new Set<number>()
    if (!options?.isNewAnime) {
      // Only query DB for existing episodes if it's NOT a brand new anime
      const { data: existingRows } = await supabase
        .from('episodes')
        .select('episode_number')
        .eq('anime_id', animeId)
        .limit(2000)

      if (existingRows) {
        existingRows.forEach(e => existingSet.add(e.episode_number))
      }
    }

    const missingNums: number[] = []
    for (let n = 1; n <= expectedTotal; n++) {
      if (!existingSet.has(n)) missingNums.push(n)
    }

    if (missingNums.length === 0) {
      console.log(`📺 ${animeTitle}: all ${expectedTotal} episodes already exist`)
      return { created: 0, skipped: expectedTotal, total: expectedTotal }
    }

    // ── Step 3: Create synthetic stubs for ALL missing episodes in parallel ──
    console.log(`📺 ${animeTitle}: creating ${missingNums.length} episode stubs (${existingSet.size} already exist, ${expectedTotal} total)`)

    const stubBatches = []
    const batchSize = 250
    for (let i = 0; i < missingNums.length; i += batchSize) {
      const batch = missingNums.slice(i, i + batchSize).map(n => ({
        anime_id: animeId,
        episode_number: n,
        title: `Episode ${n}`,
        description: null,
        air_date: null,
        video_url: null,
        thumbnail_url: null,
        duration: null,
        is_premium: false,
        created_at: new Date().toISOString(),
      }))

      stubBatches.push(
        supabase
          .from('episodes')
          .upsert(batch, { onConflict: 'anime_id,episode_number', ignoreDuplicates: true })
      )
    }

    const batchResults = await Promise.all(stubBatches)
    batchResults.forEach(({ error: batchErr }) => {
      if (batchErr) console.warn(`Stub batch error:`, batchErr.message)
    })

    created = missingNums.length
    total = expectedTotal
    skipped = existingSet.size
    console.log(`✅ ${animeTitle}: created ${created} stubs (episodes ${missingNums[0]}-${missingNums[missingNums.length - 1]})`);

    // ── Step 4 (optional): Enrich titles from Jikan (Non-blocking Background Task) ──
    // In bulk mode, skipTitleEnrichment is true to prevent Jikan 429 rate limit spam
    if (!options?.skipTitleEnrichment) {
      (async () => {
        try {
          await new Promise(r => setTimeout(r, 1500))
          const resp = await this.jikanFetch(`${this.JIKAN_BASE_URL}/anime/${malId}/episodes?page=1`, 1, 3000)
          if (resp.ok) {
            const json = await resp.json()
            const episodes = json.data || []
            
            const missingSet = new Set(missingNums)
            const enrichments = episodes
              .filter((ep: any) => ep.title && ep.title !== `Episode ${ep.mal_id}` && missingSet.has(ep.mal_id))
              .map((ep: any) => ({
                anime_id: animeId,
                episode_number: ep.mal_id,
                title: ep.title,
                air_date: ep.aired ? ep.aired.split('T')[0] : null,
              }))

            if (enrichments.length > 0) {
              const { error: enrichErr } = await supabase
                .from('episodes')
                .upsert(enrichments, { 
                  onConflict: 'anime_id,episode_number',
                  ignoreDuplicates: false 
                })

              if (enrichErr) {
                console.warn(`Failed to batch enrich episode titles:`, enrichErr.message)
              } else {
                console.log(`📺 ${animeTitle}: enriched titles for first ${episodes.length} episodes in a single batch upsert!`)
              }
            }
          }
        } catch (err) {
          console.warn('⚠️ Optional Jikan enrichment failed (non-fatal):', err)
        }
      })()
    }

    return { created, skipped, total }
  }

  /**
   * Fetch episode stubs for an already-imported anime.
   * Call this when the anime already exists in the DB but has no episodes.
   */
  static async fetchEpisodesForExistingAnime(
    animeId: string,
  ): Promise<{ created: number; skipped: number; total: number }> {
    // Look up the mal_id from our DB
    const { data: anime, error } = await supabase
      .from('anime')
      .select('mal_id, title')
      .eq('id', animeId)
      .single()

    if (error || !anime?.mal_id) {
      throw new Error(anime ? 'Anime has no MAL ID — cannot fetch episodes' : 'Anime not found')
    }

    return this.autoCreateEpisodeStubs(animeId, anime.mal_id, anime.title)
  }

  /**
   * Trigger batch scraping for all episodes of an anime.
   * Fires in the background (non-blocking) so the import can finish immediately.
   * The backend server handles the actual Playwright scraping.
   */
  static triggerBatchScrape(animeId: string, title: string, episodeCount: number): void {
    const BACKEND_URL = import.meta.env.VITE_BACKEND_URL || 'http://localhost:3001'
    const episodes = Array.from({ length: episodeCount }, (_, i) => i + 1)

    console.log(`🚀 Triggering background scrape for "${title}" (${episodeCount} episodes)...`)

    // Fire-and-forget: POST to the batch scrape endpoint
    fetch(`${BACKEND_URL}/api/batch-scrape-episodes`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ animeTitle: title, animeId, episodeNumbers: episodes }),
    })
      .then(resp => resp.json())
      .then(result => {
        if (result.success) {
          const s = result.summary || {}
          console.log(`✅ Background scrape done for "${title}": ${s.successCount || 0}/${s.totalEpisodes || episodeCount} episodes`)
        } else {
          console.warn(`⚠️ Background scrape returned error for "${title}":`, result.error)
        }
      })
      .catch(err => {
        console.warn(`⚠️ Background scrape failed for "${title}":`, err.message)
      })
  }

  // Bulk import anime from search results
  static async bulkImportAnime(
    searchQuery: string, 
    source: 'jikan' | 'anilist' = 'jikan',
    limit: number = 10
  ): Promise<ImportResult> {
    const result: ImportResult = {
      success: true,
      imported: 0,
      skipped: 0,
      errors: [],
      duplicates: []
    }

    try {
      let searchResults: any[] = []
      
      if (source === 'jikan') {
        searchResults = await this.searchJikanAnime(searchQuery, limit)
      } else {
        searchResults = await this.searchAniListAnime(searchQuery, limit)
      }

      // Fast bulk duplicate checking in 1-2 SQL queries
      const candidates = searchResults.map(anime => {
        if (source === 'anilist') {
          const mapped = this.mapAniListToDatabase(anime)
          return {
            mal_id: mapped.mal_id,
            title: mapped.title,
            title_english: mapped.title_english,
            title_romaji: mapped.title_romaji,
            title_japanese: mapped.title_japanese
          }
        } else {
          const mapped = this.mapJikanToDatabase(anime)
          return {
            mal_id: mapped.mal_id,
            title: mapped.title,
            title_english: mapped.title_english,
            title_romaji: mapped.title_romaji,
            title_japanese: mapped.title_japanese
          }
        }
      })

      const { existingMalIds, existingTitles } = await this.bulkCheckDuplicateAnime(candidates)

      const toImport: any[] = []
      for (const anime of searchResults) {
        const title = anime.title?.english || anime.title?.romaji || anime.title?.native || anime.title || 'Unknown'
        const malId = source === 'anilist' ? (anime.idMal || anime.mal_id) : anime.mal_id
        const tLower = typeof title === 'string' ? title.toLowerCase().trim() : ''
        const isDuplicate = (malId && existingMalIds.has(malId)) ||
          (tLower && existingTitles.has(tLower))

        if (isDuplicate) {
          result.skipped++
          result.duplicates.push(title)
        } else {
          toImport.push(anime)
        }
      }

      // Process in parallel batches of 6
      const batchSize = 6
      for (let i = 0; i < toImport.length; i += batchSize) {
        const batch = toImport.slice(i, i + batchSize)
        
        const batchPromises = batch.map(async (anime) => {
          try {
            const title = anime.title?.english || anime.title?.romaji || anime.title?.native || anime.title || 'Unknown'
            if (source === 'anilist') {
              const res = await this.importAnimeWithRelations(anime, {
                skipDuplicateCheck: true,
                isNewAnime: true,
                skipAutoScrape: true,
                skipTitleEnrichment: true,
                awaitSecondaryData: false
              })
              if (res.success) {
                return { type: 'success', title }
              } else {
                return { type: 'error', title, error: 'Import failed' }
              }
            } else {
              const mappedData = this.mapJikanToDatabase(anime)
              const imported = await this.importAnime(mappedData, {
                skipDuplicateCheck: true,
                isNewAnime: true,
                skipAutoScrape: true,
                skipTitleEnrichment: true,
                awaitSecondaryData: false
              })
              if (imported) {
                return { type: 'success', title: mappedData.title || title }
              } else {
                return { type: 'duplicate', title: mappedData.title || title }
              }
            }
          } catch (error) {
            return {
              type: 'error',
              title: anime.title?.english || anime.title?.romaji || anime.title || 'Unknown',
              error: error instanceof Error ? error.message : 'Unknown error'
            }
          }
        })

        const batchResults = await Promise.all(batchPromises)
        
        for (const batchResult of batchResults) {
          switch (batchResult.type) {
            case 'success':
              result.imported++
              break
            case 'duplicate':
              result.skipped++
              result.duplicates.push(batchResult.title)
              break
            case 'error':
              result.errors.push(`${batchResult.title}: ${batchResult.error}`)
              break
          }
        }

        if (i + batchSize < toImport.length) {
          await new Promise(resolve => setTimeout(resolve, 50))
        }
      }

      return result
    } catch (error) {
      result.success = false
      result.errors.push(`Bulk import failed: ${error instanceof Error ? error.message : 'Unknown error'}`)
      return result
    }
  }

  // Helper methods for data mapping
  private static mapJikanStatus(status?: string): 'ongoing' | 'completed' | 'upcoming' | null {
    if (!status) return null
    
    switch (status.toLowerCase()) {
      case 'currently airing':
      case 'airing':
        return 'ongoing'
      case 'finished airing':
      case 'finished':
        return 'completed'
      case 'not yet aired':
      case 'upcoming':
        return 'upcoming'
      default:
        return null
    }
  }

  private static mapJikanType(type?: string): 'tv' | 'movie' | 'ova' | 'special' | null {
    if (!type) return null
    
    switch (type.toLowerCase()) {
      case 'tv':
        return 'tv'
      case 'movie':
        return 'movie'
      case 'ova':
        return 'ova'
      case 'special':
        return 'special'
      default:
        return 'tv' // Default to TV
    }
  }

  private static mapJikanRating(rating?: string): string | null {
    if (!rating) return null
    
    switch (rating.toLowerCase()) {
      case 'g - all ages':
        return 'G'
      case 'pg - children':
        return 'PG'
      case 'pg-13 - teens 13 or older':
        return 'PG-13'
      case 'r - 17+ (violence & profanity)':
      case 'r+ - mild nudity':
        return 'R'
      case 'rx - hentai':
        return '18+'
      default:
        return null
    }
  }

  private static mapAniListStatus(status?: string): 'ongoing' | 'completed' | 'upcoming' | null {
    if (!status) return null
    
    switch (status.toLowerCase()) {
      case 'releasing':
        return 'ongoing'
      case 'finished':
        return 'completed'
      case 'not yet released':
        return 'upcoming'
      default:
        return null
    }
  }

  private static mapAniListType(format?: string): 'tv' | 'movie' | 'ova' | 'special' | null {
    if (!format) return null
    
    switch (format.toLowerCase()) {
      case 'tv':
        return 'tv'
      case 'movie':
        return 'movie'
      case 'ova':
        return 'ova'
      case 'special':
        return 'special'
      default:
        return 'tv' // Default to TV
    }
  }

  private static parseDuration(duration: string): number | null {
    // Parse duration like "24 min per ep" or "1 hr 30 min"
    const match = duration.match(/(\d+)\s*min/)
    return match ? parseInt(match[1]) : null
  }

  private static stripHtmlTags(html: string): string {
    return html.replace(/<[^>]*>/g, '').replace(/&[^;]+;/g, ' ').trim()
  }

  // Helper function to format trailer URLs for embedding
  private static formatTrailerUrl(id: string, site?: string): string {
    switch (site?.toLowerCase()) {
      case 'youtube':
        return `https://www.youtube.com/embed/${id}`
      case 'dailymotion':
        return `https://www.dailymotion.com/embed/video/${id}`
      case 'vimeo':
        return `https://player.vimeo.com/video/${id}`
      default:
        // Default to YouTube embed if site is not specified
        return `https://www.youtube.com/embed/${id}`
    }
  }

  // Test function to debug trailer data
  static async testTrailerData(query: string = "Attack on Titan"): Promise<void> {
    try {
      console.log('🔍 Testing trailer data for:', query)
      
      // Test Jikan
      console.log('📡 Testing Jikan API...')
      const jikanResults = await this.searchJikanAnime(query, 1)
      if (jikanResults.length > 0) {
        const jikanAnime = jikanResults[0]
        console.log('🎬 Jikan trailer data:', {
          title: jikanAnime.title,
          trailer: jikanAnime.trailer,
          mappedTrailerUrl: jikanAnime.trailer?.embed_url || (jikanAnime.trailer?.youtube_id ? `https://www.youtube.com/embed/${jikanAnime.trailer.youtube_id}` : null)
        })
      }
      
      // Test AniList
      console.log('📡 Testing AniList API...')
      const anilistResults = await this.searchAniListAnime(query, 1)
      if (anilistResults.length > 0) {
        const anilistAnime = anilistResults[0]
        console.log('🎬 AniList trailer data:', {
          title: anilistAnime.title?.english || anilistAnime.title?.romaji,
          trailer: anilistAnime.trailer,
          mappedTrailerUrl: anilistAnime.trailer?.id ? this.formatTrailerUrl(anilistAnime.trailer.id, anilistAnime.trailer.site) : null
        })
      }
    } catch (error) {
      console.error('❌ Error testing trailer data:', error)
    }
  }

  // Get trending anime from Jikan
  // maxRetries=1: if Jikan is slow/down we want instant fallback to AniList, not a 15-second retry loop
  static async getTrendingJikanAnime(limit: number = 10, page: number = 1): Promise<JikanAnime[]> {
    try {
      const response = await this.jikanFetch(`${this.JIKAN_BASE_URL}/top/anime?limit=${limit}&page=${page}`, 1)
      
      if (!response.ok) {
        throw new Error(`Jikan API error: ${response.status}`)
      }
      
      const data = await response.json()
      const items = data.data || []
      ;(items as any).pageInfo = { hasNextPage: Boolean(data.pagination?.has_next_page) }
      return items
    } catch (error) {
      console.error('Error fetching trending anime:', error)
      throw new Error(`Failed to fetch trending anime: ${error instanceof Error ? error.message : 'Unknown error'}`)
    }
  }

  // Get seasonal anime from Jikan
  // maxRetries=1: same fast-fallback rationale as getTrendingJikanAnime
  static async getSeasonalJikanAnime(year: number, season: string, limit: number = 20, page: number = 1): Promise<JikanAnime[]> {
    try {
      const response = await this.jikanFetch(`${this.JIKAN_BASE_URL}/seasons/${year}/${season}?limit=${limit}&page=${page}`, 1)
      
      if (!response.ok) {
        throw new Error(`Jikan API error: ${response.status}`)
      }
      
      const data = await response.json()
      const items = data.data || []
      ;(items as any).pageInfo = { hasNextPage: Boolean(data.pagination?.has_next_page) }
      return items
    } catch (error) {
      console.error('Error fetching seasonal anime:', error)
      throw new Error(`Failed to fetch seasonal anime: ${error instanceof Error ? error.message : 'Unknown error'}`)
    }
  }

  // Get trending anime from AniList (optimized: fast media query without heavy nested relations/characters)
  static async getTrendingAniListAnime(limit: number = 10, page: number = 1): Promise<AniListAnime[]> {
    try {
      const query = `
        query GetTrendingAnime($perPage: Int, $page: Int) {
          Page(page: $page, perPage: $perPage) {
            pageInfo {
              currentPage
              hasNextPage
              total
              perPage
              lastPage
            }
            media(sort: TRENDING_DESC, type: ANIME, status_in: [RELEASING, FINISHED]) {
              id
              idMal
              title {
                romaji
                english
                native
              }
              description
              format
              status
              episodes
              duration
              genres
              tags {
                name
                rank
              }
              averageScore
              meanScore
              popularity
              trending
              favourites
              startDate {
                year
                month
                day
              }
              endDate {
                year
                month
                day
              }
              coverImage {
                large
                medium
              }
              bannerImage
              trailer {
                id
                site
                thumbnail
              }
              studios {
                nodes {
                  id
                  name
                }
              }
            }
          }
        }
      `

      const response = await fetch(this.ANILIST_BASE_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          query,
          variables: { perPage: limit, page }
        })
      })

      if (!response.ok) {
        throw new Error(`AniList API error: ${response.status}`)
      }

      const data = await response.json()
      const mediaList = data.data?.Page?.media || []
      ;(mediaList as any).pageInfo = data.data?.Page?.pageInfo || { hasNextPage: mediaList.length >= limit }
      return mediaList
    } catch (error) {
      console.error('Error fetching trending anime from AniList:', error)
      throw new Error(`Failed to fetch trending anime: ${error instanceof Error ? error.message : 'Unknown error'}`)
    }
  }

  // Get seasonal anime from AniList (optimized: fast media query without heavy nested relations/characters)
  static async getSeasonalAniListAnime(year: number, season: string, limit: number = 20, page: number = 1): Promise<AniListAnime[]> {
    try {
      const query = `
        query GetSeasonalAnime($year: Int, $season: MediaSeason, $perPage: Int, $page: Int) {
          Page(page: $page, perPage: $perPage) {
            pageInfo {
              currentPage
              hasNextPage
              total
              perPage
              lastPage
            }
            media(season: $season, seasonYear: $year, type: ANIME, sort: POPULARITY_DESC) {
              id
              idMal
              title {
                romaji
                english
                native
              }
              description
              format
              status
              episodes
              duration
              genres
              tags {
                name
                rank
              }
              averageScore
              meanScore
              popularity
              trending
              favourites
              startDate {
                year
                month
                day
              }
              endDate {
                year
                month
                day
              }
              coverImage {
                large
                medium
              }
              bannerImage
              trailer {
                id
                site
                thumbnail
              }
              studios {
                nodes {
                  id
                  name
                }
              }
            }
          }
        }
      `

      const response = await fetch(this.ANILIST_BASE_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          query,
          variables: { 
            year,
            season: season.toUpperCase(),
            perPage: limit,
            page 
          }
        })
      })

      if (!response.ok) {
        throw new Error(`AniList API error: ${response.status}`)
      }

      const data = await response.json()
      const mediaList = data.data?.Page?.media || []
      ;(mediaList as any).pageInfo = data.data?.Page?.pageInfo || { hasNextPage: mediaList.length >= limit }
      return mediaList
    } catch (error) {
      console.error('Error fetching seasonal anime from AniList:', error)
      throw new Error(`Failed to fetch seasonal anime: ${error instanceof Error ? error.message : 'Unknown error'}`)
    }
  }

  // Fetch detailed secondary data (characters, voice actors, relations, studios) for a single anime from AniList on-demand
  static async getAniListAnimeDetails(id: number): Promise<any | null> {
    try {
      const query = `
        query ($id: Int) {
          Media(id: $id, type: ANIME) {
            id
            studios {
              nodes {
                id
                name
              }
            }
            relations {
              edges {
                id
                relationType
                node {
                  id
                  idMal
                  title {
                    romaji
                    english
                    native
                  }
                  format
                  status
                  episodes
                  startDate {
                    year
                  }
                  coverImage {
                    large
                    medium
                  }
                }
              }
            }
            characters(sort: [ROLE, RELEVANCE], perPage: 20) {
              edges {
                id
                role
                voiceActors(language: JAPANESE) {
                  id
                  name {
                    full
                    native
                  }
                }
                voiceActorRoles {
                  voiceActor {
                    id
                    name {
                      full
                      native
                    }
                    language
                  }
                }
                node {
                  id
                  name {
                    full
                    native
                    alternative
                  }
                  image {
                    large
                    medium
                  }
                  description
                }
              }
            }
          }
        }
      `

      const response = await fetch(this.ANILIST_BASE_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          query,
          variables: { id }
        })
      })

      if (!response.ok) {
        console.warn(`AniList details query failed with status: ${response.status}`)
        return null
      }

      const data = await response.json()
      return data.data?.Media || null
    } catch (error) {
      console.warn('Error fetching AniList anime details:', error)
      return null
    }
  }

  // Import anime relations from AniList data
  static async importAnimeRelations(animeId: string, anilistData: any): Promise<{ success: number, errors: number }> {
    try {
      if (!anilistData.relations?.edges || anilistData.relations.edges.length === 0) {
        console.log(`No relations found for anime ${animeId}`)
        return { success: 0, errors: 0 }
      }

      let successCount = 0
      let errorCount = 0
      const relationsToUpsert = []

      for (const relation of anilistData.relations.edges) {
        try {
          const relatedTitle = relation.node.title?.romaji || relation.node.title?.english || relation.node.title?.native
          
          // Skip obviously wrong relations (basic validation)
          if (!relatedTitle || !relation.relationType) {
            console.log(`⚠️ Skipping invalid relation: ${relatedTitle} (${relation.relationType})`)
            continue
          }
          
          // Skip relations that are too different (basic genre/title similarity check)
          const currentAnimeTitle = anilistData.title?.romaji || anilistData.title?.english || anilistData.title?.native || ''
          if (currentAnimeTitle && relatedTitle) {
            // Skip if titles are completely different (no common words)
            const currentWords = currentAnimeTitle.toLowerCase().split(/\s+/)
            const relatedWords = relatedTitle.toLowerCase().split(/\s+/)
            const hasCommonWords = currentWords.some((word: string) => 
              word.length > 2 && relatedWords.some((rWord: string) => rWord.includes(word) || word.includes(rWord))
            )
            
            // For SEQUEL/PREQUEL relations, require some similarity
            if (['SEQUEL', 'PREQUEL'].includes(relation.relationType) && !hasCommonWords) {
              console.log(`⚠️ Skipping unlikely ${relation.relationType}: ${currentAnimeTitle} -> ${relatedTitle}`)
              continue
            }
          }

          relationsToUpsert.push({
            anime_id: animeId,
            related_anime_id: relation.node.idMal?.toString() || relation.node.id?.toString(),
            relation_type: relation.relationType,
            anilist_id: relation.node.id,
            mal_id: relation.node.idMal,
            title: relatedTitle,
            format: relation.node.format,
            status: relation.node.status,
            episodes: relation.node.episodes,
            year: relation.node.startDate?.year,
            poster_url: relation.node.coverImage?.large || relation.node.coverImage?.medium
          })
        } catch (error) {
          console.error(`Error processing relation for anime ${animeId}:`, error)
          errorCount++
        }
      }

      if (relationsToUpsert.length > 0) {
        const { error } = await supabase
          .from('anime_relations')
          .upsert(relationsToUpsert, { 
            onConflict: 'anime_id,related_anime_id,relation_type',
            ignoreDuplicates: true 
          })

        if (error) {
          console.error(`Error batch importing AniList relations:`, error)
          errorCount += relationsToUpsert.length
        } else {
          successCount += relationsToUpsert.length
          console.log(`✅ Batch imported ${relationsToUpsert.length} AniList relations successfully!`)
        }
      }

      return { success: successCount, errors: errorCount }
    } catch (error) {
      console.error('Error importing anime relations:', error)
      return { success: 0, errors: 1 }
    }
  }

  // Fetch and import relations from Jikan API for a given anime
  static async fetchAndImportJikanRelations(animeId: string, malId: number, animeTitle: string): Promise<{ success: number, errors: number }> {
    try {
      console.log(`🔗 Fetching Jikan relations for MAL ID ${malId}`)

      // Respect Jikan rate limit
      await new Promise(r => setTimeout(r, 400))

      const resp = await this.jikanFetch(`${this.JIKAN_BASE_URL}/anime/${malId}/relations`)
      if (!resp.ok) {
        console.warn(`Jikan relations API returned ${resp.status} for MAL ${malId}`)
        return { success: 0, errors: 1 }
      }

      const json = await resp.json()
      const relations: Array<{
        relation: string
        entry: Array<{ mal_id: number; type: string; name: string; url: string }>
      }> = json.data || []

      if (relations.length === 0) {
        console.log(`⚠️ No relations found for MAL ${malId}`)
        return { success: 0, errors: 0 }
      }

      let successCount = 0
      let errorCount = 0
      const relationsToUpsert = []

      for (const rel of relations) {
        for (const entry of rel.entry) {
          // Only import Anime-type relations
          if (entry.type !== 'anime') continue

          try {
            // Map Jikan relation types to match AniList format used in DB
            const typeMap: Record<string, string> = {
              Sequel: 'SEQUEL',
              Prequel: 'PREQUEL',
              'Alternative setting': 'ALTERNATIVE',
              'Alternative version': 'ALTERNATIVE',
              'Side story': 'SIDE_STORY',
              'Parent story': 'PARENT',
              Summary: 'SUMMARY',
              'Full story': 'PARENT',
              'Spin-off': 'SPIN_OFF',
              Other: 'OTHER',
              Character: 'CHARACTER',
              Adaptation: 'ADAPTATION',
            }

            const relationType = typeMap[rel.relation] || 'OTHER'

            // For SEQUEL/PREQUEL, do basic title similarity check
            if (['SEQUEL', 'PREQUEL'].includes(relationType)) {
              const currentWords = animeTitle.toLowerCase().split(/\s+/)
              const relatedWords = entry.name.toLowerCase().split(/\s+/)
              const hasCommon = currentWords.some(w =>
                w.length > 2 && relatedWords.some(rw => rw.includes(w) || w.includes(rw))
              )
              if (!hasCommon) {
                console.log(`⚠️ Skipping unlikely ${relationType}: ${animeTitle} -> ${entry.name}`)
                continue
              }
            }

            relationsToUpsert.push({
              anime_id: animeId,
              related_anime_id: entry.mal_id.toString(),
              relation_type: relationType,
              mal_id: entry.mal_id,
              title: entry.name,
            })
          } catch (err) {
            console.error(`Error processing Jikan relation:`, err)
            errorCount++
          }
        }
      }

      if (relationsToUpsert.length > 0) {
        const { error } = await supabase
          .from('anime_relations')
          .upsert(relationsToUpsert, { onConflict: 'anime_id,related_anime_id,relation_type', ignoreDuplicates: true })

        if (error) {
          console.error(`Error batch importing Jikan relations:`, error)
          errorCount += relationsToUpsert.length
        } else {
          successCount += relationsToUpsert.length
          console.log(`✅ Batch imported ${relationsToUpsert.length} Jikan relations successfully!`)
        }
      }

      return { success: successCount, errors: errorCount }
    } catch (error) {
      console.error('Error fetching Jikan relations:', error)
      return { success: 0, errors: 1 }
    }
  }

  // Fetch and import studios from Jikan anime data into the studios + studio_relations tables
  static async importJikanStudios(animeId: string, jikanStudios: Array<{ mal_id: number; name: string }>): Promise<{ success: number, errors: number }> {
    try {
      if (!jikanStudios || jikanStudios.length === 0) {
        console.log(`No studios to import for anime ${animeId}`)
        return { success: 0, errors: 0 }
      }

      const mainStudios = jikanStudios.slice(0, 2)
      const studiosData = mainStudios.map(s => ({ name: s.name }))

      // Step 1: Bulk upsert studios by name
      const { data: upsertedStudios, error: upsertError } = await supabase
        .from('anime_studios')
        .upsert(studiosData, { onConflict: 'name' })
        .select('id, name')

      if (upsertError) {
        console.error('Error batch importing Jikan studios:', upsertError)
        return { success: 0, errors: mainStudios.length }
      }

      if (!upsertedStudios || upsertedStudios.length === 0) {
        console.error('No Jikan studios returned after batch upsert.')
        return { success: 0, errors: mainStudios.length }
      }

      // Step 2: Build studio relation data
      const relationsData = upsertedStudios.map((studio: any) => ({
        anime_id: animeId,
        studio_id: studio.id,
        role: 'animation'
      }))

      // Step 3: Bulk upsert studio relations
      const { error: relError } = await supabase
        .from('anime_studio_relations')
        .upsert(relationsData, { 
          onConflict: 'anime_id,studio_id,role',
          ignoreDuplicates: true 
        })

      if (relError) {
        console.error('Error batch creating Jikan studio relations:', relError)
        return { success: 0, errors: mainStudios.length }
      }

      console.log(`✅ Batch imported ${upsertedStudios.length} Jikan studios & relations successfully!`)
      return { success: upsertedStudios.length, errors: 0 }
    } catch (error) {
      console.error('Error importing Jikan studios:', error)
      return { success: 0, errors: 1 }
    }
  }

  // Fetch and import characters from Jikan API for a given anime
  static async fetchAndImportJikanCharacters(animeId: string, malId: number): Promise<{ success: number, errors: number }> {
    try {
      console.log(`🎭 Fetching Jikan characters for MAL ID ${malId}`)

      // Respect Jikan rate limit
      await new Promise(r => setTimeout(r, 400))

      const resp = await this.jikanFetch(`${this.JIKAN_BASE_URL}/anime/${malId}/characters`)
      if (!resp.ok) {
        console.warn(`Jikan characters API returned ${resp.status} for MAL ${malId}`)
        return { success: 0, errors: 1 }
      }

      const json = await resp.json()
      const characters: Array<{
        character: { mal_id: number; name: string; images?: { jpg?: { image_url?: string } } }
        role: string
        voice_actors?: Array<{ person: { mal_id: number; name: string }; language: string }>
      }> = json.data || []

      if (characters.length === 0) {
        console.log(`⚠️ No characters found for MAL ${malId}`)
        return { success: 0, errors: 0 }
      }

      // Filter to Main characters first; fall back to top 10 Supporting
      let filtered = characters.filter(c => c.role === 'Main')
      if (filtered.length === 0) {
        filtered = characters.filter(c => c.role === 'Supporting').slice(0, 10)
      }

      console.log(`✅ Found ${characters.length} total characters, importing ${filtered.length}`)

      let successCount = 0
      let errorCount = 0

      // Fetch existing characters to detect name-format duplicates
      const { data: existingChars } = await supabase
        .from('anime_characters')
        .select('id, name, role')
        .eq('anime_id', animeId)

      const normalizeName = (name: string) => {
        return name.toLowerCase().replace(/[.,\-'"""'']/g, '').split(/[\s,]+/).filter(w => w.length > 1).sort().join(' ')
      }
      const existingByNorm = new Map<string, { id: string; name: string }>()
      for (const ec of existingChars || []) {
        existingByNorm.set(normalizeName(ec.name), { id: ec.id, name: ec.name })
      }

      const recordsToUpsertByName: any[] = []
      const updatesToRun: PromiseLike<any>[] = []

      for (const entry of filtered) {
        try {
          const japaneseVA = entry.voice_actors?.find(va => va.language === 'Japanese')
          const englishVA = entry.voice_actors?.find(va => va.language === 'English')

          const roleMap: Record<string, string> = { Main: 'main', Supporting: 'supporting' }

          const characterData: any = {
            anime_id: animeId,
            name: entry.character.name,
            image_url: entry.character.images?.jpg?.image_url || null,
            role: roleMap[entry.role] || 'supporting',
            voice_actor: englishVA?.person?.name || japaneseVA?.person?.name || null,
            voice_actor_japanese: japaneseVA?.person?.name || null,
          }

          // Check for fuzzy duplicate (e.g. AniList already inserted "Monkey D. Luffy", Jikan has "Luffy, Monkey D.")
          const normalizedNew = normalizeName(characterData.name)
          const existingMatch = existingByNorm.get(normalizedNew)

          if (existingMatch && existingMatch.name !== characterData.name) {
            // Existing char has better name — just update voice actors if missing
            updatesToRun.push(
              Promise.resolve(
                supabase
                  .from('anime_characters')
                  .update({
                    voice_actor: characterData.voice_actor,
                    voice_actor_japanese: characterData.voice_actor_japanese,
                    image_url: characterData.image_url,
                  })
                  .eq('id', existingMatch.id)
                  .is('voice_actor', null)
              )
                .then(async ({ error }) => {
                  if (error) {
                    // Try without the .is() filter
                    return supabase
                      .from('anime_characters')
                      .update({
                        voice_actor: characterData.voice_actor,
                        voice_actor_japanese: characterData.voice_actor_japanese,
                      })
                      .eq('id', existingMatch.id)
                  }
                })
                .then(() => {
                  successCount++
                  console.log(`🔄 Merged Jikan data into existing character "${existingMatch.name}"`)
                })
                .catch(err => {
                  console.error('Error merging character:', err)
                  errorCount++
                })
            )
          } else {
            recordsToUpsertByName.push(characterData)
            existingByNorm.set(normalizedNew, { id: '', name: characterData.name })
          }
        } catch (err) {
          console.error(`Error processing Jikan character:`, err)
          errorCount++
        }
      }

      if (recordsToUpsertByName.length > 0) {
        updatesToRun.push(
          supabase
            .from('anime_characters')
            .upsert(recordsToUpsertByName, { onConflict: 'anime_id,name', ignoreDuplicates: false })
            .then(({ error }) => {
              if (error) {
                console.error(`Error batch importing Jikan characters:`, error)
                errorCount += recordsToUpsertByName.length
              } else {
                successCount += recordsToUpsertByName.length
                console.log(`✅ Batch upserted ${recordsToUpsertByName.length} Jikan characters by name.`)
              }
            })
        )
      }

      await Promise.all(updatesToRun)

      return { success: successCount, errors: errorCount }
    } catch (error) {
      console.error('Error fetching Jikan characters:', error)
      return { success: 0, errors: 1 }
    }
  }

  // Import anime characters from AniList data
  static async importAnimeCharacters(animeId: string, anilistData: any): Promise<{ success: number, errors: number }> {
    try {
      console.log(`🎭 Importing characters for anime ${animeId}`)
      console.log('Characters data:', JSON.stringify(anilistData.characters, null, 2))
      
      if (!anilistData.characters?.edges || anilistData.characters.edges.length === 0) {
        console.warn(`⚠️ No characters found for anime ${animeId}. Characters data structure:`, anilistData.characters)
        return { success: 0, errors: 0 }
      }

      console.log(`✅ Found ${anilistData.characters.edges.length} characters to import`)
      
      // Log character roles for debugging
      const roleCounts = anilistData.characters.edges.reduce((acc: any, char: any) => {
        acc[char.role] = (acc[char.role] || 0) + 1
        return acc
      }, {})
      console.log('Character role distribution:', roleCounts)

      let successCount = 0
      let errorCount = 0

      // Only import main characters (MAIN role) - but also try SUPPORTING if no MAIN
      let mainCharacters = anilistData.characters.edges.filter((char: any) => char.role === 'MAIN')
      
      // If no MAIN characters, import SUPPORTING characters too (limit to top 10)
      if (mainCharacters.length === 0) {
        console.log('No MAIN characters found, importing top 10 SUPPORTING characters instead')
        mainCharacters = anilistData.characters.edges
          .filter((char: any) => char.role === 'SUPPORTING')
          .slice(0, 10)
      }
      
      console.log(`Filtering to ${mainCharacters.length} characters (MAIN or SUPPORTING)`)
      
      // Fetch existing characters for this anime to detect duplicates with different name formats
      const { data: existingChars } = await supabase
        .from('anime_characters')
        .select('id, name, role')
        .eq('anime_id', animeId)

      // Helper: normalize name for fuzzy matching (handles "Luffy, Monkey D." vs "Monkey D. Luffy")
      const normalizeName = (name: string) => {
        return name
          .toLowerCase()
          .replace(/[.,\-'"""'']/g, '')  // strip punctuation
          .split(/[\s,]+/)               // split into words
          .filter(w => w.length > 1)     // drop single chars
          .sort()                        // sort alphabetically
          .join(' ')
      }

      // Build lookup of existing characters by normalized name
      const existingByNorm = new Map<string, { id: string; name: string }>()
      for (const ec of existingChars || []) {
        existingByNorm.set(normalizeName(ec.name), { id: ec.id, name: ec.name })
      }

      const recordsToUpsertByName: any[] = []
      const recordsToUpsertById: any[] = []

      for (const character of mainCharacters) {
        try {
          console.log('Processing character:', character.node.name?.full, 'Role:', character.role)
          
          // Extract voice actors from AniList data
          const japaneseVA = character.voiceActors?.[0] // Already filtered to JAPANESE in query
          // Find English VA from voiceActorRoles
          const englishVARole = character.voiceActorRoles?.find(
            (r: any) => r.voiceActor?.language === 'ENGLISH'
          )
          const englishVA = englishVARole?.voiceActor

          // name.alternative is an array of aliases — join for storage, use full as romaji
          const altNames = Array.isArray(character.node.name?.alternative)
            ? character.node.name.alternative.filter(Boolean).join(', ')
            : character.node.name?.alternative || null

          const characterData: any = {
            anime_id: animeId,
            name: character.node.name?.full || character.node.name?.native,
            name_japanese: character.node.name?.native,
            name_romaji: altNames,
            role: character.role?.toLowerCase() || 'supporting',
            image_url: character.node.image?.large || character.node.image?.medium,
            description: character.node.description,
            voice_actor: englishVA?.name?.full || japaneseVA?.name?.full || null,
            voice_actor_japanese: japaneseVA?.name?.native || japaneseVA?.name?.full || null
          }

          // Check if a character with a different name format already exists
          const normalizedNew = normalizeName(characterData.name)
          const existingMatch = existingByNorm.get(normalizedNew)

          if (existingMatch) {
            if (existingMatch.name !== characterData.name) {
              console.log(`🔄 Preparing fuzzy name update for character "${existingMatch.name}" → "${characterData.name}"`)
              recordsToUpsertById.push({
                id: existingMatch.id,
                ...characterData
              })
              // Update local lookup so subsequent operations align
              existingByNorm.delete(normalizedNew)
              existingByNorm.set(normalizedNew, { id: existingMatch.id, name: characterData.name })
            } else {
              recordsToUpsertByName.push(characterData)
            }
          } else {
            recordsToUpsertByName.push(characterData)
            existingByNorm.set(normalizedNew, { id: '', name: characterData.name })
          }
        } catch (error) {
          console.error(`Error processing character for anime ${animeId}:`, error)
          errorCount++
        }
      }

      const promises: PromiseLike<any>[] = []

      if (recordsToUpsertByName.length > 0) {
        promises.push(
          supabase
            .from('anime_characters')
            .upsert(recordsToUpsertByName, { onConflict: 'anime_id,name', ignoreDuplicates: false })
            .then(({ error }) => {
              if (error) {
                console.error('Error batch upserting characters by name:', error)
                errorCount += recordsToUpsertByName.length
              } else {
                successCount += recordsToUpsertByName.length
                console.log(`✅ Batch upserted ${recordsToUpsertByName.length} characters by name.`)
              }
            })
        )
      }

      if (recordsToUpsertById.length > 0) {
        promises.push(
          supabase
            .from('anime_characters')
            .upsert(recordsToUpsertById, { onConflict: 'id', ignoreDuplicates: false })
            .then(({ error }) => {
              if (error) {
                console.error('Error batch updating characters by ID:', error)
                errorCount += recordsToUpsertById.length
              } else {
                successCount += recordsToUpsertById.length
                console.log(`✅ Batch updated ${recordsToUpsertById.length} fuzzy matched characters by ID.`)
              }
            })
        )
      }

      await Promise.all(promises)

      return { success: successCount, errors: errorCount }
    } catch (error) {
      console.error('Error importing anime characters:', error)
      return { success: 0, errors: 1 }
    }
  }

  // Import anime studios from AniList data
  static async importAnimeStudios(animeId: string, anilistData: any): Promise<{ success: number, errors: number }> {
    try {
      if (!anilistData.studios?.nodes || anilistData.studios.nodes.length === 0) {
        console.log(`No studios found for anime ${animeId}`)
        return { success: 0, errors: 0 }
      }

      let successCount = 0
      let errorCount = 0

      // Only import first 2 main studios
      const mainStudios = anilistData.studios.nodes.slice(0, 2)
      
      const studiosData = mainStudios.map((s: any) => ({
        anilist_id: s.id,
        name: s.name
      }))

      // Step 1: Bulk upsert studios by anilist_id
      const { data: upsertedStudios, error: upsertError } = await supabase
        .from('anime_studios')
        .upsert(studiosData, { onConflict: 'anilist_id' })
        .select('id, anilist_id, name')

      if (upsertError) {
        console.error('Error batch importing studios:', upsertError)
        return { success: 0, errors: mainStudios.length }
      }

      if (!upsertedStudios || upsertedStudios.length === 0) {
        console.error('No studios returned after batch upsert.')
        return { success: 0, errors: mainStudios.length }
      }

      // Step 2: Build studio relation data
      const relationsData = upsertedStudios.map((studio: any) => ({
        anime_id: animeId,
        studio_id: studio.id,
        role: 'animation'
      }))

      // Step 3: Bulk upsert studio relations
      const { error: relError } = await supabase
        .from('anime_studio_relations')
        .upsert(relationsData, { 
          onConflict: 'anime_id,studio_id,role',
          ignoreDuplicates: true 
        })

      if (relError) {
        console.error('Error batch creating studio relations:', relError)
        return { success: 0, errors: mainStudios.length }
      }

      console.log(`✅ Batch imported ${upsertedStudios.length} studios & relations successfully!`)
      return { success: upsertedStudios.length, errors: 0 }

      return { success: successCount, errors: errorCount }
    } catch (error) {
      console.error('Error importing anime studios:', error)
      return { success: 0, errors: 1 }
    }
  }

  // Update existing anime with better trailer data from both sources
  static async updateAnimeTrailers(): Promise<{ updated: number, errors: number }> {
    try {
      console.log('🔄 Starting trailer update process...')
      
      // Get all anime without trailer URLs
      const { data: animeWithoutTrailers, error: fetchError } = await supabase
        .from('anime')
        .select('id, title, trailer_url')
        .or('trailer_url.is.null,trailer_url.eq.')
        .limit(50) // Process in batches
      
      if (fetchError) {
        console.error('Error fetching anime:', fetchError)
        return { updated: 0, errors: 1 }
      }

      if (!animeWithoutTrailers || animeWithoutTrailers.length === 0) {
        console.log('✅ All anime already have trailer URLs')
        return { updated: 0, errors: 0 }
      }

      console.log(`🔍 Found ${animeWithoutTrailers.length} anime without trailers`)
      
      let updated = 0
      let errors = 0

      // Process each anime
      for (const anime of animeWithoutTrailers) {
        try {
          console.log(`🔍 Searching trailer for: ${anime.title}`)
          
          // Create anime data object for enhancement
          const animeData: Partial<Anime> = {
            id: anime.id,
            title: anime.title,
            trailer_url: anime.trailer_url
          }

          // Enhance trailer data
          await this.enhanceTrailerData(animeData)

          // Update if we found a trailer
          if (animeData.trailer_url && animeData.trailer_url !== anime.trailer_url) {
            const { error: updateError } = await supabase
              .from('anime')
              .update({ trailer_url: animeData.trailer_url })
              .eq('id', anime.id)

            if (updateError) {
              console.error(`Error updating trailer for ${anime.title}:`, updateError)
              errors++
            } else {
              console.log(`✅ Updated trailer for: ${anime.title}`)
              updated++
            }
          } else {
            console.log(`❌ No trailer found for: ${anime.title}`)
          }

          // Add delay to avoid rate limiting
          await new Promise(resolve => setTimeout(resolve, 1000))
          
        } catch (error) {
          console.error(`Error processing ${anime.title}:`, error)
          errors++
        }
      }

      console.log(`🎬 Trailer update complete: ${updated} updated, ${errors} errors`)
      return { updated, errors }
      
    } catch (error) {
      console.error('Error in updateAnimeTrailers:', error)
      return { updated: 0, errors: 1 }
    }
  }

  // Enhanced import anime with relations
  // Enhance trailer data by checking both Jikan and AniList sources
  static async enhanceTrailerData(animeData: Partial<Anime>): Promise<void> {
    try {
      // If we already have a trailer URL, keep it
      if (animeData.trailer_url) {
        console.log('🎬 Trailer already exists:', animeData.trailer_url)
        return
      }

      console.log('🔍 Searching for trailer data for:', animeData.title)
      
      // Try to find trailer from Jikan
      try {
        const jikanResults = await this.searchJikanAnime(animeData.title!, 1)
        if (jikanResults.length > 0) {
          const jikanAnime = jikanResults[0]
          if (jikanAnime.trailer?.embed_url || jikanAnime.trailer?.youtube_id) {
            const jikanTrailerUrl = jikanAnime.trailer.embed_url || 
              (jikanAnime.trailer.youtube_id ? `https://www.youtube.com/embed/${jikanAnime.trailer.youtube_id}` : null)
            
            if (jikanTrailerUrl) {
              console.log('🎬 Found trailer from Jikan:', jikanTrailerUrl)
              animeData.trailer_url = jikanTrailerUrl
              return
            }
          }
        }
      } catch (error) {
        console.log('⚠️ Jikan trailer search failed:', error)
      }

      // Try to find trailer from AniList
      try {
        const anilistResults = await this.searchAniListAnime(animeData.title!, 1)
        if (anilistResults.length > 0) {
          const anilistAnime = anilistResults[0]
          if (anilistAnime.trailer?.id) {
            const anilistTrailerUrl = this.formatTrailerUrl(anilistAnime.trailer.id, anilistAnime.trailer.site)
            console.log('🎬 Found trailer from AniList:', anilistTrailerUrl)
            animeData.trailer_url = anilistTrailerUrl
            return
          }
        }
      } catch (error) {
        console.log('⚠️ AniList trailer search failed:', error)
      }

      console.log('❌ No trailer found from any source')
    } catch (error) {
      console.error('Error enhancing trailer data:', error)
    }
  }

  static async importAnimeWithRelations(
    anilistData: any, 
    options?: { 
      skipAutoScrape?: boolean; 
      awaitSecondaryData?: boolean;
      skipDuplicateCheck?: boolean;
      isNewAnime?: boolean;
      skipTitleEnrichment?: boolean;
    }
  ): Promise<{ success: boolean, animeId?: string, relations?: any, characters?: any, studios?: any }> {
    try {
      // First import the main anime data
      const animeData = this.mapAniListToDatabase(anilistData)
      
      let animeId: string
      let existingAnime: any = null

      if (!options?.skipDuplicateCheck) {
        // Check for duplicates first
        existingAnime = await this.checkDuplicateAnime(animeData)
      }
      
      if (existingAnime) {
        console.log(`Anime "${animeData.title}" already exists, importing characters/relations for existing anime`)
        animeId = existingAnime.id
      } else {
        // Skip slow redundant Jikan trailer searches since the AniList payload is complete
        if (!animeData.trailer_url) {
          console.log(`🎬 AniList trailer missing for "${animeData.title}", skipping slow Jikan search to speed up import.`)
        }
        
        const { data: insertedAnime, error: insertError } = await supabase
          .from('anime')
          .insert(animeData)
          .select()
          .single()

        if (insertError) {
          console.error('Error inserting anime:', insertError)
          throw insertError
        }

        animeId = insertedAnime.id
        console.log(`✅ Imported anime: ${animeData.title}`)

        // Auto-create episode stubs from Jikan if we have a MAL ID or known episode count
        const malId = (animeData as any).mal_id || (anilistData as any).idMal || 0
        const totalEps = insertedAnime.total_episodes || animeData.total_episodes || 0
        if (malId || totalEps > 0) {
          try {
            const episodeResult = await this.autoCreateEpisodeStubs(
              animeId,
              malId,
              animeData.title || '',
              totalEps,
              { isNewAnime: true, skipTitleEnrichment: options?.skipTitleEnrichment }
            )
            console.log(`📺 Episode stubs: ${episodeResult.created} created, ${episodeResult.skipped} skipped`)

            if (episodeResult.total === 0) {
              console.log(`⚠️ No episode stubs found for "${animeData.title}" on Jikan, but keeping the anime record.`)
            }

            // Auto-scrape stream URLs in the background (unless caller will do it)
            if (!options?.skipAutoScrape) {
              this.triggerBatchScrape(animeId, animeData.title || '', episodeResult.total)
            }
          } catch (epErr) {
            console.warn('⚠️ Auto episode stub creation failed (non-fatal):', epErr)
          }
        }
      }

      // Import relations, characters, and studios in background (non-blocking for ultra-fast import)
      const syncSecondaryData = async () => {
        try {
          let fullData = anilistData
          if ((!fullData.characters?.edges || fullData.characters.edges.length === 0 || !fullData.relations?.edges) && anilistData.id) {
            const details = await this.getAniListAnimeDetails(anilistData.id)
            if (details) {
              fullData = { ...anilistData, ...details }
            }
          }

          const [relationsResult, charactersResult, studiosResult] = await Promise.all([
            this.importAnimeRelations(animeId, fullData),
            this.importAnimeCharacters(animeId, fullData),
            this.importAnimeStudios(animeId, fullData)
          ])
          console.log(`✅ AniList secondary data synced for ${animeData.title}:`, {
            relations: relationsResult?.success,
            characters: charactersResult?.success,
            studios: studiosResult?.success
          })
        } catch (err) {
          console.warn('⚠️ AniList secondary data sync failed (non-fatal):', err)
        }
      }

      if (options?.awaitSecondaryData) {
        await syncSecondaryData()
      } else {
        syncSecondaryData()
      }

      return {
        success: true,
        animeId,
      }
    } catch (error) {
      console.error('Error importing anime with relations:', error)
      return { success: false }
    }
  }

  // Import anime from AniList data (enhanced with relations)
  static async importAnimeFromAniList(
    anilistData: any, 
    options?: { 
      skipAutoScrape?: boolean; 
      awaitSecondaryData?: boolean;
      skipDuplicateCheck?: boolean;
      isNewAnime?: boolean;
      skipTitleEnrichment?: boolean;
    }
  ): Promise<boolean> {
    try {
      console.log('🎬 Starting import for anime:', anilistData.title?.english || anilistData.title?.romaji)
      console.log('📊 AniList data structure:', {
        hasRelations: !!anilistData.relations?.edges,
        relationsCount: anilistData.relations?.edges?.length || 0,
        hasCharacters: !!anilistData.characters?.edges,
        charactersCount: anilistData.characters?.edges?.length || 0,
        hasStudios: !!anilistData.studios?.nodes,
        studiosCount: anilistData.studios?.nodes?.length || 0
      })
      
      const result = await this.importAnimeWithRelations(anilistData, options)
      
      if (result.success) {
        console.log(`✅ Imported anime with relations: ${anilistData.title?.english || anilistData.title?.romaji}`)
        if (result.relations) {
          console.log(`📊 Relations: ${result.relations.success} imported, ${result.relations.errors} errors`)
        }
        if (result.characters) {
          console.log(`👥 Characters: ${result.characters.success} imported, ${result.characters.errors} errors`)
        }
        if (result.studios) {
          console.log(`🏢 Studios: ${result.studios.success} imported, ${result.studios.errors} errors`)
        }
        return true
      }
      
      return false
    } catch (error) {
      console.error('Error importing anime from AniList:', error)
      return false
    }
  }
}
