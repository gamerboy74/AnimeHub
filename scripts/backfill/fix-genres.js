import { AnimeGenresManager } from '../../server/services/anime-genres-manager.js';

async function main() {
  const args = process.argv.slice(2);
  const isHelp = args.includes('--help') || args.includes('-h');

  if (isHelp) {
    console.log('═══════════════════════════════════════════════════════════');
    console.log('         🏷️  AnimeHub - Anime Genres Fixer Tool             ');
    console.log('═══════════════════════════════════════════════════════════\n');
    console.log('Usage: node scripts/backfill/fix-genres.js [options]\n');
    console.log('Options:');
    console.log('  --scan             Only run diagnostics and print health metrics');
    console.log('  --sanitize         Format casing, strip whitespace, and deduplicate tags');
    console.log('  --harmonize        Synchronize core genres across franchise seasons');
    console.log('  --enrich [N]       Fetch canonical genres from AniList for under-tagged anime (default: 15)');
    console.log('  --all              Run all repairs in sequence (default if no flags given)');
    console.log('  --help, -h         Show this help message\n');
    process.exit(0);
  }

  const isAll = args.includes('--all') || args.length === 0;
  const isScan = args.includes('--scan');
  const isSanitize = args.includes('--sanitize');
  const isHarmonize = args.includes('--harmonize');
  const isEnrich = args.includes('--enrich');

  console.log('═══════════════════════════════════════════════════════════');
  console.log('         🏷️  AnimeHub - Anime Genres Fixer Tool             ');
  console.log('═══════════════════════════════════════════════════════════\n');

  // Initial Scan
  const initialScan = await AnimeGenresManager.scanGenres();
  if (!initialScan.success) {
    console.error('❌ Failed to scan genres:', initialScan.error);
    process.exit(1);
  }

  console.log('📊 Initial Genres Diagnostics:');
  console.log(`   • Total Catalog Anime: ${initialScan.stats.totalAnime}`);
  console.log(`   • Unique Genres in DB: ${initialScan.stats.uniqueGenresCount}`);
  console.log(`   • Anime with 0 Genres: ${initialScan.stats.emptyGenresCount}`);
  console.log(`   • Under-tagged (<= 1 genre): ${initialScan.stats.underTaggedCount}`);
  console.log(`   • Formatting / Duplicate Issues: ${initialScan.stats.formattingIssuesCount}`);
  console.log(`   • Franchise Season Divergences: ${initialScan.stats.franchiseDivergenceCount}`);
  console.log(`   • Overall Health Score: ${initialScan.stats.healthScore}%\n`);

  if (isScan && !isAll) {
    console.log('Top 15 Genres Across Catalog:');
    for (const item of initialScan.genreBreakdown.slice(0, 15)) {
      console.log(`   • ${item.name.padEnd(18)} : ${item.count} anime`);
    }
    return;
  }

  if (isSanitize || isAll) {
    console.log('▶ Running: Sanitizing and normalizing genre tags...');
    const sanRes = await AnimeGenresManager.sanitizeGenres();
    console.log(`  ✔ ${sanRes.message}\n`);
  }

  if (isHarmonize || isAll) {
    console.log('▶ Running: Harmonizing genres across franchise seasons...');
    const harmRes = await AnimeGenresManager.harmonizeFranchiseGenres();
    console.log(`  ✔ ${harmRes.message}\n`);
  }

  if (isEnrich || isAll) {
    const limitIdx = args.indexOf('--enrich');
    const limit = limitIdx !== -1 && args[limitIdx + 1] ? Number(args[limitIdx + 1]) : (isAll ? 15 : 25);
    console.log(`▶ Running: Enriching under-tagged anime from AniList (limit: ${limit})...`);
    const enrichRes = await AnimeGenresManager.enrichFromAniList(limit);
    console.log(`  ✔ ${enrichRes.message}\n`);
  }

  // Final Diagnostics Scan
  const finalScan = await AnimeGenresManager.scanGenres();
  if (finalScan.success) {
    console.log('═══════════════════════════════════════════════════════════');
    console.log('🎉 Fix Operations Completed! New Database State:');
    console.log(`   • Unique Genres in DB: ${finalScan.stats.uniqueGenresCount}`);
    console.log(`   • Under-tagged Anime: ${finalScan.stats.underTaggedCount} (was ${initialScan.stats.underTaggedCount})`);
    console.log(`   • Franchise Divergences: ${finalScan.stats.franchiseDivergenceCount} (was ${initialScan.stats.franchiseDivergenceCount})`);
    console.log(`   • New Health Score: ${finalScan.stats.healthScore}% (was ${initialScan.stats.healthScore}%)`);
    console.log('═══════════════════════════════════════════════════════════\n');
  }
}

main().catch(err => {
  console.error('Fatal execution error:', err);
  process.exit(1);
});
