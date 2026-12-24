import { getBrowser } from "../services/queue.js";
import { extractSeasonNumber } from "../utils/seasonExtractor.js";
import fs from "fs";
import { spawn } from "child_process";
import { join, dirname } from "path";
import { fileURLToPath } from "url";
import { chromium } from "playwright-extra";
import { setupScraperPage } from "../utils/resourceBlocker.js";
import { getCoreTitle, decodeHtmlEntities } from "./base.js";
export { getCoreTitle, decodeHtmlEntities };

function verifyEpisodeNumberInUrl(loadedUrl, requestedEpisode) {
  try {
    const url = new URL(loadedUrl);
    
    // Check if redirected to home page or completely different section
    if (url.pathname === "/" || url.pathname === "") {
      return false; // Mismatch!
    }

    // Check query params
    const epParam = url.searchParams.get("ep");
    if (epParam) {
      const parsedEp = parseInt(epParam);
      if (!isNaN(parsedEp) && parsedEp !== requestedEpisode) {
        return false; // Mismatch!
      }
    }
    
    // Check path suffix (e.g. /ep-10 or -episode-10 or /episode/10)
    const pathname = url.pathname.toLowerCase();
    const pathPatterns = [
      /\/ep-(\d+)(?:\/|$)/i,
      /\/-episode-(\d+)(?:\/|$)/i,
      /\/episode\/(\d+)(?:\/|$)/i,
      /\/episode-(\d+)(?:\/|$)/i
    ];
    let foundEpisodeInPath = false;
    for (const pattern of pathPatterns) {
      const match = pathname.match(pattern);
      if (match) {
        foundEpisodeInPath = true;
        const parsedEp = parseInt(match[1]);
        if (!isNaN(parsedEp) && parsedEp !== requestedEpisode) {
          return false; // Mismatch!
        }
      }
    }

    if (!epParam && !foundEpisodeInPath && (pathname.includes("/watch") || pathname.includes("/anime"))) {
      if (requestedEpisode > 1) {
        return false;
      }
    }
  } catch (e) {}
  return true;
}

export class ReAnimeScraperService {
  static BASE_URL = "https://reanime.to";
  static USER_AGENT =
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";

  static normalizeUrl(inputUrl) {
    if (!inputUrl) return "";
    if (/^https?:\/\//i.test(inputUrl)) return inputUrl;
    return `${this.BASE_URL}${inputUrl.startsWith("/") ? "" : "/"}${inputUrl}`;
  }

  static async resolveWatchUrlWithPage(page, inputUrl, episodeNumber = 1, options = {}) {
    if (!inputUrl) {
      throw new Error("A Re:ANIME URL or title is required");
    }

    const isUrl = /^https?:\/\//i.test(inputUrl) || inputUrl.includes("reanime.to") || inputUrl.includes("/");

    let animeUrl = "";

    if (isUrl) {
      const normalizedUrl = this.normalizeUrl(inputUrl);

      // If it's already a watch URL, just parse, set params, and return
      if (/\/watch\//i.test(normalizedUrl)) {
        const watchUrlObj = new URL(normalizedUrl);
        if (episodeNumber) {
          watchUrlObj.searchParams.set("ep", String(episodeNumber));
        }
        if (options.lang) {
          watchUrlObj.searchParams.set("lang", options.lang);
        } else if (!watchUrlObj.searchParams.has("lang")) {
          watchUrlObj.searchParams.set("lang", "sub");
        }
        return watchUrlObj.toString();
      }

      animeUrl = normalizedUrl;
    } else {
      // It's a title! Search for it on Re:ANIME
      try {
        await page.goto(this.BASE_URL, { waitUntil: "commit", timeout: 20000 });
      } catch (gotoErr) {
        console.warn("⚠️ Home page navigation warning (ignored):", gotoErr.message);
      }
      await page.waitForTimeout(3000); // Wait for Cloudflare/Turnstile

      // Check for Cloudflare Turnstile block
      let pageTitle = await page.title().catch(() => "");
      let hasTurnstile = (await page.$('iframe[src*="challenges.cloudflare.com"]').catch(() => null)) || 
                            (await page.$('[name="cf-turnstile-response"]').catch(() => null)) ||
                            pageTitle.includes("Just a moment...");
      if (hasTurnstile) {
        console.log("⚠️ Cloudflare challenge detected on search/home page — waiting 12s for auto-resolve...");
        await page.waitForTimeout(12000);
        
        // Re-check
        pageTitle = await page.title().catch(() => "");
        const stillBlocked = (await page.$('iframe[src*="challenges.cloudflare.com"]').catch(() => null)) || 
                             (await page.$('[name="cf-turnstile-response"]').catch(() => null)) ||
                             pageTitle.includes("Just a moment...");
        if (stillBlocked) {
          throw new Error("Cloudflare Turnstile challenge active on search/home page — manual solve required");
        } else {
          console.log("🎉 Cloudflare challenge auto-resolved on search/home page!");
        }
      }

      // Find search input using robust waiting and multiple selector fallbacks
      let searchInput = null;
      try {
        searchInput = await page.waitForSelector('input[placeholder*="Search" i], input[type="search"], input[name="search"]', { timeout: 8000 });
      } catch (e) {
        try {
          searchInput = await page.waitForSelector('input[type="text"]', { timeout: 4000 });
        } catch (e2) {
          // If direct input not found, try finding the search icon/button to toggle the input visibility
          console.log("🔍 Search input not immediately visible, looking for toggle button...");
          const searchIcon = await page.$('.search-btn, .search-icon, button:has-text("Search"), [class*="search"]');
          if (searchIcon) {
            await searchIcon.click();
            await page.waitForTimeout(1500);
            try {
              searchInput = await page.waitForSelector('input[placeholder*="Search" i], input[type="search"], input[type="text"]', { timeout: 5000 });
            } catch (e3) {}
          }
        }
      }

      // Ultimate Fallback: Iterate all <input> elements on the page and match keyword attributes
      if (!searchInput) {
        console.log("🔍 Running ultimate search input scanner fallback...");
        const inputs = await page.$$('input');
        for (const input of inputs) {
          const placeholder = await input.getAttribute('placeholder').catch(() => '') || '';
          const type = await input.getAttribute('type').catch(() => '') || '';
          const id = await input.getAttribute('id').catch(() => '') || '';
          const name = await input.getAttribute('name').catch(() => '') || '';
          const className = await input.getAttribute('class').catch(() => '') || '';
          
          if (
            placeholder.toLowerCase().includes('search') ||
            id.toLowerCase().includes('search') ||
            name.toLowerCase().includes('search') ||
            className.toLowerCase().includes('search') ||
            type === 'search' ||
            type === 'text'
          ) {
            searchInput = input;
            console.log(`🎯 Ultimate Fallback matched input: name="${name}" placeholder="${placeholder}" type="${type}"`);
            break;
          }
        }
      }

      if (!searchInput) {
        throw new Error("Could not find search input on Re:ANIME");
      }

      await searchInput.click();
      await searchInput.fill("");
      // Clean search term to strip apostrophes and special characters which often break exact-match search indexes
      const cleanSearchTerm = inputUrl
        .replace(/['’`‘"”]/g, "") // strip apostrophes and quotes entirely
        .replace(/[:\-–—]/g, " ") // replace colons and dashes with spaces
        .replace(/\s+/g, " ")     // normalize multiple spaces
        .trim();
      
      console.log(`⌨️ Typing cleaned search query: "${cleanSearchTerm}"`);
      await searchInput.type(cleanSearchTerm, { delay: 100 });
      await page.waitForTimeout(500);
      await searchInput.press("Enter");

      console.log("⏳ Waiting for search results to load...");
      try {
        // Wait dynamically up to 6 seconds for any anime/watch link to appear
        await page.waitForSelector('a[href*="/anime/"], a[href*="/watch/"]', { timeout: 6000 });
        console.log("✅ Search results loaded dynamically!");
      } catch (e) {
        console.log("⚠️ Search results took too long to load dynamically. Proceeding anyway...");
        await page.waitForTimeout(1000);
      }

      // Extract all links
      const links = await page.$$eval('a', el => el.map(a => ({
        href: a.href,
        text: a.innerText
      })));

      const animeLinks = links.filter(l => l.href && (l.href.includes('/anime/') || l.href.includes('/watch/')));

      const targetSeason = extractSeasonNumber(inputUrl);
      const cleanStr = (s) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
      const targetClean = cleanStr(inputUrl);
      const targetCore = getCoreTitle(inputUrl);

      let matchedLink = null;
      let bestScore = -1;
      for (const link of animeLinks) {
        // link.text contains noisy multi-line content (ratings, episode counts, etc.)
        // Extract just the actual title: the last non-empty, non-numeric, non-type line
        const rawLines = (link.text || '').split(/\n/).map(l => l.trim()).filter(Boolean);
        const typeKeywords = new Set(['TV', 'MOVIE', 'ONA', 'OVA', 'SPECIAL', 'MUSIC']);
        const titleLine = rawLines.reverse().find(l =>
          l.length > 1 &&
          !/^\d+$/.test(l) &&
          !/^\d+mm$/.test(l) &&
          !/^[\d\s\/]+$/.test(l) &&
          !typeKeywords.has(l.toUpperCase()) &&
          !l.includes('·') &&
          !['ADD TO LIST', 'Watching', 'Planning', 'Completed', 'Paused', 'Dropped', 'PG-13', 'R', 'G'].includes(l)
        ) || rawLines[rawLines.length - 1] || link.text;

        const resultSeasonNum = extractSeasonNumber(titleLine);
        if (targetSeason !== resultSeasonNum) {
          const displayText = titleLine.slice(0, 60);
          console.log(`   ⏭️ Skipping result "${displayText}" (Season ${resultSeasonNum}) - mismatch with target (Season ${targetSeason})`);
          continue;
        }

        const textClean = cleanStr(titleLine);
        const textCore = getCoreTitle(titleLine);

        // Guard: only allow "target contains result" if result is ≥80% as long (prevents "Link Click" matching "Link Click: Bridon Arc")
        const isCleanMatch = textClean && (textClean.includes(targetClean) || (targetClean.includes(textClean) && textClean.length / targetClean.length >= 0.8));
        const isCoreMatch = textCore && (textCore.includes(targetCore) || (targetCore.includes(textCore) && textCore.length / targetCore.length >= 0.8));

        if (isCleanMatch || isCoreMatch) {
          const lenRatio = Math.min(textClean.length, targetClean.length) / Math.max(textClean.length, targetClean.length || 1);
          const containsBonus = (textClean.includes(targetClean) || targetClean.includes(textClean)) ? 0.05 : 0;
          const cleanBonus = isCleanMatch ? 0.1 : 0;
          
          // Calculate mismatch penalty for special terms (specials, ova, movie, specials, etc.)
          let penalty = 0;
          const specialTerms = ['special', 'specials', 'ova', 'ona', 'movie', 'film', 'spinoff', 'spin-off'];
          for (const term of specialTerms) {
            const hasWord = (str, word) => new RegExp(`\\b${word}\\b`, 'i').test(str);
            if (hasWord(inputUrl, term) !== hasWord(titleLine, term)) {
              penalty += 0.4;
            }
          }

          const score = Math.max(0, lenRatio + containsBonus + cleanBonus - penalty);
          const truncatedTitle = titleLine.length > 60 ? titleLine.slice(0, 57) + "..." : titleLine;
          console.log(`🎯 Candidate match: "${truncatedTitle}" -> ${link.href} (score: ${score.toFixed(2)}${penalty > 0 ? `, penalty: -${penalty.toFixed(2)}` : ''})`);
          if (score > bestScore) {
            matchedLink = link.href;
            bestScore = score;
          }
        }
      }

      if (!matchedLink || bestScore < 0.65) {
        throw new Error(`Could not find a secure search result matching "${inputUrl}" (Season ${targetSeason}) on Re:ANIME (best score: ${bestScore === -1 ? 'none' : bestScore.toFixed(2)}).`);
      }

      // If the match is already a watch URL, parse, set params, and return
      if (/\/watch\//i.test(matchedLink)) {
        const watchUrlObj = new URL(matchedLink);
        if (episodeNumber) {
          watchUrlObj.searchParams.set("ep", String(episodeNumber));
        }
        if (options.lang) {
          watchUrlObj.searchParams.set("lang", options.lang);
        } else if (!watchUrlObj.searchParams.has("lang")) {
          watchUrlObj.searchParams.set("lang", "sub");
        }
        return watchUrlObj.toString();
      }

      animeUrl = matchedLink;
    }

    // If we got here, we have an animeUrl (like /anime/...)
    // Navigate to the anime detail page to get the watch URL
    console.log(`🌐 Navigating to anime detail page to resolve watch URL: ${animeUrl}`);
    try {
      await page.goto(animeUrl, { waitUntil: "commit", timeout: 20000 });
    } catch (gotoErr) {
      console.warn("⚠️ Anime detail page navigation warning (ignored):", gotoErr.message);
    }
    await page.waitForTimeout(3000);

    // Look for a link containing /watch/
    const watchLink = await page.locator('a[href*="/watch/"]').first().getAttribute('href').catch(() => null);
    if (!watchLink) {
      // Fallback: Construct it from slug if we can't find one
      const match = animeUrl.match(/\/anime\/([a-z0-9-]+)-([a-z0-9]+)$/i);
      if (match) {
        const fullSlug = match[1];
        const id = match[2];
        const lang = options.lang || "sub";
        const constructedWatchUrl = `${this.BASE_URL}/watch/${fullSlug}-${id}?ep=${episodeNumber}&lang=${lang}`;
        console.log(`⚠️ No watch link found. Fallback constructed watch URL: ${constructedWatchUrl}`);
        return constructedWatchUrl;
      }
      throw new Error("Could not find a watch link on the Re:ANIME detail page");
    }

    const watchUrlObj = new URL(this.normalizeUrl(watchLink));
    if (episodeNumber) {
      watchUrlObj.searchParams.set("ep", String(episodeNumber));
    }
    if (options.lang) {
      watchUrlObj.searchParams.set("lang", options.lang);
    } else if (!watchUrlObj.searchParams.has("lang")) {
      watchUrlObj.searchParams.set("lang", "sub");
    }

    return watchUrlObj.toString();
  }

  static async launchManualBypass() {
    console.log("\n⚠️ Headless Cloudflare bypass failed. Attempting to connect to Chrome via CDP on port 9222...");
    
    let browser;
    let isCDP = false;
    try {
      try {
        browser = await chromium.connectOverCDP("http://127.0.0.1:9222");
        isCDP = true;
        console.log("✅ Connected successfully to Chrome via CDP!");
      } catch (cdpErr) {
        console.log("⚠️ CDP connection failed (Chrome is likely not running on port 9222). Trying to auto-launch Chrome with dev profile...");
        try {
          const chromePaths = [
            "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
            "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
            process.env.LOCALAPPDATA ? join(process.env.LOCALAPPDATA, "Google/Chrome/Application/chrome.exe") : "",
            process.env.PROGRAMFILES ? join(process.env.PROGRAMFILES, "Google/Chrome/Application/chrome.exe") : "",
            process.env["PROGRAMFILES(X86)"] ? join(process.env["PROGRAMFILES(X86)"], "Google/Chrome/Application/chrome.exe") : ""
          ].filter(Boolean);
          const chromePath = chromePaths.find(p => p && fs.existsSync(p));
          if (chromePath) {
            console.log(`🚀 Found Google Chrome at: ${chromePath}. Launching process...`);
            const chromeProcess = spawn(chromePath, [
              "--remote-debugging-port=9222",
              "--user-data-dir=C:\\Users\\gboy3\\chrome-dev-profile"
            ], {
              detached: true,
              stdio: "ignore"
            });
            chromeProcess.unref();
            
            // Wait 4 seconds for Chrome to start up and open port 9222
            await new Promise(r => setTimeout(r, 4000));
            
            browser = await chromium.connectOverCDP("http://127.0.0.1:9222");
            isCDP = true;
            console.log("✅ Connected successfully to auto-launched Chrome via CDP!");
          } else {
            throw new Error("Google Chrome executable not found in standard Windows paths");
          }
        } catch (autoLaunchErr) {
          console.log(`⚠️ Auto-launch failed: ${autoLaunchErr.message}. Falling back to standard headful browser launch...`);
          browser = await chromium.launch({
            headless: false,
            channel: "chrome",
            args: ["--no-sandbox", "--disable-setuid-sandbox"]
          });
        }
      }
      
      let context;
      let page;
      
      if (isCDP) {
        const contexts = browser.contexts();
        if (contexts.length === 0) {
          throw new Error("No active browser contexts found in the running Chrome instance.");
        }
        context = contexts[0];
        const pages = context.pages();
        page = pages.length > 0 ? pages[0] : await context.newPage();
      } else {
        context = await browser.newContext({
          viewport: { width: 1280, height: 720 },
          userAgent: this.USER_AGENT
        });
        page = await context.newPage();
        console.log("🚨 A Chrome window will open on your desktop. Please solve the CAPTCHA there!");
      }
      
      console.log(`🌐 Navigating to Re:ANIME home page: ${this.BASE_URL}...`);
      await page.goto(this.BASE_URL, { waitUntil: "domcontentloaded", timeout: 45000 });
      
      if (isCDP) {
        console.log("\n👀 Please look at your open Chrome window!");
        console.log("👉 If there is a Cloudflare 'Verify you are human' checkbox, please click it.");
      }
      console.log("👉 Waiting for page to fully load after verification...");
      
      // Poll and check if Turnstile is solved
      let solved = false;
      for (let i = 0; i < 30; i++) {
        await page.waitForTimeout(2000);
        const title = await page.title().catch(() => "");
        const hasTurnstile = (await page.$('iframe[src*="challenges.cloudflare.com"]').catch(() => null)) || 
                             (await page.$('[name="cf-turnstile-response"]').catch(() => null)) ||
                             title.includes("Just a moment...");
        
        if (!hasTurnstile && title && !title.includes("Just a moment...")) {
          console.log(`\n🎉 Turnstile solved! Current Title: "${title}"`);
          solved = true;
          break;
        }
        process.stdout.write(".");
      }
      
      if (solved) {
        const userAgent = await page.evaluate(() => navigator.userAgent);
        const storageState = await context.storageState();
        const statePath = join(dirname(fileURLToPath(import.meta.url)), "..", "cf-state.json");
        
        fs.writeFileSync(statePath, JSON.stringify({ userAgent, storageState }, null, 2));
        console.log(`💾 Successfully saved cookies and User-Agent to cf-state.json`);
        return true;
      } else {
        console.log("\n❌ Timeout waiting for manual verification solve.");
        return false;
      }
      
    } catch (e) {
      console.error("❌ Failed to run manual bypass browser:", e.message);
      return false;
    } finally {
      if (browser) {
        await browser.close().catch(() => {});
      }
    }
  }

  static async scrapeAnimeEpisode(inputUrl, episodeNumber = 1, options = {}) {
    const { timeout = 30000, retries = 2 } = options;
    const requestedLang = options.lang ? (options.lang === "dub" ? "dub" : "sub") : "all";

    console.log(
      `🎬 Scraping Re:ANIME for "${inputUrl}" (episode ${episodeNumber}) [${requestedLang}]...`
    );

    let lastError = null;

    for (let attempt = 1; attempt <= retries; attempt++) {
      let browser;
      let context;
      let page;
      let isCDP = false;
      let activeUserAgent = this.USER_AGENT;

      try {
        // Always launch the standard headless browser for background scraping by default.
        // We only trigger headful browser CDP connection when manual solve / verification is actually requested.
        console.log("🚀 Initializing standard headless background browser...");
        browser = await getBrowser();
        isCDP = false;

        if (!browser) {
          throw new Error("Failed to initialize browser");
        }

        const statePath = join(dirname(fileURLToPath(import.meta.url)), "..", "cf-state.json");

        if (isCDP) {
          const contexts = browser.contexts();
          if (contexts.length === 0) {
            throw new Error("No active browser contexts found in the running Chrome instance.");
          }
          context = contexts[0];
          // Open a new page/tab in the existing Chrome instance so we don't interfere with other tabs
          page = await context.newPage();
          
          // Get the active user agent from the real Chrome page
          activeUserAgent = await page.evaluate(() => navigator.userAgent).catch(() => this.USER_AGENT);
        } else {
          const hasState = fs.existsSync(statePath);
          let loadedState = undefined;

          if (hasState) {
            try {
              const raw = fs.readFileSync(statePath, "utf-8");
              const parsed = JSON.parse(raw);
              if (parsed.storageState && parsed.userAgent) {
                console.log("💾 Loading combined Cloudflare clearance session and matching User-Agent...");
                loadedState = parsed.storageState;
                activeUserAgent = parsed.userAgent;
              } else if (parsed.cookies || parsed.origins) {
                console.log("💾 Loading standard Playwright storageState from cf-state.json");
                loadedState = parsed;
              }
            } catch (e) {
              console.error("⚠️ Failed to parse cf-state.json:", e.message);
            }
          }

          context = await browser.newContext({
            storageState: loadedState,
            userAgent: activeUserAgent,
            viewport: { width: 1280, height: 720 },
            bypassCSP: true,
            javaScriptEnabled: true,
            extraHTTPHeaders: {
              Accept:
                "text/html,application/xhtml+xml,application/xml;q=0.9,image/webp,*/*;q=0.8",
              "Accept-Language": "en-US,en;q=0.5",
              "Accept-Encoding": "gzip, deflate",
              DNT: "1",
              Connection: "keep-alive",
              "Upgrade-Insecure-Requests": "1",
            },
          });
          page = await context.newPage();
        }
        
        // Attach high-performance resource blocker (blocks images, media, fonts, and tracking scripts)
        await setupScraperPage(page, { allowedNavigationDomains: ["reanime.to"] });

        // Resolve watchUrl using the page (so we bypass Cloudflare via Playwright)
        const watchUrl = await this.resolveWatchUrlWithPage(page, inputUrl, episodeNumber, options);
        console.log(`🔗 Resolved Re:ANIME watch URL: ${watchUrl}`);

        // Navigate to the watch page
        try {
          await page.goto(watchUrl, {
            waitUntil: "commit",
            timeout: 20000,
          });
        } catch (gotoErr) {
          console.warn("⚠️ Watch page navigation warning (ignored):", gotoErr.message);
        }

        await page.waitForTimeout(4000);

        // Check for Cloudflare Turnstile block on watch page
        let watchPageTitle = await page.title().catch(() => "");
        let watchHasTurnstile = (await page.$('iframe[src*="challenges.cloudflare.com"]').catch(() => null)) || 
                                  (await page.$('[name="cf-turnstile-response"]').catch(() => null)) ||
                                  watchPageTitle.includes("Just a moment...");
        if (watchHasTurnstile) {
          console.log("⚠️ Cloudflare challenge detected on watch page — waiting 12s for auto-resolve...");
          await page.waitForTimeout(12000);
          
          // Re-check
          watchPageTitle = await page.title().catch(() => "");
          const stillBlocked = (await page.$('iframe[src*="challenges.cloudflare.com"]').catch(() => null)) || 
                               (await page.$('[name="cf-turnstile-response"]').catch(() => null)) ||
                               watchPageTitle.includes("Just a moment...");
          if (stillBlocked) {
            throw new Error("Cloudflare Turnstile challenge active on watch page — manual solve required");
          } else {
            console.log("🎉 Cloudflare challenge auto-resolved on watch page!");
          }
        }

        // Verify that the page URL actually matches the requested episode!
        const finalUrl = page.url();
        if (!verifyEpisodeNumberInUrl(finalUrl, episodeNumber)) {
          throw new Error(`Re:ANIME redirected from ${watchUrl} to ${finalUrl}. Episode ${episodeNumber} is likely not available yet.`);
        }

        // Wait for player iframe or server buttons (HD-1 / HD-2) to mount dynamically
        try {
          await page.waitForFunction(
            () => {
              const buttons = Array.from(document.querySelectorAll("button"));
              const hasButtons = buttons.some(b => b.textContent && (b.textContent.includes("HD-1") || b.textContent.includes("HD-2")));
              const iframe = document.querySelector("iframe");
              const hasIframe = !!(iframe && iframe.getAttribute("src"));
              return hasButtons || hasIframe;
            },
            { timeout: Math.min(timeout, 12000) }
          );
        } catch {}

        // Check if server buttons or iframe actually mounted
        const buttonCount = await page.getByRole("button", { name: /HD-[12]/i }).count().catch(() => 0);
        const currentIframeUrl = await page
          .locator("iframe")
          .first()
          .getAttribute("src")
          .catch(() => null);

        // Only declare no servers if NEITHER buttons NOR iframe exist, AND the page explicitly states no servers
        if (buttonCount === 0 && !currentIframeUrl) {
          const noServersAvailable = await page.evaluate(() => {
            const bodyText = document.body.innerText;
            return bodyText.includes("No streaming servers available") || 
                   bodyText.includes("doesn't have any server yet") ||
                   bodyText.includes("This episode doesn't have any sources yet") ||
                   bodyText.includes("This episode doesn't have any server yet");
          });

          if (noServersAvailable) {
            throw new Error("No streaming servers are available for this episode on Re:ANIME.");
          }
        }

        const sources = [];
        const seen = new Set();
        const fallbackUrl = currentIframeUrl;

        // Normalize a URL for dedup — strip volatile params (timestamps, autoPlay flags)
        // so the same embed isn't saved twice just because kuudere_ts changed
        const normUrl = (u) => {
          try {
            const obj = new URL(u);
            for (const p of ['kuudere_ts', 'autoPlay', 'autostart']) obj.searchParams.delete(p);
            return obj.toString();
          } catch { return u; }
        };

        // Isolate scope to the requested language container (SUB or DUB)
        const languagesToScrape = requestedLang === "all" ? ["sub", "dub"] : [requestedLang];

        for (const lang of languagesToScrape) {
          const langLabel = lang === "dub" ? "DUB" : "SUB";
          let targetScope = page;
          let scopeIsolated = false;
          
          try {
            const span = page.locator('span').filter({ hasText: new RegExp(`^\\s*${langLabel}\\s*:?\\s*$`, 'i') }).filter({ visible: true }).first();
            const hasSpan = await span.count() > 0;
            if (hasSpan) {
              targetScope = span.locator('..');
              scopeIsolated = true;
              console.log(`🎯 Isolated Re:ANIME scraper scope to visible ${langLabel} container`);
            } else {
              console.warn(`⚠️ Could not find visible ${langLabel} span — falling back to full page. Lang may be inaccurate.`);
            }
          } catch (e) {
            console.warn("⚠️ Failed to isolate Re:ANIME container scope, falling back to full page search:", e.message);
          }

          for (const label of ["HD-2", "HD-1"]) {
            const buttonCount = await targetScope.getByRole("button", { name: label }).count().catch(() => 0);

            for (let index = 0; index < buttonCount; index++) {
              try {
                await targetScope.getByRole("button", { name: label }).nth(index).click({
                  timeout: 8000,
                  force: true, // bypass transparent overlay div that intercepts pointer events
                });
                await page.waitForTimeout(3000);

                const iframeUrl = await page
                  .locator("iframe")
                  .first()
                  .getAttribute("src")
                  .catch(() => null);

                if (iframeUrl && !seen.has(normUrl(iframeUrl))) {
                  seen.add(normUrl(iframeUrl));
                  sources.push({
                    label,
                    occurrence: index,
                    iframeUrl,
                    lang,
                    scopeIsolated,
                  });
                  console.log(`  ✨ Re:ANIME found server [${langLabel} - ${label}]: ${iframeUrl}`);
                }
              } catch (clickError) {
                console.warn(
                  `⚠️ Failed to click Re:ANIME button ${label} #${index}`,
                  clickError.message
                );
              }
            }
          }
        }

        // Fallback: If no sources were extracted via clicking, use the initial active iframe URL
        const isValidPlayerUrl = (url) => {
          if (!url) return false;
          const u = url.toLowerCase();
          if (u.includes("about:blank") || u.includes("disqus") || u.includes("discord") || u.includes("google") || u.includes("ads") || u.includes("doubleclick")) {
            return false;
          }
          return u.includes("embed") || u.includes("player") || u.includes("flix") || u.includes("reanime.to") || u.includes("vidsrc") || u.includes("vidplay") || u.includes("megaembed") || u.includes("filemoon");
        };

        if (sources.length === 0 && fallbackUrl && isValidPlayerUrl(fallbackUrl)) {
          sources.push({
            label: "active",
            occurrence: 0,
            iframeUrl: fallbackUrl,
            lang: requestedLang === "all" ? "sub" : requestedLang,
            scopeIsolated: false,
          });
        }

        if (sources.length === 0) {
          throw new Error("No video player sources could be resolved for this episode on Re:ANIME.");
        }

        // Save storage state on successful extraction
        if (sources.length > 0) {
          try {
            const storageState = await context.storageState();
            const combined = {
              userAgent: activeUserAgent,
              storageState
            };
            fs.writeFileSync(statePath, JSON.stringify(combined, null, 2));
            console.log("💾 Successfully saved persistent Cloudflare clearance session and User-Agent to cf-state.json");
          } catch (e) {
            console.warn("⚠️ Failed to save Cloudflare clearance state:", e.message);
          }
        }

        if (isCDP) {
          await page.close().catch(() => {});
        } else {
          await context.close().catch(() => {});
        }

        return {
          success: true,
          watchUrl,
          streamUrl: sources[0]?.iframeUrl || currentIframeUrl || watchUrl,
          episodeData: {
            inputUrl,
            watchUrl,
            currentIframeUrl,
            sources,
            sourceCount: sources.length,
            episodeNumber,
            lang: requestedLang === "all" ? "sub" : requestedLang,
          },
        };
      } catch (error) {
        lastError = error;
        console.error(`❌ Re:ANIME scrape attempt ${attempt} failed:`, error.message);

        if (isCDP && page) {
          await page.close().catch(() => {});
        } else if (context) {
          await context.close().catch(() => {});
        }

        if (error.message.toLowerCase().includes("manual solve required")) {
          console.log("🛑 Headless Turnstile challenge block — triggering automatic headful bypass...");
          const success = await ReAnimeScraperService.launchManualBypass();
          if (success) {
            console.log("🚀 Manual bypass successful! Retrying scrape with active clearance cookies...");
            continue; // Continue to the next attempt in the loop!
          } else {
            break; // Manual bypass failed or timed out, exit the loop
          }
        }

        if (error.message.toLowerCase().includes("cloudflare turnstile")) {
          console.log("🛑 Re:ANIME Turnstile block detected — skipping retries to save CPU.");
          break; // Exit the attempt loop immediately!
        }

        // Fast-fail: Do not retry if episode is not available or redirected
        if (
          error.message.includes("is likely not available yet") ||
          error.message.includes("No streaming servers") ||
          error.message.includes("No video player sources")
        ) {
          console.log("ℹ️ [Re:ANIME] Fast-failing attempt loop — episode is unavailable or unreleased.");
          break;
        }

        if (attempt < retries) {
          console.log(`⏳ Retrying in 2 seconds... (${attempt}/${retries})`);
          await new Promise((resolve) => setTimeout(resolve, 2000));
        }
      }
    }

    return {
      success: false,
      error: lastError?.message || "Unknown error occurred",
    };
  }
}
