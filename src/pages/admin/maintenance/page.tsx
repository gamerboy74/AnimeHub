import { useState, useEffect, useRef } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { useSearchParams, useLocation, useNavigate } from 'react-router-dom';
import { supabase } from '../../../lib/database/supabase';
import { SparkleLoadingSpinner } from '../../../components/base/LoadingSpinner';
import { apiClient } from '../../../utils/api/client';
import { UnifiedScraperHub } from '../../../components/admin/UnifiedScraperHub';
import AnimeRelationsTool from './components/AnimeRelationsTool';
import AnimeGenresTool from './components/AnimeGenresTool';
import { useScraperStore, type ScraperStatusEntry } from '../../../stores/scraperStore';

interface EpisodeServer {
  name: string;
  url: string;
  lang: string;
}

interface Episode {
  id: string;
  episode_number: number;
  title: string;
  video_url: string | null;
  video_servers: EpisodeServer[] | null;
  air_date?: string | null;
  anime_id: string;
  anime: {
    id: string;
    title: string;
    title_english: string | null;
    poster_url: string | null;
    status: string;
    scraper_urls?: Record<string, any> | null;
  } | null;
}

export default function AdminMaintenance() {
  const [searchParams] = useSearchParams();
  const location = useLocation();
  const navigate = useNavigate();
  const activeToolTab: 'episodes' | 'relations' | 'genres' =
    searchParams.get('tab') === 'genres' || location.pathname.endsWith('/genres')
      ? 'genres'
      : searchParams.get('tab') === 'relations' || location.pathname.endsWith('/relations')
      ? 'relations'
      : 'episodes';

  const handleToolTabChange = (tab: 'episodes' | 'relations' | 'genres') => {
    if (tab === 'genres') {
      navigate('/admin/maintenance?tab=genres');
    } else if (tab === 'relations') {
      navigate('/admin/maintenance?tab=relations');
    } else {
      navigate('/admin/maintenance');
    }
  };

  // Map of per-episode AbortControllers so each in-flight scrape can be independently
  // cancelled without affecting other episodes. Keyed by episode ID.
  const abortControllersRef = useRef<Map<string, AbortController>>(new Map());
  // Cancellation flag to halt concurrent batch loops on demand
  const cancelBatchRef = useRef<boolean>(false);

  const [scanning, setScanning] = useState(false);
  const [scanResults, setScanResults] = useState<Episode[] | null>(null);
  // FIX #5: surface scan errors to the user instead of silently swallowing them
  const [scanError, setScanError] = useState<string | null>(null);

  // Stats summary
  const [stats, setStats] = useState({
    totalChecked: 0,
    totalIncomplete: 0,
    missingUrl: 0,
    missingServers: 0,
  });

  // Single source of truth for "bad URL" checks — handles null, empty, 'null', 'undefined', 'placeholder'
  const isBadUrl = (url: string | null | undefined): boolean =>
    !url || url.trim() === '' || url === 'null' || url === 'undefined' || url === 'placeholder';

  // Same for servers — checks for null, non-array, empty array, or servers where all URLs are bad/placeholder
  const isBadServers = (servers: EpisodeServer[] | null | undefined): boolean =>
    !servers ||
    !Array.isArray(servers) ||
    servers.length === 0 ||
    servers.every(s => !s.url || s.url.trim() === '' || s.url === 'null' || s.url === 'undefined' || s.url === 'placeholder');

  // Helper to determine if an episode has an explicit air_date strictly in the future
  const isFutureAirDate = (ep: Episode): boolean => {
    const airDateStr = ep.air_date && ep.air_date !== 'null' ? ep.air_date.trim() : null;
    if (airDateStr) {
      const airDate = new Date(airDateStr);
      if (!isNaN(airDate.getTime())) {
        return airDate > new Date();
      }
    }
    return false;
  };

  // Filters & Sorting state
  const [searchTerm, setSearchTerm] = useState('');
  const [filterType, setFilterType] = useState<'all' | 'missing_url' | 'missing_servers' | 'both_missing'>('all');
  const [filterStatus, setFilterStatus] = useState<'all' | 'ongoing' | 'completed'>('all');
  const [sortBy, setSortBy] = useState<'problems_desc' | 'ep_asc' | 'ep_desc'>('problems_desc');
  const [onlyLessServers, setOnlyLessServers] = useState(false);
  const [hideFutureAired, setHideFutureAired] = useState(false);
  const [expandedAnime, setExpandedAnime] = useState<string | null>(null);

  // Scraper Hub Modal State
  const [showScraperHub, setShowScraperHub] = useState(false);
  const [selectedAnimeForScraperHub, setSelectedAnimeForScraperHub] = useState<{
    id: string;
    title: string;
    total_episodes: number;
    status: string;
    poster_url?: string;
  } | null>(null);

  const handleOpenScraperHub = (anime: { id: string; title: string; total_episodes?: number; status?: string; poster_url?: string | null }) => {
    setSelectedAnimeForScraperHub({
      id: anime.id,
      title: anime.title,
      total_episodes: anime.total_episodes || 0,
      status: anime.status || 'ongoing',
      poster_url: anime.poster_url || undefined,
    });
    setShowScraperHub(true);
  };

  const handleCloseScraperHub = () => {
    setShowScraperHub(false);
    setSelectedAnimeForScraperHub(null);
    handleScanDatabase(false);
  };

  // Edit Modal State
  const [editingEpisode, setEditingEpisode] = useState<Episode | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editVideoUrl, setEditVideoUrl] = useState('');
  const [editServers, setEditServers] = useState<EpisodeServer[]>([]);
  const [savingEdit, setSavingEdit] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);

  // ─── Scraper live-status powered by Zustand with persistent session storage ───────────
  const scrapingStatus = useScraperStore((s) => s.scrapingStatus);
  const scrapingAllAnimeId = useScraperStore((s) => s.scrapingAllAnimeId);
  const scrapeAllProgressMsg = useScraperStore((s) => s.scrapeAllProgressMsg);
  const clearPersistedScrapeState = useScraperStore((s) => s.clearScrapeState);

  const setScrapingStatus = (
    updater:
      | Record<string, ScraperStatusEntry>
      | ((prev: Record<string, ScraperStatusEntry>) => Record<string, ScraperStatusEntry>)
  ) => {
    if (typeof updater === 'function') {
      useScraperStore.setState((state) => ({
        scrapingStatus: updater(state.scrapingStatus),
      }));
    } else {
      useScraperStore.setState({ scrapingStatus: updater });
    }
  };

  const setScrapingAllAnimeId = (
    val: string | null | ((prev: string | null) => string | null)
  ) => {
    useScraperStore.setState((state) => ({
      scrapingAllAnimeId: typeof val === 'function' ? val(state.scrapingAllAnimeId) : val,
    }));
  };

  const setScrapeAllProgressMsg = (
    val: string | ((prev: string) => string)
  ) => {
    useScraperStore.setState((state) => ({
      scrapeAllProgressMsg: typeof val === 'function' ? val(state.scrapeAllProgressMsg) : val,
    }));
  };

  useEffect(() => {
    // Safety check: ensure no deadlocks from previous browser sessions or interrupted scrapes.
    // If scrapingAllAnimeId was left populated, clear it immediately so buttons are never stuck greyed out.
    if (useScraperStore.getState().scrapingAllAnimeId) {
      useScraperStore.setState({
        scrapingAllAnimeId: null,
        scrapeAllProgressMsg: '',
      });
    }

    // Perform initial automatic scan on mount
    handleScanDatabase(false);

    return () => {
      // Abort in-flight scrape requests when leaving the page so we don't leave orphaned locks
      cancelBatchRef.current = true;
      abortControllersRef.current.forEach((c) => c.abort('Page unmounted'));
      abortControllersRef.current.clear();
      // Ensure in-flight batch scrape lock is unlocked if user leaves this view
      useScraperStore.setState({
        scrapingAllAnimeId: null,
        scrapeAllProgressMsg: '',
      });
    };
  }, []);


  const handleScanDatabase = async (clearState = true) => {
    try {
      setScanning(true);
      setScanResults(null);
      setScanError(null);
      setExpandedAnime(null);
      // Only clear scraping badges on an explicit manual refresh so tab-switch
      // remounts don't wipe an in-progress scrape session.
      if (clearState) {
        clearPersistedScrapeState();
      }

      // Fetch stats count, incomplete episodes, and catalog anime list concurrently
      const [countResult, episodesResult, animeListResult] = await Promise.all([
        supabase
          .from('episodes')
          .select('*', { count: 'exact', head: true }),
        supabase
          .from('episodes')
          .select(`
            id,
            episode_number,
            title,
            video_url,
            video_servers,
            air_date,
            anime_id,
            anime:anime_id (
              id,
              title,
              title_english,
              poster_url,
              status,
              scraper_urls
            )
          `)
          .or('video_url.is.null,video_url.eq.,video_url.eq.null,video_servers.is.null,video_servers.eq.[]')
          .order('episode_number', { ascending: true })
          .limit(10000),
        supabase
          .from('anime')
          .select(`
            id,
            title,
            title_english,
            poster_url,
            status,
            type,
            total_episodes,
            scraper_urls,
            episodes (
              id
            )
          `)
          .limit(2000)
          .limit(1, { foreignTable: 'episodes' })
      ]);

      const { count: totalEpCount, error: countError } = countResult;
      let episodes = episodesResult.data;
      let error = episodesResult.error;
      const { data: animeList, error: animeError } = animeListResult;

      // Safe fallback if .or() query encountered a syntax error with jsonb empty array
      if (error) {
        console.warn('Incomplete episodes query retry with fallback filter:', error.message);
        const retryRes = await supabase
          .from('episodes')
          .select(`
            id,
            episode_number,
            title,
            video_url,
            video_servers,
            air_date,
            anime_id,
            anime:anime_id (
              id,
              title,
              title_english,
              poster_url,
              status,
              scraper_urls
            )
          `)
          .or('video_url.is.null,video_servers.is.null')
          .order('episode_number', { ascending: true })
          .limit(10000);
        if (!retryRes.error && retryRes.data) {
          episodes = retryRes.data;
          error = null;
        }
      }

      if (countError) throw countError;
      if (error) throw error;
      if (animeError) throw animeError;

      const typedEpisodes = (episodes || []) as unknown as Episode[];
      const missingEpisodeAnime = (animeList || []).filter((a: any) => !a.episodes || a.episodes.length === 0);

      // Construct virtual stubs for anime that have 0 episodes in database
      const virtualEpisodes: Episode[] = [];
      missingEpisodeAnime.forEach(a => {
        const epCount = Math.min(Math.max(a.total_episodes || 1, 1), 24);
        for (let epNum = 1; epNum <= epCount; epNum++) {
          virtualEpisodes.push({
            id: `virtual-${a.id}-${epNum}`,
            episode_number: epNum,
            title: `Episode ${epNum}`,
            video_url: null,
            video_servers: null,
            anime_id: a.id,
            anime: {
              id: a.id,
              title: a.title,
              title_english: a.title_english,
              poster_url: a.poster_url,
              status: a.status,
              scraper_urls: a.scraper_urls
            }
          });
        }
      });

      const combinedEpisodes = [...typedEpisodes, ...virtualEpisodes];

      // Keep all episodes that have broken video URL or empty/broken video servers
      const incomplete = combinedEpisodes.filter(ep => {
        return isBadUrl(ep.video_url) || isBadServers(ep.video_servers);
      });

      const missingUrlCount = incomplete.filter(ep => isBadUrl(ep.video_url)).length;
      const missingServersCount = incomplete.filter(ep => isBadServers(ep.video_servers)).length;

      setScanResults(incomplete);
      setStats({
        totalChecked: (totalEpCount || 0) + virtualEpisodes.length,
        totalIncomplete: incomplete.length,
        missingUrl: missingUrlCount,
        missingServers: missingServersCount
      });
    } catch (err) {
      console.error('Maintenance Scan failed:', err);
      // FIX #5: surface the error to the user
      setScanError(err instanceof Error ? err.message : 'Database scan failed. Please try again.');
    } finally {
      setScanning(false);
    }
  };

  // Filter and Sort results
  const getFilteredAndGroupedResults = () => {
    if (!scanResults) return [];

    let filtered = [...scanResults];

    // 1. Text search by anime title
    if (searchTerm.trim() !== '') {
      const q = searchTerm.toLowerCase();
      filtered = filtered.filter(ep => {
        const title = ep.anime?.title?.toLowerCase() || '';
        const engTitle = ep.anime?.title_english?.toLowerCase() || '';
        return title.includes(q) || engTitle.includes(q);
      });
    }

    // 2. Filter by issue type — FIX #12: use centralised helpers
    if (filterType === 'missing_url') {
      filtered = filtered.filter(ep => isBadUrl(ep.video_url));
    } else if (filterType === 'missing_servers') {
      filtered = filtered.filter(ep => isBadServers(ep.video_servers));
    } else if (filterType === 'both_missing') {
      filtered = filtered.filter(ep => isBadUrl(ep.video_url) && isBadServers(ep.video_servers));
    }

    // 3. Filter by anime release status
    if (filterStatus !== 'all') {
      filtered = filtered.filter(ep => ep.anime?.status?.toLowerCase() === filterStatus);
    }

    // 4. Filter by having less than 2 scraper / server URLs if active
    if (onlyLessServers) {
      filtered = filtered.filter(ep => {
        // Safe check for scraper URLs count (JSON/object or null)
        const scraperUrls = ep.anime?.scraper_urls;
        const scraperUrlsCount = scraperUrls && typeof scraperUrls === 'object' && !Array.isArray(scraperUrls)
          ? Object.keys(scraperUrls).length
          : 0;

        // Safe check for video servers count (JSONB array or null/empty)
        const serverUrlsCount = Array.isArray(ep.video_servers)
          ? ep.video_servers.length
          : 0;

        return scraperUrlsCount < 2 || serverUrlsCount < 2;
      });
    } else {
      // If the toggle is OFF, we ONLY show episodes that are actually broken (missing URL or servers)
      filtered = filtered.filter(ep => isBadUrl(ep.video_url) || isBadServers(ep.video_servers));
    }

    // 5. Filter out future unreleased episodes if toggle is active
    if (hideFutureAired) {
      filtered = filtered.filter(ep => !isFutureAirDate(ep));
    }

    // Group by Anime
    const groupedMap = new Map<string, {
      animeId: string;
      animeTitle: string;
      posterUrl: string | null;
      status: string;
      episodes: Episode[];
    }>();

    filtered.forEach(ep => {
      const animeId = ep.anime_id;
      const animeTitle = ep.anime?.title || 'Unknown Anime';
      const posterUrl = ep.anime?.poster_url || null;
      const status = ep.anime?.status || 'unknown';

      if (!groupedMap.has(animeId)) {
        groupedMap.set(animeId, { animeId, animeTitle, posterUrl, status, episodes: [] });
      }
      groupedMap.get(animeId)!.episodes.push(ep);
    });

    // Convert Map to Array
    let groupedList = Array.from(groupedMap.values());

    // Sort the list of anime groups
    if (sortBy === 'problems_desc') {
      groupedList.sort((a, b) => b.episodes.length - a.episodes.length);
    } else {
      groupedList.sort((a, b) => a.animeTitle.localeCompare(b.animeTitle));
    }

    // Sort episodes inside each group
    groupedList.forEach(group => {
      if (sortBy === 'ep_desc') {
        group.episodes.sort((a, b) => b.episode_number - a.episode_number);
      } else {
        // Default to ascending order (covers 'problems_desc' and 'ep_asc')
        group.episodes.sort((a, b) => a.episode_number - b.episode_number);
      }
    });

    return groupedList;
  };

  // Open Quick Edit Modal
  const openEditModal = (ep: Episode) => {
    setEditingEpisode(ep);
    setEditTitle(ep.title || '');
    setEditVideoUrl(ep.video_url || '');
    setEditServers(ep.video_servers || []);
    setEditError(null);
  };

  // Close Quick Edit Modal
  const closeEditModal = () => {
    setEditingEpisode(null);
    setEditServers([]);
    setEditError(null);
  };

  // Add Server slot in quick edit modal
  const addServerRow = () => {
    setEditServers([...editServers, { name: 'AnimeSuge Active', url: '', lang: 'sub' }]);
  };

  // Remove Server slot in quick edit modal
  const removeServerRow = (index: number) => {
    setEditServers(editServers.filter((_, idx) => idx !== index));
  };

  // Update server slot values in quick edit modal
  const handleServerChange = (index: number, key: keyof EpisodeServer, val: string) => {
    const updated = [...editServers];
    updated[index] = { ...updated[index], [key]: val };
    setEditServers(updated);
  };

  // Save quick edits to database
  const saveQuickEdit = async () => {
    if (!editingEpisode) return;
    try {
      setSavingEdit(true);
      setEditError(null);

      // Clean empty server fields
      const cleanServers = editServers.filter(s => s.name.trim() !== '' && s.url.trim() !== '');

      const payload = {
        title: editTitle.trim() || `${editingEpisode.anime?.title || 'Anime'} - Episode ${editingEpisode.episode_number}`,
        video_url: editVideoUrl.trim() || null,
        video_servers: cleanServers.length > 0 ? cleanServers : null,
      };

      let resultData;
      if (editingEpisode.id.startsWith('virtual-')) {
        // Insert new episode stub for virtual stub
        const insertPayload = {
          anime_id: editingEpisode.anime_id,
          episode_number: editingEpisode.episode_number,
          title: payload.title,
          video_url: payload.video_url,
          video_servers: payload.video_servers,
          duration: 1440,
          description: `Episode ${editingEpisode.episode_number} of ${editingEpisode.anime?.title}`,
          created_at: new Date().toISOString()
        };

        const { data, error } = await supabase
          .from('episodes')
          .insert(insertPayload)
          .select()
          .single();

        if (error) throw error;
        resultData = data;
      } else {
        // Update existing episode
        const { data, error } = await supabase
          .from('episodes')
          .update(payload)
          .eq('id', editingEpisode.id)
          .select()
          .single();

        if (error) throw error;
        resultData = data;
      }

      // Update local state lists in real-time
      const updatedEpisode = {
        ...editingEpisode,
        id: resultData.id, // Ensure real ID is used going forward
        title: resultData.title,
        video_url: resultData.video_url,
        video_servers: resultData.video_servers
      };

      const updateList = (list: Episode[]) =>
        list.map(ep => ep.id === editingEpisode.id || ep.id === resultData.id ? updatedEpisode : ep)
          .filter(ep => isBadUrl(ep.video_url) || isBadServers(ep.video_servers)); // FIX #12

      setScanResults(prev => prev ? updateList(prev) : null);

      // FIX #11: only decrement counters based on the pre-edit state of the episode,
      // not just whether the new payload is filled — prevents over-decrementing.
      setStats(prev => {
        const wasNoUrl = isBadUrl(editingEpisode.video_url);
        const wasNoServers = isBadServers(editingEpisode.video_servers);
        const isNowFixed = !isBadUrl(updatedEpisode.video_url) && !isBadServers(updatedEpisode.video_servers);
        return {
          ...prev,
          totalIncomplete: Math.max(0, prev.totalIncomplete - (isNowFixed ? 1 : 0)),
          missingUrl: Math.max(0, prev.missingUrl - (wasNoUrl && !isBadUrl(updatedEpisode.video_url) ? 1 : 0)),
          missingServers: Math.max(0, prev.missingServers - (wasNoServers && !isBadServers(updatedEpisode.video_servers) ? 1 : 0)),
        };
      });

      closeEditModal();
    } catch (err) {
      console.error('Failed to save manual episode edit:', err);
      setEditError(err instanceof Error ? err.message : 'Database update failed');
    } finally {
      setSavingEdit(false);
    }
  };

  // Trigger sequential multi-scraper live update for single episode
  const triggerAutoScrape = async (ep: Episode) => {
    const epId = ep.id;
    try {
      setScrapingStatus(prev => ({
        ...prev,
        [epId]: { status: 'scraping', message: 'Triggering sequential scrapers...' }
      }));

      // Create a dedicated AbortController for this episode so tab-switches can cancel
      // it without affecting any other in-flight scrape requests.
      const controller = new AbortController();
      abortControllersRef.current.set(epId, controller);
      
      // Auto-abort after 3 minutes to prevent sequential scraper from hanging forever
      const timeoutId = setTimeout(() => controller.abort('Timeout: Scrape took longer than 3 minutes'), 180000);

      let data: any;
      try {
        data = await apiClient.post('/api/admin/maintenance/scrape-sequential', {
          animeId: ep.anime_id,
          episodeNumber: ep.episode_number
        }, { signal: controller.signal });
      } finally {
        clearTimeout(timeoutId);
        // Always clean up the controller entry once the request settles
        abortControllersRef.current.delete(epId);
      }

      // BUG FIX #3: The server returns { success: true, skipped: true } when a scrape
      // is already active for this episode. The old code fell through to the error branch.
      if (data.skipped) {
        setScrapingStatus(prev => ({
          ...prev,
          [epId]: { status: 'scraping', message: 'Already scraping on server — waiting for result...' }
        }));
        return;
      }

      if (data.success && data.episode) {
        setScrapingStatus(prev => ({
          ...prev,
          [epId]: { status: 'success', message: data.message || 'Scraped successfully!' }
        }));

        // Merge saved data into state
        const updated = {
          ...ep,
          id: data.episode.id, // Update virtual ID to real database ID!
          title: data.episode.title,
          video_url: data.episode.video_url,
          video_servers: data.episode.video_servers
        };

        // FIX #1: only decrement totalIncomplete if the episode is FULLY fixed
        const wasNoUrl = isBadUrl(ep.video_url);
        const wasNoServers = isBadServers(ep.video_servers);
        const isNowFixed = !isBadUrl(updated.video_url) && !isBadServers(updated.video_servers);

        setStats(prev => ({
          ...prev,
          totalIncomplete: Math.max(0, prev.totalIncomplete - (isNowFixed ? 1 : 0)),
          missingUrl: Math.max(0, prev.missingUrl - (wasNoUrl && !isBadUrl(updated.video_url) ? 1 : 0)),
          missingServers: Math.max(0, prev.missingServers - (wasNoServers && !isBadServers(updated.video_servers) ? 1 : 0)),
        }));

        // FIX #8: brief success flash (1.2 s) before the card vanishes so the user
        // gets visual reward feedback instead of the card abruptly disappearing.
        await new Promise(r => setTimeout(r, 1200));

        const updateList = (list: Episode[]) =>
          list.map(item => item.id === epId ? updated : item)
            .filter(item => isBadUrl(item.video_url) || isBadServers(item.video_servers)); // FIX #12

        setScanResults(prev => prev ? updateList(prev) : null);

        // FIX #2: clean up scrapingStatus for the removed episode to prevent stale
        // status messages from reappearing if the same ep ID shows up after a re-scan.
        setScrapingStatus(prev => {
          const next = { ...prev };
          delete next[epId];
          // Also clean up the real ID in case a virtual -> real mapping happened
          if (data.episode.id !== epId) delete next[data.episode.id];
          return next;
        });

      } else {
        setScrapingStatus(prev => ({
          ...prev,
          [epId]: { status: 'error', message: data.message || data.error || 'Scraping returned no servers.' }
        }));
      }
    } catch (err) {
      const isAbort = (err as any)?.name === 'AbortError' || String((err as any)?.message).toLowerCase().includes('aborted');
      if (isAbort) {
        setScrapingStatus(prev => {
          const next = { ...prev };
          delete next[epId];
          return next;
        });
      } else {
        console.error('Sequential scrape request failed:', err);
        setScrapingStatus(prev => ({
          ...prev,
          [epId]: { status: 'error', message: err instanceof Error ? err.message : 'Connection error' }
        }));
      }
    }
  };

  // Run paced concurrent batch scrapes for all incomplete episodes under a specific anime
  const handleScrapeAllForAnime = async (animeId: string, episodesToScrape: Episode[]) => {
    try {
      cancelBatchRef.current = false;
      setScrapingAllAnimeId(animeId);
      setExpandedAnime(animeId);

      // Create a static copy to prevent looping issues during live state shifts
      const staticList = [...episodesToScrape].sort((a, b) => a.episode_number - b.episode_number);

      console.log(`🤖 Starting Concurrent Scrape All for Anime ID ${animeId} (${staticList.length} episodes)`);

      // Controlled concurrency pool (2 concurrent episodes) to balance server load & max speed
      const CONCURRENCY_LIMIT = 2;
      let completedCount = 0;
      let nextIndex = 0;
      const activeEpNumbers = new Set<number>();

      const updateProgress = () => {
        const activeList = Array.from(activeEpNumbers).sort((a, b) => a - b).join(', ');
        setScrapeAllProgressMsg(
          activeList
            ? `EP ${activeList} (${completedCount}/${staticList.length})`
            : `Completed (${completedCount}/${staticList.length})`
        );
      };

      const worker = async () => {
        while (nextIndex < staticList.length) {
          if (cancelBatchRef.current) break;
          const itemIndex = nextIndex++;
          const ep = staticList[itemIndex];
          activeEpNumbers.add(ep.episode_number);
          updateProgress();

          try {
            await triggerAutoScrape(ep);
          } catch (err) {
            console.warn(`⚠️ Batch worker error on EP ${ep.episode_number}:`, err);
          } finally {
            activeEpNumbers.delete(ep.episode_number);
            completedCount++;
            updateProgress();
          }

          if (cancelBatchRef.current) break;

          // Gentle 300ms breather before this worker grabs the next episode
          if (nextIndex < staticList.length) {
            await new Promise(r => setTimeout(r, 300));
          }
        }
      };

      const poolSize = Math.min(CONCURRENCY_LIMIT, staticList.length);
      const workers = [];
      for (let i = 0; i < poolSize; i++) {
        if (cancelBatchRef.current) break;
        // Stagger initial worker dispatch by 400ms to pace initial browser context creation
        if (i > 0) await new Promise(r => setTimeout(r, 400));
        workers.push(worker());
      }

      await Promise.all(workers);
    } catch (err) {
      console.error("Batch scrape execution failed:", err);
    } finally {
      setScrapingAllAnimeId(null);
      setScrapeAllProgressMsg('');
      cancelBatchRef.current = false;
    }
  };

  const groupedResults = getFilteredAndGroupedResults();

  return (
    <div className="relative min-h-screen bg-gradient-to-br from-slate-50 via-blue-50 to-indigo-50 text-slate-800 font-sans overflow-x-hidden pb-16">
      {/* Background Grid Pattern */}
      <div className="absolute inset-0 bg-[url('data:image/svg+xml,%3Csvg%20width%3D%2260%22%20height%3D%2260%22%20viewBox%3D%220%200%2060%2060%22%20xmlns%3D%22http%3A//www.w3.org/2000/svg%22%3E%3Cg%20fill%3D%22none%22%20fill-rule%3D%22evenodd%22%3E%3Cg%20fill%3D%22%239C92AC%22%20fill-opacity%3D%220.05%22%3E%3Ccircle%20cx%3D%2230%22%20cy%3D%2230%22%20r%3D%222%22/%3E%3C/g%3E%3C/g%3E%3C/svg%3E')] opacity-40 pointer-events-none"></div>

      {/* Ambient Glowing Orbs */}
      <div className="absolute top-[-10%] left-[-10%] w-[50%] h-[50%] rounded-full bg-gradient-to-br from-blue-400/20 to-purple-400/20 blur-[120px] pointer-events-none animate-pulse duration-[6000ms]"></div>
      <div className="absolute bottom-[-10%] right-[-10%] w-[45%] h-[45%] rounded-full bg-gradient-to-br from-indigo-400/15 to-rose-400/15 blur-[120px] pointer-events-none animate-pulse duration-[8000ms]"></div>

      <div className="relative z-10 container mx-auto px-4 py-8 max-w-7xl">
        {/* Page Title & Controls */}
        <div className="flex flex-col lg:flex-row justify-between items-start lg:items-center gap-6 mb-8 border-b border-slate-200/60 pb-6">
          <div>
            <div className="flex items-center gap-3.5 mb-2">
              <div className="w-12 h-12 bg-gradient-to-tr from-blue-600 via-indigo-600 to-indigo-700 rounded-2xl flex items-center justify-center shadow-lg shadow-indigo-500/20 hover:scale-105 transition-transform">
                <i className="ri-shield-flash-fill text-white text-2xl animate-pulse"></i>
              </div>
              <div>
                <h1 className="text-3xl sm:text-4xl font-black bg-gradient-to-r from-blue-600 via-indigo-600 to-purple-600 bg-clip-text text-transparent tracking-tight">
                  Integrity & Maintenance
                </h1>
                <p className="text-slate-500 text-xs font-mono tracking-widest uppercase mt-0.5">Database Diagnostic Panel</p>
              </div>
            </div>
            <p className="text-slate-500 text-sm max-w-2xl mt-1">
              Diagnose stream links, missing episode servers, and run automated scrapers.
            </p>
          </div>

          <div className="flex items-center gap-3">
            {scrapingAllAnimeId !== null && (
              <button
                type="button"
                onClick={() => {
                  cancelBatchRef.current = true;
                  abortControllersRef.current.forEach(c => c.abort('User stopped scrape'));
                  abortControllersRef.current.clear();
                  clearPersistedScrapeState();
                }}
                className="px-4 py-3.5 bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 rounded-2xl text-xs font-black transition-all flex items-center gap-2 shadow-sm hover:scale-105 active:scale-95"
                title="A scrape lock is currently active. Click to immediately release the lock and enable all Auto-Repair buttons."
              >
                <i className="ri-stop-circle-fill text-rose-600 text-base animate-pulse"></i>
                <span>Reset Scraper Lock</span>
              </button>
            )}

            {activeToolTab === 'episodes' && (
              <button
                onClick={() => handleScanDatabase(true)}
                disabled={scanning}
                className="px-6 py-3.5 bg-gradient-to-r from-blue-600 via-indigo-600 to-indigo-700 hover:from-blue-700 hover:to-indigo-800 text-white rounded-2xl text-sm font-extrabold transition-all duration-300 shadow-md hover:shadow-lg hover:shadow-blue-500/20 flex items-center gap-2.5 hover:-translate-y-0.5 active:translate-y-0 disabled:opacity-50"
              >
                {scanning ? (
                  <>
                    <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin"></div>
                    <span>Scanning catalog...</span>
                  </>
                ) : (
                  <>
                    <i className="ri-radar-line text-base animate-pulse"></i>
                    <span>Refresh Diagnostics</span>
                  </>
                )}
              </button>
            )}
          </div>
        </div>

        {/* Tool Navigation Switcher */}
        <div className="flex items-center gap-2 mb-8 p-1.5 bg-slate-200/50 backdrop-blur-md rounded-2xl border border-slate-300/80 w-fit max-w-full overflow-x-auto shadow-inner">
          <button
            type="button"
            onClick={() => handleToolTabChange('episodes')}
            className={`flex items-center gap-2.5 px-5 py-2.5 rounded-xl text-xs font-black transition-all ${
              activeToolTab === 'episodes'
                ? 'bg-white text-indigo-700 shadow-md shadow-slate-200/80 scale-[1.02]'
                : 'text-slate-600 hover:text-slate-900 hover:bg-white/50'
            }`}
          >
            <i className="ri-tv-line text-sm"></i>
            <span>Episodes & Streams Scraper</span>
          </button>
          <button
            type="button"
            onClick={() => handleToolTabChange('relations')}
            className={`flex items-center gap-2.5 px-5 py-2.5 rounded-xl text-xs font-black transition-all ${
              activeToolTab === 'relations'
                ? 'bg-gradient-to-r from-blue-600 to-indigo-600 text-white shadow-md shadow-indigo-500/20 scale-[1.02]'
                : 'text-slate-600 hover:text-slate-900 hover:bg-white/50'
            }`}
          >
            <i className="ri-node-tree text-sm"></i>
            <span>Anime Relations & Franchise Fixer</span>
            <span className={`px-2 py-0.5 rounded-md text-[10px] font-black uppercase tracking-wider ${activeToolTab === 'relations' ? 'bg-white/20 text-white' : 'bg-indigo-100 text-indigo-700'}`}>
              New Tool
            </span>
          </button>
          <button
            type="button"
            onClick={() => handleToolTabChange('genres')}
            className={`flex items-center gap-2.5 px-5 py-2.5 rounded-xl text-xs font-black transition-all ${
              activeToolTab === 'genres'
                ? 'bg-gradient-to-r from-emerald-600 to-teal-600 text-white shadow-md shadow-emerald-500/20 scale-[1.02]'
                : 'text-slate-600 hover:text-slate-900 hover:bg-white/50'
            }`}
          >
            <i className="ri-price-tag-3-line text-sm"></i>
            <span>Anime Genres & Tags Fixer</span>
            <span className={`px-2 py-0.5 rounded-md text-[10px] font-black uppercase tracking-wider ${activeToolTab === 'genres' ? 'bg-white/20 text-white' : 'bg-emerald-100 text-emerald-800'}`}>
              New Tool
            </span>
          </button>
        </div>

        {activeToolTab === 'genres' ? (
          <AnimeGenresTool />
        ) : activeToolTab === 'relations' ? (
          <AnimeRelationsTool />
        ) : (
          <motion.div
            initial={{ opacity: 0, y: 15 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.2 }}
          >
          {/* Scan error banner */}
          {scanError && (
            <div className="mb-6 bg-rose-50 border border-rose-200 text-rose-700 rounded-3xl px-5 py-4 flex items-start gap-3 shadow-md">
              <i className="ri-error-warning-fill text-xl flex-shrink-0 mt-0.5"></i>
              <div>
                <div className="font-bold text-sm">Scan Failed</div>
                <div className="text-xs mt-0.5 text-rose-600">{scanError}</div>
              </div>
              <button
                onClick={() => handleScanDatabase(true)}
                className="ml-auto px-3.5 py-1.5 bg-rose-100 hover:bg-rose-200 border border-rose-300 rounded-xl text-xs font-bold text-rose-700 transition-colors flex-shrink-0"
              >
                Retry
              </button>
            </div>
          )}

          {/* Stats Grid */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-5 mb-8">
            {[
              { label: 'Total Checked', val: stats.totalChecked, icon: 'ri-bookmark-3-line', color: 'from-blue-500 to-indigo-600 shadow-blue-500/10' },
              { label: 'Incomplete Episodes', val: stats.totalIncomplete, icon: 'ri-error-warning-line', color: 'from-rose-500 to-pink-600 shadow-rose-500/10' },
              { label: 'Missing Primary URLs', val: stats.missingUrl, icon: 'ri-link-unlink-m', color: 'from-amber-500 to-orange-600 shadow-amber-500/10' },
              { label: 'Missing Server Slots', val: stats.missingServers, icon: 'ri-server-fill', color: 'from-cyan-500 to-blue-600 shadow-cyan-500/10' }
            ].map((card, idx) => (
              <div key={idx} className="bg-white/65 backdrop-blur-md border border-white/45 rounded-3xl p-5 shadow-lg shadow-slate-100/50 hover:shadow-xl hover:border-slate-350 transition-all duration-300 hover:scale-[1.03] active:scale-[0.97] group relative overflow-hidden flex flex-col justify-between">
                <div className="absolute -right-4 -bottom-4 text-slate-100 group-hover:text-slate-200/50 text-7xl group-hover:scale-110 transition-all duration-500 pointer-events-none select-none">
                  <i className={card.icon}></i>
                </div>
                <div>
                  <div className="text-[10px] font-extrabold uppercase tracking-widest text-slate-500 mb-3 flex items-center gap-1.5">
                    <div className={`w-6 h-6 rounded-lg bg-gradient-to-br ${card.color} text-white flex items-center justify-center shadow-md`}>
                      <i className={`${card.icon} text-xs`}></i>
                    </div>
                    {card.label}
                  </div>
                  <div className="text-3xl font-black font-mono tracking-tight text-slate-800 mt-2">{card.val.toLocaleString()}</div>
                </div>
                <div className="w-full h-1 bg-slate-100 rounded-full overflow-hidden mt-4">
                  <div className={`h-full bg-gradient-to-r ${card.color}`} style={{ width: card.val > 0 ? '100%' : '0%' }}></div>
                </div>
              </div>
            ))}
          </div>

          {/* Filters Controls Panel */}
          <div className="bg-white/60 border border-white/40 backdrop-blur-md rounded-3xl p-6 mb-8 shadow-xl shadow-slate-100/30">
            <div className="flex items-center justify-between gap-4 mb-5 pb-3 border-b border-slate-100">
              <div className="flex items-center gap-2">
                <i className="ri-equalizer-line text-blue-600 text-lg"></i>
                <h3 className="font-extrabold text-sm text-slate-800 uppercase tracking-wider">Integrity Filters</h3>
              </div>
              <span className="text-[10px] font-bold text-slate-400 uppercase tracking-widest bg-slate-100/80 px-2.5 py-1 rounded-full border border-slate-200/50">Diagnostic Tools</span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              {/* Search Input */}
              <div className="relative">
                <span className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-slate-400">
                  <i className="ri-search-2-line text-base"></i>
                </span>
                <input
                  type="text"
                  placeholder="Search anime title..."
                  value={searchTerm}
                  onChange={e => setSearchTerm(e.target.value)}
                  className="w-full bg-white/70 border border-slate-200 rounded-2xl pl-10 pr-4 py-3 text-sm text-slate-800 placeholder-slate-400 focus:outline-none focus:border-blue-500 focus:ring-4 focus:ring-blue-100/60 transition-all shadow-sm font-semibold"
                />
              </div>

              {/* Filter by Problem Type */}
              <div className="relative">
                <select
                  value={filterType}
                  onChange={e => setFilterType(e.target.value as any)}
                  className="w-full bg-white/70 border border-slate-200 rounded-2xl px-4 py-3 text-sm text-slate-800 focus:outline-none focus:border-blue-500 focus:ring-4 focus:ring-blue-100/60 cursor-pointer transition-all shadow-sm appearance-none font-semibold"
                >
                  <option value="all">All Stream Problems</option>
                  <option value="missing_url">Missing Primary Video URL</option>
                  <option value="missing_servers">Empty Video Server List</option>
                  <option value="both_missing">Complete Stream Info Missing</option>
                </select>
                <div className="absolute inset-y-0 right-0 pr-3.5 flex items-center pointer-events-none text-slate-400">
                  <i className="ri-arrow-down-s-line text-lg"></i>
                </div>
              </div>

              {/* Filter by Release Status */}
              <div className="relative">
                <select
                  value={filterStatus}
                  onChange={e => setFilterStatus(e.target.value as any)}
                  className="w-full bg-white/70 border border-slate-200 rounded-2xl px-4 py-3 text-sm text-slate-800 focus:outline-none focus:border-blue-500 focus:ring-4 focus:ring-blue-100/60 cursor-pointer transition-all shadow-sm appearance-none font-semibold"
                >
                  <option value="all">All Anime Statuses</option>
                  <option value="ongoing">Ongoing Anime</option>
                  <option value="completed">Completed Anime</option>
                </select>
                <div className="absolute inset-y-0 right-0 pr-3.5 flex items-center pointer-events-none text-slate-400">
                  <i className="ri-arrow-down-s-line text-lg"></i>
                </div>
              </div>

              {/* Sort Results */}
              <div className="relative">
                <select
                  value={sortBy}
                  onChange={e => setSortBy(e.target.value as any)}
                  className="w-full bg-white/70 border border-slate-200 rounded-2xl px-4 py-3 text-sm text-slate-800 focus:outline-none focus:border-blue-500 focus:ring-4 focus:ring-blue-100/60 cursor-pointer transition-all shadow-sm appearance-none font-semibold"
                >
                  <option value="problems_desc">Most Problematic Anime First</option>
                  <option value="ep_asc">Episode Number: Low to High</option>
                  <option value="ep_desc">Episode Number: High to Low</option>
                </select>
                <div className="absolute inset-y-0 right-0 pr-3.5 flex items-center pointer-events-none text-slate-400">
                  <i className="ri-arrow-down-s-line text-lg"></i>
                </div>
              </div>
            </div>

            {/* Integrity Diagnostics Toggles */}
            <div className="mt-5 pt-4 border-t border-slate-100/80 flex flex-wrap gap-6 items-center animate-in fade-in duration-300">
              <div
                onClick={() => setOnlyLessServers(prev => !prev)}
                className={`flex items-center gap-3.5 px-4 py-2.5 rounded-2xl border transition-all duration-300 cursor-pointer select-none group shadow-sm ${onlyLessServers
                  ? 'bg-rose-50 border-rose-200 text-rose-700 shadow-rose-500/5'
                  : 'bg-slate-50 border-slate-200 hover:bg-slate-100 text-slate-600 hover:text-slate-800'
                  }`}
              >
                <button
                  type="button"
                  id="only-less-servers-toggle"
                  className={`relative w-9 h-5.5 rounded-full transition-colors duration-300 focus:outline-none flex-shrink-0 ${onlyLessServers ? 'bg-rose-600' : 'bg-slate-300'}`}
                >
                  <span className={`absolute top-0.5 left-0.5 w-4.5 h-4.5 bg-white rounded-full shadow transition-transform duration-300 ${onlyLessServers ? 'translate-x-3.5' : 'translate-x-0'}`} />
                </button>
                <span className="text-xs sm:text-sm font-extrabold flex items-center gap-2">
                  <i className={`ri-shield-cross-line text-base ${onlyLessServers ? 'text-rose-500 animate-pulse' : 'text-slate-400'}`}></i>
                  Show only Anime with &lt; 2 Scraper/Server URLs
                </span>
              </div>

              <div
                onClick={() => setHideFutureAired(prev => !prev)}
                className={`flex items-center gap-3.5 px-4 py-2.5 rounded-2xl border transition-all duration-300 cursor-pointer select-none group shadow-sm ${hideFutureAired
                  ? 'bg-indigo-50 border-indigo-200 text-indigo-700 shadow-indigo-500/5'
                  : 'bg-slate-50 border-slate-200 hover:bg-slate-100 text-slate-600 hover:text-slate-800'
                  }`}
              >
                <button
                  type="button"
                  id="hide-future-aired-toggle"
                  className={`relative w-9 h-5.5 rounded-full transition-colors duration-300 focus:outline-none flex-shrink-0 ${hideFutureAired ? 'bg-indigo-600' : 'bg-slate-300'}`}
                >
                  <span className={`absolute top-0.5 left-0.5 w-4.5 h-4.5 bg-white rounded-full shadow transition-transform duration-300 ${hideFutureAired ? 'translate-x-3.5' : 'translate-x-0'}`} />
                </button>
                <span className="text-xs sm:text-sm font-extrabold flex items-center gap-2">
                  <i className={`ri-calendar-line text-base ${hideFutureAired ? 'text-indigo-500' : 'text-slate-400'}`}></i>
                  Hide Future Unreleased Episodes
                </span>
              </div>
            </div>
          </div>

          {/* Results Stream Area */}
          {scanning ? (
            <div className="flex justify-center items-center py-20">
              <SparkleLoadingSpinner size="lg" text="Scanning Supabase tables for stream integrity..." />
            </div>
          ) : groupedResults.length === 0 ? (
            <div className="text-center py-16 bg-white/60 border border-white/40 rounded-3xl backdrop-blur-md shadow-xl max-w-2xl mx-auto animate-in zoom-in-95 duration-350">
              <div className="w-16 h-16 mx-auto mb-4 bg-emerald-50 rounded-full flex items-center justify-center border border-emerald-100 text-emerald-600 shadow-inner animate-bounce">
                <i className="ri-checkbox-circle-fill text-3xl"></i>
              </div>
              <h3 className="text-xl font-black text-slate-800">Catalog Integrity 100% Secure!</h3>
              <p className="text-slate-500 text-sm max-w-sm mx-auto mt-2 px-4 leading-relaxed font-medium">
                No problematic streams detected. All scanned episodes contain valid primary streaming links and modular server routes.
              </p>
            </div>
          ) : (
            <div className="space-y-5">
              <div className="flex items-center justify-between px-1.5">
                <span className="text-xs uppercase font-black text-slate-400 tracking-widest font-mono">
                  Problematic Catalog ({groupedResults.length} Anime, {stats.totalIncomplete} Episodes)
                </span>
              </div>

              {groupedResults.map((group) => {
                const isExpanded = expandedAnime === group.animeId;
                return (
                  <div
                    key={group.animeId}
                    className={`bg-white/60 hover:bg-white/80 border border-white/50 backdrop-blur-md rounded-3xl overflow-hidden transition-all duration-350 shadow-md hover:shadow-xl hover:scale-[1.005] hover:border-blue-200/60 ${isExpanded ? 'ring-2 ring-blue-500/10' : ''
                      }`}
                  >
                    {/* Accordion Trigger Header */}
                    <div
                      onClick={() => setExpandedAnime(isExpanded ? null : group.animeId)}
                      className="px-6 py-4 flex flex-col md:flex-row md:items-center justify-between gap-5 cursor-pointer select-none"
                    >
                      <div className="flex items-center gap-4 min-w-0 flex-1">
                        {group.posterUrl ? (
                          <img
                            src={group.posterUrl}
                            alt=""
                            className="w-12 h-16 object-cover rounded-2xl shadow-lg border border-slate-200/60 flex-shrink-0 hover:scale-105 transition-transform"
                            width={48}
                            height={64}
                            loading="lazy"
                          />
                        ) : (
                          <div className="w-12 h-16 bg-slate-100 rounded-2xl flex items-center justify-center flex-shrink-0 border border-slate-200 text-slate-400">
                            <i className="ri-film-line text-xl"></i>
                          </div>
                        )}
                        <div className="min-w-0 flex-1">
                          <h3 className="font-extrabold text-slate-800 hover:text-blue-600 transition-colors truncate text-base tracking-wide uppercase">
                            {group.animeTitle}
                          </h3>
                          <div className="flex items-center gap-2.5 mt-2 flex-wrap">
                            <span className="bg-rose-50 text-rose-600 border border-rose-200/80 px-2.5 py-0.5 rounded-xl text-[10px] font-black uppercase tracking-wider shadow-sm flex items-center gap-1">
                              <span className="w-1.5 h-1.5 rounded-full bg-rose-500 animate-ping"></span>
                              {group.episodes.length} episodes broken
                            </span>
                            <span className="bg-slate-100 text-slate-500 border border-slate-200 px-2.5 py-0.5 rounded-xl text-[10px] font-black uppercase tracking-wide">
                              {group.status}
                            </span>
                            {group.episodes[0]?.anime?.scraper_urls && (
                              <span className="bg-blue-50 text-blue-600 border border-blue-200/50 px-2.5 py-0.5 rounded-xl text-[10px] font-black uppercase tracking-wide flex items-center gap-1">
                                <i className="ri-links-fill text-[11px]"></i>
                                {Object.keys(group.episodes[0].anime.scraper_urls).length} Scrapers
                              </span>
                            )}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-3 self-end md:self-center">
                        {scrapingAllAnimeId === group.animeId ? (
                          <div className="flex items-center gap-2">
                            <button
                              disabled
                              className="px-4 py-2 bg-gradient-to-r from-blue-600 to-indigo-600 text-white rounded-2xl text-xs font-extrabold shadow-md flex items-center gap-1.5 opacity-90 cursor-wait"
                            >
                              <div className="w-3.5 h-3.5 border-2 border-white border-t-transparent rounded-full animate-spin"></div>
                              <span>{scrapeAllProgressMsg || 'Scraping...'}</span>
                            </button>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                cancelBatchRef.current = true;
                                abortControllersRef.current.forEach(c => c.abort('User stopped batch'));
                                abortControllersRef.current.clear();
                                setScrapingAllAnimeId(null);
                                setScrapeAllProgressMsg('');
                              }}
                              className="px-3 py-2 bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 rounded-2xl text-xs font-black transition-all flex items-center gap-1 shadow-sm hover:scale-105 active:scale-95"
                              title="Stop this batch scrape immediately"
                            >
                              <i className="ri-stop-mini-fill text-rose-600 text-sm"></i>
                              <span>Stop</span>
                            </button>
                          </div>
                        ) : (
                          <button
                            onClick={e => {
                              e.stopPropagation();
                              const freshEpisodes = scanResults?.filter(ep => ep.anime_id === group.animeId) ?? [];
                              handleScrapeAllForAnime(group.animeId, freshEpisodes.length > 0 ? freshEpisodes : group.episodes);
                            }}
                            disabled={scrapingAllAnimeId !== null}
                            title={
                              scrapingAllAnimeId !== null
                                ? `A batch scrape is already running for another anime — click 'Reset Scraper Lock' above to clear it.`
                                : `Auto-scrape all ${group.episodes.length} broken episodes sequentially`
                            }
                            className="px-4 py-2 bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700 text-white rounded-2xl text-xs font-extrabold shadow-md flex items-center gap-1.5 disabled:opacity-50 disabled:cursor-not-allowed transition-all hover:scale-105 active:scale-95"
                          >
                            <i className="ri-play-list-add-line text-sm"></i>
                            <span>Auto-Repair All ({group.episodes.length})</span>
                          </button>
                        )}

                        <button
                          onClick={e => {
                            e.stopPropagation();
                            handleOpenScraperHub({
                              id: group.animeId,
                              title: group.animeTitle,
                              status: group.status,
                              poster_url: group.posterUrl,
                              total_episodes: (group.episodes[0]?.anime as any)?.total_episodes,
                            });
                          }}
                          className="px-3.5 py-2 bg-gradient-to-r from-violet-600 to-indigo-600 hover:from-violet-700 hover:to-indigo-700 text-white rounded-2xl text-xs font-extrabold shadow-sm transition-all hover:scale-105 active:scale-95 flex items-center gap-1.5"
                          title="Open Unified Scraper Hub for manual source selection, SSE live streaming, and stream previews"
                        >
                          <i className="ri-flashlight-line"></i>
                          <span>Scraper Hub</span>
                        </button>

                        <a
                          href={`/admin/anime?id=${group.animeId}`}
                          onClick={e => e.stopPropagation()}
                          className="px-4 py-2 bg-white hover:bg-slate-50 text-slate-600 border border-slate-200 rounded-2xl text-xs font-extrabold shadow-sm transition-all hover:scale-105 active:scale-95 flex items-center gap-1.5"
                        >
                          <i className="ri-external-link-line"></i>
                          Manage
                        </a>
                        <div className={`w-8 h-8 rounded-xl hover:bg-slate-100 flex items-center justify-center text-slate-400 hover:text-slate-700 transition-all ${isExpanded ? 'bg-slate-100 text-blue-500' : ''}`}>
                          <i className={`text-xl transition-transform duration-300 ${isExpanded ? 'ri-arrow-up-s-line' : 'ri-arrow-down-s-line'}`}></i>
                        </div>
                      </div>
                    </div>

                    {/* Accordion Dropdown Content */}
                    <AnimatePresence initial={false}>
                      {isExpanded && (
                        <motion.div
                          initial={{ height: 0, opacity: 0 }}
                          animate={{ height: 'auto', opacity: 1 }}
                          exit={{ height: 0, opacity: 0 }}
                          transition={{ duration: 0.25, ease: 'easeInOut' }}
                          className="border-t border-slate-100 bg-slate-50/40 backdrop-blur-sm"
                        >
                          <div className="px-6 py-5 space-y-3.5">
                            {group.episodes.map((ep) => {
                              const isScraping = scrapingStatus[ep.id]?.status === 'scraping';
                              const isUpcoming = isFutureAirDate(ep);
                              const noUrl = isBadUrl(ep.video_url);
                              const noServers = isBadServers(ep.video_servers);

                              return (
                                <div
                                  key={ep.id}
                                  className="bg-white/80 border border-slate-100 hover:border-slate-200/80 rounded-2xl p-4 flex flex-col md:flex-row justify-between md:items-center gap-4 transition-all hover:scale-[1.01] hover:shadow-md shadow-sm"
                                >
                                  {/* Episode details */}
                                  <div className="space-y-1.5">
                                    <div className="text-sm font-extrabold text-slate-800">
                                      <span className="text-blue-600 font-black mr-2 font-mono tracking-tight">EP {ep.episode_number}</span>
                                      {ep.title || `Episode ${ep.episode_number}`}
                                    </div>

                                    {/* Scraper Status */}
                                    {scrapingStatus[ep.id] && (
                                      <div className={`text-xs font-extrabold ${scrapingStatus[ep.id].status === 'success' ? 'text-green-600' :
                                        scrapingStatus[ep.id].status === 'error' ? 'text-rose-600' :
                                          'text-amber-600 animate-pulse'
                                        } flex items-center gap-1.5`}>
                                        {scrapingStatus[ep.id].status === 'scraping' && <i className="ri-loader-4-line animate-spin text-sm"></i>}
                                        {scrapingStatus[ep.id].status === 'success' && <i className="ri-checkbox-circle-fill text-sm"></i>}
                                        {scrapingStatus[ep.id].status === 'error' && <i className="ri-error-warning-fill text-sm"></i>}
                                        <span>{scrapingStatus[ep.id].message}</span>
                                      </div>
                                    )}

                                    <div className="flex flex-wrap gap-2.5 pt-1">
                                      {isUpcoming ? (
                                        <span className="bg-slate-50 text-slate-500 border border-slate-200 px-2.5 py-0.5 rounded-lg text-[10px] font-black uppercase tracking-wider flex items-center gap-1">
                                          <i className="ri-calendar-todo-fill text-indigo-500"></i>
                                          Upcoming / Unreleased
                                        </span>
                                      ) : (
                                        <>
                                          {noUrl && (
                                            <span className="bg-rose-50 text-rose-600 px-2.5 py-0.5 rounded-lg text-[10px] font-black border border-rose-200/80 flex items-center gap-1">
                                              <i className="ri-link-unlink"></i>
                                              Missing Primary URL
                                            </span>
                                          )}
                                          {noServers && (
                                            <span className="bg-amber-50 text-amber-600 px-2.5 py-0.5 rounded-lg text-[10px] font-black border border-amber-200/80 flex items-center gap-1">
                                              <i className="ri-server-line"></i>
                                              No Video Servers
                                            </span>
                                          )}
                                        </>
                                      )}
                                      {!noServers && (
                                        <span className="bg-blue-50 text-blue-600 px-2.5 py-0.5 rounded-lg text-[10px] font-black border border-blue-200/60 flex items-center gap-1.5">
                                          <i className="ri-server-fill text-xs text-blue-500"></i>
                                          {ep.video_servers?.length} servers loaded
                                        </span>
                                      )}
                                    </div>
                                  </div>

                                  {/* Action Buttons */}
                                  <div className="flex items-center gap-3">
                                    <button
                                      onClick={() => openEditModal(ep)}
                                      disabled={isScraping}
                                      className="px-4 py-2.5 bg-slate-50 hover:bg-slate-100 text-slate-600 hover:text-slate-800 rounded-2xl text-xs font-extrabold transition-all border border-slate-200 flex items-center gap-1.5"
                                      title="Edit streams manually"
                                    >
                                      <i className="ri-edit-2-line text-sm text-slate-500"></i>
                                      Quick Edit
                                    </button>

                                    <button
                                      onClick={() => triggerAutoScrape(ep)}
                                      disabled={isScraping}
                                      className="px-4 py-2.5 bg-gradient-to-r from-blue-600 via-indigo-600 to-indigo-700 hover:from-blue-700 hover:to-indigo-800 text-white rounded-2xl text-xs font-extrabold transition-all flex items-center gap-1.5 shadow disabled:opacity-50 hover:scale-105 active:scale-95"
                                      title={isUpcoming ? "Scrape upcoming episode anyway" : "Run all scrapers sequentially to repair streams"}
                                    >
                                      {isScraping ? (
                                        <>
                                          <div className="w-3.5 h-3.5 border-2 border-white border-t-transparent rounded-full animate-spin"></div>
                                          <span>Scraping...</span>
                                        </>
                                      ) : isUpcoming ? (
                                        <>
                                          <i className="ri-time-line text-blue-200"></i>
                                          <span>Force Scrape</span>
                                        </>
                                      ) : (
                                        <>
                                          <i className="ri-play-fill text-sm"></i>
                                          <span>Auto-Repair</span>
                                        </>
                                      )}
                                    </button>

                                    {/* Quick Escape Hatch to Unified Scraper Hub if scrape failed */}
                                    {scrapingStatus[ep.id]?.status === 'error' && (
                                      <button
                                        onClick={() => handleOpenScraperHub({
                                          id: ep.anime_id,
                                          title: ep.anime?.title || 'Unknown Anime',
                                          status: ep.anime?.status,
                                          poster_url: ep.anime?.poster_url,
                                          total_episodes: (ep.anime as any)?.total_episodes,
                                        })}
                                        className="px-3 py-2.5 bg-violet-50 hover:bg-violet-100 text-violet-700 border border-violet-200 rounded-2xl text-xs font-extrabold transition-all flex items-center gap-1 shadow-sm hover:scale-105"
                                        title="Auto-repair failed. Open Scraper Hub to inspect logs or try specific providers."
                                      >
                                        <i className="ri-flashlight-line text-violet-600"></i>
                                        <span>Hub</span>
                                      </button>
                                    )}
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </div>
                );
              })}
            </div>
          )}
        </motion.div>
      )}
      </div>

      {/* Quick Edit Dialog Modal Overlay */}
      <AnimatePresence>
        {editingEpisode && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-md">
            <motion.div
              initial={{ opacity: 0, scale: 0.95, y: 20 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 20 }}
              className="bg-white/95 backdrop-blur-md border border-white/50 w-full max-w-2xl rounded-[32px] overflow-hidden shadow-[0_32px_64px_-16px_rgba(0,0,0,0.2)] relative text-slate-800"
            >
              {/* Modal Header */}
              <div className="px-6 py-5 bg-slate-50/80 border-b border-slate-200/60 flex justify-between items-center relative z-10">
                <div>
                  <h3 className="font-black text-lg text-slate-800 tracking-wide uppercase">
                    Quick Edit Stream: EP {editingEpisode.episode_number}
                  </h3>
                  <p className="text-blue-600 font-extrabold text-xs truncate max-w-md mt-0.5">
                    {editingEpisode.anime?.title}
                  </p>
                </div>
                <button
                  onClick={closeEditModal}
                  className="w-9 h-9 rounded-xl hover:bg-slate-100 flex items-center justify-center text-slate-400 hover:text-slate-700 transition-colors border border-transparent hover:border-slate-200"
                >
                  <i className="ri-close-line text-2xl"></i>
                </button>
              </div>

              {/* Modal Body */}
              <div className="p-6 space-y-6 max-h-[60vh] overflow-y-auto relative z-10">
                {editingEpisode && scrapingStatus[editingEpisode.id]?.status === 'scraping' && (
                  <div className="bg-amber-50 border border-amber-200/80 text-amber-700 rounded-2xl p-4 text-xs flex items-center gap-3 shadow-inner">
                    <div className="w-4 h-4 border-2 border-amber-600 border-t-transparent rounded-full animate-spin flex-shrink-0"></div>
                    <span className="font-semibold"><strong>Auto-scrape in progress</strong> for this episode. Saving manual edits now may conflict with the scraper result. Consider waiting for it to finish.</span>
                  </div>
                )}
                {editError && (
                  <div className="bg-rose-50 border border-rose-200 text-rose-600 rounded-2xl p-4 text-xs flex items-center gap-2">
                    <i className="ri-error-warning-fill text-lg"></i>
                    <span className="font-semibold">{editError}</span>
                  </div>
                )}

                {/* Title */}
                <div className="space-y-2">
                  <label className="block text-[10px] font-black text-slate-500 uppercase tracking-widest font-mono">
                    Episode Custom Title
                  </label>
                  <input
                    type="text"
                    value={editTitle}
                    onChange={e => setEditTitle(e.target.value)}
                    placeholder={`Episode ${editingEpisode.episode_number}`}
                    className="w-full bg-white border border-slate-200 rounded-2xl px-4 py-3 text-sm text-slate-800 placeholder-slate-400 focus:outline-none focus:border-blue-500 focus:ring-4 focus:ring-blue-100/60 transition-all font-semibold shadow-sm"
                  />
                </div>

                {/* Primary Video URL */}
                <div className="space-y-2">
                  <label className="block text-[10px] font-black text-slate-500 uppercase tracking-widest font-mono">
                    Primary Video Stream URL
                  </label>
                  <input
                    type="text"
                    value={editVideoUrl}
                    onChange={e => setEditVideoUrl(e.target.value)}
                    placeholder="Enter direct video source URL (.mp4, .m3u8, etc.)"
                    className="w-full bg-white border border-slate-200 rounded-2xl px-4 py-3 text-sm text-slate-800 placeholder-slate-400 focus:outline-none focus:border-blue-500 focus:ring-4 focus:ring-blue-100/60 transition-all font-semibold shadow-sm"
                  />
                </div>

                {/* Servers Array slots */}
                <div className="space-y-4">
                  <div className="flex justify-between items-center">
                    <label className="block text-[10px] font-black text-slate-500 uppercase tracking-widest font-mono">
                      Video Servers Slots list ({editServers.length})
                    </label>
                    <button
                      type="button"
                      onClick={addServerRow}
                      className="px-3.5 py-1.5 bg-blue-50 hover:bg-blue-100 text-blue-600 border border-blue-200/50 rounded-xl text-xs font-extrabold transition-all hover:scale-105 active:scale-95 flex items-center gap-1 shadow-sm"
                    >
                      <i className="ri-add-fill text-base"></i> Add Server
                    </button>
                  </div>

                  {editServers.length === 0 ? (
                    <div className="text-center py-8 bg-slate-50/50 rounded-2xl border border-slate-200/60 text-slate-450 text-xs font-medium leading-relaxed">
                      No server entries configured yet. Click "Add Server" to manually insert source links.
                    </div>
                  ) : (
                    <div className="space-y-4">
                      {editServers.map((srv, idx) => (
                        <div key={idx} className="bg-slate-50/60 backdrop-blur-sm border border-slate-200 rounded-2xl p-4 flex flex-col sm:flex-row gap-4 items-end relative shadow-inner">
                          {/* Name Input */}
                          <div className="w-full sm:flex-1 space-y-1.5">
                            <label className="text-[9px] font-black text-slate-500 uppercase tracking-wider">Server Name</label>
                            <input
                              type="text"
                              value={srv.name}
                              onChange={e => handleServerChange(idx, 'name', e.target.value)}
                              placeholder="e.g. Gogo HLS"
                              className="w-full bg-white border border-slate-200 rounded-xl px-3.5 py-2 text-xs text-slate-800 focus:outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100 font-semibold shadow-sm"
                            />
                          </div>

                          {/* URL Input */}
                          <div className="w-full sm:flex-[2] space-y-1.5">
                            <label className="text-[9px] font-black text-slate-500 uppercase tracking-wider">Iframe/Playable Stream URL</label>
                            <input
                              type="text"
                              value={srv.url}
                              onChange={e => handleServerChange(idx, 'url', e.target.value)}
                              placeholder="Embed watch link or direct HLS source"
                              className="w-full bg-white border border-slate-200 rounded-xl px-3.5 py-2 text-xs text-slate-800 focus:outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100 font-semibold shadow-sm"
                            />
                          </div>

                          {/* Language Selection */}
                          <div className="w-full sm:w-auto space-y-1.5">
                            <label className="text-[9px] font-black text-slate-500 uppercase tracking-wider block">Language</label>
                            <select
                              value={srv.lang}
                              onChange={e => handleServerChange(idx, 'lang', e.target.value)}
                              className="w-full sm:w-auto bg-white border border-slate-200 rounded-xl px-3 py-2 text-xs text-slate-800 focus:outline-none focus:border-blue-500 cursor-pointer font-bold shadow-sm"
                            >
                              <option value="sub">Sub</option>
                              <option value="dub">Dub</option>
                              <option value="raw">Raw</option>
                            </select>
                          </div>

                          {/* Remove button */}
                          <button
                            type="button"
                            onClick={() => removeServerRow(idx)}
                            className="w-9 h-9 rounded-xl bg-rose-50 border border-rose-200 hover:bg-rose-100 text-rose-600 flex items-center justify-center flex-shrink-0 transition-colors shadow-sm"
                            title="Remove server"
                          >
                            <i className="ri-delete-bin-line text-base"></i>
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              {/* Modal Footer */}
              <div className="px-6 py-4 bg-slate-50/80 border-t border-slate-200/60 flex justify-end gap-3 relative z-10">
                <button
                  onClick={closeEditModal}
                  disabled={savingEdit}
                  className="px-5 py-2.5 bg-white hover:bg-slate-50 border border-slate-200 rounded-2xl text-sm font-extrabold text-slate-600 hover:text-slate-855 transition-all shadow-sm hover:scale-105 active:scale-95"
                >
                  Cancel
                </button>

                <button
                  onClick={saveQuickEdit}
                  disabled={savingEdit}
                  className="px-6 py-2.5 bg-gradient-to-r from-blue-600 via-indigo-600 to-indigo-700 hover:from-blue-700 hover:to-indigo-800 text-white font-extrabold rounded-2xl text-sm transition-all flex items-center gap-1.5 shadow shadow-blue-500/10 hover:scale-105 active:scale-95"
                >
                  {savingEdit ? (
                    <>
                      <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin"></div>
                      <span>Saving links...</span>
                    </>
                  ) : (
                    <>
                      <i className="ri-save-line text-base"></i>
                      <span>Save Changes</span>
                    </>
                  )}
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Unified Scraper Hub Modal Overlay */}
      <AnimatePresence>
        {showScraperHub && (
          <div
            className="fixed inset-0 bg-black/75 backdrop-blur-xl flex items-center justify-center z-50 p-4"
            onClick={handleCloseScraperHub}
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.92, y: 30 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.92, y: 30 }}
              className="relative w-full max-w-6xl max-h-[90vh] overflow-hidden rounded-3xl border border-violet-500/30 shadow-2xl transition-all duration-300"
              onClick={e => e.stopPropagation()}
            >
              <div
                className="absolute inset-0 transition-all duration-500 bg-gradient-to-br from-indigo-950/95 via-purple-950/90 to-slate-950/95"
              />
              <div className="absolute inset-0 opacity-25 bg-[radial-gradient(circle_at_bottom_right,_#fff7,_#ffffff00_45%)]" />

              <div className="relative flex flex-col sm:flex-row sm:items-center justify-between gap-4 px-6 py-5 border-b border-white/20 backdrop-blur-xl">
                <div className="flex items-center gap-3">
                  <div className="w-12 h-12 rounded-2xl bg-white/20 flex items-center justify-center shadow-lg">
                    <i className="text-white text-2xl ri-flashlight-line"></i>
                  </div>
                  <div>
                    <h2 className="text-2xl font-bold text-white drop-shadow">
                      Unified Scraper Hub
                    </h2>
                    <p className="text-white/80 text-sm">
                      {selectedAnimeForScraperHub ? `Targeting: ${selectedAnimeForScraperHub.title}` : 'Multi-Source Engine & SSE Streaming'}
                    </p>
                  </div>
                </div>

                <button
                  onClick={handleCloseScraperHub}
                  className="text-white/80 hover:text-white hover:bg-white/15 transition-all duration-200 p-3 rounded-xl self-end sm:self-auto"
                >
                  <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                  </svg>
                </button>
              </div>

              <div className="relative p-6 overflow-y-auto max-h-[calc(90vh-90px)] bg-white/5 backdrop-blur-xl">
                <div className="rounded-2xl border border-white/15 bg-white/10 p-4 shadow-lg">
                  <UnifiedScraperHub initialSelectedAnime={selectedAnimeForScraperHub} />
                </div>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
}
