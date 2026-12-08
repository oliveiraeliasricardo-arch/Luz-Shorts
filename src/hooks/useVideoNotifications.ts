import { useCallback, useEffect, useRef, useState } from 'react';
import type { ContentCategory } from '../types/shorts';

const STORAGE_KEY = 'gracaplay_notif_prefs_v1';
const LAST_LOCAL_NOTIFIED_KEY = 'gracaplay_local_notified_ids_v1';

const ALL_CATEGORIES: ContentCategory[] = [
  'pregacoes',
  'shorts',
  'escola_sabatina',
  'louvores',
  'testemunhos',
  'feliz7play',
];

interface StoredNotificationPrefs {
  enabled: boolean;
  categories: ContentCategory[];
}

interface NativeNotificationBridge {
  isSupported?: () => boolean;
  getPermissionState?: () => string;
  isEnabled?: () => boolean;
  requestPermission?: () => void;
  openNotificationSettings?: () => void;
  enable?: (categoriesCsv: string, apiBaseUrl: string) => void;
  updateCategories?: (categoriesCsv: string, apiBaseUrl: string) => void;
  disable?: () => void;
  sendTestNotification?: (categoriesCsv: string, apiBaseUrl: string) => void;
  consumePendingVideoId?: () => string;
  isIgnoringBatteryOptimizations?: () => boolean;
  requestIgnoreBatteryOptimizations?: () => void;
}

function getNativeNotificationBridge(): NativeNotificationBridge | null {
  if (typeof window === 'undefined') return null;
  const bridge = (
    window as unknown as { GracaPlayNotifications?: NativeNotificationBridge }
  ).GracaPlayNotifications;
  if (bridge && typeof bridge.isSupported === 'function' && bridge.isSupported()) {
    return bridge;
  }
  return null;
}

function detectNativeCapacitorApp(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const cap = (window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } })
      .Capacitor;
    return Boolean(cap?.isNativePlatform?.());
  } catch {
    return false;
  }
}

function readStoredPrefs(): StoredNotificationPrefs {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      return { enabled: false, categories: [...ALL_CATEGORIES] };
    }
    const parsed = JSON.parse(raw) as Partial<StoredNotificationPrefs>;
    const validCats = Array.isArray(parsed.categories)
      ? Array.from(
          new Set(
            parsed.categories
              .map((c) => ((c as string) === 'biblia' ? 'pregacoes' : c))
              .filter((c): c is ContentCategory =>
                ALL_CATEGORIES.includes(c as ContentCategory)
              )
          )
        )
      : [...ALL_CATEGORIES];
    return {
      enabled: Boolean(parsed.enabled),
      categories: validCats.length > 0 ? validCats : [...ALL_CATEGORIES],
    };
  } catch {
    return { enabled: false, categories: [...ALL_CATEGORIES] };
  }
}

function writeStoredPrefs(prefs: StoredNotificationPrefs): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // Ignore storage quota errors
  }
}

function readLocalNotifiedIds(): string[] {
  try {
    const raw = localStorage.getItem(LAST_LOCAL_NOTIFIED_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((id): id is string => typeof id === 'string')
      : [];
  } catch {
    return [];
  }
}

function writeLocalNotifiedIds(ids: string[]): void {
  try {
    localStorage.setItem(LAST_LOCAL_NOTIFIED_KEY, JSON.stringify(ids.slice(0, 200)));
  } catch {
    // Ignore storage quota errors
  }
}

function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const buffer = new ArrayBuffer(rawData.length);
  const outputArray = new Uint8Array(buffer);
  for (let i = 0; i < rawData.length; i += 1) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

async function waitForServiceWorkerReady(
  timeoutMs = 6000
): Promise<ServiceWorkerRegistration | null> {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) {
    return null;
  }
  try {
    let existing = await navigator.serviceWorker.getRegistration();
    if (!existing) {
      const swUrl = import.meta.env.DEV ? '/dev-sw.js?dev-sw' : '/sw.js';
      const swOpts: RegistrationOptions = import.meta.env.DEV
        ? { type: 'module', scope: '/', updateViaCache: 'none' }
        : { scope: '/', updateViaCache: 'none' };
      existing = await navigator.serviceWorker.register(swUrl, swOpts).catch(() => undefined);
    }
    if (existing?.active) return existing;
    const reg = await Promise.race([
      navigator.serviceWorker.ready,
      new Promise<null>((resolve) => {
        window.setTimeout(() => resolve(null), timeoutMs);
      }),
    ]);
    return reg ?? (await navigator.serviceWorker.getRegistration()) ?? existing ?? null;
  } catch {
    return null;
  }
}

async function syncPrefsToServiceWorker(
  reg: ServiceWorkerRegistration | null,
  categories: ContentCategory[]
): Promise<void> {
  try {
    const controller = reg?.active || navigator.serviceWorker?.controller;
    controller?.postMessage({
      type: 'GRACAPLAY_SYNC_NOTIF_PREFS',
      categories,
      knownIds: readLocalNotifiedIds(),
    });
    const regWithSync = reg as
      | (ServiceWorkerRegistration & {
          periodicSync?: {
            register: (tag: string, options?: { minInterval?: number }) => Promise<void>;
          };
          sync?: {
            register: (tag: string) => Promise<void>;
          };
        })
      | null;
    if (regWithSync?.periodicSync?.register) {
      await regWithSync.periodicSync.register('gracaplay-new-videos', {
        minInterval: 5 * 60 * 1000,
      });
    }
    if (regWithSync?.sync?.register) {
      await regWithSync.sync.register('gracaplay-new-videos');
    }
  } catch {
    // Periodic/Background sync requires installed PWA & permission; safe to ignore when unavailable
  }
}

function resolveRemoteApiBase(rawBase: string): string {
  const trimmed = rawBase.trim().replace(/\/+$/, '');
  if (
    trimmed.startsWith('http') &&
    !/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?/i.test(trimmed)
  ) {
    return trimmed;
  }
  if (typeof window !== 'undefined') {
    const origin = window.location.origin;
    if (
      origin.startsWith('https://') &&
      !/^https:\/\/(localhost|127\.0\.0\.1)(:\d+)?/i.test(origin)
    ) {
      return origin;
    }
  }
  return '';
}

function buildClientDeepLinkUrl(
  videoId: string,
  videoTitle?: string,
  channelTitle?: string,
  category?: string
): string {
  const params = new URLSearchParams({ v: videoId });
  if (videoTitle) params.set('vt', videoTitle.slice(0, 140));
  if (channelTitle) params.set('vc', channelTitle.slice(0, 80));
  if (category) params.set('vcat', category);
  return `/?${params.toString()}`;
}

async function displayLocalOrSwNotification(
  title: string,
  body: string,
  options?: {
    videoId?: string;
    videoTitle?: string;
    channelTitle?: string;
    category?: string;
    image?: string;
  }
): Promise<boolean> {
  try {
    if (typeof Notification !== 'undefined' && Notification.permission !== 'granted') {
      return false;
    }
    const reg = await waitForServiceWorkerReady(5000);
    const notifOptions: NotificationOptions & { image?: string; renotify?: boolean } = {
      body,
      icon: '/pwa-192x192.png',
      badge: '/pwa-192x192.png',
      image: options?.image,
      tag: options?.videoId ? `gracaplay-new-${options.videoId}` : `gracaplay-test-${Date.now()}`,
      renotify: true,
      data: options?.videoId
        ? {
            videoId: options.videoId,
            videoTitle: options.videoTitle,
            channelTitle: options.channelTitle,
            category: options.category,
            url: buildClientDeepLinkUrl(
              options.videoId,
              options.videoTitle,
              options.channelTitle,
              options.category
            ),
          }
        : undefined,
    };
    if (reg && typeof reg.showNotification === 'function') {
      await reg.showNotification(title, notifOptions);
      return true;
    }
    if (typeof window !== 'undefined' && 'Notification' in window) {
      const n = new Notification(title, notifOptions);
      if (options?.videoId) {
        n.onclick = () => {
          window.focus();
          window.dispatchEvent(
            new CustomEvent('gracaplay-open-video', {
              detail: {
                videoId: options.videoId,
                title: options.videoTitle,
                channelTitle: options.channelTitle,
                category: options.category,
              },
            })
          );
          n.close();
        };
      }
      return true;
    }
  } catch {
    // Ignore display failure
  }
  return false;
}

export type NotificationPermissionState =
  | 'default'
  | 'granted'
  | 'denied'
  | 'unsupported';

export type NotificationSupportMode =
  | 'native_android'
  | 'web_push'
  | 'local_only'
  | 'unsupported';

export type PushChannelStatus =
  | 'native'
  | 'web_push'
  | 'foreground_only'
  | 'none';

function areUint8ArraysEqual(
  a?: ArrayBuffer | null,
  b?: Uint8Array<ArrayBuffer>
): boolean {
  if (!a || !b) return false;
  const viewA = new Uint8Array(a);
  if (viewA.length !== b.length) return false;
  for (let i = 0; i < viewA.length; i += 1) {
    if (viewA[i] !== b[i]) return false;
  }
  return true;
}

export function useVideoNotifications(apiBaseUrl = '') {
  const initialPrefs = readStoredPrefs();
  const [nativeBridge, setNativeBridge] = useState<NativeNotificationBridge | null>(() =>
    getNativeNotificationBridge()
  );
  const isNativeApp = detectNativeCapacitorApp();

  const isEmbeddedIframe =
    typeof window !== 'undefined' &&
    (() => {
      try {
        return window.self !== window.top;
      } catch {
        return true;
      }
    })();

  const isIOS =
    typeof navigator !== 'undefined' &&
    /iphone|ipad|ipod/i.test(navigator.userAgent);
  const isStandalone =
    typeof window !== 'undefined' &&
    (window.matchMedia('(display-mode: standalone)').matches ||
      (window.navigator as unknown as { standalone?: boolean }).standalone === true);
  const requiresIOSHomeScreen = !nativeBridge && isIOS && !isStandalone;

  const hasWebPush =
    typeof window !== 'undefined' &&
    'Notification' in window &&
    'serviceWorker' in navigator &&
    'PushManager' in window;
  const hasBasicNotification =
    typeof window !== 'undefined' && 'Notification' in window;

  const supportMode: NotificationSupportMode = nativeBridge
    ? 'native_android'
    : hasWebPush
      ? 'web_push'
      : hasBasicNotification
        ? 'local_only'
        : 'unsupported';
  const isSupported = supportMode !== 'unsupported';

  const [isSubscribed, setIsSubscribed] = useState<boolean>(() => {
    if (nativeBridge) {
      return Boolean(nativeBridge.isEnabled?.());
    }
    return false;
  });
  const [pushChannelStatus, setPushChannelStatus] = useState<PushChannelStatus>(() =>
    nativeBridge && nativeBridge.isEnabled?.() ? 'native' : 'none'
  );
  const [isBusy, setIsBusy] = useState(false);
  const [categories, setCategories] = useState<ContentCategory[]>(
    initialPrefs.categories
  );
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isBatteryOptimized, setIsBatteryOptimized] = useState<boolean>(() => {
    if (!nativeBridge?.isIgnoringBatteryOptimizations) return false;
    try {
      return !nativeBridge.isIgnoringBatteryOptimizations();
    } catch {
      return false;
    }
  });
  const [permission, setPermission] = useState<NotificationPermissionState>(() => {
    if (nativeBridge) {
      const state = nativeBridge.getPermissionState?.();
      if (state === 'granted' || state === 'denied' || state === 'default') {
        return state;
      }
      return 'default';
    }
    if (typeof window === 'undefined' || !('Notification' in window)) {
      return 'unsupported';
    }
    return Notification.permission;
  });

  const categoriesRef = useRef<ContentCategory[]>(categories);
  categoriesRef.current = categories;
  const apiBase = apiBaseUrl.replace(/\/+$/, '');
  const remoteApiBase = resolveRemoteApiBase(apiBase);

  useEffect(() => {
    if (nativeBridge) return;
    let attempts = 0;
    const poll = window.setInterval(() => {
      attempts += 1;
      const detected = getNativeNotificationBridge();
      if (detected) {
        setNativeBridge(detected);
        window.clearInterval(poll);
      } else if (attempts >= 15) {
        window.clearInterval(poll);
      }
    }, 200);
    return () => window.clearInterval(poll);
  }, [nativeBridge]);

  const checkLocalUpdates = useCallback(
    async (cats: ContentCategory[], notifyLatest = false) => {
      try {
        const res = await fetch(
          `${apiBase}/api/push/latest?categories=${encodeURIComponent(cats.join(','))}`,
          { cache: 'no-store' }
        );
        if (!res.ok) return null;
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
        if (items.length === 0) return null;

        if (notifyLatest) {
          const latest = items[0];
          const known = readLocalNotifiedIds();
          writeLocalNotifiedIds([
            latest.id,
            ...known.filter((id) => id !== latest.id),
          ]);
          const shown = await displayLocalOrSwNotification(
            'GraçaPlay · Teste de notificação',
            latest.channelTitle
              ? `${latest.title} — ${latest.channelTitle}`
              : latest.title,
            {
              videoId: latest.id,
              videoTitle: latest.title,
              channelTitle: latest.channelTitle,
              category: latest.category,
              image: latest.thumbnailUrl,
            }
          );
          return shown ? latest : null;
        }

        const known = readLocalNotifiedIds();
        if (known.length === 0) {
          writeLocalNotifiedIds(items.map((i) => i.id));
          return null;
        }
        const knownSet = new Set(known);
        const fresh = items.find((i) => !knownSet.has(i.id));
        if (!fresh) return null;

        writeLocalNotifiedIds([fresh.id, ...known]);
        const shown = await displayLocalOrSwNotification(
          'Novo vídeo no GraçaPlay',
          fresh.channelTitle
            ? `${fresh.title} — ${fresh.channelTitle}`
            : fresh.title,
          {
            videoId: fresh.id,
            videoTitle: fresh.title,
            channelTitle: fresh.channelTitle,
            category: fresh.category,
            image: fresh.thumbnailUrl,
          }
        );
        return shown ? fresh : null;
      } catch {
        return null;
      }
    },
    [apiBase]
  );

  // Sync existing subscription & native permission on mount
  useEffect(() => {
    if (nativeBridge) {
      const syncBatteryStatus = () => {
        if (!nativeBridge.isIgnoringBatteryOptimizations) {
          setIsBatteryOptimized(false);
          return;
        }
        try {
          setIsBatteryOptimized(!nativeBridge.isIgnoringBatteryOptimizations());
        } catch {
          setIsBatteryOptimized(false);
        }
      };

      const syncNative = () => {
        const state = nativeBridge.getPermissionState?.();
        const perm: NotificationPermissionState =
          state === 'granted' || state === 'denied' ? state : 'default';
        setPermission(perm);
        const enabled = Boolean(nativeBridge.isEnabled?.()) && perm === 'granted';
        setIsSubscribed(enabled);
        setPushChannelStatus(enabled ? 'native' : 'none');
        syncBatteryStatus();
        if (enabled) {
          nativeBridge.updateCategories?.(
            categoriesRef.current.join(','),
            remoteApiBase
          );
        }
      };
      syncNative();

      const handlePermEvent = (ev: Event) => {
        const perm = (ev as CustomEvent<{ permission?: string }>).detail?.permission;
        if (perm === 'granted' || perm === 'denied' || perm === 'default') {
          setPermission(perm);
          if (perm !== 'granted') {
            setIsSubscribed(false);
            setPushChannelStatus('none');
          }
        }
        syncBatteryStatus();
      };
      const handleVisibilityOrFocus = () => {
        if (document.visibilityState === 'visible') {
          syncNative();
        }
      };
      window.addEventListener('gracaplay-native-notif-permission', handlePermEvent);
      window.addEventListener('focus', handleVisibilityOrFocus);
      document.addEventListener('visibilitychange', handleVisibilityOrFocus);
      return () => {
        window.removeEventListener('gracaplay-native-notif-permission', handlePermEvent);
        window.removeEventListener('focus', handleVisibilityOrFocus);
        document.removeEventListener('visibilitychange', handleVisibilityOrFocus);
      };
    }

    if (isNativeApp || !isSupported) return;
    let active = true;

    const syncExisting = async () => {
      setPermission(Notification.permission);
      if (Notification.permission !== 'granted') {
        if (active) {
          setIsSubscribed(false);
          setPushChannelStatus('none');
        }
        return;
      }

      const stored = readStoredPrefs();
      if (supportMode === 'local_only') {
        if (active) {
          setIsSubscribed(stored.enabled);
          setPushChannelStatus(stored.enabled ? 'foreground_only' : 'none');
        }
        const reg = await waitForServiceWorkerReady(3000);
        if (reg && stored.enabled) {
          await syncPrefsToServiceWorker(reg, categoriesRef.current);
          void checkLocalUpdates(categoriesRef.current, false);
        }
        return;
      }

      const reg = await waitForServiceWorkerReady(5000);
      if (!reg || !active) {
        if (active && stored.enabled && hasBasicNotification) {
          setIsSubscribed(true);
          setPushChannelStatus('foreground_only');
          void checkLocalUpdates(categoriesRef.current, false);
        }
        return;
      }

      try {
        let existingSub = await reg.pushManager.getSubscription();
        if (!existingSub && stored.enabled) {
          // Auto-heal missing push subscription if user already enabled alerts and permission is granted
          try {
            const keyRes = await fetch(`${apiBase}/api/push/public-key`, {
              cache: 'no-store',
            });
            if (keyRes.ok) {
              const keyData = (await keyRes.json()) as { publicKey?: string };
              if (keyData.publicKey) {
                const appKey = urlBase64ToUint8Array(keyData.publicKey);
                existingSub = await reg.pushManager.subscribe({
                  userVisibleOnly: true,
                  applicationServerKey: appKey,
                });
              }
            }
          } catch {
            // Keep foreground/local fallback active if browser push service rejects subscribe
          }
        }

        if (existingSub) {
          // Verify existing browser subscription matches server's current VAPID key
          try {
            const keyRes = await fetch(`${apiBase}/api/push/public-key`, {
              cache: 'no-store',
            });
            if (keyRes.ok) {
              const keyData = (await keyRes.json()) as { publicKey?: string };
              if (keyData.publicKey) {
                const expectedKey = urlBase64ToUint8Array(keyData.publicKey);
                if (!areUint8ArraysEqual(existingSub.options?.applicationServerKey, expectedKey)) {
                  await existingSub.unsubscribe().catch(() => {});
                  existingSub = await reg.pushManager.subscribe({
                    userVisibleOnly: true,
                    applicationServerKey: expectedKey,
                  });
                }
              }
            }
          } catch {
            // Continue syncing with existing subscription
          }

          await syncPrefsToServiceWorker(reg, categoriesRef.current);
          const saveRes = await fetch(`${apiBase}/api/push/subscribe`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              subscription: existingSub.toJSON(),
              categories: categoriesRef.current,
            }),
          }).catch(() => null);
          const registeredServerPush = Boolean(saveRes?.ok);
          if (active) {
            setIsSubscribed(true);
            setPushChannelStatus(registeredServerPush ? 'web_push' : 'foreground_only');
          }
          writeStoredPrefs({
            enabled: true,
            categories: categoriesRef.current,
          });
          void checkLocalUpdates(categoriesRef.current, false);
        } else {
          const isLocalActive = stored.enabled && hasBasicNotification;
          if (active) {
            setIsSubscribed(isLocalActive);
            setPushChannelStatus(isLocalActive ? 'foreground_only' : 'none');
          }
          if (isLocalActive) {
            await syncPrefsToServiceWorker(reg, categoriesRef.current);
            void checkLocalUpdates(categoriesRef.current, false);
          }
        }
      } catch {
        if (active) {
          const fallbackActive = stored.enabled && hasBasicNotification;
          setIsSubscribed(fallbackActive);
          setPushChannelStatus(fallbackActive ? 'foreground_only' : 'none');
        }
      }
    };

    void syncExisting();
    const onFocusHeal = () => {
      if (document.visibilityState === 'visible') {
        void syncExisting();
      }
    };
    document.addEventListener('visibilitychange', onFocusHeal);
    return () => {
      active = false;
      document.removeEventListener('visibilitychange', onFocusHeal);
    };
  }, [apiBase, checkLocalUpdates, hasBasicNotification, isSupported, nativeBridge, remoteApiBase, supportMode]);

  // Active web/PWA foreground + resume notification polling so updates are never missed
  useEffect(() => {
    if (nativeBridge || !isSubscribed || permission !== 'granted') return;
    if (isNativeApp && !apiBase) return;

    const runCheck = () => {
      void checkLocalUpdates(categoriesRef.current, false);
    };
    const timer = window.setInterval(runCheck, 5 * 60 * 1000);
    const onFocusOrVisible = () => {
      if (document.visibilityState === 'visible') {
        runCheck();
      }
    };
    window.addEventListener('focus', onFocusOrVisible);
    document.addEventListener('visibilitychange', onFocusOrVisible);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', onFocusOrVisible);
      document.removeEventListener('visibilitychange', onFocusOrVisible);
    };
  }, [apiBase, checkLocalUpdates, isNativeApp, isSubscribed, nativeBridge, permission]);

  const requestNativePermissionAsync = useCallback(
    (bridge: NativeNotificationBridge): Promise<'granted' | 'denied'> => {
      const current = bridge.getPermissionState?.();
      if (current === 'granted') return Promise.resolve('granted');

      return new Promise((resolve) => {
        let settled = false;
        const finish = (perm: 'granted' | 'denied') => {
          if (settled) return;
          settled = true;
          window.removeEventListener('gracaplay-native-notif-permission', onEvent);
          window.clearTimeout(timer);
          resolve(perm);
        };
        const onEvent = (ev: Event) => {
          const p = (ev as CustomEvent<{ permission?: string }>).detail?.permission;
          finish(p === 'granted' ? 'granted' : 'denied');
        };
        const timer = window.setTimeout(() => {
          const check = bridge.getPermissionState?.();
          finish(check === 'granted' ? 'granted' : 'denied');
        }, 15_000);

        window.addEventListener('gracaplay-native-notif-permission', onEvent);
        bridge.requestPermission?.();
      });
    },
    []
  );

  const enableNotifications = useCallback(
    async (customCategories?: ContentCategory[]): Promise<boolean> => {
      setErrorMessage(null);
      setStatusMessage(null);

      if (requiresIOSHomeScreen) {
        setErrorMessage(
          'No iPhone/iPad, adicione o GraçaPlay à Tela de Início primeiro para receber notificações com o app fechado.'
        );
        return false;
      }

      if (!isSupported) {
        setErrorMessage(
          isNativeApp
            ? 'Esta versão do app Android ainda não inclui o serviço de notificações nativas.'
            : 'Este navegador não oferece suporte a notificações.'
        );
        return false;
      }

      const targetCats =
        customCategories && customCategories.length > 0
          ? customCategories
          : categoriesRef.current;

      setIsBusy(true);
      try {
        if (nativeBridge) {
          const permResult = await requestNativePermissionAsync(nativeBridge);
          setPermission(permResult);
          if (permResult !== 'granted') {
            setErrorMessage(
              'Permissão de notificações negada. Ative as notificações do GraçaPlay nas configurações do Android.'
            );
            return false;
          }
          nativeBridge.enable?.(targetCats.join(','), remoteApiBase);
          writeStoredPrefs({ enabled: true, categories: targetCats });
          setCategories(targetCats);
          setIsSubscribed(true);
          setPushChannelStatus('native');
          setStatusMessage(
            'Notificações ativadas! Você receberá alertas no celular sempre que novos vídeos entrarem, mesmo com o app fechado.'
          );
          return true;
        }

        const permResult =
          Notification.permission === 'granted'
            ? 'granted'
            : await Notification.requestPermission();
        setPermission(permResult);

        if (permResult !== 'granted') {
          setErrorMessage(
            isEmbeddedIframe
              ? 'O navegador bloqueia notificações dentro do modo incorporado. Abra o GraçaPlay em uma nova aba para ativar os alertas.'
              : permResult === 'denied'
                ? 'Permissão bloqueada no navegador. Libere as notificações nas configurações do site.'
                : 'Permissão não concedida para enviar avisos.'
          );
          return false;
        }

        const reg = await waitForServiceWorkerReady(6000);
        let pushSubscribeFailure = '';

        if (hasWebPush && reg) {
          try {
            const keyRes = await fetch(`${apiBase}/api/push/public-key`, {
              cache: 'no-store',
            });
            if (!keyRes.ok) {
              throw new Error('Falha ao obter chave de notificação do servidor.');
            }
            const keyData = (await keyRes.json()) as {
              enabled?: boolean;
              publicKey?: string;
            };
            if (!keyData.publicKey) {
              throw new Error('Chave Push indisponível no servidor.');
            }

            let sub = await reg.pushManager.getSubscription();
            const applicationServerKey = urlBase64ToUint8Array(keyData.publicKey);
            if (sub && !areUint8ArraysEqual(sub.options?.applicationServerKey, applicationServerKey)) {
              await sub.unsubscribe().catch(() => {});
              sub = null;
            }
            if (!sub) {
              sub = await reg.pushManager.subscribe({
                userVisibleOnly: true,
                applicationServerKey,
              });
            }

            const saveRes = await fetch(`${apiBase}/api/push/subscribe`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                subscription: sub.toJSON(),
                categories: targetCats,
              }),
            });
            if (!saveRes.ok) {
              throw new Error('Não foi possível registrar seu dispositivo no servidor.');
            }

            await syncPrefsToServiceWorker(reg, targetCats);
            await checkLocalUpdates(targetCats, false);
            writeStoredPrefs({ enabled: true, categories: targetCats });
            setCategories(targetCats);
            setIsSubscribed(true);
            setPushChannelStatus('web_push');
            setStatusMessage(
              'Notificações em segundo plano ativadas! Você receberá alertas mesmo com o app fechado.'
            );
            return true;
          } catch (pushErr) {
            pushSubscribeFailure =
              pushErr instanceof Error ? pushErr.message : 'Serviço Push indisponível.';
          }
        } else if (!reg && hasWebPush) {
          pushSubscribeFailure = 'Service Worker ainda não está ativo neste contexto.';
        }

        if (reg) {
          await syncPrefsToServiceWorker(reg, targetCats);
        }
        await checkLocalUpdates(targetCats, false);
        writeStoredPrefs({ enabled: true, categories: targetCats });
        setCategories(targetCats);
        setIsSubscribed(true);
        setPushChannelStatus('foreground_only');
        setErrorMessage(
          isEmbeddedIframe
            ? 'Modo incorporado bloqueia o Web Push com o app fechado. Abra o GraçaPlay em uma nova aba e ative novamente para receber com ele fechado.'
            : `Este navegador não concluiu o registro Push em segundo plano (${pushSubscribeFailure || 'indisponível'}). Alertas locais ficam ativos com o app aberto ou ao reabrir; para avisos com o app fechado use Chrome/Edge fora do modo incorporado ou instale como PWA.`
        );
        return true;
      } catch (err) {
        setErrorMessage(
          err instanceof Error
            ? err.message
            : 'Não foi possível ativar as notificações agora.'
        );
        return false;
      } finally {
        setIsBusy(false);
      }
    },
    [
      apiBase,
      checkLocalUpdates,
      hasWebPush,
      isEmbeddedIframe,
      isNativeApp,
      isSupported,
      nativeBridge,
      remoteApiBase,
      requestNativePermissionAsync,
      requiresIOSHomeScreen,
    ]
  );

  const disableNotifications = useCallback(async (): Promise<void> => {
    setIsBusy(true);
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      if (nativeBridge) {
        nativeBridge.disable?.();
      } else {
        const reg = await waitForServiceWorkerReady(4000);
        const sub = await reg?.pushManager?.getSubscription();
        if (sub) {
          const endpoint = sub.endpoint;
          await sub.unsubscribe().catch(() => {});
          await fetch(`${apiBase}/api/push/unsubscribe`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ endpoint }),
          }).catch(() => {});
        }
      }
      writeStoredPrefs({ enabled: false, categories: categoriesRef.current });
      setIsSubscribed(false);
      setPushChannelStatus('none');
      setStatusMessage('Notificações desativadas neste dispositivo.');
    } finally {
      setIsBusy(false);
    }
  }, [apiBase, nativeBridge]);

  const toggleCategory = useCallback(
    async (cat: ContentCategory): Promise<void> => {
      const current = categoriesRef.current;
      const exists = current.includes(cat);
      if (exists && current.length <= 1) {
        setErrorMessage('Mantenha pelo menos uma categoria selecionada.');
        return;
      }
      setErrorMessage(null);
      const next = exists
        ? current.filter((c) => c !== cat)
        : [...current, cat];
      setCategories(next);
      writeStoredPrefs({ enabled: isSubscribed, categories: next });

      if (isSubscribed) {
        if (nativeBridge) {
          nativeBridge.updateCategories?.(next.join(','), remoteApiBase);
          return;
        }
        const reg = await waitForServiceWorkerReady(3000);
        await syncPrefsToServiceWorker(reg, next);
        const sub = await reg?.pushManager?.getSubscription();
        if (sub) {
          await fetch(`${apiBase}/api/push/preferences`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              endpoint: sub.endpoint,
              categories: next,
            }),
          }).catch(() => {});
        }
      }
    },
    [apiBase, isSubscribed, nativeBridge, remoteApiBase]
  );

  const sendTestNotification = useCallback(async (): Promise<void> => {
    setIsBusy(true);
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      if (nativeBridge) {
        nativeBridge.sendTestNotification?.(
          categoriesRef.current.join(','),
          remoteApiBase
        );
        setStatusMessage(
          'Notificação de teste enviada! Verifique a barra de notificações do Android.'
        );
        return;
      }

      if (Notification.permission !== 'granted') {
        const perm = await Notification.requestPermission().catch(() => Notification.permission);
        setPermission(perm);
        if (perm !== 'granted') {
          setErrorMessage(
            isEmbeddedIframe
              ? 'O navegador bloqueia notificações dentro do modo incorporado. Abra o GraçaPlay em uma nova aba para receber alertas.'
              : 'Permita as notificações no navegador para testar os alertas.'
          );
          return;
        }
      }

      const reg = await waitForServiceWorkerReady(5000);
      const sub = await reg?.pushManager?.getSubscription();
      if (sub) {
        let pushConfirmedBySw = false;
        const swContainer =
          typeof navigator !== 'undefined' && 'serviceWorker' in navigator
            ? navigator.serviceWorker
            : null;
        const onSwMsg = (ev: MessageEvent<{ type?: string }>) => {
          if (ev.data?.type === 'GRACAPLAY_PUSH_RECEIVED') {
            pushConfirmedBySw = true;
          }
        };
        swContainer?.addEventListener('message', onSwMsg);
        try {
          const res = await fetch(`${apiBase}/api/push/test`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              endpoint: sub.endpoint,
              subscription: sub.toJSON(),
              categories: categoriesRef.current,
            }),
          });
          const data = (await res.json()) as {
            ok?: boolean;
            error?: string;
          };
          if (res.ok && data.ok) {
            await new Promise<void>((resolve) => {
              const start = Date.now();
              const poll = window.setInterval(() => {
                if (pushConfirmedBySw || Date.now() - start >= 3000) {
                  window.clearInterval(poll);
                  resolve();
                }
              }, 100);
            });
            if (pushConfirmedBySw) {
              setStatusMessage(
                'Notificação enviada! Verifique a barra de notificações do seu dispositivo.'
              );
              return;
            }
          }
        } catch {
          // Fall through seamlessly to local/SW notification
        } finally {
          swContainer?.removeEventListener('message', onSwMsg);
        }
      }

      const latest = await checkLocalUpdates(categoriesRef.current, true);
      if (latest) {
        setStatusMessage(
          'Notificação enviada! Verifique a barra de notificações do seu dispositivo.'
        );
        return;
      }

      const shown = await displayLocalOrSwNotification(
        'GraçaPlay · Notificações ativas',
        'Seus alertas de novos vídeos estão funcionando neste dispositivo.'
      );
      if (shown) {
        setStatusMessage(
          'Notificação enviada! Verifique a barra de notificações do seu dispositivo.'
        );
      } else {
        setErrorMessage(
          isEmbeddedIframe
            ? 'O navegador bloqueou a exibição no modo incorporado. Abra o GraçaPlay em uma nova aba para receber as notificações.'
            : 'Não foi possível exibir a notificação de teste agora. Verifique as permissões do navegador.'
        );
      }
    } catch {
      setErrorMessage('Erro de conexão ao enviar notificação de teste.');
    } finally {
      setIsBusy(false);
    }
  }, [apiBase, checkLocalUpdates, isEmbeddedIframe, nativeBridge, remoteApiBase]);

  const openSystemSettings = useCallback(() => {
    nativeBridge?.openNotificationSettings?.();
  }, [nativeBridge]);

  const requestBatteryExemption = useCallback(() => {
    nativeBridge?.requestIgnoreBatteryOptimizations?.();
  }, [nativeBridge]);

  return {
    isSupported,
    supportMode,
    pushChannelStatus,
    isStandalone,
    isNativeApp,
    isEmbeddedIframe,
    requiresIOSHomeScreen,
    permission,
    isSubscribed,
    isBusy,
    isBatteryOptimized,
    categories,
    statusMessage,
    errorMessage,
    enableNotifications,
    disableNotifications,
    toggleCategory,
    sendTestNotification,
    openSystemSettings: nativeBridge?.openNotificationSettings ? openSystemSettings : undefined,
    requestBatteryExemption: nativeBridge?.requestIgnoreBatteryOptimizations
      ? requestBatteryExemption
      : undefined,
    clearFeedback: useCallback(() => {
      setStatusMessage(null);
      setErrorMessage(null);
    }, []),
  };
}
