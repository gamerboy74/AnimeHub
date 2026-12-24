import React, { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { AdminGenresService } from '../../../../services/admin/genres';
import type {
  GenreStats,
  GenreBreakdownItem,
  IssueAnimeItem,
  FranchiseDivergence
} from '../../../../services/admin/genres';
import { SparkleLoadingSpinner } from '../../../../components/base/LoadingSpinner';
import { supabase } from '../../../../lib/database/supabase';

interface AnimeSearchItem {
  id: string;
  title: string;
  title_english?: string | null;
  poster_url?: string | null;
  genres: string[];
  mal_id?: number | null;
}

export default function AnimeGenresTool() {
  // Main view sub-tabs: 'catalog' | 'underTagged' | 'franchises' | 'editor'
  const [activeSubTab, setActiveSubTab] = useState<'catalog' | 'underTagged' | 'franchises' | 'editor'>('catalog');

  // Diagnostics & Stats
  const [loadingScan, setLoadingScan] = useState(false);
  const [stats, setStats] = useState<GenreStats | null>(null);
  const [genreBreakdown, setGenreBreakdown] = useState<GenreBreakdownItem[]>([]);
  const [issueAnime, setIssueAnime] = useState<IssueAnimeItem[]>([]);
  const [franchiseDivergences, setFranchiseDivergences] = useState<FranchiseDivergence[]>([]);
  const [canonicalGenres, setCanonicalGenres] = useState<string[]>([]);

  // Action status / feedback
  const [runningAction, setRunningAction] = useState<string | null>(null);
  const [actionFeedback, setActionFeedback] = useState<{ type: 'success' | 'error' | 'info'; message: string } | null>(null);

  // Genre Catalog view state
  const [genreSearch, setGenreSearch] = useState('');

  // Merge/Rename Modal State
  const [showMergeModal, setShowMergeModal] = useState(false);
  const [mergeSource, setMergeSource] = useState('');
  const [mergeTarget, setMergeTarget] = useState('');
  const [isMerging, setIsMerging] = useState(false);

  // Under-Tagged View Search/Filter
  const [issueSearch, setIssueSearch] = useState('');
  const [enrichingAnimeId, setEnrichingAnimeId] = useState<string | null>(null);

  // Single Anime Quick Tag Editor State
  const [animeSearchQuery, setAnimeSearchQuery] = useState('');
  const [animeSearchResults, setAnimeSearchResults] = useState<AnimeSearchItem[]>([]);
  const [searchingAnime, setSearchingAnime] = useState(false);
  const [selectedAnime, setSelectedAnime] = useState<AnimeSearchItem | null>(null);
  const [editorGenres, setEditorGenres] = useState<string[]>([]);
  const [customTagInput, setCustomTagInput] = useState('');
  const [savingAnimeGenres, setSavingAnimeGenres] = useState(false);

  // Load diagnostics & canonical list on mount
  useEffect(() => {
    loadScan();
    loadCanonical();
  }, []);

  const loadScan = async () => {
    setLoadingScan(true);
    try {
      const res = await AdminGenresService.scanGenres();
      if (res.success) {
        setStats(res.stats);
        setGenreBreakdown(res.genreBreakdown);
        setIssueAnime(res.issueAnime);
        setFranchiseDivergences(res.franchiseDivergences);
      } else {
        setActionFeedback({ type: 'error', message: res.error || 'Failed to scan genres' });
      }
    } catch (err: any) {
      setActionFeedback({ type: 'error', message: err.message || 'Error scanning genres' });
    } finally {
      setLoadingScan(false);
    }
  };

  const loadCanonical = async () => {
    const list = await AdminGenresService.getCanonicalGenres();
    setCanonicalGenres(list);
  };

  // Quick action runners
  const handleSanitize = async () => {
    setRunningAction('sanitize');
    setActionFeedback(null);
    try {
      const res = await AdminGenresService.sanitizeGenres();
      if (res.success) {
        setActionFeedback({ type: 'success', message: res.message || 'Sanitized successfully!' });
        await loadScan();
      } else {
        setActionFeedback({ type: 'error', message: res.error || 'Sanitization failed' });
      }
    } catch (err: any) {
      setActionFeedback({ type: 'error', message: err.message });
    } finally {
      setRunningAction(null);
    }
  };

  const handleHarmonize = async () => {
    setRunningAction('harmonize');
    setActionFeedback(null);
    try {
      const res = await AdminGenresService.harmonizeFranchises();
      if (res.success) {
        setActionFeedback({ type: 'success', message: res.message || 'Franchises harmonized!' });
        await loadScan();
      } else {
        setActionFeedback({ type: 'error', message: res.error || 'Harmonization failed' });
      }
    } catch (err: any) {
      setActionFeedback({ type: 'error', message: err.message });
    } finally {
      setRunningAction(null);
    }
  };

  const handleEnrichBatch = async () => {
    setRunningAction('enrich');
    setActionFeedback(null);
    try {
      const res = await AdminGenresService.enrichFromAniList(20);
      if (res.success) {
        setActionFeedback({ type: 'success', message: res.message || 'Enriched successfully!' });
        await loadScan();
      } else {
        setActionFeedback({ type: 'error', message: res.error || 'Enrichment failed' });
      }
    } catch (err: any) {
      setActionFeedback({ type: 'error', message: err.message });
    } finally {
      setRunningAction(null);
    }
  };

  const handleAutoFixAll = async () => {
    setRunningAction('all');
    setActionFeedback({ type: 'info', message: 'Running comprehensive Genre repair: Sanitize → Harmonize → Enrich...' });
    try {
      await AdminGenresService.sanitizeGenres();
      await AdminGenresService.harmonizeFranchises();
      const enrichRes = await AdminGenresService.enrichFromAniList(25);
      setActionFeedback({
        type: 'success',
        message: `All repairs completed successfully! ${enrichRes.message || ''}`
      });
      await loadScan();
    } catch (err: any) {
      setActionFeedback({ type: 'error', message: err.message || 'Auto-fix all encountered an error' });
    } finally {
      setRunningAction(null);
    }
  };

  // Single anime enrichment
  const handleEnrichSingleAnime = async (anime: IssueAnimeItem) => {
    setEnrichingAnimeId(anime.id);
    try {
      const res = await AdminGenresService.enrichFromAniList(1, anime.id);
      if (res.success) {
        setActionFeedback({ type: 'success', message: `Enriched "${anime.title}" from AniList!` });
        await loadScan();
      } else {
        setActionFeedback({ type: 'error', message: res.error || 'Could not enrich anime' });
      }
    } catch (err: any) {
      setActionFeedback({ type: 'error', message: err.message });
    } finally {
      setEnrichingAnimeId(null);
    }
  };

  // Merge / Rename
  const handleExecuteMerge = async () => {
    if (!mergeSource || !mergeTarget) return;
    setIsMerging(true);
    try {
      const res = await AdminGenresService.mergeOrRenameGenre(mergeSource, mergeTarget);
      if (res.success) {
        setActionFeedback({ type: 'success', message: res.message || 'Genre merged successfully!' });
        setShowMergeModal(false);
        setMergeSource('');
        setMergeTarget('');
        await loadScan();
      } else {
        setActionFeedback({ type: 'error', message: res.error || 'Merge failed' });
      }
    } catch (err: any) {
      setActionFeedback({ type: 'error', message: err.message });
    } finally {
      setIsMerging(false);
    }
  };

  // Search anime for Tag Editor
  useEffect(() => {
    const delayDebounce = setTimeout(async () => {
      if (!animeSearchQuery.trim()) {
        setAnimeSearchResults([]);
        return;
      }
      setSearchingAnime(true);
      try {
        const { data, error } = await supabase
          .from('anime')
          .select('id, title, title_english, poster_url, genres, mal_id')
          .or(`title.ilike.%${animeSearchQuery}%,title_english.ilike.%${animeSearchQuery}%`)
          .limit(8);

        if (!error && data) {
          setAnimeSearchResults(data as AnimeSearchItem[]);
        }
      } catch (e) {
        console.error(e);
      } finally {
        setSearchingAnime(false);
      }
    }, 280);

    return () => clearTimeout(delayDebounce);
  }, [animeSearchQuery]);

  const selectAnimeForEditing = (anime: AnimeSearchItem) => {
    setSelectedAnime(anime);
    setEditorGenres(anime.genres || []);
    setAnimeSearchQuery('');
    setAnimeSearchResults([]);
    setActiveSubTab('editor');
  };

  const removeGenreFromEditor = (genreToRemove: string) => {
    setEditorGenres(prev => prev.filter(g => g !== genreToRemove));
  };

  const addGenreToEditor = (genreToAdd: string) => {
    const trimmed = genreToAdd.trim();
    if (!trimmed) return;
    if (editorGenres.includes(trimmed)) return;
    setEditorGenres(prev => [...prev, trimmed].sort());
  };

  const handleAddCustomTag = (e: React.FormEvent) => {
    e.preventDefault();
    if (!customTagInput.trim()) return;
    addGenreToEditor(customTagInput);
    setCustomTagInput('');
  };

  const handleSaveAnimeGenres = async () => {
    if (!selectedAnime) return;
    setSavingAnimeGenres(true);
    try {
      const res = await AdminGenresService.updateAnimeGenres(selectedAnime.id, editorGenres);
      if (res.success) {
        setActionFeedback({
          type: 'success',
          message: `Saved ${editorGenres.length} genres for "${selectedAnime.title}"!`
        });
        setSelectedAnime(prev => prev ? { ...prev, genres: editorGenres } : null);
        await loadScan();
      } else {
        setActionFeedback({ type: 'error', message: res.error || 'Failed to save genres' });
      }
    } catch (err: any) {
      setActionFeedback({ type: 'error', message: err.message });
    } finally {
      setSavingAnimeGenres(false);
    }
  };

  // Health gauge computation
  const healthScore = stats?.healthScore ?? 100;
  const strokeDash = 2 * Math.PI * 40;
  const strokeOffset = strokeDash - (healthScore / 100) * strokeDash;

  const filteredGenres = genreBreakdown.filter(g =>
    g.name.toLowerCase().includes(genreSearch.toLowerCase())
  );

  const filteredIssues = issueAnime.filter(a =>
    a.title.toLowerCase().includes(issueSearch.toLowerCase()) ||
    (a.issue && a.issue.toLowerCase().includes(issueSearch.toLowerCase()))
  );

  return (
    <div className="space-y-8">
      {/* ── Top Diagnostics & Actions Banner ── */}
      <div className="bg-white/70 backdrop-blur-xl border border-white/60 rounded-3xl p-6 sm:p-8 shadow-xl shadow-slate-200/50 relative overflow-hidden">
        {/* Glow Accent */}
        <div className="absolute top-0 right-0 w-96 h-96 bg-gradient-to-br from-indigo-400/10 via-purple-400/10 to-transparent rounded-full blur-3xl pointer-events-none"></div>

        <div className="flex flex-col lg:flex-row items-start lg:items-center justify-between gap-6 relative z-10">
          <div className="flex items-center gap-5">
            {/* Health Meter Gauge */}
            <div className="relative w-24 h-24 flex-shrink-0 flex items-center justify-center">
              <svg className="w-full h-full -rotate-90 transform" viewBox="0 0 100 100">
                <circle
                  cx="50"
                  cy="50"
                  r="40"
                  className="stroke-slate-200"
                  strokeWidth="8"
                  fill="transparent"
                />
                <circle
                  cx="50"
                  cy="50"
                  r="40"
                  className={`transition-all duration-1000 ease-out ${
                    healthScore >= 90
                      ? 'stroke-emerald-500'
                      : healthScore >= 70
                      ? 'stroke-amber-500'
                      : 'stroke-rose-500'
                  }`}
                  strokeWidth="8"
                  strokeDasharray={strokeDash}
                  strokeDashoffset={strokeOffset}
                  strokeLinecap="round"
                  fill="transparent"
                />
              </svg>
              <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
                <span className="text-xl font-black text-slate-800 leading-none">
                  {loadingScan ? '...' : `${healthScore}%`}
                </span>
                <span className="text-[9px] font-mono uppercase text-slate-400 font-bold mt-0.5">Health</span>
              </div>
            </div>

            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-2xl font-black text-slate-800 tracking-tight">Anime Genres Manager</h2>
                <span className="px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider bg-indigo-100 text-indigo-700">
                  Diagnostics & Fixer
                </span>
              </div>
              <p className="text-slate-500 text-xs sm:text-sm mt-1 max-w-xl">
                Format and standardize tags, synchronize franchise sequels/prequels, resolve under-tagged titles with AniList, and manage taxonomy.
              </p>
            </div>
          </div>

          {/* Quick Healing Action Buttons */}
          <div className="flex flex-wrap items-center gap-2.5 w-full lg:w-auto">
            <button
              onClick={handleAutoFixAll}
              disabled={!!runningAction || loadingScan}
              className="px-5 py-3 bg-gradient-to-r from-emerald-600 via-teal-600 to-emerald-700 hover:from-emerald-700 hover:to-teal-800 text-white rounded-2xl text-xs font-black transition-all shadow-md shadow-emerald-600/20 flex items-center gap-2 hover:scale-105 active:scale-95 disabled:opacity-50"
              title="Run complete sequence: sanitize formatting, synchronize franchises, and enrich from AniList"
            >
              {runningAction === 'all' ? (
                <SparkleLoadingSpinner className="w-4 h-4 text-white" />
              ) : (
                <i className="ri-magic-line text-sm"></i>
              )}
              <span>Auto-Fix All</span>
            </button>

            <button
              onClick={handleSanitize}
              disabled={!!runningAction || loadingScan}
              className="px-4 py-3 bg-white hover:bg-slate-50 border border-slate-200/80 text-slate-700 hover:text-indigo-600 rounded-2xl text-xs font-black transition-all shadow-sm flex items-center gap-1.5 hover:scale-105 active:scale-95 disabled:opacity-50"
              title="Clean up formatting, title casing, whitespace, and duplicates"
            >
              {runningAction === 'sanitize' ? (
                <SparkleLoadingSpinner className="w-3.5 h-3.5 text-indigo-600" />
              ) : (
                <i className="ri-brush-line text-sm"></i>
              )}
              <span>Sanitize</span>
            </button>

            <button
              onClick={handleHarmonize}
              disabled={!!runningAction || loadingScan}
              className="px-4 py-3 bg-white hover:bg-slate-50 border border-slate-200/80 text-slate-700 hover:text-purple-600 rounded-2xl text-xs font-black transition-all shadow-sm flex items-center gap-1.5 hover:scale-105 active:scale-95 disabled:opacity-50"
              title="Propagate core genres across all seasons in each franchise"
            >
              {runningAction === 'harmonize' ? (
                <SparkleLoadingSpinner className="w-3.5 h-3.5 text-purple-600" />
              ) : (
                <i className="ri-git-branch-line text-sm"></i>
              )}
              <span>Harmonize</span>
            </button>

            <button
              onClick={handleEnrichBatch}
              disabled={!!runningAction || loadingScan}
              className="px-4 py-3 bg-white hover:bg-slate-50 border border-slate-200/80 text-slate-700 hover:text-blue-600 rounded-2xl text-xs font-black transition-all shadow-sm flex items-center gap-1.5 hover:scale-105 active:scale-95 disabled:opacity-50"
              title="Pull canonical genre tags from AniList for under-tagged anime"
            >
              {runningAction === 'enrich' ? (
                <SparkleLoadingSpinner className="w-3.5 h-3.5 text-blue-600" />
              ) : (
                <i className="ri-download-cloud-2-line text-sm"></i>
              )}
              <span>Enrich AniList</span>
            </button>

            <button
              onClick={loadScan}
              disabled={loadingScan || !!runningAction}
              className="p-3 bg-white hover:bg-slate-50 border border-slate-200/80 text-slate-600 hover:text-slate-900 rounded-2xl transition-all shadow-sm hover:scale-105 active:scale-95 disabled:opacity-50"
              title="Refresh Scan Diagnostics"
            >
              <i className={`ri-refresh-line text-base ${loadingScan ? 'animate-spin' : ''}`}></i>
            </button>
          </div>
        </div>

        {/* Feedback notification banner */}
        <AnimatePresence>
          {actionFeedback && (
            <motion.div
              initial={{ opacity: 0, y: -8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              className={`mt-6 p-4 rounded-2xl text-xs font-bold flex items-center justify-between gap-3 border shadow-sm ${
                actionFeedback.type === 'success'
                  ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                  : actionFeedback.type === 'error'
                  ? 'bg-rose-50 text-rose-800 border-rose-200'
                  : 'bg-indigo-50 text-indigo-800 border-indigo-200'
              }`}
            >
              <div className="flex items-center gap-2">
                <i
                  className={`text-base ${
                    actionFeedback.type === 'success'
                      ? 'ri-checkbox-circle-fill text-emerald-600'
                      : actionFeedback.type === 'error'
                      ? 'ri-error-warning-fill text-rose-600'
                      : 'ri-information-fill text-indigo-600'
                  }`}
                ></i>
                <span>{actionFeedback.message}</span>
              </div>
              <button
                onClick={() => setActionFeedback(null)}
                className="hover:opacity-75 transition-opacity text-sm p-1"
              >
                <i className="ri-close-line"></i>
              </button>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Diagnostic Metrics Grid */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 mt-6">
          <div className="bg-slate-50/80 border border-slate-200/60 rounded-2xl p-3.5">
            <span className="text-[10px] font-mono uppercase text-slate-400 font-bold block">Total Anime</span>
            <span className="text-xl font-black text-slate-800 mt-1 block">
              {stats?.totalAnime ?? '—'}
            </span>
          </div>

          <div className="bg-slate-50/80 border border-slate-200/60 rounded-2xl p-3.5">
            <span className="text-[10px] font-mono uppercase text-slate-400 font-bold block">Unique Genres</span>
            <span className="text-xl font-black text-indigo-600 mt-1 block">
              {stats?.uniqueGenresCount ?? '—'}
            </span>
          </div>

          <div className="bg-slate-50/80 border border-slate-200/60 rounded-2xl p-3.5">
            <span className="text-[10px] font-mono uppercase text-slate-400 font-bold block">Missing Genres</span>
            <span className={`text-xl font-black mt-1 block ${stats?.emptyGenresCount ? 'text-rose-600' : 'text-emerald-600'}`}>
              {stats?.emptyGenresCount ?? 0}
            </span>
          </div>

          <div className="bg-slate-50/80 border border-slate-200/60 rounded-2xl p-3.5">
            <span className="text-[10px] font-mono uppercase text-slate-400 font-bold block">Under-Tagged (&le;1)</span>
            <span className={`text-xl font-black mt-1 block ${stats?.underTaggedCount ? 'text-amber-600' : 'text-emerald-600'}`}>
              {stats?.underTaggedCount ?? 0}
            </span>
          </div>

          <div className="bg-slate-50/80 border border-slate-200/60 rounded-2xl p-3.5">
            <span className="text-[10px] font-mono uppercase text-slate-400 font-bold block">Formatting Issues</span>
            <span className={`text-xl font-black mt-1 block ${stats?.formattingIssuesCount ? 'text-amber-600' : 'text-emerald-600'}`}>
              {stats?.formattingIssuesCount ?? 0}
            </span>
          </div>

          <div className="bg-slate-50/80 border border-slate-200/60 rounded-2xl p-3.5">
            <span className="text-[10px] font-mono uppercase text-slate-400 font-bold block">Franchise Mismatches</span>
            <span className={`text-xl font-black mt-1 block ${stats?.franchiseDivergenceCount ? 'text-purple-600' : 'text-emerald-600'}`}>
              {stats?.franchiseDivergenceCount ?? 0}
            </span>
          </div>
        </div>
      </div>

      {/* ── Sub-Tab Selector Navigation ── */}
      <div className="flex items-center gap-2 p-1.5 bg-slate-200/50 backdrop-blur-md rounded-2xl border border-slate-300/80 w-fit max-w-full overflow-x-auto shadow-inner">
        <button
          onClick={() => setActiveSubTab('catalog')}
          className={`flex items-center gap-2 px-5 py-2.5 rounded-xl text-xs font-black transition-all ${
            activeSubTab === 'catalog'
              ? 'bg-white text-indigo-700 shadow-md shadow-slate-200/80 scale-[1.02]'
              : 'text-slate-600 hover:text-slate-900 hover:bg-white/50'
          }`}
        >
          <i className="ri-price-tag-3-line text-sm"></i>
          <span>Genre Catalog ({genreBreakdown.length})</span>
        </button>

        <button
          onClick={() => setActiveSubTab('underTagged')}
          className={`flex items-center gap-2 px-5 py-2.5 rounded-xl text-xs font-black transition-all ${
            activeSubTab === 'underTagged'
              ? 'bg-white text-indigo-700 shadow-md shadow-slate-200/80 scale-[1.02]'
              : 'text-slate-600 hover:text-slate-900 hover:bg-white/50'
          }`}
        >
          <i className="ri-error-warning-line text-sm"></i>
          <span>Under-Tagged & Issues ({issueAnime.length})</span>
        </button>

        <button
          onClick={() => setActiveSubTab('franchises')}
          className={`flex items-center gap-2 px-5 py-2.5 rounded-xl text-xs font-black transition-all ${
            activeSubTab === 'franchises'
              ? 'bg-white text-indigo-700 shadow-md shadow-slate-200/80 scale-[1.02]'
              : 'text-slate-600 hover:text-slate-900 hover:bg-white/50'
          }`}
        >
          <i className="ri-git-merge-line text-sm"></i>
          <span>Franchise Divergences ({franchiseDivergences.length})</span>
        </button>

        <button
          onClick={() => setActiveSubTab('editor')}
          className={`flex items-center gap-2 px-5 py-2.5 rounded-xl text-xs font-black transition-all ${
            activeSubTab === 'editor'
              ? 'bg-white text-indigo-700 shadow-md shadow-slate-200/80 scale-[1.02]'
              : 'text-slate-600 hover:text-slate-900 hover:bg-white/50'
          }`}
        >
          <i className="ri-edit-circle-line text-sm"></i>
          <span>Single Anime Tag Editor {selectedAnime ? `(${selectedAnime.title.slice(0, 14)}...)` : ''}</span>
        </button>
      </div>

      {/* ── SubTab 1: Genre Catalog & Frequency Grid ── */}
      {activeSubTab === 'catalog' && (
        <div className="bg-white/80 backdrop-blur-xl border border-white/60 rounded-3xl p-6 shadow-xl shadow-slate-200/40 space-y-6">
          <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 pb-4 border-b border-slate-100">
            <div>
              <h3 className="text-lg font-black text-slate-800">Catalog Genres & Frequencies</h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Overview of all genres tagged across catalog titles. Canonical anime genres are highlighted.
              </p>
            </div>

            <div className="flex items-center gap-3 w-full sm:w-auto">
              <div className="relative flex-1 sm:w-64">
                <i className="ri-search-line absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400 text-xs"></i>
                <input
                  type="text"
                  placeholder="Filter genres..."
                  value={genreSearch}
                  onChange={e => setGenreSearch(e.target.value)}
                  className="w-full pl-9 pr-4 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500"
                />
              </div>

              <button
                onClick={() => setShowMergeModal(true)}
                className="px-4 py-2 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200/60 rounded-xl text-xs font-black transition-all flex items-center gap-1.5 shadow-sm hover:scale-105 active:scale-95 flex-shrink-0"
              >
                <i className="ri-split-cells-horizontal text-sm"></i>
                <span>Merge / Rename</span>
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4">
            {filteredGenres.map(g => (
              <div
                key={g.name}
                className="bg-white border border-slate-200/70 hover:border-indigo-300 rounded-2xl p-4 shadow-sm hover:shadow-md transition-all group flex items-center justify-between"
              >
                <div className="space-y-1">
                  <div className="flex items-center gap-1.5">
                    <span className="font-extrabold text-sm text-slate-800 group-hover:text-indigo-600 transition-colors">
                      {g.name}
                    </span>
                    {g.isCanonical && (
                      <span className="w-2 h-2 rounded-full bg-emerald-500" title="Canonical Anime Genre"></span>
                    )}
                  </div>
                  <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">
                    {g.isCanonical ? 'Canonical Genre' : 'Custom / Secondary'}
                  </span>
                </div>

                <div className="flex items-center gap-2">
                  <span className="px-2.5 py-1 bg-indigo-50 text-indigo-700 font-mono text-xs font-black rounded-lg">
                    {g.count}
                  </span>
                  <button
                    onClick={() => {
                      setMergeSource(g.name);
                      setShowMergeModal(true);
                    }}
                    className="opacity-0 group-hover:opacity-100 w-7 h-7 rounded-lg hover:bg-slate-100 text-slate-400 hover:text-slate-700 flex items-center justify-center transition-all"
                    title={`Rename or merge "${g.name}"`}
                  >
                    <i className="ri-more-2-line text-xs"></i>
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* ── SubTab 2: Under-Tagged & Issue Anime Table ── */}
      {activeSubTab === 'underTagged' && (
        <div className="bg-white/80 backdrop-blur-xl border border-white/60 rounded-3xl p-6 shadow-xl shadow-slate-200/40 space-y-6">
          <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 pb-4 border-b border-slate-100">
            <div>
              <h3 className="text-lg font-black text-slate-800">Under-Tagged & Issue Titles</h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Anime with 0 or 1 genre tags, or formatting anomalies. Enrich instantly from AniList GraphQL or edit tags manually.
              </p>
            </div>

            <div className="relative w-full sm:w-72">
              <i className="ri-search-line absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400 text-xs"></i>
              <input
                type="text"
                placeholder="Search issue titles..."
                value={issueSearch}
                onChange={e => setIssueSearch(e.target.value)}
                className="w-full pl-9 pr-4 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500"
              />
            </div>
          </div>

          {filteredIssues.length === 0 ? (
            <div className="py-16 text-center">
              <div className="w-16 h-16 rounded-full bg-emerald-50 text-emerald-600 flex items-center justify-center mx-auto mb-3 text-2xl shadow-inner">
                <i className="ri-shield-check-line"></i>
              </div>
              <h4 className="font-black text-slate-800 text-base">All Anime Properly Tagged!</h4>
              <p className="text-xs text-slate-500 max-w-sm mx-auto mt-1">
                Zero under-tagged anime found. Every catalog title currently has 2 or more clean canonical genre tags.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200/70 text-slate-400 font-mono uppercase text-[10px]">
                    <th className="py-3 px-4">Anime</th>
                    <th className="py-3 px-4">Issue Description</th>
                    <th className="py-3 px-4">Current Genres</th>
                    <th className="py-3 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredIssues.map(anime => (
                    <tr key={anime.id} className="hover:bg-slate-50/60 transition-colors">
                      <td className="py-3 px-4">
                        <div className="flex items-center gap-3">
                          <div className="w-10 h-14 rounded-lg bg-slate-100 border border-slate-200 overflow-hidden flex-shrink-0">
                            {anime.poster_url ? (
                              <img
                                src={anime.poster_url}
                                alt={anime.title}
                                className="w-full h-full object-cover"
                              />
                            ) : (
                              <div className="w-full h-full flex items-center justify-center text-slate-300">
                                <i className="ri-movie-2-line text-lg"></i>
                              </div>
                            )}
                          </div>
                          <div>
                            <span className="font-extrabold text-slate-800 block text-xs max-w-xs truncate">
                              {anime.title}
                            </span>
                            {anime.mal_id && (
                              <span className="text-[10px] font-mono text-slate-400">
                                MAL ID: {anime.mal_id}
                              </span>
                            )}
                          </div>
                        </div>
                      </td>

                      <td className="py-3 px-4">
                        <span className="px-2 py-0.5 rounded-md font-bold text-[10px] uppercase tracking-wider bg-amber-100 text-amber-800">
                          {anime.issue}
                        </span>
                      </td>

                      <td className="py-3 px-4">
                        <div className="flex flex-wrap gap-1 max-w-sm">
                          {anime.genres && anime.genres.length > 0 ? (
                            anime.genres.map((g, idx) => (
                              <span
                                key={idx}
                                className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 font-semibold text-[11px]"
                              >
                                {g}
                              </span>
                            ))
                          ) : (
                            <span className="text-rose-500 font-bold text-[11px]">None (Empty)</span>
                          )}
                        </div>
                      </td>

                      <td className="py-3 px-4 text-right">
                        <div className="flex items-center justify-end gap-2">
                          <button
                            onClick={() => handleEnrichSingleAnime(anime)}
                            disabled={enrichingAnimeId === anime.id}
                            className="px-3 py-1.5 bg-blue-50 hover:bg-blue-100 text-blue-700 rounded-xl font-extrabold text-xs transition-all flex items-center gap-1 shadow-sm hover:scale-105 active:scale-95 disabled:opacity-50"
                            title="Fetch canonical genres from AniList"
                          >
                            {enrichingAnimeId === anime.id ? (
                              <SparkleLoadingSpinner className="w-3.5 h-3.5 text-blue-600" />
                            ) : (
                              <i className="ri-download-cloud-2-line text-xs"></i>
                            )}
                            <span>Enrich</span>
                          </button>

                          <button
                            onClick={() =>
                              selectAnimeForEditing({
                                id: anime.id,
                                title: anime.title,
                                poster_url: anime.poster_url,
                                genres: anime.genres || [],
                                mal_id: anime.mal_id
                              })
                            }
                            className="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl font-extrabold text-xs transition-all flex items-center gap-1 hover:scale-105 active:scale-95"
                          >
                            <i className="ri-edit-line text-xs"></i>
                            <span>Edit</span>
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* ── SubTab 3: Franchise Divergences View ── */}
      {activeSubTab === 'franchises' && (
        <div className="bg-white/80 backdrop-blur-xl border border-white/60 rounded-3xl p-6 shadow-xl shadow-slate-200/40 space-y-6">
          <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 pb-4 border-b border-slate-100">
            <div>
              <h3 className="text-lg font-black text-slate-800">Franchise Genre Divergences</h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Identifies franchises where sequels or spin-offs are missing core genres present in other seasons.
              </p>
            </div>

            <button
              onClick={handleHarmonize}
              disabled={!!runningAction}
              className="px-4 py-2 bg-gradient-to-r from-purple-600 to-indigo-600 hover:from-purple-700 hover:to-indigo-700 text-white rounded-xl text-xs font-black transition-all shadow-md shadow-purple-600/20 flex items-center gap-1.5 hover:scale-105 active:scale-95 disabled:opacity-50"
            >
              {runningAction === 'harmonize' ? (
                <SparkleLoadingSpinner className="w-3.5 h-3.5 text-white" />
              ) : (
                <i className="ri-git-branch-line text-sm"></i>
              )}
              <span>Harmonize All Franchises</span>
            </button>
          </div>

          {franchiseDivergences.length === 0 ? (
            <div className="py-16 text-center">
              <div className="w-16 h-16 rounded-full bg-emerald-50 text-emerald-600 flex items-center justify-center mx-auto mb-3 text-2xl shadow-inner">
                <i className="ri-checkbox-circle-line"></i>
              </div>
              <h4 className="font-black text-slate-800 text-base">Franchise Genres Completely Synchronized!</h4>
              <p className="text-xs text-slate-500 max-w-sm mx-auto mt-1">
                Every prequel, sequel, and season across all catalog franchises currently shares uniform core genre tags.
              </p>
            </div>
          ) : (
            <div className="space-y-4">
              {franchiseDivergences.map((group, idx) => (
                <div
                  key={idx}
                  className="bg-white border border-slate-200/80 rounded-2xl p-5 shadow-sm space-y-4"
                >
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-100 pb-3">
                    <div>
                      <span className="font-black text-slate-800 text-sm capitalize">
                        {group.franchiseBase}
                      </span>
                      <span className="text-[10px] font-mono text-slate-400 ml-2">
                        ({group.totalSeasons} seasons in DB, {group.mismatchedCount} missing tags)
                      </span>
                    </div>

                    <div className="flex flex-wrap gap-1 items-center">
                      <span className="text-[10px] font-bold text-slate-400 uppercase mr-1">Franchise Core:</span>
                      {group.franchiseGenres.map(fg => (
                        <span key={fg} className="px-2 py-0.5 rounded-md bg-purple-50 text-purple-700 font-bold text-[10px]">
                          {fg}
                        </span>
                      ))}
                    </div>
                  </div>

                  <div className="space-y-2">
                    {group.anime.map(m => (
                      <div
                        key={m.id}
                        className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 p-2.5 rounded-xl bg-slate-50 text-xs border border-slate-150"
                      >
                        <span className="font-bold text-slate-800">{m.title}</span>

                        <div className="flex items-center gap-2">
                          <span className="text-rose-500 font-bold text-[10px]">Missing:</span>
                          <div className="flex flex-wrap gap-1">
                            {m.missingFranchiseGenres.map(mg => (
                              <span key={mg} className="px-2 py-0.5 rounded-md bg-rose-50 text-rose-700 font-bold text-[10px] border border-rose-200/60">
                                +{mg}
                              </span>
                            ))}
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* ── SubTab 4: Single Anime Quick Tag Editor ── */}
      {activeSubTab === 'editor' && (
        <div className="bg-white/80 backdrop-blur-xl border border-white/60 rounded-3xl p-6 shadow-xl shadow-slate-200/40 space-y-6">
          <div>
            <h3 className="text-lg font-black text-slate-800">Single Anime Tag Editor</h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Search any anime in your catalog to view, add, or remove genre tags interactively.
            </p>
          </div>

          {/* Anime Search Bar */}
          <div className="relative max-w-xl">
            <i className="ri-search-line absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400 text-sm"></i>
            <input
              type="text"
              placeholder="Search anime title to edit genres..."
              value={animeSearchQuery}
              onChange={e => setAnimeSearchQuery(e.target.value)}
              className="w-full pl-10 pr-4 py-3 bg-white border border-slate-200 rounded-2xl text-xs sm:text-sm font-semibold focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 shadow-sm"
            />
            {searchingAnime && (
              <div className="absolute right-3.5 top-1/2 -translate-y-1/2">
                <SparkleLoadingSpinner className="w-4 h-4 text-indigo-600" />
              </div>
            )}

            {/* Dropdown Results */}
            {animeSearchResults.length > 0 && (
              <div className="absolute top-full left-0 right-0 mt-2 bg-white border border-slate-200 rounded-2xl shadow-xl z-20 max-h-64 overflow-y-auto divide-y divide-slate-100">
                {animeSearchResults.map(anime => (
                  <button
                    key={anime.id}
                    onClick={() => selectAnimeForEditing(anime)}
                    className="w-full p-3 flex items-center gap-3 hover:bg-slate-50 transition-colors text-left"
                  >
                    <div className="w-8 h-11 rounded bg-slate-100 overflow-hidden flex-shrink-0">
                      {anime.poster_url && (
                        <img src={anime.poster_url} alt={anime.title} className="w-full h-full object-cover" />
                      )}
                    </div>
                    <div>
                      <span className="font-extrabold text-xs text-slate-800 block truncate">
                        {anime.title}
                      </span>
                      <span className="text-[10px] text-slate-400">
                        {anime.genres?.join(', ') || 'No genres'}
                      </span>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Selected Anime Editor Workspace */}
          {selectedAnime ? (
            <div className="bg-slate-50/70 border border-slate-200/80 rounded-2xl p-6 space-y-6">
              <div className="flex items-center gap-4">
                <div className="w-14 h-20 rounded-xl bg-slate-200 overflow-hidden shadow-sm flex-shrink-0">
                  {selectedAnime.poster_url && (
                    <img src={selectedAnime.poster_url} alt={selectedAnime.title} className="w-full h-full object-cover" />
                  )}
                </div>
                <div>
                  <h4 className="font-black text-slate-800 text-base">{selectedAnime.title}</h4>
                  {selectedAnime.title_english && (
                    <p className="text-xs text-slate-400 font-semibold">{selectedAnime.title_english}</p>
                  )}
                  <span className="text-[10px] font-mono text-slate-400 mt-1 block">
                    ID: {selectedAnime.id} {selectedAnime.mal_id ? `• MAL ID: ${selectedAnime.mal_id}` : ''}
                  </span>
                </div>
              </div>

              {/* Current Active Tags */}
              <div className="space-y-2">
                <label className="text-[11px] font-mono uppercase text-slate-400 font-bold block">
                  Active Genres ({editorGenres.length}) — Click &times; to remove:
                </label>
                <div className="flex flex-wrap gap-2 p-3 bg-white border border-slate-200 rounded-xl min-h-[48px] items-center">
                  {editorGenres.length === 0 ? (
                    <span className="text-xs text-slate-400 font-semibold italic">No genres assigned yet.</span>
                  ) : (
                    editorGenres.map(genre => (
                      <span
                        key={genre}
                        className="inline-flex items-center gap-1.5 px-3 py-1 rounded-xl bg-indigo-50 text-indigo-700 border border-indigo-200/50 font-extrabold text-xs shadow-sm hover:bg-rose-50 hover:text-rose-700 hover:border-rose-200 transition-colors cursor-pointer group"
                        onClick={() => removeGenreFromEditor(genre)}
                        title="Click to remove"
                      >
                        <span>{genre}</span>
                        <i className="ri-close-line text-slate-400 group-hover:text-rose-600"></i>
                      </span>
                    ))
                  )}
                </div>
              </div>

              {/* Add Standard Canonical Genre Chips */}
              <div className="space-y-2">
                <label className="text-[11px] font-mono uppercase text-slate-400 font-bold block">
                  Quick Add Standard Genres:
                </label>
                <div className="flex flex-wrap gap-1.5">
                  {canonicalGenres.map(cg => {
                    const isSelected = editorGenres.includes(cg);
                    return (
                      <button
                        key={cg}
                        onClick={() => (isSelected ? removeGenreFromEditor(cg) : addGenreToEditor(cg))}
                        className={`px-3 py-1 rounded-xl text-xs font-bold transition-all ${
                          isSelected
                            ? 'bg-indigo-600 text-white shadow-sm scale-[1.02]'
                            : 'bg-white hover:bg-slate-100 text-slate-700 border border-slate-200'
                        }`}
                      >
                        {isSelected ? '✓ ' : '+ '}
                        {cg}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Add Custom Tag Form */}
              <form onSubmit={handleAddCustomTag} className="flex gap-2 max-w-md">
                <input
                  type="text"
                  placeholder="Add custom tag (e.g. Isekai, Shounen)..."
                  value={customTagInput}
                  onChange={e => setCustomTagInput(e.target.value)}
                  className="flex-1 px-3.5 py-2 bg-white border border-slate-200 rounded-xl text-xs font-semibold focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500"
                />
                <button
                  type="submit"
                  className="px-4 py-2 bg-slate-800 hover:bg-slate-900 text-white rounded-xl text-xs font-bold transition-all shadow-sm hover:scale-105 active:scale-95"
                >
                  Add
                </button>
              </form>

              {/* Save Button */}
              <div className="pt-2 flex items-center justify-end gap-3 border-t border-slate-200">
                <button
                  onClick={() => setSelectedAnime(null)}
                  className="px-4 py-2 text-xs font-bold text-slate-500 hover:text-slate-800"
                >
                  Cancel
                </button>
                <button
                  onClick={handleSaveAnimeGenres}
                  disabled={savingAnimeGenres}
                  className="px-6 py-2.5 bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700 text-white rounded-xl text-xs font-black transition-all shadow-md shadow-indigo-600/20 flex items-center gap-1.5 hover:scale-105 active:scale-95 disabled:opacity-50"
                >
                  {savingAnimeGenres ? (
                    <SparkleLoadingSpinner className="w-3.5 h-3.5 text-white" />
                  ) : (
                    <i className="ri-save-line text-sm"></i>
                  )}
                  <span>Save Changes</span>
                </button>
              </div>
            </div>
          ) : (
            <div className="py-12 text-center bg-slate-50/50 rounded-2xl border border-dashed border-slate-200">
              <i className="ri-search-eye-line text-3xl text-slate-300 block mb-2"></i>
              <p className="text-xs text-slate-500 font-semibold">
                Use the search box above to pick an anime to edit its genres.
              </p>
            </div>
          )}
        </div>
      )}

      {/* ── Merge / Rename Modal ── */}
      <AnimatePresence>
        {showMergeModal && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-sm">
            <motion.div
              initial={{ opacity: 0, scale: 0.95, y: 10 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 10 }}
              className="bg-white border border-slate-200 w-full max-w-md rounded-3xl p-6 shadow-2xl space-y-6"
            >
              <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                <div className="flex items-center gap-2">
                  <div className="w-8 h-8 rounded-xl bg-indigo-50 text-indigo-600 flex items-center justify-center">
                    <i className="ri-split-cells-horizontal text-base"></i>
                  </div>
                  <h4 className="font-black text-slate-800 text-base">Merge or Rename Genre</h4>
                </div>
                <button
                  onClick={() => setShowMergeModal(false)}
                  className="w-8 h-8 rounded-lg hover:bg-slate-100 text-slate-400 hover:text-slate-700 flex items-center justify-center"
                >
                  <i className="ri-close-line text-lg"></i>
                </button>
              </div>

              <div className="space-y-4">
                <p className="text-xs text-slate-500">
                  Replace all occurrences of a source genre with the target genre across all anime in the database.
                </p>

                <div className="space-y-1.5">
                  <label className="text-[10px] font-mono uppercase text-slate-400 font-bold block">
                    Source Genre to Replace
                  </label>
                  <input
                    type="text"
                    placeholder="e.g. Thriller"
                    value={mergeSource}
                    onChange={e => setMergeSource(e.target.value)}
                    className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500"
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="text-[10px] font-mono uppercase text-slate-400 font-bold block">
                    Target Genre to Merge Into
                  </label>
                  <input
                    type="text"
                    placeholder="e.g. Suspense"
                    value={mergeTarget}
                    onChange={e => setMergeTarget(e.target.value)}
                    className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500"
                  />
                </div>
              </div>

              <div className="flex items-center justify-end gap-3 pt-2">
                <button
                  onClick={() => setShowMergeModal(false)}
                  className="px-4 py-2 text-xs font-bold text-slate-500 hover:text-slate-800"
                >
                  Cancel
                </button>
                <button
                  onClick={handleExecuteMerge}
                  disabled={isMerging || !mergeSource || !mergeTarget}
                  className="px-5 py-2.5 bg-gradient-to-r from-indigo-600 to-purple-600 hover:from-indigo-700 hover:to-purple-700 text-white rounded-xl text-xs font-black transition-all shadow-md shadow-indigo-600/20 flex items-center gap-1.5 disabled:opacity-50"
                >
                  {isMerging ? (
                    <SparkleLoadingSpinner className="w-3.5 h-3.5 text-white" />
                  ) : (
                    <i className="ri-check-line text-sm"></i>
                  )}
                  <span>Execute Merge</span>
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
}
