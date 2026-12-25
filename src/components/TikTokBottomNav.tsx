import React from 'react';
import { Bell, Compass, Home, User } from 'lucide-react';

export type TikTokNavTab = 'home' | 'discover' | 'inbox' | 'profile';

interface TikTokBottomNavProps {
  activeTab: TikTokNavTab;
  onSelectTab: (tab: TikTokNavTab) => void;
  hasInboxDot?: boolean;
}

const TABS: Array<{
  id: TikTokNavTab;
  label: string;
  Icon: React.FC<{ className?: string }>;
}> = [
  { id: 'home', label: 'Início', Icon: Home },
  { id: 'discover', label: 'Descobrir', Icon: Compass },
  { id: 'inbox', label: 'Entrada', Icon: Bell },
  { id: 'profile', label: 'Perfil', Icon: User },
];

export const TikTokBottomNav: React.FC<TikTokBottomNavProps> = React.memo(({
  activeTab,
  onSelectTab,
  hasInboxDot = false,
}) => {
  return (
    <nav
      aria-label="Navegação principal"
      className="lg:hidden fixed bottom-0 inset-x-0 z-40 bg-black/95 backdrop-blur-md border-t border-white/[0.08] safe-pb"
    >
      <div className="grid grid-cols-4 h-[54px] items-center">
        {TABS.map(({ id, label, Icon }) => {
          const isActive = activeTab === id;
          return (
            <button
              key={id}
              type="button"
              onClick={() => onSelectTab(id)}
              aria-current={isActive ? 'page' : undefined}
              className={`relative h-full min-h-[44px] flex flex-col items-center justify-center gap-0.5 transition-colors cursor-pointer active:scale-95 ${
                isActive ? 'text-white' : 'text-zinc-500 hover:text-zinc-200'
              }`}
            >
              <div className="relative">
                <Icon
                  className={`w-[22px] h-[22px] transition-transform ${
                    isActive ? 'scale-105 stroke-[2.4]' : 'stroke-[1.9]'
                  }`}
                />
                {id === 'inbox' && hasInboxDot && (
                  <span
                    aria-hidden="true"
                    className="absolute -top-0.5 -right-1 w-2 h-2 rounded-full bg-[#FE2C55]"
                  />
                )}
              </div>
              <span
                className={`text-[10px] leading-none tracking-tight ${
                  isActive ? 'font-semibold text-white' : 'font-medium text-zinc-500'
                }`}
              >
                {label}
              </span>
            </button>
          );
        })}
      </div>
    </nav>
  );
});
