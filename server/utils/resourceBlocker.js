/**
 * High-performance resource blocker for Playwright scraper contexts.
 * Blocks unnecessary images, media, fonts, tracking scripts, and advertising networks.
 * Drastically reduces page load time (~60-80% faster) and memory footprint.
 */

const BLOCKED_RESOURCE_TYPES = new Set([
  'image',
  'media',
  'font',
]);

const BLOCKED_DOMAINS = [
  'google-analytics.com',
  'googletagmanager.com',
  'doubleclick.net',
  'adservice.google.com',
  'googlesyndication.com',
  'facebook.net',
  'connect.facebook.net',
  'exoclick.com',
  'popads.net',
  'propellerads.com',
  'adsterra.com',
  'clickadu.com',
  'yandex.ru',
  'cloudflareinsights.com',
  'histats.com',
  'mc.yandex.ru',
  'monetag.com',
  'adnxs.com',
  'trafficjunky.com',
];

/**
 * Attaches network interception and popup prevention to a Playwright page.
 * @param {import('playwright').Page} page
 * @param {Object} options
 * @param {string[]} [options.allowedNavigationDomains] - domains allowed for top-level document navigation
 * @param {boolean} [options.blockImages=true]
 * @param {boolean} [options.blockStylesheets=false] - optionally block css
 */
export async function setupScraperPage(page, options = {}) {
  const {
    allowedNavigationDomains = [],
    blockImages = true,
    blockStylesheets = false,
  } = options;

  // 1. Prevent popup windows that ad networks trigger on click
  await page.addInitScript(() => {
    try {
      window.open = () => null;
      window.alert = () => {};
      window.confirm = () => true;
      window.prompt = () => null;
    } catch (_) {}
  });

  // 2. Intercept and block unnecessary network requests
  await page.route('**/*', (route) => {
    try {
      const req = route.request();
      const resourceType = req.resourceType();
      const url = req.url().toLowerCase();

      // Block resource types that have no impact on video extraction
      if (blockImages && BLOCKED_RESOURCE_TYPES.has(resourceType)) {
        return route.abort();
      }

      if (blockStylesheets && resourceType === 'stylesheet') {
        return route.abort();
      }

      // Block known ad networks and tracking beacons
      if (BLOCKED_DOMAINS.some((domain) => url.includes(domain))) {
        return route.abort();
      }

      // Block unwanted rogue redirects away from target site ONLY on the top-level main window.
      // Sub-frames (iframes for video players like flixcloud, megaplay, vidstream) MUST be allowed to navigate!
      if (
        allowedNavigationDomains.length > 0 &&
        req.isNavigationRequest() &&
        resourceType === 'document' &&
        req.frame() === page.mainFrame()
      ) {
        const isAllowed = allowedNavigationDomains.some((domain) => url.includes(domain.toLowerCase()));
        if (!isAllowed && !url.startsWith('about:') && !url.startsWith('data:')) {
          console.log(`🚫 [ResourceBlocker] Blocked top-level rogue redirect to: ${url.slice(0, 80)}`);
          return route.abort();
        }
      }

      return route.continue();
    } catch (_) {
      // If route was already handled or page closed
      try { route.continue(); } catch (e) {}
    }
  });
}

export default setupScraperPage;
