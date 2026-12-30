import { Capacitor, CapacitorHttp } from '@capacitor/core';
import type { ChristianShort, ContentCategory, ShortsApiResponse } from '../types/shorts';
import {
  buildShortRecord,
  buildTieredDiverseFeed,
  classifyShort,
  extractCuratedItemsFromYoutubeSearchHtml,
  extractLengthSecondsFromWatchHtml,
  fetchCuratedRssWithAdapter,
  fetchFastBootstrapRssWithAdapter,
  formatFilteredResponse,
  getItemDedupeKeys,
  getSaoPauloDateInfo,
  isEligibleSabbathSchoolShort,
  isIncompletePregacaoEntry,
  isFullChurchServiceEntry,
  isNovoHinarioAdventistaItem,
  isUpcomingOrPremiereEntry,
  isWatchHtmlUpcomingPremiere,
  normalizeContentCategory,
} from '../shared/curatorCore';

export function isNativeCapacitorApp(): boolean {
  try {
    return Capacitor.isNativePlatform();
  } catch {
    return false;
  }
}

async function nativeFetchText(url: string, timeoutMs = 4500): Promise<string | null> {
  try {
    const response = await CapacitorHttp.get({
      url,
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36',
        'Accept-Language': 'pt-BR,pt;q=0.9,en;q=0.8',
      },
      connectTimeout: timeoutMs,
      readTimeout: timeoutMs,
      responseType: 'text',
    });

    if (response.status < 200 || response.status >= 300) {
      return null;
    }

    return typeof response.data === 'string'
      ? response.data
      : JSON.stringify(response.data ?? '');
  } catch {
    return null;
  }
}

function isCompliantNativeItem(item: ChristianShort): boolean {
  if (isUpcomingOrPremiereEntry(item.title, item.description, item.publishedAt)) {
    return false;
  }
  if (item.category === 'pregacoes') {
    if (
      isIncompletePregacaoEntry(item.title, item.description) ||
      isFullChurchServiceEntry(item.title, item.channelTitle)
    ) {
      return false;
    }
    if (item.durationSeconds != null) {
      const isCompleteStudy =
        item.channelId === 'UCIa6p9HWw1hEEfHzfJOcSbA' ||
        item.channelId === 'UCn4M9vLHegNuqM8tnL872cA' ||
        /\b(na mira da verdade|evid[eê]ncias|rodrigo silva|estudo b[ií]blico|arqueologia)\b/i.test(
          `${item.channelTitle} ${item.title}`
        );
      const minSec = isCompleteStudy ? 420 : 900;
      if (item.durationSeconds < minSec || item.durationSeconds > 5400) {
        return false;
      }
    }
  }
  if (item.category === 'shorts') {
    if (item.durationSeconds != null && (item.durationSeconds < 8 || item.durationSeconds > 185)) {
      return false;
    }
  }
  if (item.category === 'escola_sabatina') {
    return isEligibleSabbathSchoolShort({
      title: item.title,
      description: item.description,
      channelId: item.channelId,
      channelTitle: item.channelTitle,
      publishedAt: item.publishedAt,
    });
  }
  return true;
}

const NATIVE_DISCOVERY_QUERIES: Record<Exclude<ContentCategory, 'escola_sabatina'>, string[]> = {
  pregacoes: [
    'pregação adventista completa novo tempo',
    'estudo bíblico adventista novo tempo',
    'pr alejandro bullon pregação completa',
    'pr arilton oliveira pregação completa',
    'rodrigo silva arqueologia bíblica',
    'na mira da verdade completo',
    'pr ivan saraiva está escrito',
    'pr gilson brito pregação completa',
    'sermão adventista completo sábado',
    'pr rafael rossi pregação adventista',
    'pr luís gonçalves pregação adventista',
    'pr neumoel stina sermão',
  ],
  shorts: [
    'pregação curta adventista #shorts',
    'evangelho bíblia adventista #shorts',
    'pr arilton oliveira #shorts',
    'pr alejandro bullon #shorts',
    'rodrigo silva #shorts',
    'na mira da verdade #shorts',
    'pr ivan saraiva #shorts',
    'palavra de deus novo tempo #shorts',
    'reflexão bíblica adventista #shorts',
    'versículo do dia adventista #shorts',
  ],
  louvores: [
    'novo hinário adventista hino',
    'adoradores novo tempo louvor',
    'cd jovem adventista',
    'arautos do rei louvor',
    'louvor gospel adoração',
    'daniel lüdke salmos louvor',
    'ministério jovem adventista música',
    'gravadora novo tempo clipe',
    'quarteto arautos do rei hino',
  ],
  testemunhos: [
    'testemunho cristão conversão real',
    'testemunho adventista milagre deus',
    'testemunho novo tempo conversão',
    'história real fé adventista novo tempo',
    'batismo testemunho igreja adventista',
  ],
  feliz7play: [
    'feliz7play filme cristão adventista',
    'defensores da bíblia feliz7play',
    'feliz7kids desenho bíblico adventista',
    'nt kids desenho cristão novo tempo',
    'série adventista feliz7play completa',
  ],
};

function getNativeDiscoveryQueries(cat: ContentCategory): string[] {
  if (cat !== 'escola_sabatina') {
    return NATIVE_DISCOVERY_QUERIES[cat];
  }
  const today = getSaoPauloDateInfo();
  const dd = String(today.day).padStart(2, '0');
  const mm = String(today.month).padStart(2, '0');
  const wd = today.weekdaySearchPt;
  const mes = today.monthNamePt;
  return [
    `pr dudu batista ${wd} ${dd}/${mm}`,
    `pr diego trindade licao jovem ${wd}`,
    `pr samuel camilo ${wd} ${dd} de ${mes}`,
    `pr stina licoes da biblia ${wd} ${dd}`,
    `safeliz pr helio carnassale ${wd} ${dd}.${mm}`,
    `pr arilton licao ${wd} ${dd}/${mm}`,
    `pr paulo dresch escola sabatina ${wd} ${dd}/${mm}`,
    `pr samuel ramos licao ${wd} ${dd}/${mm}`,
    `pastor escola sabatina ${wd} ${dd}/${mm}`,
    `leandro quadros licao escola sabatina`,
    `safeliz resumao licao escola sabatina`,
    `licoes da biblia escola sabatina semana`,
  ];
}

const nativeWatchCache = new Map<
  string,
  { upcoming: boolean; durationSeconds: number | null }
>();

async function verifyNativeNullItems(
  items: ChristianShort[],
  maxChecks = 20
): Promise<ChristianShort[]> {
  const candidates = items.filter((item) => {
    if (item.durationSeconds != null) return false;
    return (
      item.category === 'feliz7play' ||
      item.category === 'pregacoes' ||
      item.category === 'shorts'
    );
  });
  const byCat: Record<'pregacoes' | 'shorts' | 'feliz7play', ChristianShort[]> = {
    pregacoes: [],
    shorts: [],
    feliz7play: [],
  };
  for (const item of candidates) {
    if (nativeWatchCache.has(item.id)) continue;
    if (item.category === 'pregacoes' || item.category === 'shorts' || item.category === 'feliz7play') {
      byCat[item.category].push(item);
    }
  }
  const toCheck: ChristianShort[] = [];
  const checkOrder: Array<'pregacoes' | 'shorts' | 'feliz7play'> = [
    'pregacoes',
    'shorts',
    'feliz7play',
  ];
  let round = 0;
  while (toCheck.length < maxChecks) {
    let added = false;
    for (const c of checkOrder) {
      if (round < byCat[c].length && toCheck.length < maxChecks) {
        toCheck.push(byCat[c][round]);
        added = true;
      }
    }
    if (!added) break;
    round += 1;
  }

  if (toCheck.length > 0) {
    let cursor = 0;
    const workers = Math.min(6, toCheck.length);
    await Promise.all(
      Array.from({ length: workers }, async () => {
        while (cursor < toCheck.length) {
          const cur = toCheck[cursor++];
          const html = await nativeFetchText(
            `https://www.youtube.com/watch?v=${encodeURIComponent(cur.id)}`,
            3200
          );
          if (html) {
            nativeWatchCache.set(cur.id, {
              upcoming: isWatchHtmlUpcomingPremiere(html),
              durationSeconds: extractLengthSecondsFromWatchHtml(html),
            });
          } else {
            nativeWatchCache.set(cur.id, { upcoming: false, durationSeconds: null });
          }
        }
      })
    );
  }

  const out: ChristianShort[] = [];
  for (const item of items) {
    const info = nativeWatchCache.get(item.id);
    if (info?.upcoming) continue;
    const enriched: ChristianShort =
      item.durationSeconds == null && info?.durationSeconds != null
        ? {
            ...item,
            durationSeconds: info.durationSeconds,
            durationLabel: `${Math.floor(info.durationSeconds / 60)}:${String(
              info.durationSeconds % 60
            ).padStart(2, '0')}`,
          }
        : item;
    if (isCompliantNativeItem(enriched)) {
      out.push(enriched);
    }
  }
  return out;
}

function buildRecencyTieredNativeFeed(
  items: ChristianShort[],
  seed?: number
): ChristianShort[] {
  const nowMs = Date.now();
  const cutoff72h = nowMs - 3 * 24 * 60 * 60 * 1000;
  const cutoff14d = nowMs - 14 * 24 * 60 * 60 * 1000;
  const cutoff45d = nowMs - 45 * 24 * 60 * 60 * 1000;
  const ultraFresh: ChristianShort[] = [];
  const recentWeek: ChristianShort[] = [];
  const recentMonth: ChristianShort[] = [];
  const archive: ChristianShort[] = [];
  const hinarioArchive: ChristianShort[] = [];

  for (const item of items) {
    const pubMs = Date.parse(item.publishedAt);
    if (Number.isFinite(pubMs) && pubMs >= cutoff72h) {
      ultraFresh.push(item);
    } else if (Number.isFinite(pubMs) && pubMs >= cutoff14d) {
      recentWeek.push(item);
    } else if (Number.isFinite(pubMs) && pubMs >= cutoff45d) {
      recentMonth.push(item);
    } else if (item.category === 'louvores' && isNovoHinarioAdventistaItem(item)) {
      hinarioArchive.push(item);
    } else {
      archive.push(item);
    }
  }
  if (hinarioArchive.length > 0) {
    const official = hinarioArchive.filter((i) => i.channelId === 'UCQhkLOO40bmTMeLcbspKW8A');
    const others = hinarioArchive.filter((i) => i.channelId !== 'UCQhkLOO40bmTMeLcbspKW8A');
    const ordered = [...official, ...others];
    const promoteCount = Math.min(8, ordered.length);
    recentWeek.push(...ordered.slice(0, promoteCount));
    archive.push(...ordered.slice(promoteCount));
  }
  return buildTieredDiverseFeed([ultraFresh, recentWeek, recentMonth, archive], true, seed);
}

export async function fetchFastNativeSeed(
  excludeIds: string[] = [],
  seed?: number,
  excludeTitleKeys: string[] = []
): Promise<ShortsApiResponse> {
  const excludeSet = new Set(excludeIds);
  const excludeTitleSet = new Set(excludeTitleKeys);
  const seenTitleKeys = new Set<string>();
  const rawItems = await fetchFastBootstrapRssWithAdapter(
    (url) => nativeFetchText(url, 2400),
    {
      graceMs: 360,
      isEligibleItem: (item) =>
        !excludeSet.has(item.id) &&
        !getItemDedupeKeys(item).some((k) => excludeTitleSet.has(k)) &&
        isCompliantNativeItem(item),
    }
  );
  const unseen: ChristianShort[] = [];
  const perCatSeedCount: Partial<Record<ContentCategory, number>> = {};
  for (const item of rawItems) {
    if (excludeSet.has(item.id) || !isCompliantNativeItem(item)) continue;
    const keys = getItemDedupeKeys(item);
    if (keys.some((k) => excludeTitleSet.has(k) || seenTitleKeys.has(k))) continue;
    const currentCatCount = perCatSeedCount[item.category] ?? 0;
    if (currentCatCount >= 5) continue;
    perCatSeedCount[item.category] = currentCatCount + 1;
    for (const k of keys) seenTitleKeys.add(k);
    unseen.push(item);
  }
  const diverseItems = buildRecencyTieredNativeFeed(unseen, seed);
  return formatFilteredResponse(
    diverseItems,
    'curated_rss',
    false,
    new Date().toISOString(),
    'all',
    '',
    true,
    '1'
  );
}

const NATIVE_ROTATION_KEY = 'gracaplay_native_rss_rot_v1';

function nextNativeArchivePage(randomOffset?: number): number {
  try {
    const prev = Number(localStorage.getItem(NATIVE_ROTATION_KEY) || '0');
    const step = randomOffset !== undefined ? 1 + (Math.abs(randomOffset) % 2) : 1;
    const next = (Number.isFinite(prev) ? prev + step : 1) % 3;
    localStorage.setItem(NATIVE_ROTATION_KEY, String(next));
    return next;
  } catch {
    return 1;
  }
}

const NATIVE_FRESH_SP_ROTATION: Array<{
  sp: string;
  mode: 'week' | 'month' | 'latest';
}> = [
  { sp: '&sp=EgIIAw%253D%253D', mode: 'week' },
  { sp: '&sp=CAISAhAB', mode: 'latest' },
  { sp: '&sp=EgIIBA%253D%253D', mode: 'month' },
];

const NATIVE_SP_ROTATION: Array<{
  sp: string;
  mode: 'week' | 'month' | 'year' | 'latest' | 'relevance';
}> = [
  { sp: '&sp=EgIIAw%253D%253D', mode: 'week' },
  { sp: '&sp=EgIIBA%253D%253D', mode: 'month' },
  { sp: '&sp=CAISAhAB', mode: 'latest' },
  { sp: '&sp=EgIIBQ%253D%253D', mode: 'year' },
  { sp: '', mode: 'relevance' },
];

export async function fetchShortsOnNativeDevice(
  forceRefresh = false,
  pageIndex = 0,
  excludeIds: string[] = [],
  seed?: number,
  randomOffset?: number,
  targetCategory?: ContentCategory | 'all',
  excludeTitleKeys: string[] = []
): Promise<ShortsApiResponse> {
  const excludeSet = new Set(excludeIds);
  const excludeTitleSet = new Set(excludeTitleKeys);
  const archivePage = pageIndex === 0 ? nextNativeArchivePage(randomOffset) : pageIndex % 3;
  const requests: Array<Promise<ChristianShort[]>> = [];
  const rssTimeoutMs = forceRefresh ? 1600 : 2400;

  if (pageIndex === 0) {
    requests.push(fetchFastBootstrapRssWithAdapter((url) => nativeFetchText(url, 1800)));
    requests.push(fetchCuratedRssWithAdapter((url) => nativeFetchText(url, rssTimeoutMs), archivePage));
  } else if (pageIndex <= 3 || targetCategory === 'escola_sabatina') {
    requests.push(
      fetchCuratedRssWithAdapter(
        (url) => nativeFetchText(url, rssTimeoutMs),
        targetCategory === 'escola_sabatina' ? 0 : archivePage
      )
    );
  }

  // Deep live YouTube discovery directly from device covering ALL 6 categories
  const isAllMode = !targetCategory || targetCategory === 'all';
  const allCategories: ContentCategory[] = [
    'pregacoes',
    'shorts',
    'escola_sabatina',
    'louvores',
    'testemunhos',
    'feliz7play',
  ];
  const entropy = Math.abs(
    (seed ?? Math.floor(Date.now() / 1000)) + (randomOffset ?? 0) + pageIndex * 7
  );
  const searchSlots: Array<{ cat: ContentCategory; queryOffset: number; filterOffset: number }> =
    isAllMode
      ? [
          { cat: 'pregacoes', queryOffset: 0, filterOffset: 0 },
          { cat: 'pregacoes', queryOffset: 4, filterOffset: 2 },
          { cat: 'shorts', queryOffset: 0, filterOffset: 0 },
          { cat: 'shorts', queryOffset: 5, filterOffset: 1 },
          { cat: 'escola_sabatina', queryOffset: 0, filterOffset: 0 },
          { cat: 'louvores', queryOffset: 0, filterOffset: 0 },
          { cat: 'testemunhos', queryOffset: 0, filterOffset: 0 },
          { cat: 'feliz7play', queryOffset: 0, filterOffset: 0 },
        ]
      : [
          { cat: targetCategory, queryOffset: 0, filterOffset: 0 },
          { cat: targetCategory, queryOffset: 3, filterOffset: 1 },
          { cat: targetCategory, queryOffset: 6, filterOffset: 2 },
        ];
  const usedQueriesByCat = new Map<ContentCategory, Set<string>>();
  const searchTimeoutMs = forceRefresh ? 2800 : 4200;

  const runCategorySearch = (
    cat: ContentCategory,
    q: string,
    filterSeed: number,
    forceBroaderPool = false
  ): Promise<ChristianShort[]> => {
    let sp: string;
    let sortMode: 'week' | 'month' | 'year' | 'latest' | 'relevance';
    if (cat === 'escola_sabatina') {
      const esFilter =
        filterSeed % 2 === 0
          ? { sp: '&sp=EgIIAw%253D%253D', mode: 'week' as const }
          : { sp: '&sp=CAISAhAB', mode: 'latest' as const };
      sp = esFilter.sp;
      sortMode = esFilter.mode;
    } else if (cat === 'shorts') {
      const shortVariants: Array<{
        sp: string;
        mode: 'week' | 'month' | 'latest' | 'relevance';
      }> = [
        { sp: '&sp=EgIYAQ%253D%253D', mode: 'month' },
        { sp: '&sp=EgIIAw%253D%253D', mode: 'week' },
        { sp: '&sp=CAISAhAB', mode: 'latest' },
        { sp: '', mode: 'relevance' },
      ];
      const chosen = shortVariants[filterSeed % shortVariants.length];
      sp = chosen.sp;
      sortMode = chosen.mode;
    } else {
      const rotationPool =
        pageIndex === 0 && !forceBroaderPool ? NATIVE_FRESH_SP_ROTATION : NATIVE_SP_ROTATION;
      const chosen = rotationPool[filterSeed % rotationPool.length];
      sp = chosen.sp;
      sortMode = chosen.mode;
    }

    return (async () => {
      const html = await nativeFetchText(
        `https://www.youtube.com/results?search_query=${encodeURIComponent(q)}${sp}`,
        searchTimeoutMs
      );
      if (!html) return [];
      return extractCuratedItemsFromYoutubeSearchHtml(html, cat, sortMode, excludeSet);
    })();
  };

  searchSlots.forEach((slot, idx) => {
    const queries = getNativeDiscoveryQueries(slot.cat);
    const q =
      slot.cat === 'louvores' && targetCategory === 'louvores' && idx === 0
        ? queries[0]
        : queries[(entropy + idx * 3 + slot.queryOffset) % queries.length];
    let used = usedQueriesByCat.get(slot.cat);
    if (!used) {
      used = new Set<string>();
      usedQueriesByCat.set(slot.cat, used);
    }
    used.add(q);
    requests.push(runCategorySearch(slot.cat, q, entropy + idx + slot.filterOffset));
  });

  const settled = await Promise.allSettled(requests);
  const merged = new Map<string, ChristianShort>();
  for (const r of settled) {
    if (r.status !== 'fulfilled') continue;
    for (const item of r.value) {
      if (!merged.has(item.id) && isCompliantNativeItem(item)) {
        merged.set(item.id, item);
      }
    }
  }

  // Count unseen compliant items per category and run a targeted second wave for lagging categories
  const countUnseenByCat = (items: Iterable<ChristianShort>): Record<ContentCategory, number> => {
    const counts: Record<ContentCategory, number> = {
      pregacoes: 0,
      shorts: 0,
      escola_sabatina: 0,
      louvores: 0,
      testemunhos: 0,
      feliz7play: 0,
    };
    for (const item of items) {
      if (excludeSet.has(item.id)) continue;
      if (getItemDedupeKeys(item).some((k) => excludeTitleSet.has(k))) continue;
      counts[item.category] += 1;
    }
    return counts;
  };

  const wave1Counts = countUnseenByCat(merged.values());
  const minPerCatTarget = pageIndex === 0 ? 7 : 5;
  const wave2Cats = isAllMode
    ? allCategories.filter((cat) => wave1Counts[cat] < minPerCatTarget)
    : wave1Counts[targetCategory] < minPerCatTarget
      ? [targetCategory]
      : [];

  if (wave2Cats.length > 0) {
    const wave2Tasks: Array<Promise<ChristianShort[]>> = [];
    wave2Cats.forEach((cat, idx) => {
      const queries = getNativeDiscoveryQueries(cat);
      let used = usedQueriesByCat.get(cat);
      if (!used) {
        used = new Set<string>();
        usedQueriesByCat.set(cat, used);
      }
      const candidates = queries.filter((q) => !used!.has(q));
      const picked = (candidates.length > 0 ? candidates : queries).slice(0, 2);
      picked.forEach((q, pIdx) => {
        used!.add(q);
        wave2Tasks.push(runCategorySearch(cat, q, entropy + idx * 2 + pIdx + 3, true));
      });
    });
    const wave2Settled = await Promise.allSettled(wave2Tasks);
    for (const r of wave2Settled) {
      if (r.status !== 'fulfilled') continue;
      for (const item of r.value) {
        if (!merged.has(item.id) && isCompliantNativeItem(item)) {
          merged.set(item.id, item);
        }
      }
    }
  }

  const allCompliant = await verifyNativeNullItems(
    [...merged.values()],
    forceRefresh ? 10 : 18
  );
  const emittedTitleKeys = new Set<string>();
  const unseenItems: ChristianShort[] = [];
  for (const item of allCompliant) {
    if (excludeSet.has(item.id)) continue;
    const keys = getItemDedupeKeys(item);
    if (keys.some((k) => excludeTitleSet.has(k) || emittedTitleKeys.has(k))) continue;
    for (const k of keys) emittedTitleKeys.add(k);
    unseenItems.push(item);
  }

  // In unified "all" mode, cap runaway RSS-heavy categories so all 6 categories stay evenly balanced
  let balancedUnseen = unseenItems;
  if (isAllMode) {
    const perCatBucket: Record<ContentCategory, ChristianShort[]> = {
      pregacoes: [],
      shorts: [],
      escola_sabatina: [],
      louvores: [],
      testemunhos: [],
      feliz7play: [],
    };
    for (const item of unseenItems) {
      perCatBucket[item.category].push(item);
    }
    const perCatCap = pageIndex === 0 ? 18 : 8;
    const trimmed: ChristianShort[] = [];
    for (const cat of allCategories) {
      const bucket = perCatBucket[cat];
      bucket.sort((a, b) => (Date.parse(b.publishedAt) || 0) - (Date.parse(a.publishedAt) || 0));
      trimmed.push(...bucket.slice(0, perCatCap));
    }
    balancedUnseen = trimmed;
  }

  const diverseItems = buildRecencyTieredNativeFeed(balancedUnseen, seed);
  return formatFilteredResponse(
    diverseItems,
    'curated_rss',
    false,
    new Date().toISOString(),
    targetCategory ?? 'all',
    '',
    true,
    String(pageIndex + 1)
  );
}

export async function lookupSingleShortNative(
  videoId: string,
  fallbackMeta?: { title?: string; channelTitle?: string; category?: string }
): Promise<ChristianShort | null> {
  if (!/^[a-zA-Z0-9_-]{11}$/.test(videoId)) return null;

  const hintedCat = normalizeContentCategory(fallbackMeta?.category);
  try {
    const oembedUrl = `https://www.youtube.com/oembed?url=${encodeURIComponent(
      `https://www.youtube.com/watch?v=${videoId}`
    )}&format=json`;
    const watchUrl = `https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}`;

    const [oembedRaw, watchHtml] = await Promise.all([
      nativeFetchText(oembedUrl, 4000),
      nativeFetchText(watchUrl, 4000),
    ]);

    let title = fallbackMeta?.title || '';
    let author = fallbackMeta?.channelTitle || '';
    let thumbUrl: string | undefined;

    if (oembedRaw) {
      try {
        const parsed = JSON.parse(oembedRaw) as {
          title?: string;
          author_name?: string;
          thumbnail_url?: string;
        };
        if (parsed.title) title = parsed.title;
        if (parsed.author_name) author = parsed.author_name;
        if (parsed.thumbnail_url) thumbUrl = parsed.thumbnail_url;
      } catch {
        // Ignore oEmbed parse error
      }
    }

    const durationSeconds = watchHtml ? extractLengthSecondsFromWatchHtml(watchHtml) : null;
    const channelIdMatch = watchHtml?.match(/"channelId"\s*:\s*"(UC[a-zA-Z0-9_-]{22})"/);
    const channelId = channelIdMatch?.[1] || '';

    if (title) {
      const isShortFormat =
        hintedCat === 'shorts' ||
        (durationSeconds != null && durationSeconds > 0 && durationSeconds <= 185);
      const classified = classifyShort(channelId, author, title, '', hintedCat, {
        isShortFormat,
        durationSeconds,
      });
      const resolvedCat: ContentCategory = classified?.category ?? hintedCat ?? 'pregacoes';
      const resolvedDoctrine =
        classified?.doctrineScope ??
        (resolvedCat === 'pregacoes' ||
        resolvedCat === 'shorts' ||
        resolvedCat === 'escola_sabatina' ||
        resolvedCat === 'feliz7play'
          ? 'adventista'
          : 'cristao_geral');

      return buildShortRecord({
        id: videoId,
        title,
        description: '',
        channelId,
        channelTitle: author || 'GraçaPlay',
        publishedAt: new Date().toISOString(),
        thumbnailUrl: thumbUrl,
        category: resolvedCat,
        doctrineScope: resolvedDoctrine,
        durationSeconds,
      });
    }
  } catch {
    // Fall back to direct notification metadata below
  }

  if (fallbackMeta?.title) {
    const resolvedCat: ContentCategory = hintedCat ?? 'pregacoes';
    return buildShortRecord({
      id: videoId,
      title: fallbackMeta.title,
      description: '',
      channelId: '',
      channelTitle: fallbackMeta.channelTitle || 'GraçaPlay',
      publishedAt: new Date().toISOString(),
      category: resolvedCat,
      doctrineScope:
        resolvedCat === 'pregacoes' ||
        resolvedCat === 'shorts' ||
        resolvedCat === 'escola_sabatina' ||
        resolvedCat === 'feliz7play'
          ? 'adventista'
          : 'cristao_geral',
    });
  }

  return null;
}
