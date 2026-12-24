import { supabase } from '../config/supabase.js';
import { enqueue } from '../services/queue.js';
import { cacheInvalidateAnime } from '../services/cache.js';
import stateManager from '../services/state-manager.js';
import { getScraperConfigs } from '../utils/scraper-config.js';

import { AnimeSugeScraperService } from './animesuge.js';
import { ReAnimeScraperService } from './reanime.js';
import { SanjiAnimeScraperService } from './sanjianime.js';
import { CinevoScraperService } from './cinevo.js';
import { NineAnimeScraperService } from './nineanime.js';
import { scrapeAndSaveEpisode, mergeVideoServers } from './manager.js';

/**
 * Adapter map for registered providers
 */
const PROVIDER_METADATA = {
  animesuge: {
    id: 'animesuge',
    name: 'AnimeSuge',
    baseUrl: 'https://animesuge.cz',
    cacheKey: 'animesuge_watch',
    scrape: (target, ep, opts) => AnimeSugeScraperService.scrapeAnimeEpisode(target, ep, opts),
  },
  reanime: {
    id: 'reanime',
    name: 'Re:ANIME',
    baseUrl: 'https://reanime.to',
    cacheKey: 'reanime_watch',
    scrape: (target, ep, opts) => ReAnimeScraperService.scrapeAnimeEpisode(target, ep, opts),
  },
  sanjianime: {
    id: 'sanjianime',
    name: 'SanjiAnime',
    baseUrl: 'https://sanjianime.to',
    cacheKey: 'sanjianime_watch',
    scrape: (target, ep, opts) => SanjiAnimeScraperService.scrapeAnimeEpisode(target, ep, opts),
  },
  cinevo: {
    id: 'cinevo',
    name: 'Cinevo',
    baseUrl: 'https://cinevo.us',
    cacheKey: 'cinevo_watch',
    scrape: (target, ep, opts) => CinevoScraperService.scrapeAnimeEpisode(target, ep, opts),
  },
  nineanime: {
    id: 'nineanime',
    name: '9Anime',
    baseUrl: 'https://9anime.org.lv',
    cacheKey: 'nineanime_watch',
    scrape: (target, ep, opts) => NineAnimeScraperService.scrapeAnimeEpisode(target, ep, opts),
  },
};

export class ScraperRegistry {
  /**
   * Returns list of providers with active status and cooldown metadata
   */
  static async getProviders() {
    const configs = await getScraperConfigs();
    const configMap = new Map(configs.map((c) => [c.id, c]));

    const providers = [];
    for (const [id, meta] of Object.entries(PROVIDER_METADATA)) {
      const cfg = configMap.get(id) || { enabled: true, priority: 50 };
      const cooldown = await stateManager.isCoolingDown(id);

      providers.push({
        id: meta.id,
        name: meta.name,
        baseUrl: meta.baseUrl,
        enabled: cfg.enabled,
        priority: cfg.priority || 50,
        coolingDown: cooldown.coolingDown,
        cooldownRemainingMs: cooldown.resetInMs || 0,
      });
    }

    // Sort by configured priority (lower number = higher priority)
    providers.sort((a, b) => a.priority - b.priority);
    return providers;
  }

  /**
   * Scrapes an episode using either a targeted provider or the auto-cascade pipeline.
   * Standardizes database updates, video server merging, and cache invalidation.
   */
  static async scrapeEpisode({
    providerId = 'auto',
    animeId,
    animeTitle,
    targetUrl,
    episodeNumber = 1,
    options = {},
  }) {
    const epNum = parseInt(episodeNumber, 10) || 1;

    // ── Auto-Cascade Multi-Source Mode ──────────────────────────────────────
    if (providerId === 'auto' || providerId === 'cascade' || !providerId) {
      if (!animeId) {
        throw new Error('animeId is required for auto-cascade multi-source scraping');
      }

      // Fetch anime record to pass to manager pipeline
      let animeRecord = null;
      try {
        const { data } = await supabase
          .from('anime')
          .select('id, title, scraper_urls, total_episodes')
          .eq('id', animeId)
          .single();
        animeRecord = data;
      } catch (err) {
        throw new Error(`Failed to load anime record: ${err.message}`);
      }

      if (!animeRecord) {
        throw new Error(`Anime not found in database for ID: ${animeId}`);
      }

      if (animeTitle && !animeRecord.title) {
        animeRecord.title = animeTitle;
      }

      console.log(`⚡ [ScraperRegistry] Running Auto-Cascade Multi-Source Pipeline for "${animeRecord.title}" EP ${epNum}`);
      const pipelineResult = await scrapeAndSaveEpisode(animeRecord, epNum);

      // Query the updated episode to return the merged stream data
      const { data: updatedEp } = await supabase
        .from('episodes')
        .select('*')
        .eq('anime_id', animeId)
        .eq('episode_number', epNum)
        .maybeSingle();

      return {
        success: pipelineResult?.success ?? !!updatedEp,
        provider: 'auto-cascade',
        episodeNumber: epNum,
        streamUrl: updatedEp?.video_url || null,
        servers: updatedEp?.video_servers || [],
        episodeData: updatedEp,
        details: pipelineResult,
      };
    }

    // ── Targeted Single-Provider Mode ───────────────────────────────────────
    const provider = PROVIDER_METADATA[providerId];
    if (!provider) {
      throw new Error(`Unknown scraper provider: "${providerId}". Available: ${Object.keys(PROVIDER_METADATA).join(', ')}`);
    }

    const resolvedInput = targetUrl || animeTitle;
    if (!resolvedInput) {
      throw new Error('Missing input URL or animeTitle for scraping');
    }

    let inputUrl = resolvedInput;

    // Check if we have a cached base watch URL in anime.scraper_urls
    if (animeId && !/^https?:\/\//i.test(resolvedInput)) {
      try {
        const { data: animeRow } = await supabase
          .from('anime')
          .select('scraper_urls')
          .eq('id', animeId)
          .single();
        const cached = animeRow?.scraper_urls?.[provider.cacheKey];
        if (cached) {
          console.log(`⚡ [ScraperRegistry] Cache HIT for ${provider.name} [${provider.cacheKey}]: ${cached}`);
          inputUrl = cached;
        }
      } catch (e) {
        console.warn(`⚠️ [ScraperRegistry] Cache read failed for ${provider.name}:`, e.message);
      }
    }

    console.log(`🎬 [ScraperRegistry] Dispatching to ${provider.name} for "${inputUrl}" (EP ${epNum})`);

    // Run scraper via priority queue
    const scrapeResult = await enqueue(
      () =>
        provider.scrape(inputUrl, epNum, {
          timeout: options.timeout || 45000,
          retries: options.retries || 2,
          dbAnimeId: animeId,
          ...options,
        }),
      'high'
    );

    if (!scrapeResult || !scrapeResult.success) {
      return {
        success: false,
        provider: provider.id,
        episodeNumber: epNum,
        error: scrapeResult?.error || `${provider.name} returned unsuccessful scrape result`,
      };
    }

    // Cache watch URL if found and animeId provided
    if (scrapeResult.watchUrl && animeId) {
      try {
        const watchBase = new URL(scrapeResult.watchUrl);
        watchBase.searchParams.delete('ep');
        watchBase.searchParams.delete('season');
        watchBase.searchParams.delete('lang');
        const cleanBaseUrl = watchBase.toString().replace(/\/(ep|episode)-\d+\/?$/i, '');

        const { data: existingAnime } = await supabase
          .from('anime')
          .select('scraper_urls')
          .eq('id', animeId)
          .single();

        const currentCache = existingAnime?.scraper_urls || {};
        if (currentCache[provider.cacheKey] !== cleanBaseUrl) {
          const mergedCache = { ...currentCache, [provider.cacheKey]: cleanBaseUrl };
          await supabase.from('anime').update({ scraper_urls: mergedCache }).eq('id', animeId);
          console.log(`💾 [ScraperRegistry] Cached watch URL for ${provider.name}: ${cleanBaseUrl}`);
        }
      } catch (e) {
        console.warn(`⚠️ [ScraperRegistry] Failed to cache watch URL:`, e.message);
      }
    }

    // Normalize found servers into uniform list
    const incomingServers = [];
    const mainStreamUrl = scrapeResult.streamUrl || scrapeResult.episodeData?.streamUrl;
    const defaultLang = options.lang || scrapeResult.episodeData?.lang || 'sub';

    if (Array.isArray(scrapeResult.episodeData?.sources)) {
      for (const s of scrapeResult.episodeData.sources) {
        if (s.iframeUrl || s.url) {
          incomingServers.push({
            name: s.label || s.name || `${provider.name} Server`,
            url: s.iframeUrl || s.url,
            lang: s.lang || defaultLang,
          });
        }
      }
    }

    if (incomingServers.length === 0 && mainStreamUrl) {
      incomingServers.push({
        name: `${provider.name} Primary`,
        url: mainStreamUrl,
        lang: defaultLang,
      });
    }

    // Save or merge into Supabase if animeId is provided
    let savedEpisode = null;
    if (animeId && (mainStreamUrl || incomingServers.length > 0)) {
      try {
        const { data: existingEpisode } = await supabase
          .from('episodes')
          .select('id, title, video_url, video_servers')
          .eq('anime_id', animeId)
          .eq('episode_number', epNum)
          .maybeSingle();

        const mergedServers = mergeVideoServers(
          options.overwrite ? [] : existingEpisode?.video_servers || [],
          incomingServers
        );

        const episodePayload = {
          anime_id: animeId,
          episode_number: epNum,
          title: existingEpisode?.title || `Episode ${epNum}`,
          video_url: mainStreamUrl || mergedServers[0]?.url,
          video_servers: mergedServers,
          updated_at: new Date().toISOString(),
        };

        if (existingEpisode) {
          const { data, error } = await supabase
            .from('episodes')
            .update(episodePayload)
            .eq('id', existingEpisode.id)
            .select()
            .single();
          if (!error) savedEpisode = data;
        } else {
          episodePayload.created_at = new Date().toISOString();
          const { data, error } = await supabase
            .from('episodes')
            .insert(episodePayload)
            .select()
            .single();
          if (!error) savedEpisode = data;
        }

        // Invalidate frontend cache
        await cacheInvalidateAnime(animeId);
      } catch (err) {
        console.warn(`⚠️ [ScraperRegistry] Failed to save episode to DB:`, err.message);
      }
    }

    return {
      success: true,
      provider: provider.id,
      episodeNumber: epNum,
      watchUrl: scrapeResult.watchUrl,
      streamUrl: mainStreamUrl || incomingServers[0]?.url,
      servers: savedEpisode?.video_servers || incomingServers,
      episodeData: savedEpisode || scrapeResult.episodeData,
    };
  }
}

export default ScraperRegistry;
