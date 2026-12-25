import { useCallback, useEffect, useMemo, useState } from 'react';
import type { ChristianShort } from '../types/shorts';

export interface VideoComment {
  id: string;
  text: string;
  authorName: string;
  authorHandle: string;
  createdAt: string;
  likes: number;
  likedByMe: boolean;
}

export interface FollowedChannel {
  channelKey: string;
  channelId: string;
  channelTitle: string;
  avatarUrl: string;
  followedAt: string;
}

export interface UserProfileData {
  displayName: string;
  handle: string;
  bio: string;
}

export type ActivityType = 'like' | 'save' | 'repost' | 'follow' | 'comment';

export interface ActivityEntry {
  id: string;
  type: ActivityType;
  label: string;
  targetTitle: string;
  targetId: string;
  thumbnailUrl?: string;
  createdAt: string;
}

const LIKES_KEY = 'gracaplay_likes_v1';
const LIKES_MAP_KEY = 'gracaplay_likes_map_v1';
const REPOSTS_KEY = 'gracaplay_reposts_v1';
const REPOSTS_MAP_KEY = 'gracaplay_reposts_map_v1';
const FOLLOWS_KEY = 'gracaplay_follows_v1';
const COMMENTS_KEY = 'gracaplay_comments_v1';
const HISTORY_KEY = 'gracaplay_history_v1';
const PROFILE_KEY = 'gracaplay_profile_v1';
const ACTIVITY_KEY = 'gracaplay_activity_v1';

const MAX_HISTORY = 120;
const MAX_ACTIVITY = 60;
const MAX_MAP_ITEMS = 200;

const DEFAULT_PROFILE: UserProfileData = {
  displayName: 'Você',
  handle: '@gracaplay',
  bio: 'Assistindo pregações, louvores, estudos bíblicos e testemunhos.',
};

function readJson<T>(key: string, fallback: T): T {
  if (typeof window === 'undefined') return fallback;
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function writeJson(key: string, value: unknown): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore storage quota errors
  }
}

export function getChannelKey(item: Pick<ChristianShort, 'channelId' | 'channelTitle'>): string {
  const id = (item.channelId || '').trim();
  if (id) return id;
  return (item.channelTitle || 'canal').trim().toLowerCase();
}

export function formatHandle(title: string): string {
  const clean = (title || 'canal')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '')
    .slice(0, 24);
  return `@${clean || 'canal'}`;
}

function trimShortMap(map: Record<string, ChristianShort>, order: string[]): Record<string, ChristianShort> {
  const next: Record<string, ChristianShort> = {};
  for (const id of order.slice(0, MAX_MAP_ITEMS)) {
    if (map[id]) {
      next[id] = map[id];
    }
  }
  return next;
}

export function useTikTokSocialState() {
  const [likedIds, setLikedIds] = useState<string[]>(() =>
    readJson<string[]>(LIKES_KEY, [])
  );
  const [likedShortsById, setLikedShortsById] = useState<Record<string, ChristianShort>>(() =>
    readJson<Record<string, ChristianShort>>(LIKES_MAP_KEY, {})
  );
  const [repostedIds, setRepostedIds] = useState<string[]>(() =>
    readJson<string[]>(REPOSTS_KEY, [])
  );
  const [repostedShortsById, setRepostedShortsById] = useState<Record<string, ChristianShort>>(() =>
    readJson<Record<string, ChristianShort>>(REPOSTS_MAP_KEY, {})
  );
  const [followedChannels, setFollowedChannels] = useState<FollowedChannel[]>(() =>
    readJson<FollowedChannel[]>(FOLLOWS_KEY, [])
  );
  const [commentsByVideoId, setCommentsByVideoId] = useState<Record<string, VideoComment[]>>(() =>
    readJson<Record<string, VideoComment[]>>(COMMENTS_KEY, {})
  );
  const [watchHistory, setWatchHistory] = useState<ChristianShort[]>(() =>
    readJson<ChristianShort[]>(HISTORY_KEY, [])
  );
  const [userProfile, setUserProfile] = useState<UserProfileData>(() => ({
    ...DEFAULT_PROFILE,
    ...readJson<Partial<UserProfileData>>(PROFILE_KEY, {}),
  }));
  const [activityFeed, setActivityFeed] = useState<ActivityEntry[]>(() =>
    readJson<ActivityEntry[]>(ACTIVITY_KEY, [])
  );

  useEffect(() => { writeJson(LIKES_KEY, likedIds); }, [likedIds]);
  useEffect(() => { writeJson(LIKES_MAP_KEY, likedShortsById); }, [likedShortsById]);
  useEffect(() => { writeJson(REPOSTS_KEY, repostedIds); }, [repostedIds]);
  useEffect(() => { writeJson(REPOSTS_MAP_KEY, repostedShortsById); }, [repostedShortsById]);
  useEffect(() => { writeJson(FOLLOWS_KEY, followedChannels); }, [followedChannels]);
  useEffect(() => { writeJson(COMMENTS_KEY, commentsByVideoId); }, [commentsByVideoId]);
  useEffect(() => { writeJson(HISTORY_KEY, watchHistory); }, [watchHistory]);
  useEffect(() => { writeJson(PROFILE_KEY, userProfile); }, [userProfile]);
  useEffect(() => { writeJson(ACTIVITY_KEY, activityFeed); }, [activityFeed]);

  const likedSet = useMemo(() => new Set(likedIds), [likedIds]);
  const repostedSet = useMemo(() => new Set(repostedIds), [repostedIds]);
  const followedKeysSet = useMemo(
    () => new Set(followedChannels.map((c) => c.channelKey)),
    [followedChannels]
  );

  const pushActivity = useCallback((entry: Omit<ActivityEntry, 'id' | 'createdAt'>) => {
    setActivityFeed((prev) => {
      const next: ActivityEntry[] = [
        {
          ...entry,
          id: `${entry.type}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          createdAt: new Date().toISOString(),
        },
        ...prev,
      ].slice(0, MAX_ACTIVITY);
      return next;
    });
  }, []);

  const toggleLike = useCallback(
    (item: ChristianShort): boolean => {
      let nowLiked = false;
      setLikedIds((prev) => {
        if (prev.includes(item.id)) {
          nowLiked = false;
          return prev.filter((id) => id !== item.id);
        }
        nowLiked = true;
        const next = [item.id, ...prev.filter((id) => id !== item.id)].slice(0, MAX_MAP_ITEMS);
        setLikedShortsById((prevMap) => trimShortMap({ ...prevMap, [item.id]: item }, next));
        pushActivity({
          type: 'like',
          label: 'Você curtiu',
          targetTitle: item.title,
          targetId: item.id,
          thumbnailUrl: item.thumbnailUrl,
        });
        return next;
      });
      return nowLiked;
    },
    [pushActivity]
  );

  const likeVideo = useCallback(
    (item: ChristianShort) => {
      setLikedIds((prev) => {
        if (prev.includes(item.id)) return prev;
        const next = [item.id, ...prev].slice(0, MAX_MAP_ITEMS);
        setLikedShortsById((prevMap) => trimShortMap({ ...prevMap, [item.id]: item }, next));
        pushActivity({
          type: 'like',
          label: 'Você curtiu',
          targetTitle: item.title,
          targetId: item.id,
          thumbnailUrl: item.thumbnailUrl,
        });
        return next;
      });
    },
    [pushActivity]
  );

  const toggleRepost = useCallback(
    (item: ChristianShort): boolean => {
      let nowReposted = false;
      setRepostedIds((prev) => {
        if (prev.includes(item.id)) {
          nowReposted = false;
          return prev.filter((id) => id !== item.id);
        }
        nowReposted = true;
        const next = [item.id, ...prev.filter((id) => id !== item.id)].slice(0, MAX_MAP_ITEMS);
        setRepostedShortsById((prevMap) => trimShortMap({ ...prevMap, [item.id]: item }, next));
        pushActivity({
          type: 'repost',
          label: 'Você republicou',
          targetTitle: item.title,
          targetId: item.id,
          thumbnailUrl: item.thumbnailUrl,
        });
        return next;
      });
      return nowReposted;
    },
    [pushActivity]
  );

  const isFollowing = useCallback(
    (item: Pick<ChristianShort, 'channelId' | 'channelTitle'>): boolean => {
      return followedKeysSet.has(getChannelKey(item));
    },
    [followedKeysSet]
  );

  const toggleFollow = useCallback(
    (item: ChristianShort): boolean => {
      const key = getChannelKey(item);
      let nowFollowing = false;
      setFollowedChannels((prev) => {
        if (prev.some((c) => c.channelKey === key)) {
          nowFollowing = false;
          return prev.filter((c) => c.channelKey !== key);
        }
        nowFollowing = true;
        pushActivity({
          type: 'follow',
          label: 'Você seguiu',
          targetTitle: item.channelTitle,
          targetId: key,
          thumbnailUrl: item.thumbnailUrl,
        });
        return [
          {
            channelKey: key,
            channelId: item.channelId,
            channelTitle: item.channelTitle,
            avatarUrl: item.thumbnailUrl,
            followedAt: new Date().toISOString(),
          },
          ...prev,
        ];
      });
      return nowFollowing;
    },
    [pushActivity]
  );

  const addComment = useCallback(
    (item: ChristianShort, rawText: string) => {
      const text = rawText.trim();
      if (!text) return;
      const newComment: VideoComment = {
        id: `c-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        text: text.slice(0, 500),
        authorName: userProfile.displayName || 'Você',
        authorHandle: userProfile.handle || '@gracaplay',
        createdAt: new Date().toISOString(),
        likes: 0,
        likedByMe: false,
      };
      setCommentsByVideoId((prev) => ({
        ...prev,
        [item.id]: [newComment, ...(prev[item.id] ?? [])],
      }));
      pushActivity({
        type: 'comment',
        label: 'Você comentou em',
        targetTitle: item.title,
        targetId: item.id,
        thumbnailUrl: item.thumbnailUrl,
      });
    },
    [userProfile, pushActivity]
  );

  const deleteComment = useCallback((videoId: string, commentId: string) => {
    setCommentsByVideoId((prev) => {
      const list = prev[videoId];
      if (!list) return prev;
      return {
        ...prev,
        [videoId]: list.filter((c) => c.id !== commentId),
      };
    });
  }, []);

  const toggleCommentLike = useCallback((videoId: string, commentId: string) => {
    setCommentsByVideoId((prev) => {
      const list = prev[videoId];
      if (!list) return prev;
      return {
        ...prev,
        [videoId]: list.map((c) => {
          if (c.id !== commentId) return c;
          const nextLiked = !c.likedByMe;
          return {
            ...c,
            likedByMe: nextLiked,
            likes: Math.max(0, c.likes + (nextLiked ? 1 : -1)),
          };
        }),
      };
    });
  }, []);

  const recordHistory = useCallback((item: ChristianShort) => {
    setWatchHistory((prev) => {
      if (prev[0]?.id === item.id) return prev;
      return [item, ...prev.filter((i) => i.id !== item.id)].slice(0, MAX_HISTORY);
    });
  }, []);

  const recordSaveActivity = useCallback(
    (item: ChristianShort) => {
      pushActivity({
        type: 'save',
        label: 'Você salvou',
        targetTitle: item.title,
        targetId: item.id,
        thumbnailUrl: item.thumbnailUrl,
      });
    },
    [pushActivity]
  );

  const updateProfile = useCallback((patch: Partial<UserProfileData>) => {
    setUserProfile((prev) => {
      const cleanHandle = (patch.handle ?? prev.handle).trim();
      const normalizedHandle = cleanHandle
        ? cleanHandle.startsWith('@')
          ? cleanHandle
          : `@${cleanHandle}`
        : '@gracaplay';
      return {
        displayName: (patch.displayName ?? prev.displayName).trim().slice(0, 32) || 'Você',
        handle: normalizedHandle.replace(/\s+/g, '').slice(0, 28),
        bio: (patch.bio ?? prev.bio).trim().slice(0, 140),
      };
    });
  }, []);

  const clearActivity = useCallback(() => {
    setActivityFeed([]);
  }, []);

  const clearHistory = useCallback(() => {
    setWatchHistory([]);
  }, []);

  const getCommentCount = useCallback(
    (videoId: string) => commentsByVideoId[videoId]?.length ?? 0,
    [commentsByVideoId]
  );

  const likedItems = useMemo(
    () => likedIds.map((id) => likedShortsById[id]).filter(Boolean) as ChristianShort[],
    [likedIds, likedShortsById]
  );

  const repostedItems = useMemo(
    () => repostedIds.map((id) => repostedShortsById[id]).filter(Boolean) as ChristianShort[],
    [repostedIds, repostedShortsById]
  );

  return {
    likedIds,
    likedSet,
    likedItems,
    repostedIds,
    repostedSet,
    repostedItems,
    followedChannels,
    followedKeysSet,
    commentsByVideoId,
    watchHistory,
    userProfile,
    activityFeed,
    toggleLike,
    likeVideo,
    toggleRepost,
    isFollowing,
    toggleFollow,
    addComment,
    deleteComment,
    toggleCommentLike,
    recordHistory,
    recordSaveActivity,
    updateProfile,
    clearActivity,
    clearHistory,
    getCommentCount,
  };
}
