import React, { Suspense, lazy, startTransition, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Bell,
  BellRing,
  ChevronDown,
  ChevronUp,
  Maximize2,
  Search,
  UserPlus,
  X,
} from 'lucide-react';
import { CrossSpinner } from './components/CrossSpinner';
import { OfflineIndicator } from './components/OfflineIndicator';
import { ShortsFeedStage } from './components/ShortsFeedStage';
import { ShortsSidebar } from './components/ShortsSidebar';
import { TikTokBottomNav, type TikTokNavTab } from './components/TikTokBottomNav';
import { TikTokCommentsSheet } from './components/TikTokCommentsSheet';
import { TikTokDiscoverView } from './components/TikTokDiscoverView';
import { TikTokInboxView } from './components/TikTokInboxView';
import {
  TikTokChannelSheet,
  TikTokUserProfileView,
  type ProfileSubTab,
} from './components/TikTokProfileView';
import { TopBar } from './components/TopBar';
import { useTikTokSocialState, formatHandle, getChannelKey } from './hooks/useTikTokSocialState';
import { useVideoNotifications } from './hooks/useVideoNotifications';

const ShareModal = lazy(() =>
  import('./components/ShareModal').then((mod) => ({
    default: mod.ShareModal,
  }))
);

const NotificationSettingsModal = lazy(() =>
  import('./components/NotificationSettingsModal').then((mod) => ({
    default: mod.NotificationSettingsModal,
  }))
);
import { loadYouTubeIframeApi } from './utils/youtubePlayerApi';
import {
  fetchFastNativeSeed,
  fetchShortsOnNativeDevice,
  isNativeCapacitorApp,
  lookupSingleShortNative,
} from './utils/nativeShortsFallback';
import { getViewportOrientationState } from './utils/screenOrientation';
import {
  buildShortRecord,
  buildTieredDiverseFeed,
  getItemDedupeKeys,
  getSaoPauloDateInfo,
  isEligibleSabbathSchoolShort,
  isIncompletePregacaoEntry,
  isFullChurchServiceEntry,
  isNovoHinarioAdventistaItem,
  isUpcomingOrPremiereEntry,
  normalizeContentCategory,
} from './shared/curatorCore';
import type { ChristianShort, ContentCategory, ShortCategory, ShortsApiResponse } from './types/shorts';

const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL || '').replace(/\/+$/, '');
const SAVED_STORAGE_KEY = 'gracaplay_saved_ids_v1';
const SAVED_SHORTS_STORAGE_KEY = 'gracaplay_saved_shorts_v1';
const SEEN_STORAGE_KEY = 'gracaplay_seen_ids_v1';
const SEEN_TITLES_STORAGE_KEY = 'gracaplay_seen_titles_v1';
const LAST_SESSION_TOP_KEY = 'gracaplay_last_top_v1';
const FEED_CACHE_STORAGE_KEY = 'gracaplay_feed_cache_v3';
const LEGACY_FEED_CACHE_STORAGE_KEY = 'gracaplay_feed_cache_v1';
const LEGACY_FEED_CACHE_V2_KEY = 'gracaplay_feed_cache_v2';
const LEGACY_SAVED_STORAGE_KEY = 'luz_shorts_saved_ids_v1';
const LEGACY_SEEN_STORAGE_KEY = 'luz_shorts_seen_ids_v1';
const MAX_SEEN_IDS = 20000;
const MAX_SEEN_TITLES = 15000;
const MAX_CACHED_FEED_ITEMS = 270;
const FEED_CACHE_MAX_AGE_MS = 10 * 60 * 1000;
const EMPTY_ID_LIST: string[] = [];
const EMPTY_ID_SET = new Set<string>();

const MAIN_ALL_CATEGORIES: ContentCategory[] = [
  'pregacoes',
  'shorts',
  'escola_sabatina',
  'louvores',
  'testemunhos',
  'feliz7play',
];

function createFeedRequestSeed(): { seed: number; randomOffset: number } {
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    const buf = new Uint32Array(2);
    crypto.getRandomValues(buf);
    return {
      seed: (buf[0] % 2_147_483_646) + 1,
      randomOffset: buf[1] % 10_000,
    };
  }
  return {
    seed: Math.floor(Math.random() * 2_147_483_646) + 1,
    randomOffset: Math.floor(Math.random() * 10_000),
  };
}

function getItemTitleKeys(title: string, category?: ContentCategory): string[] {
  return getItemDedupeKeys({ title, category });
}

function isItemRetired(
  item: ChristianShort,
  seenSet: Set<string>,
  priorSurfacedSet: Set<string>,
  seenTitleSet: Set<string>
): boolean {
  if (seenSet.has(item.id) || priorSurfacedSet.has(item.id)) {
    return true;
  }
  const titleKeys = getItemTitleKeys(item.title, item.category);
  return titleKeys.some((k) => seenTitleSet.has(k));
}

function filterFreshUnseenItems(
  source: ChristianShort[],
  seenIds: string[],
  priorSurfacedIds: string[],
  seenTitleKeys: string[]
): ChristianShort[] {
  const seenSet = new Set(seenIds);
  const priorSurfacedSet = new Set(priorSurfacedIds);
  const seenTitleSet = new Set(seenTitleKeys);
  const batchIds = new Set<string>();
  const batchTitles = new Set<string>();

  const fresh: ChristianShort[] = [];
  for (const item of source) {
    if (batchIds.has(item.id)) continue;
    if (isItemRetired(item, seenSet, priorSurfacedSet, seenTitleSet)) continue;
    const tKeys = getItemTitleKeys(item.title, item.category);
    if (tKeys.some((k) => batchTitles.has(k))) continue;

    batchIds.add(item.id);
    for (const k of tKeys) batchTitles.add(k);
    fresh.push(item);
  }
  return fresh;
}

const ALL_CONTENT_CATEGORIES: ContentCategory[] = [
  'pregacoes',
  'shorts',
  'escola_sabatina',
  'louvores',
  'testemunhos',
  'feliz7play',
];

function buildFreshnessTieredFeed(
  items: ChristianShort[],
  randomize: boolean,
  seed?: number
): ChristianShort[] {
  if (items.length <= 1) return items;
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
  return buildTieredDiverseFeed([ultraFresh, recentWeek, recentMonth, archive], randomize, seed);
}

function prioritizeAndShuffleFeed(
  source: ChristianShort[],
  seenIds: string[],
  priorSurfacedIds: string[],
  seenTitleKeys: string[],
  backupPool: ChristianShort[] = []
): ChristianShort[] {
  const combinedSource: ChristianShort[] = [];
  const combinedIds = new Set<string>();
  for (const item of [...source, ...backupPool]) {
    if (!combinedIds.has(item.id) && isCurrentDayPlayableItem(item)) {
      combinedIds.add(item.id);
      combinedSource.push(item);
    }
  }
  const unseenFresh = filterFreshUnseenItems(
    combinedSource,
    seenIds,
    priorSurfacedIds,
    seenTitleKeys
  );
  return buildFreshnessTieredFeed(unseenFresh, true);
}

const MOBILE_FILTERS: Array<{ id: ShortCategory; label: string }> = [
  { id: 'all', label: 'Todos' },
  { id: 'pregacoes', label: 'Pregações e Bíblia' },
  { id: 'shorts', label: 'Shorts' },
  { id: 'escola_sabatina', label: 'Escola Sabatina' },
  { id: 'louvores', label: 'Louvores' },
  { id: 'testemunhos', label: 'Testemunhos' },
  { id: 'feliz7play', label: 'Feliz7Play' },
  { id: 'salvos', label: 'Salvos' },
];

function readStoredIdList(key: string, legacyKey?: string): string[] {
  try {
    const raw = localStorage.getItem(key) ?? (legacyKey ? localStorage.getItem(legacyKey) : null);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((id): id is string => typeof id === 'string')
      : [];
  } catch {
    return [];
  }
}

interface NotificationVideoHint {
  videoId: string;
  title?: string;
  channelTitle?: string;
  category?: string;
}

let cachedInitialWebHint: NotificationVideoHint | null | undefined;
function getSharedNotificationHintFromUrl(): NotificationVideoHint | null {
  if (cachedInitialWebHint !== undefined) return cachedInitialWebHint;
  cachedInitialWebHint = null;
  if (typeof window === 'undefined') return null;
  try {
    const params = new URLSearchParams(window.location.search);
    const rawId = params.get('v')?.trim() || '';
    if (!/^[a-zA-Z0-9_-]{11}$/.test(rawId)) {
      return null;
    }
    const rawTitle = params.get('vt')?.trim() || undefined;
    const rawChannel = params.get('vc')?.trim() || undefined;
    const rawCat = params.get('vcat')?.trim() || undefined;
    cachedInitialWebHint = {
      videoId: rawId,
      title: rawTitle,
      channelTitle: rawChannel,
      category: rawCat,
    };
    // Clear query params after capturing hint so subsequent reloads load fresh feed videos
    if (params.has('v')) {
      params.delete('v');
      params.delete('vt');
      params.delete('vc');
      params.delete('vcat');
      const nextSearch = params.toString();
      const nextUrl = `${window.location.pathname}${nextSearch ? `?${nextSearch}` : ''}${window.location.hash}`;
      window.history.replaceState({}, '', nextUrl);
    }
    return cachedInitialWebHint;
  } catch {
    return null;
  }
}

let cachedInitialNativeHint: NotificationVideoHint | null | undefined;
function consumeInitialNativeNotificationHint(): NotificationVideoHint | null {
  if (cachedInitialNativeHint !== undefined) return cachedInitialNativeHint;
  cachedInitialNativeHint = null;
  if (typeof window === 'undefined') return null;
  try {
    const bridge = (
      window as unknown as {
        GracaPlayNotifications?: {
          consumePendingVideoPayload?: () => string;
          consumePendingVideoId?: () => string;
        };
      }
    ).GracaPlayNotifications;
    const rawPayload = bridge?.consumePendingVideoPayload?.();
    if (rawPayload) {
      const parsed = JSON.parse(rawPayload) as Partial<NotificationVideoHint>;
      if (parsed.videoId && /^[a-zA-Z0-9_-]{11}$/.test(parsed.videoId)) {
        cachedInitialNativeHint = {
          videoId: parsed.videoId,
          title: typeof parsed.title === 'string' ? parsed.title : undefined,
          channelTitle: typeof parsed.channelTitle === 'string' ? parsed.channelTitle : undefined,
          category: typeof parsed.category === 'string' ? parsed.category : undefined,
        };
        return cachedInitialNativeHint;
      }
    }
    const rawId = bridge?.consumePendingVideoId?.();
    if (rawId && /^[a-zA-Z0-9_-]{11}$/.test(rawId)) {
      cachedInitialNativeHint = { videoId: rawId };
    }
  } catch {
    // Ignore bridge parse errors
  }
  return cachedInitialNativeHint;
}

function buildOptimisticShortFromHint(hint: NotificationVideoHint): ChristianShort | null {
  if (!hint.videoId || !/^[a-zA-Z0-9_-]{11}$/.test(hint.videoId)) {
    return null;
  }
  const resolvedCat = normalizeContentCategory(hint.category) ?? 'pregacoes';
  const doctrineScope =
    resolvedCat === 'pregacoes' ||
    resolvedCat === 'shorts' ||
    resolvedCat === 'escola_sabatina' ||
    resolvedCat === 'feliz7play'
      ? 'adventista'
      : 'cristao_geral';
  return buildShortRecord({
    id: hint.videoId,
    title: hint.title?.trim() || 'Vídeo da notificação',
    description: '',
    channelId: '',
    channelTitle: hint.channelTitle?.trim() || 'GraçaPlay',
    publishedAt: new Date().toISOString(),
    category: resolvedCat,
    doctrineScope,
  });
}

function normalizeLegacySnapshotItem(raw: unknown): ChristianShort | null {
  if (!raw || typeof raw !== 'object') return null;
  const item = raw as Record<string, unknown>;
  if (
    typeof item.id !== 'string' ||
    typeof item.title !== 'string' ||
    typeof item.category !== 'string'
  ) {
    return null;
  }
  if (item.category === 'biblia') {
    return {
      ...(item as unknown as ChristianShort),
      category: 'pregacoes',
      categoryLabel: 'Pregações e Bíblia',
    };
  }
  return item as unknown as ChristianShort;
}

function isCurrentDayPlayableItem(item: ChristianShort): boolean {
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
  return (
    item.category !== 'escola_sabatina' ||
    isEligibleSabbathSchoolShort({
      title: item.title,
      description: item.description,
      channelId: item.channelId,
      channelTitle: item.channelTitle,
      publishedAt: item.publishedAt,
    })
  );
}

function getSaoPauloYmdKey(): string {
  const sp = getSaoPauloDateInfo();
  return `${sp.year}-${String(sp.month).padStart(2, '0')}-${String(sp.day).padStart(2, '0')}`;
}

function readCachedFeedSnapshot(options?: { allowExpiredOffline?: boolean }): ChristianShort[] {
  try {
    try {
      localStorage.removeItem(LEGACY_FEED_CACHE_STORAGE_KEY);
      localStorage.removeItem(LEGACY_FEED_CACHE_V2_KEY);
    } catch {
      // Ignore cleanup errors
    }
    const raw = localStorage.getItem(FEED_CACHE_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as
      | unknown[]
      | { savedAtMs?: unknown; ymd?: unknown; items?: unknown };

    let rawItems: unknown[];
    let savedAtMs = 0;
    let ymd = '';
    if (Array.isArray(parsed)) {
      rawItems = parsed;
    } else if (parsed && typeof parsed === 'object' && Array.isArray(parsed.items)) {
      rawItems = parsed.items;
      savedAtMs = typeof parsed.savedAtMs === 'number' ? parsed.savedAtMs : 0;
      ymd = typeof parsed.ymd === 'string' ? parsed.ymd : '';
    } else {
      return [];
    }

    const isExpired =
      !savedAtMs ||
      Date.now() - savedAtMs > FEED_CACHE_MAX_AGE_MS ||
      ymd !== getSaoPauloYmdKey();
    if (isExpired && !options?.allowExpiredOffline) {
      return [];
    }

    const result: ChristianShort[] = [];
    for (const entry of rawItems) {
      if (
        entry &&
        typeof entry === 'object' &&
        (typeof (entry as { youtubeUrl?: unknown }).youtubeUrl === 'string' ||
          typeof (entry as { embedUrl?: unknown }).embedUrl === 'string')
      ) {
        const normalized = normalizeLegacySnapshotItem(entry);
        if (normalized && isCurrentDayPlayableItem(normalized)) {
          result.push(normalized);
        }
      }
    }
    return result;
  } catch {
    return [];
  }
}

function readSavedShortsSnapshot(): Record<string, ChristianShort> {
  try {
    const raw = localStorage.getItem(SAVED_SHORTS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const result: Record<string, ChristianShort> = {};
    for (const [id, entry] of Object.entries(parsed as Record<string, unknown>)) {
      const normalized = normalizeLegacySnapshotItem(entry);
      if (normalized) {
        result[id] = normalized;
      }
    }
    return result;
  } catch {
    return {};
  }
}

function writeSavedShortsSnapshot(
  map: Record<string, ChristianShort>,
  savedIds: string[]
): void {
  try {
    const next: Record<string, ChristianShort> = {};
    for (const id of savedIds) {
      const item = map[id];
      if (!item) continue;
      next[id] =
        item.description.length > 160
          ? { ...item, description: `${item.description.slice(0, 157)}...` }
          : item;
    }
    localStorage.setItem(SAVED_SHORTS_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage quota errors
  }
}

const pendingDeferredWrites = new Map<string, () => void>();
let deferredWriteHandle: number | null = null;
let deferredWriteUsesIdle = false;

function flushDeferredStorageWrites(): void {
  if (deferredWriteHandle !== null) {
    if (deferredWriteUsesIdle && typeof window !== 'undefined' && 'cancelIdleCallback' in window) {
      (window as Window & { cancelIdleCallback: (id: number) => void }).cancelIdleCallback(
        deferredWriteHandle
      );
    } else if (typeof window !== 'undefined') {
      window.clearTimeout(deferredWriteHandle);
    }
    deferredWriteHandle = null;
    deferredWriteUsesIdle = false;
  }
  if (pendingDeferredWrites.size === 0) return;
  const tasks = Array.from(pendingDeferredWrites.values());
  pendingDeferredWrites.clear();
  for (const run of tasks) {
    try {
      run();
    } catch {
      // Ignore storage quota errors
    }
  }
}

function scheduleDeferredStorageWrite(key: string, writeFn: () => void): void {
  pendingDeferredWrites.set(key, writeFn);
  if (deferredWriteHandle !== null || typeof window === 'undefined') return;
  const win = window as Window & {
    requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
  };
  if (typeof win.requestIdleCallback === 'function') {
    deferredWriteUsesIdle = true;
    deferredWriteHandle = win.requestIdleCallback(
      () => {
        deferredWriteHandle = null;
        deferredWriteUsesIdle = false;
        flushDeferredStorageWrites();
      },
      { timeout: 1200 }
    );
  } else {
    deferredWriteUsesIdle = false;
    deferredWriteHandle = window.setTimeout(() => {
      deferredWriteHandle = null;
      flushDeferredStorageWrites();
    }, 650);
  }
}

function writeCachedFeedSnapshot(
  items: ChristianShort[],
  seenSet: Set<string>,
  surfacedSet: Set<string>,
  seenTitleSet: Set<string>,
  options?: { immediate?: boolean }
): void {
  const performWrite = () => {
    try {
      const unseenFresh = items.filter(
        (item) => !isItemRetired(item, seenSet, surfacedSet, seenTitleSet)
      );
      if (unseenFresh.length === 0) {
        localStorage.removeItem(FEED_CACHE_STORAGE_KEY);
        return;
      }

      // Balance snapshot quota evenly across ALL 6 categories so larger categories never crowd out smaller ones
      const byCat: Record<ContentCategory, ChristianShort[]> = {
        pregacoes: [],
        shorts: [],
        escola_sabatina: [],
        louvores: [],
        testemunhos: [],
        feliz7play: [],
      };
      for (const item of unseenFresh) {
        byCat[item.category].push(item);
      }
      const balanced: ChristianShort[] = [];
      const seenInSnapshot = new Set<string>();
      let round = 0;
      while (balanced.length < MAX_CACHED_FEED_ITEMS) {
        let addedInRound = false;
        for (const cat of ALL_CONTENT_CATEGORIES) {
          const list = byCat[cat];
          if (round < 45 && round < list.length) {
            const item = list[round];
            if (!seenInSnapshot.has(item.id)) {
              seenInSnapshot.add(item.id);
              balanced.push(item);
              addedInRound = true;
              if (balanced.length >= MAX_CACHED_FEED_ITEMS) break;
            }
          }
        }
        if (!addedInRound) break;
        round += 1;
      }

      const compact = balanced.map((item) =>
        item.description.length > 160
          ? { ...item, description: `${item.description.slice(0, 157)}...` }
          : item
      );
      localStorage.setItem(
        FEED_CACHE_STORAGE_KEY,
        JSON.stringify({
          savedAtMs: Date.now(),
          ymd: getSaoPauloYmdKey(),
          items: compact,
        })
      );
    } catch {
      // Ignore storage quota errors
    }
  };

  if (options?.immediate) {
    pendingDeferredWrites.delete(FEED_CACHE_STORAGE_KEY);
    performWrite();
    return;
  }
  scheduleDeferredStorageWrite(FEED_CACHE_STORAGE_KEY, performWrite);
}

function foldSearchText(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

interface PrefetchedYouTubeVideoMetadata {
  videoId: string;
  title?: string;
  author?: string;
  durationSeconds?: number;
  fetchedAt: number;
}

function formatPrefetchedDurationLabel(totalSeconds: number): string {
  const whole = Math.max(0, Math.round(totalSeconds));
  const hours = Math.floor(whole / 3600);
  const mins = Math.floor((whole % 3600) / 60);
  const secs = whole % 60;
  if (hours > 0) {
    return `${hours}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

function buildInstantBootUnseenState(startupHint: NotificationVideoHint | null): {
  items: ChristianShort[];
  usedUnseenReserve: boolean;
} {
  if (startupHint?.videoId) {
    const optimistic = buildOptimisticShortFromHint(startupHint);
    return { items: optimistic ? [optimistic] : [], usedUnseenReserve: false };
  }

  const isOffline = typeof navigator !== 'undefined' && navigator.onLine === false;
  const cachedRaw = readCachedFeedSnapshot({ allowExpiredOffline: isOffline }).filter(
    isCurrentDayPlayableItem
  );
  if (cachedRaw.length === 0) {
    if (!isOffline) {
      try {
        localStorage.removeItem(FEED_CACHE_STORAGE_KEY);
      } catch {
        // Ignore storage errors
      }
    }
    return { items: [], usedUnseenReserve: false };
  }

  const initialSeen = readStoredIdList(SEEN_STORAGE_KEY, LEGACY_SEEN_STORAGE_KEY);
  const initialTitles = readStoredIdList(SEEN_TITLES_STORAGE_KEY);

  // Clear legacy speculative top-ID bucket so previously unwatched videos are never trapped out of the feed
  try {
    localStorage.removeItem(LAST_SESSION_TOP_KEY);
  } catch {
    // Ignore storage errors
  }

  const freshReserve = filterFreshUnseenItems(
    cachedRaw.filter(isCurrentDayPlayableItem),
    initialSeen,
    EMPTY_ID_LIST,
    initialTitles
  );

  if (freshReserve.length >= 6 || (isOffline && freshReserve.length > 0)) {
    const diverseReserve = buildFreshnessTieredFeed(freshReserve, true);
    writeCachedFeedSnapshot(
      diverseReserve,
      new Set(initialSeen),
      EMPTY_ID_SET,
      new Set(initialTitles),
      { immediate: true }
    );
    return { items: diverseReserve, usedUnseenReserve: true };
  }

  try {
    localStorage.removeItem(FEED_CACHE_STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }
  return { items: [], usedUnseenReserve: false };
}

export function App() {
  const initialDeepLinkHint = consumeInitialNativeNotificationHint();
  const initialWebHint = getSharedNotificationHintFromUrl();
  const initialStartupHint = initialDeepLinkHint || initialWebHint;
  const initialBootState = useMemo(
    () => buildInstantBootUnseenState(initialStartupHint),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );
  const [allShorts, setAllShorts] = useState<ChristianShort[]>(initialBootState.items);
  const [sourceMode, setSourceMode] = useState<'youtube_api' | 'curated_rss'>('curated_rss');
  const [apiKeyConfigured, setApiKeyConfigured] = useState(false);
  const [activeCategory, setActiveCategory] = useState<ShortCategory>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [submittedSearchQuery, setSubmittedSearchQuery] = useState('');
  const [searchViewMode, setSearchViewMode] = useState<'results' | 'player'>('player');
  const [savedIds, setSavedIds] = useState<string[]>(() =>
    readStoredIdList(SAVED_STORAGE_KEY, LEGACY_SAVED_STORAGE_KEY)
  );
  const [savedShortsById, setSavedShortsById] = useState<Record<string, ChristianShort>>(() =>
    readSavedShortsSnapshot()
  );
  const [activeIndex, setActiveIndex] = useState(0);
  const [audioUnlocked, setAudioUnlocked] = useState(false);
  const [autoAdvance, setAutoAdvance] = useState(true);
  const [loading, setLoading] = useState(() => allShorts.length === 0);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [hasMoreByCategory, setHasMoreByCategory] = useState<Record<string, boolean>>({
    all: true,
    pregacoes: true,
    shorts: true,
    escola_sabatina: true,
    louvores: true,
    testemunhos: true,
    feliz7play: true,
  });
  const [paginationRetryTick, setPaginationRetryTick] = useState(0);
  const [remoteSearchShorts, setRemoteSearchShorts] = useState<ChristianShort[] | null>(null);
  const [searchCursor, setSearchCursor] = useState<string | null>(null);
  const [searchHasMore, setSearchHasMore] = useState(false);
  const [isSearching, setIsSearching] = useState(false);
  const [searchSubmitTick, setSearchSubmitTick] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [shareTarget, setShareTarget] = useState<ChristianShort | null>(null);
  const [notifModalOpen, setNotifModalOpen] = useState(false);
  const [mobileSearchOpen, setMobileSearchOpen] = useState(false);
  const videoNotifications = useVideoNotifications(API_BASE_URL);
  const social = useTikTokSocialState();
  const [activeNavTab, setActiveNavTab] = useState<TikTokNavTab>('home');
  const [feedTab, setFeedTab] = useState<'for_you' | 'following'>('for_you');
  const [profileInitialTab, setProfileInitialTab] = useState<ProfileSubTab>('saved');
  const [commentsTarget, setCommentsTarget] = useState<ChristianShort | null>(null);
  const [channelTarget, setChannelTarget] = useState<{
    channelId: string;
    channelTitle: string;
    avatarUrl?: string;
  } | null>(null);
  const [playbackRate, setPlaybackRate] = useState<number>(1);
  const [cleanDisplayMode, setCleanDisplayMode] = useState<boolean>(false);
  const [tiktokToast, setTiktokToast] = useState<string | null>(null);
  const tiktokToastTimerRef = useRef<number | null>(null);
  const pipTriggerRef = useRef<(() => void) | null>(null);
  const stageItemsRef = useRef<ChristianShort[]>([]);
  const [exitConfirmVisible, setExitConfirmVisible] = useState(false);
  const [viewportOrientation, setViewportOrientation] = useState(() =>
    getViewportOrientationState()
  );
  const [isNarrowScreen, setIsNarrowScreen] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth < 1024 : false
  );
  const [isNativePipMode, setIsNativePipMode] = useState(() => {
    if (typeof document !== 'undefined' && document.documentElement.dataset.pipMode === 'true') {
      return true;
    }
    if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
      return window.matchMedia('(display-mode: picture-in-picture)').matches;
    }
    return false;
  });

  const initialPinnedVideoId = initialStartupHint?.videoId || '';
  const [pinnedVideoId, setPinnedVideoId] = useState<string>(initialPinnedVideoId);
  const pinnedVideoIdRef = useRef<string>(initialPinnedVideoId);
  const pinnedVideoItemRef = useRef<ChristianShort | null>(
    initialStartupHint ? buildOptimisticShortFromHint(initialStartupHint) : null
  );
  const isCatalogFetchInFlightRef = useRef<boolean>(false);
  const bootedFromInstantReserveRef = useRef<boolean>(initialBootState.usedUnseenReserve);
  const playbackSettledVideoIdRef = useRef<string | null>(null);
  const [prefetchedMetadataById, setPrefetchedMetadataById] = useState<
    Record<string, PrefetchedYouTubeVideoMetadata>
  >({});
  const prefetchCacheRef = useRef<Map<string, PrefetchedYouTubeVideoMetadata>>(new Map());
  const prefetchInFlightRef = useRef<Set<string>>(new Set());

  const feedRef = useRef<HTMLDivElement | null>(null);
  const emptyStageRef = useRef<HTMLDivElement | null>(null);
  const emptyTrackRef = useRef<HTMLDivElement | null>(null);
  const emptyDragOffsetRef = useRef<number>(0);
  const emptyDragRafRef = useRef<number | null>(null);
  const emptyIsDraggingRef = useRef<boolean>(false);
  const mobileFilterStripRef = useRef<HTMLDivElement | null>(null);
  const mobileFilterTabRefs = useRef<Partial<Record<ShortCategory, HTMLButtonElement | null>>>({});
  const mobileFilterIndicatorRef = useRef<HTMLSpanElement | null>(null);
  const hasMeasuredMobileTabRef = useRef<boolean>(false);
  const exitConfirmDeadlineRef = useRef<number>(0);
  const exitConfirmTimerRef = useRef<number | null>(null);
  const allowBrowserExitRef = useRef<boolean>(false);
  const seenIdsRef = useRef<string[]>(
    readStoredIdList(SEEN_STORAGE_KEY, LEGACY_SEEN_STORAGE_KEY)
  );
  const seenIdsSetRef = useRef<Set<string>>(new Set(seenIdsRef.current));
  const seenTitleKeysRef = useRef<string[]>(readStoredIdList(SEEN_TITLES_STORAGE_KEY));
  const seenTitleKeysSetRef = useRef<Set<string>>(new Set(seenTitleKeysRef.current));
  const savedShortsByIdRef = useRef<Record<string, ChristianShort>>(savedShortsById);
  const allShortsRef = useRef<ChristianShort[]>(allShorts);
  const remoteSearchShortsRef = useRef<ChristianShort[] | null>(remoteSearchShorts);
  const visibleShortsRef = useRef<ChristianShort[]>([]);
  const activeIndexRef = useRef<number>(activeIndex);
  const activeCategoryRef = useRef<ShortCategory>(activeCategory);
  const hasMoreByCategoryRef = useRef<Record<string, boolean>>(hasMoreByCategory);
  const prevActiveShortRef = useRef<ChristianShort | undefined>(undefined);
  const categoryCursorsRef = useRef<Record<string, string | null>>({});
  const fetchedCategoryBatchRef = useRef<Set<string>>(new Set());
  const emptyRetryCountRef = useRef(0);
  const networkRetryCountRef = useRef(0);
  const paginationRetryTimerRef = useRef<number | null>(null);
  const warmupTimerRef = useRef<number | null>(null);
  const allBalanceRetryCountRef = useRef(0);
  const consecutiveUnplayableRef = useRef(0);
  const isLoadingMoreRef = useRef(false);
  const activeSearchTermRef = useRef('');
  const remoteSearchQueryRef = useRef('');
  const remoteSearchLoadedCatsRef = useRef<Set<string>>(new Set());
  const lastSearchSubmitTickRef = useRef(0);
  const hiddenAtRef = useRef<number | null>(null);

  activeIndexRef.current = activeIndex;
  activeCategoryRef.current = activeCategory;
  hasMoreByCategoryRef.current = hasMoreByCategory;
  savedShortsByIdRef.current = savedShortsById;
  remoteSearchShortsRef.current = remoteSearchShorts;

  useEffect(() => {
    allShortsRef.current = allShorts;
  }, [allShorts]);

  // Zero-iframe metadata pre-fetch: warms YouTube IFrame API, fetches video metadata (oEmbed + duration lookup),
  // and pre-decodes poster thumbnails without spawning a competing second YouTube player iframe.
  const prefetchYouTubeVideoMetadata = useCallback((videoId: string) => {
    if (typeof window === 'undefined' || !videoId || !/^[a-zA-Z0-9_-]{11}$/.test(videoId)) {
      return;
    }
    const navConn = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
    if (navConn?.saveData) {
      return;
    }

    const cached = prefetchCacheRef.current.get(videoId);
    if (cached && Date.now() - cached.fetchedAt < 10 * 60_000) {
      return;
    }
    if (prefetchInFlightRef.current.has(videoId)) {
      return;
    }
    prefetchInFlightRef.current.add(videoId);

    void loadYouTubeIframeApi().catch(() => {});

    const existingItem =
      visibleShortsRef.current.find((item) => item.id === videoId) ??
      allShortsRef.current.find((item) => item.id === videoId);

    if (typeof Image !== 'undefined' && existingItem?.thumbnailUrl) {
      const img = new Image();
      img.referrerPolicy = 'no-referrer';
      img.src = existingItem.thumbnailUrl;
      img.decode?.().catch(() => {});
    }

    (async () => {
      try {
        let title = existingItem?.title;
        let author = existingItem?.channelTitle;
        let durationSeconds = existingItem?.durationSeconds ?? undefined;

        const nativeApp = isNativeCapacitorApp();
        if ((!durationSeconds || durationSeconds <= 0) && (!nativeApp || API_BASE_URL.length > 0)) {
          try {
            const res = await fetch(`${API_BASE_URL}/api/shorts/video/${videoId}`, {
              signal: AbortSignal.timeout(4500),
            });
            if (res.ok) {
              const single = (await res.json()) as ChristianShort;
              if (single?.id === videoId) {
                title = title || single.title;
                author = author || single.channelTitle;
                if (single.durationSeconds && single.durationSeconds > 0) {
                  durationSeconds = single.durationSeconds;
                }
              }
            }
          } catch {
            // Fall through to oEmbed metadata pre-fetch
          }
        }

        if (!nativeApp && !title) {
          try {
            const oembedRes = await fetch(
              `https://www.youtube.com/oembed?url=${encodeURIComponent(
                `https://www.youtube.com/watch?v=${videoId}`
              )}&format=json`,
              { signal: AbortSignal.timeout(4000) }
            );
            if (oembedRes.ok) {
              const oembed = (await oembedRes.json()) as {
                title?: string;
                author_name?: string;
              };
              if (oembed.title) title = oembed.title;
              if (oembed.author_name) author = oembed.author_name;
            }
          } catch {
            // Ignore transient oEmbed network issues
          }
        }

        const entry: PrefetchedYouTubeVideoMetadata = {
          videoId,
          title,
          author,
          durationSeconds,
          fetchedAt: Date.now(),
        };
        prefetchCacheRef.current.set(videoId, entry);

        if (durationSeconds && durationSeconds > 0 && !existingItem?.durationSeconds) {
          startTransition(() => {
            setPrefetchedMetadataById((prev) => {
              if (prev[videoId]?.durationSeconds === durationSeconds) {
                return prev;
              }
              return {
                ...prev,
                [videoId]: entry,
              };
            });
          });
        }
      } finally {
        prefetchInFlightRef.current.delete(videoId);
      }
    })();
  }, []);

  const resolveDeepLinkShort = useCallback(
    async (hint: NotificationVideoHint): Promise<ChristianShort | null> => {
      const nativeApp = isNativeCapacitorApp();
      const catQuery = hint.category ? `?cat=${encodeURIComponent(hint.category)}` : '';
      if (!nativeApp || API_BASE_URL.length > 0) {
        try {
          const res = await fetch(`${API_BASE_URL}/api/shorts/video/${hint.videoId}${catQuery}`, {
            signal: AbortSignal.timeout(6500),
          });
          if (res.ok) {
            const single = (await res.json()) as ChristianShort;
            if (single?.id === hint.videoId) return single;
          }
        } catch {
          // Fall through to native or oEmbed fallback below
        }
      }
      if (nativeApp) {
        const nativeResolved = await lookupSingleShortNative(hint.videoId, hint);
        if (nativeResolved) return nativeResolved;
      } else {
        try {
          const oembedRes = await fetch(
            `https://www.youtube.com/oembed?url=${encodeURIComponent(
              `https://www.youtube.com/watch?v=${hint.videoId}`
            )}&format=json`,
            { signal: AbortSignal.timeout(4500) }
          );
          if (oembedRes.ok) {
            const oembed = (await oembedRes.json()) as {
              title?: string;
              author_name?: string;
              thumbnail_url?: string;
            };
            if (oembed.title) {
              const resolvedCat = normalizeContentCategory(hint.category) ?? 'pregacoes';
              const doctrineScope =
                resolvedCat === 'pregacoes' ||
                resolvedCat === 'shorts' ||
                resolvedCat === 'escola_sabatina' ||
                resolvedCat === 'feliz7play'
                  ? 'adventista'
                  : 'cristao_geral';
              return buildShortRecord({
                id: hint.videoId,
                title: oembed.title,
                description: '',
                channelId: '',
                channelTitle: oembed.author_name || hint.channelTitle || 'GraçaPlay',
                publishedAt: new Date().toISOString(),
                thumbnailUrl: oembed.thumbnail_url,
                category: resolvedCat,
                doctrineScope,
              });
            }
          }
        } catch {
          // Fall through to optimistic short record
        }
      }
      return buildOptimisticShortFromHint(hint);
    },
    []
  );

  // Open the exact video when user taps a background push, web notification, or native Android notification
  useEffect(() => {
    const openNotificationVideo = async (hint: NotificationVideoHint) => {
      const targetId = hint.videoId;
      if (!targetId || !/^[a-zA-Z0-9_-]{11}$/.test(targetId)) return;

      pinnedVideoIdRef.current = targetId;
      setPinnedVideoId(targetId);

      setSearchQuery('');
      setSubmittedSearchQuery('');
      setSearchViewMode('player');
      setMobileSearchOpen(false);
      setActiveCategory('all');

      const current = allShortsRef.current;
      const existingIdx = current.findIndex((i) => i.id === targetId);
      if (existingIdx >= 0) {
        const reordered = [...current];
        const [picked] = reordered.splice(existingIdx, 1);
        pinnedVideoItemRef.current = picked;
        const nextAll = [picked, ...reordered];
        allShortsRef.current = nextAll;
        setAllShorts(nextAll);
        setLoading(false);
        setActiveIndex(0);
        if (feedRef.current) feedRef.current.scrollTo({ top: 0, behavior: 'auto' });
        if (picked.title === 'Vídeo da notificação') {
          const enriched = await resolveDeepLinkShort(hint);
          if (enriched && pinnedVideoIdRef.current === targetId) {
            pinnedVideoItemRef.current = enriched;
            const enrichedAll = [enriched, ...allShortsRef.current.filter((i) => i.id !== enriched.id)];
            allShortsRef.current = enrichedAll;
            setAllShorts(enrichedAll);
          }
        }
        return;
      }

      // Show optimistic card immediately so player mounts with exact videoId right away
      const optimistic = buildOptimisticShortFromHint(hint);
      if (optimistic) {
        pinnedVideoItemRef.current = optimistic;
        const nextAll = [optimistic, ...allShortsRef.current.filter((i) => i.id !== targetId)];
        allShortsRef.current = nextAll;
        setAllShorts(nextAll);
        setLoading(false);
        setActiveIndex(0);
        if (feedRef.current) feedRef.current.scrollTo({ top: 0, behavior: 'auto' });
      }

      const resolved = await resolveDeepLinkShort(hint);
      if (!resolved || pinnedVideoIdRef.current !== targetId) return;

      pinnedVideoItemRef.current = resolved;
      const nextAll = [resolved, ...allShortsRef.current.filter((i) => i.id !== resolved.id)];
      allShortsRef.current = nextAll;
      setAllShorts(nextAll);
      setLoading(false);
      setActiveIndex(0);
      if (feedRef.current) {
        feedRef.current.scrollTo({ top: 0, behavior: 'auto' });
      }
    };

    const handleSwMessage = (
      event: MessageEvent<{
        type?: string;
        videoId?: string;
        title?: string;
        channelTitle?: string;
        category?: string;
      }>
    ) => {
      if (event.data?.type === 'GRACAPLAY_OPEN_VIDEO' && event.data.videoId) {
        void openNotificationVideo({
          videoId: event.data.videoId,
          title: event.data.title,
          channelTitle: event.data.channelTitle,
          category: event.data.category,
        });
      }
    };

    const handleNativeOpenVideo = (event: Event) => {
      const detail = (
        event as CustomEvent<{
          videoId?: string;
          title?: string;
          channelTitle?: string;
          category?: string;
        }>
      ).detail;
      if (detail?.videoId) {
        void openNotificationVideo({
          videoId: detail.videoId,
          title: detail.title,
          channelTitle: detail.channelTitle,
          category: detail.category,
        });
      }
    };

    const startupHint = initialDeepLinkHint || initialWebHint;
    if (startupHint?.videoId) {
      void openNotificationVideo(startupHint);
    }

    window.addEventListener('gracaplay-open-video', handleNativeOpenVideo);
    const hasSw = typeof navigator !== 'undefined' && 'serviceWorker' in navigator;
    if (hasSw) {
      navigator.serviceWorker.addEventListener('message', handleSwMessage);
    }
    return () => {
      window.removeEventListener('gracaplay-open-video', handleNativeOpenVideo);
      if (hasSw) {
        navigator.serviceWorker.removeEventListener('message', handleSwMessage);
      }
    };
  }, [initialDeepLinkHint, initialWebHint, resolveDeepLinkShort]);

  useEffect(() => {
    const handleNativePipChange = (e: Event) => {
      const detail = (e as CustomEvent<{ active?: boolean }>).detail;
      if (typeof detail?.active === 'boolean') {
        setIsNativePipMode(detail.active);
      }
    };
    window.addEventListener('gracaplay-pip-change', handleNativePipChange);

    const mediaQuery =
      typeof window.matchMedia === 'function'
        ? window.matchMedia('(display-mode: picture-in-picture)')
        : null;
    const handleMediaChange = (e: MediaQueryListEvent) => {
      setIsNativePipMode(e.matches);
    };
    if (mediaQuery) {
      mediaQuery.addEventListener('change', handleMediaChange);
    }

    return () => {
      window.removeEventListener('gracaplay-pip-change', handleNativePipChange);
      if (mediaQuery) {
        mediaQuery.removeEventListener('change', handleMediaChange);
      }
    };
  }, []);

  useEffect(() => {
    const syncOrientation = () => {
      setViewportOrientation(getViewportOrientationState());
      setIsNarrowScreen(window.innerWidth < 1024);
    };

    window.addEventListener('resize', syncOrientation);
    window.addEventListener('orientationchange', syncOrientation);
    document.addEventListener('fullscreenchange', syncOrientation);

    return () => {
      window.removeEventListener('resize', syncOrientation);
      window.removeEventListener('orientationchange', syncOrientation);
      document.removeEventListener('fullscreenchange', syncOrientation);
    };
  }, []);

  const compliantBackupRef = useRef<ChristianShort[]>([]);

  const markShortsSeenBatch = useCallback(
    (items: Array<{ id?: string; title?: string; category?: ContentCategory }>) => {
      if (items.length === 0) return;

      const addedIds: string[] = [];
      const addedTitleKeys: string[] = [];

      for (const entry of items) {
        if (entry.id && !seenIdsSetRef.current.has(entry.id)) {
          seenIdsSetRef.current.add(entry.id);
          addedIds.push(entry.id);
        }
        if (entry.title) {
          for (const key of getItemTitleKeys(entry.title, entry.category)) {
            if (!seenTitleKeysSetRef.current.has(key)) {
              seenTitleKeysSetRef.current.add(key);
              addedTitleKeys.push(key);
            }
          }
        }
      }

      if (addedIds.length === 0 && addedTitleKeys.length === 0) {
        return;
      }

      if (addedIds.length > 0) {
        const mergedIds = [...addedIds, ...seenIdsRef.current];
        if (mergedIds.length > MAX_SEEN_IDS) {
          for (let i = MAX_SEEN_IDS; i < mergedIds.length; i += 1) {
            seenIdsSetRef.current.delete(mergedIds[i]);
          }
          mergedIds.length = MAX_SEEN_IDS;
        }
        seenIdsRef.current = mergedIds;
        scheduleDeferredStorageWrite(SEEN_STORAGE_KEY, () => {
          localStorage.setItem(SEEN_STORAGE_KEY, JSON.stringify(seenIdsRef.current));
        });
      }

      if (addedTitleKeys.length > 0) {
        const mergedTitles = [...addedTitleKeys, ...seenTitleKeysRef.current];
        if (mergedTitles.length > MAX_SEEN_TITLES) {
          for (let i = MAX_SEEN_TITLES; i < mergedTitles.length; i += 1) {
            seenTitleKeysSetRef.current.delete(mergedTitles[i]);
          }
          mergedTitles.length = MAX_SEEN_TITLES;
        }
        seenTitleKeysRef.current = mergedTitles;
        scheduleDeferredStorageWrite(SEEN_TITLES_STORAGE_KEY, () => {
          localStorage.setItem(
            SEEN_TITLES_STORAGE_KEY,
            JSON.stringify(seenTitleKeysRef.current)
          );
        });
      }

      if (compliantBackupRef.current.length > 0) {
        compliantBackupRef.current = compliantBackupRef.current.filter(
          (backupItem) =>
            !seenIdsSetRef.current.has(backupItem.id) &&
            !getItemTitleKeys(backupItem.title, backupItem.category).some((k) =>
              seenTitleKeysSetRef.current.has(k)
            )
        );
      }
    },
    []
  );

  const markShortSeen = useCallback(
    (shortId: string | undefined, shortTitle?: string, shortCategory?: ContentCategory) => {
      if (!shortId) return;
      markShortsSeenBatch([{ id: shortId, title: shortTitle, category: shortCategory }]);
    },
    [markShortsSeenBatch]
  );

  const rememberCompliantItems = useCallback((items: ChristianShort[]) => {
    if (items.length === 0) return;
    const byId = new Map<string, ChristianShort>();
    for (const item of items) {
      if (
        isCurrentDayPlayableItem(item) &&
        !seenIdsSetRef.current.has(item.id) &&
        !getItemTitleKeys(item.title, item.category).some((k) =>
          seenTitleKeysSetRef.current.has(k)
        )
      ) {
        byId.set(item.id, item);
      }
    }
    for (const item of compliantBackupRef.current) {
      if (
        !byId.has(item.id) &&
        isCurrentDayPlayableItem(item) &&
        !seenIdsSetRef.current.has(item.id) &&
        !getItemTitleKeys(item.title, item.category).some((k) =>
          seenTitleKeysSetRef.current.has(k)
        )
      ) {
        byId.set(item.id, item);
      }
    }
    compliantBackupRef.current = [...byId.values()].slice(0, 600);
  }, []);

  const reshuffleUnseenFeed = useCallback((targetCat: ShortCategory) => {
    const currentList = allShortsRef.current;
    if (currentList.length === 0 && compliantBackupRef.current.length === 0) return;
    if (targetCat === 'salvos') return;

    const nextItems = prioritizeAndShuffleFeed(
      currentList,
      seenIdsRef.current,
      EMPTY_ID_LIST,
      seenTitleKeysRef.current,
      compliantBackupRef.current
    );

    allShortsRef.current = nextItems;
    setAllShorts(nextItems);
    writeCachedFeedSnapshot(
      nextItems,
      seenIdsSetRef.current,
      EMPTY_ID_SET,
      seenTitleKeysSetRef.current
    );
  }, []);

  const orderResponseItems = useCallback(
    (orderedSource: ChristianShort[]) => {
      const playableOnly = orderedSource.filter(isCurrentDayPlayableItem);
      rememberCompliantItems(playableOnly);
      const unseenFresh = filterFreshUnseenItems(
        playableOnly,
        seenIdsRef.current,
        EMPTY_ID_LIST,
        seenTitleKeysRef.current
      );
      const items = buildFreshnessTieredFeed(unseenFresh, true);
      return { items };
    },
    [rememberCompliantItems]
  );

  const applyFeedPayload = useCallback(
    async (
      data: ShortsApiResponse,
      forceRefresh: boolean,
      preserveActivePlayback: boolean
    ) => {
      const { items: orderedItems } = orderResponseItems(data.items);

      let items = orderedItems;
      if (forceRefresh) {
        pinnedVideoIdRef.current = '';
        pinnedVideoItemRef.current = null;
        setPinnedVideoId('');
      } else {
        const targetPinnedId = pinnedVideoIdRef.current;
        if (targetPinnedId) {
          const existingInItems = items.findIndex((item) => item.id === targetPinnedId);
          if (existingInItems >= 0) {
            const [picked] = items.splice(existingInItems, 1);
            pinnedVideoItemRef.current = picked;
            items = [picked, ...items];
          } else {
            const existingInCurrent =
              allShortsRef.current.find((item) => item.id === targetPinnedId) ??
              (pinnedVideoItemRef.current?.id === targetPinnedId
                ? pinnedVideoItemRef.current
                : null);
            if (existingInCurrent && existingInCurrent.title !== 'Vídeo da notificação') {
              pinnedVideoItemRef.current = existingInCurrent;
              items = [existingInCurrent, ...items.filter((i) => i.id !== existingInCurrent.id)];
            } else {
              const singleItem = await resolveDeepLinkShort({
                videoId: targetPinnedId,
                title: existingInCurrent?.title !== 'Vídeo da notificação' ? existingInCurrent?.title : undefined,
                channelTitle: existingInCurrent?.channelTitle,
                category: existingInCurrent?.category,
              });
              if (singleItem) {
                pinnedVideoItemRef.current = singleItem;
                items = [singleItem, ...items.filter((i) => i.id !== singleItem.id)];
              } else if (existingInCurrent) {
                pinnedVideoItemRef.current = existingInCurrent;
                items = [existingInCurrent, ...items.filter((i) => i.id !== existingInCurrent.id)];
              }
            }
          }
        }
      }

      if (preserveActivePlayback && !forceRefresh && allShortsRef.current.length > 0) {
        const currentVisible = visibleShortsRef.current;
        const currentIdx = activeIndexRef.current;
        const activeShort = currentVisible[currentIdx] ?? allShortsRef.current[0];
        const pinnedItem = pinnedVideoIdRef.current
          ? allShortsRef.current.find((i) => i.id === pinnedVideoIdRef.current) ??
            pinnedVideoItemRef.current
          : undefined;
        const prefix: ChristianShort[] = [];
        if (pinnedItem) prefix.push(pinnedItem);
        if (activeShort && activeShort.id !== pinnedItem?.id) {
          prefix.push(activeShort);
        }
        const prefixIds = new Set(prefix.map((item) => item.id));
        const seenIdSet = seenIdsSetRef.current;
        const seenTitleSet = seenTitleKeysSetRef.current;
        const prefixTitleSet = new Set(
          prefix.flatMap((item) => getItemTitleKeys(item.title, item.category))
        );
        const merged = [
          ...prefix,
          ...items.filter(
            (item) =>
              !prefixIds.has(item.id) &&
              !seenIdSet.has(item.id) &&
              !getItemTitleKeys(item.title, item.category).some(
                (k) => prefixTitleSet.has(k) || seenTitleSet.has(k)
              )
          ),
        ];

        writeCachedFeedSnapshot(
          merged,
          seenIdsSetRef.current,
          EMPTY_ID_SET,
          seenTitleKeysSetRef.current
        );
        allShortsRef.current = merged;
        startTransition(() => {
          setAllShorts(merged);
          if (activeShort) {
            const curCat = activeCategoryRef.current;
            const nextVis =
              curCat === 'all'
                ? merged
                : curCat === 'salvos'
                ? currentVisible
                : merged.filter((i) => i.category === curCat);
            const resolvedActiveIdx = nextVis.findIndex((i) => i.id === activeShort.id);
            if (resolvedActiveIdx >= 0) {
              setActiveIndex(resolvedActiveIdx);
            }
          }
          setSourceMode(data.sourceMode);
          setApiKeyConfigured(data.apiKeyConfigured);
          categoryCursorsRef.current = {
            ...categoryCursorsRef.current,
            all: data.nextCursor ?? null,
          };
          const canPaginate = data.hasMore ?? true;
          setHasMoreByCategory((prev) => ({
            ...prev,
            all: canPaginate,
          }));
        });
        return;
      }

      writeCachedFeedSnapshot(
        items,
        seenIdsSetRef.current,
        EMPTY_ID_SET,
        seenTitleKeysSetRef.current
      );
      allShortsRef.current = items;
      setAllShorts(items);
      setSourceMode(data.sourceMode);
      setApiKeyConfigured(data.apiKeyConfigured);
      categoryCursorsRef.current = {
        all: data.nextCursor ?? null,
      };
      emptyRetryCountRef.current = 0;
      const canPaginate = data.hasMore ?? true;
      setHasMoreByCategory({
        all: canPaginate,
        pregacoes: true,
        shorts: true,
        escola_sabatina: true,
        louvores: true,
        testemunhos: true,
        feliz7play: true,
      });
      setActiveIndex(0);
      if (feedRef.current) {
        feedRef.current.scrollTo({ top: 0, behavior: 'auto' });
      }
    },
    [orderResponseItems, resolveDeepLinkShort]
  );

  const loadShorts = useCallback(
    async (forceRefresh = false) => {
      const hasExistingOpening = allShortsRef.current.length > 0;
      const preserveOnThisLoad = !forceRefresh && hasExistingOpening;
      isCatalogFetchInFlightRef.current = true;
      if (forceRefresh) {
        setIsRefreshing(true);
      } else if (!hasExistingOpening) {
        setLoading(true);
      }
      setError(null);
      fetchedCategoryBatchRef.current.clear();
      allBalanceRetryCountRef.current = 0;
      consecutiveUnplayableRef.current = 0;

      try {
        let data: ShortsApiResponse | null = null;
        const nativeApp = isNativeCapacitorApp();
        const { seed, randomOffset } = createFeedRequestSeed();

        const excludeIds = Array.from(
          new Set([
            ...seenIdsRef.current.slice(0, 14000),
            ...(forceRefresh ? allShortsRef.current.slice(0, 300).map((i) => i.id) : []),
          ])
        ).slice(0, 16000);
        const excludeTitles = seenTitleKeysRef.current.slice(0, 10000);

        if (!nativeApp || API_BASE_URL.length > 0) {
          try {
            const res = await fetch(`${API_BASE_URL}/api/shorts`, {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
              },
              body: JSON.stringify({
                category: 'all',
                refresh: forceRefresh,
                exclude: excludeIds,
                excludeTitles,
                seed,
                random_offset: randomOffset,
              }),
              signal: AbortSignal.timeout(10000),
            });
            const contentType = res.headers.get('content-type') || '';
            if (res.ok && contentType.includes('application/json')) {
              data = (await res.json()) as ShortsApiResponse;
            } else if (!nativeApp) {
              throw new Error(`Erro HTTP ${res.status} ao carregar vídeos`);
            }
          } catch (fetchErr) {
            if (!nativeApp) throw fetchErr;
          }
        }

        if (!data) {
          // Two-stage parallel native bootstrap when APK starts cold without cached feed
          if (!forceRefresh && !preserveOnThisLoad) {
            const fullDataPromise = fetchShortsOnNativeDevice(
              false,
              0,
              excludeIds,
              seed,
              randomOffset,
              'all',
              excludeTitles
            );
            const seedData = await fetchFastNativeSeed(excludeIds, seed, excludeTitles);
            if (seedData.items.length > 0) {
              await applyFeedPayload(seedData, false, false);
              setLoading(false);
              const fullData = await fullDataPromise;
              if (fullData.items.length > 0) {
                await applyFeedPayload(fullData, false, true);
              }
              return;
            }
            data = await fullDataPromise;
          } else {
            data = await fetchShortsOnNativeDevice(
              forceRefresh,
              0,
              excludeIds,
              seed,
              randomOffset,
              'all',
              excludeTitles
            );
          }
        }

        await applyFeedPayload(data, forceRefresh, preserveOnThisLoad);
      } catch (err) {
        if (allShortsRef.current.length === 0) {
          const offlineSnapshot = readCachedFeedSnapshot({ allowExpiredOffline: true }).filter(
            isCurrentDayPlayableItem
          );
          const offlineFallback =
            offlineSnapshot.length > 0
              ? prioritizeAndShuffleFeed(
                  offlineSnapshot,
                  seenIdsRef.current,
                  EMPTY_ID_LIST,
                  seenTitleKeysRef.current
                )
              : [];
          if (offlineFallback.length > 0) {
            allShortsRef.current = offlineFallback;
            setAllShorts(offlineFallback);
            setLoading(false);
          } else {
            setError(
              err instanceof Error
                ? err.message
                : 'Não foi possível carregar os vídeos cristãos.'
            );
          }
        } else if (forceRefresh) {
          setError(
            err instanceof Error
              ? err.message
              : 'Não foi possível atualizar os vídeos cristãos.'
          );
        }
      } finally {
        isCatalogFetchInFlightRef.current = false;
        setLoading(false);
        setIsRefreshing(false);
      }
    },
    [applyFeedPayload]
  );

  useEffect(() => {
    try {
      localStorage.removeItem(LAST_SESSION_TOP_KEY);
    } catch {
      // Ignore storage errors
    }
    if (bootedFromInstantReserveRef.current) {
      bootedFromInstantReserveRef.current = false;
    }
    // Pre-warm YouTube IFrame Player API immediately on mount for faster first playback
    loadYouTubeIframeApi().catch(() => {});
    void loadShorts(false);
  }, [loadShorts]);

  // Continuous background catalog refresh every 2.5 minutes while app is active
  // so the user always sees newly published videos without pulling to refresh manually
  useEffect(() => {
    const timer = window.setInterval(() => {
      if (
        document.visibilityState === 'visible' &&
        !isCatalogFetchInFlightRef.current &&
        !isLoadingMoreRef.current &&
        !activeSearchTermRef.current.trim() &&
        activeCategoryRef.current !== 'salvos'
      ) {
        void loadShorts(false);
      }
    }, 150_000);
    return () => window.clearInterval(timer);
  }, [loadShorts]);

  // Unlock Web autoplay audio seamlessly on the very first user gesture anywhere
  useEffect(() => {
    if (audioUnlocked) return;
    const unlock = () => {
      setAudioUnlocked(true);
    };
    window.addEventListener('click', unlock, { once: true, capture: true });
    window.addEventListener('touchend', unlock, {
      once: true,
      capture: true,
      passive: true,
    });
    window.addEventListener('keydown', unlock, { once: true, capture: true });
    return () => {
      window.removeEventListener('click', unlock, { capture: true });
      window.removeEventListener('touchend', unlock, { capture: true });
      window.removeEventListener('keydown', unlock, { capture: true });
    };
  }, [audioUnlocked]);

  // Live YouTube search whenever user submits a query (>= 2 chars) or changes filter while searching
  useEffect(() => {
    const trimmed = submittedSearchQuery.trim();
    if (trimmed.length < 2) {
      activeSearchTermRef.current = '';
      remoteSearchQueryRef.current = '';
      remoteSearchLoadedCatsRef.current.clear();
      setRemoteSearchShorts(null);
      setSearchCursor(null);
      setSearchHasMore(false);
      setIsSearching(false);
      return;
    }

    const nativeApp = isNativeCapacitorApp();
    if (nativeApp && API_BASE_URL.length === 0) {
      setIsSearching(false);
      return;
    }

    const targetCategory = activeCategory === 'salvos' ? 'all' : activeCategory;
    const isManualSubmit = searchSubmitTick !== lastSearchSubmitTickRef.current;
    lastSearchSubmitTickRef.current = searchSubmitTick;

    if (
      !isManualSubmit &&
      remoteSearchQueryRef.current === trimmed &&
      remoteSearchLoadedCatsRef.current.has(targetCategory)
    ) {
      setIsSearching(false);
      return;
    }

    let cancelled = false;
    setIsSearching(true);

    (async () => {
      try {
        const { seed, randomOffset } = createFeedRequestSeed();
        const searchExcludeIds = seenIdsRef.current.slice(0, 14000);
        const searchExcludeTitles = seenTitleKeysRef.current.slice(0, 10000);
        const res = await fetch(`${API_BASE_URL}/api/shorts`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            q: trimmed,
            category: targetCategory,
            exclude: searchExcludeIds,
            excludeTitles: searchExcludeTitles,
            seed,
            random_offset: randomOffset,
          }),
          signal: AbortSignal.timeout(10000),
        });
        if (!res.ok || cancelled) return;
        const data = (await res.json()) as ShortsApiResponse;
        if (cancelled) return;

        const seenIdSet = seenIdsSetRef.current;
        const seenTitleSet = seenTitleKeysSetRef.current;
        const unseenSearchItems = data.items.filter(
          (item) =>
            !seenIdSet.has(item.id) &&
            !getItemTitleKeys(item.title, item.category).some((k) => seenTitleSet.has(k))
        );

        const isNewTerm = remoteSearchQueryRef.current !== trimmed;
        activeSearchTermRef.current = trimmed;
        remoteSearchQueryRef.current = trimmed;
        if (isNewTerm) {
          remoteSearchLoadedCatsRef.current = new Set([targetCategory]);
          setRemoteSearchShorts(unseenSearchItems);
        } else {
          remoteSearchLoadedCatsRef.current.add(targetCategory);
          setRemoteSearchShorts((prev) => {
            const incomingIds = new Set(unseenSearchItems.map((item) => item.id));
            const kept = (prev ?? []).filter(
              (item) =>
                !incomingIds.has(item.id) &&
                !seenIdSet.has(item.id) &&
                !getItemTitleKeys(item.title, item.category).some((k) => seenTitleSet.has(k))
            );
            return [...unseenSearchItems, ...kept];
          });
        }
        setSearchCursor(data.nextCursor ?? null);
        setSearchHasMore(Boolean(data.hasMore && data.nextCursor));
        if (isNewTerm) {
          setActiveIndex(0);
          if (feedRef.current) {
            feedRef.current.scrollTo({ top: 0, behavior: 'auto' });
          }
        }
      } catch {
        // Keep instant client-side filtered results on transient network failures
      } finally {
        if (!cancelled) {
          setIsSearching(false);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [submittedSearchQuery, activeCategory, searchSubmitTick]);

  // Live YouTube search query handled above; audio unlock handled once at lines 621-638

  useEffect(() => {
    try {
      localStorage.setItem(SAVED_STORAGE_KEY, JSON.stringify(savedIds));
    } catch {
      // Ignore storage quota errors
    }
  }, [savedIds]);

  // Keep saved video metadata available even after watched items are purged from feed
  useEffect(() => {
    if (savedIds.length === 0) return;
    const candidatesById = new Map<string, ChristianShort>();
    for (const item of allShorts) candidatesById.set(item.id, item);
    if (remoteSearchShorts) {
      for (const item of remoteSearchShorts) candidatesById.set(item.id, item);
    }
    const additions: Record<string, ChristianShort> = {};
    let changed = false;
    for (const id of savedIds) {
      if (!savedShortsByIdRef.current[id]) {
        const found = candidatesById.get(id);
        if (found) {
          additions[id] = found;
          changed = true;
        }
      }
    }
    if (changed) {
      setSavedShortsById((prev) => {
        const next = { ...prev, ...additions };
        writeSavedShortsSnapshot(next, savedIds);
        return next;
      });
    }
  }, [savedIds, allShorts, remoteSearchShorts]);

  useEffect(() => {
    const missingIds = savedIds.filter(
      (id) => !savedShortsByIdRef.current[id] && /^[a-zA-Z0-9_-]{11}$/.test(id)
    );
    if (missingIds.length === 0 || (isNativeCapacitorApp() && API_BASE_URL.length === 0)) {
      return;
    }
    let cancelled = false;
    (async () => {
      const resolved: Record<string, ChristianShort> = {};
      await Promise.allSettled(
        missingIds.slice(0, 12).map(async (id) => {
          const res = await fetch(`${API_BASE_URL}/api/shorts/video/${id}`);
          if (!res.ok) return;
          const item = (await res.json()) as ChristianShort;
          if (item?.id) resolved[item.id] = item;
        })
      );
      if (cancelled || Object.keys(resolved).length === 0) return;
      setSavedShortsById((prev) => {
        const next = { ...prev, ...resolved };
        writeSavedShortsSnapshot(next, savedIds);
        return next;
      });
    })();
    return () => {
      cancelled = true;
    };
  }, [savedIds]);

  const savedSet = useMemo(() => new Set(savedIds), [savedIds]);

  const trimmedSubmittedSearch = useMemo(
    () => submittedSearchQuery.trim(),
    [submittedSearchQuery]
  );

  const allowFelizInSearch = useMemo(
    () =>
      trimmedSubmittedSearch.length >= 2 &&
      /\b(feliz7|defensores|camelo|nt kids)\b/i.test(trimmedSubmittedSearch),
    [trimmedSubmittedSearch]
  );

  const queryFiltered = useMemo(() => {
    const q = foldSearchText(trimmedSubmittedSearch);
    if (!q) return allShorts;
    if (
      remoteSearchShorts !== null &&
      remoteSearchQueryRef.current === trimmedSubmittedSearch
    ) {
      return remoteSearchShorts;
    }
    const tokens = q.split(/\s+/).filter(Boolean);
    const seenPoolIds = new Set<string>();
    const combinedPool: ChristianShort[] = [];
    for (const item of allShorts) {
      if (!seenPoolIds.has(item.id)) {
        seenPoolIds.add(item.id);
        combinedPool.push(item);
      }
    }
    if (remoteSearchShorts) {
      for (const item of remoteSearchShorts) {
        if (!seenPoolIds.has(item.id)) {
          seenPoolIds.add(item.id);
          combinedPool.push(item);
        }
      }
    }
    const seenIdSet = seenIdsSetRef.current;
    const seenTitleSet = seenTitleKeysSetRef.current;
    return combinedPool.filter((item) => {
      if (
        seenIdSet.has(item.id) ||
        getItemTitleKeys(item.title, item.category).some((k) => seenTitleSet.has(k))
      ) {
        return false;
      }
      const haystack = foldSearchText(
        `${item.title} ${item.channelTitle} ${item.description} ${item.categoryLabel}`
      );
      return tokens.every((tok) => haystack.includes(tok));
    });
  }, [allShorts, trimmedSubmittedSearch, remoteSearchShorts]);

  // Single-pass memoized partitioning for category counts, Todos feed, saved list, and per-category lists
  const filteredCatalog = useMemo(() => {
    const counts: Record<ContentCategory, number> = {
      pregacoes: 0,
      shorts: 0,
      escola_sabatina: 0,
      louvores: 0,
      testemunhos: 0,
      feliz7play: 0,
    };
    const byCategory: Record<ContentCategory, ChristianShort[]> = {
      pregacoes: [],
      shorts: [],
      escola_sabatina: [],
      louvores: [],
      testemunhos: [],
      feliz7play: [],
    };
    const todosItems: ChristianShort[] = [];
    const lookupById = new Map<string, ChristianShort>();

    for (const item of queryFiltered) {
      const isPinned = Boolean(pinnedVideoId) && item.id === pinnedVideoId;
      if (!isPinned && !isCurrentDayPlayableItem(item)) continue;
      lookupById.set(item.id, item);
      counts[item.category] += 1;
      byCategory[item.category].push(item);
      if (isPinned) {
        todosItems.unshift(item);
      } else {
        todosItems.push(item);
      }
    }

    const savedItems: ChristianShort[] = [];
    const savedSearchTokens = foldSearchText(trimmedSubmittedSearch)
      .split(/\s+/)
      .filter(Boolean);
    for (const id of savedIds) {
      const item = savedShortsById[id] ?? lookupById.get(id);
      if (!item) continue;
      if (savedSearchTokens.length > 0) {
        const haystack = foldSearchText(
          `${item.title} ${item.channelTitle} ${item.description} ${item.categoryLabel}`
        );
        if (!savedSearchTokens.every((tok) => haystack.includes(tok))) continue;
      }
      savedItems.push(item);
    }

    return {
      counts,
      byCategory,
      todosItems: allowFelizInSearch ? queryFiltered : todosItems,
      todosFeedCount: allowFelizInSearch ? queryFiltered.length : todosItems.length,
      savedItems,
    };
  }, [queryFiltered, allowFelizInSearch, pinnedVideoId, savedIds, savedShortsById, trimmedSubmittedSearch]);

  const categoryCounts = filteredCatalog.counts;
  const todosFeedCount = filteredCatalog.todosFeedCount;

  const visibleShorts = useMemo(() => {
    let baseList: ChristianShort[];
    if (activeCategory === 'all') {
      baseList = filteredCatalog.todosItems;
    } else if (activeCategory === 'salvos') {
      baseList = filteredCatalog.savedItems;
    } else {
      baseList = filteredCatalog.byCategory[activeCategory];
    }

    if (Object.keys(prefetchedMetadataById).length === 0) {
      return baseList;
    }

    let enrichedAny = false;
    const enriched = baseList.map((item) => {
      const meta = prefetchedMetadataById[item.id];
      if (!meta?.durationSeconds || (item.durationSeconds && item.durationSeconds > 0)) {
        return item;
      }
      enrichedAny = true;
      return {
        ...item,
        durationSeconds: meta.durationSeconds,
        durationLabel: item.durationLabel ?? formatPrefetchedDurationLabel(meta.durationSeconds),
      };
    });
    return enrichedAny ? enriched : baseList;
  }, [activeCategory, filteredCatalog, prefetchedMetadataById]);

  visibleShortsRef.current = visibleShorts;

  const commentCountsById = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const [videoId, list] of Object.entries(social.commentsByVideoId)) {
      if (list && list.length > 0) counts[videoId] = list.length;
    }
    return counts;
  }, [social.commentsByVideoId]);

  const savedItemsList = useMemo(() => {
    const out: ChristianShort[] = [];
    const lookup = new Map<string, ChristianShort>();
    for (const item of allShorts) {
      lookup.set(item.id, item);
    }
    for (const id of savedIds) {
      const item = savedShortsById[id] ?? lookup.get(id);
      if (item) out.push(item);
    }
    return out;
  }, [savedIds, savedShortsById, allShorts]);

  const followingFeedItems = useMemo(() => {
    if (social.followedKeysSet.size === 0) return [];
    const seen = new Set<string>();
    const combined: ChristianShort[] = [];
    const pushIfFollowed = (item: ChristianShort) => {
      if (seen.has(item.id)) return;
      if (!social.followedKeysSet.has(getChannelKey(item))) return;
      seen.add(item.id);
      combined.push(item);
    };
    for (const item of allShorts) pushIfFollowed(item);
    for (const item of savedItemsList) pushIfFollowed(item);
    for (const item of social.watchHistory) pushIfFollowed(item);
    return combined;
  }, [social.followedKeysSet, allShorts, savedItemsList, social.watchHistory]);

  const suggestedChannels = useMemo(() => {
    const seenKeys = new Set<string>();
    const list: ChristianShort[] = [];
    for (const item of allShorts) {
      const key = getChannelKey(item);
      if (seenKeys.has(key) || social.followedKeysSet.has(key)) continue;
      seenKeys.add(key);
      list.push(item);
      if (list.length >= 6) break;
    }
    return list;
  }, [allShorts, social.followedKeysSet]);

  const stageItems = feedTab === 'following' ? followingFeedItems : visibleShorts;
  stageItemsRef.current = stageItems;

  const loadMoreShorts = useCallback(async () => {
    if (isLoadingMoreRef.current || loading || isRefreshing || activeCategory === 'salvos') {
      return;
    }

    const trimmedQuery = submittedSearchQuery.trim();
    const currentRemoteSearch = remoteSearchShortsRef.current;
    const isLiveSearch =
      trimmedQuery.length >= 2 &&
      currentRemoteSearch !== null &&
      remoteSearchQueryRef.current === trimmedQuery;
    const categoryHasMore = hasMoreByCategory[activeCategory] ?? true;
    if (isLiveSearch && (!searchHasMore || !searchCursor)) {
      return;
    }
    if (!isLiveSearch && !categoryHasMore && visibleShortsRef.current.length > 0) {
      return;
    }

    isLoadingMoreRef.current = true;
    setIsLoadingMore(true);

    try {
      let data: ShortsApiResponse | null = null;
      const nativeApp = isNativeCapacitorApp();
      const categoryCursor = categoryCursorsRef.current[activeCategory] ?? null;
      const { seed, randomOffset } = createFeedRequestSeed();

      const combinedExclude = Array.from(
        new Set([
          ...seenIdsRef.current.slice(0, 14000),
          ...(isLiveSearch
            ? (currentRemoteSearch ?? []).map((i) => i.id)
            : allShortsRef.current.map((i) => i.id)),
        ])
      ).slice(0, 16000);
      const excludeTitles = seenTitleKeysRef.current.slice(0, 10000);
      const categoryExcludeIds = combinedExclude;

      if (!nativeApp || API_BASE_URL.length > 0) {
        const cursorToUse = isLiveSearch ? searchCursor : categoryCursor;

        try {
          const res = await fetch(`${API_BASE_URL}/api/shorts/more`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              category: activeCategory,
              cursor: cursorToUse || undefined,
              q: isLiveSearch ? trimmedQuery : undefined,
              exclude: categoryExcludeIds,
              excludeTitles,
              seed,
              random_offset: randomOffset,
            }),
            signal: AbortSignal.timeout(18000),
          });
          const contentType = res.headers.get('content-type') || '';
          if (res.ok && contentType.includes('application/json')) {
            data = (await res.json()) as ShortsApiResponse;
          }

          if (
            !isLiveSearch &&
            activeCategory !== 'all' &&
            visibleShortsRef.current.length === 0 &&
            (!data || data.items.length === 0)
          ) {
            const fallbackRes = await fetch(`${API_BASE_URL}/api/shorts`, {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
              },
              body: JSON.stringify({
                category: activeCategory,
                refresh: true,
                exclude: categoryExcludeIds,
                excludeTitles,
                seed,
                random_offset: randomOffset,
              }),
              signal: AbortSignal.timeout(15000),
            });
            const fbType = fallbackRes.headers.get('content-type') || '';
            if (fallbackRes.ok && fbType.includes('application/json')) {
              const fbData = (await fallbackRes.json()) as ShortsApiResponse;
              if (fbData.items.length > 0) {
                data = fbData;
              }
            }
          }
        } catch (fetchErr) {
          if (!nativeApp) throw fetchErr;
        }
      }

      if (!data && nativeApp && !isLiveSearch) {
        const pageNum = Number(categoryCursor || '1');
        if (Number.isFinite(pageNum) && pageNum > 0) {
          data = await fetchShortsOnNativeDevice(
            false,
            pageNum,
            categoryExcludeIds,
            seed,
            randomOffset,
            activeCategory,
            excludeTitles
          );
        }
      }

      if (!data) {
        if (!isLiveSearch && networkRetryCountRef.current < 3) {
          networkRetryCountRef.current += 1;
          const delayMs = 1500 * networkRetryCountRef.current;
          if (paginationRetryTimerRef.current !== null) {
            window.clearTimeout(paginationRetryTimerRef.current);
          }
          paginationRetryTimerRef.current = window.setTimeout(() => {
            paginationRetryTimerRef.current = null;
            setPaginationRetryTick((t) => t + 1);
          }, delayMs);
        }
        return;
      }
      networkRetryCountRef.current = 0;

      if (isLiveSearch) {
        const seenIdSet = seenIdsSetRef.current;
        const seenTitleSet = seenTitleKeysSetRef.current;
        const existing = new Set((remoteSearchShortsRef.current ?? []).map((i) => i.id));
        const unseenIncoming = data.items.filter(
          (i) =>
            !existing.has(i.id) &&
            !seenIdSet.has(i.id) &&
            !getItemTitleKeys(i.title, i.category).some((k) => seenTitleSet.has(k))
        );
        const freshCount = unseenIncoming.length;
        setRemoteSearchShorts((prev) => {
          const base = prev ?? [];
          const baseIds = new Set(base.map((i) => i.id));
          const fresh = unseenIncoming.filter((i) => !baseIds.has(i.id));
          return fresh.length > 0 ? [...base, ...fresh] : base;
        });
        setSearchCursor(data.nextCursor ?? null);
        const nextSearchHasMore = Boolean(data.hasMore && data.nextCursor);
        setSearchHasMore(nextSearchHasMore);
        if (freshCount === 0 && nextSearchHasMore && emptyRetryCountRef.current < 2) {
          emptyRetryCountRef.current += 1;
          setPaginationRetryTick((t) => t + 1);
        } else {
          emptyRetryCountRef.current = 0;
        }
      } else {
        const playableIncoming = data.items.filter(isCurrentDayPlayableItem);
        rememberCompliantItems(playableIncoming);
        const seenSet = seenIdsSetRef.current;
        const seenTitleSet = seenTitleKeysSetRef.current;
        const existingAll = new Set(allShortsRef.current.map((i) => i.id));
        const freshCount = playableIncoming.filter(
          (i) =>
            !existingAll.has(i.id) &&
            !isItemRetired(i, seenSet, EMPTY_ID_SET, seenTitleSet)
        ).length;
        const currentVisible = visibleShortsRef.current;
        const currentIdx = activeIndexRef.current;
        const activeId = currentVisible[currentIdx]?.id;
        const applyBatchAppend = () => {
          setAllShorts((prev) => {
            const existing = new Set(prev.map((i) => i.id));
            const activeItem = activeId ? prev.find((i) => i.id === activeId) : undefined;
            const pinnedItem = pinnedVideoIdRef.current
              ? prev.find((i) => i.id === pinnedVideoIdRef.current) ?? pinnedVideoItemRef.current
              : undefined;
            const headList: ChristianShort[] = [];
            if (pinnedItem) headList.push(pinnedItem);
            if (activeItem && activeItem.id !== pinnedItem?.id) headList.push(activeItem);
            const anchorIdx = activeId ? prev.findIndex((i) => i.id === activeId) : -1;
            // In specific category views, keep unseen items from other categories before anchorIdx intact
            const tail =
              anchorIdx >= 0
                ? activeCategory === 'all'
                  ? prev.slice(anchorIdx + 1)
                  : [
                      ...prev.slice(anchorIdx + 1),
                      ...prev.slice(0, anchorIdx).filter((i) => i.category !== activeCategory),
                    ]
                : prev;

            const headIds = new Set(headList.map((i) => i.id));
            const headTitles = new Set(
              headList.flatMap((i) => getItemTitleKeys(i.title, i.category))
            );

            const filteredIncoming = playableIncoming.filter(
              (i) =>
                !existing.has(i.id) &&
                !headIds.has(i.id) &&
                !isItemRetired(i, seenSet, EMPTY_ID_SET, seenTitleSet) &&
                !getItemTitleKeys(i.title, i.category).some((k) => headTitles.has(k))
            );
            const filteredTail = tail.filter(
              (i) =>
                isCurrentDayPlayableItem(i) &&
                !headIds.has(i.id) &&
                !isItemRetired(i, seenSet, EMPTY_ID_SET, seenTitleSet) &&
                !getItemTitleKeys(i.title, i.category).some((k) => headTitles.has(k))
            );

            const tailUnseenCombined = filterFreshUnseenItems(
              [...filteredIncoming, ...filteredTail],
              seenIdsRef.current,
              EMPTY_ID_LIST,
              seenTitleKeysRef.current
            );
            const nextAll = [
              ...headList,
              ...buildFreshnessTieredFeed(tailUnseenCombined, true),
            ];
            allShortsRef.current = nextAll;
            writeCachedFeedSnapshot(
              nextAll,
              seenIdsSetRef.current,
              EMPTY_ID_SET,
              seenTitleKeysSetRef.current
            );
            return nextAll;
          });
          categoryCursorsRef.current[activeCategory] = data.nextCursor ?? null;
          const nextHasMore =
            activeCategory === 'escola_sabatina' &&
            visibleShortsRef.current.length > 0 &&
            freshCount === 0 &&
            emptyRetryCountRef.current >= 4
              ? false
              : Boolean(data.hasMore);
          setHasMoreByCategory((prev) => ({
            ...prev,
            [activeCategory]: nextHasMore,
          }));
          if (freshCount === 0 && nextHasMore && emptyRetryCountRef.current < 5) {
            emptyRetryCountRef.current += 1;
            if (paginationRetryTimerRef.current !== null) {
              window.clearTimeout(paginationRetryTimerRef.current);
            }
            paginationRetryTimerRef.current = window.setTimeout(() => {
              paginationRetryTimerRef.current = null;
              setPaginationRetryTick((t) => t + 1);
            }, 900);
          } else {
            emptyRetryCountRef.current = 0;
          }
        };

        if (currentVisible.length > 0) {
          startTransition(applyBatchAppend);
        } else {
          applyBatchAppend();
        }
      }
    } catch {
      if (!isLiveSearch && networkRetryCountRef.current < 3) {
        networkRetryCountRef.current += 1;
        const delayMs = 1500 * networkRetryCountRef.current;
        if (paginationRetryTimerRef.current !== null) {
          window.clearTimeout(paginationRetryTimerRef.current);
        }
        paginationRetryTimerRef.current = window.setTimeout(() => {
          paginationRetryTimerRef.current = null;
          setPaginationRetryTick((t) => t + 1);
        }, delayMs);
      }
    } finally {
      isLoadingMoreRef.current = false;
      setIsLoadingMore(false);
    }
  }, [
    loading,
    isRefreshing,
    activeCategory,
    submittedSearchQuery,
    searchHasMore,
    searchCursor,
    hasMoreByCategory,
    rememberCompliantItems,
  ]);

  const unseenStockSummary = useMemo(() => {
    const seenSet = seenIdsSetRef.current;
    let unseenCount = 0;
    const perAllCat: Record<ContentCategory, number> = {
      pregacoes: 0,
      shorts: 0,
      escola_sabatina: 0,
      louvores: 0,
      testemunhos: 0,
      feliz7play: 0,
    };

    for (const item of visibleShorts) {
      if (!seenSet.has(item.id)) {
        unseenCount += 1;
      }
    }

    for (const item of allShorts) {
      if (!seenSet.has(item.id) && isCurrentDayPlayableItem(item)) {
        perAllCat[item.category] += 1;
      }
    }

    let minMainUnseen = Infinity;
    const emptyCategories: ContentCategory[] = [];
    for (const cat of ALL_CONTENT_CATEGORIES) {
      const catFloor = cat === 'escola_sabatina' ? 6 : 8;
      if (perAllCat[cat] < catFloor) {
        emptyCategories.push(cat);
      }
      if (activeCategory === 'all' && MAIN_ALL_CATEGORIES.includes(cat)) {
        if (perAllCat[cat] < minMainUnseen) {
          minMainUnseen = perAllCat[cat];
        }
      }
    }
    emptyCategories.sort((a, b) => perAllCat[a] - perAllCat[b]);

    return { unseenCount, minMainUnseen, emptyCategories };
  }, [visibleShorts, allShorts, activeCategory]);

  const missingCatTopUpInFlightRef = useRef<Set<ContentCategory>>(new Set());

  useEffect(() => {
    return () => {
      if (paginationRetryTimerRef.current !== null) {
        window.clearTimeout(paginationRetryTimerRef.current);
        paginationRetryTimerRef.current = null;
      }
      if (warmupTimerRef.current !== null) {
        window.clearTimeout(warmupTimerRef.current);
        warmupTimerRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    return () => {
      if (paginationRetryTimerRef.current !== null) {
        window.clearTimeout(paginationRetryTimerRef.current);
        paginationRetryTimerRef.current = null;
      }
      if (warmupTimerRef.current !== null) {
        window.clearTimeout(warmupTimerRef.current);
        warmupTimerRef.current = null;
      }
    };
  }, []);

  // Automatically load more videos from YouTube as unseen videos run low or the user approaches the end of any feed,
  // and fetch a fresh YouTube batch once whenever switching into a specific category or when any category hits 0.
  useEffect(() => {
    if (loading || isRefreshing || isCatalogFetchInFlightRef.current || activeCategory === 'salvos') return;
    if (trimmedSubmittedSearch.length >= 2) return;
    const isDailySabbathSettled =
      activeCategory === 'escola_sabatina' &&
      hasMoreByCategory.escola_sabatina === false &&
      visibleShorts.length > 0;
    const unseenCount = unseenStockSummary.unseenCount;
    const needsCategoryWarmup =
      !trimmedSubmittedSearch &&
      activeCategory !== 'all' &&
      !fetchedCategoryBatchRef.current.has(activeCategory);
    const needsAllDiversification =
      !trimmedSubmittedSearch &&
      activeCategory === 'all' &&
      unseenStockSummary.minMainUnseen < 12 &&
      allBalanceRetryCountRef.current < 3;
    const criticalLowStock =
      !trimmedSubmittedSearch &&
      !isDailySabbathSettled &&
      (unseenCount < 10 || needsAllDiversification);

    if (
      visibleShorts.length === 0 ||
      criticalLowStock ||
      (!isDailySabbathSettled && activeIndex >= visibleShorts.length - 6)
    ) {
      if (needsCategoryWarmup) {
        fetchedCategoryBatchRef.current.add(activeCategory);
      }
      if (needsAllDiversification) {
        allBalanceRetryCountRef.current += 1;
      }
      loadMoreShorts();
      return;
    }

    // When switching to a category that already has plenty of fresh unseen videos,
    // wait until the new video starts cleanly before running background batch warmup.
    // Keep the timer in a ref so rapid swiping does not keep canceling and starving background loading.
    if (needsCategoryWarmup || (!trimmedSubmittedSearch && !isDailySabbathSettled && unseenCount < 25)) {
      if (warmupTimerRef.current === null) {
        const scheduledCat = activeCategory;
        const scheduledNeedsWarmup = needsCategoryWarmup;
        warmupTimerRef.current = window.setTimeout(() => {
          warmupTimerRef.current = null;
          if (scheduledNeedsWarmup && activeCategoryRef.current === scheduledCat) {
            fetchedCategoryBatchRef.current.add(scheduledCat);
          }
          loadMoreShorts();
        }, 1200);
      }
    }
  }, [
    activeIndex,
    visibleShorts.length,
    unseenStockSummary,
    activeCategory,
    trimmedSubmittedSearch,
    loading,
    isRefreshing,
    paginationRetryTick,
    loadMoreShorts,
  ]);

  // Proactively top up ONE genuinely low category at a time so background fetches never choke playback or YouTube
  useEffect(() => {
    if (
      loading ||
      isRefreshing ||
      isCatalogFetchInFlightRef.current ||
      isLoadingMoreRef.current ||
      trimmedSubmittedSearch.length >= 2
    ) {
      return;
    }
    if (missingCatTopUpInFlightRef.current.size > 0) return;
    const targets = unseenStockSummary.emptyCategories.filter(
      (cat) => !missingCatTopUpInFlightRef.current.has(cat)
    );
    if (targets.length === 0) return;

    const nativeApp = isNativeCapacitorApp();

    for (const cat of targets.slice(0, 1)) {
      missingCatTopUpInFlightRef.current.add(cat);
      const { seed, randomOffset } = createFeedRequestSeed();
      const catCursor = categoryCursorsRef.current[cat] ?? undefined;
      const excludeIds = Array.from(
        new Set([
          ...seenIdsRef.current.slice(0, 14000),
          ...allShortsRef.current.map((i) => i.id),
        ])
      ).slice(0, 16000);
      const excludeTitles = seenTitleKeysRef.current.slice(0, 10000);
      let hadAdditions = false;

      const fetchTopUp = async (): Promise<ShortsApiResponse | null> => {
        if (!nativeApp || API_BASE_URL.length > 0) {
          try {
            const res = await fetch(`${API_BASE_URL}/api/shorts/more`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                category: cat,
                cursor: catCursor,
                exclude: excludeIds,
                excludeTitles,
                seed,
                random_offset: randomOffset,
              }),
              signal: AbortSignal.timeout(15000),
            });
            if (res.ok) {
              const json = (await res.json()) as ShortsApiResponse;
              if (json.items && json.items.length > 0) return json;
            }
          } catch {
            // Fall through to native device fetcher when running inside APK
          }
        }
        if (nativeApp) {
          const parsedPage = Number(catCursor || '1');
          const nextNativePage = Number.isFinite(parsedPage) && parsedPage > 0 ? parsedPage : 1;
          return fetchShortsOnNativeDevice(
            false,
            nextNativePage,
            excludeIds,
            seed,
            randomOffset,
            cat,
            excludeTitles
          );
        }
        return null;
      };

      void fetchTopUp()
        .then((data) => {
          if (!data) return;
          if (data.nextCursor !== undefined) {
            categoryCursorsRef.current[cat] = data.nextCursor ?? null;
          }
          if (!data.items || data.items.length === 0) return;
          const freshUnseen = filterFreshUnseenItems(
            data.items.filter(isCurrentDayPlayableItem),
            seenIdsRef.current,
            EMPTY_ID_LIST,
            seenTitleKeysRef.current
          );
          if (freshUnseen.length === 0) return;
          hadAdditions = true;
          startTransition(() => {
            setAllShorts((prev) => {
              const existingIds = new Set(prev.map((i) => i.id));
              const existingTitles = new Set(
                prev.flatMap((i) => getItemTitleKeys(i.title, i.category))
              );
              const additions = freshUnseen.filter(
                (item) =>
                  !existingIds.has(item.id) &&
                  !getItemTitleKeys(item.title, item.category).some((k) => existingTitles.has(k))
              );
              if (additions.length === 0) return prev;
              const currentActiveId = visibleShortsRef.current[activeIndexRef.current]?.id;
              const anchorPos = currentActiveId ? prev.findIndex((i) => i.id === currentActiveId) : -1;
              const keepHeadEnd = anchorPos >= 0 ? Math.min(prev.length, anchorPos + 3) : 0;
              const prefix = prev.slice(0, keepHeadEnd);
              const tail = prev.slice(keepHeadEnd);
              // Splice additions evenly into upcoming tail without triggering a jarring full-catalog reshuffle
              const mergedTail: ChristianShort[] = [...tail];
              const step = Math.max(3, Math.floor(Math.max(tail.length, 6) / Math.max(additions.length, 1)));
              additions.forEach((addItem, idx) => {
                const insertAt = Math.min(mergedTail.length, (idx + 1) * step + idx);
                mergedTail.splice(insertAt, 0, addItem);
              });
              const next = [...prefix, ...mergedTail];
              allShortsRef.current = next;
              writeCachedFeedSnapshot(
                next,
                seenIdsSetRef.current,
                EMPTY_ID_SET,
                seenTitleKeysSetRef.current
              );
              return next;
            });
          });
        })
        .catch(() => {})
        .finally(() => {
          window.setTimeout(() => {
            missingCatTopUpInFlightRef.current.delete(cat);
          }, hadAdditions ? 30_000 : 180_000);
        });
    }
  }, [loading, isRefreshing, trimmedSubmittedSearch, unseenStockSummary.emptyCategories]);

  const handleSelectCategory = useCallback(
    (cat: ShortCategory) => {
      if (cat === activeCategory && activeIndexRef.current === 0) {
        return;
      }
      const currentIdx = activeIndexRef.current;
      const displayedSoFar = visibleShortsRef.current.slice(0, currentIdx + 1);
      if (displayedSoFar.length > 0 && activeCategory !== 'salvos') {
        markShortsSeenBatch(displayedSoFar);
      }
      if (!trimmedSubmittedSearch && cat !== 'salvos') {
        const seenSet = seenIdsSetRef.current;
        const hasSeenInCatalog = allShortsRef.current.some((item) => seenSet.has(item.id));
        if (hasSeenInCatalog) {
          const remaining = allShortsRef.current.filter((item) => !seenSet.has(item.id));
          const targetHasItems =
            cat === 'all'
              ? remaining.length > 0
              : remaining.some((item) => item.category === cat);
          if (!targetHasItems && compliantBackupRef.current.length > 0) {
            reshuffleUnseenFeed(cat);
          } else {
            allShortsRef.current = remaining;
            setAllShorts(remaining);
            writeCachedFeedSnapshot(
              remaining,
              seenSet,
              EMPTY_ID_SET,
              seenTitleKeysSetRef.current
            );
          }
        }
      }
      emptyRetryCountRef.current = 0;
      networkRetryCountRef.current = 0;
      allBalanceRetryCountRef.current = 0;
      setActiveCategory(cat);
      setActiveIndex(0);
      if (feedRef.current) {
        feedRef.current.scrollTo({ top: 0, behavior: 'auto' });
      }
    },
    [activeCategory, trimmedSubmittedSearch, markShortsSeenBatch, reshuffleUnseenFeed]
  );

  const categoryNavigation = useMemo(() => {
    const sequence =
      trimmedSubmittedSearch.length >= 2
        ? MOBILE_FILTERS.filter((f) => f.id !== 'salvos')
        : MOBILE_FILTERS;
    const currentIdx = sequence.findIndex((item) => item.id === activeCategory);
    const resolvedIdx = currentIdx >= 0 ? currentIdx : 0;
    const prevItem = resolvedIdx > 0 ? sequence[resolvedIdx - 1] : null;
    const nextItem = resolvedIdx < sequence.length - 1 ? sequence[resolvedIdx + 1] : null;
    return {
      sequence,
      currentIdx: resolvedIdx,
      prevItem,
      nextItem,
    };
  }, [activeCategory, trimmedSubmittedSearch]);

  const handleStepCategory = useCallback(
    (direction: -1 | 1) => {
      const target =
        direction === -1 ? categoryNavigation.prevItem : categoryNavigation.nextItem;
      if (!target) return;
      handleSelectCategory(target.id);
    },
    [categoryNavigation.prevItem, categoryNavigation.nextItem, handleSelectCategory]
  );

  const syncMobileFilterIndicator = useCallback((animate: boolean) => {
    const indicatorEl = mobileFilterIndicatorRef.current;
    const activeTab = mobileFilterTabRefs.current[activeCategory];
    if (!indicatorEl) return;
    if (!activeTab) {
      indicatorEl.style.opacity = '0';
      return;
    }
    const left = activeTab.offsetLeft + 8;
    const width = Math.max(8, activeTab.offsetWidth - 16);
    if (!animate || !hasMeasuredMobileTabRef.current) {
      indicatorEl.style.transition = 'none';
    } else {
      indicatorEl.style.transition =
        'transform 190ms cubic-bezier(0.22, 1, 0.36, 1), opacity 130ms ease';
    }
    indicatorEl.style.opacity = '1';
    indicatorEl.style.transform = `translate3d(${left}px, 0, 0) scaleX(${width})`;
    if (!hasMeasuredMobileTabRef.current) {
      hasMeasuredMobileTabRef.current = true;
      window.requestAnimationFrame(() => {
        if (mobileFilterIndicatorRef.current) {
          mobileFilterIndicatorRef.current.style.transition =
            'transform 190ms cubic-bezier(0.22, 1, 0.36, 1), opacity 130ms ease';
        }
      });
    }
  }, [activeCategory]);

  useLayoutEffect(() => {
    syncMobileFilterIndicator(true);
    const stripEl = mobileFilterStripRef.current;
    const tabEl = mobileFilterTabRefs.current[activeCategory];
    if (!stripEl || !tabEl) return;
    const rafId = window.requestAnimationFrame(() => {
      const targetLeft = Math.max(
        0,
        tabEl.offsetLeft - (stripEl.clientWidth - tabEl.offsetWidth) / 2
      );
      stripEl.scrollTo({ left: targetLeft, behavior: 'smooth' });
    });
    return () => window.cancelAnimationFrame(rafId);
  }, [activeCategory, syncMobileFilterIndicator]);

  useLayoutEffect(() => {
    const onResize = () => syncMobileFilterIndicator(false);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [syncMobileFilterIndicator]);

  // Pre-warm and decode the #1 cover image of adjacent categories so switching tabs or swiping sideways reveals instantly
  useEffect(() => {
    if (loading || trimmedSubmittedSearch.length >= 2 || typeof Image === 'undefined') return;
    const timer = window.setTimeout(() => {
      const getFirstForCat = (catId: ShortCategory | undefined): ChristianShort | undefined => {
        if (!catId) return undefined;
        if (catId === 'all') return filteredCatalog.todosItems[0];
        if (catId === 'salvos') return filteredCatalog.savedItems[0];
        return filteredCatalog.byCategory[catId][0];
      };
      const adjacentFirsts = [
        getFirstForCat(categoryNavigation.prevItem?.id),
        getFirstForCat(categoryNavigation.nextItem?.id),
      ];
      for (const item of adjacentFirsts) {
        if (!item?.thumbnailUrl) continue;
        const img = new Image();
        img.referrerPolicy = 'no-referrer';
        img.src = item.thumbnailUrl;
        img.decode?.().catch(() => {});
      }
    }, 600);
    return () => window.clearTimeout(timer);
  }, [
    loading,
    trimmedSubmittedSearch,
    filteredCatalog,
    categoryNavigation.prevItem?.id,
    categoryNavigation.nextItem?.id,
  ]);

  // Automatically re-prioritize and shuffle unseen videos when returning via browser history (pageshow)
  // or resuming the app/tab at the start of the feed after being away
  useEffect(() => {
    const handlePageShow = (event: PageTransitionEvent) => {
      if (event.persisted && !submittedSearchQuery.trim() && activeCategory !== 'salvos') {
        reshuffleUnseenFeed(activeCategory);
        setActiveIndex(0);
        if (feedRef.current) {
          feedRef.current.scrollTo({ top: 0, behavior: 'auto' });
        }
      }
    };
    const handleVisibilityResume = () => {
      if (document.visibilityState === 'hidden') {
        hiddenAtRef.current = Date.now();
        return;
      }
      const hiddenAt = hiddenAtRef.current;
      hiddenAtRef.current = null;
      if (
        hiddenAt !== null &&
        Date.now() - hiddenAt > 30_000 &&
        !submittedSearchQuery.trim() &&
        activeCategory !== 'salvos'
      ) {
        if (activeIndex === 0) {
          reshuffleUnseenFeed(activeCategory);
        }
        if (!isCatalogFetchInFlightRef.current && !isLoadingMoreRef.current) {
          void loadShorts(false);
        }
      }
    };
    window.addEventListener('pageshow', handlePageShow);
    document.addEventListener('visibilitychange', handleVisibilityResume);
    return () => {
      window.removeEventListener('pageshow', handlePageShow);
      document.removeEventListener('visibilitychange', handleVisibilityResume);
    };
  }, [activeCategory, activeIndex, submittedSearchQuery, reshuffleUnseenFeed, loadShorts]);

  const scrollToIndex = useCallback((targetIdx: number) => {
    const total = visibleShortsRef.current.length;
    if (total === 0) return;
    const clamped = Math.max(0, Math.min(total - 1, targetIdx));
    if (feedRef.current && feedRef.current.scrollTop !== 0) {
      feedRef.current.scrollTop = 0;
    }
    setActiveIndex(clamped);
  }, []);

  const handlePrevShort = useCallback(() => {
    scrollToIndex(activeIndexRef.current - 1);
  }, [scrollToIndex]);

  const handleNextShort = useCallback(() => {
    scrollToIndex(activeIndexRef.current + 1);
  }, [scrollToIndex]);

  // Keyboard navigation (ArrowDown / ArrowUp / J / K)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) {
        return;
      }
      if (shareTarget) return;

      if (e.key === 'ArrowDown' || e.key === 'j' || e.key === 'J') {
        e.preventDefault();
        setAudioUnlocked(true);
        scrollToIndex(activeIndexRef.current + 1);
      } else if (e.key === 'ArrowUp' || e.key === 'k' || e.key === 'K') {
        e.preventDefault();
        setAudioUnlocked(true);
        scrollToIndex(activeIndexRef.current - 1);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [scrollToIndex, shareTarget]);

  const handleToggleSave = useCallback(
    (shortId: string) => {
      const found =
        stageItemsRef.current.find((i) => i.id === shortId) ??
        visibleShortsRef.current.find((i) => i.id === shortId) ??
        allShortsRef.current.find((i) => i.id === shortId) ??
        savedShortsByIdRef.current[shortId];
      const alreadySaved = savedIds.includes(shortId);
      setSavedIds((prev) => {
        const exists = prev.includes(shortId);
        const nextIds = exists ? prev.filter((id) => id !== shortId) : [shortId, ...prev];
        if (!exists && found) {
          setSavedShortsById((prevMap) => {
            const nextMap = { ...prevMap, [shortId]: found };
            writeSavedShortsSnapshot(nextMap, nextIds);
            return nextMap;
          });
        } else if (exists) {
          setSavedShortsById((prevMap) => {
            const nextMap = { ...prevMap };
            delete nextMap[shortId];
            writeSavedShortsSnapshot(nextMap, nextIds);
            return nextMap;
          });
        }
        return nextIds;
      });
      if (!alreadySaved && found) {
        social.recordSaveActivity(found);
      }
    },
    [savedIds, social]
  );

  const handleUnlockAudio = useCallback(() => {
    setAudioUnlocked(true);
  }, []);

  const activeVisibleShortId = visibleShorts[activeIndex]?.id ?? '';

  // Track every reproduced video immediately when landed on, and automatically exclude
  // previously reproduced videos from the active catalog once scrolled past without jarring jumps.
  useEffect(() => {
    const currentVisible = visibleShortsRef.current;
    const activeShort = currentVisible[activeIndex];
    const previousShort = prevActiveShortRef.current;
    if (previousShort && previousShort.id !== activeShort?.id) {
      markShortSeen(previousShort.id, previousShort.title, previousShort.category);
    }
    prevActiveShortRef.current = activeShort;
    if (!activeShort) return;

    markShortSeen(activeShort.id, activeShort.title, activeShort.category);

    // After the slide transition settles, immediately remove all watched items earlier
    // in the queue so previously seen videos never reappear when swiping or switching feeds.
    let pruneTimer: number | null = null;
    if (
      activeNavTab === 'home' &&
      feedTab === 'for_you' &&
      activeIndex >= 1 &&
      activeCategory !== 'salvos'
    ) {
      const keepActiveId = activeShort.id;
      const dropIds = new Set(
        currentVisible
          .slice(0, activeIndex)
          .filter((item) => item.id !== pinnedVideoIdRef.current && item.id !== keepActiveId)
          .map((item) => item.id)
      );
      if (dropIds.size > 0) {
        pruneTimer = window.setTimeout(() => {
          if (trimmedSubmittedSearch) {
            setRemoteSearchShorts((prev) => {
              if (!prev) return prev;
              const next = prev.filter(
                (item) =>
                  !dropIds.has(item.id) &&
                  (item.id === keepActiveId ||
                    item.id === pinnedVideoIdRef.current ||
                    !seenIdsSetRef.current.has(item.id))
              );
              return next.length === prev.length ? prev : next;
            });
          } else {
            setAllShorts((prev) => {
              const next = prev.filter(
                (item) =>
                  !dropIds.has(item.id) &&
                  (item.id === keepActiveId ||
                    item.id === pinnedVideoIdRef.current ||
                    !seenIdsSetRef.current.has(item.id))
              );
              if (next.length === prev.length) return prev;
              allShortsRef.current = next;
              writeCachedFeedSnapshot(
                next,
                seenIdsSetRef.current,
                EMPTY_ID_SET,
                seenTitleKeysSetRef.current
              );
              return next;
            });
          }
          setActiveIndex((cur) => {
            const currentList = visibleShortsRef.current.filter(
              (item) =>
                !dropIds.has(item.id) &&
                (item.id === keepActiveId ||
                  item.id === pinnedVideoIdRef.current ||
                  !seenIdsSetRef.current.has(item.id))
            );
            const resolved = currentList.findIndex((i) => i.id === keepActiveId);
            return resolved >= 0 ? resolved : Math.max(0, Math.min(cur, currentList.length - 1));
          });
        }, 360);
      }
    }

    const flushVisible = () => {
      const idx = activeIndexRef.current;
      const shown = visibleShortsRef.current.slice(0, idx + 1);
      if (shown.length > 0) {
        markShortsSeenBatch(shown);
      }
      flushDeferredStorageWrites();
    };
    const handleVisibilityOrHide = () => {
      if (document.visibilityState === 'hidden') {
        flushVisible();
      }
    };
    const verifiedTimer = window.setTimeout(() => {
      consecutiveUnplayableRef.current = 0;
    }, 7000);

    window.addEventListener('pagehide', flushVisible);
    window.addEventListener('beforeunload', flushVisible);
    document.addEventListener('visibilitychange', handleVisibilityOrHide);
    return () => {
      if (pruneTimer) window.clearTimeout(pruneTimer);
      window.clearTimeout(verifiedTimer);
      window.removeEventListener('pagehide', flushVisible);
      window.removeEventListener('beforeunload', flushVisible);
      document.removeEventListener('visibilitychange', handleVisibilityOrHide);
    };
  }, [
    activeCategory,
    activeIndex,
    activeVisibleShortId,
    markShortSeen,
    markShortsSeenBatch,
    trimmedSubmittedSearch,
  ]);

  const handleRefreshFeed = useCallback(() => {
    const currentIdx = activeIndexRef.current;
    const currentVisible = visibleShortsRef.current;
    const displayedSoFar = currentVisible.slice(0, currentIdx + 1);
    if (displayedSoFar.length > 0) {
      markShortsSeenBatch(displayedSoFar);
    }
    try {
      localStorage.removeItem(FEED_CACHE_STORAGE_KEY);
    } catch {
      // Ignore storage errors
    }
    loadShorts(true);
  }, [markShortsSeenBatch, loadShorts]);

  const handleVideoEnded = useCallback(() => {
    const canLoadMore = hasMoreByCategoryRef.current[activeCategory] ?? true;
    const currentIdx = activeIndexRef.current;
    const currentList = visibleShortsRef.current;
    const total = currentList.length;
    if (currentIdx < total - 1) {
      scrollToIndex(currentIdx + 1);
    } else if (activeCategory === 'salvos') {
      scrollToIndex(0);
    } else if (canLoadMore) {
      loadMoreShorts();
    } else if (total > 0) {
      const watchedUpToEnd = currentList.slice(0, currentIdx + 1);
      markShortsSeenBatch(watchedUpToEnd);
      const dropIds = new Set(watchedUpToEnd.map((i) => i.id));
      if (trimmedSubmittedSearch) {
        setRemoteSearchShorts((prev) => (prev ? prev.filter((i) => !dropIds.has(i.id)) : prev));
      } else {
        setAllShorts((prev) => {
          const next = prev.filter((i) => !dropIds.has(i.id));
          allShortsRef.current = next;
          writeCachedFeedSnapshot(
            next,
            seenIdsSetRef.current,
            EMPTY_ID_SET,
            seenTitleKeysSetRef.current
          );
          return next;
        });
      }
      setActiveIndex(0);
    }
  }, [scrollToIndex, activeCategory, loadMoreShorts, markShortsSeenBatch, trimmedSubmittedSearch]);

  const handleUnplayableVideo = useCallback(
    (videoId: string) => {
      if (!videoId) return;
      if (videoId === pinnedVideoIdRef.current) {
        pinnedVideoIdRef.current = '';
        pinnedVideoItemRef.current = null;
        setPinnedVideoId('');
      }
      const targetItem =
        visibleShortsRef.current.find((i) => i.id === videoId) ??
        allShortsRef.current.find((i) => i.id === videoId);
      markShortSeen(videoId, targetItem?.title, targetItem?.category);

      if (consecutiveUnplayableRef.current >= 4) {
        return;
      }
      consecutiveUnplayableRef.current += 1;

      setRemoteSearchShorts((prev) =>
        prev ? prev.filter((item) => item.id !== videoId) : prev
      );

      const currentAll = allShortsRef.current;
      const nextAll = currentAll.filter((item) => item.id !== videoId);
      if (nextAll.length !== currentAll.length) {
        allShortsRef.current = nextAll;
        setAllShorts(nextAll);
        writeCachedFeedSnapshot(
          nextAll,
          seenIdsSetRef.current,
          EMPTY_ID_SET,
          seenTitleKeysSetRef.current
        );
      }

      const remainingTotal = Math.max(0, visibleShortsRef.current.length - 1);
      if (remainingTotal === 0) {
        if ((hasMoreByCategoryRef.current[activeCategory] ?? true) && activeCategory !== 'salvos') {
          loadMoreShorts();
        }
        return;
      }

      const currentIdx = activeIndexRef.current;
      const clampedNextIdx = Math.min(currentIdx, remainingTotal - 1);
      if (clampedNextIdx !== currentIdx) {
        setActiveIndex(clampedNextIdx);
      }

      if (
        remainingTotal - clampedNextIdx <= 3 &&
        (hasMoreByCategoryRef.current[activeCategory] ?? true) &&
        activeCategory !== 'salvos'
      ) {
        loadMoreShorts();
      }
    },
    [activeCategory, loadMoreShorts, markShortSeen]
  );

  const handleSubmitSearch = useCallback((rawTerm: string) => {
    const clean = rawTerm.trim();
    if (clean.length < 2) return;
    setSearchQuery(clean);
    setSubmittedSearchQuery(clean);
    setSearchViewMode('results');
    setActiveNavTab('discover');
    setSearchSubmitTick((t) => t + 1);
  }, []);

  const handleClearSearch = useCallback(() => {
    const hadSubmitted = trimmedSubmittedSearch.length > 0;
    setSearchQuery('');
    setSubmittedSearchQuery('');
    setSearchViewMode('player');
    setMobileSearchOpen(false);
    if (hadSubmitted && activeCategory !== 'salvos') {
      reshuffleUnseenFeed(activeCategory);
    }
    setActiveIndex(0);
    if (feedRef.current) {
      feedRef.current.scrollTo({ top: 0, behavior: 'auto' });
    }
  }, [trimmedSubmittedSearch, activeCategory, reshuffleUnseenFeed]);

  const handleSelectSearchVideo = useCallback((index: number) => {
    setAudioUnlocked(true);
    setSearchViewMode('player');
    setMobileSearchOpen(false);
    if (feedRef.current && feedRef.current.scrollTop !== 0) {
      feedRef.current.scrollTop = 0;
    }
    setActiveIndex(index);
  }, []);

  const handleToggleAutoAdvance = useCallback(() => {
    setAutoAdvance((prev) => !prev);
  }, []);

  const handleOpenShareModal = useCallback((short: ChristianShort) => {
    setShareTarget(short);
  }, []);

  const handleCloseShareModal = useCallback(() => {
    setShareTarget(null);
  }, []);

  const handleOpenMobileSearch = useCallback(() => {
    setMobileSearchOpen(true);
  }, []);

  const handleCloseMobileSearch = useCallback(() => {
    setMobileSearchOpen(false);
  }, []);

  const handleShowSearchResultsView = useCallback(() => {
    setSearchViewMode('results');
  }, []);

  const handleResetToAllVideos = useCallback(() => {
    handleClearSearch();
    handleSelectCategory('all');
  }, [handleClearSearch, handleSelectCategory]);

  const isCompactLandscape = viewportOrientation.isCompactLandscape;
  const isHorizontalMode =
    isCompactLandscape ||
    (viewportOrientation.isLandscapeViewport && viewportOrientation.isTouchDevice);

  const isSearchActive = trimmedSubmittedSearch.length >= 2;
  const showingSearchResults = isSearchActive && searchViewMode === 'results';
  const useCompactStageHud =
    isCompactLandscape || (isHorizontalMode && isNarrowScreen);
  const stageShowsEmptyContainer =
    loading ||
    (Boolean(error) && visibleShorts.length === 0) ||
    visibleShorts.length === 0;

  const shareTargetRef = useRef<ChristianShort | null>(shareTarget);
  const notifModalOpenRef = useRef<boolean>(notifModalOpen);
  const mobileSearchOpenRef = useRef<boolean>(mobileSearchOpen);
  const isSearchActiveRef = useRef<boolean>(isSearchActive);
  const searchViewModeRef = useRef<'results' | 'player'>(searchViewMode);
  const handleClearSearchRef = useRef(handleClearSearch);
  const handleSelectCategoryRef = useRef(handleSelectCategory);

  shareTargetRef.current = shareTarget;
  notifModalOpenRef.current = notifModalOpen;
  mobileSearchOpenRef.current = mobileSearchOpen;
  isSearchActiveRef.current = isSearchActive;
  searchViewModeRef.current = searchViewMode;
  handleClearSearchRef.current = handleClearSearch;
  handleSelectCategoryRef.current = handleSelectCategory;

  const dismissExitConfirmToast = useCallback(() => {
    exitConfirmDeadlineRef.current = 0;
    if (exitConfirmTimerRef.current) {
      window.clearTimeout(exitConfirmTimerRef.current);
      exitConfirmTimerRef.current = null;
    }
    setExitConfirmVisible(false);
  }, []);

  const activeNavTabRef = useRef<TikTokNavTab>(activeNavTab);
  const commentsTargetRef = useRef<ChristianShort | null>(commentsTarget);
  const channelTargetRef = useRef(channelTarget);
  activeNavTabRef.current = activeNavTab;
  commentsTargetRef.current = commentsTarget;
  channelTargetRef.current = channelTarget;

  const showTiktokToast = useCallback((message: string) => {
    setTiktokToast(message);
    if (tiktokToastTimerRef.current) {
      window.clearTimeout(tiktokToastTimerRef.current);
    }
    tiktokToastTimerRef.current = window.setTimeout(() => {
      setTiktokToast(null);
      tiktokToastTimerRef.current = null;
    }, 2200);
  }, []);

  useEffect(() => {
    return () => {
      if (tiktokToastTimerRef.current) {
        window.clearTimeout(tiktokToastTimerRef.current);
      }
    };
  }, []);

  const handleToggleLike = useCallback(
    (short: ChristianShort) => {
      social.toggleLike(short);
    },
    [social]
  );

  const handleDoubleTapLike = useCallback(
    (short: ChristianShort) => {
      social.likeVideo(short);
    },
    [social]
  );

  const handleToggleRepost = useCallback(
    (short: ChristianShort) => {
      const wasReposted = social.repostedSet.has(short.id);
      social.toggleRepost(short);
      showTiktokToast(wasReposted ? 'Republicação removida' : 'Vídeo republicado no seu perfil');
    },
    [social, showTiktokToast]
  );

  const handleToggleFollow = useCallback(
    (short: ChristianShort) => {
      const wasFollowing = social.isFollowing(short);
      social.toggleFollow(short);
      showTiktokToast(
        wasFollowing ? `Deixou de seguir ${short.channelTitle}` : `Seguindo ${short.channelTitle}`
      );
    },
    [social, showTiktokToast]
  );

  const handleOpenComments = useCallback((short: ChristianShort) => {
    setCommentsTarget(short);
  }, []);

  const handleOpenChannelFromShort = useCallback((short: ChristianShort) => {
    setChannelTarget({
      channelId: short.channelId,
      channelTitle: short.channelTitle,
      avatarUrl: short.thumbnailUrl,
    });
  }, []);

  const handleSearchTag = useCallback(
    (tag: string) => {
      handleSubmitSearch(tag);
    },
    [handleSubmitSearch]
  );

  const handleNotInterested = useCallback(
    (short: ChristianShort) => {
      markShortSeen(short.id, short.title, short.category);
      setAllShorts((prev) => {
        const next = prev.filter((item) => item.id !== short.id);
        allShortsRef.current = next;
        return next;
      });
      setActiveIndex((prev) => Math.max(0, Math.min(prev, Math.max(0, stageItemsRef.current.length - 2))));
      showTiktokToast('Vamos mostrar menos vídeos assim');
    },
    [markShortSeen, showTiktokToast]
  );

  const handleChangePlaybackRate = useCallback(
    (rate: number) => {
      setPlaybackRate(rate);
      showTiktokToast(`Velocidade ${String(rate).replace('.', ',')}x`);
    },
    [showTiktokToast]
  );

  const handleToggleCleanDisplay = useCallback(() => {
    setCleanDisplayMode((prev) => !prev);
  }, []);

  const handleOpenPipFromShare = useCallback(() => {
    if (pipTriggerRef.current) {
      pipTriggerRef.current();
    } else {
      showTiktokToast('Janela flutuante indisponível neste navegador');
    }
  }, [showTiktokToast]);

  const handleJumpToShort = useCallback((short: ChristianShort) => {
    setPinnedVideoId(short.id);
    pinnedVideoIdRef.current = short.id;
    setAllShorts((prev) => {
      const rest = prev.filter((item) => item.id !== short.id);
      const next = [short, ...rest];
      allShortsRef.current = next;
      return next;
    });
    setActiveCategory('all');
    activeCategoryRef.current = 'all';
    setFeedTab('for_you');
    setActiveNavTab('home');
    setSearchViewMode('player');
    setCleanDisplayMode(false);
    setAudioUnlocked(true);
    setActiveIndex(0);
    setChannelTarget(null);
    setCommentsTarget(null);
    if (feedRef.current) {
      feedRef.current.scrollTo({ top: 0, behavior: 'auto' });
    }
  }, []);

  const handleSelectActivityVideo = useCallback(
    (videoId: string) => {
      const found =
        allShortsRef.current.find((i) => i.id === videoId) ??
        savedShortsByIdRef.current[videoId] ??
        social.likedItems.find((i) => i.id === videoId) ??
        social.repostedItems.find((i) => i.id === videoId) ??
        social.watchHistory.find((i) => i.id === videoId);
      if (found) {
        handleJumpToShort(found);
      } else {
        showTiktokToast('Vídeo não está mais no cache local');
      }
    },
    [social.likedItems, social.repostedItems, social.watchHistory, handleJumpToShort, showTiktokToast]
  );

  const handleSelectForYou = useCallback(() => {
    setActiveNavTab('home');
    setFeedTab('for_you');
    setActiveCategory('all');
    activeCategoryRef.current = 'all';
    setActiveIndex(0);
    if (feedRef.current) feedRef.current.scrollTo({ top: 0, behavior: 'auto' });
  }, []);

  const handleSelectFollowing = useCallback(() => {
    setActiveNavTab('home');
    setFeedTab('following');
    setActiveIndex(0);
    if (feedRef.current) feedRef.current.scrollTo({ top: 0, behavior: 'auto' });
  }, []);

  const handleSelectDiscover = useCallback(() => {
    setActiveNavTab('discover');
  }, []);

  const handleSelectSavedTab = useCallback(() => {
    setProfileInitialTab('saved');
    setActiveNavTab('profile');
  }, []);

  const handleSelectInbox = useCallback(() => {
    setActiveNavTab('inbox');
  }, []);

  const handleSelectProfile = useCallback(() => {
    setActiveNavTab('profile');
  }, []);

  const handleSelectBottomNav = useCallback(
    (tab: TikTokNavTab) => {
      if (tab === 'home' && activeNavTab === 'home') {
        handleRefreshFeed();
        return;
      }
      setActiveNavTab(tab);
    },
    [activeNavTab, handleRefreshFeed]
  );

  const handleStepStageByButton = useCallback((delta: -1 | 1) => {
    setAudioUnlocked(true);
    setActiveIndex((prev) =>
      Math.max(0, Math.min(Math.max(0, stageItemsRef.current.length - 1), prev + delta))
    );
  }, []);

  const handleDeviceBack = useCallback((): 'handled' | 'exit' => {
    if (notifModalOpenRef.current) {
      setNotifModalOpen(false);
      return 'handled';
    }
    if (commentsTargetRef.current) {
      setCommentsTarget(null);
      return 'handled';
    }
    if (channelTargetRef.current) {
      setChannelTarget(null);
      return 'handled';
    }
    if (shareTargetRef.current) {
      setShareTarget(null);
      return 'handled';
    }
    if (mobileSearchOpenRef.current) {
      setMobileSearchOpen(false);
      return 'handled';
    }
    if (activeNavTabRef.current !== 'home') {
      setActiveNavTab('home');
      return 'handled';
    }
    if (isSearchActiveRef.current && searchViewModeRef.current === 'results') {
      handleClearSearchRef.current();
      return 'handled';
    }
    if (activeCategoryRef.current !== 'all') {
      handleSelectCategoryRef.current('all');
      return 'handled';
    }

    const now = Date.now();
    if (now > exitConfirmDeadlineRef.current) {
      exitConfirmDeadlineRef.current = now + 2200;
      setExitConfirmVisible(true);
      if (exitConfirmTimerRef.current) {
        window.clearTimeout(exitConfirmTimerRef.current);
      }
      exitConfirmTimerRef.current = window.setTimeout(() => {
        exitConfirmTimerRef.current = null;
        setExitConfirmVisible(false);
      }, 2200);
      return 'handled';
    }

    dismissExitConfirmToast();
    return 'exit';
  }, [dismissExitConfirmToast]);

  const armBrowserBackGuard = useCallback(() => {
    if (typeof window === 'undefined' || isNativeCapacitorApp() || allowBrowserExitRef.current) {
      return;
    }
    try {
      const currentState = window.history.state as { gracaplayTrap?: string } | null;
      if (currentState?.gracaplayTrap === 'guard') {
        return;
      }
      const currentUrl = window.location.href;
      if (currentState?.gracaplayTrap !== 'root') {
        window.history.replaceState({ gracaplayTrap: 'root' }, '', currentUrl);
      }
      window.history.pushState({ gracaplayTrap: 'guard' }, '', currentUrl);
    } catch {
      // Ignore History API restrictions
    }
  }, []);

  useEffect(() => {
    const win = window as unknown as {
      __gracaplayHandleBack?: () => 'handled' | 'exit';
    };
    win.__gracaplayHandleBack = handleDeviceBack;

    if (isNativeCapacitorApp()) {
      return () => {
        if (win.__gracaplayHandleBack === handleDeviceBack) {
          delete win.__gracaplayHandleBack;
        }
        if (exitConfirmTimerRef.current) {
          window.clearTimeout(exitConfirmTimerRef.current);
          exitConfirmTimerRef.current = null;
        }
      };
    }

    armBrowserBackGuard();

    const handleUserActivation = () => {
      armBrowserBackGuard();
    };

    const handlePopState = () => {
      if (allowBrowserExitRef.current) return;
      const outcome = handleDeviceBack();
      if (outcome === 'handled') {
        armBrowserBackGuard();
      } else {
        allowBrowserExitRef.current = true;
        try {
          window.history.back();
        } catch {
          // Ignore
        }
      }
    };

    window.addEventListener('popstate', handlePopState);
    window.addEventListener('pointerdown', handleUserActivation, { passive: true });
    window.addEventListener('touchstart', handleUserActivation, { passive: true });
    window.addEventListener('keydown', handleUserActivation, { passive: true });

    return () => {
      if (win.__gracaplayHandleBack === handleDeviceBack) {
        delete win.__gracaplayHandleBack;
      }
      if (exitConfirmTimerRef.current) {
        window.clearTimeout(exitConfirmTimerRef.current);
        exitConfirmTimerRef.current = null;
      }
      window.removeEventListener('popstate', handlePopState);
      window.removeEventListener('pointerdown', handleUserActivation);
      window.removeEventListener('touchstart', handleUserActivation);
      window.removeEventListener('keydown', handleUserActivation);
    };
  }, [armBrowserBackGuard, handleDeviceBack]);

  useEffect(() => {
    if (
      notifModalOpen ||
      shareTarget ||
      mobileSearchOpen ||
      isSearchActive ||
      activeCategory !== 'all'
    ) {
      dismissExitConfirmToast();
      armBrowserBackGuard();
    }
  }, [
    notifModalOpen,
    shareTarget,
    mobileSearchOpen,
    isSearchActive,
    searchViewMode,
    activeCategory,
    dismissExitConfirmToast,
    armBrowserBackGuard,
  ]);

  const handleVideoPlaybackStarted = useCallback(
    (videoId: string) => {
      playbackSettledVideoIdRef.current = videoId;
      consecutiveUnplayableRef.current = 0;
      const played =
        stageItemsRef.current.find((i) => i.id === videoId) ??
        allShortsRef.current.find((i) => i.id === videoId) ??
        savedShortsByIdRef.current[videoId];
      if (played) {
        social.recordHistory(played);
      }
    },
    [social]
  );

  const handlePrefetchShort = useCallback(
    (short: ChristianShort) => {
      if (short?.id) {
        prefetchYouTubeVideoMetadata(short.id);
      }
    },
    [prefetchYouTubeVideoMetadata]
  );

  // Pre-fetch YouTube IFrame Player video data metadata before the user clicks play or swipes to the next video
  useEffect(() => {
    if (loading || visibleShorts.length === 0) return;

    if (showingSearchResults) {
      const topResult = visibleShorts[0];
      if (topResult?.id) {
        prefetchYouTubeVideoMetadata(topResult.id);
      }
      const imgWarmTimer = window.setTimeout(() => {
        if (typeof Image !== 'undefined') {
          for (const candidate of visibleShorts.slice(0, 3)) {
            if (!candidate.thumbnailUrl) continue;
            const img = new Image();
            img.referrerPolicy = 'no-referrer';
            img.src = candidate.thumbnailUrl;
            img.decode?.().catch(() => {});
          }
        }
      }, 180);
      return () => window.clearTimeout(imgWarmTimer);
    }

    const currentItem = visibleShorts[activeIndex] ?? visibleShorts[0];
    const nextItem =
      visibleShorts[activeIndex + 1] ?? (visibleShorts.length > 1 ? visibleShorts[0] : undefined);
    const targetId = nextItem && nextItem.id !== currentItem?.id ? nextItem.id : currentItem?.id;
    if (!targetId) return;

    const isCurrentPlaying = Boolean(
      currentItem?.id && playbackSettledVideoIdRef.current === currentItem.id
    );
    const delayMs = isCurrentPlaying ? 900 : 1600;
    const timer = window.setTimeout(() => {
      prefetchYouTubeVideoMetadata(targetId);
    }, delayMs);
    return () => window.clearTimeout(timer);
  }, [
    loading,
    showingSearchResults,
    visibleShorts,
    activeIndex,
    prefetchYouTubeVideoMetadata,
  ]);

  useLayoutEffect(() => {
    if (!emptyIsDraggingRef.current && emptyTrackRef.current) {
      emptyTrackRef.current.style.transition = '';
      emptyTrackRef.current.style.transform = 'translate3d(0px, 0, 0)';
    }
  }, [stageShowsEmptyContainer, activeCategory]);

  // Allow horizontal category swipe/wheel/mouse-drag even when the active category has 0 videos (e.g. empty "Salvos")
  useEffect(() => {
    const el = emptyStageRef.current;
    if (!el || !stageShowsEmptyContainer || showingSearchResults || isNativePipMode) {
      emptyIsDraggingRef.current = false;
      emptyDragOffsetRef.current = 0;
      if (emptyTrackRef.current) {
        emptyTrackRef.current.style.transition = '';
      }
      return;
    }

    let startX: number | null = null;
    let startY: number | null = null;
    let lastX = 0;
    let lastTime = 0;
    let vx = 0;
    let axis: 'pending' | 'horizontal' | 'ignored' = 'pending';
    let rawDeltaX = 0;
    let wheelLockUntil = 0;

    let mouseStartX: number | null = null;
    let mouseStartY: number | null = null;
    let mouseLastX = 0;
    let mouseLastTime = 0;
    let mouseVx = 0;
    let mouseAxis: 'pending' | 'horizontal' | 'ignored' = 'pending';

    const syncEmptyDragDom = () => {
      emptyDragRafRef.current = null;
      const offset = emptyDragOffsetRef.current;
      if (emptyTrackRef.current) {
        emptyTrackRef.current.style.transform = `translate3d(${offset}px, 0, 0)`;
      }
    };

    const scheduleEmptyDragSync = () => {
      if (emptyDragRafRef.current !== null) return;
      emptyDragRafRef.current = window.requestAnimationFrame(syncEmptyDragDom);
    };

    const computeOffset = (dx: number) => {
      const hasTarget =
        dx > 0
          ? Boolean(categoryNavigation.prevItem)
          : Boolean(categoryNavigation.nextItem);
      if (!hasTarget) return Math.max(-44, Math.min(44, Math.round(dx * 0.22)));
      return Math.max(-132, Math.min(132, Math.round(dx * 0.56)));
    };

    const onWheel = (e: WheelEvent) => {
      const absX = Math.abs(e.deltaX);
      const absY = Math.abs(e.deltaY);
      if (absX >= 18 && absX > absY * 1.35) {
        e.preventDefault();
        const now = Date.now();
        if (now < wheelLockUntil) return;
        wheelLockUntil = now + 480;
        handleStepCategory(e.deltaX > 0 ? 1 : -1);
      }
    };

    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length !== 1) return;
      const targetEl = e.target as HTMLElement | null;
      if (targetEl?.closest('button, a')) return;
      const touch = e.touches[0];
      startX = touch.clientX;
      startY = touch.clientY;
      lastX = touch.clientX;
      lastTime = performance.now();
      vx = 0;
      axis = 'pending';
      rawDeltaX = 0;
      emptyDragOffsetRef.current = 0;
      emptyIsDraggingRef.current = true;
      if (emptyTrackRef.current) {
        emptyTrackRef.current.style.transition = 'none';
      }
    };

    const onTouchMove = (e: TouchEvent) => {
      if (startX === null || startY === null || e.touches.length !== 1) return;
      const touch = e.touches[0];
      const now = performance.now();
      const dt = Math.max(1, now - lastTime);
      const instVx = (touch.clientX - lastX) / dt;
      vx = vx * 0.35 + instVx * 0.65;
      lastX = touch.clientX;
      lastTime = now;

      const dx = touch.clientX - startX;
      const dy = touch.clientY - startY;

      if (axis === 'pending') {
        if (Math.abs(dx) > 10 || Math.abs(dy) > 10) {
          axis = Math.abs(dx) > Math.abs(dy) * 1.2 ? 'horizontal' : 'ignored';
        }
      }

      if (axis !== 'horizontal') return;
      if (Math.abs(dx) > 7) e.preventDefault();
      rawDeltaX = dx;
      emptyDragOffsetRef.current = computeOffset(dx);
      scheduleEmptyDragSync();
    };

    const onTouchEnd = () => {
      if (startX === null) return;
      if (emptyDragRafRef.current !== null) {
        window.cancelAnimationFrame(emptyDragRafRef.current);
        emptyDragRafRef.current = null;
      }
      const wasHorizontal = axis === 'horizontal';
      const containerWidth = el.clientWidth || 360;
      const threshold = Math.max(52, Math.min(115, containerWidth * 0.16));

      startX = null;
      startY = null;
      axis = 'pending';
      emptyIsDraggingRef.current = false;
      emptyDragOffsetRef.current = 0;
      if (emptyTrackRef.current) {
        emptyTrackRef.current.style.transition = '';
        emptyTrackRef.current.style.transform = 'translate3d(0px, 0, 0)';
      }

      if (!wasHorizontal) return;
      if (rawDeltaX <= -threshold || (vx < -0.32 && rawDeltaX < -22)) {
        handleStepCategory(1);
      } else if (rawDeltaX >= threshold || (vx > 0.32 && rawDeltaX > 22)) {
        handleStepCategory(-1);
      }
      rawDeltaX = 0;
    };

    const onPointerDown = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse' || e.button !== 0) return;
      const targetEl = e.target as HTMLElement | null;
      if (targetEl?.closest('button, a')) return;
      mouseStartX = e.clientX;
      mouseStartY = e.clientY;
      mouseLastX = e.clientX;
      mouseLastTime = performance.now();
      mouseVx = 0;
      mouseAxis = 'pending';
      rawDeltaX = 0;
    };

    const onPointerMove = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse' || mouseStartX === null || mouseStartY === null) return;
      const dx = e.clientX - mouseStartX;
      const dy = e.clientY - mouseStartY;
      const now = performance.now();
      const dt = Math.max(1, now - mouseLastTime);
      const instVx = (e.clientX - mouseLastX) / dt;
      mouseVx = mouseVx * 0.35 + instVx * 0.65;
      mouseLastX = e.clientX;
      mouseLastTime = now;

      if (mouseAxis === 'pending') {
        if (Math.abs(dx) > 12 || Math.abs(dy) > 12) {
          if (Math.abs(dx) > Math.abs(dy) * 1.35) {
            mouseAxis = 'horizontal';
            emptyIsDraggingRef.current = true;
            if (emptyTrackRef.current) {
              emptyTrackRef.current.style.transition = 'none';
            }
          } else {
            mouseAxis = 'ignored';
            return;
          }
        }
      }

      if (mouseAxis !== 'horizontal') return;
      rawDeltaX = dx;
      emptyDragOffsetRef.current = computeOffset(dx);
      scheduleEmptyDragSync();
    };

    const onPointerUp = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse' || mouseStartX === null) return;
      if (emptyDragRafRef.current !== null) {
        window.cancelAnimationFrame(emptyDragRafRef.current);
        emptyDragRafRef.current = null;
      }
      const wasHorizontal = mouseAxis === 'horizontal';
      const containerWidth = el.clientWidth || 360;
      const threshold = Math.max(54, Math.min(120, containerWidth * 0.16));

      mouseStartX = null;
      mouseStartY = null;
      mouseAxis = 'pending';

      if (!wasHorizontal) return;
      emptyIsDraggingRef.current = false;
      emptyDragOffsetRef.current = 0;
      if (emptyTrackRef.current) {
        emptyTrackRef.current.style.transition = '';
        emptyTrackRef.current.style.transform = 'translate3d(0px, 0, 0)';
      }

      if (rawDeltaX <= -threshold || (mouseVx < -0.35 && rawDeltaX < -24)) {
        handleStepCategory(1);
      } else if (rawDeltaX >= threshold || (mouseVx > 0.35 && rawDeltaX > 24)) {
        handleStepCategory(-1);
      }
      rawDeltaX = 0;
    };

    el.addEventListener('wheel', onWheel, { passive: false });
    el.addEventListener('touchstart', onTouchStart, { passive: true });
    el.addEventListener('touchmove', onTouchMove, { passive: false });
    el.addEventListener('touchend', onTouchEnd, { passive: true });
    el.addEventListener('touchcancel', onTouchEnd, { passive: true });
    el.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerUp);

    return () => {
      if (emptyDragRafRef.current !== null) {
        window.cancelAnimationFrame(emptyDragRafRef.current);
        emptyDragRafRef.current = null;
      }
      el.removeEventListener('wheel', onWheel);
      el.removeEventListener('touchstart', onTouchStart);
      el.removeEventListener('touchmove', onTouchMove);
      el.removeEventListener('touchend', onTouchEnd);
      el.removeEventListener('touchcancel', onTouchEnd);
      el.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerUp);
    };
  }, [
    stageShowsEmptyContainer,
    showingSearchResults,
    isNativePipMode,
    categoryNavigation.prevItem,
    categoryNavigation.nextItem,
    handleStepCategory,
  ]);

  const profileInitial = (social.userProfile.displayName.trim()[0] || 'V').toUpperCase();
  const stageIsFollowingEmpty = feedTab === 'following' && followingFeedItems.length === 0;
  const effectiveStageEmpty =
    feedTab === 'following' ? stageIsFollowingEmpty : stageShowsEmptyContainer;

  return (
    <div
      className={
        isNativePipMode
          ? 'h-[100dvh] w-screen bg-black text-zinc-100 overflow-hidden'
          : 'h-[100dvh] max-h-[100dvh] lg:h-[100dvh] lg:max-h-[100dvh] flex flex-col bg-black text-zinc-100 overflow-hidden w-full max-w-full'
      }
    >
      {!isNativePipMode && !isCompactLandscape && !cleanDisplayMode && (
        <TopBar
          searchQuery={searchQuery}
          onSearchChange={setSearchQuery}
          onSearchSubmit={handleSubmitSearch}
          onClearSearch={handleClearSearch}
          catalogShorts={allShorts}
          apiBaseUrl={API_BASE_URL}
          isSearching={isSearching}
          notificationsEnabled={videoNotifications.isSubscribed}
          profileInitial={profileInitial}
          onGoHome={handleSelectForYou}
          onOpenInbox={handleSelectInbox}
          onOpenProfile={handleSelectProfile}
          onOpenNotifications={() => {
            videoNotifications.clearFeedback();
            setNotifModalOpen(true);
          }}
        />
      )}

      {/* Main TikTok Workspace */}
      <main
        className={
          isNativePipMode
            ? 'fixed inset-0 z-50 bg-black flex items-stretch justify-center overflow-hidden'
            : isCompactLandscape
            ? 'flex-1 min-h-0 overflow-hidden w-full flex items-stretch justify-center'
            : activeNavTab === 'home'
            ? cleanDisplayMode
              ? 'relative flex-1 min-h-0 overflow-hidden w-full flex items-stretch justify-center'
              : 'relative flex-1 min-h-0 overflow-hidden w-full flex items-stretch justify-center pb-[calc(42px+env(safe-area-inset-bottom,0px))] lg:pb-0'
            : 'relative flex-1 min-h-0 overflow-y-auto w-full flex items-stretch justify-center pb-[calc(42px+env(safe-area-inset-bottom,0px))] lg:pb-0'
        }
      >
        {!isNarrowScreen && !isNativePipMode && !isCompactLandscape && !cleanDisplayMode && (
          <ShortsSidebar
            activeNavTab={activeNavTab}
            feedTab={feedTab}
            savedActive={activeNavTab === 'profile' && profileInitialTab === 'saved'}
            followedChannels={social.followedChannels}
            savedCount={savedIds.length}
            notificationsEnabled={videoNotifications.isSubscribed}
            onSelectForYou={handleSelectForYou}
            onSelectFollowing={handleSelectFollowing}
            onSelectDiscover={handleSelectDiscover}
            onSelectSaved={handleSelectSavedTab}
            onSelectInbox={handleSelectInbox}
            onSelectProfile={handleSelectProfile}
            onOpenChannel={(ch) => setChannelTarget(ch)}
            onOpenNotifications={() => {
              videoNotifications.clearFeedback();
              setNotifModalOpen(true);
            }}
          />
        )}

        {activeNavTab === 'discover' && !isNativePipMode ? (
          <div className="flex-1 min-w-0 w-full h-full overflow-y-auto">
            <TikTokDiscoverView
              searchQuery={searchQuery}
              submittedQuery={submittedSearchQuery}
              onSearchChange={setSearchQuery}
              onSearchSubmit={handleSubmitSearch}
              onClearSearch={handleClearSearch}
              catalogShorts={allShorts}
              searchResultShorts={remoteSearchShorts ?? visibleShorts}
              apiBaseUrl={API_BASE_URL}
              isSearching={isSearching}
              isLoadingMore={isLoadingMore}
              hasMore={isSearchActive ? searchHasMore : hasMoreByCategory.all ?? true}
              onLoadMore={loadMoreShorts}
              onSelectVideo={handleJumpToShort}
            />
          </div>
        ) : activeNavTab === 'inbox' && !isNativePipMode ? (
          <div className="flex-1 min-w-0 w-full h-full overflow-y-auto">
            <TikTokInboxView
              notificationsEnabled={videoNotifications.isSubscribed}
              onOpenNotifications={() => {
                videoNotifications.clearFeedback();
                setNotifModalOpen(true);
              }}
              followedChannels={social.followedChannels}
              activityFeed={social.activityFeed}
              onClearActivity={social.clearActivity}
              onOpenChannel={(ch) => setChannelTarget(ch)}
              onSelectActivityVideo={handleSelectActivityVideo}
            />
          </div>
        ) : activeNavTab === 'profile' && !isNativePipMode ? (
          <div className="flex-1 min-w-0 w-full h-full overflow-y-auto">
            <TikTokUserProfileView
              key={profileInitialTab}
              profile={social.userProfile}
              initialTab={profileInitialTab}
              savedItems={savedItemsList}
              repostedItems={social.repostedItems}
              likedItems={social.likedItems}
              watchHistory={social.watchHistory}
              followedChannels={social.followedChannels}
              onUpdateProfile={social.updateProfile}
              onSelectVideo={handleJumpToShort}
              onOpenChannel={(ch) => setChannelTarget(ch)}
              onClearHistory={social.clearHistory}
              onOpenNotifications={() => {
                videoNotifications.clearFeedback();
                setNotifModalOpen(true);
              }}
            />
          </div>
        ) : (
          <section
            aria-label={
              isHorizontalMode
                ? 'Reprodutor horizontal de vídeos cristãos'
                : 'Reprodutor vertical de vídeos cristãos'
            }
            className="relative flex-1 min-w-0 w-full h-full flex flex-col items-stretch justify-center bg-black"
          >
            {/* Mobile ultra-minimalist solid-black top strip ABOVE video (ZERO overlap) */}
            {!isNativePipMode && !isCompactLandscape && !cleanDisplayMode && (
              <div className="lg:hidden shrink-0 w-full pt-[max(env(safe-area-inset-top,0px),2px)] px-2.5 pb-1 bg-black border-b border-white/[0.06] flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => {
                    videoNotifications.clearFeedback();
                    setNotifModalOpen(true);
                  }}
                  aria-label="Notificações"
                  className="w-7 h-7 rounded-full flex items-center justify-center text-zinc-300 hover:text-white active:scale-90 transition-all cursor-pointer"
                >
                  {videoNotifications.isSubscribed ? (
                    <BellRing className="w-4 h-4" aria-hidden="true" />
                  ) : (
                    <Bell className="w-4 h-4" aria-hidden="true" />
                  )}
                </button>

                <div className="flex items-center gap-4">
                  <button
                    type="button"
                    onClick={handleSelectFollowing}
                    className={`relative pb-0.5 text-[12.5px] tracking-tight transition-colors cursor-pointer ${
                      feedTab === 'following'
                        ? 'text-white font-bold'
                        : 'text-zinc-500 font-medium hover:text-zinc-200'
                    }`}
                  >
                    <span>Seguindo</span>
                    {feedTab === 'following' && (
                      <span className="absolute left-1/2 -translate-x-1/2 bottom-0 w-5 h-[2px] rounded-full bg-white" />
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={handleSelectForYou}
                    className={`relative pb-0.5 text-[12.5px] tracking-tight transition-colors cursor-pointer ${
                      feedTab === 'for_you'
                        ? 'text-white font-bold'
                        : 'text-zinc-500 font-medium hover:text-zinc-200'
                    }`}
                  >
                    <span>Para você</span>
                    {feedTab === 'for_you' && (
                      <span className="absolute left-1/2 -translate-x-1/2 bottom-0 w-5 h-[2px] rounded-full bg-white" />
                    )}
                  </button>
                </div>

                <div className="flex items-center gap-0.5">
                  <button
                    type="button"
                    onClick={handleSelectDiscover}
                    aria-label="Pesquisar vídeos"
                    className="w-7 h-7 rounded-full flex items-center justify-center text-zinc-300 hover:text-white active:scale-90 transition-all cursor-pointer"
                  >
                    <Search className="w-4 h-4" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    onClick={handleToggleCleanDisplay}
                    aria-label="Tela cheia"
                    title="Tela cheia"
                    className="w-7 h-7 rounded-full flex items-center justify-center text-zinc-300 hover:text-white active:scale-90 transition-all cursor-pointer"
                  >
                    <Maximize2 className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                </div>
              </div>
            )}

            <div className="relative flex-1 min-h-0 w-full flex items-center justify-center">
              <div className="w-full h-full bg-black overflow-hidden relative">
                {effectiveStageEmpty ? (
                  <div
                    ref={emptyStageRef}
                    className="relative w-full h-full overflow-hidden touch-none select-none"
                  >
                    <div
                      ref={emptyTrackRef}
                      className="w-full h-full will-change-transform transition-transform duration-[150ms] ease-[cubic-bezier(0.22,1,0.36,1)]"
                    >
                      {stageIsFollowingEmpty ? (
                        <div className="w-full h-full flex flex-col items-center justify-center gap-5 px-6 text-center bg-black">
                          <div className="w-16 h-16 rounded-full bg-[#161823] border border-white/10 flex items-center justify-center">
                            <UserPlus className="w-7 h-7 text-white" aria-hidden="true" />
                          </div>
                          <div className="space-y-1.5 max-w-[280px]">
                            <h2 className="text-base font-bold text-white">Siga canais cristãos</h2>
                            <p className="text-xs text-zinc-400">
                              Quando você seguir canais no Para você, os vídeos deles aparecem aqui.
                            </p>
                          </div>
                          {suggestedChannels.length > 0 && (
                            <div className="w-full max-w-[300px] space-y-2.5 text-left">
                              {suggestedChannels.slice(0, 4).map((sample) => (
                                <div
                                  key={getChannelKey(sample)}
                                  className="flex items-center gap-3 p-2 rounded-xl bg-[#121212] border border-white/[0.06]"
                                >
                                  <img
                                    src={sample.thumbnailUrl}
                                    alt={sample.channelTitle}
                                    referrerPolicy="no-referrer"
                                    className="w-10 h-10 rounded-full object-cover shrink-0 border border-white/15"
                                  />
                                  <div className="flex-1 min-w-0">
                                    <p className="text-xs font-bold text-white truncate">
                                      {sample.channelTitle}
                                    </p>
                                    <p className="text-[11px] text-zinc-500 truncate">
                                      {formatHandle(sample.channelTitle)}
                                    </p>
                                  </div>
                                  <button
                                    type="button"
                                    onClick={() => handleToggleFollow(sample)}
                                    className="px-3.5 py-1.5 rounded-md bg-[#FE2C55] hover:bg-[#e5264c] text-xs font-bold text-white shrink-0 active:scale-95 transition-all cursor-pointer"
                                  >
                                    Seguir
                                  </button>
                                </div>
                              ))}
                            </div>
                          )}
                          <button
                            type="button"
                            onClick={handleSelectForYou}
                            className="px-5 py-2 rounded-lg bg-white text-black text-xs font-bold hover:bg-zinc-200 transition-colors cursor-pointer"
                          >
                            Voltar para Para você
                          </button>
                        </div>
                      ) : loading ? (
                        <div className="w-full h-full flex flex-col items-center justify-center gap-3 text-zinc-300 px-6 text-center">
                          <CrossSpinner className="w-7 h-7 text-white" />
                          <p className="text-sm font-medium">
                            Carregando vídeos cristãos selecionados...
                          </p>
                        </div>
                      ) : error && stageItems.length === 0 ? (
                        <div className="w-full h-full flex flex-col items-center justify-center gap-4 text-white px-8 text-center">
                          <AlertCircle className="w-8 h-8 text-amber-400" aria-hidden="true" />
                          <p className="text-sm text-zinc-300">{error}</p>
                          <button
                            type="button"
                            onClick={handleRefreshFeed}
                            className="px-4 py-2.5 rounded-lg bg-[#FE2C55] hover:bg-[#e5264c] text-xs font-bold text-white transition-colors cursor-pointer"
                          >
                            Tentar novamente
                          </button>
                        </div>
                      ) : (
                        <div className="w-full h-full flex flex-col items-center justify-center gap-3 text-zinc-300 px-6 text-center">
                          <CrossSpinner className="w-7 h-7 text-white" />
                          <p className="text-sm font-medium">Buscando novos vídeos...</p>
                        </div>
                      )}
                    </div>
                  </div>
                ) : (
                  <ShortsFeedStage
                    items={stageItems}
                    activeIndex={Math.min(activeIndex, Math.max(0, stageItems.length - 1))}
                    audioUnlocked={audioUnlocked}
                    autoAdvance={autoAdvance}
                    isRefreshing={isRefreshing}
                    isNativePipActive={isNativePipMode}
                    isHorizontalMode={isHorizontalMode}
                    isCompactLandscape={useCompactStageHud}
                    prevCategoryLabel={null}
                    nextCategoryLabel={null}
                    savedSet={savedSet}
                    likedSet={social.likedSet}
                    repostedSet={social.repostedSet}
                    followedKeysSet={social.followedKeysSet}
                    commentCountsById={commentCountsById}
                    playbackRate={playbackRate}
                    cleanDisplayMode={cleanDisplayMode}
                    onEnterCleanDisplay={() => setCleanDisplayMode(true)}
                    onExitCleanDisplay={() => setCleanDisplayMode(false)}
                    feedRef={feedRef}
                    onActiveIndexChange={setActiveIndex}
                    onAudioUnlocked={handleUnlockAudio}
                    onToggleSave={handleToggleSave}
                    onToggleLike={handleToggleLike}
                    onDoubleTapLike={handleDoubleTapLike}
                    onToggleFollow={handleToggleFollow}
                    onOpenComments={handleOpenComments}
                    onOpenChannel={handleOpenChannelFromShort}
                    onSearchTag={handleSearchTag}
                    onShare={handleOpenShareModal}
                    onRefresh={handleRefreshFeed}
                    onEnded={handleVideoEnded}
                    onUnplayableVideo={handleUnplayableVideo}
                    onVideoPlaybackStarted={handleVideoPlaybackStarted}
                    pipTriggerRef={pipTriggerRef}
                  />
                )}
              </div>

              {/* Desktop ultra-minimalist floating Up/Down icon buttons outside video */}
              {!isNativePipMode && !isCompactLandscape && !cleanDisplayMode && !effectiveStageEmpty && (
                <div className="hidden lg:flex flex-col items-center gap-2 shrink-0 pr-2 pl-1">
                  <button
                    type="button"
                    onClick={() => handleStepStageByButton(-1)}
                    disabled={activeIndex <= 0}
                    aria-label="Vídeo anterior"
                    className="w-8 h-8 rounded-full bg-white/[0.06] hover:bg-white/[0.14] disabled:opacity-25 text-zinc-200 flex items-center justify-center transition-all active:scale-90 cursor-pointer disabled:cursor-default"
                  >
                    <ChevronUp className="w-4 h-4" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleStepStageByButton(1)}
                    disabled={activeIndex >= stageItems.length - 1}
                    aria-label="Próximo vídeo"
                    className="w-8 h-8 rounded-full bg-white/[0.06] hover:bg-white/[0.14] disabled:opacity-25 text-zinc-200 flex items-center justify-center transition-all active:scale-90 cursor-pointer disabled:cursor-default"
                  >
                    <ChevronDown className="w-4 h-4" aria-hidden="true" />
                  </button>
                </div>
              )}
            </div>
          </section>
        )}
      </main>

      {!isNativePipMode && !isCompactLandscape && !cleanDisplayMode && (
        <TikTokBottomNav
          activeTab={activeNavTab}
          onSelectTab={handleSelectBottomNav}
          hasInboxDot={social.activityFeed.length > 0}
        />
      )}

      {!isNativePipMode && (
        <>
          <TikTokCommentsSheet
            short={commentsTarget}
            isOpen={Boolean(commentsTarget)}
            comments={commentsTarget ? social.commentsByVideoId[commentsTarget.id] ?? [] : []}
            onClose={() => setCommentsTarget(null)}
            onAddComment={social.addComment}
            onDeleteComment={social.deleteComment}
            onToggleCommentLike={social.toggleCommentLike}
          />

          <TikTokChannelSheet
            channel={channelTarget}
            allShorts={allShorts}
            isFollowing={
              channelTarget
                ? social.followedKeysSet.has(getChannelKey(channelTarget))
                : false
            }
            onToggleFollow={handleToggleFollow}
            onSelectVideo={handleJumpToShort}
            onClose={() => setChannelTarget(null)}
          />

          <Suspense fallback={null}>
            {shareTarget && (
              <ShareModal
                short={shareTarget}
                isOpen={Boolean(shareTarget)}
                onClose={handleCloseShareModal}
                isReposted={social.repostedSet.has(shareTarget.id)}
                onToggleRepost={handleToggleRepost}
                onNotInterested={handleNotInterested}
                playbackRate={playbackRate}
                onChangePlaybackRate={handleChangePlaybackRate}
                cleanDisplayMode={cleanDisplayMode}
                onToggleCleanDisplay={handleToggleCleanDisplay}
                autoAdvance={autoAdvance}
                onToggleAutoAdvance={handleToggleAutoAdvance}
                onOpenSound={handleOpenChannelFromShort}
                onOpenPip={handleOpenPipFromShare}
              />
            )}
            {notifModalOpen && (
              <NotificationSettingsModal
                isOpen={notifModalOpen}
                onClose={() => setNotifModalOpen(false)}
                isSupported={videoNotifications.isSupported}
                supportMode={videoNotifications.supportMode}
                pushChannelStatus={videoNotifications.pushChannelStatus}
                isStandalone={videoNotifications.isStandalone}
                isNativeApp={videoNotifications.isNativeApp}
                isEmbeddedIframe={videoNotifications.isEmbeddedIframe}
                requiresIOSHomeScreen={videoNotifications.requiresIOSHomeScreen}
                permission={videoNotifications.permission}
                isSubscribed={videoNotifications.isSubscribed}
                isBusy={videoNotifications.isBusy}
                categories={videoNotifications.categories}
                statusMessage={videoNotifications.statusMessage}
                errorMessage={videoNotifications.errorMessage}
                onEnable={() => videoNotifications.enableNotifications()}
                onDisable={() => videoNotifications.disableNotifications()}
                onToggleCategory={(cat) => videoNotifications.toggleCategory(cat)}
                onSendTest={() => videoNotifications.sendTestNotification()}
                onOpenSystemSettings={videoNotifications.openSystemSettings}
                isBatteryOptimized={videoNotifications.isBatteryOptimized}
                onRequestBatteryExemption={videoNotifications.requestBatteryExemption}
              />
            )}
          </Suspense>

          {tiktokToast && (
            <div
              role="status"
              aria-live="polite"
              className="gracaplay-toast-enter pointer-events-none fixed bottom-20 lg:bottom-8 left-1/2 -translate-x-1/2 z-50 safe-pb"
            >
              <div className="px-4 py-2 rounded-lg bg-[#161823]/95 backdrop-blur-md border border-white/15 text-xs font-semibold text-white shadow-2xl whitespace-nowrap">
                {tiktokToast}
              </div>
            </div>
          )}

          {exitConfirmVisible && (
            <div
              role="status"
              aria-live="polite"
              className="gracaplay-toast-enter pointer-events-none fixed bottom-20 left-1/2 -translate-x-1/2 z-50 safe-pb"
            >
              <div className="px-4 py-2 rounded-xl bg-zinc-950/95 backdrop-blur-md border border-zinc-700/80 text-xs font-semibold text-white shadow-2xl whitespace-nowrap">
                Toque novamente em Voltar para sair
              </div>
            </div>
          )}

          <OfflineIndicator />
        </>
      )}
    </div>
  );
}

export default App;
