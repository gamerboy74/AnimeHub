import { extractSeasonNumber } from '../utils/seasonExtractor.js';
import { setupScraperPage } from '../utils/resourceBlocker.js';

/**
 * Common HTML entity decoder
 */
export function decodeHtmlEntities(str) {
  if (!str) return '';
  return str
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#039;/g, "'")
    .replace(/&apos;/g, "'");
}

/**
 * Normalizes title for loose matching across anime scraper databases
 */
export function getCoreTitle(title) {
  if (!title) return '';
  const decoded = decodeHtmlEntities(title);
  return decoded
    .toLowerCase()
    .replace(/(?:season\s*\d+|s\d+|\d+(?:nd|rd|th|st)?\s*season|\d+(?:nd|rd|th|st)?\s*sseason)/gi, '')
    .replace(/\b(?:the\s+|a\s+|an\s+)?(?:movie|film|ova|ona|special|part)\b\s*\d*/gi, '')
    .replace(/\b(?:i{1,3}|iv|v|vi{1,3}|ix|x)\b\s*$/i, '')
    .replace(/\b\d+\b\s*$/gi, '')
    .replace(/\b(?:dub|sub|uncensored|uncut|tv|dual[- ]audio)\b/g, ' ')
    .replace(/\([^)]*\)/g, ' ')
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/[^a-z0-9]/g, '')
    .trim();
}

/**
 * BaseScraper Contract and Common Foundation
 */
export class BaseScraper {
  constructor(id, name, baseUrl, cacheKey) {
    this.id = id;
    this.name = name;
    this.baseUrl = baseUrl;
    this.cacheKey = cacheKey;
  }

  /**
   * Scrapes a single episode
   * @param {string} targetUrlOrTitle
   * @param {number} episodeNumber
   * @param {Object} options
   * @returns {Promise<{
   *   success: boolean,
   *   watchUrl?: string,
   *   streamUrl?: string,
   *   sources?: Array<{ name: string, url: string, lang: string }>,
   *   episodeData?: any,
   *   error?: string
   * }>}
   */
  async scrapeEpisode(targetUrlOrTitle, episodeNumber = 1, options = {}) {
    throw new Error(`scrapeEpisode not implemented for ${this.name}`);
  }

  /**
   * Applies the unified resource blocker to a page for this scraper
   */
  async applyResourceBlocker(page, extraAllowedDomains = []) {
    const allowed = [];
    try {
      if (this.baseUrl) {
        allowed.push(new URL(this.baseUrl).hostname);
      }
    } catch (_) {}
    return setupScraperPage(page, {
      allowedNavigationDomains: [...allowed, ...extraAllowedDomains],
      blockImages: true,
      blockStylesheets: false,
    });
  }
}

export { extractSeasonNumber, setupScraperPage };
