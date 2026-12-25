import React from 'react';
import {
  Bell,
  BellRing,
  Bookmark,
  ChevronRight,
  Heart,
  MessageCircle,
  Repeat2,
  Trash2,
  UserPlus,
} from 'lucide-react';
import type { ActivityEntry, FollowedChannel } from '../hooks/useTikTokSocialState';

interface TikTokInboxViewProps {
  notificationsEnabled: boolean;
  onOpenNotifications: () => void;
  followedChannels: FollowedChannel[];
  activityFeed: ActivityEntry[];
  onClearActivity: () => void;
  onOpenChannel: (channel: { channelId: string; channelTitle: string; avatarUrl?: string }) => void;
  onSelectActivityVideo: (videoId: string) => void;
}

function formatActivityTime(iso: string): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
  if (diffSec < 60) return 'agora';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h`;
  return `${Math.floor(diffHr / 24)}d`;
}

function renderActivityIcon(type: ActivityEntry['type']) {
  switch (type) {
    case 'like':
      return <Heart className="w-4 h-4 fill-[#FE2C55] text-[#FE2C55]" aria-hidden="true" />;
    case 'save':
      return <Bookmark className="w-4 h-4 fill-[#FACE15] text-[#FACE15]" aria-hidden="true" />;
    case 'repost':
      return <Repeat2 className="w-4 h-4 text-emerald-400" aria-hidden="true" />;
    case 'follow':
      return <UserPlus className="w-4 h-4 text-white" aria-hidden="true" />;
    case 'comment':
      return <MessageCircle className="w-4 h-4 text-zinc-200" aria-hidden="true" />;
  }
}

export const TikTokInboxView: React.FC<TikTokInboxViewProps> = ({
  notificationsEnabled,
  onOpenNotifications,
  followedChannels,
  activityFeed,
  onClearActivity,
  onOpenChannel,
  onSelectActivityVideo,
}) => {
  return (
    <div className="gracaplay-view-enter w-full h-full flex-1 overflow-y-auto bg-black text-white pb-20 lg:pb-10">
      <div className="max-w-[640px] mx-auto px-4 pt-3 sm:pt-6 space-y-6">
        <div className="flex items-center justify-between h-11">
          <h1 className="text-lg font-display font-bold text-white">Caixa de entrada</h1>
          {activityFeed.length > 0 && (
            <button
              type="button"
              onClick={onClearActivity}
              className="inline-flex items-center gap-1 text-xs text-zinc-400 hover:text-white cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Limpar</span>
            </button>
          )}
        </div>

        {/* Followed Channels Horizontal Strip */}
        {followedChannels.length > 0 && (
          <section className="space-y-2.5">
            <h2 className="text-xs font-semibold text-zinc-400">Canais seguidos</h2>
            <div className="flex items-center gap-3.5 overflow-x-auto no-scrollbar pb-1">
              {followedChannels.map((ch) => (
                <button
                  key={ch.channelKey}
                  type="button"
                  onClick={() =>
                    onOpenChannel({
                      channelId: ch.channelId,
                      channelTitle: ch.channelTitle,
                      avatarUrl: ch.avatarUrl,
                    })
                  }
                  className="flex flex-col items-center gap-1.5 w-[68px] shrink-0 cursor-pointer group"
                >
                  <div className="w-14 h-14 rounded-full p-0.5 border-2 border-[#FE2C55]">
                    <img
                      src={ch.avatarUrl}
                      alt={ch.channelTitle}
                      referrerPolicy="no-referrer"
                      className="w-full h-full rounded-full object-cover"
                    />
                  </div>
                  <span className="text-[11px] text-zinc-200 truncate w-full text-center">
                    {ch.channelTitle}
                  </span>
                </button>
              ))}
            </div>
          </section>
        )}

        {/* Push Notifications Row */}
        <button
          type="button"
          onClick={onOpenNotifications}
          className="w-full flex items-center gap-3.5 py-3 px-3 rounded-xl bg-zinc-950 hover:bg-zinc-900 border border-white/[0.08] text-left transition-colors cursor-pointer"
        >
          <div
            className={`w-12 h-12 rounded-full flex items-center justify-center shrink-0 ${
              notificationsEnabled ? 'bg-white text-black' : 'bg-zinc-800 text-zinc-200'
            }`}
          >
            {notificationsEnabled ? (
              <BellRing className="w-5 h-5" aria-hidden="true" />
            ) : (
              <Bell className="w-5 h-5" aria-hidden="true" />
            )}
          </div>
          <div className="flex-1 min-w-0">
            <p className="text-sm font-semibold text-white">Notificações de novos vídeos</p>
            <p className="text-xs text-zinc-400 mt-0.5">
              {notificationsEnabled
                ? 'Ativadas para avisar quando novos vídeos forem publicados'
                : 'Toque para ativar alertas mesmo com o app fechado'}
            </p>
          </div>
          <ChevronRight className="w-4 h-4 text-zinc-500 shrink-0" aria-hidden="true" />
        </button>

        {/* Activity Feed */}
        <section className="space-y-3">
          <h2 className="text-xs font-semibold text-zinc-400">Atividade recente</h2>
          {activityFeed.length === 0 ? (
            <div className="py-12 flex flex-col items-center justify-center text-center gap-2 text-zinc-500">
              <Bell className="w-8 h-8 text-zinc-700" aria-hidden="true" />
              <p className="text-sm font-medium text-zinc-300">
                Nenhuma atividade recente
              </p>
              <p className="text-xs text-zinc-500 max-w-[260px]">
                Suas curtidas, salvos, republicações, comentários e canais seguidos aparecerão aqui.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-white/[0.06]">
              {activityFeed.map((entry) => (
                <button
                  key={entry.id}
                  type="button"
                  onClick={() => {
                    if (entry.type === 'follow') {
                      onOpenChannel({
                        channelId: entry.targetId,
                        channelTitle: entry.targetTitle,
                        avatarUrl: entry.thumbnailUrl,
                      });
                    } else {
                      onSelectActivityVideo(entry.targetId);
                    }
                  }}
                  className="w-full py-3 flex items-center gap-3 text-left hover:bg-white/[0.03] px-1 rounded-lg transition-colors cursor-pointer"
                >
                  <div className="w-10 h-10 rounded-full bg-zinc-900 border border-white/[0.08] flex items-center justify-center shrink-0">
                    {renderActivityIcon(entry.type)}
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="text-xs text-zinc-300 leading-snug">
                      <span className="font-semibold text-white">{entry.label}</span>{' '}
                      <span className="text-zinc-400">· {formatActivityTime(entry.createdAt)}</span>
                    </p>
                    <p className="text-xs text-zinc-400 truncate mt-0.5">{entry.targetTitle}</p>
                  </div>
                  {entry.thumbnailUrl && (
                    <img
                      src={entry.thumbnailUrl}
                      alt=""
                      referrerPolicy="no-referrer"
                      className={`w-10 shrink-0 object-cover border border-white/10 ${
                        entry.type === 'follow' ? 'h-10 rounded-full' : 'h-12 rounded-md'
                      }`}
                    />
                  )}
                </button>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
};
