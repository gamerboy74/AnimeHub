import { supabase } from '../config/supabase.js';

// Standard canonical anime genres recognized across AniList, MAL, and AnimeHub
export const CANONICAL_GENRES = [
  'Action',
  'Adventure',
  'Award Winning',
  'Comedy',
  'Drama',
  'Ecchi',
  'Fantasy',
  'Gourmet',
  'Horror',
  'Mahou Shoujo',
  'Mecha',
  'Music',
  'Mystery',
  'Psychological',
  'Romance',
  'Sci-Fi',
  'Slice of Life',
  'Sports',
  'Supernatural',
  'Suspense',
  'Thriller'
];

const CANONICAL_CASING_MAP = {
  'action': 'Action',
  'adventure': 'Adventure',
  'award winning': 'Award Winning',
  'award-winning': 'Award Winning',
  'comedy': 'Comedy',
  'drama': 'Drama',
  'ecchi': 'Ecchi',
  'fantasy': 'Fantasy',
  'gourmet': 'Gourmet',
  'horror': 'Horror',
  'mahou shoujo': 'Mahou Shoujo',
  'magical girl': 'Mahou Shoujo',
  'mecha': 'Mecha',
  'music': 'Music',
  'mystery': 'Mystery',
  'psychological': 'Psychological',
  'romance': 'Romance',
  'sci-fi': 'Sci-Fi',
  'scifi': 'Sci-Fi',
  'sci fi': 'Sci-Fi',
  'science fiction': 'Sci-Fi',
  'slice of life': 'Slice of Life',
  'slice-of-life': 'Slice of Life',
  'sports': 'Sports',
  'supernatural': 'Supernatural',
  'suspense': 'Suspense',
  'thriller': 'Thriller'
};

function normalizeSingleGenre(raw) {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const lower = trimmed.toLowerCase();
  if (CANONICAL_CASING_MAP[lower]) {
    return CANONICAL_CASING_MAP[lower];
  }
  // Title Case fallback for custom genres / tags
  return trimmed
    .split(/\s+/)
    .map(w => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
    .join(' ');
}

function normalizeGenreArray(genres) {
  if (!genres) return [];
  const list = Array.isArray(genres) ? genres : [genres];
  const out = new Set();

  for (const item of list) {
    if (typeof item !== 'string') continue;
    // Handle cases where multiple genres were comma-separated inside one string e.g. "Action, Fantasy"
    const parts = item.split(',').map(s => s.trim()).filter(Boolean);
    for (const part of parts) {
      const norm = normalizeSingleGenre(part);
      if (norm) out.add(norm);
    }
  }

  return Array.from(out).sort();
}

function getFranchiseBaseTitle(title) {
  if (!title) return '';
  return title
    .replace(/\s*[\(\[\{].*?[\)\]\}]\s*/g, ' ')
    .replace(/\s*:\s*.+$/, '')
    .replace(/\s*-\s*.+$/, '')
    .replace(/\s+(?:Season|Part|Cour|Act|Cour \d+|Arc)\s+\d+.*$/i, '')
    .replace(/\s+(?:2nd|3rd|4th|5th|6th|\d+th)\s+Season.*$/i, '')
    .replace(/\s+(?:Final|First|Second|Third|Fourth)\s+Season.*$/i, '')
    .replace(/\s+(?:The Movie|Movie|OVA|ONA|Special|Specials).*$/i, '')
    .replace(/\s+(?:II|III|IV|V|VI|VII|VIII|IX|X|\d+)$/i, '')
    .trim()
    .toLowerCase();
}

export class AnimeGenresManager {
  /**
   * Run full diagnostics on the anime catalog genres
   */
  static async scanGenres() {
    try {
      console.log('🔍 Genres Manager: Scanning anime catalog genres...');

      // Fetch all anime
      const { data: animeList, error: animeErr } = await supabase
        .from('anime')
        .select('id, title, title_english, mal_id, genres, poster_url, status, year, type')
        .order('title', { ascending: true });

      if (animeErr) throw animeErr;

      const totalAnime = animeList.length;
      let emptyGenresCount = 0;
      let underTaggedCount = 0; // <= 1 genre
      let formattingIssuesCount = 0;
      const genreFrequencyMap = new Map();
      const issueAnimeList = [];

      // Inspect each anime
      for (const a of animeList) {
        const rawGenres = a.genres;
        const isArr = Array.isArray(rawGenres);
        const len = isArr ? rawGenres.length : 0;

        let hasFormattingIssue = false;
        if (!isArr || len === 0) {
          emptyGenresCount++;
          underTaggedCount++;
          issueAnimeList.push({
            id: a.id,
            title: a.title,
            mal_id: a.mal_id,
            poster_url: a.poster_url,
            genres: [],
            issue: 'Empty or missing genres'
          });
          continue;
        }

        if (len === 1) {
          underTaggedCount++;
        }

        const seenInAnime = new Set();
        for (const g of rawGenres) {
          if (typeof g !== 'string') {
            hasFormattingIssue = true;
            continue;
          }
          const trimmed = g.trim();
          if (trimmed !== g || trimmed === '' || trimmed.includes(',')) {
            hasFormattingIssue = true;
          }
          const lower = trimmed.toLowerCase();
          if (seenInAnime.has(lower)) {
            hasFormattingIssue = true; // Duplicate inside same anime
          }
          seenInAnime.add(lower);

          const norm = normalizeSingleGenre(trimmed) || trimmed;
          genreFrequencyMap.set(norm, (genreFrequencyMap.get(norm) || 0) + 1);
        }

        if (hasFormattingIssue) {
          formattingIssuesCount++;
          issueAnimeList.push({
            id: a.id,
            title: a.title,
            mal_id: a.mal_id,
            poster_url: a.poster_url,
            genres: a.genres,
            issue: 'Formatting or duplicate genre issue'
          });
        }
      }

      // Detect Franchise Divergences
      const franchiseGroups = new Map();
      for (const a of animeList) {
        const base = getFranchiseBaseTitle(a.title);
        if (!base || base.length < 3) continue;
        if (!franchiseGroups.has(base)) franchiseGroups.set(base, []);
        franchiseGroups.get(base).push(a);
      }

      const franchiseDivergences = [];
      for (const [baseTitle, group] of franchiseGroups.entries()) {
        if (group.length <= 1) continue;

        // Collect all distinct genres across the franchise
        const allFranchiseGenres = new Set();
        group.forEach(a => {
          (a.genres || []).forEach(g => {
            const norm = normalizeSingleGenre(g);
            if (norm) allFranchiseGenres.add(norm);
          });
        });

        // Check if any season is missing prominent franchise genres
        const mismatchedAnime = [];
        for (const a of group) {
          const aGenres = new Set((a.genres || []).map(normalizeSingleGenre));
          const missing = Array.from(allFranchiseGenres).filter(g => !aGenres.has(g));
          if (missing.length > 0) {
            mismatchedAnime.push({
              id: a.id,
              title: a.title,
              currentGenres: a.genres || [],
              missingFranchiseGenres: missing
            });
          }
        }

        if (mismatchedAnime.length > 0 && mismatchedAnime.length < group.length) {
          franchiseDivergences.push({
            franchiseBase: baseTitle,
            totalSeasons: group.length,
            franchiseGenres: Array.from(allFranchiseGenres).sort(),
            mismatchedCount: mismatchedAnime.length,
            anime: mismatchedAnime
          });
        }
      }

      // Compute Health Score (0 - 100%)
      let score = 100;
      if (totalAnime > 0) {
        const emptyPenalty = (emptyGenresCount / totalAnime) * 45;
        const underTaggedPenalty = ((underTaggedCount - emptyGenresCount) / totalAnime) * 25;
        const formattingPenalty = (formattingIssuesCount / totalAnime) * 15;
        const franchisePenalty = Math.min(15, franchiseDivergences.length * 1.5);
        score = Math.max(0, Math.round(100 - emptyPenalty - underTaggedPenalty - formattingPenalty - franchisePenalty));
      }

      // Convert genre frequencies to sorted array
      const genreBreakdown = Array.from(genreFrequencyMap.entries())
        .map(([name, count]) => ({
          name,
          count,
          isCanonical: CANONICAL_GENRES.includes(name)
        }))
        .sort((a, b) => b.count - a.count);

      return {
        success: true,
        stats: {
          totalAnime,
          healthScore: score,
          emptyGenresCount,
          underTaggedCount,
          formattingIssuesCount,
          uniqueGenresCount: genreFrequencyMap.size,
          franchiseDivergenceCount: franchiseDivergences.length
        },
        genreBreakdown,
        issueAnime: issueAnimeList.slice(0, 50),
        franchiseDivergences: franchiseDivergences.slice(0, 20)
      };
    } catch (err) {
      console.error('❌ scanGenres error:', err);
      return { success: false, error: err.message };
    }
  }

  /**
   * Sanitize & Normalize formatting across all anime genres in catalog
   */
  static async sanitizeGenres() {
    try {
      console.log('🧹 Genres Manager: Sanitizing and normalizing genre tags...');

      const { data: animeList, error: fetchErr } = await supabase
        .from('anime')
        .select('id, title, genres');

      if (fetchErr) throw fetchErr;

      let fixedCount = 0;
      const updates = [];

      for (const a of animeList) {
        const original = a.genres || [];
        const normalized = normalizeGenreArray(original);

        // Check if changed
        const isDifferent =
          original.length !== normalized.length ||
          original.some((g, idx) => g !== normalized[idx]);

        if (isDifferent) {
          updates.push({ id: a.id, title: a.title, genres: normalized });
        }
      }

      // Batch update in chunks of 25
      for (let i = 0; i < updates.length; i += 25) {
        const chunk = updates.slice(i, i + 25);
        await Promise.all(
          chunk.map(item =>
            supabase
              .from('anime')
              .update({ genres: item.genres })
              .eq('id', item.id)
          )
        );
        fixedCount += chunk.length;
      }

      return {
        success: true,
        fixedCount,
        message: `Sanitized and normalized genres for ${fixedCount} anime.`
      };
    } catch (err) {
      console.error('❌ sanitizeGenres error:', err);
      return { success: false, error: err.message };
    }
  }

  /**
   * Harmonize genres across franchise seasons / prequels / sequels
   */
  static async harmonizeFranchiseGenres() {
    try {
      console.log('🔄 Genres Manager: Harmonizing franchise genres...');

      const { data: animeList, error: fetchErr } = await supabase
        .from('anime')
        .select('id, title, genres');

      if (fetchErr) throw fetchErr;

      const franchiseGroups = new Map();
      for (const a of animeList) {
        const base = getFranchiseBaseTitle(a.title);
        if (!base || base.length < 3) continue;
        if (!franchiseGroups.has(base)) franchiseGroups.set(base, []);
        franchiseGroups.get(base).push(a);
      }

      let updatedAnimeCount = 0;
      let harmonizedGroupsCount = 0;

      for (const [baseTitle, group] of franchiseGroups.entries()) {
        if (group.length <= 1) continue;

        // Compute union of core genres
        const coreGenres = new Set();
        group.forEach(a => {
          (a.genres || []).forEach(g => {
            const norm = normalizeSingleGenre(g);
            if (norm) coreGenres.add(norm);
          });
        });

        if (coreGenres.size === 0) continue;
        const harmonizedList = Array.from(coreGenres).sort();

        let groupChanged = false;
        for (const a of group) {
          const currentNorm = normalizeGenreArray(a.genres || []);
          const merged = Array.from(new Set([...currentNorm, ...harmonizedList])).sort();

          if (merged.length > currentNorm.length) {
            await supabase
              .from('anime')
              .update({ genres: merged })
              .eq('id', a.id);

            updatedAnimeCount++;
            groupChanged = true;
          }
        }

        if (groupChanged) {
          harmonizedGroupsCount++;
        }
      }

      return {
        success: true,
        updatedAnimeCount,
        harmonizedGroupsCount,
        message: `Harmonized genres across ${harmonizedGroupsCount} franchises (${updatedAnimeCount} seasons updated).`
      };
    } catch (err) {
      console.error('❌ harmonizeFranchiseGenres error:', err);
      return { success: false, error: err.message };
    }
  }

  /**
   * Enrich genres from AniList GraphQL for under-tagged anime or specific anime
   */
  static async enrichFromAniList(limit = 20, targetAnimeId = null) {
    try {
      console.log(`🌐 Genres Manager: Enriching genres from AniList (limit: ${limit}, target: ${targetAnimeId || 'all under-tagged'})...`);

      let query = supabase
        .from('anime')
        .select('id, title, mal_id, genres');

      if (targetAnimeId) {
        query = query.eq('id', targetAnimeId);
      } else {
        query = query.order('title');
      }

      const { data: animeList, error: fetchErr } = await query;
      if (fetchErr) throw fetchErr;

      // Filter to under-tagged if no specific anime targeted
      let candidates = targetAnimeId
        ? animeList
        : animeList.filter(a => !a.genres || a.genres.length <= 2).slice(0, limit);

      if (candidates.length === 0) {
        return {
          success: true,
          enrichedCount: 0,
          message: 'No under-tagged anime found requiring enrichment.'
        };
      }

      let enrichedCount = 0;
      const details = [];

      for (const anime of candidates) {
        try {
          const aniListGenres = await this.fetchAniListGenres(anime.mal_id, anime.title);
          if (aniListGenres && aniListGenres.length > 0) {
            const current = normalizeGenreArray(anime.genres || []);
            const merged = Array.from(new Set([...current, ...aniListGenres])).sort();

            if (merged.length > current.length) {
              const { error: updErr } = await supabase
                .from('anime')
                .update({ genres: merged })
                .eq('id', anime.id);

              if (!updErr) {
                enrichedCount++;
                details.push({
                  id: anime.id,
                  title: anime.title,
                  added: merged.filter(g => !current.includes(g)),
                  totalGenres: merged.length
                });
              }
            }
          }

          // Gentle delay to respect rate limits
          await new Promise(r => setTimeout(r, 350));
        } catch (itemErr) {
          console.warn(`Could not enrich genres for "${anime.title}":`, itemErr.message);
        }
      }

      return {
        success: true,
        enrichedCount,
        details,
        message: `Enriched genres for ${enrichedCount} anime from AniList.`
      };
    } catch (err) {
      console.error('❌ enrichFromAniList error:', err);
      return { success: false, error: err.message };
    }
  }

  /**
   * Helper to query AniList GraphQL for genres by MAL ID or title
   */
  static async fetchAniListGenres(malId, title) {
    const query = `
      query ($idMal: Int, $search: String) {
        Media (idMal: $idMal, search: $search, type: ANIME) {
          id
          idMal
          genres
        }
      }
    `;

    const variables = {};
    if (malId) {
      variables.idMal = Number(malId);
    } else if (title) {
      variables.search = title;
    } else {
      return null;
    }

    const response = await fetch('https://graphql.anilist.co', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Accept': 'application/json'
      },
      body: JSON.stringify({ query, variables })
    });

    if (!response.ok) return null;
    const json = await response.json();
    const rawGenres = json.data?.Media?.genres;
    if (!rawGenres || !Array.isArray(rawGenres)) return null;

    return normalizeGenreArray(rawGenres);
  }

  /**
   * Rename or merge a genre across all anime in the database
   */
  static async mergeOrRenameGenre(sourceGenre, targetGenre) {
    try {
      if (!sourceGenre || !targetGenre) {
        return { success: false, error: 'Source and target genres are required.' };
      }

      const sourceNorm = normalizeSingleGenre(sourceGenre) || sourceGenre.trim();
      const targetNorm = normalizeSingleGenre(targetGenre) || targetGenre.trim();

      if (sourceNorm === targetNorm) {
        return { success: false, error: 'Source and target genres cannot be the same.' };
      }

      console.log(`🔀 Genres Manager: Merging "${sourceNorm}" into "${targetNorm}"...`);

      // Find all anime containing sourceGenre
      const { data: animeList, error: fetchErr } = await supabase
        .from('anime')
        .select('id, title, genres')
        .contains('genres', [sourceNorm]);

      if (fetchErr) throw fetchErr;

      let updatedCount = 0;
      for (const a of (animeList || [])) {
        const current = a.genres || [];
        // Replace sourceNorm with targetNorm and deduplicate
        const replaced = current.map(g => (g === sourceNorm ? targetNorm : g));
        const finalGenres = Array.from(new Set(replaced)).sort();

        const { error: updErr } = await supabase
          .from('anime')
          .update({ genres: finalGenres })
          .eq('id', a.id);

        if (!updErr) updatedCount++;
      }

      return {
        success: true,
        updatedCount,
        message: `Successfully merged "${sourceNorm}" into "${targetNorm}" across ${updatedCount} anime.`
      };
    } catch (err) {
      console.error('❌ mergeOrRenameGenre error:', err);
      return { success: false, error: err.message };
    }
  }

  /**
   * Batch add or remove a genre for specified anime IDs
   */
  static async batchModifyGenre({ action, genre, animeIds }) {
    try {
      if (!action || !genre || !Array.isArray(animeIds) || animeIds.length === 0) {
        return { success: false, error: 'action (add|remove), genre, and animeIds are required.' };
      }

      const normGenre = normalizeSingleGenre(genre) || genre.trim();
      console.log(`⚙ Genres Manager: Batch ${action} "${normGenre}" for ${animeIds.length} anime...`);

      const { data: animes, error: fetchErr } = await supabase
        .from('anime')
        .select('id, genres')
        .in('id', animeIds);

      if (fetchErr) throw fetchErr;

      let modifiedCount = 0;
      for (const a of (animes || [])) {
        const current = normalizeGenreArray(a.genres || []);
        let updated;

        if (action === 'add') {
          if (current.includes(normGenre)) continue;
          updated = [...current, normGenre].sort();
        } else if (action === 'remove') {
          if (!current.includes(normGenre)) continue;
          updated = current.filter(g => g !== normGenre);
        } else {
          continue;
        }

        const { error: updErr } = await supabase
          .from('anime')
          .update({ genres: updated })
          .eq('id', a.id);

        if (!updErr) modifiedCount++;
      }

      return {
        success: true,
        modifiedCount,
        message: `Successfully ${action === 'add' ? 'added' : 'removed'} "${normGenre}" for ${modifiedCount} anime.`
      };
    } catch (err) {
      console.error('❌ batchModifyGenre error:', err);
      return { success: false, error: err.message };
    }
  }

  /**
   * Update genres array for a single anime
   */
  static async updateAnimeGenres(animeId, genres) {
    try {
      if (!animeId) return { success: false, error: 'Anime ID is required.' };
      const normalized = normalizeGenreArray(genres);

      const { error } = await supabase
        .from('anime')
        .update({ genres: normalized })
        .eq('id', animeId);

      if (error) throw error;

      return {
        success: true,
        genres: normalized,
        message: 'Anime genres updated successfully.'
      };
    } catch (err) {
      console.error('❌ updateAnimeGenres error:', err);
      return { success: false, error: err.message };
    }
  }
}
