import { apiClient, apiFetchRaw } from '../../utils/api/client';

export interface ScraperProviderInfo {
  id: string;
  name: string;
  baseUrl: string;
  enabled: boolean;
  priority: number;
  coolingDown: boolean;
  cooldownRemainingMs: number;
}

export interface VideoServer {
  name: string;
  url: string;
  lang: string;
}

export interface ScrapeEpisodeResult {
  success: boolean;
  provider: string;
  episodeNumber: number;
  streamUrl?: string;
  servers?: VideoServer[];
  episodeData?: any;
  error?: string;
}

export interface BatchProgressPayload {
  current: number;
  total: number;
  episodeNumber: number;
  status: 'scraping' | 'pending' | 'success' | 'error';
  percentage: number;
  message: string;
}

export interface BatchEpisodeDonePayload {
  episodeNumber: number;
  status: 'success' | 'error';
  provider?: string;
  streamUrl?: string;
  serverCount?: number;
  servers?: VideoServer[];
  error?: string;
  message: string;
}

export interface BatchSummaryPayload {
  totalEpisodes: number;
  successCount: number;
  errorCount: number;
  successRate: number;
}

export class UnifiedScraperService {
  /**
   * Fetches all registered scraper providers and their operational states
   */
  static async getProviders(): Promise<ScraperProviderInfo[]> {
    try {
      const res = await apiClient.get<{ success: boolean; providers: ScraperProviderInfo[] }>('/api/scraper/providers');
      return res.providers || [];
    } catch (err) {
      console.warn('⚠️ Failed to load scraper providers:', err);
      // Fallback default list if API fails
      return [
        { id: 'animesuge', name: 'AnimeSuge', baseUrl: 'https://animesuge.cz', enabled: true, priority: 1, coolingDown: false, cooldownRemainingMs: 0 },
        { id: 'reanime', name: 'Re:ANIME', baseUrl: 'https://reanime.to', enabled: true, priority: 2, coolingDown: false, cooldownRemainingMs: 0 },
        { id: 'sanjianime', name: 'SanjiAnime', baseUrl: 'https://sanjianime.to', enabled: true, priority: 3, coolingDown: false, cooldownRemainingMs: 0 },
        { id: 'cinevo', name: 'Cinevo', baseUrl: 'https://cinevo.us', enabled: true, priority: 4, coolingDown: false, cooldownRemainingMs: 0 },
        { id: 'nineanime', name: '9Anime', baseUrl: 'https://9anime.org.lv', enabled: true, priority: 5, coolingDown: false, cooldownRemainingMs: 0 },
      ];
    }
  }

  /**
   * Scrapes a single episode via targeted provider OR auto-cascade pipeline
   */
  static async scrapeSingleEpisode(params: {
    provider?: string;
    animeId?: string;
    animeTitle?: string;
    targetUrl?: string;
    episodeNumber?: number;
    options?: {
      overwrite?: boolean;
      lang?: string;
      timeout?: number;
    };
  }): Promise<ScrapeEpisodeResult> {
    return await apiClient.post<ScrapeEpisodeResult>('/api/scraper/scrape', {
      provider: params.provider || 'auto',
      animeId: params.animeId,
      animeTitle: params.animeTitle,
      targetUrl: params.targetUrl,
      episodeNumber: params.episodeNumber || 1,
      options: params.options || {},
    });
  }

  /**
   * Executes a batch scrape stream with live SSE updates
   */
  static async batchScrapeStream(
    params: {
      provider?: string;
      animeId: string;
      animeTitle: string;
      episodes: number[];
      options?: {
        overwrite?: boolean;
        lang?: string;
        delay?: number;
      };
    },
    callbacks: {
      onConnected?: (data: { totalEpisodes: number; episodes: number[] }) => void;
      onProgress?: (progress: BatchProgressPayload) => void;
      onEpisodeDone?: (doneData: BatchEpisodeDonePayload) => void;
      onComplete?: (summary: BatchSummaryPayload) => void;
      onError?: (error: string) => void;
      onLog?: (log: string) => void;
    },
    signal?: AbortSignal
  ): Promise<void> {
    const response = await apiFetchRaw('/api/scraper/batch-stream', {
      method: 'POST',
      body: JSON.stringify(params),
      signal,
    });

    if (!response.ok) {
      const errText = await response.text().catch(() => 'Connection failed');
      throw new Error(`Batch stream connection failed (${response.status}): ${errText}`);
    }

    if (!response.body) {
      throw new Error('Response body is null, SSE streaming unsupported by browser');
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder('utf-8');
    let buffer = '';

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });
      const blocks = buffer.split('\n\n');
      buffer = blocks.pop() || '';

      for (const block of blocks) {
        if (!block.trim()) continue;

        let eventType = 'message';
        let eventDataRaw = '';

        const lines = block.split('\n');
        for (const line of lines) {
          if (line.startsWith('event: ')) {
            eventType = line.slice(7).trim();
          } else if (line.startsWith('data: ')) {
            eventDataRaw += line.slice(6);
          }
        }

        if (!eventDataRaw) continue;

        let parsedData: any = null;
        try {
          parsedData = JSON.parse(eventDataRaw);
        } catch (_) {
          parsedData = { message: eventDataRaw };
        }

        if (parsedData?.message && callbacks.onLog) {
          callbacks.onLog(parsedData.message);
        }

        switch (eventType) {
          case 'connected':
            callbacks.onConnected?.(parsedData);
            break;
          case 'progress':
            callbacks.onProgress?.(parsedData);
            break;
          case 'episode_done':
            callbacks.onEpisodeDone?.(parsedData);
            break;
          case 'complete':
            callbacks.onComplete?.(parsedData.summary || parsedData);
            break;
          case 'fatal_error':
            callbacks.onError?.(parsedData.error || 'Fatal batch error');
            break;
        }
      }
    }
  }
}
