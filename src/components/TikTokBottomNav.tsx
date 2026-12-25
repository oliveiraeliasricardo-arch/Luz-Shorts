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
      className="lg:hidden fixed bottom-0 inset-x-0 z-40 bg-black border-t border-white/[0.06] safe-pb"
    >
      <div className="grid grid-cols-4 h-[42px] items-center">
        {TABS.map(({ id, label, Icon }) => {
          const isActive = activeTab === id;
          return (
            <button
              key={id}
              type="button"
              onClick={() => onSelectTab(id)}
              aria-label={label}
              aria-current={isActive ? 'page' : undefined}
              className={`relative h-full flex flex-col items-center justify-center transition-colors cursor-pointer active:scale-90 ${
                isActive ? 'text-white' : 'text-zinc-500 hover:text-zinc-200'
              }`}
            >
              <div className="relative">
                <Icon
                  className={`w-[20px] h-[20px] transition-transform ${
                    isActive ? 'stroke-[2.4]' : 'stroke-[1.7]'
                  }`}
                />
                {id === 'inbox' && hasInboxDot && (
                  <span
                    aria-hidden="true"
                    className="absolute -top-0.5 -right-1 w-1.5 h-1.5 rounded-full bg-[#FE2C55]"
                  />
                )}
              </div>
              <span
                aria-hidden="true"
                className={`w-1 h-1 rounded-full mt-0.5 transition-opacity ${
                  isActive ? 'bg-white opacity-100' : 'opacity-0'
                }`}
              />
              <span className="sr-only">{label}</span>
            </button>
          );
        })}
      </div>
    </nav>
  );
});
