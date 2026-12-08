import { CacheableResponsePlugin } from 'workbox-cacheable-response';
import { clientsClaim } from 'workbox-core';
import { ExpirationPlugin } from 'workbox-expiration';
import { cleanupOutdatedCaches, precacheAndRoute } from 'workbox-precaching';
import { registerRoute } from 'workbox-routing';
import { CacheFirst, StaleWhileRevalidate } from 'workbox-strategies';

interface SwPushEvent extends Event {
  data?: {
    json: () => unknown;
    text: () => string;
  } | null;
  waitUntil: (promise: Promise<unknown>) => void;
}

interface SwNotificationClickEvent extends Event {
  notification: Notification & {
    data?: {
      videoId?: string;
      videoTitle?: string;
      channelTitle?: string;
      category?: string;
      url?: string;
    };
  };
  action: string;
  waitUntil: (promise: Promise<unknown>) => void;
}

interface SwPeriodicSyncEvent extends Event {
  tag: string;
  waitUntil: (promise: Promise<unknown>) => void;
}

interface SwWindowClient {
  url: string;
  focused?: boolean;
  focus: () => Promise<SwWindowClient>;
  navigate?: (url: string) => Promise<SwWindowClient | null>;
  postMessage: (message: unknown) => void;
}

interface SwRegistration {
  showNotification: (
    title: string,
    options?: NotificationOptions & { image?: string; renotify?: boolean }
  ) => Promise<void>;
}

interface SwGlobalScope {
  __WB_MANIFEST?: Array<{ url: string; revision: string | null } | string>;
  location: Location;
  registration: SwRegistration;
  clients: {
    matchAll: (options?: {
      type?: 'window' | 'worker' | 'sharedworker' | 'all';
      includeUncontrolled?: boolean;
    }) => Promise<SwWindowClient[]>;
    openWindow: (url: string) => Promise<SwWindowClient | null>;
  };
  skipWaiting: () => Promise<void>;
  addEventListener: (
    type: string,
    listener: (event: Event) => void
  ) => void;
}

const sw = self as unknown as SwGlobalScope;

const SW_NOTIF_STATE_CACHE = 'gracaplay-notif-state-v1';
const SW_NOTIF_STATE_URL = '/__gracaplay_sw_notif_state__';

void sw.skipWaiting();
clientsClaim();
cleanupOutdatedCaches();
precacheAndRoute((self as unknown as SwGlobalScope).__WB_MANIFEST ?? []);

registerRoute(
  ({ url }) => url.origin === 'https://i.ytimg.com',
  new StaleWhileRevalidate({
    cacheName: 'youtube-thumbnails-cache',
    plugins: [
      new CacheableResponsePlugin({ statuses: [0, 200] }),
      new ExpirationPlugin({
        maxEntries: 120,
        maxAgeSeconds: 60 * 60 * 24 * 7,
      }),
    ],
  })
);

registerRoute(
  ({ url }) => url.origin === 'https://fonts.googleapis.com',
  new CacheFirst({
    cacheName: 'google-fonts-cache',
    plugins: [
      new CacheableResponsePlugin({ statuses: [0, 200] }),
      new ExpirationPlugin({
        maxEntries: 10,
        maxAgeSeconds: 60 * 60 * 24 * 365,
      }),
    ],
  })
);

registerRoute(
  ({ url }) => url.origin === 'https://fonts.gstatic.com',
  new CacheFirst({
    cacheName: 'gstatic-fonts-cache',
    plugins: [
      new CacheableResponsePlugin({ statuses: [0, 200] }),
      new ExpirationPlugin({
        maxEntries: 10,
        maxAgeSeconds: 60 * 60 * 24 * 365,
      }),
    ],
  })
);

interface SwStoredNotifState {
  notifiedIds: string[];
  categories?: string[];
}

async function readSwNotifState(): Promise<SwStoredNotifState> {
  try {
    const cache = await caches.open(SW_NOTIF_STATE_CACHE);
    const res = await cache.match(SW_NOTIF_STATE_URL);
    if (!res) return { notifiedIds: [] };
    const parsed = (await res.json()) as Partial<SwStoredNotifState>;
    return {
      notifiedIds: Array.isArray(parsed.notifiedIds) ? parsed.notifiedIds : [],
      categories: Array.isArray(parsed.categories) ? parsed.categories : undefined,
    };
  } catch {
    return { notifiedIds: [] };
  }
}

async function writeSwNotifState(next: SwStoredNotifState): Promise<void> {
  try {
    const cache = await caches.open(SW_NOTIF_STATE_CACHE);
    await cache.put(
      SW_NOTIF_STATE_URL,
      new Response(JSON.stringify(next), {
        headers: { 'Content-Type': 'application/json' },
      })
    );
  } catch {
    // Ignore storage errors inside SW
  }
}

async function recordNotifiedVideoId(videoId?: string): Promise<void> {
  if (!videoId) return;
  const current = await readSwNotifState();
  const nextIds = [videoId, ...current.notifiedIds.filter((id) => id !== videoId)].slice(
    0,
    250
  );
  await writeSwNotifState({ ...current, notifiedIds: nextIds });
}

sw.addEventListener('message', (rawEvent) => {
  const event = rawEvent as MessageEvent<{
    type?: string;
    categories?: string[];
    knownIds?: string[];
  }>;
  if (event.data?.type === 'GRACAPLAY_SYNC_NOTIF_PREFS') {
    const cats = Array.isArray(event.data.categories) ? event.data.categories : undefined;
    const incomingKnown = Array.isArray(event.data.knownIds)
      ? event.data.knownIds.filter((id): id is string => typeof id === 'string' && id.length > 0)
      : [];
    void readSwNotifState().then((cur) => {
      const mergedIds =
        incomingKnown.length > 0
          ? Array.from(new Set([...incomingKnown, ...cur.notifiedIds])).slice(0, 250)
          : cur.notifiedIds;
      return writeSwNotifState({
        ...cur,
        categories: cats ?? cur.categories,
        notifiedIds: mergedIds,
      });
    });
  }
});

async function showSafeNotification(
  title: string,
  options: NotificationOptions & { image?: string; renotify?: boolean }
): Promise<void> {
  try {
    await sw.registration.showNotification(title, options);
  } catch {
    const fallbackOptions: NotificationOptions = {
      body: options.body,
      icon: options.icon,
      badge: options.badge,
      tag: options.tag,
      data: options.data,
    };
    await sw.registration.showNotification(title, fallbackOptions);
  }
}

function buildSwDeepLinkUrl(
  videoId?: string,
  videoTitle?: string,
  channelTitle?: string,
  category?: string
): string {
  if (!videoId) return '/';
  const params = new URLSearchParams({ v: videoId });
  if (videoTitle) params.set('vt', videoTitle.slice(0, 140));
  if (channelTitle) params.set('vc', channelTitle.slice(0, 80));
  if (category) params.set('vcat', category);
  return `/?${params.toString()}`;
}

sw.addEventListener('push', (rawEvent) => {
  const event = rawEvent as SwPushEvent;
  const handlePush = async () => {
    let data: {
      title?: string;
      body?: string;
      icon?: string;
      badge?: string;
      image?: string;
      tag?: string;
      renotify?: boolean;
      videoId?: string;
      videoTitle?: string;
      channelTitle?: string;
      category?: string;
      url?: string;
    } = {};

    try {
      if (event.data) {
        data = (event.data.json() as typeof data) || {};
      }
    } catch {
      const text = event.data?.text() || '';
      data = {
        title: 'GraçaPlay · Novo vídeo',
        body: text || 'Confira o novo vídeo cristão disponível.',
      };
    }

    const title = data.title || 'GraçaPlay · Novo vídeo';
    const body = data.body || 'Um novo vídeo cristão foi adicionado para você.';
    const targetUrl =
      data.url ||
      buildSwDeepLinkUrl(
        data.videoId,
        data.videoTitle,
        data.channelTitle,
        data.category
      );

    if (data.videoId) {
      await recordNotifiedVideoId(data.videoId);
    }

    const tag = data.tag || `gracaplay-${data.videoId || 'update'}`;
    await showSafeNotification(title, {
      body,
      icon: data.icon || '/pwa-192x192.png',
      badge: data.badge || '/pwa-192x192.png',
      image: data.image,
      tag,
      renotify: data.renotify ?? true,
      data: {
        videoId: data.videoId,
        videoTitle: data.videoTitle,
        channelTitle: data.channelTitle,
        category: data.category,
        url: targetUrl,
      },
    });

    try {
      const openClients = await sw.clients.matchAll({
        type: 'window',
        includeUncontrolled: true,
      });
      for (const client of openClients) {
        client.postMessage({
          type: 'GRACAPLAY_PUSH_RECEIVED',
          tag,
          videoId: data.videoId,
        });
      }
    } catch {
      // Ignore client notification errors
    }
  };

  event.waitUntil(handlePush());
});

sw.addEventListener('notificationclick', (rawEvent) => {
  const event = rawEvent as SwNotificationClickEvent;
  event.notification.close();

  const notifData = event.notification.data;
  const videoId = notifData?.videoId;
  const rawTargetUrl =
    notifData?.url ||
    buildSwDeepLinkUrl(
      videoId,
      notifData?.videoTitle,
      notifData?.channelTitle,
      notifData?.category
    );
  const fullTargetUrl = new URL(rawTargetUrl, sw.location.origin).href;

  const focusOrOpen = async () => {
    const windowClients = await sw.clients.matchAll({
      type: 'window',
      includeUncontrolled: true,
    });

    for (const client of windowClients) {
      try {
        if (client.url.startsWith(sw.location.origin)) {
          await client.focus();
          if (videoId) {
            client.postMessage({
              type: 'GRACAPLAY_OPEN_VIDEO',
              videoId,
              title: notifData?.videoTitle,
              channelTitle: notifData?.channelTitle,
              category: notifData?.category,
            });
          } else if (client.navigate) {
            await client.navigate(fullTargetUrl);
          }
          return;
        }
      } catch {
        // Fallback to opening a new window
      }
    }

    await sw.clients.openWindow(fullTargetUrl);
  };

  event.waitUntil(focusOrOpen());
});

async function checkLatestVideosInBg(): Promise<void> {
  try {
    const state = await readSwNotifState();
    const catQuery =
      state.categories && state.categories.length > 0
        ? `?categories=${encodeURIComponent(state.categories.join(','))}`
        : '';
    const res = await fetch(`/api/push/latest${catQuery}`, {
      cache: 'no-store',
    });
    if (!res.ok) return;
    const json = (await res.json()) as {
      items?: Array<{
        id: string;
        title: string;
        channelTitle?: string;
        category?: string;
        thumbnailUrl?: string;
      }>;
    };
    const items = json.items ?? [];
    const seenSet = new Set(state.notifiedIds);
    const fresh = items.find((item) => item?.id && !seenSet.has(item.id));
    if (!fresh) return;

    await recordNotifiedVideoId(fresh.id);
    await showSafeNotification('Novo vídeo no GraçaPlay', {
      body: fresh.channelTitle
        ? `${fresh.title} — ${fresh.channelTitle}`
        : fresh.title,
      icon: '/pwa-192x192.png',
      badge: '/pwa-192x192.png',
      image: fresh.thumbnailUrl,
      tag: `gracaplay-new-${fresh.id}`,
      renotify: true,
      data: {
        videoId: fresh.id,
        videoTitle: fresh.title,
        channelTitle: fresh.channelTitle,
        category: fresh.category,
        url: buildSwDeepLinkUrl(
          fresh.id,
          fresh.title,
          fresh.channelTitle,
          fresh.category
        ),
      },
    });
  } catch {
    // Non-fatal background sync failure
  }
}

sw.addEventListener('periodicsync', (rawEvent) => {
  const event = rawEvent as SwPeriodicSyncEvent;
  if (event.tag !== 'gracaplay-new-videos') return;
  event.waitUntil(checkLatestVideosInBg());
});

sw.addEventListener('sync', (rawEvent) => {
  const event = rawEvent as SwPeriodicSyncEvent;
  if (event.tag !== 'gracaplay-new-videos') return;
  event.waitUntil(checkLatestVideosInBg());
});

interface SwPushSubscriptionChangeEvent extends Event {
  oldSubscription?: PushSubscription | null;
  newSubscription?: PushSubscription | null;
  waitUntil: (promise: Promise<unknown>) => void;
}

sw.addEventListener('pushsubscriptionchange', (rawEvent) => {
  const event = rawEvent as SwPushSubscriptionChangeEvent;
  const renew = async () => {
    try {
      const regWithPush = sw.registration as SwRegistration & {
        pushManager?: PushManager;
      };
      if (!regWithPush.pushManager) return;

      let sub = event.newSubscription ?? null;
      if (!sub) {
        let appKey = event.oldSubscription?.options?.applicationServerKey ?? null;
        if (!appKey) {
          const keyRes = await fetch('/api/push/public-key', { cache: 'no-store' });
          if (keyRes.ok) {
            const keyJson = (await keyRes.json()) as { publicKey?: string };
            if (keyJson.publicKey) {
              const padding = '='.repeat((4 - (keyJson.publicKey.length % 4)) % 4);
              const base64 = (keyJson.publicKey + padding).replace(/-/g, '+').replace(/_/g, '/');
              const raw = atob(base64);
              const arr = new Uint8Array(raw.length);
              for (let i = 0; i < raw.length; i += 1) arr[i] = raw.charCodeAt(i);
              appKey = arr.buffer;
            }
          }
        }
        if (appKey) {
          sub = await regWithPush.pushManager.subscribe({
            userVisibleOnly: true,
            applicationServerKey: appKey,
          });
        }
      }

      if (!sub) return;
      const state = await readSwNotifState();
      await fetch('/api/push/subscribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          subscription: sub.toJSON(),
          categories: state.categories,
        }),
      });
    } catch {
      // Ignore silent push renewal failures
    }
  };
  event.waitUntil(renew());
});
