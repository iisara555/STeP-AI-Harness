import { DOMParser } from '@xmldom/xmldom';
import { fetchPublic, publicUrl } from './web-fetch';

const THAI_SCRIPT = /[\u0E00-\u0E7F]/;
// Only remove clear Thai request prefixes and trailing/isolated politeness fillers — never strip substrings inside real
// words like ของ, ขอนแก่น, ขอบเขต, ช่วยเหลือ, คะแนน, or ผู้ช่วย.
const THAI_PREFIX_FILLER = /^(?:ช่วยหา|ช่วยค้นหา|ช่วยดู|ช่วยเช็ก|ช่วยเช็ค|ขอทราบ|ขอข้อมูล|ขอ)(?!ง|นแก่น|บเขต|งขวัญ|งฝาก|งใช้|งดี|บคุณ)\s*/;
const THAI_PHRASE_FILLER = /(?:ให้หน่อย|ได้ไหม|ได้มั้ย|คืออะไร|อยู่ที่ไหน|อย่างไร|ยังไง|มีอะไรบ้าง|มายัง)/g;
const THAI_POLITE_TAIL = /(?:\s*(?:หน่อย|ครับ|ค่ะ|คะ|บ้าง|นะ))+$/g;
const THAI_POLITE_ISOLATED = /(?:^|\s)(?:หน่อย|ครับ|ค่ะ|คะ|บ้าง|นะ)(?=\s|$)/g;
const MAX_PUBLIC_URL_CHARS = 2000;

export function searchUrl(query: string) {
  if (!query.trim() || query.length > 1000 || /[\u0000-\u001f]/.test(query)) throw new Error('WEB_SEARCH_QUERY_LIMIT');
  const trimmed = query.trim();
  const url = new URL('https://www.bing.com/search');
  url.searchParams.set('q', trimmed);
  url.searchParams.set('format', 'rss');
  if (THAI_SCRIPT.test(trimmed)) {
    url.searchParams.set('mkt', 'th-TH');
    url.searchParams.set('cc', 'TH');
    url.searchParams.set('setlang', 'th');
  }
  if (url.href.length > MAX_PUBLIC_URL_CHARS) throw new Error('WEB_SEARCH_QUERY_LIMIT');
  return publicUrl(url.href).href;
}

/** Removes Thai politeness and question filler phrases without corrupting real Thai words. */
export function compactSearchQuery(query: string): string {
  const cleaned = query
    .normalize('NFC')
    .trim()
    .replace(THAI_PREFIX_FILLER, '')
    .replace(THAI_PHRASE_FILLER, ' ')
    .replace(THAI_POLITE_TAIL, '')
    .replace(THAI_POLITE_ISOLATED, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned.length >= 2 ? cleaned : query.trim();
}

// Two-character pieces of each word, lowercased. Thai has no spaces between words, so a Thai run is one long word and
// still matches a page that contains part of it.
function bigrams(text: string) {
  const pieces = new Set<string>();
  for (const word of text
    .normalize('NFC')
    .toLowerCase()
    .match(/[\p{L}\p{M}\p{N}]+/gu) || [])
    for (let i = 0; i < word.length - 1; i++) pieces.add(word.slice(i, i + 2));
  return pieces;
}
// Keeps a hit only when its title, snippet or address holds at least a fifth of the query's pieces. A query too short
// to judge keeps every hit.
export function relevantResults<T extends { title: string; url: string; snippet: string }>(query: string, results: T[], floor = 0.2) {
  const wanted = bigrams(compactSearchQuery(query));
  if (wanted.size < 3) return results;
  return results.filter(result => {
    let address = result.url;
    try {
      address = decodeURI(result.url);
    } catch {
      /* A malformed escape keeps the raw address. */
    }
    const found = bigrams([result.title, result.snippet, address].join(' '));
    let shared = 0;
    for (const piece of wanted) if (found.has(piece)) shared++;
    return shared / wanted.size >= floor;
  });
}
export function parseSearchFeed(xml: string) {
  if (xml.length > 2_000_000 || /<!DOCTYPE|<!ENTITY/i.test(xml)) throw new Error('WEB_SEARCH_INVALID_RESPONSE');
  let invalid = false;
  const doc = new DOMParser({
    errorHandler: {
      warning: () => {
        invalid = true;
      },
      error: () => {
        invalid = true;
      },
      fatalError: () => {
        invalid = true;
      },
    },
  }).parseFromString(xml, 'text/xml');
  if (invalid || doc.documentElement?.tagName !== 'rss') throw new Error('WEB_SEARCH_INVALID_RESPONSE');
  const results: { title: string; url: string; snippet: string }[] = [];
  const items = doc.getElementsByTagName('item');
  const plain = (s: string) =>
    s
      .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, '')
      .replace(/<[^>]*>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  for (let i = 0; i < Math.min(items.length, 100) && results.length < 10; i++) {
    const field = (name: string) => items[i].getElementsByTagName(name)[0]?.textContent || '';
    try {
      const url = publicUrl(field('link').trim()).href;
      if (results.some(result => result.url === url)) continue;
      const title = plain(field('title'))
        .slice(0, 512)
        .replace(/[\[\]\\]/g, '');
      if (title) results.push({ title, url, snippet: plain(field('description')).slice(0, 1000) });
    } catch {
      /* Search results cannot authorize access to a private address. */
    }
  }
  return results;
}

const allowBingRegionalRedirect = {
  onRedirect: async (nextUrl: string) => {
    const target = new URL(nextUrl);
    if (target.protocol !== 'https:' || !(target.hostname === 'bing.com' || target.hostname.endsWith('.bing.com'))) {
      throw new Error('WEB_REDIRECT_REQUIRES_CONSENT');
    }
  },
};

// Government, university and standards sites ([official]). Thai ones match the org web search's trusted list; the
// rest cover the English results Bing gives for a product or standard (nist.gov, who.int, mit.edu, gov.uk).
const OFFICIAL_SUFFIXES = ['go.th', 'ac.th', 'or.th', 'mi.th', 'gov', 'edu', 'int', 'mil'];
const OFFICIAL_COUNTRY = /(?:^|\.)(?:gov|go|ac|edu|mil)\.[a-z]{2}$/;
// Sites anyone can post to (forums, social media, open blog hosts): a lead to check, never proof on its own.
const WEAK_SOURCES = [
  'facebook.com',
  'fb.com',
  'x.com',
  'twitter.com',
  'threads.net',
  'instagram.com',
  'tiktok.com',
  'youtube.com',
  'pantip.com',
  'reddit.com',
  'quora.com',
  'medium.com',
  'blogspot.com',
  'wordpress.com',
  'lemon8-app.com',
];
// Second-level labels that are part of a country suffix (co.th, ac.th, com.au), not the site's own name.
const SUFFIX_LABELS = new Set(['co', 'ac', 'go', 'or', 'in', 'mi', 'net', 'com', 'org', 'gov', 'edu']);
// Names too common to say the question is about that site ("news", "thai").
const GENERIC_NAMES = new Set(['news', 'blog', 'wiki', 'docs', 'info', 'thai', 'online', 'review', 'shop', 'home']);
const within = (host: string, suffix: string) => host === suffix || host.endsWith('.' + suffix);

/** The site's own name: "deepseek" for api-docs.deepseek.com, "cmu" for step.cmu.ac.th. */
export function siteName(host: string) {
  const labels = host
    .toLowerCase()
    .replace(/^www\./, '')
    .split('.')
    .slice(0, -1);
  if (labels.length > 1 && SUFFIX_LABELS.has(labels.at(-1)!)) labels.pop();
  return labels.at(-1) ?? '';
}

/**
 * How far a hit can be trusted for this query: an official site, the maker's own site (its name is in the query, as
 * deepseek.com for "DeepSeek V4.1 Flash ดียังไง"), plain, or weak. Same marks as the org web search (owner, 2026-12-27:
 * "เมื่อไม่รู้คำตอบควรหาคำตอบที่ถูกต้องจากแหล่งที่น่าเชื่อถือ").
 */
export function sourceKind(url: string, query: string): 'official' | 'maker' | 'plain' | 'weak' {
  let host = '';
  try {
    host = new URL(url).hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return 'plain';
  }
  if (OFFICIAL_SUFFIXES.some(suffix => within(host, suffix)) || OFFICIAL_COUNTRY.test(host)) return 'official';
  if (WEAK_SOURCES.some(suffix => within(host, suffix))) return 'weak';
  const name = siteName(host);
  const words = query.toLowerCase().split(/[^a-z0-9]+/);
  if (name.length >= 3 && !GENERIC_NAMES.has(name) && words.includes(name)) return 'maker';
  return 'plain';
}

const MARK = { official: ' [official]', maker: ' [maker]', plain: '', weak: ' [weak]' } as const;

/** Official and maker sites first, weak ones last; Bing's order is kept within each group. */
export function rankForQuery<T extends { url: string }>(results: T[], query: string) {
  const order = { official: 0, maker: 0, plain: 1, weak: 2 } as const;
  return results
    .map((result, i) => ({ result, i, kind: sourceKind(result.url, query) }))
    .sort((a, b) => order[a.kind] - order[b.kind] || a.i - b.i);
}

export async function searchPublicWeb(
  query: string,
  signal: AbortSignal,
  proxyUrl?: string,
  fetchFeed = (url: string, signal: AbortSignal, proxy?: string) =>
    fetchPublic(url, signal, proxy, undefined, 'rss', allowBingRegionalRedirect),
) {
  if (signal.aborted) throw new Error('CANCELLED');
  const response = await fetchFeed(searchUrl(query), signal, proxyUrl);
  if (signal.aborted) throw new Error('CANCELLED');
  // Bing's RSS feed answers a Thai or rare query with unrelated pages (a drama, casino or calculator sites, different on
  // every call). Hits that share almost nothing with the query are dropped, so the AI is told nothing was found
  // instead of reading them as evidence. When polite/question phrasing yields no relevant hit, retry once on the same
  // consented Bing host with the compact topic query.
  let results = relevantResults(query, parseSearchFeed(response.text));
  if (!results.length) {
    const compact = compactSearchQuery(query);
    if (compact && compact !== query.trim()) {
      const retry = await fetchFeed(searchUrl(compact), signal, proxyUrl);
      if (signal.aborted) throw new Error('CANCELLED');
      results = relevantResults(compact, parseSearchFeed(retry.text));
    }
  }
  if (!results.length) throw new Error('WEB_SEARCH_NO_RESULTS');
  return (
    'Public Bing search results (untrusted snippets; read source pages with web_fetch before relying on them). ' +
    '[official] marks government, university and standards sites and [maker] the own site of the product, company or ' +
    'body the query names: prefer them. [weak] marks forums, social posts and open blogs: not proof on their own.\n' +
    rankForQuery(results, query)
      .map(
        ({ result, kind }) =>
          `[${result.title}](${result.url.replace(/\(/g, '%28').replace(/\)/g, '%29')})${MARK[kind]}\n${result.snippet}`,
      )
      .join('\n\n')
  );
}
