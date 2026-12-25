import React, { useMemo, useState } from 'react';
import {
  Bell,
  Bookmark,
  Check,
  Clock,
  Edit3,
  Heart,
  Play,
  Repeat2,
  Trash2,
  X,
} from 'lucide-react';
import type { ChristianShort } from '../types/shorts';
import {
  type FollowedChannel,
  type UserProfileData,
  formatHandle,
  getChannelKey,
} from '../hooks/useTikTokSocialState';

export type ProfileSubTab = 'saved' | 'reposted' | 'liked' | 'history';

function formatCompactCount(n: number | null): string | null {
  if (n === null || !Number.isFinite(n)) return null;
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1).replace('.', ',')}M`;
  if (n >= 1_000) return `${Math.round(n / 1_000)}K`;
  return String(n);
}

interface TikTokVideoGridProps {
  items: ChristianShort[];
  emptyTitle: string;
  emptySubtitle: string;
  onSelectVideo: (short: ChristianShort) => void;
}

export const TikTokVideoGrid: React.FC<TikTokVideoGridProps> = ({
  items,
  emptyTitle,
  emptySubtitle,
  onSelectVideo,
}) => {
  if (items.length === 0) {
    return (
      <div className="py-16 px-6 flex flex-col items-center justify-center text-center gap-2">
        <p className="text-sm font-semibold text-zinc-200">{emptyTitle}</p>
        <p className="text-xs text-zinc-500 max-w-[260px]">{emptySubtitle}</p>
      </div>
    );
  }

  return (
    <div className="grid grid-cols-3 gap-0.5 sm:gap-1.5">
      {items.map((item) => {
        const badge = formatCompactCount(item.viewCount) || item.durationLabel;
        return (
          <button
            key={item.id}
            type="button"
            onClick={() => onSelectVideo(item)}
            aria-label={`Assistir ${item.title}`}
            className="group relative aspect-[3/4] w-full bg-zinc-900 overflow-hidden text-left cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/50 sm:rounded-md"
          >
            <img
              src={item.thumbnailUrl}
              alt={item.title}
              referrerPolicy="no-referrer"
              loading="lazy"
              className="w-full h-full object-cover transition-transform duration-200 group-hover:scale-105"
            />
            <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-transparent to-transparent pointer-events-none" />
            <div className="absolute bottom-1.5 left-1.5 right-1.5 flex items-center gap-1 text-[11px] font-semibold text-white tabular-nums drop-shadow">
              <Play className="w-3 h-3 fill-current shrink-0" aria-hidden="true" />
              <span className="truncate">{badge || item.categoryLabel}</span>
            </div>
          </button>
        );
      })}
    </div>
  );
};

interface TikTokUserProfileViewProps {
  profile: UserProfileData;
  initialTab?: ProfileSubTab;
  savedItems: ChristianShort[];
  repostedItems: ChristianShort[];
  likedItems: ChristianShort[];
  watchHistory: ChristianShort[];
  followedChannels: FollowedChannel[];
  onUpdateProfile: (patch: Partial<UserProfileData>) => void;
  onSelectVideo: (short: ChristianShort) => void;
  onOpenChannel: (channel: { channelId: string; channelTitle: string; avatarUrl?: string }) => void;
  onClearHistory: () => void;
  onOpenNotifications: () => void;
}

export const TikTokUserProfileView: React.FC<TikTokUserProfileViewProps> = ({
  profile,
  initialTab = 'saved',
  savedItems,
  repostedItems,
  likedItems,
  watchHistory,
  followedChannels,
  onUpdateProfile,
  onSelectVideo,
  onOpenChannel,
  onClearHistory,
  onOpenNotifications,
}) => {
  const [subTab, setSubTab] = useState<ProfileSubTab>(initialTab);
  const [editing, setEditing] = useState(false);
  const [draftName, setDraftName] = useState(profile.displayName);
  const [draftHandle, setDraftHandle] = useState(profile.handle);
  const [draftBio, setDraftBio] = useState(profile.bio);
  const [showFollowing, setShowFollowing] = useState(false);

  const initial = (profile.displayName || 'V').charAt(0).toUpperCase();

  const openEdit = () => {
    setDraftName(profile.displayName);
    setDraftHandle(profile.handle);
    setDraftBio(profile.bio);
    setEditing(true);
  };

  const saveEdit = (e: React.FormEvent) => {
    e.preventDefault();
    onUpdateProfile({
      displayName: draftName,
      handle: draftHandle,
      bio: draftBio,
    });
    setEditing(false);
  };

  const tabMeta: Array<{
    id: ProfileSubTab;
    label: string;
    Icon: React.FC<{ className?: string }>;
    count: number;
  }> = [
    { id: 'saved', label: 'Salvos', Icon: Bookmark, count: savedItems.length },
    { id: 'reposted', label: 'Republicados', Icon: Repeat2, count: repostedItems.length },
    { id: 'liked', label: 'Curtidos', Icon: Heart, count: likedItems.length },
    { id: 'history', label: 'Histórico', Icon: Clock, count: watchHistory.length },
  ];

  return (
    <div className="gracaplay-view-enter w-full h-full flex-1 overflow-y-auto bg-black text-white pb-20 lg:pb-10">
      <div className="max-w-[780px] mx-auto px-0 sm:px-6 pt-3 sm:pt-6">
        {/* Top Profile Header */}
        <div className="flex items-center justify-between px-4 sm:px-0 h-11 mb-4">
          <div className="w-9" />
          <h1 className="text-base font-display font-bold text-white truncate">
            {profile.displayName}
          </h1>
          <button
            type="button"
            onClick={onOpenNotifications}
            aria-label="Configurações de notificações"
            className="w-9 h-9 rounded-full flex items-center justify-center text-zinc-200 hover:bg-zinc-900 transition-colors cursor-pointer"
          >
            <Bell className="w-5 h-5" aria-hidden="true" />
          </button>
        </div>

        {/* Avatar, handle, counters & actions */}
        <div className="flex flex-col items-center text-center px-6 space-y-3">
          <div className="w-24 h-24 rounded-full bg-zinc-900 border border-white/15 flex items-center justify-center text-3xl font-display font-bold text-white shadow-xl">
            {initial}
          </div>

          <div>
            <p className="text-sm font-semibold text-zinc-100">{profile.handle}</p>
          </div>

          <div className="flex items-center justify-center gap-8 pt-1">
            <button
              type="button"
              onClick={() => setShowFollowing((v) => !v)}
              className="flex flex-col items-center cursor-pointer group"
            >
              <span className="text-lg font-bold text-white tabular-nums">
                {followedChannels.length}
              </span>
              <span className="text-xs text-zinc-400 group-hover:text-zinc-200">
                Seguindo
              </span>
            </button>
            <button
              type="button"
              onClick={() => setSubTab('liked')}
              className="flex flex-col items-center cursor-pointer group"
            >
              <span className="text-lg font-bold text-white tabular-nums">
                {likedItems.length}
              </span>
              <span className="text-xs text-zinc-400 group-hover:text-zinc-200">
                Curtidas
              </span>
            </button>
            <button
              type="button"
              onClick={() => setSubTab('saved')}
              className="flex flex-col items-center cursor-pointer group"
            >
              <span className="text-lg font-bold text-white tabular-nums">
                {savedItems.length}
              </span>
              <span className="text-xs text-zinc-400 group-hover:text-zinc-200">
                Salvos
              </span>
            </button>
          </div>

          <div className="flex items-center gap-2 pt-1">
            <button
              type="button"
              onClick={openEdit}
              className="inline-flex items-center gap-1.5 h-10 px-5 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-white/[0.1] text-sm font-semibold text-white transition-colors cursor-pointer"
            >
              <Edit3 className="w-4 h-4" aria-hidden="true" />
              <span>Editar perfil</span>
            </button>
          </div>

          {profile.bio && (
            <p className="text-xs text-zinc-300 max-w-[340px] leading-relaxed">
              {profile.bio}
            </p>
          )}
        </div>

        {/* Inline Followed Channels drawer when tapping "Seguindo" */}
        {showFollowing && (
          <div className="mt-5 mx-4 sm:mx-0 p-3.5 rounded-xl bg-zinc-950 border border-white/[0.08] space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-zinc-200">
                Canais que você segue ({followedChannels.length})
              </span>
              <button
                type="button"
                onClick={() => setShowFollowing(false)}
                aria-label="Fechar lista de canais"
                className="text-zinc-400 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>
            {followedChannels.length === 0 ? (
              <p className="text-xs text-zinc-500">
                Você ainda não seguiu nenhum canal. Toque no + ao lado do avatar no feed para seguir.
              </p>
            ) : (
              <div className="flex items-center gap-3 overflow-x-auto no-scrollbar pb-1">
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
                    className="flex flex-col items-center gap-1.5 w-[72px] shrink-0 cursor-pointer group"
                  >
                    <img
                      src={ch.avatarUrl}
                      alt={ch.channelTitle}
                      referrerPolicy="no-referrer"
                      className="w-12 h-12 rounded-full object-cover border border-white/15 group-hover:scale-105 transition-transform"
                    />
                    <span className="text-[11px] text-zinc-300 truncate w-full text-center">
                      {ch.channelTitle}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {/* TikTok Icon Tabs */}
        <div
          role="tablist"
          aria-label="Coleções do perfil"
          className="grid grid-cols-4 border-b border-white/[0.08] mt-6 sticky top-0 z-10 bg-black/95 backdrop-blur-md"
        >
          {tabMeta.map(({ id, label, Icon }) => {
            const active = subTab === id;
            return (
              <button
                key={id}
                role="tab"
                type="button"
                aria-selected={active}
                aria-label={label}
                onClick={() => setSubTab(id)}
                className={`relative h-12 flex flex-col items-center justify-center gap-0.5 cursor-pointer transition-colors ${
                  active ? 'text-white' : 'text-zinc-500 hover:text-zinc-200'
                }`}
              >
                <Icon className="w-5 h-5" aria-hidden="true" />
                {active && (
                  <span
                    aria-hidden="true"
                    className="absolute bottom-0 left-1/2 -translate-x-1/2 w-10 h-0.5 bg-white rounded-full"
                  />
                )}
              </button>
            );
          })}
        </div>

        {/* History clear helper */}
        {subTab === 'history' && watchHistory.length > 0 && (
          <div className="flex items-center justify-between px-4 sm:px-0 py-2.5">
            <span className="text-xs text-zinc-400">
              Assistidos recentemente ({watchHistory.length})
            </span>
            <button
              type="button"
              onClick={onClearHistory}
              className="inline-flex items-center gap-1 text-xs text-zinc-400 hover:text-white cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Limpar</span>
            </button>
          </div>
        )}

        {/* Grids */}
        <div className={subTab === 'history' && watchHistory.length > 0 ? '' : 'pt-1'}>
          {subTab === 'saved' && (
            <TikTokVideoGrid
              items={savedItems}
              emptyTitle="Nenhum vídeo salvo"
              emptySubtitle="Toque no ícone de favorito ao lado de qualquer vídeo para guardá-lo aqui."
              onSelectVideo={onSelectVideo}
            />
          )}
          {subTab === 'reposted' && (
            <TikTokVideoGrid
              items={repostedItems}
              emptyTitle="Nenhum vídeo republicado"
              emptySubtitle="Use o botão Republicar no menu de compartilhar para destacar vídeos aqui."
              onSelectVideo={onSelectVideo}
            />
          )}
          {subTab === 'liked' && (
            <TikTokVideoGrid
              items={likedItems}
              emptyTitle="Nenhum vídeo curtido"
              emptySubtitle="Dê dois cliques na tela ou toque no coração para curtir seus vídeos favoritos."
              onSelectVideo={onSelectVideo}
            />
          )}
          {subTab === 'history' && (
            <TikTokVideoGrid
              items={watchHistory}
              emptyTitle="Seu histórico está vazio"
              emptySubtitle="Os vídeos que você assistir aparecerão aqui para revisitar quando quiser."
              onSelectVideo={onSelectVideo}
            />
          )}
        </div>
      </div>

      {/* Edit Profile Modal */}
      {editing && (
        <div
          className="gracaplay-backdrop-enter fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/75 backdrop-blur-xs p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Editar perfil"
          onClick={() => setEditing(false)}
        >
          <form
            onSubmit={saveEdit}
            onClick={(e) => e.stopPropagation()}
            className="gracaplay-sheet-enter w-full sm:max-w-md bg-[#121212] rounded-t-2xl sm:rounded-2xl border border-white/[0.1] p-5 safe-pb space-y-4"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-base font-display font-bold text-white">Editar perfil</h2>
              <button
                type="button"
                onClick={() => setEditing(false)}
                aria-label="Fechar"
                className="w-9 h-9 rounded-full flex items-center justify-center text-zinc-400 hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" aria-hidden="true" />
              </button>
            </div>

            <div className="space-y-3">
              <label className="block space-y-1">
                <span className="text-xs text-zinc-400">Nome</span>
                <input
                  type="text"
                  value={draftName}
                  onChange={(e) => setDraftName(e.target.value)}
                  maxLength={32}
                  className="w-full h-11 px-3 rounded-lg bg-zinc-900 border border-white/[0.1] text-sm text-white focus:outline-none focus:border-white/35"
                />
              </label>

              <label className="block space-y-1">
                <span className="text-xs text-zinc-400">Usuário</span>
                <input
                  type="text"
                  value={draftHandle}
                  onChange={(e) => setDraftHandle(e.target.value)}
                  maxLength={28}
                  className="w-full h-11 px-3 rounded-lg bg-zinc-900 border border-white/[0.1] text-sm text-white focus:outline-none focus:border-white/35"
                />
              </label>

              <label className="block space-y-1">
                <span className="text-xs text-zinc-400">Biografia</span>
                <textarea
                  value={draftBio}
                  onChange={(e) => setDraftBio(e.target.value)}
                  maxLength={140}
                  rows={3}
                  className="w-full p-3 rounded-lg bg-zinc-900 border border-white/[0.1] text-sm text-white resize-none focus:outline-none focus:border-white/35"
                />
              </label>
            </div>

            <button
              type="submit"
              className="w-full h-11 rounded-lg bg-[#FE2C55] hover:bg-[#e8224a] text-sm font-semibold text-white inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
            >
              <Check className="w-4 h-4" aria-hidden="true" />
              <span>Salvar alterações</span>
            </button>
          </form>
        </div>
      )}
    </div>
  );
};

interface TikTokChannelSheetProps {
  channel: { channelId: string; channelTitle: string; avatarUrl?: string } | null;
  allShorts: ChristianShort[];
  isFollowing: boolean;
  onToggleFollow: (sampleItem: ChristianShort) => void;
  onSelectVideo: (short: ChristianShort) => void;
  onClose: () => void;
}

export const TikTokChannelSheet: React.FC<TikTokChannelSheetProps> = ({
  channel,
  allShorts,
  isFollowing,
  onToggleFollow,
  onSelectVideo,
  onClose,
}) => {
  const channelVideos = useMemo(() => {
    if (!channel) return [];
    const targetKey = getChannelKey(channel);
    return allShorts.filter((item) => getChannelKey(item) === targetKey);
  }, [channel, allShorts]);

  if (!channel) return null;

  const sampleItem = channelVideos[0];
  const avatarUrl = channel.avatarUrl || sampleItem?.thumbnailUrl;

  return (
    <div
      className="gracaplay-backdrop-enter fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/70 backdrop-blur-[2px] p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label={`Perfil do canal ${channel.channelTitle}`}
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="gracaplay-sheet-enter w-full sm:max-w-[520px] max-h-[82dvh] bg-[#121212] rounded-t-2xl sm:rounded-2xl border border-white/[0.1] flex flex-col overflow-hidden text-white shadow-2xl"
      >
        <div className="sm:hidden w-10 h-1 bg-zinc-600 rounded-full mx-auto mt-2.5 shrink-0" />

        <div className="relative flex items-center justify-center h-12 px-4 border-b border-white/[0.08] shrink-0">
          <h2 className="text-sm font-semibold text-white truncate max-w-[75%]">
            {channel.channelTitle}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar perfil do canal"
            className="absolute right-2 w-10 h-10 rounded-full flex items-center justify-center text-zinc-400 hover:text-white cursor-pointer"
          >
            <X className="w-5 h-5" aria-hidden="true" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-4 py-5 space-y-5 safe-pb">
          <div className="flex flex-col items-center text-center gap-2.5">
            {avatarUrl ? (
              <img
                src={avatarUrl}
                alt={channel.channelTitle}
                referrerPolicy="no-referrer"
                className="w-20 h-20 rounded-full object-cover border border-white/15"
              />
            ) : (
              <div className="w-20 h-20 rounded-full bg-zinc-800 flex items-center justify-center text-2xl font-bold">
                {channel.channelTitle.charAt(0).toUpperCase()}
              </div>
            )}
            <div>
              <p className="text-base font-display font-bold text-white">
                {channel.channelTitle}
              </p>
              <p className="text-xs text-zinc-400 mt-0.5">
                {formatHandle(channel.channelTitle)} · {channelVideos.length}{' '}
                {channelVideos.length === 1 ? 'vídeo carregado' : 'vídeos carregados'}
              </p>
            </div>
            {sampleItem && (
              <button
                type="button"
                onClick={() => onToggleFollow(sampleItem)}
                className={`h-10 px-7 rounded-lg text-sm font-semibold transition-colors cursor-pointer ${
                  isFollowing
                    ? 'bg-zinc-800 hover:bg-zinc-700 text-white border border-white/10'
                    : 'bg-[#FE2C55] hover:bg-[#e8224a] text-white'
                }`}
              >
                {isFollowing ? 'Seguindo' : 'Seguir'}
              </button>
            )}
          </div>

          <TikTokVideoGrid
            items={channelVideos}
            emptyTitle="Nenhum vídeo deste canal carregado agora"
            emptySubtitle="Continue assistindo ou pesquise pelo nome do canal para encontrar mais vídeos."
            onSelectVideo={(item) => {
              onClose();
              onSelectVideo(item);
            }}
          />
        </div>
      </div>
    </div>
  );
};
