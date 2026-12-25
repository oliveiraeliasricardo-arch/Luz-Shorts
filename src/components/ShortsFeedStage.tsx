import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  Bookmark,
  Check,
  ExternalLink,
  Forward,
  Heart,
  Maximize2,
  MessageCircle,
  Minimize2,
  Music,
  Pause,
  PictureInPicture2,
  Play,
  Plus,
  RefreshCw,
} from 'lucide-react';
import type { ChristianShort } from '../types/shorts';
import { CrossSpinner } from './CrossSpinner';
import { isNativeCapacitorApp } from '../utils/nativeShortsFallback';
import { loadYouTubeIframeApi, type YTPlayer } from '../utils/youtubePlayerApi';
import {
  type DocumentPictureInPictureWindow,
  isDocumentPipAvailable,
  syncNativePipPlaybackState,
} from '../utils/pictureInPicture';
import { formatHandle, getChannelKey } from '../hooks/useTikTokSocialState';

interface ShortsFeedStageProps {
  items: ChristianShort[];
  activeIndex: number;
  audioUnlocked: boolean;
  autoAdvance: boolean;
  isRefreshing: boolean;
  isNativePipActive?: boolean;
  isHorizontalMode?: boolean;
  isCompactLandscape?: boolean;
  prevCategoryLabel?: string | null;
  nextCategoryLabel?: string | null;
  savedSet: Set<string>;
  likedSet?: Set<string>;
  repostedSet?: Set<string>;
  followedKeysSet?: Set<string>;
  commentCountsById?: Record<string, number>;
  playbackRate?: number;
  cleanDisplayMode?: boolean;
  onEnterCleanDisplay?: () => void;
  onExitCleanDisplay?: () => void;
  feedRef: React.RefObject<HTMLDivElement | null>;
  onActiveIndexChange: (index: number) => void;
  onAudioUnlocked: () => void;
  onToggleSave: (shortId: string) => void;
  onToggleLike?: (short: ChristianShort) => void;
  onDoubleTapLike?: (short: ChristianShort) => void;
  onToggleFollow?: (short: ChristianShort) => void;
  onOpenComments?: (short: ChristianShort) => void;
  onOpenChannel?: (short: ChristianShort) => void;
  onSearchTag?: (query: string) => void;
  onShare: (short: ChristianShort) => void;
  onRefresh: () => void;
  onEnded: () => void;
  onUnplayableVideo?: (videoId: string) => void;
  onStepCategory?: (direction: -1 | 1) => void;
  onVideoPlaybackStarted?: (videoId: string) => void;
  pipTriggerRef?: React.MutableRefObject<(() => void) | null>;
}

function formatViews(views: number | null): string | null {
  if (views === null || !Number.isFinite(views)) return null;
  if (views >= 1_000_000) return `${(views / 1_000_000).toFixed(1).replace('.', ',')}M`;
  if (views >= 1_000) return `${Math.round(views / 1_000)}K`;
  return String(views);
}

function extractHashtags(short: ChristianShort): string[] {
  const tags: string[] = [];
  const catSlug = short.categoryLabel
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '');
  if (catSlug) tags.push(catSlug);
  const titleTags = short.title.match(/#([\p{L}0-9_]{2,24})/gu) ?? [];
  for (const t of titleTags) {
    const clean = t.slice(1).toLowerCase();
    if (!tags.includes(clean)) tags.push(clean);
  }
  return tags.slice(0, 3);
}

function formatPlaybackTime(totalSeconds: number): string {
  if (!Number.isFinite(totalSeconds) || totalSeconds <= 0) return '0:00';
  const whole = Math.floor(totalSeconds);
  const hours = Math.floor(whole / 3600);
  const mins = Math.floor((whole % 3600) / 60);
  const secs = whole % 60;
  if (hours > 0) {
    return `${hours}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

const PULL_REFRESH_THRESHOLD = 76;

function canPrebufferStandby(): boolean {
  if (typeof navigator === 'undefined') return false;
  const conn = (
    navigator as Navigator & {
      connection?: { saveData?: boolean; effectiveType?: string; downlink?: number };
    }
  ).connection;
  if (!conn) return true;
  if (conn.saveData) return false;
  const eff = conn.effectiveType;
  if (eff === 'slow-2g' || eff === '2g') return false;
  if (eff === '3g' && typeof conn.downlink === 'number' && conn.downlink < 2.5) return false;
  return true;
}

interface PlaybackProgressBarHandle {
  reset: (fallbackDuration?: number) => void;
  syncTime: (seconds: number, force?: boolean) => void;
  setDurationHint: (durationSeconds: number) => void;
  syncToEnd: () => void;
}

interface PlaybackProgressBarProps {
  visible: boolean;
  activeVideoId: string | null;
  fallbackDuration: number;
  playerReady: boolean;
  isPlaying: boolean;
  hasError: boolean;
  isCompactLandscape: boolean;
  getActivePlayer: () => YTPlayer | null;
  onAudioUnlocked: () => void;
  clockHandleRef: React.MutableRefObject<PlaybackProgressBarHandle | null>;
}

const PlaybackProgressBar: React.FC<PlaybackProgressBarProps> = React.memo(({
  visible,
  activeVideoId,
  fallbackDuration,
  playerReady,
  isPlaying,
  hasError,
  isCompactLandscape,
  getActivePlayer,
  onAudioUnlocked,
  clockHandleRef,
}) => {
  const [duration, setDuration] = useState(fallbackDuration > 0 ? fallbackDuration : 0);

  const trackRef = useRef<HTMLDivElement | null>(null);
  const trackLineRef = useRef<HTMLDivElement | null>(null);
  const timeLabelRef = useRef<HTMLSpanElement | null>(null);
  const durationLabelRef = useRef<HTMLSpanElement | null>(null);
  const fillBarRef = useRef<HTMLDivElement | null>(null);
  const thumbRef = useRef<HTMLDivElement | null>(null);

  const currentTimeRef = useRef<number>(0);
  const durationRef = useRef<number>(fallbackDuration > 0 ? fallbackDuration : 0);
  const isScrubbingRef = useRef<boolean>(false);
  const seekGraceRef = useRef<{ target: number; until: number } | null>(null);
  const onAudioUnlockedRef = useRef(onAudioUnlocked);
  onAudioUnlockedRef.current = onAudioUnlocked;

  const effectiveDuration = duration > 0 ? duration : fallbackDuration;
  durationRef.current = effectiveDuration;

  const applyVisualProgressToDom = useCallback((timeSec: number, durSec: number) => {
    const safeDur = durSec > 0 ? durSec : 0;
    const clamped = safeDur > 0 ? Math.max(0, Math.min(safeDur, timeSec)) : 0;
    currentTimeRef.current = clamped;
    const pct = safeDur > 0 ? Math.min(100, Math.max(0, (clamped / safeDur) * 100)) : 0;
    if (timeLabelRef.current) {
      timeLabelRef.current.textContent = formatPlaybackTime(clamped);
    }
    if (durationLabelRef.current) {
      durationLabelRef.current.textContent = formatPlaybackTime(safeDur);
    }
    if (fillBarRef.current) {
      fillBarRef.current.style.width = `${pct}%`;
    }
    if (thumbRef.current) {
      thumbRef.current.style.left = `${pct}%`;
    }
    if (trackRef.current) {
      trackRef.current.setAttribute('aria-valuenow', String(Math.round(clamped)));
      trackRef.current.setAttribute(
        'aria-valuetext',
        `${formatPlaybackTime(clamped)} de ${formatPlaybackTime(safeDur)}`
      );
    }
  }, []);

  const setScrubbingVisualState = useCallback((active: boolean) => {
    if (trackLineRef.current) {
      trackLineRef.current.style.height = active ? '8px' : '';
    }
    if (fillBarRef.current) {
      fillBarRef.current.style.transition = active ? 'none' : '';
    }
    if (thumbRef.current) {
      thumbRef.current.style.transition = active ? 'transform 100ms ease' : '';
      thumbRef.current.style.transform = active
        ? 'translate(-50%, -50%) scale(1.15)'
        : '';
    }
  }, []);

  useEffect(() => {
    clockHandleRef.current = {
      reset: (nextFallbackDuration = 0) => {
        isScrubbingRef.current = false;
        seekGraceRef.current = null;
        setScrubbingVisualState(false);
        const nextDur = nextFallbackDuration > 0 ? nextFallbackDuration : 0;
        durationRef.current = nextDur;
        setDuration(nextDur);
        applyVisualProgressToDom(0, nextDur);
      },
      syncTime: (seconds: number, force = false) => {
        if (isScrubbingRef.current || !Number.isFinite(seconds) || seconds < 0) return;
        const grace = seekGraceRef.current;
        if (grace && !force) {
          if (Date.now() > grace.until || Math.abs(seconds - grace.target) <= 1.5) {
            seekGraceRef.current = null;
            applyVisualProgressToDom(seconds, durationRef.current);
          }
          return;
        }
        if (force) {
          seekGraceRef.current = null;
        }
        if (force || Math.abs(currentTimeRef.current - seconds) >= 0.2) {
          applyVisualProgressToDom(seconds, durationRef.current);
        }
      },
      setDurationHint: (durationSeconds: number) => {
        if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) return;
        if (Math.abs(durationRef.current - durationSeconds) >= 0.5) {
          durationRef.current = durationSeconds;
          setDuration(durationSeconds);
          applyVisualProgressToDom(currentTimeRef.current, durationSeconds);
        }
      },
      syncToEnd: () => {
        if (durationRef.current > 0) {
          applyVisualProgressToDom(durationRef.current, durationRef.current);
        }
      },
    };
    return () => {
      clockHandleRef.current = null;
    };
  }, [applyVisualProgressToDom, clockHandleRef, setScrubbingVisualState]);

  useEffect(() => {
    isScrubbingRef.current = false;
    seekGraceRef.current = null;
    setScrubbingVisualState(false);
    const nextDur = fallbackDuration > 0 ? fallbackDuration : 0;
    durationRef.current = nextDur;
    setDuration(nextDur);
    applyVisualProgressToDom(0, nextDur);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeVideoId]);

  useEffect(() => {
    if (fallbackDuration > 0 && duration <= 0) {
      durationRef.current = fallbackDuration;
      setDuration(fallbackDuration);
      applyVisualProgressToDom(currentTimeRef.current, fallbackDuration);
    }
  }, [fallbackDuration, duration, applyVisualProgressToDom]);

  // Zero-React-render 250ms DOM progress sync (does not re-render feed or even this bar)
  useEffect(() => {
    if (!playerReady || !isPlaying) return;
    const interval = window.setInterval(() => {
      if (isScrubbingRef.current) return;
      const player = getActivePlayer();
      if (!player) return;
      try {
        const liveDuration = player.getDuration();
        let activeDur = durationRef.current;
        if (Number.isFinite(liveDuration) && liveDuration > 0 && Math.abs(activeDur - liveDuration) >= 0.5) {
          activeDur = liveDuration;
          durationRef.current = liveDuration;
          setDuration(liveDuration);
        }
        const liveCurrent = player.getCurrentTime();
        if (Number.isFinite(liveCurrent) && liveCurrent >= 0) {
          const grace = seekGraceRef.current;
          if (grace) {
            if (Date.now() > grace.until || Math.abs(liveCurrent - grace.target) <= 1.5) {
              seekGraceRef.current = null;
              applyVisualProgressToDom(liveCurrent, activeDur);
            }
          } else if (Math.abs(currentTimeRef.current - liveCurrent) >= 0.2) {
            applyVisualProgressToDom(liveCurrent, activeDur);
          }
        }
      } catch {
        // Ignore
      }
    }, 250);
    return () => window.clearInterval(interval);
  }, [playerReady, isPlaying, getActivePlayer, applyVisualProgressToDom]);

  const seekToSeconds = useCallback(
    (nextSeconds: number) => {
      const player = getActivePlayer();
      const total = durationRef.current;
      if (!player || !playerReady || total <= 0) return;

      const clamped = Math.max(0, Math.min(total, nextSeconds));
      onAudioUnlockedRef.current();
      seekGraceRef.current = { target: clamped, until: Date.now() + 900 };
      applyVisualProgressToDom(clamped, total);

      try {
        player.unMute();
        player.setVolume(100);
        player.seekTo(clamped, true);
      } catch {
        // Ignore transient seek errors
      }
    },
    [playerReady, getActivePlayer, applyVisualProgressToDom]
  );

  // Keyboard Left/Right (-10s / +10s) seeking when not typing inside inputs or modals
  useEffect(() => {
    const handleKeySeek = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable ||
          target.getAttribute('role') === 'slider')
      ) {
        return;
      }
      if (hasError || durationRef.current <= 0) return;
      if (document.querySelector('[role="dialog"]')) return;

      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        seekToSeconds(currentTimeRef.current - 10);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        seekToSeconds(currentTimeRef.current + 10);
      }
    };

    window.addEventListener('keydown', handleKeySeek);
    return () => window.removeEventListener('keydown', handleKeySeek);
  }, [hasError, seekToSeconds]);

  const computeSecondsFromClientX = useCallback((clientX: number) => {
    const track = trackRef.current;
    const total = durationRef.current;
    if (!track || total <= 0) return 0;
    const rect = track.getBoundingClientRect();
    if (rect.width <= 0) return 0;
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    return ratio * total;
  }, []);

  const handleTrackPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    if (durationRef.current <= 0 || hasError || !playerReady) return;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore
    }
    onAudioUnlockedRef.current();
    isScrubbingRef.current = true;
    setScrubbingVisualState(true);
    const nextSec = computeSecondsFromClientX(e.clientX);
    applyVisualProgressToDom(nextSec, durationRef.current);
  };

  const handleTrackPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    if (!isScrubbingRef.current) return;
    const nextSec = computeSecondsFromClientX(e.clientX);
    applyVisualProgressToDom(nextSec, durationRef.current);
  };

  const handleTrackPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    if (!isScrubbingRef.current) return;
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // Ignore
    }
    const finalSeconds = computeSecondsFromClientX(e.clientX);
    isScrubbingRef.current = false;
    setScrubbingVisualState(false);
    seekToSeconds(finalSeconds);
  };

  const handleTrackPointerCancel = (e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    isScrubbingRef.current = false;
    setScrubbingVisualState(false);
  };

  const handleTrackKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (durationRef.current <= 0 || hasError) return;
    const current = currentTimeRef.current;
    if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
      e.preventDefault();
      e.stopPropagation();
      seekToSeconds(current - 5);
    } else if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
      e.preventDefault();
      e.stopPropagation();
      seekToSeconds(current + 5);
    } else if (e.key === 'Home') {
      e.preventDefault();
      e.stopPropagation();
      seekToSeconds(0);
    } else if (e.key === 'End') {
      e.preventDefault();
      e.stopPropagation();
      seekToSeconds(durationRef.current);
    }
  };

  if (!visible) return null;

  const displayedTime =
    effectiveDuration > 0
      ? Math.max(0, Math.min(effectiveDuration, currentTimeRef.current))
      : 0;
  const progressPercent =
    effectiveDuration > 0
      ? Math.min(100, Math.max(0, (displayedTime / effectiveDuration) * 100))
      : 0;

  return (
    <div
      data-no-swipe="true"
      onTouchStart={(e) => e.stopPropagation()}
      onTouchMove={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      className="group/bar absolute inset-x-0 bottom-0 z-40 px-0 pt-2 pb-0"
    >
      <div className="pointer-events-none absolute left-1/2 -translate-x-1/2 bottom-full mb-1.5 flex items-center justify-center gap-1.5 font-mono tabular-nums text-[11px] leading-none px-2 py-1 rounded bg-black/90 border border-white/15 opacity-0 group-hover/bar:opacity-100 group-active/bar:opacity-100 transition-opacity shadow-lg">
        <span ref={timeLabelRef} className="text-white font-semibold">
          {formatPlaybackTime(displayedTime)}
        </span>
        <span className="text-zinc-400">/</span>
        <span ref={durationLabelRef} className="text-zinc-200">
          {formatPlaybackTime(effectiveDuration)}
        </span>
      </div>

      <div
        ref={trackRef}
        role="slider"
        tabIndex={0}
        aria-label="Barra de reprodução do vídeo"
        aria-valuemin={0}
        aria-valuemax={Math.round(effectiveDuration)}
        aria-valuenow={Math.round(displayedTime)}
        aria-valuetext={`${formatPlaybackTime(displayedTime)} de ${formatPlaybackTime(
          effectiveDuration
        )}`}
        onPointerDown={handleTrackPointerDown}
        onPointerMove={handleTrackPointerMove}
        onPointerUp={handleTrackPointerUp}
        onPointerCancel={handleTrackPointerCancel}
        onKeyDown={handleTrackKeyDown}
        className="relative w-full h-2 flex items-center cursor-pointer touch-none focus:outline-none focus-visible:ring-1 focus-visible:ring-white/80"
      >
        <div
          ref={trackLineRef}
          className="relative w-full bg-white/20 h-[2px] group-hover/bar:h-[4px] transition-[height] duration-100"
        >
          <div
            ref={fillBarRef}
            className="absolute inset-y-0 left-0 bg-[#FE2C55] pointer-events-none transition-[width] duration-250 ease-linear"
            style={{ width: `${progressPercent}%` }}
          />
          <div
            ref={thumbRef}
            aria-hidden="true"
            className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-3 h-3 rounded-full bg-white shadow-[0_0_6px_rgba(0,0,0,0.9)] pointer-events-none opacity-0 group-hover/bar:opacity-100 transition-[left,opacity] duration-150 ease-linear"
            style={{ left: `${progressPercent}%` }}
          />
        </div>
      </div>
    </div>
  );
});

export const ShortsFeedStage: React.FC<ShortsFeedStageProps> = React.memo(({
  items,
  activeIndex,
  audioUnlocked,
  autoAdvance,
  isRefreshing,
  isNativePipActive = false,
  isHorizontalMode = false,
  isCompactLandscape = false,
  prevCategoryLabel = null,
  nextCategoryLabel = null,
  savedSet,
  likedSet,
  followedKeysSet,
  commentCountsById,
  playbackRate = 1,
  cleanDisplayMode = false,
  onEnterCleanDisplay,
  onExitCleanDisplay,
  feedRef,
  onActiveIndexChange,
  onAudioUnlocked,
  onToggleSave,
  onToggleLike,
  onDoubleTapLike,
  onToggleFollow,
  onOpenComments,
  onOpenChannel,
  onSearchTag,
  onShare,
  onRefresh,
  onEnded,
  onUnplayableVideo,
  onStepCategory,
  onVideoPlaybackStarted,
  pipTriggerRef,
}) => {
  const [heartBursts, setHeartBursts] = useState<Array<{ id: number; x: number; y: number; rot: number }>>([]);
  const [expandedCaptionId, setExpandedCaptionId] = useState<string | null>(null);
  const [isHolding2x, setIsHolding2x] = useState(false);
  const [likePopTick, setLikePopTick] = useState(0);
  const [savePopTick, setSavePopTick] = useState(0);
  const lastTapTimeRef = useRef<number>(0);
  const singleTapTimerRef = useRef<number | null>(null);
  const hold2xTimerRef = useRef<number | null>(null);
  const holding2xActiveRef = useRef<boolean>(false);
  const heartBurstIdRef = useRef<number>(1);
  const playbackRateRef = useRef<number>(playbackRate);
  playbackRateRef.current = playbackRate;
  const playerSlotRef = useRef<HTMLDivElement | null>(null);
  const playerStageWrapperRef = useRef<HTMLDivElement | null>(null);
  const slotHostRefs = useRef<[HTMLDivElement | null, HTMLDivElement | null]>([null, null]);
  const slotMountRefs = useRef<[HTMLDivElement | null, HTMLDivElement | null]>([null, null]);
  const playersRef = useRef<[YTPlayer | null, YTPlayer | null]>([null, null]);
  const slotReadyRef = useRef<[boolean, boolean]>([false, false]);
  const slotCreatingRef = useRef<[boolean, boolean]>([false, false]);
  const slotVideoIdsRef = useRef<[string | null, string | null]>([null, null]);
  const slotPrimedRef = useRef<[boolean, boolean]>([false, false]);
  const slotPrebufferedRef = useRef<[boolean, boolean]>([false, false]);
  const slotKickAttemptedRef = useRef<[boolean, boolean]>([false, false]);
  const standbyFailedIdsRef = useRef<Set<string>>(new Set());
  const activeSlotRef = useRef<0 | 1>(0);
  const userPausedRef = useRef<boolean>(false);
  const ytApiRef = useRef<NonNullable<typeof window.YT> | null>(null);
  const pipWindowRef = useRef<DocumentPictureInPictureWindow | null>(null);
  const pipTitleElRef = useRef<HTMLDivElement | null>(null);
  const pipPlayBtnRef = useRef<HTMLButtonElement | null>(null);
  const pipNoticeTimerRef = useRef<number | null>(null);
  const clockHandleRef = useRef<PlaybackProgressBarHandle | null>(null);
  const pendingPoolRafRef = useRef<number | null>(null);
  const pendingPoolTargetIdRef = useRef<string | null>(null);
  const currentVideoIdRef = useRef<string | null>(null);
  const autoplayCheckTimerRef = useRef<number | null>(null);
  const premiereGuardTimerRef = useRef<number | null>(null);
  const errorSkipTimerRef = useRef<number | null>(null);
  const midBufferTimerRef = useRef<number | null>(null);
  const prewarmTimerRef = useRef<number | null>(null);
  const slotPrebufferTimeoutRef = useRef<number | null>(null);
  const loadStartedAtRef = useRef<number>(0);
  const hasEnteredPlayableStateRef = useRef<boolean>(false);
  const stallTrackerRef = useRef<{
    videoId: string;
    sinceMs: number;
    lastPos: number;
    playKicked: boolean;
    mutedKicked: boolean;
    seekNudged: boolean;
    reloaded: boolean;
  } | null>(null);
  const wheelLockUntilRef = useRef<number>(0);
  const horizontalWheelLockUntilRef = useRef<number>(0);
  const touchStartXRef = useRef<number | null>(null);
  const touchStartYRef = useRef<number | null>(null);
  const touchStartTimeRef = useRef<number>(0);
  const lastTouchXRef = useRef<number>(0);
  const lastTouchYRef = useRef<number>(0);
  const lastTouchTimeRef = useRef<number>(0);
  const gestureAxisRef = useRef<'pending' | 'vertical' | 'horizontal'>('pending');
  const velocityXRef = useRef<number>(0);
  const velocityYRef = useRef<number>(0);
  const dragOffsetPxRef = useRef<number>(0);
  const horizontalDragPxRef = useRef<number>(0);
  const rawHorizontalDeltaRef = useRef<number>(0);
  const touchDraggedRef = useRef<boolean>(false);
  const pullDistanceRef = useRef<number>(0);
  const peakPullDistanceRef = useRef<number>(0);
  const longPullRefreshArmedRef = useRef<boolean>(false);
  const lastWheelTimeRef = useRef<number>(0);
  const lastWheelAbsDeltaRef = useRef<number>(0);
  const mouseDragStartXRef = useRef<number | null>(null);
  const mouseDragStartYRef = useRef<number | null>(null);
  const mouseDragLastXRef = useRef<number>(0);
  const mouseDragLastTimeRef = useRef<number>(0);
  const mouseVelocityXRef = useRef<number>(0);
  const mouseDragAxisRef = useRef<'pending' | 'horizontal' | 'ignored'>('pending');
  const slideTimerRef = useRef<number | null>(null);
  const renderedIndexRef = useRef<number>(activeIndex);
  const prevFirstItemIdRef = useRef<string | null>(items[0]?.id ?? null);
  const prevRenderedVideoIdRef = useRef<string | null>(items[activeIndex]?.id ?? items[0]?.id ?? null);
  const trackContainerRef = useRef<HTMLDivElement | null>(null);
  const pullIndicatorRef = useRef<HTMLDivElement | null>(null);
  const pullIconRef = useRef<SVGSVGElement | null>(null);
  const dragRafRef = useRef<number | null>(null);
  const isDraggingRef = useRef<boolean>(false);
  const isActivelyDisplacedRef = useRef<boolean>(false);
  const pullShowRef = useRef<boolean>(false);
  const pullReadyRef = useRef<boolean>(false);

  const [playerReady, setPlayerReady] = useState(false);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isVideoVisible, setIsVideoVisible] = useState(false);
  const [isDocPipActive, setIsDocPipActive] = useState(false);
  const [pipNotice, setPipNotice] = useState<string | null>(null);
  const [showPullDragIndicator, setShowPullDragIndicator] = useState(false);
  const [readyToRefresh, setReadyToRefresh] = useState(false);
  const [isActivelyDisplaced, setIsActivelyDisplaced] = useState(false);
  const [isSliding, setIsSliding] = useState(false);
  const [hasError, setHasError] = useState(false);
  const [showBufferingSpinner, setShowBufferingSpinner] = useState(false);
  const [feedbackState, setFeedbackState] = useState<'play' | 'pause' | null>(null);

  const activeShort = items[activeIndex] ?? items[0] ?? null;
  const activeVideoId = activeShort?.id ?? null;
  const fallbackDuration =
    activeShort?.durationSeconds && activeShort.durationSeconds > 0
      ? activeShort.durationSeconds
      : 0;

  const activeVideoIdRef = useRef<string | null>(activeVideoId);
  const activeIndexRef = useRef(activeIndex);
  const itemsLengthRef = useRef(items.length);
  const audioUnlockedRef = useRef(audioUnlocked);
  const autoAdvanceRef = useRef(autoAdvance);
  const isRefreshingRef = useRef(isRefreshing);
  const fallbackDurationRef = useRef(fallbackDuration);
  const hasErrorRef = useRef(hasError);
  const hasPlayedCurrentVideoRef = useRef(false);
  const prevCategoryLabelRef = useRef<string | null>(prevCategoryLabel);
  const nextCategoryLabelRef = useRef<string | null>(nextCategoryLabel);
  const onEndedRef = useRef(onEnded);
  const onUnplayableVideoRef = useRef(onUnplayableVideo);
  const onRefreshRef = useRef(onRefresh);
  const onAudioUnlockedRef = useRef(onAudioUnlocked);
  const onActiveIndexChangeRef = useRef(onActiveIndexChange);
  const onStepCategoryRef = useRef(onStepCategory);
  const onVideoPlaybackStartedRef = useRef(onVideoPlaybackStarted);

  activeVideoIdRef.current = activeVideoId;
  activeIndexRef.current = activeIndex;
  itemsLengthRef.current = items.length;
  audioUnlockedRef.current = audioUnlocked;
  autoAdvanceRef.current = autoAdvance;
  isRefreshingRef.current = isRefreshing;
  fallbackDurationRef.current = fallbackDuration;
  hasErrorRef.current = hasError;
  prevCategoryLabelRef.current = prevCategoryLabel;
  nextCategoryLabelRef.current = nextCategoryLabel;
  onEndedRef.current = onEnded;
  onUnplayableVideoRef.current = onUnplayableVideo;
  onRefreshRef.current = onRefresh;
  onAudioUnlockedRef.current = onAudioUnlocked;
  onActiveIndexChangeRef.current = onActiveIndexChange;
  onStepCategoryRef.current = onStepCategory;
  onVideoPlaybackStartedRef.current = onVideoPlaybackStarted;

  const currentFirstItemId = items[0]?.id ?? null;
  const indexDeltaFromLastRender = activeIndex - renderedIndexRef.current;
  const didActiveVideoChange = activeVideoId !== prevRenderedVideoIdRef.current;
  const isListReset =
    currentFirstItemId !== prevFirstItemIdRef.current &&
    didActiveVideoChange;
  const isBigNonAdjacentJump =
    indexDeltaFromLastRender !== 0 &&
    (!didActiveVideoChange || Math.abs(indexDeltaFromLastRender) > 1 || isListReset);
  const isPendingAdjacentSlide =
    didActiveVideoChange &&
    Math.abs(indexDeltaFromLastRender) === 1 &&
    !isListReset;

  const triggerSlideWindow = useCallback((durationMs = 260) => {
    if (slideTimerRef.current) {
      window.clearTimeout(slideTimerRef.current);
      slideTimerRef.current = null;
    }
    setIsSliding(true);
    slideTimerRef.current = window.setTimeout(() => {
      slideTimerRef.current = null;
      setIsSliding(false);
    }, durationMs);
  }, []);

  const syncDragVisualsToDom = useCallback(() => {
    dragRafRef.current = null;
    const trackEl = trackContainerRef.current;
    if (trackEl) {
      trackEl.style.transform = `translate3d(${horizontalDragPxRef.current}px, calc(${
        -activeIndexRef.current * 100
      }% + ${dragOffsetPxRef.current}px), 0)`;
    }

    const nextDisplaced =
      isDraggingRef.current &&
      (Math.abs(dragOffsetPxRef.current) > 6 || Math.abs(horizontalDragPxRef.current) > 6);
    if (nextDisplaced !== isActivelyDisplacedRef.current) {
      isActivelyDisplacedRef.current = nextDisplaced;
      setIsActivelyDisplaced(nextDisplaced);
    }

    const pulled = pullDistanceRef.current;
    const nextPullShow = pulled > 16;
    if (nextPullShow !== pullShowRef.current) {
      pullShowRef.current = nextPullShow;
      setShowPullDragIndicator(nextPullShow);
    }
    const nextPullReady = pulled >= PULL_REFRESH_THRESHOLD;
    if (nextPullReady !== pullReadyRef.current) {
      pullReadyRef.current = nextPullReady;
      setReadyToRefresh(nextPullReady);
    }

    const pullEl = pullIndicatorRef.current;
    if (pullEl && !isRefreshingRef.current) {
      const pullTranslateY = Math.min(64, Math.round(pulled * 0.45)) - 6;
      pullEl.style.transform = `translate3d(-50%, ${pullTranslateY}px, 0)`;
    }
    if (pullIconRef.current && !isRefreshingRef.current) {
      const deg = Math.round(Math.min(1, pulled / PULL_REFRESH_THRESHOLD) * 220);
      pullIconRef.current.style.transform = `rotate(${deg}deg)`;
    }
  }, []);

  const scheduleDragDomSync = useCallback(() => {
    if (dragRafRef.current !== null) return;
    dragRafRef.current = window.requestAnimationFrame(syncDragVisualsToDom);
  }, [syncDragVisualsToDom]);

  const pendingCategorySlideDirRef = useRef<-1 | 1 | null>(null);
  const categorySlideClearTimerRef = useRef<number | null>(null);

  useLayoutEffect(() => {
    const trackEl = trackContainerRef.current;
    if (!isDraggingRef.current && trackEl) {
      const categoryEntryDir = pendingCategorySlideDirRef.current;
      if (categoryEntryDir !== null && didActiveVideoChange) {
        pendingCategorySlideDirRef.current = null;
        const startOffsetPx = categoryEntryDir * 56;
        trackEl.style.transition = 'none';
        trackEl.style.transform = `translate3d(${startOffsetPx}px, calc(${-activeIndex * 100}% + 0px), 0)`;
        if (categorySlideClearTimerRef.current) {
          window.clearTimeout(categorySlideClearTimerRef.current);
          categorySlideClearTimerRef.current = null;
        }
        window.requestAnimationFrame(() => {
          if (!isDraggingRef.current && trackContainerRef.current) {
            trackContainerRef.current.style.transition =
              'transform 140ms cubic-bezier(0.22, 1, 0.36, 1)';
            trackContainerRef.current.style.transform = `translate3d(0px, calc(${-activeIndex * 100}% + 0px), 0)`;
            categorySlideClearTimerRef.current = window.setTimeout(() => {
              categorySlideClearTimerRef.current = null;
              if (!isDraggingRef.current && trackContainerRef.current) {
                trackContainerRef.current.style.transition = '';
              }
            }, 150);
          }
        });
      } else if (isBigNonAdjacentJump) {
        trackEl.style.transition = 'none';
        trackEl.style.transform = `translate3d(0px, calc(${-activeIndex * 100}% + 0px), 0)`;
        window.requestAnimationFrame(() => {
          if (!isDraggingRef.current && trackContainerRef.current) {
            trackContainerRef.current.style.transition = '';
          }
        });
      } else {
        trackEl.style.transition = '';
        trackEl.style.transform = `translate3d(0px, calc(${-activeIndex * 100}% + 0px), 0)`;
      }
    }
  }, [activeIndex, didActiveVideoChange, isBigNonAdjacentJump, isSliding, items.length]);

  useLayoutEffect(() => {
    if (!isDraggingRef.current && pullIndicatorRef.current) {
      const pullY = isRefreshing ? 14 : -6;
      pullIndicatorRef.current.style.transform = `translate3d(-50%, ${pullY}px, 0)`;
    }
  }, [isRefreshing]);

  useEffect(() => {
    return () => {
      if (slideTimerRef.current) {
        window.clearTimeout(slideTimerRef.current);
        slideTimerRef.current = null;
      }
      if (categorySlideClearTimerRef.current) {
        window.clearTimeout(categorySlideClearTimerRef.current);
        categorySlideClearTimerRef.current = null;
      }
      if (pendingPoolRafRef.current !== null) {
        window.cancelAnimationFrame(pendingPoolRafRef.current);
        pendingPoolRafRef.current = null;
      }
      if (slotPrebufferTimeoutRef.current !== null) {
        window.clearTimeout(slotPrebufferTimeoutRef.current);
        slotPrebufferTimeoutRef.current = null;
      }
      if (dragRafRef.current !== null) {
        window.cancelAnimationFrame(dragRafRef.current);
        dragRafRef.current = null;
      }
    };
  }, []);

  const getActivePlayer = useCallback((): YTPlayer | null => {
    const slot = activeSlotRef.current;
    return slotReadyRef.current[slot] ? playersRef.current[slot] : null;
  }, []);

  const applySlotLayerStyles = useCallback(() => {
    const activeSlot = activeSlotRef.current;
    const standbySlot: 0 | 1 = activeSlot === 0 ? 1 : 0;
    const activeHost = slotHostRefs.current[activeSlot];
    const standbyHost = slotHostRefs.current[standbySlot];
    if (activeHost) {
      activeHost.style.zIndex = '2';
      activeHost.style.opacity = '1';
      activeHost.style.backgroundColor = '#000';
    }
    if (standbyHost) {
      standbyHost.style.zIndex = '1';
      standbyHost.style.opacity = '0.01';
      standbyHost.style.backgroundColor = '#000';
    }
  }, []);

  const resetPlaybackClock = useCallback((nextFallbackDuration = 0) => {
    clockHandleRef.current?.reset(nextFallbackDuration);
  }, []);

  const silenceCurrentVideoImmediately = useCallback(
    (stopPlayer = true) => {
      if (pendingPoolRafRef.current !== null) {
        window.cancelAnimationFrame(pendingPoolRafRef.current);
        pendingPoolRafRef.current = null;
      }
      pendingPoolTargetIdRef.current = null;
      hasEnteredPlayableStateRef.current = false;
      hasPlayedCurrentVideoRef.current = false;
      stallTrackerRef.current = null;
      setIsVideoVisible(false);
      setIsPlaying(false);
      setShowBufferingSpinner(true);
      resetPlaybackClock(0);
      if (autoplayCheckTimerRef.current) {
        window.clearTimeout(autoplayCheckTimerRef.current);
        autoplayCheckTimerRef.current = null;
      }
      if (premiereGuardTimerRef.current) {
        window.clearTimeout(premiereGuardTimerRef.current);
        premiereGuardTimerRef.current = null;
      }
      if (errorSkipTimerRef.current) {
        window.clearTimeout(errorSkipTimerRef.current);
        errorSkipTimerRef.current = null;
      }
      if (midBufferTimerRef.current) {
        window.clearTimeout(midBufferTimerRef.current);
        midBufferTimerRef.current = null;
      }
      if (!stopPlayer) return;
      for (const slot of [0, 1] as const) {
        const player = slotReadyRef.current[slot] ? playersRef.current[slot] : null;
        if (!player) continue;
        try {
          player.mute();
          player.pauseVideo();
        } catch {
          // Ignore if player is still initializing
        }
      }
    },
    [resetPlaybackClock]
  );

  const playerReadyRef = useRef(playerReady);
  playerReadyRef.current = playerReady;
  const activateVideoInPoolRef = useRef<
    ((videoId: string, YTStates?: { PLAYING: number; BUFFERING: number; CUED?: number }) => void) | null
  >(null);

  const jumpToSlide = useCallback(
    (nextIndex: number) => {
      const clamped = Math.max(0, Math.min(items.length - 1, nextIndex));
      if (clamped === activeIndexRef.current) return;

      if (pendingPoolRafRef.current !== null) {
        window.cancelAnimationFrame(pendingPoolRafRef.current);
        pendingPoolRafRef.current = null;
      }
      pendingPoolTargetIdRef.current = null;

      const isAdjacent = Math.abs(clamped - activeIndexRef.current) === 1;
      audioUnlockedRef.current = true;
      onAudioUnlockedRef.current();

      const nextItem = items[clamped];
      const standbySlot: 0 | 1 = activeSlotRef.current === 0 ? 1 : 0;
      const hasReadyStandby = Boolean(
        nextItem?.id &&
        slotReadyRef.current[standbySlot] &&
        playersRef.current[standbySlot] &&
        slotVideoIdsRef.current[standbySlot] === nextItem.id &&
        slotPrimedRef.current[standbySlot]
      );

      if (!hasReadyStandby) {
        silenceCurrentVideoImmediately(true);
      }

      // Update active refs before pool activation so instant YouTube state events aren't misattributed
      activeIndexRef.current = clamped;
      if (nextItem?.id) {
        activeVideoIdRef.current = nextItem.id;
      }

      if (nextItem?.id && playerReadyRef.current && currentVideoIdRef.current !== nextItem.id) {
        if (isAdjacent && !hasReadyStandby) {
          // Kick off video fetch on the very next paint frame (~16ms) so slide motion starts smoothly without dead wait
          const deferredId = nextItem.id;
          pendingPoolTargetIdRef.current = deferredId;
          pendingPoolRafRef.current = window.requestAnimationFrame(() => {
            pendingPoolRafRef.current = null;
            if (activeVideoIdRef.current !== deferredId) return;
            pendingPoolTargetIdRef.current = null;
            activateVideoInPoolRef.current?.(deferredId, ytApiRef.current?.PlayerState);
          });
        } else {
          activateVideoInPoolRef.current?.(nextItem.id, ytApiRef.current?.PlayerState);
        }
      }

      if (isAdjacent) {
        triggerSlideWindow(155);
      }
      onActiveIndexChangeRef.current(clamped);
    },
    [items, silenceCurrentVideoImmediately, triggerSlideWindow]
  );

  // Sync rendered index/video ref & animate adjacent slide changes triggered externally
  useEffect(() => {
    const prevIdx = renderedIndexRef.current;
    const prevFirst = prevFirstItemIdRef.current;
    const prevVid = prevRenderedVideoIdRef.current;
    const delta = activeIndex - prevIdx;
    const videoChanged = activeVideoId !== prevVid;
    const listChanged = currentFirstItemId !== prevFirst && videoChanged;

    renderedIndexRef.current = activeIndex;
    prevFirstItemIdRef.current = currentFirstItemId;
    prevRenderedVideoIdRef.current = activeVideoId;

    if (videoChanged && Math.abs(delta) === 1 && !listChanged) {
      triggerSlideWindow(155);
    }
  }, [activeIndex, activeVideoId, currentFirstItemId, triggerSlideWindow]);

  const startPlaybackOnSlot = useCallback(
    (
      slotIdx: 0 | 1,
      player: YTPlayer,
      videoId: string,
      isFirstMount: boolean,
      YTStates?: { PLAYING: number; BUFFERING: number; CUED?: number }
    ) => {
      activeSlotRef.current = slotIdx;
      slotVideoIdsRef.current[slotIdx] = videoId;
      slotPrimedRef.current[slotIdx] = false;
      slotPrebufferedRef.current[slotIdx] = false;
      currentVideoIdRef.current = videoId;
      loadStartedAtRef.current = Date.now();
      userPausedRef.current = false;
      hasEnteredPlayableStateRef.current = false;
      hasPlayedCurrentVideoRef.current = false;
      stallTrackerRef.current = null;
      applySlotLayerStyles();
      setHasError(false);
      setIsVideoVisible(false);
      setShowBufferingSpinner(true);
      resetPlaybackClock(fallbackDurationRef.current);

      if (autoplayCheckTimerRef.current) {
        window.clearTimeout(autoplayCheckTimerRef.current);
        autoplayCheckTimerRef.current = null;
      }
      if (premiereGuardTimerRef.current) {
        window.clearTimeout(premiereGuardTimerRef.current);
        premiereGuardTimerRef.current = null;
      }
      if (errorSkipTimerRef.current) {
        window.clearTimeout(errorSkipTimerRef.current);
        errorSkipTimerRef.current = null;
      }
      if (midBufferTimerRef.current) {
        window.clearTimeout(midBufferTimerRef.current);
        midBufferTimerRef.current = null;
      }

      try {
        const isNative = isNativeCapacitorApp();
        const shouldStartUnmuted = audioUnlockedRef.current || isNative;
        if (shouldStartUnmuted) {
          player.unMute();
          player.setVolume(100);
        } else {
          player.mute();
        }
        if (isFirstMount) {
          const initialState = player.getPlayerState();
          const isInitialPlaying = YTStates
            ? initialState === YTStates.PLAYING
            : initialState === 1;
          const isInitialBuffering = YTStates
            ? initialState === YTStates.BUFFERING
            : initialState === 3;
          const isInitialCued =
            YTStates?.CUED !== undefined ? initialState === YTStates.CUED : initialState === 5;
          if (isInitialPlaying) {
            hasEnteredPlayableStateRef.current = true;
            hasPlayedCurrentVideoRef.current = true;
            setIsPlaying(true);
            setIsVideoVisible(true);
            setShowBufferingSpinner(false);
            onVideoPlaybackStartedRef.current?.(videoId);
          } else if (isInitialBuffering) {
            hasEnteredPlayableStateRef.current = true;
          } else if (isInitialCued) {
            player.playVideo();
          }
        } else {
          player.loadVideoById({ videoId, startSeconds: 0 });
        }

        // Active fallback whenever player stays stalled in UNSTARTED/CUED after initial handshake
        autoplayCheckTimerRef.current = window.setTimeout(() => {
          if (
            activeVideoIdRef.current !== videoId ||
            userPausedRef.current ||
            hasPlayedCurrentVideoRef.current
          ) {
            return;
          }
          try {
            const state = player.getPlayerState();
            const isStarted = YTStates
              ? state === YTStates.PLAYING || state === YTStates.BUFFERING
              : state === 1 || state === 3;
            if (!isStarted) {
              if (!isNative && !audioUnlockedRef.current) {
                player.mute();
              }
              player.playVideo();
            } else if (shouldStartUnmuted) {
              onAudioUnlockedRef.current();
            }
          } catch {
            // Ignore transient state errors
          }
        }, 650);

        // Conservative guard for genuine upcoming Premieres/streams only (never skip known-duration videos on slow networks)
        if (fallbackDurationRef.current <= 0) {
          premiereGuardTimerRef.current = window.setTimeout(() => {
            premiereGuardTimerRef.current = null;
            if (
              activeVideoIdRef.current !== videoId ||
              hasEnteredPlayableStateRef.current ||
              hasErrorRef.current
            ) {
              return;
            }
            try {
              const state = player.getPlayerState();
              const liveDur = player.getDuration();
              if (state === 1 || state === 3 || (Number.isFinite(liveDur) && liveDur > 0)) {
                hasEnteredPlayableStateRef.current = true;
                return;
              }
              const online =
                typeof navigator === 'undefined' || navigator.onLine !== false;
              if (
                online &&
                itemsLengthRef.current > 1 &&
                (!Number.isFinite(liveDur) || liveDur <= 0) &&
                (state === -1 || state === 5)
              ) {
                if (onUnplayableVideoRef.current) {
                  onUnplayableVideoRef.current(videoId);
                } else {
                  onEndedRef.current();
                }
              }
            } catch {
              // Ignore transient state reads
            }
          }, 8500);
        }
      } catch {
        // Ignore transient play errors
      }
    },
    [applySlotLayerStyles, resetPlaybackClock]
  );

  const activateVideoInPool = useCallback(
    (
      videoId: string,
      YTStates?: { PLAYING: number; BUFFERING: number; CUED?: number }
    ) => {
      if (pendingPoolRafRef.current !== null) {
        window.cancelAnimationFrame(pendingPoolRafRef.current);
        pendingPoolRafRef.current = null;
      }
      if (slotPrebufferTimeoutRef.current !== null) {
        window.clearTimeout(slotPrebufferTimeoutRef.current);
        slotPrebufferTimeoutRef.current = null;
      }
      pendingPoolTargetIdRef.current = null;

      const activeSlot = activeSlotRef.current;
      const standbySlot: 0 | 1 = activeSlot === 0 ? 1 : 0;
      const standbyPlayer = slotReadyRef.current[standbySlot] ? playersRef.current[standbySlot] : null;
      const activePlayer = slotReadyRef.current[activeSlot] ? playersRef.current[activeSlot] : null;

      let standbyLoadedId: string | undefined;
      if (standbyPlayer) {
        try {
          standbyLoadedId = standbyPlayer.getVideoData?.()?.video_id;
        } catch {
          standbyLoadedId = undefined;
        }
      }
      const standbyMatchesTarget =
        Boolean(standbyPlayer) &&
        slotVideoIdsRef.current[standbySlot] === videoId &&
        (!standbyLoadedId || standbyLoadedId === videoId);

      if (standbyPlayer && standbyMatchesTarget) {
        // Immediately silence & pause outgoing slot while preserving it for reuse
        if (activePlayer) {
          slotPrimedRef.current[activeSlot] = false;
          slotPrebufferedRef.current[activeSlot] = false;
          try {
            activePlayer.mute();
            activePlayer.pauseVideo();
          } catch {
            // Ignore
          }
        }

        const wasPrimed = slotPrimedRef.current[standbySlot];
        const wasPrebuffered = slotPrebufferedRef.current[standbySlot];
        slotPrimedRef.current[standbySlot] = false;
        slotPrebufferedRef.current[standbySlot] = false;
        activeSlotRef.current = standbySlot;
        currentVideoIdRef.current = videoId;
        loadStartedAtRef.current = Date.now();
        userPausedRef.current = false;
        stallTrackerRef.current = null;
        applySlotLayerStyles();
        setHasError(false);
        resetPlaybackClock(fallbackDurationRef.current);

        if (autoplayCheckTimerRef.current) {
          window.clearTimeout(autoplayCheckTimerRef.current);
          autoplayCheckTimerRef.current = null;
        }
        if (premiereGuardTimerRef.current) {
          window.clearTimeout(premiereGuardTimerRef.current);
          premiereGuardTimerRef.current = null;
        }
        if (errorSkipTimerRef.current) {
          window.clearTimeout(errorSkipTimerRef.current);
          errorSkipTimerRef.current = null;
        }
        if (midBufferTimerRef.current) {
          window.clearTimeout(midBufferTimerRef.current);
          midBufferTimerRef.current = null;
        }

        hasEnteredPlayableStateRef.current = wasPrimed;
        hasPlayedCurrentVideoRef.current = false;
        setIsVideoVisible(false);
        setShowBufferingSpinner(!wasPrimed);

        try {
          const isNative = isNativeCapacitorApp();
          const shouldStartUnmuted = audioUnlockedRef.current || isNative;
          if (shouldStartUnmuted) {
            standbyPlayer.unMute();
            standbyPlayer.setVolume(100);
          } else {
            standbyPlayer.mute();
          }

          const liveDur = standbyPlayer.getDuration?.();
          if (Number.isFinite(liveDur) && liveDur > 0) {
            clockHandleRef.current?.setDurationHint(liveDur);
          }
          const st = standbyPlayer.getPlayerState();
          const cur = standbyPlayer.getCurrentTime?.();
          if (typeof cur === 'number' && cur > (wasPrebuffered ? 0.45 : 0.65)) {
            clockHandleRef.current?.syncTime(0, true);
            standbyPlayer.seekTo(0, false);
          }
          if (st !== 1) {
            standbyPlayer.playVideo();
            if (wasPrimed || wasPrebuffered) {
              midBufferTimerRef.current = window.setTimeout(() => {
                midBufferTimerRef.current = null;
                if (activeVideoIdRef.current !== videoId || hasPlayedCurrentVideoRef.current) return;
                setShowBufferingSpinner(true);
              }, 220);
            }
          } else {
            hasPlayedCurrentVideoRef.current = true;
            setIsPlaying(true);
            setIsVideoVisible(true);
            setShowBufferingSpinner(false);
            onVideoPlaybackStartedRef.current?.(videoId);
          }

          autoplayCheckTimerRef.current = window.setTimeout(() => {
            if (activeVideoIdRef.current !== videoId || userPausedRef.current) return;
            try {
              const checkSt = standbyPlayer.getPlayerState();
              if (checkSt !== 1 && checkSt !== 3) {
                standbyPlayer.playVideo();
              } else if (checkSt === 1) {
                hasEnteredPlayableStateRef.current = true;
                hasPlayedCurrentVideoRef.current = true;
                setIsPlaying(true);
                setIsVideoVisible(true);
                setShowBufferingSpinner(false);
                onVideoPlaybackStartedRef.current?.(videoId);
              }
            } catch {
              // Ignore
            }
          }, wasPrimed ? 360 : 650);
        } catch {
          // Fallback to clean loadVideoById if standby handle threw
          startPlaybackOnSlot(standbySlot, standbyPlayer, videoId, false, YTStates);
        }
        return;
      }

      // Mute & pause standby slot if active slot takes a non-prebuffered target
      if (standbyPlayer) {
        slotPrimedRef.current[standbySlot] = false;
        slotPrebufferedRef.current[standbySlot] = false;
        try {
          standbyPlayer.mute();
          standbyPlayer.pauseVideo();
        } catch {
          // Ignore
        }
      }

      if (activePlayer) {
        startPlaybackOnSlot(activeSlot, activePlayer, videoId, false, YTStates);
      }
    },
    [applySlotLayerStyles, resetPlaybackClock, startPlaybackOnSlot]
  );

  activateVideoInPoolRef.current = activateVideoInPool;

  // Sync visual visibility & buffering spinner whenever the active video changes
  useEffect(() => {
    let alreadyPlayingThisVideo = false;
    try {
      const p = getActivePlayer();
      if (p && activeVideoId && currentVideoIdRef.current === activeVideoId) {
        const st = p.getPlayerState();
        const lid = p.getVideoData?.()?.video_id;
        const matchesActive = lid ? lid === activeVideoId : true;
        alreadyPlayingThisVideo = matchesActive && st === 1;
        if (alreadyPlayingThisVideo) {
          onVideoPlaybackStartedRef.current?.(activeVideoId);
        }
      }
    } catch {
      // Ignore transient state errors
    }

    const hasPendingPrimedGrace = Boolean(midBufferTimerRef.current);
    hasPlayedCurrentVideoRef.current = alreadyPlayingThisVideo;
    setIsVideoVisible(alreadyPlayingThisVideo);
    setIsPlaying(alreadyPlayingThisVideo);
    clockHandleRef.current?.reset(fallbackDuration);
    setShowBufferingSpinner(Boolean(activeVideoId) && !alreadyPlayingThisVideo && !hasPendingPrimedGrace);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeVideoId]);

  // Safety & stall-recovery watchdog: reveals playing video immediately AND recovers stalled CUED/BUFFERING states
  useEffect(() => {
    if (!playerReady || !activeVideoId || hasError || (isVideoVisible && !showBufferingSpinner && isPlaying)) {
      return;
    }
    const watchdog = window.setInterval(() => {
      const player = getActivePlayer();
      if (!player || activeVideoIdRef.current !== activeVideoId || currentVideoIdRef.current !== activeVideoId) {
        return;
      }
      try {
        const state = player.getPlayerState();
        const loadedId = player.getVideoData?.()?.video_id;
        const now = Date.now();
        const elapsed = now - loadStartedAtRef.current;
        const matchesActive = loadedId
          ? loadedId === activeVideoId || elapsed >= 350
          : elapsed >= 120;
        if (!matchesActive) return;

        if (state === 1) {
          stallTrackerRef.current = null;
          if (midBufferTimerRef.current) {
            window.clearTimeout(midBufferTimerRef.current);
            midBufferTimerRef.current = null;
          }
          hasEnteredPlayableStateRef.current = true;
          hasPlayedCurrentVideoRef.current = true;
          setIsPlaying(true);
          setIsVideoVisible(true);
          setShowBufferingSpinner(false);
          onVideoPlaybackStartedRef.current?.(activeVideoId);
          return;
        }

        if (userPausedRef.current) {
          stallTrackerRef.current = null;
          return;
        }

        const rawPos = player.getCurrentTime?.();
        const curPos = typeof rawPos === 'number' && Number.isFinite(rawPos) && rawPos >= 0 ? rawPos : 0;

        if (
          !stallTrackerRef.current ||
          stallTrackerRef.current.videoId !== activeVideoId ||
          Math.abs(curPos - stallTrackerRef.current.lastPos) > 0.2
        ) {
          stallTrackerRef.current = {
            videoId: activeVideoId,
            sinceMs: now,
            lastPos: curPos,
            playKicked: false,
            mutedKicked: false,
            seekNudged: false,
            reloaded: false,
          };
          return;
        }

        const tracker = stallTrackerRef.current;
        const stalledMs = now - tracker.sinceMs;

        if (state === 5 || state === -1 || state === 2) {
          if (stalledMs >= 450 && !tracker.playKicked) {
            tracker.playKicked = true;
            player.playVideo();
          } else if (stalledMs >= 1250 && !tracker.mutedKicked) {
            tracker.mutedKicked = true;
            player.mute();
            player.playVideo();
          }
        } else if (state === 3) {
          if (stalledMs >= 1200) {
            const standbySlot: 0 | 1 = activeSlotRef.current === 0 ? 1 : 0;
            const standbyPlayer = slotReadyRef.current[standbySlot] ? playersRef.current[standbySlot] : null;
            if (standbyPlayer) {
              try {
                standbyPlayer.pauseVideo();
              } catch {
                // Ignore
              }
            }
          }
          if (stalledMs >= 3600 && !tracker.seekNudged) {
            tracker.seekNudged = true;
            player.seekTo(Math.max(0, curPos), true);
            player.playVideo();
          } else if (stalledMs >= 7200 && !tracker.reloaded && !hasPlayedCurrentVideoRef.current) {
            tracker.reloaded = true;
            player.loadVideoById({ videoId: activeVideoId, startSeconds: Math.max(0, curPos) });
          }
        }
      } catch {
        // Ignore transient state errors
      }
    }, 150);
    return () => window.clearInterval(watchdog);
  }, [playerReady, activeVideoId, hasError, isVideoVisible, showBufferingSpinner, isPlaying, getActivePlayer]);

  const ensureSlotCreated = useCallback(
    (
      slotIdx: 0 | 1,
      YT: NonNullable<typeof window.YT>,
      initialVid: string,
      cancelledCheck: () => boolean
    ) => {
      const mountNode = slotMountRefs.current[slotIdx];
      if (!mountNode || slotCreatingRef.current[slotIdx] || playersRef.current[slotIdx]) {
        return;
      }
      slotCreatingRef.current[slotIdx] = true;
      slotVideoIdsRef.current[slotIdx] = initialVid;
      slotPrimedRef.current[slotIdx] = false;
      slotPrebufferedRef.current[slotIdx] = false;
      slotKickAttemptedRef.current[slotIdx] = false;

      const isActiveSlotAtCreation = slotIdx === activeSlotRef.current;
      const startMuted = !isActiveSlotAtCreation || (!isNativeCapacitorApp() && !audioUnlockedRef.current);

      const player = new YT.Player(mountNode, {
        videoId: initialVid,
        width: '100%',
        height: '100%',
        playerVars: {
          autoplay: isActiveSlotAtCreation ? 1 : 0,
          controls: 0,
          disablekb: 1,
          enablejsapi: 1,
          cc_load_policy: 0,
          fs: 0,
          iv_load_policy: 3,
          modestbranding: 1,
          playsinline: 1,
          rel: 0,
          hl: 'pt',
          mute: startMuted ? 1 : 0,
          origin: window.location.origin,
        },
        events: {
          onReady: (event) => {
            if (cancelledCheck()) {
              try {
                event.target.destroy();
              } catch {
                // Ignore
              }
              return;
            }
            playersRef.current[slotIdx] = event.target;
            slotReadyRef.current[slotIdx] = true;

            if (slotIdx === 0) {
              setPlayerReady(true);
            }

            if (slotIdx !== activeSlotRef.current) {
              // Standby slot initialized: ALWAYS stay muted; pre-buffer first frames on fast connections, otherwise cue metadata only
              try {
                event.target.mute();
              } catch {
                // Ignore
              }
              const assignedId = slotVideoIdsRef.current[slotIdx];
              const allowPrebuffer = canPrebufferStandby();
              if (assignedId && assignedId !== initialVid) {
                try {
                  if (allowPrebuffer) {
                    event.target.loadVideoById({ videoId: assignedId, startSeconds: 0 });
                    if (slotPrebufferTimeoutRef.current !== null) {
                      window.clearTimeout(slotPrebufferTimeoutRef.current);
                    }
                    slotPrebufferTimeoutRef.current = window.setTimeout(() => {
                      slotPrebufferTimeoutRef.current = null;
                      if (slotIdx === activeSlotRef.current) return;
                      try {
                        event.target.mute();
                        event.target.pauseVideo();
                      } catch {
                        // Ignore
                      }
                    }, 3500);
                  } else {
                    event.target.cueVideoById({ videoId: assignedId, startSeconds: 0 });
                  }
                } catch {
                  // Ignore
                }
              } else if (assignedId) {
                try {
                  const st = event.target.getPlayerState();
                  if (st === YT.PlayerState.PLAYING) {
                    slotPrimedRef.current[slotIdx] = true;
                    slotPrebufferedRef.current[slotIdx] = true;
                    event.target.pauseVideo();
                  } else if (st === YT.PlayerState.CUED) {
                    slotPrimedRef.current[slotIdx] = true;
                    if (allowPrebuffer) {
                      event.target.playVideo();
                      if (slotPrebufferTimeoutRef.current !== null) {
                        window.clearTimeout(slotPrebufferTimeoutRef.current);
                      }
                      slotPrebufferTimeoutRef.current = window.setTimeout(() => {
                        slotPrebufferTimeoutRef.current = null;
                        if (slotIdx === activeSlotRef.current) return;
                        try {
                          event.target.mute();
                          event.target.pauseVideo();
                        } catch {
                          // Ignore
                        }
                      }, 3500);
                    }
                  }
                } catch {
                  // Ignore
                }
              }
              return;
            }

            const targetId = activeVideoIdRef.current || initialVid;
            const isSameAsInitial = targetId === initialVid;
            startPlaybackOnSlot(slotIdx, event.target, targetId, isSameAsInitial, YT.PlayerState);
          },
          onStateChange: (event) => {
            if (cancelledCheck()) return;

            if (slotIdx !== activeSlotRef.current) {
              // IRONCLAD STANDBY ISOLATION: keep strictly muted; pause immediately at start once first frames arrive
              try {
                event.target.mute();
              } catch {
                // Ignore
              }
              let standbyLoadedId: string | undefined;
              try {
                standbyLoadedId = event.target.getVideoData?.()?.video_id;
              } catch {
                standbyLoadedId = undefined;
              }
              const expectedStandbyId = slotVideoIdsRef.current[slotIdx];
              if (
                expectedStandbyId &&
                (!standbyLoadedId || standbyLoadedId === expectedStandbyId) &&
                event.data === YT.PlayerState.CUED
              ) {
                slotPrimedRef.current[slotIdx] = true;
              } else if (
                expectedStandbyId &&
                (!standbyLoadedId || standbyLoadedId === expectedStandbyId) &&
                event.data === YT.PlayerState.PLAYING
              ) {
                if (slotPrebufferTimeoutRef.current !== null) {
                  window.clearTimeout(slotPrebufferTimeoutRef.current);
                  slotPrebufferTimeoutRef.current = null;
                }
                slotPrimedRef.current[slotIdx] = true;
                slotPrebufferedRef.current[slotIdx] = true;
                try {
                  event.target.mute();
                  event.target.pauseVideo();
                  const cur = event.target.getCurrentTime?.();
                  if (typeof cur === 'number' && cur > 0.5) {
                    event.target.seekTo(0, false);
                  }
                } catch {
                  // Ignore
                }
              }
              return;
            }

            let loadedVideoId: string | undefined;
            try {
              loadedVideoId = event.target.getVideoData?.()?.video_id;
            } catch {
              loadedVideoId = undefined;
            }
            const isExplicitMismatch = Boolean(
              loadedVideoId &&
              activeVideoIdRef.current &&
              loadedVideoId !== activeVideoIdRef.current
            );
            if (isExplicitMismatch) {
              if (event.data === YT.PlayerState.PLAYING) {
                try {
                  event.target.mute();
                  event.target.pauseVideo();
                } catch {
                  // Ignore
                }
              }
              return;
            }

            // Ignore brief stale PAUSED event right when promoting a pre-buffered standby slot
            if (
              event.data === YT.PlayerState.PAUSED &&
              !userPausedRef.current &&
              Date.now() - loadStartedAtRef.current < 220
            ) {
              return;
            }

            try {
              const liveDuration = event.target.getDuration();
              if (Number.isFinite(liveDuration) && liveDuration > 0) {
                clockHandleRef.current?.setDurationHint(liveDuration);
              }
              const liveCurrent = event.target.getCurrentTime();
              if (Number.isFinite(liveCurrent) && liveCurrent >= 0) {
                clockHandleRef.current?.syncTime(liveCurrent);
              }
            } catch {
              // Ignore transient metadata reads
            }

            if (event.data === YT.PlayerState.BUFFERING) {
              hasEnteredPlayableStateRef.current = true;
              // Yield bandwidth immediately from standby slot so the active video gets 100% throughput
              const standbySlot: 0 | 1 = activeSlotRef.current === 0 ? 1 : 0;
              const standbyPlayer = slotReadyRef.current[standbySlot] ? playersRef.current[standbySlot] : null;
              if (standbyPlayer) {
                try {
                  standbyPlayer.pauseVideo();
                } catch {
                  // Ignore
                }
              }
              if (premiereGuardTimerRef.current) {
                window.clearTimeout(premiereGuardTimerRef.current);
                premiereGuardTimerRef.current = null;
              }
              if (midBufferTimerRef.current) {
                window.clearTimeout(midBufferTimerRef.current);
                midBufferTimerRef.current = null;
              }
              if (!hasPlayedCurrentVideoRef.current) {
                setShowBufferingSpinner(true);
                setIsVideoVisible(false);
              } else {
                const stallingVideoId = activeVideoIdRef.current;
                midBufferTimerRef.current = window.setTimeout(() => {
                  midBufferTimerRef.current = null;
                  if (cancelledCheck() || activeVideoIdRef.current !== stallingVideoId) return;
                  setShowBufferingSpinner(true);
                }, 420);
              }
            } else if (event.data === YT.PlayerState.PLAYING) {
              hasEnteredPlayableStateRef.current = true;
              hasPlayedCurrentVideoRef.current = true;
              userPausedRef.current = false;
              stallTrackerRef.current = null;
              if (premiereGuardTimerRef.current) {
                window.clearTimeout(premiereGuardTimerRef.current);
                premiereGuardTimerRef.current = null;
              }
              if (midBufferTimerRef.current) {
                window.clearTimeout(midBufferTimerRef.current);
                midBufferTimerRef.current = null;
              }
              setIsPlaying(true);
              setIsVideoVisible(true);
              setShowBufferingSpinner(false);
              const playingId = activeVideoIdRef.current || currentVideoIdRef.current;
              if (playingId) {
                onVideoPlaybackStartedRef.current?.(playingId);
              }
              if (audioUnlockedRef.current || isNativeCapacitorApp()) {
                try {
                  if (event.target.isMuted?.()) {
                    event.target.unMute();
                    event.target.setVolume(100);
                  }
                } catch {
                  // Ignore
                }
              }
            } else if (
              event.data === YT.PlayerState.PAUSED ||
              event.data === YT.PlayerState.CUED
            ) {
              if (midBufferTimerRef.current) {
                window.clearTimeout(midBufferTimerRef.current);
                midBufferTimerRef.current = null;
              }
              setIsPlaying(false);
              if (event.data === YT.PlayerState.PAUSED) {
                setShowBufferingSpinner(false);
              } else if (
                event.data === YT.PlayerState.CUED &&
                !userPausedRef.current &&
                !hasPlayedCurrentVideoRef.current
              ) {
                try {
                  if (!isNativeCapacitorApp() && !audioUnlockedRef.current) {
                    event.target.mute();
                  }
                  event.target.playVideo();
                } catch {
                  // Ignore
                }
              }
            } else if (event.data === YT.PlayerState.ENDED) {
              if (midBufferTimerRef.current) {
                window.clearTimeout(midBufferTimerRef.current);
                midBufferTimerRef.current = null;
              }
              if (Date.now() - loadStartedAtRef.current < 1000) {
                return;
              }
              setShowBufferingSpinner(false);
              clockHandleRef.current?.syncToEnd();
              if (autoAdvanceRef.current) {
                onEndedRef.current();
              } else {
                clockHandleRef.current?.syncTime(0, true);
                event.target.seekTo(0, true);
                event.target.playVideo();
              }
            }
          },
          onError: (event) => {
            if (cancelledCheck()) return;
            if (slotIdx !== activeSlotRef.current) {
              const failedStandbyId = slotVideoIdsRef.current[slotIdx];
              if (failedStandbyId) {
                standbyFailedIdsRef.current.add(failedStandbyId);
              }
              slotPrimedRef.current[slotIdx] = false;
              slotPrebufferedRef.current[slotIdx] = false;
              if (slotPrebufferTimeoutRef.current !== null) {
                window.clearTimeout(slotPrebufferTimeoutRef.current);
                slotPrebufferTimeoutRef.current = null;
              }
              return;
            }
            let loadedVideoId: string | undefined;
            try {
              loadedVideoId = event.target.getVideoData?.()?.video_id;
            } catch {
              loadedVideoId = undefined;
            }
            if (
              loadedVideoId &&
              activeVideoIdRef.current &&
              loadedVideoId !== activeVideoIdRef.current
            ) {
              return;
            }
            if (midBufferTimerRef.current) {
              window.clearTimeout(midBufferTimerRef.current);
              midBufferTimerRef.current = null;
            }
            setIsVideoVisible(false);
            setShowBufferingSpinner(false);
            setHasError(true);
            if (premiereGuardTimerRef.current) {
              window.clearTimeout(premiereGuardTimerRef.current);
              premiereGuardTimerRef.current = null;
            }
            const erroredId = activeVideoIdRef.current;
            const online =
              typeof navigator === 'undefined' || navigator.onLine !== false;
            if (erroredId && online && itemsLengthRef.current > 1) {
              if (errorSkipTimerRef.current) {
                window.clearTimeout(errorSkipTimerRef.current);
              }
              errorSkipTimerRef.current = window.setTimeout(() => {
                errorSkipTimerRef.current = null;
                if (cancelledCheck() || activeVideoIdRef.current !== erroredId) return;
                if (onUnplayableVideoRef.current) {
                  onUnplayableVideoRef.current(erroredId);
                } else {
                  onEndedRef.current();
                }
              }, 1100);
            }
          },
        },
      });

      playersRef.current[slotIdx] = player;
    },
    [startPlaybackOnSlot]
  );

  // Warm adjacent thumbnails & silently CUE the next standby video only after the current video plays smoothly
  const nextPrewarmVideoId =
    activeIndex >= 0 && activeIndex + 1 < items.length
      ? items[activeIndex + 1]?.id ?? null
      : null;

  useEffect(() => {
    if (prewarmTimerRef.current) {
      window.clearTimeout(prewarmTimerRef.current);
      prewarmTimerRef.current = null;
    }
    if (!playerReady || !activeVideoId || hasError || !isVideoVisible || showBufferingSpinner) {
      return;
    }

    const navConn = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
    if (navConn?.saveData) {
      return;
    }

    // Pre-decode adjacent posters early so finger drags never hit image decode lag
    const imgWarmTimer = window.setTimeout(() => {
      if (isDraggingRef.current || typeof Image === 'undefined' || items.length <= 1) return;
      const candidates = [items[activeIndex + 1], items[activeIndex + 2], items[activeIndex - 1]];
      for (const candidate of candidates) {
        if (!candidate?.thumbnailUrl) continue;
        const img = new Image();
        img.referrerPolicy = 'no-referrer';
        img.src = candidate.thumbnailUrl;
        img.decode?.().catch(() => {});
      }
    }, 40);

    prewarmTimerRef.current = window.setTimeout(() => {
      prewarmTimerRef.current = null;
      if (isDraggingRef.current) return;

      if (
        !nextPrewarmVideoId ||
        nextPrewarmVideoId === activeVideoId ||
        standbyFailedIdsRef.current.has(nextPrewarmVideoId)
      ) {
        return;
      }

      const YT = ytApiRef.current;
      if (!YT || !activeVideoIdRef.current || activeVideoIdRef.current === nextPrewarmVideoId) {
        return;
      }

      const standbySlot: 0 | 1 = activeSlotRef.current === 0 ? 1 : 0;
      if (!playersRef.current[standbySlot] && !slotCreatingRef.current[standbySlot]) {
        ensureSlotCreated(standbySlot, YT, nextPrewarmVideoId, () => !playerStageWrapperRef.current);
        return;
      }

      const standbyPlayer = slotReadyRef.current[standbySlot]
        ? playersRef.current[standbySlot]
        : null;
      if (!standbyPlayer) {
        // Standby slot still initializing; update target ID so its onReady prepares it right away
        slotVideoIdsRef.current[standbySlot] = nextPrewarmVideoId;
        slotPrimedRef.current[standbySlot] = false;
        slotPrebufferedRef.current[standbySlot] = false;
        return;
      }

      if (slotVideoIdsRef.current[standbySlot] === nextPrewarmVideoId) {
        return;
      }

      slotVideoIdsRef.current[standbySlot] = nextPrewarmVideoId;
      slotPrimedRef.current[standbySlot] = false;
      slotPrebufferedRef.current[standbySlot] = false;
      slotKickAttemptedRef.current[standbySlot] = false;
      if (slotPrebufferTimeoutRef.current !== null) {
        window.clearTimeout(slotPrebufferTimeoutRef.current);
        slotPrebufferTimeoutRef.current = null;
      }
      try {
        standbyPlayer.mute();
        if (canPrebufferStandby()) {
          standbyPlayer.loadVideoById({ videoId: nextPrewarmVideoId, startSeconds: 0 });
          slotPrebufferTimeoutRef.current = window.setTimeout(() => {
            slotPrebufferTimeoutRef.current = null;
            if (standbySlot === activeSlotRef.current) return;
            try {
              standbyPlayer.mute();
              standbyPlayer.pauseVideo();
            } catch {
              // Ignore
            }
          }, 3500);
        } else {
          standbyPlayer.cueVideoById({ videoId: nextPrewarmVideoId, startSeconds: 0 });
        }
      } catch {
        // Ignore transient standby prewarm errors
      }
    }, 180);

    return () => {
      window.clearTimeout(imgWarmTimer);
      if (prewarmTimerRef.current) {
        window.clearTimeout(prewarmTimerRef.current);
        prewarmTimerRef.current = null;
      }
    };
  }, [
    playerReady,
    activeVideoId,
    activeIndex,
    items,
    nextPrewarmVideoId,
    hasError,
    isVideoVisible,
    showBufferingSpinner,
    ensureSlotCreated,
  ]);

  // Boot persistent dual-slot YouTube IFrame Player pool once inside an imperative container
  // so neither slot reloads on slide changes and Doc PiP moves the wrapper cleanly without reparenting iframes.
  useEffect(() => {
    if (!playerSlotRef.current || !activeVideoId) return;

    let cancelled = false;
    const initialVideoId = activeVideoId;

    const wrapperEl = document.createElement('div');
    wrapperEl.className = 'relative w-full h-full bg-black';
    wrapperEl.style.position = 'relative';
    wrapperEl.style.width = '100%';
    wrapperEl.style.height = '100%';
    wrapperEl.style.backgroundColor = '#000';

    const makeSlotDom = () => {
      const hostEl = document.createElement('div');
      hostEl.className = 'absolute inset-0 w-full h-full';
      hostEl.style.position = 'absolute';
      hostEl.style.inset = '0';
      hostEl.style.width = '100%';
      hostEl.style.height = '100%';
      hostEl.style.pointerEvents = 'none';
      hostEl.style.backgroundColor = '#000';

      const mountNode = document.createElement('div');
      mountNode.className = 'w-full h-full';
      mountNode.style.width = '100%';
      mountNode.style.height = '100%';
      hostEl.appendChild(mountNode);
      wrapperEl.appendChild(hostEl);
      return { hostEl, mountNode };
    };

    const s0 = makeSlotDom();
    const s1 = makeSlotDom();
    slotHostRefs.current = [s0.hostEl, s1.hostEl];
    slotMountRefs.current = [s0.mountNode, s1.mountNode];
    activeSlotRef.current = 0;
    applySlotLayerStyles();

    playerSlotRef.current.innerHTML = '';
    playerSlotRef.current.appendChild(wrapperEl);
    playerStageWrapperRef.current = wrapperEl;

    loadYouTubeIframeApi()
      .then((YT) => {
        if (cancelled || !playerStageWrapperRef.current) return;
        ytApiRef.current = YT;
        ensureSlotCreated(0, YT, initialVideoId, () => cancelled);
      })
      .catch(() => {
        if (!cancelled) setHasError(true);
      });

    return () => {
      cancelled = true;
      if (autoplayCheckTimerRef.current) {
        window.clearTimeout(autoplayCheckTimerRef.current);
        autoplayCheckTimerRef.current = null;
      }
      if (premiereGuardTimerRef.current) {
        window.clearTimeout(premiereGuardTimerRef.current);
        premiereGuardTimerRef.current = null;
      }
      if (errorSkipTimerRef.current) {
        window.clearTimeout(errorSkipTimerRef.current);
        errorSkipTimerRef.current = null;
      }
      if (midBufferTimerRef.current) {
        window.clearTimeout(midBufferTimerRef.current);
        midBufferTimerRef.current = null;
      }
      if (prewarmTimerRef.current) {
        window.clearTimeout(prewarmTimerRef.current);
        prewarmTimerRef.current = null;
      }
      if (slotPrebufferTimeoutRef.current !== null) {
        window.clearTimeout(slotPrebufferTimeoutRef.current);
        slotPrebufferTimeoutRef.current = null;
      }
      if (pipWindowRef.current) {
        try {
          pipWindowRef.current.close();
        } catch {
          // Ignore
        }
        pipWindowRef.current = null;
      }
      for (const slot of [0, 1] as const) {
        const p = playersRef.current[slot];
        if (p) {
          try {
            p.stopVideo();
            p.destroy();
          } catch {
            // Ignore cleanup
          }
          playersRef.current[slot] = null;
        }
        slotReadyRef.current[slot] = false;
        slotCreatingRef.current[slot] = false;
        slotVideoIdsRef.current[slot] = null;
        slotPrimedRef.current[slot] = false;
        slotPrebufferedRef.current[slot] = false;
        slotKickAttemptedRef.current[slot] = false;
      }
      slotHostRefs.current = [null, null];
      slotMountRefs.current = [null, null];
      if (playerStageWrapperRef.current) {
        playerStageWrapperRef.current.remove();
        playerStageWrapperRef.current = null;
      }
      if (playerSlotRef.current) {
        playerSlotRef.current.innerHTML = '';
      }
      currentVideoIdRef.current = null;
      setPlayerReady(false);
      setIsPlaying(false);
      setIsVideoVisible(false);
      setIsDocPipActive(false);
      resetPlaybackClock(0);
    };
    // Mount dual persistent player pool once and reuse across slides
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [Boolean(activeVideoId)]);

  // Switch videos (promoting standby slot when pre-cued, otherwise loading cleanly) on external activeVideoId change
  useEffect(() => {
    if (!playerReady || !activeVideoId) {
      return;
    }
    if (pendingPoolTargetIdRef.current === activeVideoId) {
      return;
    }
    if (currentVideoIdRef.current !== activeVideoId) {
      activateVideoInPool(activeVideoId, ytApiRef.current?.PlayerState);
    }
  }, [activeVideoId, playerReady, activateVideoInPool]);

  // Keep native container scrollTop at 0 since vertical slides are animated via CSS translate3d
  useEffect(() => {
    const container = feedRef.current;
    if (container && container.scrollTop !== 0) {
      container.scrollTop = 0;
    }
  }, [activeIndex, items.length, feedRef]);

  // Smooth TikTok-style wheel + real-time 1:1 finger drag swipe & horizontal category navigation
  useEffect(() => {
    const container = feedRef.current;
    if (!container) return;

    const commitHorizontalStep = (direction: -1 | 1) => {
      if (!onStepCategoryRef.current) return false;
      const canStep =
        direction === -1
          ? Boolean(prevCategoryLabelRef.current)
          : Boolean(nextCategoryLabelRef.current);
      if (!canStep) return false;
      pendingCategorySlideDirRef.current = direction;
      silenceCurrentVideoImmediately();
      onAudioUnlockedRef.current();
      onStepCategoryRef.current(direction);
      return true;
    };

    const computeHorizontalVisualOffset = (deltaX: number) => {
      // Swiping right (deltaX > 0) reveals previous category (-1); swiping left (deltaX < 0) reveals next (+1)
      const hasTarget =
        deltaX > 0
          ? Boolean(prevCategoryLabelRef.current)
          : Boolean(nextCategoryLabelRef.current);
      if (!hasTarget) {
        return Math.max(-44, Math.min(44, Math.round(deltaX * 0.22)));
      }
      return Math.max(-132, Math.min(132, Math.round(deltaX * 0.56)));
    };

    const handleWheel = (e: WheelEvent) => {
      const absY = Math.abs(e.deltaY);
      const absX = Math.abs(e.deltaX);

      // Two-finger horizontal trackpad swipe switches categories
      if (absX >= 18 && absX > absY * 1.35 && onStepCategoryRef.current) {
        e.preventDefault();
        const now = Date.now();
        if (now < horizontalWheelLockUntilRef.current) return;
        horizontalWheelLockUntilRef.current = now + 480;
        if (e.deltaX > 0) {
          commitHorizontalStep(1);
        } else {
          commitHorizontalStep(-1);
        }
        return;
      }

      if (absY < 8) return;
      e.preventDefault();

      const now = Date.now();
      const timeSinceLastWheel = now - lastWheelTimeRef.current;
      const isDeceleratingTail =
        timeSinceLastWheel < 85 && absY <= lastWheelAbsDeltaRef.current * 1.05;

      lastWheelTimeRef.current = now;
      lastWheelAbsDeltaRef.current = absY;

      if (now < wheelLockUntilRef.current || (isDeceleratingTail && now < wheelLockUntilRef.current + 180)) {
        return;
      }
      wheelLockUntilRef.current = now + 400;

      if (e.deltaY > 0) {
        jumpToSlide(activeIndexRef.current + 1);
      } else {
        jumpToSlide(activeIndexRef.current - 1);
      }
    };

    const handleTouchStart = (e: TouchEvent) => {
      if (e.touches.length !== 1) return;
      const targetEl = e.target as HTMLElement | null;
      if (
        targetEl?.closest(
          '[data-no-swipe="true"], [role="slider"], a, button:not([data-stage-surface="true"])'
        )
      ) {
        return;
      }
      const touch = e.touches[0];
      const now = performance.now();
      touchStartXRef.current = touch.clientX;
      touchStartYRef.current = touch.clientY;
      touchStartTimeRef.current = now;
      lastTouchXRef.current = touch.clientX;
      lastTouchYRef.current = touch.clientY;
      lastTouchTimeRef.current = now;
      gestureAxisRef.current = 'pending';
      velocityXRef.current = 0;
      velocityYRef.current = 0;
      dragOffsetPxRef.current = 0;
      horizontalDragPxRef.current = 0;
      rawHorizontalDeltaRef.current = 0;
      touchDraggedRef.current = false;
      pullDistanceRef.current = 0;
      peakPullDistanceRef.current = 0;
      longPullRefreshArmedRef.current = false;
      isDraggingRef.current = true;
      if (trackContainerRef.current) {
        trackContainerRef.current.style.transition = 'none';
      }
      if (pullShowRef.current) {
        pullShowRef.current = false;
        setShowPullDragIndicator(false);
      }
      if (pullReadyRef.current) {
        pullReadyRef.current = false;
        setReadyToRefresh(false);
      }
      if (isActivelyDisplacedRef.current) {
        isActivelyDisplacedRef.current = false;
        setIsActivelyDisplaced(false);
      }
    };

    const handleTouchMove = (e: TouchEvent) => {
      if (touchStartYRef.current === null || touchStartXRef.current === null || e.touches.length !== 1) {
        return;
      }
      const touch = e.touches[0];
      const currentX = touch.clientX;
      const currentY = touch.clientY;
      const now = performance.now();
      const dt = Math.max(1, now - lastTouchTimeRef.current);
      const instantVelocityX = (currentX - lastTouchXRef.current) / dt;
      const instantVelocityY = (currentY - lastTouchYRef.current) / dt;
      velocityXRef.current = velocityXRef.current * 0.35 + instantVelocityX * 0.65;
      velocityYRef.current = velocityYRef.current * 0.35 + instantVelocityY * 0.65;
      lastTouchXRef.current = currentX;
      lastTouchYRef.current = currentY;
      lastTouchTimeRef.current = now;

      const deltaX = currentX - touchStartXRef.current;
      const deltaY = currentY - touchStartYRef.current; // negative = swiping up (next), positive = swiping down (prev/refresh)

      if (gestureAxisRef.current === 'pending') {
        if (Math.abs(deltaX) > 10 || Math.abs(deltaY) > 10) {
          gestureAxisRef.current =
            Math.abs(deltaX) > Math.abs(deltaY) * 1.2 ? 'horizontal' : 'vertical';
        }
      }

      if (gestureAxisRef.current === 'horizontal') {
        if (Math.abs(deltaX) > 7) {
          touchDraggedRef.current = true;
          e.preventDefault();
        }
        rawHorizontalDeltaRef.current = deltaX;
        horizontalDragPxRef.current = computeHorizontalVisualOffset(deltaX);
        scheduleDragDomSync();
        return;
      }

      if (Math.abs(deltaY) > 7) {
        touchDraggedRef.current = true;
        e.preventDefault();
      }

      const idx = activeIndexRef.current;
      const total = itemsLengthRef.current;
      const containerHeight = container.clientHeight || 640;

      // Top of feed + dragging down: responsive pull-to-refresh + gentle rubber-band slide
      if (idx === 0 && deltaY > 0) {
        const dampedPull = Math.min(180, Math.round(deltaY * 0.86));
        const rubberOffset = Math.min(82, Math.round(deltaY * 0.28));
        pullDistanceRef.current = dampedPull;
        if (dampedPull > peakPullDistanceRef.current) {
          peakPullDistanceRef.current = dampedPull;
        }
        dragOffsetPxRef.current = rubberOffset;
        scheduleDragDomSync();
        return;
      }

      // Mid-feed + deliberate longer downward drag: arm pull-to-refresh without breaking quick prev-video swipe
      if (idx > 0 && deltaY > 0) {
        const longPullActivatePx = Math.min(185, Math.max(112, Math.round(containerHeight * 0.23)));
        const elapsed = now - touchStartTimeRef.current;

        if (!longPullRefreshArmedRef.current) {
          if (deltaY >= longPullActivatePx && (elapsed >= 135 || deltaY >= longPullActivatePx + 55)) {
            longPullRefreshArmedRef.current = true;
          }
        } else if (deltaY < longPullActivatePx - 36) {
          longPullRefreshArmedRef.current = false;
        }

        if (longPullRefreshArmedRef.current) {
          const extraPull = Math.max(0, deltaY - longPullActivatePx);
          const dampedPull = Math.min(180, Math.round(38 + extraPull * 0.92));
          const cushionedOffset = Math.min(
            longPullActivatePx + 58,
            Math.round(longPullActivatePx + extraPull * 0.16)
          );
          pullDistanceRef.current = dampedPull;
          if (dampedPull > peakPullDistanceRef.current) {
            peakPullDistanceRef.current = dampedPull;
          }
          dragOffsetPxRef.current = cushionedOffset;
          scheduleDragDomSync();
          return;
        }
      }

      if (pullDistanceRef.current > 0 || longPullRefreshArmedRef.current) {
        pullDistanceRef.current = 0;
        peakPullDistanceRef.current = 0;
        longPullRefreshArmedRef.current = false;
      }

      // Bottom of feed + dragging up: rubber-band resistance
      if (idx >= total - 1 && deltaY < 0) {
        dragOffsetPxRef.current = Math.max(-72, Math.round(deltaY * 0.28));
        scheduleDragDomSync();
        return;
      }

      // 1:1 TikTok vertical finger tracking
      dragOffsetPxRef.current = Math.round(deltaY);
      scheduleDragDomSync();
    };

    const handleTouchEnd = () => {
      if (touchStartYRef.current === null) return;

      if (dragRafRef.current !== null) {
        window.cancelAnimationFrame(dragRafRef.current);
        dragRafRef.current = null;
      }

      const currentOffset = dragOffsetPxRef.current;
      const currentHorizontalOffset = horizontalDragPxRef.current;
      const rawDeltaX = rawHorizontalDeltaRef.current;
      const pulled = pullDistanceRef.current;
      const peakPulled = peakPullDistanceRef.current;
      const wasLongPullArmed = longPullRefreshArmedRef.current;
      const wasHorizontal = gestureAxisRef.current === 'horizontal';
      const velocityX = velocityXRef.current;
      const velocityY = velocityYRef.current;
      const idx = activeIndexRef.current;
      const total = itemsLengthRef.current;
      const containerWidth = container.clientWidth || 360;
      const containerHeight = container.clientHeight || 640;
      const distThresholdX = Math.max(46, Math.min(105, containerWidth * 0.14));
      const distThreshold = Math.max(48, containerHeight * 0.13);
      const hasLeftFlick = velocityX < -0.26 && rawDeltaX < -18;
      const hasRightFlick = velocityX > 0.26 && rawDeltaX > 18;
      const hasUpFlick = velocityY < -0.28 && currentOffset < -18;
      const hasDownFlick = velocityY > 0.28 && currentOffset > 18;
      const metRefreshPull =
        pulled >= PULL_REFRESH_THRESHOLD ||
        (peakPulled >= PULL_REFRESH_THRESHOLD + 8 && pulled >= PULL_REFRESH_THRESHOLD - 18);

      isDraggingRef.current = false;
      if (trackContainerRef.current) {
        trackContainerRef.current.style.transition = '';
      }
      dragOffsetPxRef.current = 0;
      horizontalDragPxRef.current = 0;
      rawHorizontalDeltaRef.current = 0;
      if (isActivelyDisplacedRef.current) {
        isActivelyDisplacedRef.current = false;
        setIsActivelyDisplaced(false);
      }

      let didChangeSlide = false;
      if (wasHorizontal) {
        let switched = false;
        if (rawDeltaX <= -distThresholdX || hasLeftFlick) {
          switched = commitHorizontalStep(1);
        } else if (rawDeltaX >= distThresholdX || hasRightFlick) {
          switched = commitHorizontalStep(-1);
        }
        if (!switched && Math.abs(currentHorizontalOffset) > 2) {
          triggerSlideWindow(155);
          window.requestAnimationFrame(() => {
            if (!isDraggingRef.current && trackContainerRef.current) {
              trackContainerRef.current.style.transform = `translate3d(0px, calc(${
                -activeIndexRef.current * 100
              }% + 0px), 0)`;
            }
          });
        }
      } else if (idx === 0 && pulled > 0) {
        if (!isRefreshingRef.current && metRefreshPull) {
          onAudioUnlockedRef.current();
          onRefreshRef.current();
        }
        if (Math.abs(currentOffset) > 2) {
          triggerSlideWindow(155);
          window.requestAnimationFrame(() => {
            if (!isDraggingRef.current && trackContainerRef.current) {
              trackContainerRef.current.style.transform = `translate3d(0px, calc(${
                -activeIndexRef.current * 100
              }% + 0px), 0)`;
            }
          });
        }
      } else if (wasLongPullArmed && metRefreshPull) {
        if (!isRefreshingRef.current) {
          onAudioUnlockedRef.current();
          onRefreshRef.current();
        }
        if (Math.abs(currentOffset) > 2) {
          triggerSlideWindow(155);
          window.requestAnimationFrame(() => {
            if (!isDraggingRef.current && trackContainerRef.current) {
              trackContainerRef.current.style.transform = `translate3d(0px, calc(${
                -activeIndexRef.current * 100
              }% + 0px), 0)`;
            }
          });
        }
      } else if ((currentOffset <= -distThreshold || hasUpFlick) && idx < total - 1) {
        didChangeSlide = true;
        jumpToSlide(idx + 1);
      } else if ((currentOffset >= distThreshold || hasDownFlick) && idx > 0) {
        didChangeSlide = true;
        jumpToSlide(idx - 1);
      } else if (Math.abs(currentOffset) > 2) {
        // Cancelled drag: keep poster visible while springing back cleanly on compositor
        triggerSlideWindow(155);
        window.requestAnimationFrame(() => {
          if (!isDraggingRef.current && trackContainerRef.current) {
            trackContainerRef.current.style.transform = `translate3d(0px, calc(${
              -activeIndexRef.current * 100
            }% + 0px), 0)`;
          }
        });
      }

      if (!didChangeSlide && Math.abs(currentOffset) <= 2 && Math.abs(currentHorizontalOffset) <= 2) {
        if (trackContainerRef.current) {
          trackContainerRef.current.style.transform = `translate3d(0px, calc(${
            -activeIndexRef.current * 100
          }% + 0px), 0)`;
        }
      }

      pullDistanceRef.current = 0;
      peakPullDistanceRef.current = 0;
      longPullRefreshArmedRef.current = false;
      gestureAxisRef.current = 'pending';
      if (pullShowRef.current) {
        pullShowRef.current = false;
        setShowPullDragIndicator(false);
      }
      if (pullReadyRef.current) {
        pullReadyRef.current = false;
        setReadyToRefresh(false);
      }
      touchStartXRef.current = null;
      touchStartYRef.current = null;
      velocityXRef.current = 0;
      velocityYRef.current = 0;
      window.setTimeout(() => {
        touchDraggedRef.current = false;
      }, 60);
    };

    // Desktop mouse horizontal click-and-drag category switching
    const handlePointerDown = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse' || e.button !== 0 || !onStepCategoryRef.current) return;
      const targetEl = e.target as HTMLElement | null;
      if (
        targetEl?.closest(
          '[data-no-swipe="true"], [role="slider"], a, button:not([data-stage-surface="true"])'
        )
      ) {
        return;
      }
      mouseDragStartXRef.current = e.clientX;
      mouseDragStartYRef.current = e.clientY;
      mouseDragLastXRef.current = e.clientX;
      mouseDragLastTimeRef.current = performance.now();
      mouseVelocityXRef.current = 0;
      mouseDragAxisRef.current = 'pending';
      rawHorizontalDeltaRef.current = 0;
    };

    const handlePointerMove = (e: PointerEvent) => {
      if (
        e.pointerType !== 'mouse' ||
        mouseDragStartXRef.current === null ||
        mouseDragStartYRef.current === null
      ) {
        return;
      }
      const deltaX = e.clientX - mouseDragStartXRef.current;
      const deltaY = e.clientY - mouseDragStartYRef.current;
      const now = performance.now();
      const dt = Math.max(1, now - mouseDragLastTimeRef.current);
      const instantVx = (e.clientX - mouseDragLastXRef.current) / dt;
      mouseVelocityXRef.current = mouseVelocityXRef.current * 0.35 + instantVx * 0.65;
      mouseDragLastXRef.current = e.clientX;
      mouseDragLastTimeRef.current = now;

      if (mouseDragAxisRef.current === 'pending') {
        if (Math.abs(deltaX) > 12 || Math.abs(deltaY) > 12) {
          if (Math.abs(deltaX) > Math.abs(deltaY) * 1.35) {
            mouseDragAxisRef.current = 'horizontal';
            touchDraggedRef.current = true;
            isDraggingRef.current = true;
            if (trackContainerRef.current) {
              trackContainerRef.current.style.transition = 'none';
            }
          } else {
            mouseDragAxisRef.current = 'ignored';
            return;
          }
        }
      }

      if (mouseDragAxisRef.current !== 'horizontal') return;

      rawHorizontalDeltaRef.current = deltaX;
      horizontalDragPxRef.current = computeHorizontalVisualOffset(deltaX);
      scheduleDragDomSync();
    };

    const handlePointerUp = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse' || mouseDragStartXRef.current === null) return;
      if (dragRafRef.current !== null) {
        window.cancelAnimationFrame(dragRafRef.current);
        dragRafRef.current = null;
      }
      const wasHorizontal = mouseDragAxisRef.current === 'horizontal';
      const rawDeltaX = rawHorizontalDeltaRef.current;
      const vx = mouseVelocityXRef.current;
      const visualOffset = horizontalDragPxRef.current;
      const containerWidth = container.clientWidth || 360;
      const distThresholdX = Math.max(54, Math.min(120, containerWidth * 0.16));

      mouseDragStartXRef.current = null;
      mouseDragStartYRef.current = null;
      mouseDragAxisRef.current = 'pending';
      mouseVelocityXRef.current = 0;

      if (!wasHorizontal) return;

      isDraggingRef.current = false;
      if (trackContainerRef.current) {
        trackContainerRef.current.style.transition = '';
      }
      horizontalDragPxRef.current = 0;
      rawHorizontalDeltaRef.current = 0;
      if (isActivelyDisplacedRef.current) {
        isActivelyDisplacedRef.current = false;
        setIsActivelyDisplaced(false);
      }

      let switched = false;
      if (rawDeltaX <= -distThresholdX || (vx < -0.35 && rawDeltaX < -24)) {
        switched = commitHorizontalStep(1);
      } else if (rawDeltaX >= distThresholdX || (vx > 0.35 && rawDeltaX > 24)) {
        switched = commitHorizontalStep(-1);
      }
      if (!switched && Math.abs(visualOffset) > 2) {
        triggerSlideWindow(155);
        window.requestAnimationFrame(() => {
          if (!isDraggingRef.current && trackContainerRef.current) {
            trackContainerRef.current.style.transform = `translate3d(0px, calc(${
              -activeIndexRef.current * 100
            }% + 0px), 0)`;
          }
        });
      }
      window.setTimeout(() => {
        touchDraggedRef.current = false;
      }, 60);
    };

    container.addEventListener('wheel', handleWheel, { passive: false });
    container.addEventListener('touchstart', handleTouchStart, { passive: true });
    container.addEventListener('touchmove', handleTouchMove, { passive: false });
    container.addEventListener('touchend', handleTouchEnd, { passive: true });
    container.addEventListener('touchcancel', handleTouchEnd, { passive: true });
    container.addEventListener('pointerdown', handlePointerDown);
    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp);
    window.addEventListener('pointercancel', handlePointerUp);

    return () => {
      container.removeEventListener('wheel', handleWheel);
      container.removeEventListener('touchstart', handleTouchStart);
      container.removeEventListener('touchmove', handleTouchMove);
      container.removeEventListener('touchend', handleTouchEnd);
      container.removeEventListener('touchcancel', handleTouchEnd);
      container.removeEventListener('pointerdown', handlePointerDown);
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
      window.removeEventListener('pointercancel', handlePointerUp);
    };
  }, [feedRef, jumpToSlide, scheduleDragDomSync, silenceCurrentVideoImmediately, triggerSlideWindow]);

  // Unmute active slot automatically on first user gesture anywhere (never unmute standby slot)
  useEffect(() => {
    const activePlayer = getActivePlayer();
    if (!audioUnlocked || !playerReady || !activePlayer) return;
    try {
      activePlayer.unMute();
      activePlayer.setVolume(100);
    } catch {
      // Ignore
    }
  }, [audioUnlocked, playerReady, getActivePlayer]);

  const handleTogglePlayPause = () => {
    const wasLocked = !audioUnlockedRef.current;
    onAudioUnlocked();
    const player = getActivePlayer();
    if (!player || !playerReady) return;
    try {
      const wasMuted =
        typeof player.isMuted === 'function' ? player.isMuted() : wasLocked;
      player.unMute();
      player.setVolume(100);
      if (isPlaying && wasLocked && wasMuted) {
        setFeedbackState('play');
        window.setTimeout(() => setFeedbackState(null), 220);
        return;
      }
      if (isPlaying) {
        userPausedRef.current = true;
        player.pauseVideo();
        setFeedbackState('pause');
      } else {
        userPausedRef.current = false;
        player.playVideo();
        setFeedbackState('play');
      }
      window.setTimeout(() => setFeedbackState(null), 220);
    } catch {
      // Ignore
    }
  };

  // Apply user playback speed cleanly whenever playbackRate or active video changes
  useEffect(() => {
    const player = getActivePlayer();
    if (!player || !playerReady || holding2xActiveRef.current) return;
    try {
      player.setPlaybackRate?.(playbackRate);
    } catch {
      // Ignore if unsupported by video
    }
  }, [playbackRate, activeVideoId, playerReady, getActivePlayer]);

  // Clear pending tap/hold timers cleanly on unmount
  useEffect(() => {
    return () => {
      if (singleTapTimerRef.current !== null) {
        window.clearTimeout(singleTapTimerRef.current);
      }
      if (hold2xTimerRef.current !== null) {
        window.clearTimeout(hold2xTimerRef.current);
      }
    };
  }, []);

  const spawnHeartBurst = useCallback((clientX: number, clientY: number) => {
    const rect = feedRef.current?.getBoundingClientRect();
    const x = rect ? Math.max(24, Math.min(rect.width - 24, clientX - rect.left)) : 180;
    const y = rect ? Math.max(40, Math.min(rect.height - 40, clientY - rect.top)) : 280;
    const id = heartBurstIdRef.current++;
    const rot = Math.round(Math.random() * 26 - 13);
    setHeartBursts((prev) => [...prev.slice(-4), { id, x, y, rot }]);
    window.setTimeout(() => {
      setHeartBursts((prev) => prev.filter((h) => h.id !== id));
    }, 700);
  }, [feedRef]);

  const handleStagePointerDown = () => {
    if (hold2xTimerRef.current !== null) {
      window.clearTimeout(hold2xTimerRef.current);
    }
    hold2xTimerRef.current = window.setTimeout(() => {
      hold2xTimerRef.current = null;
      if (isDraggingRef.current || !isPlaying) return;
      const player = getActivePlayer();
      if (!player) return;
      holding2xActiveRef.current = true;
      setIsHolding2x(true);
      try {
        player.setPlaybackRate?.(2);
      } catch {
        // Ignore
      }
    }, 460);
  };

  const endHold2x = () => {
    if (hold2xTimerRef.current !== null) {
      window.clearTimeout(hold2xTimerRef.current);
      hold2xTimerRef.current = null;
    }
    if (!holding2xActiveRef.current) return;
    holding2xActiveRef.current = false;
    setIsHolding2x(false);
    const player = getActivePlayer();
    if (!player) return;
    try {
      player.setPlaybackRate?.(playbackRateRef.current);
    } catch {
      // Ignore
    }
  };

  const handleTapTogglePlayPause = (e: React.MouseEvent<HTMLButtonElement>) => {
    if (touchDraggedRef.current || holding2xActiveRef.current) return;
    const now = Date.now();
    const isDoubleTap = now - lastTapTimeRef.current < 260;
    lastTapTimeRef.current = now;

    if (isDoubleTap && activeShort) {
      if (singleTapTimerRef.current !== null) {
        window.clearTimeout(singleTapTimerRef.current);
        singleTapTimerRef.current = null;
      }
      onAudioUnlocked();
      spawnHeartBurst(e.clientX, e.clientY);
      setLikePopTick((t) => t + 1);
      if (onDoubleTapLike) {
        onDoubleTapLike(activeShort);
      } else {
        onToggleLike?.(activeShort);
      }
      return;
    }

    if (singleTapTimerRef.current !== null) {
      window.clearTimeout(singleTapTimerRef.current);
    }
    singleTapTimerRef.current = window.setTimeout(() => {
      singleTapTimerRef.current = null;
      handleTogglePlayPause();
    }, 220);
  };

  // Sync Android native Picture-in-Picture eligibility & aspect ratio with live playback state
  useEffect(() => {
    syncNativePipPlaybackState(
      isPlaying && !hasError && !isDocPipActive,
      isHorizontalMode ? 16 : 9,
      isHorizontalMode ? 9 : 16
    );
  }, [isPlaying, hasError, isDocPipActive, activeVideoId, isHorizontalMode]);

  useEffect(() => {
    return () => {
      syncNativePipPlaybackState(false);
      if (pipNoticeTimerRef.current) {
        window.clearTimeout(pipNoticeTimerRef.current);
      }
    };
  }, []);

  const showPipInfoNotice = useCallback((msg: string) => {
    setPipNotice(msg);
    if (pipNoticeTimerRef.current) {
      window.clearTimeout(pipNoticeTimerRef.current);
    }
    pipNoticeTimerRef.current = window.setTimeout(() => {
      setPipNotice(null);
      pipNoticeTimerRef.current = null;
    }, 3400);
  }, []);

  const restoreHostFromDocPip = useCallback(() => {
    const wrapperEl = playerStageWrapperRef.current;
    const slotEl = playerSlotRef.current;
    if (wrapperEl && slotEl && wrapperEl.parentElement !== slotEl) {
      slotEl.innerHTML = '';
      slotEl.appendChild(wrapperEl);
    }
    pipTitleElRef.current = null;
    pipPlayBtnRef.current = null;
    pipWindowRef.current = null;
    setIsDocPipActive(false);
  }, []);

  const closeDocumentPip = useCallback(() => {
    const win = pipWindowRef.current;
    restoreHostFromDocPip();
    if (win) {
      try {
        win.close();
      } catch {
        // Ignore
      }
    }
  }, [restoreHostFromDocPip]);

  const handleTogglePlayPauseRef = useRef(handleTogglePlayPause);
  const jumpToSlideRef = useRef(jumpToSlide);
  handleTogglePlayPauseRef.current = handleTogglePlayPause;
  jumpToSlideRef.current = jumpToSlide;

  const openDocumentPip = useCallback(async () => {
    if (pipWindowRef.current) {
      closeDocumentPip();
      return;
    }
    const wrapperEl = playerStageWrapperRef.current;
    const pipApi = window.documentPictureInPicture;
    if (!wrapperEl || !pipApi?.requestWindow) return;

    try {
      const pipWin = await pipApi.requestWindow({
        width: isHorizontalMode ? 480 : 340,
        height: isHorizontalMode ? 300 : 560,
      });
      pipWindowRef.current = pipWin;

      const doc = pipWin.document;
      doc.title = activeShort ? `${activeShort.title} · GraçaPlay` : 'GraçaPlay';
      doc.documentElement.style.cssText = 'height:100%;margin:0;background:#000;';
      doc.body.style.cssText =
        'height:100%;margin:0;padding:0;background:#000;color:#fff;font-family:system-ui,-apple-system,sans-serif;display:flex;flex-direction:column;overflow:hidden;user-select:none;';

      const stage = doc.createElement('div');
      stage.style.cssText =
        'position:relative;flex:1;min-height:0;width:100%;background:#000;overflow:hidden;';
      stage.appendChild(wrapperEl);

      const footer = doc.createElement('div');
      footer.style.cssText =
        'display:flex;align-items:center;justify-content:space-between;gap:8px;padding:8px 10px;background:#09090b;border-top:1px solid rgba(255,255,255,0.1);';

      const titleEl = doc.createElement('div');
      titleEl.style.cssText =
        'flex:1;min-width:0;font-size:12px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;color:#f4f4f5;';
      titleEl.textContent = activeShort?.title || 'GraçaPlay';
      pipTitleElRef.current = titleEl;

      const controls = doc.createElement('div');
      controls.style.cssText = 'display:flex;align-items:center;gap:4px;flex-shrink:0;';

      const makeBtn = (label: string, title: string, onClick: () => void) => {
        const btn = doc.createElement('button');
        btn.type = 'button';
        btn.textContent = label;
        btn.title = title;
        btn.setAttribute('aria-label', title);
        btn.style.cssText =
          'width:30px;height:30px;border-radius:8px;border:1px solid rgba(255,255,255,0.14);background:#18181b;color:#fff;font-size:12px;font-weight:700;cursor:pointer;display:flex;align-items:center;justify-content:center;';
        btn.addEventListener('click', onClick);
        return btn;
      };

      const prevBtn = makeBtn('‹', 'Vídeo anterior', () =>
        jumpToSlideRef.current(activeIndexRef.current - 1)
      );
      const playBtn = makeBtn(isPlaying ? '❚❚' : '▶', 'Reproduzir ou pausar', () =>
        handleTogglePlayPauseRef.current()
      );
      pipPlayBtnRef.current = playBtn;
      const nextBtn = makeBtn('›', 'Próximo vídeo', () =>
        jumpToSlideRef.current(activeIndexRef.current + 1)
      );
      const backBtn = makeBtn('⤢', 'Voltar ao aplicativo', () => closeDocumentPip());

      controls.append(prevBtn, playBtn, nextBtn, backBtn);
      footer.append(titleEl, controls);
      doc.body.append(stage, footer);

      pipWin.addEventListener('pagehide', () => {
        restoreHostFromDocPip();
      });

      setIsDocPipActive(true);
    } catch {
      restoreHostFromDocPip();
      showPipInfoNotice(
        'Não foi possível abrir a janela flutuante neste navegador.'
      );
    }
  }, [
    activeShort,
    closeDocumentPip,
    isHorizontalMode,
    isPlaying,
    restoreHostFromDocPip,
    showPipInfoNotice,
  ]);

  useEffect(() => {
    if (!pipTriggerRef) return;
    pipTriggerRef.current = () => {
      void openDocumentPip();
    };
    return () => {
      if (pipTriggerRef.current) {
        pipTriggerRef.current = null;
      }
    };
  }, [pipTriggerRef, openDocumentPip]);

  // Keep Document PiP title & play/pause label synced as videos change or pause
  useEffect(() => {
    if (!isDocPipActive) return;
    if (pipTitleElRef.current) {
      pipTitleElRef.current.textContent = activeShort?.title || 'GraçaPlay';
    }
    if (pipWindowRef.current && activeShort) {
      pipWindowRef.current.document.title = `${activeShort.title} · GraçaPlay`;
    }
    if (pipPlayBtnRef.current) {
      pipPlayBtnRef.current.textContent = isPlaying ? '❚❚' : '▶';
    }
  }, [isDocPipActive, activeShort, isPlaying]);

  // Sync Media Session metadata, playback controls & auto-PiP with the phone OS / browser
  useEffect(() => {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;

    const mediaSession = navigator.mediaSession as MediaSession & {
      setActionHandler?: (action: string, handler: (() => void) | null) => void;
    };

    try {
      if (typeof MediaMetadata !== 'undefined' && activeShort) {
        mediaSession.metadata = new MediaMetadata({
          title: activeShort.title,
          artist: activeShort.channelTitle,
          album: 'GraçaPlay',
          artwork: [
            {
              src: activeShort.thumbnailUrl,
              sizes: '480x360',
              type: 'image/jpeg',
            },
          ],
        });
      }
      mediaSession.playbackState = isPlaying ? 'playing' : 'paused';
    } catch {
      // Ignore MediaMetadata errors on older browsers
    }

    const safeSetHandler = (action: string, handler: (() => void) | null) => {
      try {
        mediaSession.setActionHandler?.(action, handler);
      } catch {
        // Ignore unsupported mediaSession action
      }
    };

    safeSetHandler('play', () => {
      const player = getActivePlayer();
      if (!player) return;
      try {
        userPausedRef.current = false;
        player.unMute();
        player.playVideo();
      } catch {
        // Ignore
      }
    });
    safeSetHandler('pause', () => {
      try {
        userPausedRef.current = true;
        getActivePlayer()?.pauseVideo();
      } catch {
        // Ignore
      }
    });
    safeSetHandler('previoustrack', () => {
      jumpToSlideRef.current(activeIndexRef.current - 1);
    });
    safeSetHandler('nexttrack', () => {
      jumpToSlideRef.current(activeIndexRef.current + 1);
    });
    if (isDocumentPipAvailable()) {
      safeSetHandler('enterpictureinpicture', () => {
        if (!pipWindowRef.current) {
          void openDocumentPip();
        }
      });
    }

    return () => {
      safeSetHandler('play', null);
      safeSetHandler('pause', null);
      safeSetHandler('previoustrack', null);
      safeSetHandler('nexttrack', null);
      safeSetHandler('enterpictureinpicture', null);
    };
  }, [activeShort, isPlaying, openDocumentPip, getActivePlayer]);

  // Follow native Android PiP transitions: keep video playing on PiP entry & pause cleanly if PiP is dismissed
  const isPlayingRef = useRef(isPlaying);
  isPlayingRef.current = isPlaying;

  useEffect(() => {
    const handlePipResume = () => {
      const player = getActivePlayer();
      if (!player || hasErrorRef.current) return;
      try {
        const state = player.getPlayerState();
        if (state !== 1 && state !== 3) {
          player.unMute();
          player.setVolume(100);
          player.playVideo();
        }
      } catch {
        // Ignore
      }
    };

    const handleAppStopped = () => {
      for (const slot of [0, 1] as const) {
        const player = slotReadyRef.current[slot] ? playersRef.current[slot] : null;
        if (!player) continue;
        try {
          if (slot !== activeSlotRef.current || isPlayingRef.current) {
            player.pauseVideo();
          }
        } catch {
          // Ignore
        }
      }
    };

    window.addEventListener('gracaplay-pip-resume', handlePipResume);
    window.addEventListener('gracaplay-app-stopped', handleAppStopped);
    return () => {
      window.removeEventListener('gracaplay-pip-resume', handlePipResume);
      window.removeEventListener('gracaplay-app-stopped', handleAppStopped);
    };
  }, [getActivePlayer]);

  const isCompactNativePip = Boolean(isNativePipActive);
  const showPullIndicator = !isCompactNativePip && (isRefreshing || showPullDragIndicator);

  // Hide the stationary YouTube iframe poster gap while finger-dragging or mid-slide so posters glide together cleanly
  const isScrollingMotion =
    isActivelyDisplaced || isSliding || isPendingAdjacentSlide;
  const shouldAnimateTrack = !isBigNonAdjacentJump;
  // Always keep the YouTube player layer painted at opacity-100 (opaque z-20 slide posters cover it during swipes)
  // so Android WebView / Chromium never freezes video frame composition while audio keeps playing.
  const keepPlayerLayerPainted =
    Boolean(activeVideoId) && !hasError && !isDocPipActive;

  const activeIsLiked = activeShort ? likedSet?.has(activeShort.id) ?? false : false;
  const activeIsSaved = activeShort ? savedSet.has(activeShort.id) : false;
  const activeIsFollowed = activeShort
    ? followedKeysSet?.has(getChannelKey(activeShort)) ?? false
    : false;
  const activeCommentCount = activeShort ? commentCountsById?.[activeShort.id] ?? 0 : 0;
  const activeViewsLabel = activeShort ? formatViews(activeShort.viewCount) : null;
  const activeIsExpanded = activeShort ? expandedCaptionId === activeShort.id : false;
  const activeHashtags = activeShort ? extractHashtags(activeShort) : [];
  const showChrome = Boolean(activeShort && !isCompactNativePip && !cleanDisplayMode);

  return (
    <div
      className={
        isCompactNativePip || cleanDisplayMode
          ? 'relative w-full h-full bg-black overflow-hidden select-none overscroll-none'
          : isCompactLandscape
          ? 'relative w-full h-full bg-black overflow-hidden select-none overscroll-none rounded-xl border border-white/[0.08] shadow-2xl'
          : 'relative w-full h-full bg-black flex flex-col lg:flex-row lg:items-end lg:gap-4 overflow-hidden lg:overflow-visible select-none overscroll-none'
      }
    >
      {/* Primary Media Column: True 100% Full-Bleed Video Viewport */}
      <div
        className={
          isCompactNativePip || cleanDisplayMode
            ? 'relative w-full h-full overflow-hidden bg-black'
            : isCompactLandscape
            ? 'relative w-full h-full overflow-hidden bg-black'
            : isHorizontalMode
            ? 'relative w-full h-full overflow-hidden bg-black lg:w-[min(920px,calc((100dvh-7rem)*16/9))] lg:max-w-full lg:h-full lg:rounded-2xl lg:border lg:border-white/[0.08] lg:shadow-2xl'
            : 'relative w-full h-full overflow-hidden bg-black lg:flex-none lg:w-[440px] xl:w-[480px] lg:h-full lg:rounded-2xl lg:border lg:border-white/[0.08] lg:shadow-2xl'
        }
      >
        {/* Pure 100% Full-Bleed Video Viewport */}
        <div className="relative w-full h-full bg-black overflow-hidden">
          {/* Pull-to-refresh floating indicator */}
          {!isCompactNativePip && (
            <div
              ref={pullIndicatorRef}
              aria-live="polite"
              className={`pointer-events-none absolute top-2 left-1/2 z-40 will-change-transform transition-opacity duration-150 ${
                showPullIndicator ? 'opacity-100' : 'opacity-0'
              }`}
              style={{
                transform: `translate3d(-50%, ${isRefreshing ? 14 : -6}px, 0)`,
              }}
            >
              <div
                className={`flex items-center gap-2 px-3.5 py-2 rounded-full border text-xs font-semibold shadow-lg whitespace-nowrap transition-colors duration-150 ${
                  readyToRefresh || isRefreshing
                    ? 'bg-white border-white text-black'
                    : 'bg-zinc-950 border-zinc-800 text-zinc-100'
                }`}
              >
                {isRefreshing ? (
                  <CrossSpinner className="w-4 h-4 shrink-0 text-black" />
                ) : (
                  <RefreshCw
                    ref={pullIconRef}
                    className="w-3.5 h-3.5 shrink-0"
                    aria-hidden="true"
                  />
                )}
                <span>
                  {isRefreshing
                    ? 'Atualizando vídeos...'
                    : readyToRefresh
                    ? 'Solte para atualizar o feed'
                    : 'Deslize mais para atualizar'}
                </span>
              </div>
            </div>
          )}

          {/* Subtle transient PiP notice on unsupported web browsers */}
          {pipNotice && !isCompactNativePip && (
            <div
              role="status"
              className="gracaplay-toast-enter pointer-events-none absolute top-3 inset-x-4 z-50 flex justify-center"
            >
              <div className="px-3.5 py-2 rounded-xl bg-zinc-950/95 border border-zinc-700 text-xs font-medium text-zinc-100 text-center shadow-xl max-w-[300px]">
                {pipNotice}
              </div>
            </div>
          )}

          {/* Persistent Single YouTube Player Layer */}
          <div
            className={`absolute inset-0 z-10 pointer-events-none transition-opacity duration-100 ${
              keepPlayerLayerPainted ? 'opacity-100' : 'opacity-0'
            }`}
          >
            <div ref={playerSlotRef} className="w-full h-full" />
          </div>

          {/* In-app placeholder while video is floating in Web Document PiP */}
          {isDocPipActive && !isCompactNativePip && (
            <div className="absolute inset-0 z-30 bg-black/95 flex flex-col items-center justify-center px-6 text-center gap-3">
              <div className="w-12 h-12 rounded-2xl bg-zinc-900 border border-zinc-800 flex items-center justify-center text-white">
                <PictureInPicture2 className="w-6 h-6" aria-hidden="true" />
              </div>
              <div className="space-y-1 max-w-[260px]">
                <p className="text-sm font-semibold text-white">
                  Reproduzindo na janela flutuante
                </p>
                {activeShort && (
                  <p className="text-xs text-zinc-400 line-clamp-2">{activeShort.title}</p>
                )}
              </div>
              <button
                type="button"
                onClick={closeDocumentPip}
                className="px-4 py-2 rounded-xl bg-white hover:bg-zinc-200 active:scale-[0.97] text-xs font-semibold text-black transition-all cursor-pointer"
              >
                Trazer vídeo de volta
              </button>
            </div>
          )}

          {/* TikTok-style GPU-Accelerated Windowed Vertical Slide Viewport (renders max 5 DOM slides) */}
          <div
            ref={feedRef}
            className="relative z-20 w-full h-full overflow-hidden touch-none overscroll-none"
          >
            <div
              ref={trackContainerRef}
              className={`relative w-full h-full will-change-transform ${
                shouldAnimateTrack
                  ? 'transition-transform duration-[150ms] ease-[cubic-bezier(0.22,1,0.36,1)]'
                  : 'transition-none'
              }`}
            >
              {(() => {
                const windowStart = Math.max(0, activeIndex - 2);
                const windowEnd = Math.min(items.length - 1, activeIndex + 2);
                return items.slice(windowStart, windowEnd + 1).map((short, sliceOffset) => {
                  const idx = windowStart + sliceOffset;
                  const isCurrent = idx === activeIndex;
                  const hidePosterForVideo =
                    isCurrent && isVideoVisible && !hasError && !isScrollingMotion;
                  const keepFullPoster = short.category !== 'shorts';

                  return (
                    <article
                      key={short.id}
                      data-short-id={short.id}
                      style={{ top: `${idx * 100}%`, contain: 'layout style paint' }}
                      className="absolute inset-x-0 w-full h-full flex items-center justify-center overflow-hidden"
                    >
                      {/* Thumbnail Poster (object-contain for non-shorts so embedded thumbnail titles never crop) */}
                      <div
                        className={`absolute inset-0 bg-black transition-opacity duration-75 ${
                          hidePosterForVideo ? 'opacity-0 pointer-events-none' : 'opacity-100'
                        }`}
                      >
                        <img
                          src={short.thumbnailUrl}
                          alt={short.title}
                          referrerPolicy="no-referrer"
                          loading="eager"
                          decoding={isCurrent ? 'sync' : 'async'}
                          fetchPriority={isCurrent ? 'high' : 'auto'}
                          className={`w-full h-full ${
                            keepFullPoster ? 'object-contain' : 'object-cover'
                          }`}
                        />
                      </div>

                      {/* Tap-to-play/pause + double-tap-to-like + hold-to-2x interactive surface */}
                      <button
                        type="button"
                        data-stage-surface="true"
                        onClick={handleTapTogglePlayPause}
                        onPointerDown={handleStagePointerDown}
                        onPointerUp={endHold2x}
                        onPointerCancel={endHold2x}
                        onPointerLeave={endHold2x}
                        aria-label={isPlaying ? 'Pausar vídeo' : 'Reproduzir vídeo'}
                        className="absolute inset-0 z-10 w-full h-full cursor-pointer focus:outline-none"
                      />

                      {/* Double-tap bursting TikTok hearts */}
                      {isCurrent && heartBursts.length > 0 && (
                        <div
                          aria-hidden="true"
                          className="pointer-events-none absolute inset-0 z-30 overflow-hidden"
                        >
                          {heartBursts.map((burst) => (
                            <Heart
                              key={burst.id}
                              style={{
                                left: `${burst.x}px`,
                                top: `${burst.y}px`,
                                ['--heart-rot' as string]: `${burst.rot}deg`,
                              }}
                              className="tiktok-heart-burst absolute w-24 h-24 fill-[#FE2C55] text-[#FE2C55] drop-shadow-[0_6px_18px_rgba(0,0,0,0.65)]"
                            />
                          ))}
                        </div>
                      )}

                      {/* Hold-to-2x speed indicator */}
                      {isCurrent && isHolding2x && (
                        <div
                          aria-live="polite"
                          className="pointer-events-none absolute top-4 left-1/2 -translate-x-1/2 z-40 px-3.5 py-1 rounded-full bg-black/80 backdrop-blur-md border border-white/15 text-xs font-bold text-white tabular-nums"
                        >
                          2x Velocidade
                        </div>
                      )}

                      {/* Clean display exit button */}
                      {isCurrent && cleanDisplayMode && onExitCleanDisplay && (
                        <button
                          type="button"
                          data-no-swipe="true"
                          onClick={(e) => {
                            e.stopPropagation();
                            onExitCleanDisplay();
                          }}
                          className="absolute bottom-5 right-4 z-40 inline-flex items-center gap-1.5 h-9 px-3 rounded-full bg-black/70 backdrop-blur-md border border-white/20 text-xs font-semibold text-white cursor-pointer"
                        >
                          <Minimize2 className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Sair</span>
                        </button>
                      )}

                      {/* Desktop / Landscape one-tap Tela cheia toggle */}
                      {isCurrent && !cleanDisplayMode && !isCompactNativePip && onEnterCleanDisplay && (
                        <button
                          type="button"
                          data-no-swipe="true"
                          onClick={(e) => {
                            e.stopPropagation();
                            onEnterCleanDisplay();
                          }}
                          aria-label="Tela cheia"
                          title="Tela cheia"
                          className={`${
                            isCompactLandscape ? 'flex' : 'hidden lg:flex'
                          } absolute top-3 right-3 z-40 w-8 h-8 rounded-full bg-black/55 hover:bg-black/80 backdrop-blur-md border border-white/15 items-center justify-center text-white transition-all active:scale-95 cursor-pointer`}
                        >
                          <Maximize2 className="w-4 h-4" aria-hidden="true" />
                        </button>
                      )}

                      {/* Cross loading spinner while video initializes behind poster */}
                      {isCurrent &&
                        !isVideoVisible &&
                        showBufferingSpinner &&
                        !hasError &&
                        !isActivelyDisplaced &&
                        !isDocPipActive &&
                        !feedbackState && (
                          <div
                            aria-hidden="true"
                            className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center bg-transparent"
                          >
                            <CrossSpinner className="w-11 h-11 text-white" />
                          </div>
                        )}

                      {/* Play/Pause center feedback */}
                      {isCurrent &&
                        (feedbackState ||
                          (!isPlaying &&
                            isVideoVisible &&
                            !showBufferingSpinner &&
                            !hasError &&
                            !isActivelyDisplaced)) && (
                          <div
                            aria-hidden="true"
                            className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center"
                          >
                            <div className="gracaplay-pop-in text-white/85 drop-shadow-[0_4px_20px_rgba(0,0,0,0.85)]">
                              {feedbackState === 'pause' || (!isPlaying && !feedbackState) ? (
                                <Play className="w-16 h-16 fill-current ml-1 opacity-85" />
                              ) : (
                                <Pause className="w-14 h-14 fill-current opacity-85" />
                              )}
                            </div>
                          </div>
                        )}

                      {/* Embed restriction fallback */}
                      {isCurrent && hasError && (
                        <div className="absolute inset-0 z-20 flex flex-col items-center justify-center px-6 text-center bg-black/95 text-white space-y-3">
                          <p className="text-sm font-medium text-zinc-200">
                            Este vídeo restringiu a reprodução incorporada neste navegador.
                          </p>
                          <a
                            href={
                              short.category === 'louvores' ||
                              short.category === 'pregacoes' ||
                              short.category === 'escola_sabatina' ||
                              short.category === 'feliz7play'
                                ? short.youtubeUrl
                                : short.shortsUrl
                            }
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-white hover:bg-zinc-200 text-xs font-semibold text-black transition-colors"
                          >
                            <ExternalLink className="w-4 h-4" aria-hidden="true" />
                            <span>Assistir no YouTube</span>
                          </a>
                        </div>
                      )}
                    </article>
                  );
                });
              })()}
            </div>
          </div>

          {/* Edge-hugging bottom gradient scrim for full-bleed readability */}
          {showChrome && activeShort && (
            <div
              className={`pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/85 via-black/35 to-transparent z-20 ${
                isCompactLandscape ? 'h-20' : 'h-28'
              }`}
            />
          )}

          {/* Edge-tucked Full-Bleed Bottom Caption & Mobile Compact Actions (sits inside lower band on 16:9 videos) */}
          {showChrome && activeShort && (
            <div
              data-no-swipe="true"
              className={`absolute inset-x-0 bottom-[10px] z-30 flex flex-col justify-end pointer-events-none ${
                isCompactLandscape ? 'px-3 pr-[196px]' : 'px-3 lg:px-4'
              } space-y-1`}
            >
              {/* Title + expand */}
              <div className="pointer-events-auto flex items-start gap-2 min-w-0">
                <p
                  className={`flex-1 min-w-0 text-[12.5px] lg:text-[13px] font-medium text-white leading-snug drop-shadow-[0_1px_4px_rgba(0,0,0,0.95)] break-words ${
                    activeIsExpanded ? 'max-h-[96px] overflow-y-auto pr-1' : 'line-clamp-1'
                  }`}
                >
                  {activeShort.title}
                  {activeIsExpanded && activeShort.description
                    ? ` — ${activeShort.description.slice(0, 220)}`
                    : ''}
                </p>
                {(activeShort.title.length > 42 || (activeIsExpanded && activeShort.description)) && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setExpandedCaptionId(activeIsExpanded ? null : activeShort.id);
                    }}
                    className="text-[11px] font-bold text-white/90 hover:text-white shrink-0 pt-0.5 drop-shadow cursor-pointer"
                  >
                    {activeIsExpanded ? 'menos' : 'mais'}
                  </button>
                )}
              </div>

              {activeIsExpanded && activeHashtags.length > 0 && (
                <div className="pointer-events-auto flex flex-wrap items-center gap-x-2 gap-y-0.5">
                  {activeHashtags.map((tag) => (
                    <button
                      key={tag}
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onSearchTag?.(tag);
                      }}
                      className="text-[11px] font-semibold text-white/90 hover:text-white whitespace-nowrap drop-shadow cursor-pointer"
                    >
                      #{tag}
                    </button>
                  ))}
                </div>
              )}

              {/* Mobile Single Compact Bar */}
              <div className="lg:hidden pointer-events-auto flex items-center justify-between gap-2 min-w-0">
                <div className="flex items-center gap-2 min-w-0 flex-1">
                  <div className="relative shrink-0">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onOpenChannel?.(activeShort);
                      }}
                      aria-label={`Abrir canal ${activeShort.channelTitle}`}
                      className="w-7 h-7 rounded-full border border-white/60 overflow-hidden bg-zinc-900 block cursor-pointer shadow"
                    >
                      <img
                        src={activeShort.thumbnailUrl}
                        alt={activeShort.channelTitle}
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover"
                      />
                    </button>
                    {onToggleFollow && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onAudioUnlocked();
                          onToggleFollow(activeShort);
                        }}
                        aria-label={
                          activeIsFollowed
                            ? `Deixar de seguir ${activeShort.channelTitle}`
                            : `Seguir ${activeShort.channelTitle}`
                        }
                        className={`absolute -bottom-1 -right-1 w-4 h-4 rounded-full flex items-center justify-center shadow cursor-pointer ${
                          activeIsFollowed ? 'bg-white text-black' : 'bg-[#FE2C55] text-white'
                        }`}
                      >
                        {activeIsFollowed ? (
                          <Check className="w-2.5 h-2.5 stroke-[3]" aria-hidden="true" />
                        ) : (
                          <Plus className="w-2.5 h-2.5 stroke-[3]" aria-hidden="true" />
                        )}
                      </button>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onOpenChannel?.(activeShort);
                    }}
                    className="text-[12px] font-display font-bold text-white hover:underline truncate min-w-0 drop-shadow-[0_1px_4px_rgba(0,0,0,0.95)] cursor-pointer"
                  >
                    {formatHandle(activeShort.channelTitle)}
                  </button>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onAudioUnlocked();
                      setLikePopTick((t) => t + 1);
                      onToggleLike?.(activeShort);
                    }}
                    aria-label={activeIsLiked ? 'Descurtir vídeo' : 'Curtir vídeo'}
                    className="flex items-center gap-0.5 p-1 active:scale-90 transition-transform cursor-pointer"
                  >
                    <Heart
                      key={activeIsLiked ? `mliked-${likePopTick}` : 'munliked'}
                      className={`w-5 h-5 drop-shadow-[0_1px_4px_rgba(0,0,0,0.9)] ${
                        activeIsLiked
                          ? 'fill-[#FE2C55] text-[#FE2C55] tiktok-action-pop'
                          : 'text-white'
                      }`}
                      aria-hidden="true"
                    />
                    {(activeIsLiked || activeViewsLabel) && (
                      <span className="text-[10.5px] font-semibold text-white tabular-nums drop-shadow">
                        {activeIsLiked ? '1' : activeViewsLabel}
                      </span>
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onAudioUnlocked();
                      onOpenComments?.(activeShort);
                    }}
                    aria-label="Abrir comentários e notas"
                    className="flex items-center gap-0.5 p-1 active:scale-90 transition-transform cursor-pointer"
                  >
                    <MessageCircle
                      className="w-5 h-5 text-white drop-shadow-[0_1px_4px_rgba(0,0,0,0.9)]"
                      aria-hidden="true"
                    />
                    {activeCommentCount > 0 && (
                      <span className="text-[10.5px] font-semibold text-white tabular-nums drop-shadow">
                        {activeCommentCount}
                      </span>
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onAudioUnlocked();
                      setSavePopTick((t) => t + 1);
                      onToggleSave(activeShort.id);
                    }}
                    aria-label={activeIsSaved ? 'Remover dos salvos' : 'Salvar vídeo'}
                    className="p-1 active:scale-90 transition-transform cursor-pointer"
                  >
                    <Bookmark
                      key={activeIsSaved ? `msaved-${savePopTick}` : 'munsaved'}
                      className={`w-5 h-5 drop-shadow-[0_1px_4px_rgba(0,0,0,0.9)] ${
                        activeIsSaved
                          ? 'fill-[#FACE15] text-[#FACE15] tiktok-action-pop'
                          : 'text-white'
                      }`}
                      aria-hidden="true"
                    />
                  </button>

                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onAudioUnlocked();
                      onShare(activeShort);
                    }}
                    aria-label="Compartilhar e mais opções"
                    className="p-1 active:scale-90 transition-transform cursor-pointer"
                  >
                    <Forward
                      className="w-5 h-5 text-white drop-shadow-[0_1px_4px_rgba(0,0,0,0.9)]"
                      aria-hidden="true"
                    />
                  </button>

                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onOpenChannel?.(activeShort);
                    }}
                    aria-label={`Som original de ${activeShort.channelTitle}`}
                    className="w-6.5 h-6.5 rounded-full bg-[radial-gradient(circle,#27272a_0%,#111_55%,#3f3f46_100%)] p-[4px] border border-white/25 shrink-0 cursor-pointer shadow"
                  >
                    <img
                      src={activeShort.thumbnailUrl}
                      alt=""
                      referrerPolicy="no-referrer"
                      className={`w-full h-full rounded-full object-cover tiktok-disc-spin ${
                        isPlaying ? '' : 'tiktok-disc-paused'
                      }`}
                    />
                  </button>
                </div>
              </div>

              {/* Desktop Compact Creator + Sound Single Line */}
              <div className="hidden lg:flex pointer-events-auto items-center justify-between gap-3 min-w-0">
                <div className="flex items-center gap-1.5 min-w-0">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onOpenChannel?.(activeShort);
                    }}
                    className="text-[12.5px] font-display font-bold text-white hover:underline truncate drop-shadow cursor-pointer"
                  >
                    {formatHandle(activeShort.channelTitle)}
                  </button>
                  {activeShort.durationLabel && (
                    <span className="text-[11px] font-mono tabular-nums text-zinc-200/90 shrink-0 drop-shadow">
                      · {activeShort.durationLabel}
                    </span>
                  )}
                </div>

                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onOpenChannel?.(activeShort);
                  }}
                  className="inline-flex items-center gap-1 max-w-[210px] overflow-hidden text-[11px] text-white/90 hover:text-white drop-shadow cursor-pointer shrink-0"
                >
                  <Music className="w-3 h-3 shrink-0" aria-hidden="true" />
                  <div className="overflow-hidden whitespace-nowrap min-w-0">
                    <span className={isPlaying ? 'tiktok-marquee-track' : 'truncate inline-block'}>
                      <span>Som original · {activeShort.channelTitle}&nbsp;&nbsp;&nbsp;&nbsp;</span>
                      {isPlaying && (
                        <span aria-hidden="true">
                          Som original · {activeShort.channelTitle}&nbsp;&nbsp;&nbsp;&nbsp;
                        </span>
                      )}
                    </span>
                  </div>
                </button>
              </div>
            </div>
          )}

          {/* Compact Landscape bottom-right floating action buttons */}
          {showChrome && activeShort && isCompactLandscape && (
            <div
              data-no-swipe="true"
              className="absolute right-3 bottom-3 z-30 flex items-center gap-2"
            >
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onAudioUnlocked();
                  setLikePopTick((t) => t + 1);
                  onToggleLike?.(activeShort);
                }}
                aria-label="Curtir"
                className="w-9 h-9 rounded-full bg-black/60 backdrop-blur-md border border-white/15 flex items-center justify-center cursor-pointer"
              >
                <Heart
                  className={`w-4.5 h-4.5 ${
                    activeIsLiked ? 'fill-[#FE2C55] text-[#FE2C55]' : 'text-white'
                  }`}
                  aria-hidden="true"
                />
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onAudioUnlocked();
                  onOpenComments?.(activeShort);
                }}
                aria-label="Notas"
                className="w-9 h-9 rounded-full bg-black/60 backdrop-blur-md border border-white/15 flex items-center justify-center cursor-pointer"
              >
                <MessageCircle className="w-4.5 h-4.5 text-white" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onAudioUnlocked();
                  setSavePopTick((t) => t + 1);
                  onToggleSave(activeShort.id);
                }}
                aria-label="Salvar"
                className="w-9 h-9 rounded-full bg-black/60 backdrop-blur-md border border-white/15 flex items-center justify-center cursor-pointer"
              >
                <Bookmark
                  className={`w-4.5 h-4.5 ${
                    activeIsSaved ? 'fill-[#FACE15] text-[#FACE15]' : 'text-white'
                  }`}
                  aria-hidden="true"
                />
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onAudioUnlocked();
                  onShare(activeShort);
                }}
                aria-label="Enviar"
                className="w-9 h-9 rounded-full bg-black/60 backdrop-blur-md border border-white/15 flex items-center justify-center cursor-pointer"
              >
                <Forward className="w-4.5 h-4.5 text-white" aria-hidden="true" />
              </button>
            </div>
          )}

          {/* Flush Razor-Thin Progress Bar at Very Bottom Edge */}
          <PlaybackProgressBar
            visible={Boolean(activeShort && !hasError && !isCompactNativePip && !cleanDisplayMode)}
            activeVideoId={activeVideoId}
            fallbackDuration={fallbackDuration}
            playerReady={playerReady}
            isPlaying={isPlaying}
            hasError={hasError}
            isCompactLandscape={isCompactLandscape}
            getActivePlayer={getActivePlayer}
            onAudioUnlocked={onAudioUnlocked}
            clockHandleRef={clockHandleRef}
          />
        </div>
      </div>

      {/* Desktop Authentic TikTok Right Action Rail (OUTSIDE the video card — ZERO Overlap) */}
      {showChrome && activeShort && !isCompactLandscape && (
        <div
          data-no-swipe="true"
          className="hidden lg:flex flex-col items-center justify-end gap-4 shrink-0 w-[62px] pb-2"
        >
          {/* 1. Channel Avatar + Follow (+) Badge */}
          <div className="relative mb-1.5">
            <button
              type="button"
              onClick={() => onOpenChannel?.(activeShort)}
              aria-label={`Abrir canal ${activeShort.channelTitle}`}
              className="w-12 h-12 rounded-full border-2 border-white overflow-hidden bg-zinc-900 shadow-lg cursor-pointer block"
            >
              <img
                src={activeShort.thumbnailUrl}
                alt={activeShort.channelTitle}
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover"
              />
            </button>
            {onToggleFollow && (
              <button
                type="button"
                onClick={() => {
                  onAudioUnlocked();
                  onToggleFollow(activeShort);
                }}
                aria-label={
                  activeIsFollowed
                    ? `Deixar de seguir ${activeShort.channelTitle}`
                    : `Seguir ${activeShort.channelTitle}`
                }
                className={`absolute -bottom-2 left-1/2 -translate-x-1/2 w-[22px] h-[22px] rounded-full flex items-center justify-center shadow-md transition-transform active:scale-90 cursor-pointer ${
                  activeIsFollowed ? 'bg-white text-black' : 'bg-[#FE2C55] text-white'
                }`}
              >
                {activeIsFollowed ? (
                  <Check className="w-3.5 h-3.5 stroke-[3]" aria-hidden="true" />
                ) : (
                  <Plus className="w-3.5 h-3.5 stroke-[3]" aria-hidden="true" />
                )}
              </button>
            )}
          </div>

          {/* 2. Heart (Curtir) */}
          <button
            type="button"
            onClick={() => {
              onAudioUnlocked();
              setLikePopTick((t) => t + 1);
              onToggleLike?.(activeShort);
            }}
            aria-label={activeIsLiked ? 'Descurtir vídeo' : 'Curtir vídeo'}
            className="flex flex-col items-center gap-1 cursor-pointer group"
          >
            <span className="w-12 h-12 rounded-full bg-[#1f1f23] group-hover:bg-[#2a2a30] flex items-center justify-center transition-colors">
              <Heart
                key={activeIsLiked ? `dliked-${likePopTick}` : 'dunliked'}
                className={`w-6 h-6 transition-transform group-active:scale-90 ${
                  activeIsLiked
                    ? 'fill-[#FE2C55] text-[#FE2C55] tiktok-action-pop'
                    : 'fill-white text-white'
                }`}
                aria-hidden="true"
              />
            </span>
            <span className="text-[11.5px] font-semibold text-zinc-200 tabular-nums">
              {activeIsLiked ? '1' : activeViewsLabel ?? 'Curtir'}
            </span>
          </button>

          {/* 3. Comments (Notas) */}
          <button
            type="button"
            onClick={() => {
              onAudioUnlocked();
              onOpenComments?.(activeShort);
            }}
            aria-label="Abrir comentários e notas"
            className="flex flex-col items-center gap-1 cursor-pointer group"
          >
            <span className="w-12 h-12 rounded-full bg-[#1f1f23] group-hover:bg-[#2a2a30] flex items-center justify-center transition-colors">
              <MessageCircle
                className="w-6 h-6 fill-white text-white transition-transform group-active:scale-90"
                aria-hidden="true"
              />
            </span>
            <span className="text-[11.5px] font-semibold text-zinc-200 tabular-nums">
              {activeCommentCount > 0 ? activeCommentCount : 'Notas'}
            </span>
          </button>

          {/* 4. Bookmark (Salvar) */}
          <button
            type="button"
            onClick={() => {
              onAudioUnlocked();
              setSavePopTick((t) => t + 1);
              onToggleSave(activeShort.id);
            }}
            aria-label={activeIsSaved ? 'Remover dos salvos' : 'Salvar vídeo'}
            className="flex flex-col items-center gap-1 cursor-pointer group"
          >
            <span className="w-12 h-12 rounded-full bg-[#1f1f23] group-hover:bg-[#2a2a30] flex items-center justify-center transition-colors">
              <Bookmark
                key={activeIsSaved ? `dsaved-${savePopTick}` : 'dunsaved'}
                className={`w-6 h-6 transition-transform group-active:scale-90 ${
                  activeIsSaved
                    ? 'fill-[#FACE15] text-[#FACE15] tiktok-action-pop'
                    : 'fill-white text-white'
                }`}
                aria-hidden="true"
              />
            </span>
            <span className="text-[11.5px] font-semibold text-zinc-200">
              {activeIsSaved ? 'Salvo' : 'Salvar'}
            </span>
          </button>

          {/* 5. Share Arrow */}
          <button
            type="button"
            onClick={() => {
              onAudioUnlocked();
              onShare(activeShort);
            }}
            aria-label="Compartilhar e mais opções"
            className="flex flex-col items-center gap-1 cursor-pointer group"
          >
            <span className="w-12 h-12 rounded-full bg-[#1f1f23] group-hover:bg-[#2a2a30] flex items-center justify-center transition-colors">
              <Forward
                className="w-6 h-6 fill-white text-white transition-transform group-active:scale-90"
                aria-hidden="true"
              />
            </span>
            <span className="text-[11.5px] font-semibold text-zinc-200">Enviar</span>
          </button>

          {/* 6. Spinning TikTok Audio Vinyl Disc */}
          <button
            type="button"
            onClick={() => onOpenChannel?.(activeShort)}
            aria-label={`Som original de ${activeShort.channelTitle}`}
            className="mt-0.5 w-11 h-11 rounded-full bg-[radial-gradient(circle,#27272a_0%,#111_55%,#3f3f46_100%)] p-[7px] border border-white/15 shadow-lg cursor-pointer shrink-0"
          >
            <img
              src={activeShort.thumbnailUrl}
              alt=""
              referrerPolicy="no-referrer"
              className={`w-full h-full rounded-full object-cover tiktok-disc-spin ${
                isPlaying ? '' : 'tiktok-disc-paused'
              }`}
            />
          </button>
        </div>
      )}
    </div>
  );
});

