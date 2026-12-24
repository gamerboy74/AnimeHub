import { AnimeRelationsManager } from '../../server/services/anime-relations-manager.js';

async function main() {
  const args = process.argv.slice(2);
  const isAll = args.includes('--all') || args.length === 0;
  const isScan = args.includes('--scan');
  const isLink = args.includes('--link');
  const isReciprocal = args.includes('--reciprocal');
  const isFranchise = args.includes('--franchise');
  const isSyncMissing = args.includes('--sync-missing');

  const isHelp = args.includes('--help') || args.includes('-h');
  if (isHelp) {
    console.log('═══════════════════════════════════════════════════════════');
    console.log('        🎬 AnimeHub - Anime Relations Fixer Tool           ');
    console.log('═══════════════════════════════════════════════════════════\n');
    console.log('Usage: node scripts/backfill/fix-relations.js [options]\n');
    console.log('Options:');
    console.log('  --scan             Only run diagnostics and print health score');
    console.log('  --link             Auto-link string MAL IDs to local catalog UUIDs');
    console.log('  --reciprocal       Fix bidirectional links (Sequel <-> Prequel, etc.)');
    console.log('  --franchise        Auto-detect and link franchise seasons chronologically');
    console.log('  --sync-missing [N] Fetch external relations from AniList for anime without relations (default: 10)');
    console.log('  --all              Run all repairs in sequence (default if no flags given)');
    console.log('  --help, -h         Show this help message\n');
    process.exit(0);
  }

  console.log('═══════════════════════════════════════════════════════════');
  console.log('        🎬 AnimeHub - Anime Relations Fixer Tool           ');
  console.log('═══════════════════════════════════════════════════════════\n');

  // Initial Scan
  const initialScan = await AnimeRelationsManager.scanRelations();
  if (!initialScan.success) {
    console.error('❌ Failed to scan relations:', initialScan.error);
    process.exit(1);
  }

  console.log('📊 Initial Relations Diagnostics:');
  console.log(`   • Total Relations in DB: ${initialScan.stats.totalRelations}`);
  console.log(`   • Total Catalog Anime: ${initialScan.stats.totalAnime}`);
  console.log(`   • Linked to Local Anime: ${initialScan.stats.linkedToLocalCount}`);
  console.log(`   • Unlinked (Points to MAL ID): ${initialScan.stats.unlinkedCount}`);
  console.log(`   • External Only (Manga/Novel/Unimported): ${initialScan.stats.externalOnlyCount}`);
  console.log(`   • Missing Reciprocal Links: ${initialScan.stats.missingReciprocalCount}`);
  console.log(`   • Anime with 0 Relations: ${initialScan.stats.animeWithoutRelationsCount}`);
  console.log(`   • Health Score: ${initialScan.stats.healthScore}%\n`);

  if (isScan && !isAll) {
    process.exit(0);
  }

  if (isLink || isAll) {
    console.log('▶ Running: Auto-linking to local catalog anime...');
    const linkRes = await AnimeRelationsManager.autoLinkLocalAnime();
    console.log(`  ✔ ${linkRes.message}\n`);
  }

  if (isReciprocal || isAll) {
    console.log('▶ Running: Fixing reciprocal / bidirectional relations...');
    const recRes = await AnimeRelationsManager.fixReciprocalRelations();
    console.log(`  ✔ ${recRes.message}\n`);
  }

  if (isFranchise || isAll) {
    console.log('▶ Running: Auto-detecting franchise seasons and chronological links...');
    const franRes = await AnimeRelationsManager.autoDetectFranchiseRelations();
    console.log(`  ✔ ${franRes.message}\n`);
  }

  if (isSyncMissing || isAll) {
    const limitIdx = args.indexOf('--sync-missing');
    const limit = limitIdx !== -1 && args[limitIdx + 1] ? Number(args[limitIdx + 1]) : (isAll ? 10 : 20);
    console.log(`▶ Running: Syncing external relations for anime missing relations (limit: ${limit})...`);
    const syncRes = await AnimeRelationsManager.batchSyncMissingRelations(limit);
    console.log(`  ✔ ${syncRes.message}\n`);
  }

  // Final Scan
  console.log('═══════════════════════════════════════════════════════════');
  console.log('🎉 Fix Operations Completed! New Database State:');
  const finalScan = await AnimeRelationsManager.scanRelations();
  console.log(`   • Total Relations in DB: ${finalScan.stats.totalRelations} (+${finalScan.stats.totalRelations - initialScan.stats.totalRelations})`);
  console.log(`   • Linked to Local Anime: ${finalScan.stats.linkedToLocalCount} (+${finalScan.stats.linkedToLocalCount - initialScan.stats.linkedToLocalCount})`);
  console.log(`   • Unlinked (Points to MAL ID): ${finalScan.stats.unlinkedCount}`);
  console.log(`   • Missing Reciprocal Links: ${finalScan.stats.missingReciprocalCount}`);
  console.log(`   • Anime with 0 Relations: ${finalScan.stats.animeWithoutRelationsCount}`);
  console.log(`   • Health Score: ${finalScan.stats.healthScore}%\n`);
  console.log('═══════════════════════════════════════════════════════════');
}

main().then(() => process.exit(0)).catch(err => {
  console.error('Fatal error:', err);
  process.exit(1);
});
