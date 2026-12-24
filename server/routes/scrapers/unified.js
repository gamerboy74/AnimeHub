import express from 'express';
import { requireAdmin } from '../../middleware/auth.js';
import { ScraperRegistry } from '../../scrapers/registry.js';
import { supabase } from '../../config/supabase.js';

const router = express.Router();
router.use(requireAdmin);

/**
 * GET /api/scraper/providers
 * Returns all registered scrapers and their operational status
 */
router.get('/scraper/providers', async (req, res) => {
  try {
    const providers = await ScraperRegistry.getProviders();
    res.json({
      success: true,
      providers,
    });
  } catch (error) {
    console.error('❌ Failed to fetch scraper providers:', error);
    res.status(500).json({
      success: false,
      error: error.message || 'Failed to list scraper providers',
    });
  }
});

/**
 * POST /api/scraper/scrape
 * Unified single episode scrape endpoint (targeted provider OR auto-cascade)
 */
router.post('/scraper/scrape', async (req, res) => {
  try {
    const {
      provider = 'auto',
      animeId,
      animeTitle,
      url,
      watchUrl,
      targetUrl,
      episodeNumber = 1,
      options = {},
    } = req.body;

    const resolvedTarget = targetUrl || url || watchUrl;
    const epNum = parseInt(episodeNumber, 10) || 1;

    if (!animeId && !animeTitle && !resolvedTarget) {
      return res.status(400).json({
        success: false,
        error: 'Missing required parameters: animeId, animeTitle, or targetUrl',
      });
    }

    console.log(`🎬 [API] Unified Scrape Request: provider=${provider}, anime="${animeTitle || animeId}", EP ${epNum}`);

    const result = await ScraperRegistry.scrapeEpisode({
      providerId: provider,
      animeId,
      animeTitle,
      targetUrl: resolvedTarget,
      episodeNumber: epNum,
      options,
    });

    res.json(result);
  } catch (error) {
    console.error('❌ [API] Unified scrape error:', error);
    res.status(500).json({
      success: false,
      error: error.message || 'Scraping operation failed',
    });
  }
});

/**
 * POST /api/scraper/batch-stream
 * SSE streaming endpoint for batch scraping an episode range across any provider or auto-cascade
 */
router.post('/scraper/batch-stream', async (req, res) => {
  const {
    provider = 'auto',
    animeId,
    animeTitle,
    episodes = [],
    options = {},
  } = req.body;

  if (!animeId && !animeTitle) {
    return res.status(400).json({
      success: false,
      error: 'Missing animeId or animeTitle for batch scraping',
    });
  }

  const episodeNumbers = Array.isArray(episodes) ? episodes.map(Number).filter(n => !isNaN(n)) : [];
  if (episodeNumbers.length === 0) {
    return res.status(400).json({
      success: false,
      error: 'episodes array must contain at least one valid episode number',
    });
  }

  // Set SSE Headers
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache, no-transform',
    'Connection': 'keep-alive',
    'X-Accel-Buffering': 'no',
  });

  let isAborted = false;
  const heartbeat = setInterval(() => {
    try {
      res.write(': keep-alive\n\n');
      if (typeof res.flush === 'function') {
        res.flush();
      }
    } catch (_) {}
  }, 12000);

  req.on('close', () => {
    isAborted = true;
    clearInterval(heartbeat);
  });

  const sendEvent = (event, data) => {
    if (isAborted) return;
    try {
      res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
      if (typeof res.flush === 'function') {
        res.flush();
      }
    } catch (_) {}
  };

  sendEvent('connected', {
    message: `Connected to Unified Batch Scraper. Mode: ${provider}. Target: ${episodeNumbers.length} episodes.`,
    totalEpisodes: episodeNumbers.length,
    episodes: episodeNumbers,
  });

  let successCount = 0;
  let errorCount = 0;
  const results = [];

  try {
    for (let i = 0; i < episodeNumbers.length; i++) {
      if (isAborted) {
        console.log('🛑 Client disconnected from Unified Batch Scraper');
        break;
      }

      const epNum = episodeNumbers[i];
      const progressPercent = Math.round(((i) / episodeNumbers.length) * 100);

      sendEvent('progress', {
        current: i + 1,
        total: episodeNumbers.length,
        episodeNumber: epNum,
        status: 'scraping',
        percentage: progressPercent,
        message: `Scraping Episode ${epNum} via ${provider === 'auto' ? 'Auto-Cascade' : provider}...`,
      });

      try {
        const result = await ScraperRegistry.scrapeEpisode({
          providerId: provider,
          animeId,
          animeTitle,
          episodeNumber: epNum,
          options,
        });

        if (result && result.success) {
          successCount++;
          results.push(result);

          sendEvent('episode_done', {
            episodeNumber: epNum,
            status: 'success',
            provider: result.provider,
            streamUrl: result.streamUrl,
            serverCount: result.servers?.length || 0,
            servers: result.servers || [],
            message: `✅ Episode ${epNum} scraped successfully (${result.servers?.length || 1} server(s)).`,
          });
        } else {
          errorCount++;
          sendEvent('episode_done', {
            episodeNumber: epNum,
            status: 'error',
            error: result?.error || 'Scrape did not return playable stream',
            message: `❌ Episode ${epNum} failed: ${result?.error || 'No stream found'}`,
          });
        }
      } catch (epError) {
        errorCount++;
        sendEvent('episode_done', {
          episodeNumber: epNum,
          status: 'error',
          error: epError.message,
          message: `❌ Episode ${epNum} error: ${epError.message}`,
        });
      }

      // Small respectful delay between episodes to avoid rate-limiting
      const delayMs = options.delay || (provider === 'auto' ? 1200 : 800);
      if (i < episodeNumbers.length - 1 && delayMs > 0 && !isAborted) {
        await new Promise((r) => setTimeout(r, delayMs));
      }
    }

    if (!isAborted) {
      sendEvent('complete', {
        success: true,
        summary: {
          totalEpisodes: episodeNumbers.length,
          successCount,
          errorCount,
          successRate: episodeNumbers.length > 0 ? (successCount / episodeNumbers.length) * 100 : 0,
        },
        message: `🏁 Batch scraping complete. ${successCount}/${episodeNumbers.length} episodes succeeded.`,
      });
    }
  } catch (fatalError) {
    if (!isAborted) {
      sendEvent('fatal_error', {
        error: fatalError.message || 'Fatal error during batch scrape',
      });
    }
  } finally {
    clearInterval(heartbeat);
    try {
      res.end();
    } catch (_) {}
  }
});

export default router;
