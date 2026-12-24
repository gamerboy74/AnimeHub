import { supabase } from '../config/supabase.js';

/**
 * Reciprocal relation type mappings
 */
const RECIPROCAL_MAP = {
  SEQUEL: 'PREQUEL',
  PREQUEL: 'SEQUEL',
  sequel: 'prequel',
  prequel: 'sequel',
  PARENT: 'SIDE_STORY',
  parent: 'side_story',
  SIDE_STORY: 'PARENT',
  side_story: 'parent',
  SUMMARY: 'PARENT',
  summary: 'parent',
  ALTERNATIVE: 'ALTERNATIVE',
  alternative: 'alternative',
  SPIN_OFF: 'PARENT',
  spin_off: 'parent',
  CHARACTER: 'OTHER',
  character: 'other',
  ADAPTATION: 'OTHER',
  adaptation: 'other',
  OTHER: 'OTHER',
  other: 'other',
};

export class AnimeRelationsManager {
  /**
   * Helper: Check if a string is a valid UUID
   */
  static isUUID(str) {
    if (!str || typeof str !== 'string') return false;
    return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(str.trim());
  }

  /**
   * Helper: Normalize string for comparison
   */
  static normalizeTitle(title) {
    if (!title) return '';
    return title
      .toLowerCase()
      .replace(/[^\w\s]/g, '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  /**
   * Scan all anime relations and compute diagnostics
   */
  static async scanRelations() {
    try {
      console.log('🔍 Relations Manager: Running full database diagnostics...');

      // 1. Fetch all anime
      const { data: allAnime, error: animeError } = await supabase
        .from('anime')
        .select('id, title, title_english, title_japanese, mal_id, year, poster_url, type, status');

      if (animeError) throw new Error(`Failed to fetch anime: ${animeError.message}`);

      // 2. Fetch all anime_relations
      const { data: allRelations, error: relError } = await supabase
        .from('anime_relations')
        .select('*')
        .order('created_at', { ascending: false });

      if (relError) throw new Error(`Failed to fetch relations: ${relError.message}`);

      const animeById = new Map(allAnime.map(a => [a.id, a]));
      const animeByMalId = new Map();
      const animeByNormTitle = new Map();

      for (const a of allAnime) {
        if (a.mal_id) animeByMalId.set(Number(a.mal_id), a);
        if (a.title) animeByNormTitle.set(this.normalizeTitle(a.title), a);
        if (a.title_english) animeByNormTitle.set(this.normalizeTitle(a.title_english), a);
      }

      // Group relations by anime_id
      const relsByAnimeId = new Map();
      for (const r of allRelations) {
        if (!relsByAnimeId.has(r.anime_id)) relsByAnimeId.set(r.anime_id, []);
        relsByAnimeId.get(r.anime_id).push(r);
      }

      const linkableList = [];
      const missingReciprocalList = [];
      const missingMetadataList = [];
      const orphanList = [];
      let linkedToLocalCount = 0;
      let externalOnlyCount = 0;

      for (const r of allRelations) {
        const sourceAnime = animeById.get(r.anime_id);
        if (!sourceAnime) {
          orphanList.push(r);
          continue;
        }

        const isUuid = this.isUUID(r.related_anime_id);

        if (isUuid) {
          if (animeById.has(r.related_anime_id)) {
            linkedToLocalCount++;
          }
        } else {
          // Check if related_anime_id or mal_id matches a local anime
          const targetMalId = Number(r.related_anime_id) || r.mal_id;
          let matchedTarget = targetMalId ? animeByMalId.get(targetMalId) : null;

          if (!matchedTarget && r.title) {
            matchedTarget = animeByNormTitle.get(this.normalizeTitle(r.title)) || null;
          }

          if (matchedTarget && matchedTarget.id !== r.anime_id) {
            linkableList.push({
              relationId: r.id,
              animeId: r.anime_id,
              sourceTitle: sourceAnime.title,
              currentRelatedId: r.related_anime_id,
              targetAnimeId: matchedTarget.id,
              targetTitle: matchedTarget.title,
              targetMalId: matchedTarget.mal_id,
              relationType: r.relation_type,
            });
          } else {
            externalOnlyCount++;
          }
        }

        // Check reciprocal relation
        // Target can be either a UUID or a matched anime
        let targetLocalAnime = null;
        if (isUuid && animeById.has(r.related_anime_id)) {
          targetLocalAnime = animeById.get(r.related_anime_id);
        } else {
          const targetMalId = Number(r.related_anime_id) || r.mal_id;
          if (targetMalId && animeByMalId.has(targetMalId)) {
            targetLocalAnime = animeByMalId.get(targetMalId);
          }
        }

        if (targetLocalAnime && targetLocalAnime.id !== r.anime_id) {
          const targetRelations = relsByAnimeId.get(targetLocalAnime.id) || [];
          const expectedReciprocal = RECIPROCAL_MAP[r.relation_type] || 'OTHER';

          const hasReciprocal = targetRelations.some(tr => {
            const trTargetIsSource = tr.related_anime_id === r.anime_id ||
              (sourceAnime.mal_id && (Number(tr.related_anime_id) === sourceAnime.mal_id || tr.mal_id === sourceAnime.mal_id));
            return trTargetIsSource;
          });

          if (!hasReciprocal) {
            missingReciprocalList.push({
              sourceAnimeId: r.anime_id,
              sourceTitle: sourceAnime.title,
              sourcePoster: sourceAnime.poster_url,
              targetAnimeId: targetLocalAnime.id,
              targetTitle: targetLocalAnime.title,
              targetPoster: targetLocalAnime.poster_url,
              relationType: r.relation_type,
              expectedReciprocalType: expectedReciprocal,
            });
          }
        }

        // Check missing metadata
        if (!r.poster_url || !r.year || !r.format) {
          missingMetadataList.push({
            relationId: r.id,
            animeId: r.anime_id,
            title: r.title,
            missingFields: [
              !r.poster_url ? 'poster_url' : null,
              !r.year ? 'year' : null,
              !r.format ? 'format' : null,
            ].filter(Boolean),
          });
        }
      }

      // Anime with 0 relations
      const animeWithoutRelations = allAnime.filter(a => !relsByAnimeId.has(a.id) || relsByAnimeId.get(a.id).length === 0);

      // Distinct relation types
      const relationTypesCount = {};
      allRelations.forEach(r => {
        const t = (r.relation_type || 'UNKNOWN').toUpperCase();
        relationTypesCount[t] = (relationTypesCount[t] || 0) + 1;
      });

      // Health Score Calculation (0 to 100)
      const totalRels = allRelations.length;
      let penalty = 0;
      if (linkableList.length > 0) penalty += Math.min(30, (linkableList.length / (totalRels || 1)) * 40);
      if (missingReciprocalList.length > 0) penalty += Math.min(25, missingReciprocalList.length * 0.8);
      if (animeWithoutRelations.length > 0) penalty += Math.min(25, (animeWithoutRelations.length / allAnime.length) * 35);
      if (orphanList.length > 0) penalty += Math.min(20, orphanList.length * 5);
      const healthScore = Math.max(0, Math.round(100 - penalty));

      return {
        success: true,
        stats: {
          totalRelations: totalRels,
          totalAnime: allAnime.length,
          animeWithRelations: allAnime.length - animeWithoutRelations.length,
          animeWithoutRelationsCount: animeWithoutRelations.length,
          linkedToLocalCount,
          unlinkedCount: linkableList.length,
          externalOnlyCount,
          missingReciprocalCount: missingReciprocalList.length,
          missingMetadataCount: missingMetadataList.length,
          orphanCount: orphanList.length,
          healthScore,
          relationTypesCount,
        },
        linkableList: linkableList.slice(0, 50),
        missingReciprocalList: missingReciprocalList.slice(0, 50),
        animeWithoutRelations: animeWithoutRelations.slice(0, 50).map(a => ({
          id: a.id,
          title: a.title,
          title_english: a.title_english,
          mal_id: a.mal_id,
          year: a.year,
          poster_url: a.poster_url,
        })),
        orphans: orphanList.slice(0, 20),
      };
    } catch (err) {
      console.error('❌ Error in scanRelations:', err);
      return { success: false, error: err.message };
    }
  }

  /**
   * Automatically link relations whose related_anime_id points to an external MAL ID
   * to the local anime UUID
   */
  static async autoLinkLocalAnime() {
    try {
      console.log('🔗 Relations Manager: Auto-linking relations to local anime...');

      const { data: allAnime } = await supabase
        .from('anime')
        .select('id, title, title_english, mal_id, poster_url, year, type, status');

      const { data: allRelations } = await supabase
        .from('anime_relations')
        .select('*');

      const animeByMalId = new Map();
      const animeByNormTitle = new Map();

      for (const a of allAnime) {
        if (a.mal_id) animeByMalId.set(Number(a.mal_id), a);
        if (a.title) animeByNormTitle.set(this.normalizeTitle(a.title), a);
        if (a.title_english) animeByNormTitle.set(this.normalizeTitle(a.title_english), a);
      }

      // Track existing unique keys (anime_id, related_anime_id, relation_type)
      const existingKeys = new Set(allRelations.map(r => `${r.anime_id}_${r.related_anime_id}_${r.relation_type}`));

      const updatesToRun = [];
      const deletesToRun = [];

      for (const r of allRelations) {
        const isUuid = this.isUUID(r.related_anime_id);
        if (isUuid) continue; // Already linked to a UUID

        const targetMalId = Number(r.related_anime_id) || r.mal_id;
        let matched = targetMalId ? animeByMalId.get(targetMalId) : null;
        if (!matched && r.title) {
          matched = animeByNormTitle.get(this.normalizeTitle(r.title)) || null;
        }

        if (!matched || matched.id === r.anime_id) continue;

        const newTargetKey = `${r.anime_id}_${matched.id}_${r.relation_type}`;

        if (existingKeys.has(newTargetKey)) {
          deletesToRun.push(r.id);
        } else {
          const updates = {
            related_anime_id: matched.id,
            updated_at: new Date().toISOString(),
          };

          if (!r.poster_url && matched.poster_url) updates.poster_url = matched.poster_url;
          if (!r.year && matched.year) updates.year = matched.year;
          if (!r.format && matched.type) updates.format = matched.type.toUpperCase();
          if (!r.title && matched.title) updates.title = matched.title;

          updatesToRun.push({ id: r.id, updates });
          existingKeys.add(newTargetKey);
        }
      }

      let linkedCount = 0;
      let mergedCount = 0;
      let errorCount = 0;

      // Run updates in concurrent chunks of 25
      for (let i = 0; i < updatesToRun.length; i += 25) {
        const chunk = updatesToRun.slice(i, i + 25);
        const results = await Promise.all(
          chunk.map(({ id, updates }) =>
            supabase.from('anime_relations').update(updates).eq('id', id)
          )
        );
        for (const res of results) {
          if (res.error) {
            console.error('Update error in autoLink:', res.error.message);
            errorCount++;
          } else {
            linkedCount++;
          }
        }
      }

      // Run deletes in concurrent chunks of 25
      for (let i = 0; i < deletesToRun.length; i += 25) {
        const chunk = deletesToRun.slice(i, i + 25);
        const results = await Promise.all(
          chunk.map(id => supabase.from('anime_relations').delete().eq('id', id))
        );
        for (const res of results) {
          if (res.error) errorCount++;
          else mergedCount++;
        }
      }

      console.log(`✅ Auto-link complete: ${linkedCount} linked, ${mergedCount} merged/cleaned, ${errorCount} errors`);

      return {
        success: true,
        linkedCount,
        mergedCount,
        errorCount,
        message: `Successfully linked ${linkedCount} relations to local catalog anime and merged ${mergedCount} duplicates.`,
      };
    } catch (err) {
      console.error('❌ Error in autoLinkLocalAnime:', err);
      return { success: false, error: err.message };
    }
  }

  /**
   * Fix missing reciprocal/bidirectional relations
   * (e.g. if A has Sequel B, ensure B has Prequel A)
   */
  static async fixReciprocalRelations() {
    try {
      console.log('🔄 Relations Manager: Generating missing reciprocal relations...');

      const { data: allAnime } = await supabase
        .from('anime')
        .select('id, title, mal_id, poster_url, year, type, status');

      const { data: allRelations } = await supabase
        .from('anime_relations')
        .select('*');

      const animeById = new Map(allAnime.map(a => [a.id, a]));
      const animeByMalId = new Map();
      allAnime.forEach(a => {
        if (a.mal_id) animeByMalId.set(Number(a.mal_id), a);
      });

      // Map: anime_id -> set of related targets (either UUID or mal_id)
      const relationsBySource = new Map();
      const existingKeys = new Set();

      for (const r of allRelations) {
        existingKeys.add(`${r.anime_id}_${r.related_anime_id}_${r.relation_type}`);
        if (!relationsBySource.has(r.anime_id)) {
          relationsBySource.set(r.anime_id, new Set());
        }
        relationsBySource.get(r.anime_id).add(r.related_anime_id);
        if (r.mal_id) relationsBySource.get(r.anime_id).add(String(r.mal_id));
      }

      const toInsert = [];
      const seenInsertKeys = new Set();

      for (const r of allRelations) {
        const sourceAnime = animeById.get(r.anime_id);
        if (!sourceAnime) continue;

        // Resolve target anime
        let targetAnime = null;
        if (this.isUUID(r.related_anime_id) && animeById.has(r.related_anime_id)) {
          targetAnime = animeById.get(r.related_anime_id);
        } else {
          const malId = Number(r.related_anime_id) || r.mal_id;
          if (malId && animeByMalId.has(malId)) {
            targetAnime = animeByMalId.get(malId);
          }
        }

        if (!targetAnime || targetAnime.id === r.anime_id) continue;

        // Target anime exists in our local database!
        // Does targetAnime have a relation back to sourceAnime?
        const targetRelatedSet = relationsBySource.get(targetAnime.id);
        const hasLinkBack = targetRelatedSet && (
          targetRelatedSet.has(sourceAnime.id) ||
          (sourceAnime.mal_id && targetRelatedSet.has(String(sourceAnime.mal_id)))
        );

        if (!hasLinkBack) {
          const reciprocalType = RECIPROCAL_MAP[r.relation_type] || 'OTHER';
          const insertKey = `${targetAnime.id}_${sourceAnime.id}_${reciprocalType}`;

          if (!existingKeys.has(insertKey) && !seenInsertKeys.has(insertKey)) {
            seenInsertKeys.add(insertKey);
            toInsert.push({
              anime_id: targetAnime.id,
              related_anime_id: sourceAnime.id,
              relation_type: reciprocalType,
              title: sourceAnime.title,
              mal_id: sourceAnime.mal_id,
              poster_url: sourceAnime.poster_url,
              year: sourceAnime.year,
              format: (sourceAnime.type || 'tv').toUpperCase(),
              status: (sourceAnime.status || 'finished').toUpperCase(),
            });
          }
        }
      }

      let createdCount = 0;
      if (toInsert.length > 0) {
        // Insert in chunks of 50
        for (let i = 0; i < toInsert.length; i += 50) {
          const chunk = toInsert.slice(i, i + 50);
          const { error: insErr } = await supabase
            .from('anime_relations')
            .upsert(chunk, { onConflict: 'anime_id,related_anime_id,relation_type', ignoreDuplicates: true });

          if (!insErr) {
            createdCount += chunk.length;
          } else {
            console.error('Error inserting reciprocal chunk:', insErr.message);
          }
        }
      }

      console.log(`✅ Reciprocal sync complete: Created ${createdCount} bidirectional relations.`);

      return {
        success: true,
        createdCount,
        message: `Successfully created ${createdCount} reciprocal relations for complete bidirectional connectivity.`,
      };
    } catch (err) {
      console.error('❌ Error in fixReciprocalRelations:', err);
      return { success: false, error: err.message };
    }
  }

  /**
   * Fetch relations from AniList / Jikan for a specific anime
   * and save them to the database
   */
  static async syncExternalRelations(animeId, malId = null, title = null) {
    try {
      console.log(`🌐 Relations Manager: Syncing external relations for anime ${animeId}...`);

      // 1. Get anime details if not passed
      let currentAnime = null;
      if (!malId || !title) {
        const { data: dbAnime } = await supabase
          .from('anime')
          .select('id, title, mal_id')
          .eq('id', animeId)
          .single();
        currentAnime = dbAnime;
      } else {
        currentAnime = { id: animeId, mal_id: malId, title };
      }

      if (!currentAnime) {
        return { success: false, error: 'Anime not found in database' };
      }

      // Fetch all local anime to cross-reference
      const { data: allAnime } = await supabase
        .from('anime')
        .select('id, title, title_english, mal_id, poster_url, year, type, status');

      const animeByMalId = new Map();
      const animeByNormTitle = new Map();
      for (const a of allAnime) {
        if (a.mal_id) animeByMalId.set(Number(a.mal_id), a);
        if (a.title) animeByNormTitle.set(this.normalizeTitle(a.title), a);
        if (a.title_english) animeByNormTitle.set(this.normalizeTitle(a.title_english), a);
      }

      let rawRelations = [];

      // 2. Try AniList GraphQL first
      if (currentAnime.mal_id || currentAnime.title) {
        try {
          const anilistQuery = `
            query ($malId: Int, $search: String) {
              Media (idMal: $malId, search: $search, type: ANIME) {
                id
                idMal
                relations {
                  edges {
                    relationType
                    node {
                      id
                      idMal
                      title { romaji english native }
                      format
                      status
                      episodes
                      startDate { year }
                      coverImage { large medium }
                    }
                  }
                }
              }
            }
          `;

          const variables = currentAnime.mal_id
            ? { malId: Number(currentAnime.mal_id) }
            : { search: currentAnime.title };

          const res = await fetch('https://graphql.anilist.co', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
            body: JSON.stringify({ query: anilistQuery, variables }),
          });

          if (res.ok) {
            const json = await res.json();
            const edges = json?.data?.Media?.relations?.edges || [];
            rawRelations = edges.map(e => ({
              relationType: e.relationType,
              malId: e.node.idMal,
              anilistId: e.node.id,
              title: e.node.title.english || e.node.title.romaji,
              format: e.node.format,
              status: e.node.status,
              episodes: e.node.episodes,
              year: e.node.startDate?.year,
              posterUrl: e.node.coverImage?.large || e.node.coverImage?.medium,
            }));
          }
        } catch (alErr) {
          console.warn('AniList fetch warning:', alErr.message);
        }
      }

      // 3. If AniList returned 0 and we have a malId, try Jikan API as fallback
      if (rawRelations.length === 0 && currentAnime.mal_id) {
        try {
          await new Promise(r => setTimeout(r, 400)); // Respect Jikan rate limit
          const jikanRes = await fetch(`https://api.jikan.moe/v4/anime/${currentAnime.mal_id}/relations`);
          if (jikanRes.ok) {
            const jikanJson = await jikanRes.json();
            const data = jikanJson?.data || [];
            for (const group of data) {
              const relType = (group.relation || 'OTHER').toUpperCase().replace(/\s+/g, '_');
              for (const entry of (group.entry || [])) {
                rawRelations.push({
                  relationType: relType,
                  malId: entry.mal_id,
                  anilistId: null,
                  title: entry.name,
                  format: entry.type?.toUpperCase() || 'TV',
                  status: null,
                  episodes: null,
                  year: null,
                  posterUrl: null,
                });
              }
            }
          }
        } catch (jikanErr) {
          console.warn('Jikan fallback fetch warning:', jikanErr.message);
        }
      }

      if (rawRelations.length === 0) {
        return { success: true, relationsAdded: 0, message: 'No external relations found for this anime.' };
      }

      // 4. Map to database records
      const relationsToUpsert = [];
      const reciprocalsToUpsert = [];

      for (const rel of rawRelations) {
        // Check if related anime is in our local DB!
        let targetAnime = null;
        if (rel.malId && animeByMalId.has(rel.malId)) {
          targetAnime = animeByMalId.get(rel.malId);
        } else if (rel.title) {
          targetAnime = animeByNormTitle.get(this.normalizeTitle(rel.title)) || null;
        }

        // Avoid linking anime to itself
        if (targetAnime && targetAnime.id === animeId) continue;

        const relatedAnimeId = targetAnime ? targetAnime.id : String(rel.malId || rel.anilistId || rel.title);

        relationsToUpsert.push({
          anime_id: animeId,
          related_anime_id: relatedAnimeId,
          relation_type: rel.relationType,
          anilist_id: rel.anilistId,
          mal_id: rel.malId,
          title: rel.title,
          format: rel.format,
          status: rel.status,
          episodes: rel.episodes,
          year: rel.year,
          poster_url: rel.posterUrl,
        });

        // If target is a local anime, also prepare reciprocal relation
        if (targetAnime) {
          const sourceAnime = allAnime.find(a => a.id === animeId);
          if (sourceAnime) {
            const reciprocalType = RECIPROCAL_MAP[rel.relationType] || 'OTHER';
            reciprocalsToUpsert.push({
              anime_id: targetAnime.id,
              related_anime_id: sourceAnime.id,
              relation_type: reciprocalType,
              title: sourceAnime.title,
              mal_id: sourceAnime.mal_id,
              poster_url: sourceAnime.poster_url,
              year: sourceAnime.year,
              format: (sourceAnime.type || 'tv').toUpperCase(),
              status: (sourceAnime.status || 'finished').toUpperCase(),
            });
          }
        }
      }

      let insertedCount = 0;
      if (relationsToUpsert.length > 0) {
        const { error: insErr } = await supabase
          .from('anime_relations')
          .upsert(relationsToUpsert, {
            onConflict: 'anime_id,related_anime_id,relation_type',
            ignoreDuplicates: false,
          });

        if (!insErr) insertedCount = relationsToUpsert.length;
        else console.error('Error upserting external relations:', insErr.message);
      }

      let reciprocalCount = 0;
      if (reciprocalsToUpsert.length > 0) {
        const { error: recErr } = await supabase
          .from('anime_relations')
          .upsert(reciprocalsToUpsert, {
            onConflict: 'anime_id,related_anime_id,relation_type',
            ignoreDuplicates: true,
          });
        if (!recErr) reciprocalCount = reciprocalsToUpsert.length;
      }

      return {
        success: true,
        relationsAdded: insertedCount,
        reciprocalsAdded: reciprocalCount,
        totalFound: rawRelations.length,
        message: `Successfully synced ${insertedCount} relations (${reciprocalCount} reciprocal back-links created).`,
      };
    } catch (err) {
      console.error('❌ Error in syncExternalRelations:', err);
      return { success: false, error: err.message };
    }
  }

  /**
   * Batch sync external relations for anime missing relations
   */
  static async batchSyncMissingRelations(limit = 10) {
    try {
      console.log(`🌐 Relations Manager: Batch syncing missing relations (limit: ${limit})...`);

      // 1. Find anime with 0 relations
      const { data: relations } = await supabase.from('anime_relations').select('anime_id');
      const animeWithRels = new Set(relations.map(r => r.anime_id));

      const { data: allAnime } = await supabase
        .from('anime')
        .select('id, title, mal_id')
        .order('title', { ascending: true });

      const missingAnime = allAnime
        .filter(a => !animeWithRels.has(a.id) && (a.mal_id || a.title))
        .slice(0, limit);

      if (missingAnime.length === 0) {
        return { success: true, processedCount: 0, message: 'No anime missing relations found!' };
      }

      let processedCount = 0;
      let totalRelationsAdded = 0;

      for (const a of missingAnime) {
        const res = await this.syncExternalRelations(a.id, a.mal_id, a.title);
        if (res.success) {
          processedCount++;
          totalRelationsAdded += (res.relationsAdded || 0);
        }
        // Small delay to be polite to external APIs
        await new Promise(r => setTimeout(r, 600));
      }

      return {
        success: true,
        processedCount,
        totalRelationsAdded,
        message: `Processed ${processedCount} anime and added ${totalRelationsAdded} relations.`,
      };
    } catch (err) {
      console.error('❌ Error in batchSyncMissingRelations:', err);
      return { success: false, error: err.message };
    }
  }

  /**
   * Auto-detect franchise seasons and chronological links by title
   */
  static async autoDetectFranchiseRelations() {
    try {
      console.log('🎬 Relations Manager: Auto-detecting franchise seasons by title...');

      const { data: allAnime } = await supabase
        .from('anime')
        .select('id, title, title_english, mal_id, year, poster_url, type, status');

      const { data: allRelations } = await supabase
        .from('anime_relations')
        .select('anime_id, related_anime_id, relation_type');

      const existingSet = new Set(allRelations.map(r => `${r.anime_id}_${r.related_anime_id}_${r.relation_type}`));

      // Group anime by franchise stem
      // E.g. "Attack on Titan Season 2", "Attack on Titan Season 3" -> base "Attack on Titan"
      const cleanFranchiseName = (t) => {
        if (!t) return '';
        return t
          .replace(/\s+(Season|S|Part)\s*\d+/gi, '')
          .replace(/\s+\d+(st|nd|rd|th)\s+Season/gi, '')
          .replace(/\s+(The\s+Final\s+Season|Final\s+Season)/gi, '')
          .replace(/\s+(Movie|Film|OVA|Special|The\s+Movie)/gi, '')
          .replace(/\s+\d{4}/g, '')
          .replace(/[^\w\s]/g, '')
          .replace(/\s+/g, ' ')
          .trim()
          .toLowerCase();
      };

      const groups = new Map();
      for (const a of allAnime) {
        const base = cleanFranchiseName(a.title);
        if (base.length < 4) continue;
        if (!groups.has(base)) groups.set(base, []);
        groups.get(base).push(a);
      }

      const toInsert = [];

      for (const [base, members] of groups.entries()) {
        if (members.length < 2) continue;

        // Sort by year and title
        members.sort((a, b) => {
          const yDiff = (a.year || 0) - (b.year || 0);
          if (yDiff !== 0) return yDiff;
          return a.title.localeCompare(b.title);
        });

        // Link adjacent seasons
        for (let i = 0; i < members.length - 1; i++) {
          const earlier = members[i];
          const later = members[i + 1];

          // earlier -> later is SEQUEL
          const seqKey = `${earlier.id}_${later.id}_SEQUEL`;
          if (!existingSet.has(seqKey)) {
            existingSet.add(seqKey);
            toInsert.push({
              anime_id: earlier.id,
              related_anime_id: later.id,
              relation_type: 'SEQUEL',
              title: later.title,
              mal_id: later.mal_id,
              poster_url: later.poster_url,
              year: later.year,
              format: (later.type || 'tv').toUpperCase(),
              status: (later.status || 'finished').toUpperCase(),
            });
          }

          // later -> earlier is PREQUEL
          const preKey = `${later.id}_${earlier.id}_PREQUEL`;
          if (!existingSet.has(preKey)) {
            existingSet.add(preKey);
            toInsert.push({
              anime_id: later.id,
              related_anime_id: earlier.id,
              relation_type: 'PREQUEL',
              title: earlier.title,
              mal_id: earlier.mal_id,
              poster_url: earlier.poster_url,
              year: earlier.year,
              format: (earlier.type || 'tv').toUpperCase(),
              status: (earlier.status || 'finished').toUpperCase(),
            });
          }
        }
      }

      let createdCount = 0;
      if (toInsert.length > 0) {
        for (let i = 0; i < toInsert.length; i += 50) {
          const chunk = toInsert.slice(i, i + 50);
          const { error: insErr } = await supabase
            .from('anime_relations')
            .upsert(chunk, { onConflict: 'anime_id,related_anime_id,relation_type', ignoreDuplicates: true });
          if (!insErr) createdCount += chunk.length;
        }
      }

      return {
        success: true,
        createdCount,
        message: `Discovered and connected ${createdCount} franchise season relations based on chronological title analysis.`,
      };
    } catch (err) {
      console.error('❌ Error in autoDetectFranchiseRelations:', err);
      return { success: false, error: err.message };
    }
  }

  /**
   * Create a manual relation with optional reciprocal link
   */
  static async createManualRelation(sourceAnimeId, targetAnimeId, relationType, createReciprocal = true) {
    try {
      const { data: sourceAnime } = await supabase
        .from('anime')
        .select('*')
        .eq('id', sourceAnimeId)
        .single();

      const { data: targetAnime } = await supabase
        .from('anime')
        .select('*')
        .eq('id', targetAnimeId)
        .single();

      if (!sourceAnime || !targetAnime) {
        return { success: false, error: 'One or both anime not found' };
      }

      const normalizedType = (relationType || 'OTHER').toUpperCase();

      // 1. Create source -> target relation
      const { data: newRel, error: relErr } = await supabase
        .from('anime_relations')
        .upsert({
          anime_id: sourceAnime.id,
          related_anime_id: targetAnime.id,
          relation_type: normalizedType,
          title: targetAnime.title,
          mal_id: targetAnime.mal_id,
          poster_url: targetAnime.poster_url,
          year: targetAnime.year,
          format: (targetAnime.type || 'tv').toUpperCase(),
          status: (targetAnime.status || 'finished').toUpperCase(),
        }, { onConflict: 'anime_id,related_anime_id,relation_type' })
        .select()
        .single();

      if (relErr) throw relErr;

      let reciprocalRel = null;
      if (createReciprocal) {
        const reciprocalType = RECIPROCAL_MAP[normalizedType] || 'OTHER';
        const { data: recRel } = await supabase
          .from('anime_relations')
          .upsert({
            anime_id: targetAnime.id,
            related_anime_id: sourceAnime.id,
            relation_type: reciprocalType,
            title: sourceAnime.title,
            mal_id: sourceAnime.mal_id,
            poster_url: sourceAnime.poster_url,
            year: sourceAnime.year,
            format: (sourceAnime.type || 'tv').toUpperCase(),
            status: (sourceAnime.status || 'finished').toUpperCase(),
          }, { onConflict: 'anime_id,related_anime_id,relation_type' })
          .select()
          .single();

        reciprocalRel = recRel;
      }

      return {
        success: true,
        relation: newRel,
        reciprocalRelation: reciprocalRel,
        message: 'Relation successfully created.',
      };
    } catch (err) {
      console.error('❌ Error in createManualRelation:', err);
      return { success: false, error: err.message };
    }
  }

  /**
   * Delete relation by ID (with optional reciprocal deletion)
   */
  static async deleteRelation(relationId, deleteReciprocal = true) {
    try {
      const { data: rel } = await supabase
        .from('anime_relations')
        .select('*')
        .eq('id', relationId)
        .single();

      if (!rel) {
        return { success: false, error: 'Relation not found' };
      }

      const { error: delErr } = await supabase
        .from('anime_relations')
        .delete()
        .eq('id', relationId);

      if (delErr) throw delErr;

      let deletedReciprocal = false;
      if (deleteReciprocal && this.isUUID(rel.related_anime_id)) {
        // Delete matching reverse link
        const reciprocalType = RECIPROCAL_MAP[rel.relation_type];
        let query = supabase
          .from('anime_relations')
          .delete()
          .eq('anime_id', rel.related_anime_id)
          .eq('related_anime_id', rel.anime_id);

        if (reciprocalType) {
          query = query.eq('relation_type', reciprocalType);
        }

        const { error: recDelErr } = await query;
        if (!recDelErr) deletedReciprocal = true;
      }

      return {
        success: true,
        deletedReciprocal,
        message: 'Relation deleted successfully.',
      };
    } catch (err) {
      console.error('❌ Error in deleteRelation:', err);
      return { success: false, error: err.message };
    }
  }

  /**
   * Get full relation tree and details for a single anime
   */
  static async getAnimeRelationsTree(animeId) {
    try {
      // 1. Fetch current anime
      const { data: currentAnime, error: aErr } = await supabase
        .from('anime')
        .select('id, title, title_english, title_japanese, poster_url, year, type, status, mal_id, total_episodes, rating')
        .eq('id', animeId)
        .single();

      if (aErr || !currentAnime) {
        return { success: false, error: 'Anime not found' };
      }

      // 2. Fetch all relations where anime_id = animeId
      const { data: outgoing, error: oErr } = await supabase
        .from('anime_relations')
        .select('*')
        .eq('anime_id', animeId)
        .order('created_at', { ascending: false });

      if (oErr) throw oErr;

      // 3. Fetch all relations where related_anime_id = animeId
      const { data: incoming, error: iErr } = await supabase
        .from('anime_relations')
        .select('*, source:anime!anime_relations_anime_id_fkey(id, title, poster_url, year, type, status)')
        .eq('related_anime_id', animeId);

      // 4. Resolve targets of outgoing relations
      const outgoingTargetUuids = outgoing.filter(r => this.isUUID(r.related_anime_id)).map(r => r.related_anime_id);
      const outgoingTargetMalIds = outgoing.filter(r => r.mal_id).map(r => Number(r.mal_id));

      let matchedAnime = [];
      if (outgoingTargetUuids.length > 0 || outgoingTargetMalIds.length > 0) {
        let q = supabase.from('anime').select('id, title, title_english, poster_url, year, type, status, mal_id, rating, total_episodes');
        const filters = [];
        if (outgoingTargetUuids.length > 0) filters.push(`id.in.(${outgoingTargetUuids.join(',')})`);
        if (outgoingTargetMalIds.length > 0) filters.push(`mal_id.in.(${outgoingTargetMalIds.join(',')})`);
        q = q.or(filters.join(','));
        const { data: mData } = await q;
        matchedAnime = mData || [];
      }

      const localByUuid = new Map(matchedAnime.map(a => [a.id, a]));
      const localByMal = new Map(matchedAnime.filter(a => a.mal_id).map(a => [Number(a.mal_id), a]));

      const enrichedOutgoing = outgoing.map(r => {
        let localTarget = null;
        if (this.isUUID(r.related_anime_id) && localByUuid.has(r.related_anime_id)) {
          localTarget = localByUuid.get(r.related_anime_id);
        } else if (r.mal_id && localByMal.has(Number(r.mal_id))) {
          localTarget = localByMal.get(Number(r.mal_id));
        }

        return {
          id: r.id,
          relationType: r.relation_type,
          isLocal: !!localTarget,
          target: {
            id: localTarget ? localTarget.id : r.related_anime_id,
            title: localTarget ? localTarget.title : (r.title || 'Related Media'),
            posterUrl: localTarget ? localTarget.poster_url : r.poster_url,
            year: localTarget ? localTarget.year : r.year,
            format: localTarget ? (localTarget.type || 'TV').toUpperCase() : (r.format || 'OTHER'),
            status: localTarget ? localTarget.status : r.status,
            malId: localTarget ? localTarget.mal_id : r.mal_id,
            rating: localTarget ? localTarget.rating : null,
            totalEpisodes: localTarget ? localTarget.total_episodes : r.episodes,
          },
          createdAt: r.created_at,
        };
      });

      const enrichedIncoming = (incoming || []).map(r => ({
        id: r.id,
        relationType: r.relation_type,
        source: r.source || { id: r.anime_id, title: 'Unknown' },
        createdAt: r.created_at,
      }));

      return {
        success: true,
        anime: currentAnime,
        outgoing: enrichedOutgoing,
        incoming: enrichedIncoming,
        totalRelations: enrichedOutgoing.length,
      };
    } catch (err) {
      console.error('❌ Error in getAnimeRelationsTree:', err);
      return { success: false, error: err.message };
    }
  }
}
