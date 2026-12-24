import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';

export interface ScraperStatusEntry {
  status: 'idle' | 'scraping' | 'success' | 'error';
  message?: string;
}

export interface ScraperStoreState {
  scrapingStatus: Record<string, ScraperStatusEntry>;
  scrapingAllAnimeId: string | null;
  scrapeAllProgressMsg: string;
}

export interface ScraperStoreActions {
  setEpisodeStatus: (episodeId: string, entry: ScraperStatusEntry) => void;
  setScrapingStatusMap: (map: Record<string, ScraperStatusEntry>) => void;
  setScrapingAll: (animeId: string | null, progressMsg?: string) => void;
  clearScrapeState: () => void;
}

export type ScraperStore = ScraperStoreState & ScraperStoreActions;

export const useScraperStore = create<ScraperStore>()(
  persist(
    (set) => ({
      scrapingStatus: {},
      scrapingAllAnimeId: null,
      scrapeAllProgressMsg: '',

      setEpisodeStatus: (episodeId, entry) =>
        set((state) => ({
          scrapingStatus: {
            ...state.scrapingStatus,
            [episodeId]: entry,
          },
        })),

      setScrapingStatusMap: (map) => set({ scrapingStatus: map }),

      setScrapingAll: (animeId, progressMsg = '') =>
        set({
          scrapingAllAnimeId: animeId,
          scrapeAllProgressMsg: progressMsg,
        }),

      clearScrapeState: () =>
        set({
          scrapingStatus: {},
          scrapingAllAnimeId: null,
          scrapeAllProgressMsg: '',
        }),
    }),
    {
      name: 'maintenance:scraperStore',
      storage: createJSONStorage(() => localStorage),
      // In-flight locks must NEVER be persisted to localStorage across browser sessions.
      // Browser workers and JS execution contexts terminate on reload or tab close,
      // so persisting in-flight scraping locks leads to permanent disabled button deadlocks.
      partialize: (state) => ({
        scrapingStatus: Object.fromEntries(
          Object.entries(state.scrapingStatus || {}).filter(
            ([_, v]) => v?.status === 'success' || v?.status === 'error'
          )
        ),
      }),
      // Automatically reset in-flight flags on rehydration since previous browser workers no longer exist
      onRehydrateStorage: () => (state) => {
        if (!state) return;
        state.scrapingAllAnimeId = null;
        state.scrapeAllProgressMsg = '';
        if (state.scrapingStatus) {
          for (const key in state.scrapingStatus) {
            if (state.scrapingStatus[key]?.status === 'scraping') {
              state.scrapingStatus[key] = { status: 'idle' };
            }
          }
        }
      },
    }
  )
);
