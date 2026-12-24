import dotenv from 'dotenv';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

// Load dotenv
dotenv.config({ path: join(__dirname, "..", "..", ".env") });
import { AnimeSugeScraperService } from '../../server/scrapers/animesuge.js';
import { closeBrowser } from '../../server/services/queue.js';

async function runServiceTest() {
  console.log('🚀 Running AnimeSugeScraperService integration test with Brave...');
  try {
    const animeUrl = 'Naruto';
    const result = await AnimeSugeScraperService.scrapeAnimeEpisode(animeUrl, 1, {
      timeout: 35000,
      retries: 1,
      lang: 'sub'
    });

    console.log('\n🎉 TEST RESULT SUMMARY:');
    console.log('==================================================');
    console.log(`Success: ${result.success}`);
    if (result.success) {
      console.log(`Watch URL: ${result.watchUrl}`);
      console.log(`Primary Stream: ${result.streamUrl}`);
      console.log(`Sources Count: ${result.episodeData?.sources?.length || 0}`);
      result.episodeData?.sources?.forEach((s, idx) => {
        console.log(`   [Server #${idx + 1}] Label: ${s.label} (${s.lang})`);
        console.log(`   Embed URL: ${s.iframeUrl}`);
      });
    } else {
      console.log(`Error: ${result.error}`);
    }
    console.log('==================================================');

  } catch (error) {
    console.error('❌ Integration Test Failed:', error);
  } finally {
    await closeBrowser();
  }
}

runServiceTest();
