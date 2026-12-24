import React, { useState, useEffect, useRef, useMemo } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { useQueryClient } from '@tanstack/react-query';
import { UnifiedScraperService, type ScraperProviderInfo, type VideoServer } from '../../services/scrapers/unified';
import { AdminAnimeService } from '../../services/admin/anime';
import { AnimeImporterService } from '../../services/anime/importer';
import { SparkleLoadingSpinner } from '../base/LoadingSpinner';
import { ScrapedEpisodesModal } from './ScrapedEpisodesModal';

interface Anime {
  id: string;
  title: string;
  total_episodes: number;
  status: string;
  poster_url?: string;
}

interface EpisodeState {
  number: number;
  status: 'pending' | 'scraping' | 'success' | 'error';
  provider?: string;
  streamUrl?: string;
  servers?: VideoServer[];
  error?: string;
  message?: string;
}

interface UnifiedScraperHubProps {
  initialSelectedAnime?: Anime | null;
}

export const UnifiedScraperHub: React.FC<UnifiedScraperHubProps> = ({ initialSelectedAnime }) => {
  const queryClient = useQueryClient();

  // Providers state
  const [providers, setProviders] = useState<ScraperProviderInfo[]>([]);
  const [selectedProvider, setSelectedProvider] = useState<string>('auto');

  // Anime list & selection
  const [animeList, setAnimeList] = useState<Anime[]>([]);
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedAnime, setSelectedAnime] = useState<Anime | null>(null);
  const [isDropdownOpen, setIsDropdownOpen] = useState(false);

  // Execution mode: 'single' | 'batch'
  const [scrapeMode, setScrapeMode] = useState<'single' | 'batch'>('batch');
  const [episodeNumber, setEpisodeNumber] = useState<number>(1);
  const [episodeRange, setEpisodeRange] = useState<string>('1-12');

  // Options
  const [lang, setLang] = useState<'sub' | 'dub'>('sub');
  const [overwriteExisting, setOverwriteExisting] = useState<boolean>(false);
  const [delayMs, setDelayMs] = useState<number>(1000);

  // Execution & Progress state
  const [isRunning, setIsRunning] = useState<boolean>(false);
  const [isAnimeLoading, setIsAnimeLoading] = useState<boolean>(false);
  const [progressSummary, setProgressSummary] = useState<{
    current: number;
    total: number;
    successCount: number;
    errorCount: number;
    percentage: number;
  } | null>(null);
  const [episodeStates, setEpisodeStates] = useState<Record<number, EpisodeState>>({});
  const [logs, setLogs] = useState<Array<{ id: string; time: string; text: string; type: 'info' | 'success' | 'warn' | 'error' }>>([]);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  // Modal state
  const [showModal, setShowModal] = useState<boolean>(false);

  // Abort controller ref
  const abortControllerRef = useRef<AbortController | null>(null);
  const logContainerRef = useRef<HTMLDivElement | null>(null);
  const dropdownRef = useRef<HTMLDivElement | null>(null);

  // Load providers and anime list on mount
  useEffect(() => {
    loadProviders();
    loadAnimeList();

    const handleClickOutside = (e: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setIsDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  // Pre-select anime if passed in props
  useEffect(() => {
    if (initialSelectedAnime) {
      handleSelectAnime(initialSelectedAnime);
    }
  }, [initialSelectedAnime]);

  // Auto-scroll log console
  useEffect(() => {
    if (logContainerRef.current) {
      logContainerRef.current.scrollTop = logContainerRef.current.scrollHeight;
    }
  }, [logs]);

  const addLog = (text: string, type: 'info' | 'success' | 'warn' | 'error' = 'info') => {
    const time = new Date().toLocaleTimeString();
    setLogs((prev) => [...prev.slice(-300), { id: Math.random().toString(36).substring(7), time, text, type }]);
  };

  const loadProviders = async () => {
    try {
      const list = await UnifiedScraperService.getProviders();
      setProviders(list);
    } catch (err) {
      console.warn('Could not load providers list:', err);
    }
  };

  const loadAnimeList = async () => {
    try {
      setIsAnimeLoading(true);
      const res = await AdminAnimeService.getAnimeList(1, 1000);
      setAnimeList(res.anime || []);
    } catch (err) {
      addLog('Failed to fetch anime directory: ' + (err instanceof Error ? err.message : String(err)), 'error');
    } finally {
      setIsAnimeLoading(false);
    }
  };

  const filteredAnime = useMemo(() => {
    if (!searchTerm.trim()) return animeList.slice(0, 15);
    const q = searchTerm.toLowerCase();
    return animeList.filter((a) => a.title.toLowerCase().includes(q)).slice(0, 20);
  }, [animeList, searchTerm]);

  const handleSelectAnime = (anime: Anime) => {
    setSelectedAnime(anime);
    setSearchTerm(anime.title);
    setIsDropdownOpen(false);
    setFeedback(null);
    setEpisodeStates({});
    setProgressSummary(null);

    // Auto-populate default batch range if total_episodes is known
    const total = anime.total_episodes || 12;
    setEpisodeRange(`1-${Math.min(total, 24)}`);
    addLog(`Target anime set: "${anime.title}" (${total} total episodes)`, 'info');
  };

  // Helper to parse human-readable episode range strings into integer arrays
  const parsedEpisodes = useMemo(() => {
    if (scrapeMode === 'single') return [episodeNumber];
    const raw = episodeRange.trim();
    if (!raw) return [];

    const numbers: number[] = [];
    const parts = raw.split(',').map((p) => p.trim());

    for (const part of parts) {
      if (part.includes('-')) {
        const [startStr, endStr] = part.split('-').map((s) => s.trim());
        const start = parseInt(startStr, 10);
        const end = parseInt(endStr, 10);
        if (!isNaN(start) && !isNaN(end) && start <= end) {
          for (let i = start; i <= end; i++) {
            if (!numbers.includes(i)) numbers.push(i);
          }
        }
      } else {
        const single = parseInt(part, 10);
        if (!isNaN(single) && !numbers.includes(single)) {
          numbers.push(single);
        }
      }
    }
    return numbers.sort((a, b) => a - b);
  }, [scrapeMode, episodeNumber, episodeRange]);

  // Execute single scrape
  const handleSingleScrape = async (targetEp?: number) => {
    const epToScrape = targetEp ?? episodeNumber;
    if (!selectedAnime) {
      setFeedback({ type: 'error', message: 'Please select an anime first' });
      return;
    }

    setIsRunning(true);
    setFeedback(null);
    addLog(`🚀 [Single] Starting scrape for "${selectedAnime.title}" EP ${epToScrape} using ${selectedProvider.toUpperCase()}...`, 'info');

    setEpisodeStates((prev) => ({
      ...prev,
      [epToScrape]: { number: epToScrape, status: 'scraping', message: 'Scraping in progress...' },
    }));

    try {
      const res = await UnifiedScraperService.scrapeSingleEpisode({
        provider: selectedProvider,
        animeId: selectedAnime.id,
        animeTitle: selectedAnime.title,
        episodeNumber: epToScrape,
        options: {
          overwrite: overwriteExisting,
          lang,
        },
      });

      if (res.success && (res.streamUrl || (res.servers && res.servers.length > 0))) {
        setEpisodeStates((prev) => ({
          ...prev,
          [epToScrape]: {
            number: epToScrape,
            status: 'success',
            provider: res.provider,
            streamUrl: res.streamUrl,
            servers: res.servers,
            message: `Found ${res.servers?.length || 1} stream server(s) via ${res.provider}`,
          },
        }));
        addLog(`✅ EP ${epToScrape} scraped successfully via ${res.provider} (${res.servers?.length || 1} server(s))`, 'success');
        setFeedback({ type: 'success', message: `Episode ${epToScrape} scraped & saved!` });
        queryClient.invalidateQueries({ queryKey: ['admin-anime'] });
      } else {
        setEpisodeStates((prev) => ({
          ...prev,
          [epToScrape]: {
            number: epToScrape,
            status: 'error',
            error: res.error || 'No playable streams found',
            message: res.error || 'Failed to extract video streams',
          },
        }));
        addLog(`❌ EP ${epToScrape} failed: ${res.error || 'No stream URL returned'}`, 'error');
        setFeedback({ type: 'error', message: res.error || 'Scrape returned no playable stream' });
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setEpisodeStates((prev) => ({
        ...prev,
        [epToScrape]: { number: epToScrape, status: 'error', error: msg, message: msg },
      }));
      addLog(`❌ Error on EP ${epToScrape}: ${msg}`, 'error');
      setFeedback({ type: 'error', message: msg });
    } finally {
      setIsRunning(false);
    }
  };

  // Execute batch SSE stream scrape
  const handleBatchScrape = async () => {
    if (!selectedAnime) {
      setFeedback({ type: 'error', message: 'Please select an anime first' });
      return;
    }

    if (parsedEpisodes.length === 0) {
      setFeedback({ type: 'error', message: 'Invalid episode range. Please specify at least 1 episode.' });
      return;
    }

    setIsRunning(true);
    setFeedback(null);

    // Initialize state cards for all selected episodes
    const initialStates: Record<number, EpisodeState> = {};
    parsedEpisodes.forEach((ep) => {
      initialStates[ep] = { number: ep, status: 'pending', message: 'Queued' };
    });
    setEpisodeStates(initialStates);

    setProgressSummary({
      current: 0,
      total: parsedEpisodes.length,
      successCount: 0,
      errorCount: 0,
      percentage: 0,
    });

    addLog(`🎬 [Batch] Launching stream for ${parsedEpisodes.length} episodes (${episodeRange}) on "${selectedAnime.title}"...`, 'info');

    // Create episode stubs in database if missing
    try {
      await AnimeImporterService.fetchEpisodesForExistingAnime(selectedAnime.id);
    } catch (_) {}

    const controller = new AbortController();
    abortControllerRef.current = controller;

    try {
      await UnifiedScraperService.batchScrapeStream(
        {
          provider: selectedProvider,
          animeId: selectedAnime.id,
          animeTitle: selectedAnime.title,
          episodes: parsedEpisodes,
          options: {
            overwrite: overwriteExisting,
            lang,
            delay: delayMs,
          },
        },
        {
          onConnected: (d) => {
            addLog(`⚡ Stream active. Target: ${d.totalEpisodes} episodes. Engine: ${selectedProvider.toUpperCase()}`, 'info');
          },
          onProgress: (prog) => {
            setProgressSummary((prev) => ({
              current: prog.current,
              total: prog.total,
              successCount: prev?.successCount || 0,
              errorCount: prev?.errorCount || 0,
              percentage: prog.percentage,
            }));
            setEpisodeStates((prev) => ({
              ...prev,
              [prog.episodeNumber]: {
                number: prog.episodeNumber,
                status: 'scraping',
                message: prog.message,
              },
            }));
          },
          onEpisodeDone: (done) => {
            if (done.status === 'success') {
              setProgressSummary((prev) => (prev ? { ...prev, successCount: prev.successCount + 1 } : null));
              setEpisodeStates((prev) => ({
                ...prev,
                [done.episodeNumber]: {
                  number: done.episodeNumber,
                  status: 'success',
                  provider: done.provider,
                  streamUrl: done.streamUrl,
                  servers: done.servers,
                  message: `Success: ${done.serverCount || 1} server(s)`,
                },
              }));
              addLog(`✅ EP ${done.episodeNumber} completed (${done.serverCount || 1} servers)`, 'success');
            } else {
              setProgressSummary((prev) => (prev ? { ...prev, errorCount: prev.errorCount + 1 } : null));
              setEpisodeStates((prev) => ({
                ...prev,
                [done.episodeNumber]: {
                  number: done.episodeNumber,
                  status: 'error',
                  error: done.error,
                  message: done.error || 'Failed',
                },
              }));
              addLog(`❌ EP ${done.episodeNumber} failed: ${done.error}`, 'error');
            }
          },
          onComplete: (summary) => {
            addLog(`🏁 Batch run finished: ${summary.successCount}/${summary.totalEpisodes} succeeded (${summary.successRate.toFixed(1)}%)`, 'success');
            setFeedback({
              type: 'success',
              message: `Batch scrape finished: ${summary.successCount} of ${summary.totalEpisodes} episodes saved!`,
            });
            queryClient.invalidateQueries({ queryKey: ['admin-anime'] });
          },
          onError: (err) => {
            addLog(`🔥 Batch stream error: ${err}`, 'error');
            setFeedback({ type: 'error', message: err });
          },
          onLog: (line) => {
            // Raw log forwarding from server events
            if (!line.startsWith('✅') && !line.startsWith('❌') && !line.startsWith('🏁')) {
              addLog(line, 'info');
            }
          },
        },
        controller.signal
      );
    } catch (err) {
      if (controller.signal.aborted) {
        addLog('⏹️ Batch scrape aborted by user', 'warn');
        setFeedback({ type: 'error', message: 'Batch run cancelled' });
      } else {
        const msg = err instanceof Error ? err.message : String(err);
        addLog(`❌ Batch stream failure: ${msg}`, 'error');
        setFeedback({ type: 'error', message: msg });
      }
    } finally {
      setIsRunning(false);
      abortControllerRef.current = null;
    }
  };

  const handleStopScrape = () => {
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      addLog('⚠️ Requesting graceful stream abort...', 'warn');
    }
  };

  // Convert completed episodes to ScrapedEpisodesModal format
  const scrapedEpisodesForModal = useMemo(() => {
    return Object.values(episodeStates)
      .filter((s) => s.status === 'success')
      .map((s) => ({
        number: s.number,
        title: `Episode ${s.number}`,
        streamUrl: s.streamUrl || '',
        embeddingProtected: false,
        scrapedAt: new Date().toISOString(),
        isExisting: true,
      }));
  }, [episodeStates]);

  const failedEpisodesForModal = useMemo(() => {
    return Object.values(episodeStates)
      .filter((s) => s.status === 'error')
      .map((s) => ({
        number: s.number,
        title: `Episode ${s.number}`,
        error: s.error || s.message || 'Scraping failed',
      }));
  }, [episodeStates]);

  return (
    <div className="space-y-6 text-slate-100">
      {/* ── Top Header & Provider Tabs ──────────────────────────────────── */}
      <div className="bg-slate-900/80 backdrop-blur-xl border border-white/10 rounded-2xl p-6 shadow-2xl relative overflow-hidden">
        <div className="absolute top-0 right-0 w-96 h-96 bg-violet-600/10 rounded-full blur-3xl -z-10 pointer-events-none" />
        <div className="absolute bottom-0 left-0 w-96 h-96 bg-cyan-600/10 rounded-full blur-3xl -z-10 pointer-events-none" />

        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-6 border-b border-white/10">
          <div>
            <div className="flex items-center gap-2.5">
              <span className="flex h-3 w-3 relative">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-cyan-400 opacity-75"></span>
                <span className="relative inline-flex rounded-full h-3 w-3 bg-cyan-500"></span>
              </span>
              <h2 className="text-xl font-bold tracking-tight bg-gradient-to-r from-white via-slate-100 to-slate-400 bg-clip-text text-transparent">
                Unified Scraper Hub
              </h2>
              <span className="px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-violet-500/20 text-violet-300 border border-violet-500/30">
                Next-Gen Engine
              </span>
            </div>
            <p className="text-xs text-slate-400 mt-1">
              Multi-source cascade fallback, headless resource blocking & real-time SSE streaming.
            </p>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={() => setScrapeMode('single')}
              className={`px-3.5 py-1.5 rounded-xl text-xs font-semibold transition-all ${
                scrapeMode === 'single'
                  ? 'bg-gradient-to-r from-violet-600 to-indigo-600 text-white shadow-lg shadow-violet-500/25'
                  : 'bg-white/5 text-slate-400 hover:text-white hover:bg-white/10'
              }`}
            >
              Single Episode
            </button>
            <button
              onClick={() => setScrapeMode('batch')}
              className={`px-3.5 py-1.5 rounded-xl text-xs font-semibold transition-all ${
                scrapeMode === 'batch'
                  ? 'bg-gradient-to-r from-violet-600 to-indigo-600 text-white shadow-lg shadow-violet-500/25'
                  : 'bg-white/5 text-slate-400 hover:text-white hover:bg-white/10'
              }`}
            >
              Batch Range
            </button>
          </div>
        </div>

        {/* ── Segmented Provider Selection Pills ─────────────────────────── */}
        <div className="pt-5">
          <label className="text-[11px] uppercase tracking-wider font-bold text-slate-400 block mb-2.5">
            Select Scraper Provider Pipeline
          </label>
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-6 gap-2">
            {/* Auto-Cascade Option (The Hero Provider) */}
            <button
              type="button"
              onClick={() => setSelectedProvider('auto')}
              className={`relative flex flex-col items-center justify-center p-3 rounded-xl border text-center transition-all ${
                selectedProvider === 'auto'
                  ? 'bg-gradient-to-b from-cyan-500/20 to-violet-600/20 border-cyan-400/50 text-white shadow-lg shadow-cyan-500/10'
                  : 'bg-white/5 border-white/5 text-slate-400 hover:bg-white/10 hover:text-slate-200'
              }`}
            >
              <div className="flex items-center gap-1 font-bold text-xs">
                <span>⚡</span>
                <span>Auto-Cascade</span>
              </div>
              <span className="text-[10px] text-cyan-400 font-medium mt-0.5">Multi-Source</span>
            </button>

            {/* Targeted Provider Pills */}
            {providers.map((p) => {
              const isSelected = selectedProvider === p.id;
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => setSelectedProvider(p.id)}
                  className={`flex flex-col items-center justify-center p-3 rounded-xl border text-center transition-all ${
                    isSelected
                      ? 'bg-gradient-to-b from-violet-600/30 to-indigo-600/30 border-violet-400/50 text-white shadow-lg shadow-violet-500/10'
                      : 'bg-white/5 border-white/5 text-slate-400 hover:bg-white/10 hover:text-slate-200'
                  }`}
                >
                  <span className="font-bold text-xs">{p.name}</span>
                  <div className="flex items-center gap-1 mt-0.5">
                    {p.coolingDown ? (
                      <span className="text-[10px] text-amber-400 flex items-center gap-0.5">
                        <span className="w-1.5 h-1.5 rounded-full bg-amber-400"></span> Cooldown
                      </span>
                    ) : (
                      <span className="text-[10px] text-emerald-400 flex items-center gap-0.5">
                        <span className="w-1.5 h-1.5 rounded-full bg-emerald-400"></span> Online
                      </span>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* ── Main Configuration Panel ────────────────────────────────────── */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left Column: Target Inputs & Controls (7 cols) */}
        <div className="lg:col-span-7 space-y-5">
          <div className="bg-slate-900/80 backdrop-blur-xl border border-white/10 rounded-2xl p-6 shadow-xl space-y-5">
            {/* Anime Autocomplete Selector */}
            <div className="relative" ref={dropdownRef}>
              <label className="text-xs font-semibold text-slate-300 block mb-1.5">
                Target Anime Search & Selection
              </label>
              <div className="relative">
                <input
                  type="text"
                  value={searchTerm}
                  onChange={(e) => {
                    setSearchTerm(e.target.value);
                    setIsDropdownOpen(true);
                  }}
                  onFocus={() => setIsDropdownOpen(true)}
                  placeholder="Type anime title to search..."
                  className="w-full bg-slate-950/60 border border-white/15 rounded-xl px-4 py-2.5 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-cyan-400 focus:ring-1 focus:ring-cyan-400 transition-all"
                />
                {isAnimeLoading && (
                  <div className="absolute right-3.5 top-3">
                    <SparkleLoadingSpinner size="sm" />
                  </div>
                )}
              </div>

              {/* Autocomplete Dropdown */}
              <AnimatePresence>
                {isDropdownOpen && filteredAnime.length > 0 && (
                  <motion.div
                    initial={{ opacity: 0, y: -8 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -8 }}
                    className="absolute z-50 left-0 right-0 mt-2 bg-slate-900/95 backdrop-blur-2xl border border-white/15 rounded-xl shadow-2xl max-h-64 overflow-y-auto divide-y divide-white/5"
                  >
                    {filteredAnime.map((anime) => (
                      <div
                        key={anime.id}
                        onClick={() => handleSelectAnime(anime)}
                        className="p-3 hover:bg-white/10 cursor-pointer flex items-center gap-3 transition-colors"
                      >
                        {anime.poster_url ? (
                          <img
                            src={anime.poster_url}
                            alt={anime.title}
                            className="w-9 h-12 object-cover rounded-md shadow-sm flex-shrink-0"
                          />
                        ) : (
                          <div className="w-9 h-12 bg-white/5 rounded-md flex items-center justify-center text-xs text-slate-500 flex-shrink-0">
                            🎬
                          </div>
                        )}
                        <div className="min-w-0 flex-1">
                          <p className="text-sm font-semibold text-white truncate">{anime.title}</p>
                          <p className="text-xs text-slate-400 mt-0.5">
                            {anime.total_episodes ? `${anime.total_episodes} Total Episodes` : 'Episodes count unknown'} • {anime.status || 'Active'}
                          </p>
                        </div>
                      </div>
                    ))}
                  </motion.div>
                )}
              </AnimatePresence>
            </div>

            {/* Selected Anime Card */}
            {selectedAnime && (
              <div className="flex items-center justify-between p-3.5 bg-gradient-to-r from-violet-950/40 to-slate-900/60 border border-violet-500/20 rounded-xl">
                <div className="flex items-center gap-3 min-w-0">
                  {selectedAnime.poster_url && (
                    <img
                      src={selectedAnime.poster_url}
                      alt={selectedAnime.title}
                      className="w-10 h-14 object-cover rounded-lg shadow-md flex-shrink-0"
                    />
                  )}
                  <div className="min-w-0">
                    <p className="text-sm font-bold text-white truncate">{selectedAnime.title}</p>
                    <p className="text-xs text-slate-400 mt-0.5">
                      DB ID: <span className="font-mono text-[11px] text-slate-300">{selectedAnime.id.slice(0, 8)}...</span> • {selectedAnime.total_episodes || '—'} Eps
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    setSelectedAnime(null);
                    setSearchTerm('');
                  }}
                  className="text-xs text-slate-400 hover:text-white px-2 py-1 rounded-lg hover:bg-white/10 transition-colors"
                >
                  Clear
                </button>
              </div>
            )}

            {/* Scope Inputs */}
            {scrapeMode === 'single' ? (
              <div>
                <label className="text-xs font-semibold text-slate-300 block mb-1.5">
                  Episode Number
                </label>
                <input
                  type="number"
                  min="1"
                  max={selectedAnime?.total_episodes || 9999}
                  value={episodeNumber}
                  onChange={(e) => setEpisodeNumber(Math.max(1, parseInt(e.target.value, 10) || 1))}
                  className="w-full bg-slate-950/60 border border-white/15 rounded-xl px-4 py-2.5 text-sm text-white focus:outline-none focus:border-cyan-400"
                />
              </div>
            ) : (
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="text-xs font-semibold text-slate-300">
                    Episode Range
                  </label>
                  <span className="text-[11px] text-cyan-400 font-medium">
                    {parsedEpisodes.length} episode{parsedEpisodes.length !== 1 ? 's' : ''} queued
                  </span>
                </div>
                <input
                  type="text"
                  value={episodeRange}
                  onChange={(e) => setEpisodeRange(e.target.value)}
                  placeholder="e.g. 1-12 or 1-24 or 1,3,5"
                  className="w-full bg-slate-950/60 border border-white/15 rounded-xl px-4 py-2.5 text-sm text-white focus:outline-none focus:border-cyan-400"
                />

                {/* Range shortcut chips */}
                {selectedAnime && (
                  <div className="flex flex-wrap gap-1.5 mt-2">
                    <button
                      type="button"
                      onClick={() => setEpisodeRange('1-12')}
                      className="px-2.5 py-1 rounded-lg bg-white/5 hover:bg-white/10 text-[11px] font-medium text-slate-300 transition-colors"
                    >
                      1-12
                    </button>
                    {selectedAnime.total_episodes > 12 && (
                      <button
                        type="button"
                        onClick={() => setEpisodeRange(`13-${Math.min(24, selectedAnime.total_episodes)}`)}
                        className="px-2.5 py-1 rounded-lg bg-white/5 hover:bg-white/10 text-[11px] font-medium text-slate-300 transition-colors"
                      >
                        13-24
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setEpisodeRange(`1-${selectedAnime.total_episodes || 24}`)}
                      className="px-2.5 py-1 rounded-lg bg-white/5 hover:bg-white/10 text-[11px] font-medium text-slate-300 transition-colors"
                    >
                      All (1-{selectedAnime.total_episodes || 24})
                    </button>
                  </div>
                )}
              </div>
            )}

            {/* Tuning Options Grid */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-3 border-t border-white/10">
              <div>
                <label className="text-[11px] uppercase tracking-wider font-bold text-slate-400 block mb-1.5">
                  Audio Preference
                </label>
                <select
                  value={lang}
                  onChange={(e) => setLang(e.target.value as 'sub' | 'dub')}
                  className="w-full bg-slate-950/60 border border-white/15 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-cyan-400"
                >
                  <option value="sub">Subtitled (SUB)</option>
                  <option value="dub">Dubbed (DUB)</option>
                </select>
              </div>

              <div>
                <label className="text-[11px] uppercase tracking-wider font-bold text-slate-400 block mb-1.5">
                  Throttle Delay
                </label>
                <select
                  value={delayMs}
                  onChange={(e) => setDelayMs(parseInt(e.target.value, 10))}
                  className="w-full bg-slate-950/60 border border-white/15 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-cyan-400"
                >
                  <option value={500}>Fast (500ms)</option>
                  <option value={1000}>Balanced (1000ms)</option>
                  <option value={2000}>Gentle (2000ms)</option>
                </select>
              </div>

              <div className="flex flex-col justify-end">
                <label className="flex items-center gap-2 cursor-pointer pb-2">
                  <input
                    type="checkbox"
                    checked={overwriteExisting}
                    onChange={(e) => setOverwriteExisting(e.target.checked)}
                    className="w-4 h-4 rounded border-white/20 bg-slate-950/60 text-violet-600 focus:ring-0"
                  />
                  <span className="text-xs text-slate-300 select-none">Overwrite Servers</span>
                </label>
              </div>
            </div>

            {/* Action Buttons */}
            <div className="flex items-center gap-3 pt-3">
              {isRunning ? (
                <button
                  type="button"
                  onClick={handleStopScrape}
                  className="w-full py-3 rounded-xl font-bold text-sm bg-rose-600/80 hover:bg-rose-600 text-white transition-all shadow-lg shadow-rose-600/20 flex items-center justify-center gap-2"
                >
                  <span className="w-2.5 h-2.5 rounded-full bg-white animate-pulse"></span>
                  Stop / Abort Scraping
                </button>
              ) : (
                <button
                  type="button"
                  onClick={scrapeMode === 'single' ? () => handleSingleScrape() : handleBatchScrape}
                  disabled={!selectedAnime}
                  className={`w-full py-3 rounded-xl font-bold text-sm transition-all shadow-xl flex items-center justify-center gap-2 ${
                    selectedAnime
                      ? 'bg-gradient-to-r from-cyan-500 via-violet-600 to-indigo-600 text-white hover:opacity-95 shadow-violet-600/30 cursor-pointer'
                      : 'bg-white/10 text-slate-500 cursor-not-allowed'
                  }`}
                >
                  <span>🚀</span>
                  <span>
                    {scrapeMode === 'single'
                      ? `Scrape Episode ${episodeNumber}`
                      : `Start Batch Scrape (${parsedEpisodes.length} Episodes)`}
                  </span>
                </button>
              )}

              {scrapedEpisodesForModal.length > 0 && (
                <button
                  type="button"
                  onClick={() => setShowModal(true)}
                  className="px-4 py-3 rounded-xl font-bold text-xs bg-white/10 hover:bg-white/15 text-slate-200 border border-white/15 transition-all flex items-center gap-1.5 whitespace-nowrap"
                >
                  <span>📋</span>
                  <span>Results ({scrapedEpisodesForModal.length})</span>
                </button>
              )}
            </div>

            {/* Notification Banner */}
            {feedback && (
              <div
                className={`p-3 rounded-xl text-xs font-semibold flex items-center gap-2 ${
                  feedback.type === 'success'
                    ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
                    : 'bg-rose-500/20 text-rose-300 border border-rose-500/30'
                }`}
              >
                <span>{feedback.type === 'success' ? '✅' : '⚠️'}</span>
                <span>{feedback.message}</span>
              </div>
            )}
          </div>
        </div>

        {/* Right Column: Real-Time Terminal Log & Progress (5 cols) */}
        <div className="lg:col-span-5 space-y-5">
          <div className="bg-slate-950/80 backdrop-blur-xl border border-white/10 rounded-2xl p-5 shadow-xl flex flex-col h-[460px]">
            {/* Console Header */}
            <div className="flex items-center justify-between pb-3 border-b border-white/10">
              <div className="flex items-center gap-2">
                <div className="flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-full bg-rose-500 inline-block"></span>
                  <span className="w-2.5 h-2.5 rounded-full bg-amber-500 inline-block"></span>
                  <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 inline-block"></span>
                </div>
                <span className="font-mono text-xs font-bold text-slate-400 ml-1">Terminal Stream</span>
              </div>

              <button
                type="button"
                onClick={() => setLogs([])}
                className="text-[11px] text-slate-400 hover:text-slate-200 transition-colors"
              >
                Clear
              </button>
            </div>

            {/* Log Feed */}
            <div
              ref={logContainerRef}
              className="flex-1 overflow-y-auto p-3 space-y-1.5 font-mono text-[11px] leading-relaxed select-text"
            >
              {logs.length === 0 ? (
                <div className="h-full flex items-center justify-center text-slate-600 text-xs">
                  Awaiting scraper execution logs...
                </div>
              ) : (
                logs.map((log) => {
                  const color =
                    log.type === 'success'
                      ? 'text-emerald-400'
                      : log.type === 'error'
                      ? 'text-rose-400'
                      : log.type === 'warn'
                      ? 'text-amber-400'
                      : 'text-slate-300';
                  return (
                    <div key={log.id} className="flex items-start gap-2">
                      <span className="text-slate-600 select-none flex-shrink-0">[{log.time}]</span>
                      <span className={`${color} break-all`}>{log.text}</span>
                    </div>
                  );
                })
              )}
            </div>

            {/* Batch Progress Bar Footer */}
            {progressSummary && (
              <div className="pt-3 border-t border-white/10 mt-auto space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-slate-400">
                    Progress ({progressSummary.current}/{progressSummary.total})
                  </span>
                  <span className="font-bold text-cyan-400">
                    {progressSummary.percentage}%
                  </span>
                </div>
                <div className="w-full h-2 bg-white/5 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-gradient-to-r from-cyan-400 via-violet-500 to-indigo-500 transition-all duration-300"
                    style={{ width: `${progressSummary.percentage}%` }}
                  />
                </div>
                <div className="flex items-center justify-between text-[11px] text-slate-400">
                  <span className="text-emerald-400">✅ {progressSummary.successCount} Success</span>
                  <span className="text-rose-400">❌ {progressSummary.errorCount} Failed</span>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* ── Live Episode Status Cards Grid ──────────────────────────────── */}
      {Object.keys(episodeStates).length > 0 && (
        <div className="bg-slate-900/80 backdrop-blur-xl border border-white/10 rounded-2xl p-6 shadow-xl space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-white tracking-wide flex items-center gap-2">
              <span>Live Episode Grid</span>
              <span className="text-xs px-2 py-0.5 rounded-full bg-white/10 text-slate-300 font-normal">
                {Object.keys(episodeStates).length} Episodes
              </span>
            </h3>
            <span className="text-xs text-slate-400">Click any card to re-scrape individually</span>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-6 lg:grid-cols-8 gap-2.5">
            {Object.values(episodeStates).map((ep) => {
              const isSuccess = ep.status === 'success';
              const isScraping = ep.status === 'scraping';
              const isError = ep.status === 'error';

              const borderClass = isSuccess
                ? 'border-emerald-500/40 bg-emerald-950/20'
                : isScraping
                ? 'border-cyan-400/50 bg-cyan-950/20 animate-pulse'
                : isError
                ? 'border-rose-500/40 bg-rose-950/20'
                : 'border-white/10 bg-white/5';

              return (
                <div
                  key={ep.number}
                  onClick={() => !isRunning && handleSingleScrape(ep.number)}
                  className={`p-3 rounded-xl border transition-all cursor-pointer hover:scale-105 flex flex-col justify-between h-20 ${borderClass}`}
                  title={ep.message || `Episode ${ep.number}`}
                >
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-xs text-white">EP {ep.number}</span>
                    <span>
                      {isSuccess ? '✅' : isScraping ? '⚡' : isError ? '❌' : '⏳'}
                    </span>
                  </div>

                  <div className="text-[10px] truncate text-slate-400 mt-1">
                    {isSuccess ? (
                      <span className="text-emerald-300 font-semibold truncate block">
                        {ep.servers?.length || 1} Server{ep.servers?.length !== 1 ? 's' : ''}
                      </span>
                    ) : isScraping ? (
                      <span className="text-cyan-300 font-medium">Scraping...</span>
                    ) : isError ? (
                      <span className="text-rose-300 font-medium truncate block">Failed</span>
                    ) : (
                      'Pending'
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* ── Scraped Episodes Modal ───────────────────────────────────────── */}
      {showModal && selectedAnime && (
        <ScrapedEpisodesModal
          isOpen={showModal}
          onClose={() => setShowModal(false)}
          animeId={selectedAnime.id}
          animeTitle={selectedAnime.title}
          scrapedEpisodes={scrapedEpisodesForModal}
          failedEpisodes={failedEpisodesForModal}
          summary={{
            total: parsedEpisodes.length,
            successful: progressSummary?.successCount ?? scrapedEpisodesForModal.length,
            failed: progressSummary?.errorCount ?? failedEpisodesForModal.length,
            embeddingProtected: 0,
          }}
          onEpisodesAdded={() => {
            queryClient.invalidateQueries({ queryKey: ['admin-anime'] });
          }}
        />
      )}
    </div>
  );
};

export default UnifiedScraperHub;
