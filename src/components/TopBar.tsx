import React from 'react';
import { Bell, BellRing, User } from 'lucide-react';
import type { ChristianShort } from '../types/shorts';
import { SearchBoxWithSuggestions } from './SearchBoxWithSuggestions';

interface TopBarProps {
  searchQuery?: string;
  onSearchChange?: (q: string) => void;
  onSearchSubmit?: (q: string) => void;
  onClearSearch?: () => void;
  catalogShorts?: ChristianShort[];
  apiBaseUrl?: string;
  isSearching?: boolean;
  notificationsEnabled?: boolean;
  profileInitial?: string;
  onGoHome: () => void;
  onOpenInbox?: () => void;
  onOpenProfile?: () => void;
  onOpenNotifications?: () => void;
}

export const TopBar: React.FC<TopBarProps> = React.memo(({
  searchQuery = '',
  onSearchChange,
  onSearchSubmit,
  onClearSearch,
  catalogShorts = [],
  apiBaseUrl = '',
  isSearching = false,
  notificationsEnabled = false,
  profileInitial = 'V',
  onGoHome,
  onOpenInbox,
  onOpenProfile,
  onOpenNotifications,
}) => {
  return (
    <header className="hidden lg:flex shrink-0 sticky top-0 z-30 h-[60px] bg-black/95 backdrop-blur-md border-b border-white/[0.08] px-6 items-center justify-between gap-8">
      {/* Brand mark with subtle TikTok-inspired dual-edge emblem */}
      <a
        href="/"
        onClick={(e) => {
          e.preventDefault();
          onGoHome();
        }}
        className="flex items-center gap-2.5 text-xl font-display font-extrabold tracking-tight text-white whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/40 rounded-md"
      >
        <span className="relative w-7 h-7 flex items-center justify-center shrink-0">
          <svg
            viewBox="0 0 24 24"
            className="w-6 h-6 text-[#25F4EE] fill-current absolute -translate-x-[1.5px] -translate-y-[1px]"
            aria-hidden="true"
          >
            <path d="M8 5.5v13l10-6.5-10-6.5z" />
          </svg>
          <svg
            viewBox="0 0 24 24"
            className="w-6 h-6 text-[#FE2C55] fill-current absolute translate-x-[1.5px] translate-y-[1px]"
            aria-hidden="true"
          >
            <path d="M8 5.5v13l10-6.5-10-6.5z" />
          </svg>
          <svg
            viewBox="0 0 24 24"
            className="w-6 h-6 text-white fill-current relative z-10"
            aria-hidden="true"
          >
            <path d="M8 5.5v13l10-6.5-10-6.5z" />
          </svg>
        </span>
        <span>GraçaPlay</span>
      </a>

      {/* Center TikTok Search Bar */}
      {onSearchChange && onSearchSubmit && (
        <div className="flex-1 max-w-[460px] min-w-0">
          <SearchBoxWithSuggestions
            value={searchQuery}
            onChange={onSearchChange}
            onSubmit={onSearchSubmit}
            onClear={onClearSearch}
            catalogShorts={catalogShorts}
            apiBaseUrl={apiBaseUrl}
            isSearching={isSearching}
            placeholder="Pesquisar"
          />
        </div>
      )}

      {/* Right minimalist action icons (NO upload button) */}
      <div className="flex items-center gap-3 shrink-0">
        {(onOpenInbox || onOpenNotifications) && (
          <button
            type="button"
            onClick={onOpenInbox ?? onOpenNotifications}
            aria-label={notificationsEnabled ? 'Caixa de entrada e notificações ativadas' : 'Caixa de entrada e notificações'}
            title="Caixa de entrada"
            className="w-10 h-10 rounded-full flex items-center justify-center text-zinc-200 hover:text-white hover:bg-white/[0.08] transition-colors cursor-pointer"
          >
            {notificationsEnabled ? (
              <BellRing className="w-5 h-5" aria-hidden="true" />
            ) : (
              <Bell className="w-5 h-5" aria-hidden="true" />
            )}
          </button>
        )}
        {onOpenProfile && (
          <button
            type="button"
            onClick={onOpenProfile}
            aria-label="Abrir perfil"
            title="Perfil"
            className="w-9 h-9 rounded-full bg-zinc-800 hover:bg-zinc-700 border border-white/15 flex items-center justify-center text-xs font-bold text-white transition-colors cursor-pointer"
          >
            {profileInitial ? profileInitial : <User className="w-4 h-4" aria-hidden="true" />}
          </button>
        )}
      </div>
    </header>
  );
});
