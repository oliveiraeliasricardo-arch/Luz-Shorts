import React from 'react';
import { Bell, BellRing, Bookmark, Compass, Home, User, Users } from 'lucide-react';
import type { FollowedChannel } from '../hooks/useTikTokSocialState';
import type { TikTokNavTab } from './TikTokBottomNav';

interface ShortsSidebarProps {
  activeNavTab: TikTokNavTab;
  feedTab: 'for_you' | 'following';
  savedActive: boolean;
  followedChannels: FollowedChannel[];
  savedCount: number;
  notificationsEnabled: boolean;
  onSelectForYou: () => void;
  onSelectFollowing: () => void;
  onSelectDiscover: () => void;
  onSelectSaved: () => void;
  onSelectInbox: () => void;
  onSelectProfile: () => void;
  onOpenChannel: (channel: { channelId: string; channelTitle: string; avatarUrl?: string }) => void;
  onOpenNotifications: () => void;
}

export const ShortsSidebar: React.FC<ShortsSidebarProps> = React.memo(({
  activeNavTab,
  feedTab,
  savedActive,
  followedChannels,
  savedCount,
  notificationsEnabled,
  onSelectForYou,
  onSelectFollowing,
  onSelectDiscover,
  onSelectSaved,
  onSelectInbox,
  onSelectProfile,
  onOpenChannel,
  onOpenNotifications,
}) => {
  const navItems: Array<{
    key: string;
    label: string;
    Icon: React.FC<{ className?: string }>;
    active: boolean;
    onClick: () => void;
    meta?: string;
  }> = [
    {
      key: 'for_you',
      label: 'Para você',
      Icon: Home,
      active: activeNavTab === 'home' && feedTab === 'for_you',
      onClick: onSelectForYou,
    },
    {
      key: 'following',
      label: 'Seguindo',
      Icon: Users,
      active: activeNavTab === 'home' && feedTab === 'following',
      onClick: onSelectFollowing,
      meta: followedChannels.length > 0 ? String(followedChannels.length) : undefined,
    },
    {
      key: 'discover',
      label: 'Descobrir',
      Icon: Compass,
      active: activeNavTab === 'discover',
      onClick: onSelectDiscover,
    },
    {
      key: 'saved',
      label: 'Salvos',
      Icon: Bookmark,
      active: activeNavTab === 'profile' && savedActive,
      onClick: onSelectSaved,
      meta: savedCount > 0 ? String(savedCount) : undefined,
    },
    {
      key: 'inbox',
      label: 'Entrada',
      Icon: Bell,
      active: activeNavTab === 'inbox',
      onClick: onSelectInbox,
    },
    {
      key: 'profile',
      label: 'Perfil',
      Icon: User,
      active: activeNavTab === 'profile' && !savedActive,
      onClick: onSelectProfile,
    },
  ];

  return (
    <aside className="hidden lg:flex flex-col w-[192px] shrink-0 sticky top-[50px] h-[calc(100vh-50px)] overflow-y-auto no-scrollbar py-3 px-2 border-r border-white/[0.06] bg-black">
      <nav aria-label="Menu principal" className="space-y-0.5">
        {navItems.map(({ key, label, Icon, active, onClick, meta }) => (
          <button
            key={key}
            type="button"
            onClick={onClick}
            className={`w-full h-11 px-3 rounded-lg flex items-center justify-between gap-3 text-[15px] transition-colors cursor-pointer whitespace-nowrap ${
              active
                ? 'text-[#FE2C55] font-bold bg-white/[0.04]'
                : 'text-zinc-200 font-semibold hover:bg-white/[0.06] hover:text-white'
            }`}
          >
            <span className="flex items-center gap-3 min-w-0">
              <Icon className="w-5 h-5 shrink-0" aria-hidden="true" />
              <span className="truncate">{label}</span>
            </span>
            {meta && (
              <span className="text-xs font-medium text-zinc-500 tabular-nums shrink-0">
                {meta}
              </span>
            )}
          </button>
        ))}
      </nav>

      <div className="h-px bg-white/[0.08] my-4 mx-2" />

      <div className="px-2 space-y-2.5 flex-1">
        <p className="text-xs font-semibold text-zinc-400 px-1">Canais seguidos</p>
        {followedChannels.length === 0 ? (
          <p className="text-xs text-zinc-500 px-1 leading-relaxed">
            Os canais que você seguir aparecerão aqui para acesso rápido.
          </p>
        ) : (
          <div className="space-y-1">
            {followedChannels.slice(0, 12).map((ch) => (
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
                className="w-full flex items-center gap-2.5 px-1.5 py-1.5 rounded-lg hover:bg-white/[0.06] transition-colors cursor-pointer text-left"
              >
                <img
                  src={ch.avatarUrl}
                  alt={ch.channelTitle}
                  referrerPolicy="no-referrer"
                  className="w-8 h-8 rounded-full object-cover shrink-0 border border-white/10"
                />
                <span className="text-xs font-semibold text-zinc-200 truncate">
                  {ch.channelTitle}
                </span>
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="pt-4 mt-4 border-t border-white/[0.08] px-2 space-y-3">
        <button
          type="button"
          onClick={onOpenNotifications}
          className={`w-full h-10 px-3 rounded-lg border text-xs font-semibold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer ${
            notificationsEnabled
              ? 'border-white/20 bg-white/10 text-white hover:bg-white/15'
              : 'border-zinc-800 bg-zinc-950 text-zinc-200 hover:bg-zinc-900'
          }`}
        >
          {notificationsEnabled ? (
            <BellRing className="w-4 h-4 shrink-0" aria-hidden="true" />
          ) : (
            <Bell className="w-4 h-4 shrink-0" aria-hidden="true" />
          )}
          <span className="truncate">
            {notificationsEnabled ? 'Alertas ativos' : 'Ativar alertas'}
          </span>
        </button>

        <p className="text-[11px] text-zinc-600 leading-relaxed px-1">
          Curadoria adventista para pregações, estudos, Shorts e Feliz7Play; louvores e testemunhos cristãos.
        </p>
      </div>
    </aside>
  );
});
