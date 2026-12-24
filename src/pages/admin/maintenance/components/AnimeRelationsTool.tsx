import React, { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { AdminRelationsService } from '../../../../services/admin/relations';
import { SparkleLoadingSpinner } from '../../../../components/base/LoadingSpinner';
import { supabase } from '../../../../lib/database/supabase';

interface AnimeItem {
  id: string;
  title: string;
  title_english?: string | null;
  poster_url?: string | null;
  year?: number | null;
  type?: string | null;
  status?: string | null;
  mal_id?: number | null;
}

interface RelationItem {
  id: string;
  anime_id: string;
  related_anime_id: string;
  relation_type: string;
  title?: string;
  format?: string;
  poster_url?: string;
  year?: number;
  is_local?: boolean;
  anime?: {
    id: string;
    title: string;
    poster_url?: string;
  };
  related_anime?: {
    id: string;
    title: string;
    poster_url?: string;
  };
}

export default function AnimeRelationsTool() {
  // Main view tabs: 'browse' | 'missing' | 'manual' | 'inspector'
  const [activeSubTab, setActiveSubTab] = useState<'browse' | 'missing' | 'manual' | 'inspector'>('browse');

  // Diagnostics & Stats
  const [loadingScan, setLoadingScan] = useState(false);
  const [stats, setStats] = useState<any>(null);
  const [actionFeedback, setActionFeedback] = useState<{ type: 'success' | 'error' | 'info'; message: string } | null>(null);

  // Active running operation state
  const [runningAction, setRunningAction] = useState<string | null>(null);

  // Relations browse list state
  const [relations, setRelations] = useState<RelationItem[]>([]);
  const [loadingRelations, setLoadingRelations] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedTypeFilter, setSelectedTypeFilter] = useState('ALL');
  const [linkFilter, setLinkFilter] = useState<'all' | 'local' | 'external'>('all');
  const [page, setPage] = useState(1);
  const [totalRelationsCount, setTotalRelationsCount] = useState(0);

  // Anime with 0 relations
  const [missingAnimeList, setMissingAnimeList] = useState<AnimeItem[]>([]);
  // Manual relation builder state
  const [allAnimeCatalog, setAllAnimeCatalog] = useState<AnimeItem[]>([]);
  const [manualSourceId, setManualSourceId] = useState('');
  const [manualTargetId, setManualTargetId] = useState('');
  const [manualType, setManualType] = useState('SEQUEL');
  const [manualReciprocal, setManualReciprocal] = useState(true);
  const [savingManual, setSavingManual] = useState(false);
  const [sourceSearch, setSourceSearch] = useState('');
  const [targetSearch, setTargetSearch] = useState('');

  // Single Anime Tree Inspector state
  const [inspectorAnimeId, setInspectorAnimeId] = useState<string>('');
  const [inspectorData, setInspectorData] = useState<any>(null);
  const [loadingInspector, setLoadingInspector] = useState(false);
  const [inspectorSearch, setInspectorSearch] = useState('');

  // On mount, run diagnostics scan and load initial relations & catalog
  useEffect(() => {
    runScan();
    loadCatalog();
  }, []);

  // Fetch relations when filters/page change (with 300ms debounce on search)
  useEffect(() => {
    if (activeSubTab === 'browse') {
      const timer = setTimeout(() => {
        loadRelations();
      }, searchQuery ? 300 : 0);
      return () => clearTimeout(timer);
    }
  }, [page, selectedTypeFilter, searchQuery, linkFilter, activeSubTab]);

  // Load catalog for manual dropdowns and search
  const loadCatalog = async () => {
    try {
      const { data } = await supabase
        .from('anime')
        .select('id, title, title_english, poster_url, year, type, status, mal_id')
        .order('title', { ascending: true })
        .limit(1000);
      if (data) setAllAnimeCatalog(data);
    } catch (err) {
      console.error('Failed to load anime catalog:', err);
    }
  };

  // Run full database scan
  const runScan = async () => {
    try {
      setLoadingScan(true);
      const res = await AdminRelationsService.scanRelations();
      if (res.success && res.stats) {
        setStats(res.stats);
        if (res.animeWithoutRelations) {
          setMissingAnimeList(res.animeWithoutRelations);
        }
      } else {
        showFeedback('error', res.error || 'Failed to scan relations.');
      }
    } catch (err) {
      showFeedback('error', 'Diagnostics scan error.');
    } finally {
      setLoadingScan(false);
    }
  };

  // Load relations with pagination & filtering
  const loadRelations = async () => {
    try {
      setLoadingRelations(true);
      const res = await AdminRelationsService.getAllAnimeRelations(
        page,
        24,
        searchQuery,
        selectedTypeFilter
      );
      if (res && res.data) {
        let filtered = res.data;
        if (linkFilter === 'local') {
          filtered = filtered.filter(r => r.is_local);
        } else if (linkFilter === 'external') {
          filtered = filtered.filter(r => !r.is_local);
        }
        setRelations(filtered);
        setTotalRelationsCount(res.total || 0);
      }
    } catch (err) {
      console.error('Failed to load relations:', err);
    } finally {
      setLoadingRelations(false);
    }
  };

  // Feedback helper
  const showFeedback = (type: 'success' | 'error' | 'info', message: string) => {
    setActionFeedback({ type, message });
    setTimeout(() => setActionFeedback(null), 6000);
  };

  // 1. Action: Auto-link to local anime
  const handleAutoLink = async () => {
    try {
      setRunningAction('autolink');
      const res = await AdminRelationsService.autoLinkLocalAnime();
      if (res.success) {
        showFeedback('success', res.message || 'Auto-link completed successfully!');
        await runScan();
        if (activeSubTab === 'browse') loadRelations();
      } else {
        showFeedback('error', res.error || 'Auto-link failed.');
      }
    } catch (err: any) {
      showFeedback('error', err.message || 'Auto-link error.');
    } finally {
      setRunningAction(null);
    }
  };

  // 2. Action: Fix reciprocal relations
  const handleFixReciprocal = async () => {
    try {
      setRunningAction('reciprocal');
      const res = await AdminRelationsService.fixReciprocalRelations();
      if (res.success) {
        showFeedback('success', res.message || 'Reciprocal relations created!');
        await runScan();
        if (activeSubTab === 'browse') loadRelations();
      } else {
        showFeedback('error', res.error || 'Reciprocal fix failed.');
      }
    } catch (err: any) {
      showFeedback('error', err.message || 'Reciprocal fix error.');
    } finally {
      setRunningAction(null);
    }
  };

  // 3. Action: Auto-detect franchise seasons
  const handleAutoFranchise = async () => {
    try {
      setRunningAction('franchise');
      const res = await AdminRelationsService.autoFranchiseRelations();
      if (res.success) {
        showFeedback('success', res.message || 'Franchise relations created!');
        await runScan();
        if (activeSubTab === 'browse') loadRelations();
      } else {
        showFeedback('error', res.error || 'Franchise detect failed.');
      }
    } catch (err: any) {
      showFeedback('error', err.message || 'Franchise detect error.');
    } finally {
      setRunningAction(null);
    }
  };

  // 4. Action: Batch sync missing relations (AniList / Jikan)
  const handleBatchSyncMissing = async (limit = 10) => {
    try {
      setRunningAction('batch-sync');
      const res = await AdminRelationsService.batchSyncMissingRelations(limit);
      if (res.success) {
        showFeedback('success', res.message || 'Batch sync completed!');
        await runScan();
        if (activeSubTab === 'browse') loadRelations();
      } else {
        showFeedback('error', res.error || 'Batch sync failed.');
      }
    } catch (err: any) {
      showFeedback('error', err.message || 'Batch sync error.');
    } finally {
      setRunningAction(null);
    }
  };

  // 5. Action: Full Auto-Fix All (runs all 4 in smart sequence)
  const handleRunFullAutoFix = async () => {
    try {
      setRunningAction('full-autofix');
      showFeedback('info', 'Step 1/4: Auto-linking to local catalog anime...');
      await AdminRelationsService.autoLinkLocalAnime();

      showFeedback('info', 'Step 2/4: Generating bidirectional reciprocal relations...');
      await AdminRelationsService.fixReciprocalRelations();

      showFeedback('info', 'Step 3/4: Auto-detecting franchise season links...');
      await AdminRelationsService.autoFranchiseRelations();

      showFeedback('info', 'Step 4/4: Syncing external franchise relations for missing anime...');
      await AdminRelationsService.batchSyncMissingRelations(10);

      showFeedback('success', '🎉 Full relations auto-fix completed successfully!');
      await runScan();
      if (activeSubTab === 'browse') loadRelations();
    } catch (err: any) {
      showFeedback('error', err.message || 'Full auto-fix error.');
    } finally {
      setRunningAction(null);
    }
  };

  // Action: Single anime external sync
  const handleSyncSingleAnime = async (anime: AnimeItem) => {
    try {
      setRunningAction(`sync-${anime.id}`);
      const res = await AdminRelationsService.fetchExternalRelations(anime.id, anime.mal_id || undefined, anime.title);
      if (res.success) {
        showFeedback('success', `Synced relations for "${anime.title}": ${res.message}`);
        await runScan();
        if (inspectorAnimeId === anime.id) {
          loadInspector(anime.id);
        }
      } else {
        showFeedback('error', res.error || 'Failed to sync external relations.');
      }
    } catch (err: any) {
      showFeedback('error', err.message || 'Sync error.');
    } finally {
      setRunningAction(null);
    }
  };

  // Action: Delete relation
  const handleDeleteRelation = async (relationId: string, deleteReciprocal = true) => {
    if (!window.confirm(`Delete this relation${deleteReciprocal ? ' and its reciprocal link' : ''}?`)) return;
    try {
      const res = await AdminRelationsService.deleteRelation(relationId, deleteReciprocal);
      if (res.success) {
        showFeedback('success', 'Relation deleted successfully.');
        setRelations(prev => prev.filter(r => r.id !== relationId));
        await runScan();
      } else {
        showFeedback('error', res.error || 'Delete failed.');
      }
    } catch (err: any) {
      showFeedback('error', err.message || 'Delete error.');
    }
  };

  // Action: Create manual relation
  const handleCreateManualRelation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!manualSourceId || !manualTargetId) {
      showFeedback('error', 'Please select both source and target anime.');
      return;
    }
    if (manualSourceId === manualTargetId) {
      showFeedback('error', 'Source and target anime cannot be the same anime.');
      return;
    }

    try {
      setSavingManual(true);
      const res = await AdminRelationsService.createRelation(
        manualSourceId,
        manualTargetId,
        manualType,
        manualReciprocal
      );
      if (res.success) {
        showFeedback('success', 'Relation successfully established!');
        setManualSourceId('');
        setManualTargetId('');
        setSourceSearch('');
        setTargetSearch('');
        await runScan();
        loadRelations();
      } else {
        showFeedback('error', res.error || 'Failed to create relation.');
      }
    } catch (err: any) {
      showFeedback('error', err.message || 'Creation error.');
    } finally {
      setSavingManual(false);
    }
  };

  // Inspector: Load anime relations tree
  const loadInspector = async (animeId: string) => {
    if (!animeId) return;
    try {
      setLoadingInspector(true);
      setInspectorAnimeId(animeId);
      const res = await AdminRelationsService.getAnimeRelationsTree(animeId);
      if (res.success) {
        setInspectorData(res);
      } else {
        showFeedback('error', res.error || 'Failed to load relations tree.');
      }
    } catch (err) {
      showFeedback('error', 'Error loading relations tree.');
    } finally {
      setLoadingInspector(false);
    }
  };

  // Format relation badge styles
  const getRelationBadge = (type: string) => {
    const t = (type || 'OTHER').toUpperCase();
    switch (t) {
      case 'SEQUEL':
        return { bg: 'bg-emerald-500/10 text-emerald-400 border-emerald-500/30', icon: 'ri-arrow-right-line' };
      case 'PREQUEL':
        return { bg: 'bg-sky-500/10 text-sky-400 border-sky-500/30', icon: 'ri-arrow-left-line' };
      case 'SIDE_STORY':
        return { bg: 'bg-indigo-500/10 text-indigo-400 border-indigo-500/30', icon: 'ri-git-branch-line' };
      case 'ALTERNATIVE':
      case 'ALTERNATIVE_SETTING':
      case 'ALTERNATIVE_VERSION':
        return { bg: 'bg-purple-500/10 text-purple-400 border-purple-500/30', icon: 'ri-shuffle-line' };
      case 'PARENT':
        return { bg: 'bg-amber-500/10 text-amber-400 border-amber-500/30', icon: 'ri-parent-line' };
      case 'SUMMARY':
        return { bg: 'bg-teal-500/10 text-teal-400 border-teal-500/30', icon: 'ri-file-list-3-line' };
      case 'ADAPTATION':
        return { bg: 'bg-rose-500/10 text-rose-400 border-rose-500/30', icon: 'ri-book-open-line' };
      case 'SPIN_OFF':
        return { bg: 'bg-fuchsia-500/10 text-fuchsia-400 border-fuchsia-500/30', icon: 'ri-sparkling-2-line' };
      default:
        return { bg: 'bg-slate-500/10 text-slate-400 border-slate-500/30', icon: 'ri-links-line' };
    }
  };

  // Filter catalog list for manual search autocomplete
  const filteredSourceCatalog = allAnimeCatalog.filter(a =>
    a.title.toLowerCase().includes(sourceSearch.toLowerCase()) ||
    (a.title_english && a.title_english.toLowerCase().includes(sourceSearch.toLowerCase()))
  ).slice(0, 10);

  const filteredTargetCatalog = allAnimeCatalog.filter(a =>
    a.title.toLowerCase().includes(targetSearch.toLowerCase()) ||
    (a.title_english && a.title_english.toLowerCase().includes(targetSearch.toLowerCase()))
  ).slice(0, 10);

  return (
    <div className="space-y-6">
      {/* ─── Header & Health Score Banner ────────────────────────────── */}
      <div className="relative overflow-hidden rounded-2xl bg-gradient-to-br from-slate-900 via-indigo-950 to-slate-900 border border-slate-800 p-6 md:p-8 text-white shadow-xl">
        <div className="absolute top-0 right-0 -mr-16 -mt-16 w-80 h-80 bg-blue-500/10 rounded-full blur-3xl pointer-events-none"></div>
        <div className="absolute bottom-0 left-0 -ml-16 -mb-16 w-80 h-80 bg-purple-500/10 rounded-full blur-3xl pointer-events-none"></div>

        <div className="relative z-10 flex flex-col md:flex-row md:items-center justify-between gap-6">
          <div>
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-blue-500/10 border border-blue-500/20 text-blue-400 text-xs font-semibold uppercase tracking-wider mb-3">
              <i className="ri-git-merge-line text-sm"></i>
              Database Relations Manager
            </div>
            <h1 className="text-2xl md:text-3xl font-extrabold text-white tracking-tight">
              Anime Relations & Franchise Fixer
            </h1>
            <p className="text-slate-400 text-sm mt-1 max-w-2xl">
              Diagnose, auto-link, and heal franchise connections between animes (Sequels, Prequels, Movies, Side Stories, and Light Novel/Manga adaptations).
            </p>
          </div>

          {/* Health Gauge & Refresh Scan */}
          <div className="flex items-center gap-4 shrink-0">
            <div className="flex items-center gap-3 bg-slate-800/80 backdrop-blur-md border border-slate-700/60 rounded-xl px-4 py-3">
              <div className="relative w-14 h-14 flex items-center justify-center">
                <svg className="w-14 h-14 -rotate-90" viewBox="0 0 36 36">
                  <path
                    className="text-slate-700"
                    strokeWidth="3.5"
                    stroke="currentColor"
                    fill="none"
                    d="M18 2.0845 a 15.9155 15.9155 0 0 1 0 31.831 a 15.9155 15.9155 0 0 1 0 -31.831"
                  />
                  <path
                    className={stats?.healthScore >= 90 ? "text-emerald-400" : stats?.healthScore >= 70 ? "text-amber-400" : "text-rose-400"}
                    strokeDasharray={`${stats?.healthScore || 0}, 100`}
                    strokeWidth="3.5"
                    strokeLinecap="round"
                    stroke="currentColor"
                    fill="none"
                    d="M18 2.0845 a 15.9155 15.9155 0 0 1 0 31.831 a 15.9155 15.9155 0 0 1 0 -31.831"
                  />
                </svg>
                <span className="absolute font-black text-sm text-white">
                  {stats ? `${stats.healthScore}%` : '--'}
                </span>
              </div>
              <div>
                <div className="text-xs font-semibold text-slate-400 uppercase tracking-wide">Health Score</div>
                <div className="text-sm font-bold text-white">
                  {stats ? (stats.healthScore >= 90 ? 'Excellent' : stats.healthScore >= 70 ? 'Fair' : 'Needs Repair') : 'Scanning...'}
                </div>
              </div>
            </div>

            <button
              onClick={runScan}
              disabled={loadingScan}
              className="flex items-center gap-2 bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 px-4 py-3 rounded-xl text-sm font-semibold transition-all duration-200 hover:shadow-md cursor-pointer disabled:opacity-50"
              title="Re-run diagnostics scan"
            >
              <i className={`ri-refresh-line text-lg ${loadingScan ? 'animate-spin text-blue-400' : ''}`}></i>
              <span className="hidden sm:inline">Refresh Scan</span>
            </button>
          </div>
        </div>

        {/* ─── Metric Cards Grid ────────────────────────────────────── */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 mt-6 pt-6 border-t border-slate-800/80">
          <div className="bg-slate-800/50 backdrop-blur rounded-xl p-3.5 border border-slate-700/40">
            <div className="text-slate-400 text-xs font-medium">Total Relations</div>
            <div className="text-xl font-bold text-white mt-1">
              {stats?.totalRelations ?? '--'}
            </div>
            <div className="text-[11px] text-slate-400 mt-0.5">Across {stats?.totalAnime || '--'} catalog anime</div>
          </div>

          <div className="bg-slate-800/50 backdrop-blur rounded-xl p-3.5 border border-slate-700/40">
            <div className="text-emerald-400 text-xs font-medium flex items-center gap-1">
              <i className="ri-checkbox-circle-line"></i> Linked to Catalog
            </div>
            <div className="text-xl font-bold text-emerald-300 mt-1">
              {stats?.linkedToLocalCount ?? '--'}
            </div>
            <div className="text-[11px] text-slate-400 mt-0.5">Playable in AnimeHub</div>
          </div>

          <div className="bg-slate-800/50 backdrop-blur rounded-xl p-3.5 border border-slate-700/40">
            <div className="text-amber-400 text-xs font-medium flex items-center gap-1">
              <i className="ri-link-unlink-m"></i> Unlinked MAL IDs
            </div>
            <div className="text-xl font-bold text-amber-300 mt-1">
              {stats?.unlinkedCount ?? '--'}
            </div>
            <div className="text-[11px] text-slate-400 mt-0.5">
              {stats?.unlinkedCount > 0 ? 'Ready to auto-link' : 'All local anime linked'}
            </div>
          </div>

          <div className="bg-slate-800/50 backdrop-blur rounded-xl p-3.5 border border-slate-700/40">
            <div className="text-sky-400 text-xs font-medium flex items-center gap-1">
              <i className="ri-arrow-left-right-line"></i> Missing Reciprocal
            </div>
            <div className="text-xl font-bold text-sky-300 mt-1">
              {stats?.missingReciprocalCount ?? '--'}
            </div>
            <div className="text-[11px] text-slate-400 mt-0.5">
              {stats?.missingReciprocalCount > 0 ? 'Missing reverse links' : 'Bidirectional sync OK'}
            </div>
          </div>

          <div className="bg-slate-800/50 backdrop-blur rounded-xl p-3.5 border border-slate-700/40">
            <div className="text-rose-400 text-xs font-medium flex items-center gap-1">
              <i className="ri-question-mark"></i> 0 Relations
            </div>
            <div className="text-xl font-bold text-rose-300 mt-1">
              {stats?.animeWithoutRelationsCount ?? '--'}
            </div>
            <div className="text-[11px] text-slate-400 mt-0.5">Anime with no links</div>
          </div>

          <div className="bg-slate-800/50 backdrop-blur rounded-xl p-3.5 border border-slate-700/40">
            <div className="text-purple-400 text-xs font-medium flex items-center gap-1">
              <i className="ri-external-link-line"></i> External Media
            </div>
            <div className="text-xl font-bold text-purple-300 mt-1">
              {stats?.externalOnlyCount ?? '--'}
            </div>
            <div className="text-[11px] text-slate-400 mt-0.5">Manga, Novels, Spin-offs</div>
          </div>
        </div>
      </div>

      {/* ─── Feedback Banner ─────────────────────────────────────────── */}
      <AnimatePresence>
        {actionFeedback && (
          <motion.div
            initial={{ opacity: 0, y: -10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -10 }}
            className={`p-4 rounded-xl border flex items-center gap-3 text-sm font-medium ${
              actionFeedback.type === 'success'
                ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                : actionFeedback.type === 'info'
                ? 'bg-blue-50 text-blue-800 border-blue-200'
                : 'bg-rose-50 text-rose-800 border-rose-200'
            }`}
          >
            <i className={
              actionFeedback.type === 'success'
                ? 'ri-checkbox-circle-fill text-emerald-500 text-lg'
                : actionFeedback.type === 'info'
                ? 'ri-information-fill text-blue-500 text-lg'
                : 'ri-error-warning-fill text-rose-500 text-lg'
            }></i>
            <span className="flex-1">{actionFeedback.message}</span>
            <button
              onClick={() => setActionFeedback(null)}
              className="text-slate-400 hover:text-slate-600 p-1 cursor-pointer"
            >
              <i className="ri-close-line text-lg"></i>
            </button>
          </motion.div>
        )}
      </AnimatePresence>

      {/* ─── Quick Automated Fix Actions Bar ─────────────────────────── */}
      <div className="bg-white rounded-2xl p-5 border border-slate-200/80 shadow-sm">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4">
          <div>
            <h2 className="text-base font-bold text-slate-800 flex items-center gap-2">
              <i className="ri-magic-line text-indigo-600"></i>
              One-Click Automated Fix Actions
            </h2>
            <p className="text-slate-500 text-xs mt-0.5">
              Run specialized healing routines or execute full repair across your entire library.
            </p>
          </div>

          <button
            onClick={handleRunFullAutoFix}
            disabled={runningAction !== null}
            className="flex items-center justify-center gap-2 bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700 text-white font-semibold text-sm px-5 py-2.5 rounded-xl shadow-md shadow-blue-500/20 transition-all duration-200 cursor-pointer disabled:opacity-60"
          >
            {runningAction === 'full-autofix' ? (
              <>
                <i className="ri-loader-4-line animate-spin"></i>
                <span>Running Full Auto-Fix...</span>
              </>
            ) : (
              <>
                <i className="ri-flashlight-line"></i>
                <span>Run Full Auto-Fix All</span>
              </>
            )}
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {/* Action 1: Auto-link */}
          <div className="p-3.5 rounded-xl border border-slate-200 hover:border-blue-300 hover:bg-blue-50/30 transition-all">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-xs text-slate-800 flex items-center gap-1.5">
                <i className="ri-link text-blue-600"></i> Auto-Link Catalog
              </span>
              <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-slate-100 text-slate-600">
                {stats?.unlinkedCount ?? 0} Unlinked
              </span>
            </div>
            <p className="text-slate-500 text-xs mt-1.5 line-clamp-2">
              Matches external MAL IDs to local catalog anime UUIDs so they navigate inside AnimeHub.
            </p>
            <button
              onClick={handleAutoLink}
              disabled={runningAction !== null}
              className="mt-3 w-full py-1.5 px-3 rounded-lg text-xs font-semibold bg-blue-50 hover:bg-blue-100 text-blue-700 transition-colors flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              {runningAction === 'autolink' ? <i className="ri-loader-4-line animate-spin"></i> : <i className="ri-play-line"></i>}
              Auto-Link Now
            </button>
          </div>

          {/* Action 2: Reciprocal */}
          <div className="p-3.5 rounded-xl border border-slate-200 hover:border-sky-300 hover:bg-sky-50/30 transition-all">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-xs text-slate-800 flex items-center gap-1.5">
                <i className="ri-arrow-left-right-line text-sky-600"></i> Reciprocal Sync
              </span>
              <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-slate-100 text-slate-600">
                {stats?.missingReciprocalCount ?? 0} Missing
              </span>
            </div>
            <p className="text-slate-500 text-xs mt-1.5 line-clamp-2">
              Ensures if Anime A is Sequel to B, Anime B automatically gets Prequel to A.
            </p>
            <button
              onClick={handleFixReciprocal}
              disabled={runningAction !== null}
              className="mt-3 w-full py-1.5 px-3 rounded-lg text-xs font-semibold bg-sky-50 hover:bg-sky-100 text-sky-700 transition-colors flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              {runningAction === 'reciprocal' ? <i className="ri-loader-4-line animate-spin"></i> : <i className="ri-play-line"></i>}
              Fix Reciprocals
            </button>
          </div>

          {/* Action 3: Franchise Seasons */}
          <div className="p-3.5 rounded-xl border border-slate-200 hover:border-indigo-300 hover:bg-indigo-50/30 transition-all">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-xs text-slate-800 flex items-center gap-1.5">
                <i className="ri-film-line text-indigo-600"></i> Detect Seasons
              </span>
              <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-600">
                Smart Title
              </span>
            </div>
            <p className="text-slate-500 text-xs mt-1.5 line-clamp-2">
              Detects franchise chains ("Season 1", "Season 2", "Final Season") and connects them.
            </p>
            <button
              onClick={handleAutoFranchise}
              disabled={runningAction !== null}
              className="mt-3 w-full py-1.5 px-3 rounded-lg text-xs font-semibold bg-indigo-50 hover:bg-indigo-100 text-indigo-700 transition-colors flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              {runningAction === 'franchise' ? <i className="ri-loader-4-line animate-spin"></i> : <i className="ri-play-line"></i>}
              Detect Franchise
            </button>
          </div>

          {/* Action 4: Batch Sync Missing */}
          <div className="p-3.5 rounded-xl border border-slate-200 hover:border-purple-300 hover:bg-purple-50/30 transition-all">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-xs text-slate-800 flex items-center gap-1.5">
                <i className="ri-cloud-line text-purple-600"></i> Sync from AniList
              </span>
              <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-rose-50 text-rose-600">
                {stats?.animeWithoutRelationsCount ?? 0} Missing
              </span>
            </div>
            <p className="text-slate-500 text-xs mt-1.5 line-clamp-2">
              Fetches franchise relations from AniList / Jikan for anime currently having zero relations.
            </p>
            <button
              onClick={() => handleBatchSyncMissing(10)}
              disabled={runningAction !== null}
              className="mt-3 w-full py-1.5 px-3 rounded-lg text-xs font-semibold bg-purple-50 hover:bg-purple-100 text-purple-700 transition-colors flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              {runningAction === 'batch-sync' ? <i className="ri-loader-4-line animate-spin"></i> : <i className="ri-download-cloud-2-line"></i>}
              Sync 10 Anime
            </button>
          </div>
        </div>
      </div>

      {/* ─── Main Sub-Navigation Tabs ────────────────────────────────── */}
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 pb-3">
        {[
          { key: 'browse', label: 'Browse All Relations', icon: 'ri-list-check-2', badge: totalRelationsCount || stats?.totalRelations },
          { key: 'missing', label: 'Anime Missing Relations', icon: 'ri-alert-line', badge: stats?.animeWithoutRelationsCount },
          { key: 'manual', label: 'Manual Link Builder', icon: 'ri-add-circle-line' },
          { key: 'inspector', label: 'Single Anime Tree Inspector', icon: 'ri-node-tree' },
        ].map(tab => (
          <button
            key={tab.key}
            onClick={() => setActiveSubTab(tab.key as any)}
            className={`flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-semibold transition-all duration-200 cursor-pointer ${
              activeSubTab === tab.key
                ? 'bg-slate-900 text-white shadow-md'
                : 'bg-white hover:bg-slate-100 text-slate-600 border border-slate-200'
            }`}
          >
            <i className={tab.icon}></i>
            <span>{tab.label}</span>
            {tab.badge !== undefined && tab.badge !== null && (
              <span className={`px-2 py-0.5 rounded-full text-xs font-bold ${
                activeSubTab === tab.key ? 'bg-slate-700 text-slate-200' : 'bg-slate-100 text-slate-600'
              }`}>
                {tab.badge}
              </span>
            )}
          </button>
        ))}
      </div>

      {/* ─── TAB 1: BROWSE ALL RELATIONS ─────────────────────────────── */}
      {activeSubTab === 'browse' && (
        <div className="space-y-4">
          {/* Search & Filter Toolbar */}
          <div className="bg-white p-4 rounded-xl border border-slate-200 flex flex-col md:flex-row gap-3 items-center justify-between">
            <div className="relative w-full md:w-80">
              <i className="ri-search-line absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400"></i>
              <input
                type="text"
                placeholder="Search anime title..."
                value={searchQuery}
                onChange={e => {
                  setSearchQuery(e.target.value);
                  setPage(1);
                }}
                className="w-full pl-10 pr-4 py-2 rounded-lg border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
              />
              {searchQuery && (
                <button
                  onClick={() => setSearchQuery('')}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                >
                  <i className="ri-close-line"></i>
                </button>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2 w-full md:w-auto">
              {/* Type Filter */}
              <select
                value={selectedTypeFilter}
                onChange={e => {
                  setSelectedTypeFilter(e.target.value);
                  setPage(1);
                }}
                className="px-3 py-2 rounded-lg border border-slate-200 text-xs font-medium text-slate-700 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 cursor-pointer"
              >
                <option value="ALL">All Relation Types</option>
                <option value="SEQUEL">Sequels</option>
                <option value="PREQUEL">Prequels</option>
                <option value="SIDE_STORY">Side Stories</option>
                <option value="ALTERNATIVE">Alternatives</option>
                <option value="ADAPTATION">Adaptations (Manga/Novel)</option>
                <option value="PARENT">Parent Stories</option>
                <option value="SUMMARY">Summaries</option>
                <option value="SPIN_OFF">Spin-Offs</option>
                <option value="OTHER">Other</option>
              </select>

              {/* Link Target Filter */}
              <div className="flex items-center bg-slate-100 p-1 rounded-lg text-xs font-medium text-slate-600">
                <button
                  onClick={() => setLinkFilter('all')}
                  className={`px-2.5 py-1 rounded-md transition-colors cursor-pointer ${linkFilter === 'all' ? 'bg-white text-slate-900 font-bold shadow-sm' : 'hover:text-slate-900'}`}
                >
                  All
                </button>
                <button
                  onClick={() => setLinkFilter('local')}
                  className={`px-2.5 py-1 rounded-md transition-colors cursor-pointer ${linkFilter === 'local' ? 'bg-white text-emerald-700 font-bold shadow-sm' : 'hover:text-slate-900'}`}
                >
                  In Catalog
                </button>
                <button
                  onClick={() => setLinkFilter('external')}
                  className={`px-2.5 py-1 rounded-md transition-colors cursor-pointer ${linkFilter === 'external' ? 'bg-white text-purple-700 font-bold shadow-sm' : 'hover:text-slate-900'}`}
                >
                  External
                </button>
              </div>
            </div>
          </div>

          {/* Relations Cards Grid */}
          {loadingRelations ? (
            <div className="py-20 flex justify-center items-center">
              <SparkleLoadingSpinner size="lg" text="Loading relations..." />
            </div>
          ) : relations.length === 0 ? (
            <div className="bg-white rounded-xl border border-slate-200 p-12 text-center">
              <div className="w-12 h-12 rounded-full bg-slate-100 text-slate-400 flex items-center justify-center mx-auto mb-3 text-xl">
                <i className="ri-git-merge-line"></i>
              </div>
              <h3 className="font-bold text-slate-800 text-base">No relations found</h3>
              <p className="text-slate-500 text-xs mt-1">Try adjusting your search query or filter settings.</p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3.5">
              {relations.map(rel => {
                const badge = getRelationBadge(rel.relation_type);
                const sourceTitle = rel.anime?.title || 'Unknown Anime';
                const targetTitle = rel.related_anime?.title || rel.title || 'Related Media';
                const isLocal = rel.is_local;

                return (
                  <div
                    key={rel.id}
                    className="bg-white rounded-xl border border-slate-200/80 p-4 shadow-sm hover:shadow-md transition-all flex flex-col justify-between"
                  >
                    <div>
                      {/* Relationship Pill Header */}
                      <div className="flex items-center justify-between gap-2 mb-3">
                        <span className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-bold border ${badge.bg}`}>
                          <i className={badge.icon}></i>
                          {rel.relation_type}
                        </span>

                        {isLocal ? (
                          <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-full border border-emerald-200/60">
                            <i className="ri-check-line text-xs"></i> In Catalog
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-purple-700 bg-purple-50 px-2 py-0.5 rounded-full border border-purple-200/60">
                            <i className="ri-external-link-line text-xs"></i> {rel.format || 'External'}
                          </span>
                        )}
                      </div>

                      {/* Connected Anime Row */}
                      <div className="flex items-center gap-3">
                        {/* Source Anime Poster */}
                        <div className="w-12 h-16 rounded-lg bg-slate-100 overflow-hidden shrink-0 border border-slate-200">
                          {rel.anime?.poster_url ? (
                            <img
                              src={rel.anime.poster_url}
                              alt={sourceTitle}
                              className="w-full h-full object-cover"
                              onError={(e) => { e.currentTarget.style.display = 'none'; }}
                            />
                          ) : (
                            <div className="w-full h-full flex items-center justify-center text-slate-400">
                              <i className="ri-image-line"></i>
                            </div>
                          )}
                        </div>

                        {/* Middle Arrow */}
                        <div className="text-slate-300">
                          <i className="ri-arrow-right-line text-lg"></i>
                        </div>

                        {/* Target Anime Poster */}
                        <div className="w-12 h-16 rounded-lg bg-slate-100 overflow-hidden shrink-0 border border-slate-200">
                          {(rel.related_anime?.poster_url || rel.poster_url) ? (
                            <img
                              src={rel.related_anime?.poster_url || rel.poster_url}
                              alt={targetTitle}
                              className="w-full h-full object-cover"
                              onError={(e) => { e.currentTarget.style.display = 'none'; }}
                            />
                          ) : (
                            <div className="w-full h-full flex items-center justify-center text-slate-400">
                              <i className="ri-image-line"></i>
                            </div>
                          )}
                        </div>

                        {/* Titles and Metadata */}
                        <div className="flex-1 min-w-0">
                          <div className="text-xs text-slate-400 font-medium truncate">
                            From: <span className="text-slate-800 font-bold">{sourceTitle}</span>
                          </div>
                          <div className="text-xs font-bold text-slate-800 mt-1 truncate">
                            To: <span className="text-blue-600">{targetTitle}</span>
                          </div>
                          {rel.year && (
                            <div className="text-[11px] text-slate-400 mt-0.5">
                              Year: {rel.year} {rel.format ? `• ${rel.format}` : ''}
                            </div>
                          )}
                        </div>
                      </div>
                    </div>

                    {/* Card Footer Actions */}
                    <div className="flex items-center justify-between pt-3 mt-3 border-t border-slate-100 text-xs">
                      <button
                        onClick={() => {
                          setActiveSubTab('inspector');
                          loadInspector(rel.anime_id);
                        }}
                        className="text-blue-600 hover:text-blue-800 font-semibold flex items-center gap-1 cursor-pointer"
                      >
                        <i className="ri-node-tree"></i>
                        <span>Inspect Tree</span>
                      </button>

                      <button
                        onClick={() => handleDeleteRelation(rel.id, true)}
                        className="text-rose-600 hover:text-rose-800 font-semibold flex items-center gap-1 cursor-pointer"
                        title="Delete relation"
                      >
                        <i className="ri-delete-bin-line"></i>
                        <span>Delete</span>
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* Pagination */}
          {totalRelationsCount > 24 && (
            <div className="flex items-center justify-between bg-white p-4 rounded-xl border border-slate-200">
              <div className="text-xs text-slate-500">
                Showing Page {page} of {Math.ceil(totalRelationsCount / 24)} ({totalRelationsCount} total relations)
              </div>
              <div className="flex gap-2">
                <button
                  onClick={() => setPage(p => Math.max(1, p - 1))}
                  disabled={page <= 1}
                  className="px-3 py-1.5 rounded-lg border border-slate-200 text-xs font-semibold text-slate-600 hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
                >
                  Previous
                </button>
                <button
                  onClick={() => setPage(p => p + 1)}
                  disabled={page >= Math.ceil(totalRelationsCount / 24)}
                  className="px-3 py-1.5 rounded-lg border border-slate-200 text-xs font-semibold text-slate-600 hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
                >
                  Next
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ─── TAB 2: ANIME MISSING RELATIONS ──────────────────────────── */}
      {activeSubTab === 'missing' && (
        <div className="space-y-4">
          <div className="bg-white p-5 rounded-2xl border border-slate-200">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4">
              <div>
                <h3 className="font-bold text-slate-800 text-base flex items-center gap-2">
                  <i className="ri-alert-line text-rose-500"></i>
                  Anime with Zero Relations ({missingAnimeList.length})
                </h3>
                <p className="text-slate-500 text-xs mt-0.5">
                  These anime are isolated with no prequel, sequel, movie, or spin-off connections. Click "Sync from AniList/MAL" to automatically fetch their franchise relations.
                </p>
              </div>

              {missingAnimeList.length > 0 && (
                <button
                  onClick={() => handleBatchSyncMissing(15)}
                  disabled={runningAction !== null}
                  className="px-4 py-2 bg-rose-600 hover:bg-rose-700 text-white font-semibold text-xs rounded-xl shadow transition-colors flex items-center gap-2 cursor-pointer disabled:opacity-50"
                >
                  {runningAction === 'batch-sync' ? <i className="ri-loader-4-line animate-spin"></i> : <i className="ri-download-cloud-2-line"></i>}
                  Sync Next 15 Anime
                </button>
              )}
            </div>

            {missingAnimeList.length === 0 ? (
              <div className="py-12 text-center">
                <i className="ri-checkbox-circle-line text-emerald-500 text-4xl mb-2"></i>
                <h4 className="font-bold text-slate-800">All anime have relations!</h4>
                <p className="text-slate-500 text-xs mt-1">There are no isolated anime in your catalog.</p>
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {missingAnimeList.map(anime => (
                  <div
                    key={anime.id}
                    className="p-3.5 rounded-xl border border-slate-200 hover:border-slate-300 bg-slate-50/50 flex items-center justify-between gap-3"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-11 h-14 rounded-lg bg-slate-200 overflow-hidden shrink-0">
                        {anime.poster_url ? (
                          <img
                            src={anime.poster_url}
                            alt={anime.title}
                            className="w-full h-full object-cover"
                            onError={(e) => { e.currentTarget.style.display = 'none'; }}
                          />
                        ) : (
                          <div className="w-full h-full flex items-center justify-center text-slate-400">
                            <i className="ri-image-line"></i>
                          </div>
                        )}
                      </div>
                      <div className="min-w-0">
                        <div className="font-bold text-slate-800 text-xs truncate">
                          {anime.title}
                        </div>
                        <div className="text-[11px] text-slate-400 mt-0.5">
                          {anime.year ? `${anime.year} • ` : ''}MAL ID: {anime.mal_id || 'N/A'}
                        </div>
                      </div>
                    </div>

                    <button
                      onClick={() => handleSyncSingleAnime(anime)}
                      disabled={runningAction === `sync-${anime.id}`}
                      className="px-3 py-1.5 rounded-lg bg-blue-50 hover:bg-blue-100 text-blue-700 font-semibold text-xs transition-colors shrink-0 flex items-center gap-1 cursor-pointer disabled:opacity-50"
                    >
                      {runningAction === `sync-${anime.id}` ? (
                        <i className="ri-loader-4-line animate-spin"></i>
                      ) : (
                        <i className="ri-download-cloud-line"></i>
                      )}
                      Sync
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ─── TAB 3: MANUAL RELATION LINKER ───────────────────────────── */}
      {activeSubTab === 'manual' && (
        <div className="bg-white rounded-2xl border border-slate-200 p-6 max-w-3xl mx-auto shadow-sm">
          <div className="border-b border-slate-100 pb-4 mb-5">
            <h3 className="text-lg font-bold text-slate-800 flex items-center gap-2">
              <i className="ri-link text-blue-600"></i>
              Connect Any Two Anime
            </h3>
            <p className="text-slate-500 text-xs mt-1">
              Manually create a directed relation between two anime in your database.
            </p>
          </div>

          <form onSubmit={handleCreateManualRelation} className="space-y-5">
            {/* Source Anime Selector */}
            <div>
              <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-2">
                1. Select Source Anime (Origin)
              </label>
              <input
                type="text"
                placeholder="Type to filter source anime title..."
                value={sourceSearch}
                onChange={e => setSourceSearch(e.target.value)}
                className="w-full px-3.5 py-2 text-sm rounded-lg border border-slate-200 mb-2 focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
              />
              <select
                value={manualSourceId}
                onChange={e => setManualSourceId(e.target.value)}
                required
                className="w-full px-3.5 py-2.5 rounded-lg border border-slate-200 text-sm focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 cursor-pointer"
              >
                <option value="">-- Choose Source Anime ({allAnimeCatalog.length} available) --</option>
                {(sourceSearch ? filteredSourceCatalog : allAnimeCatalog).map(a => (
                  <option key={a.id} value={a.id}>
                    {a.title} {a.year ? `(${a.year})` : ''}
                  </option>
                ))}
              </select>
            </div>

            {/* Relation Type Selector */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-2">
                  2. Relation Type
                </label>
                <select
                  value={manualType}
                  onChange={e => setManualType(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-lg border border-slate-200 text-sm focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 cursor-pointer"
                >
                  <option value="SEQUEL">SEQUEL (Next in franchise)</option>
                  <option value="PREQUEL">PREQUEL (Previous in franchise)</option>
                  <option value="SIDE_STORY">SIDE_STORY (Spin-off or OVA)</option>
                  <option value="ALTERNATIVE">ALTERNATIVE (Alternate setting/version)</option>
                  <option value="PARENT">PARENT (Main series of a spin-off)</option>
                  <option value="SUMMARY">SUMMARY (Movie recap)</option>
                  <option value="ADAPTATION">ADAPTATION (Original work)</option>
                  <option value="OTHER">OTHER</option>
                </select>
              </div>

              {/* Reciprocal Checkbox */}
              <div className="flex flex-col justify-end">
                <label className="flex items-center gap-2 p-2.5 rounded-lg border border-slate-200 bg-slate-50 cursor-pointer hover:bg-slate-100 transition-colors">
                  <input
                    type="checkbox"
                    checked={manualReciprocal}
                    onChange={e => setManualReciprocal(e.target.checked)}
                    className="w-4 h-4 text-blue-600 rounded focus:ring-blue-500"
                  />
                  <div className="text-xs">
                    <span className="font-bold text-slate-800">Auto-create Reciprocal Link</span>
                    <p className="text-slate-500 text-[11px]">e.g. If Sequel, target automatically gets Prequel</p>
                  </div>
                </label>
              </div>
            </div>

            {/* Target Anime Selector */}
            <div>
              <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-2">
                3. Select Target Anime (Destination)
              </label>
              <input
                type="text"
                placeholder="Type to filter target anime title..."
                value={targetSearch}
                onChange={e => setTargetSearch(e.target.value)}
                className="w-full px-3.5 py-2 text-sm rounded-lg border border-slate-200 mb-2 focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
              />
              <select
                value={manualTargetId}
                onChange={e => setManualTargetId(e.target.value)}
                required
                className="w-full px-3.5 py-2.5 rounded-lg border border-slate-200 text-sm focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 cursor-pointer"
              >
                <option value="">-- Choose Target Anime --</option>
                {(targetSearch ? filteredTargetCatalog : allAnimeCatalog).map(a => (
                  <option key={a.id} value={a.id}>
                    {a.title} {a.year ? `(${a.year})` : ''}
                  </option>
                ))}
              </select>
            </div>

            <button
              type="submit"
              disabled={savingManual || !manualSourceId || !manualTargetId}
              className="w-full py-3 px-4 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-bold text-sm shadow-md transition-all flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
            >
              {savingManual ? (
                <>
                  <i className="ri-loader-4-line animate-spin"></i>
                  <span>Connecting Anime...</span>
                </>
              ) : (
                <>
                  <i className="ri-link"></i>
                  <span>Create Anime Relation</span>
                </>
              )}
            </button>
          </form>
        </div>
      )}

      {/* ─── TAB 4: SINGLE ANIME TREE INSPECTOR ─────────────────────── */}
      {activeSubTab === 'inspector' && (
        <div className="space-y-4">
          {/* Select Anime to Inspect */}
          <div className="bg-white p-5 rounded-2xl border border-slate-200 flex flex-col sm:flex-row items-center gap-4">
            <div className="relative flex-1 w-full">
              <i className="ri-search-line absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400"></i>
              <input
                type="text"
                placeholder="Search anime to inspect..."
                value={inspectorSearch}
                onChange={e => setInspectorSearch(e.target.value)}
                className="w-full pl-10 pr-4 py-2.5 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
              />
            </div>

            <select
              value={inspectorAnimeId}
              onChange={e => loadInspector(e.target.value)}
              className="w-full sm:w-80 px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm font-medium text-slate-700 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 cursor-pointer"
            >
              <option value="">-- Choose Anime to Inspect --</option>
              {allAnimeCatalog
                .filter(a => 
                  a.title.toLowerCase().includes(inspectorSearch.toLowerCase()) ||
                  (a.title_english && a.title_english.toLowerCase().includes(inspectorSearch.toLowerCase()))
                )
                .slice(0, 50)
                .map(a => (
                  <option key={a.id} value={a.id}>
                    {a.title} {a.year ? `(${a.year})` : ''}
                  </option>
                ))}
            </select>
          </div>

          {loadingInspector ? (
            <div className="py-20 flex justify-center items-center">
              <SparkleLoadingSpinner size="lg" text="Tracing relation constellation..." />
            </div>
          ) : !inspectorData ? (
            <div className="bg-white rounded-2xl border border-slate-200 p-12 text-center">
              <i className="ri-node-tree text-slate-300 text-5xl mb-3"></i>
              <h3 className="font-bold text-slate-800 text-base">Select an anime above</h3>
              <p className="text-slate-500 text-xs mt-1">
                View its full franchise constellation, connected prequels, sequels, OVAs, and inbound relations.
              </p>
            </div>
          ) : (
            <div className="space-y-6">
              {/* Selected Anime Banner */}
              <div className="bg-white rounded-2xl border border-slate-200 p-6 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-5">
                <div className="flex items-center gap-4">
                  <div className="w-16 h-22 rounded-xl bg-slate-100 overflow-hidden shrink-0 border border-slate-200 shadow-sm">
                    {inspectorData.anime?.poster_url ? (
                      <img
                        src={inspectorData.anime.poster_url}
                        alt={inspectorData.anime.title}
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center text-slate-400">
                        <i className="ri-image-line text-xl"></i>
                      </div>
                    )}
                  </div>
                  <div>
                    <div className="flex items-center gap-2">
                      <h2 className="text-lg font-bold text-slate-800">
                        {inspectorData.anime?.title}
                      </h2>
                      {inspectorData.anime?.year && (
                        <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 text-xs font-semibold">
                          {inspectorData.anime.year}
                        </span>
                      )}
                    </div>
                    {inspectorData.anime?.title_english && (
                      <div className="text-xs text-slate-500 mt-0.5">
                        {inspectorData.anime.title_english}
                      </div>
                    )}
                    <div className="flex items-center gap-3 text-xs text-slate-500 mt-2">
                      <span>Type: <strong className="text-slate-700">{inspectorData.anime?.type?.toUpperCase()}</strong></span>
                      <span>Total Relations: <strong className="text-blue-600">{inspectorData.totalRelations || 0}</strong></span>
                      <span>Inbound: <strong className="text-indigo-600">{inspectorData.incoming?.length || 0}</strong></span>
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    onClick={() => handleSyncSingleAnime(inspectorData.anime)}
                    disabled={runningAction === `sync-${inspectorData.anime.id}`}
                    className="px-4 py-2 rounded-xl bg-blue-50 hover:bg-blue-100 text-blue-700 font-semibold text-xs transition-colors flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    {runningAction === `sync-${inspectorData.anime.id}` ? (
                      <i className="ri-loader-4-line animate-spin"></i>
                    ) : (
                      <i className="ri-refresh-line"></i>
                    )}
                    Re-Sync from AniList/MAL
                  </button>
                  <a
                    href={`/anime/${inspectorData.anime.id}`}
                    target="_blank"
                    rel="noreferrer"
                    className="px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold text-xs transition-colors flex items-center gap-1.5 cursor-pointer"
                  >
                    <i className="ri-external-link-line"></i>
                    View on Site
                  </a>
                </div>
              </div>

              {/* Relations Grid */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {/* Outgoing Relations */}
                <div className="bg-white rounded-2xl border border-slate-200 p-5">
                  <h3 className="font-bold text-slate-800 text-sm mb-3 flex items-center gap-2">
                    <i className="ri-arrow-right-line text-emerald-600"></i>
                    Direct Franchise Connections ({inspectorData.outgoing?.length || 0})
                  </h3>

                  {inspectorData.outgoing?.length === 0 ? (
                    <div className="py-8 text-center text-slate-400 text-xs">
                      No direct outgoing relations for this anime.
                    </div>
                  ) : (
                    <div className="space-y-2.5">
                      {inspectorData.outgoing?.map((rel: any) => {
                        const badge = getRelationBadge(rel.relationType);
                        return (
                          <div
                            key={rel.id}
                            className="p-3 rounded-xl border border-slate-100 hover:border-slate-200 bg-slate-50/50 flex items-center justify-between gap-3"
                          >
                            <div className="flex items-center gap-2.5 min-w-0">
                              <div className="w-10 h-13 rounded bg-slate-200 overflow-hidden shrink-0">
                                {rel.target?.posterUrl && (
                                  <img
                                    src={rel.target.posterUrl}
                                    alt={rel.target.title}
                                    className="w-full h-full object-cover"
                                  />
                                )}
                              </div>
                              <div className="min-w-0">
                                <div className="flex items-center gap-1.5">
                                  <span className={`px-2 py-0.5 rounded text-[10px] font-bold border ${badge.bg}`}>
                                    {rel.relationType}
                                  </span>
                                  {rel.isLocal ? (
                                    <span className="text-[10px] text-emerald-600 font-semibold">● Catalog</span>
                                  ) : (
                                    <span className="text-[10px] text-purple-600 font-semibold">● {rel.target?.format || 'External'}</span>
                                  )}
                                </div>
                                <div className="font-bold text-xs text-slate-800 truncate mt-1">
                                  {rel.target?.title}
                                </div>
                              </div>
                            </div>

                            <button
                              onClick={() => handleDeleteRelation(rel.id, true)}
                              className="text-slate-400 hover:text-rose-600 p-1.5 transition-colors cursor-pointer"
                              title="Delete link"
                            >
                              <i className="ri-delete-bin-line"></i>
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* Inbound Relations */}
                <div className="bg-white rounded-2xl border border-slate-200 p-5">
                  <h3 className="font-bold text-slate-800 text-sm mb-3 flex items-center gap-2">
                    <i className="ri-arrow-left-line text-sky-600"></i>
                    Inbound Relations from other Anime ({inspectorData.incoming?.length || 0})
                  </h3>

                  {inspectorData.incoming?.length === 0 ? (
                    <div className="py-8 text-center text-slate-400 text-xs">
                      No inbound relations from other anime.
                    </div>
                  ) : (
                    <div className="space-y-2.5">
                      {inspectorData.incoming?.map((inc: any) => {
                        const badge = getRelationBadge(inc.relationType);
                        return (
                          <div
                            key={inc.id}
                            className="p-3 rounded-xl border border-slate-100 bg-slate-50/50 flex items-center justify-between gap-3"
                          >
                            <div className="flex items-center gap-2.5 min-w-0">
                              <div className="w-10 h-13 rounded bg-slate-200 overflow-hidden shrink-0">
                                {inc.source?.poster_url && (
                                  <img
                                    src={inc.source.poster_url}
                                    alt={inc.source.title}
                                    className="w-full h-full object-cover"
                                  />
                                )}
                              </div>
                              <div className="min-w-0">
                                <span className={`px-2 py-0.5 rounded text-[10px] font-bold border ${badge.bg}`}>
                                  {inc.relationType} from
                                </span>
                                <div className="font-bold text-xs text-slate-800 truncate mt-1">
                                  {inc.source?.title}
                                </div>
                              </div>
                            </div>

                            <button
                              onClick={() => loadInspector(inc.source?.id)}
                              className="text-xs text-blue-600 hover:text-blue-800 font-semibold px-2 py-1 rounded bg-blue-50 cursor-pointer shrink-0"
                            >
                              Switch Tree
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
