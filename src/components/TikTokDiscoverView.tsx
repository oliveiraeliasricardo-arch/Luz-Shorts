import React, { useMemo, useState } from 'react';
import { Search, X } from 'lucide-react';
import type { ChristianShort } from '../types/shorts';
import { SearchBoxWithSuggestions } from './SearchBoxWithSuggestions';
import { TikTokVideoGrid } from './TikTokProfileView';
import { CrossSpinner } from './CrossSpinner';

interface TikTokDiscoverViewProps {
  searchQuery: string;
  submittedQuery: string;
  onSearchChange: (q: string) => void;
  onSearchSubmit: (q: string) => void;
  onClearSearch: () => void;
  catalogShorts: ChristianShort[];
  searchResultShorts: ChristianShort[];
  apiBaseUrl: string;
  isSearching: boolean;
  isLoadingMore: boolean;
  hasMore: boolean;
  onLoadMore: () => void;
  onSelectVideo: (short: ChristianShort) => void;
}

const DISCOVER_TOPICS = [
  { label: 'Todos', query: '' },
  { label: '#pregacao', query: 'pregação' },
  { label: '#louvor', query: 'louvor' },
  { label: '#escola_sabatina', query: 'escola sabatina' },
  { label: '#biblia', query: 'bíblia' },
  { label: '#testemunho', query: 'testemunho' },
  { label: '#feliz7play', query: 'feliz7play' },
  { label: '#oracao', query: 'oração' },
  { label: '#hinario', query: 'novo hinário adventista' },
];

export const TikTokDiscoverView: React.FC<TikTokDiscoverViewProps> = ({
  searchQuery,
  submittedQuery,
  onSearchChange,
  onSearchSubmit,
  onClearSearch,
  catalogShorts,
  searchResultShorts,
  apiBaseUrl,
  isSearching,
  isLoadingMore,
  hasMore,
  onLoadMore,
  onSelectVideo,
}) => {
  const [selectedTopic, setSelectedTopic] = useState('');
  const isQueryActive = submittedQuery.trim().length >= 2;

  const gridItems = useMemo(() => {
    if (isQueryActive) return searchResultShorts;
    return catalogShorts;
  }, [isQueryActive, searchResultShorts, catalogShorts]);

  const handlePickTopic = (query: string) => {
    setSelectedTopic(query);
    if (!query) {
      onClearSearch();
      return;
    }
    onSearchChange(query);
    onSearchSubmit(query);
  };

  return (
    <div className="gracaplay-view-enter w-full h-full flex-1 overflow-y-auto bg-black text-white pb-20 lg:pb-10">
      <div className="max-w-[980px] mx-auto px-3 sm:px-6 pt-3 sm:pt-5 space-y-4">
        {/* Search header */}
        <div className="sticky top-0 z-20 bg-black/95 backdrop-blur-md pt-1 pb-2.5 space-y-3">
          <div className="flex items-center gap-2">
            <div className="flex-1 min-w-0">
              <SearchBoxWithSuggestions
                value={searchQuery}
                onChange={onSearchChange}
                onSubmit={(q) => {
                  setSelectedTopic(q);
                  onSearchSubmit(q);
                }}
                onClear={() => {
                  setSelectedTopic('');
                  onClearSearch();
                }}
                catalogShorts={catalogShorts}
                apiBaseUrl={apiBaseUrl}
                isSearching={isSearching}
                placeholder="Pesquisar pregações, louvores, temas..."
              />
            </div>
            {isQueryActive && (
              <button
                type="button"
                onClick={() => {
                  setSelectedTopic('');
                  onClearSearch();
                }}
                aria-label="Limpar busca"
                className="w-10 h-10 rounded-full flex items-center justify-center text-zinc-400 hover:text-white hover:bg-zinc-900 shrink-0 cursor-pointer"
              >
                <X className="w-5 h-5" aria-hidden="true" />
              </button>
            )}
          </div>

          {/* Interactive hashtag topic strip (button elements) */}
          <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-0.5">
            {DISCOVER_TOPICS.map((topic) => {
              const active = isQueryActive
                ? submittedQuery.toLowerCase() === topic.query.toLowerCase() ||
                  selectedTopic === topic.query
                : topic.query === '';
              return (
                <button
                  key={topic.label}
                  type="button"
                  onClick={() => handlePickTopic(topic.query)}
                  className={`h-8 px-3.5 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                    active
                      ? 'bg-white text-black font-semibold'
                      : 'bg-zinc-900 text-zinc-300 hover:bg-zinc-800 hover:text-white'
                  }`}
                >
                  {topic.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Title row */}
        <div className="flex items-center justify-between px-1">
          <h2 className="text-sm font-display font-bold text-white flex items-center gap-2">
            <Search className="w-4 h-4 text-zinc-400" aria-hidden="true" />
            <span>
              {isQueryActive ? `Resultados para “${submittedQuery}”` : 'Em alta no GraçaPlay'}
            </span>
          </h2>
          <span className="text-xs text-zinc-500 tabular-nums">
            {gridItems.length} {gridItems.length === 1 ? 'vídeo' : 'vídeos'}
          </span>
        </div>

        {isSearching && gridItems.length === 0 ? (
          <div className="py-16 flex flex-col items-center justify-center gap-3 text-zinc-400">
            <CrossSpinner className="w-7 h-7 text-white" />
            <p className="text-xs font-medium">Buscando vídeos...</p>
          </div>
        ) : (
          <TikTokVideoGrid
            items={gridItems}
            emptyTitle={
              isQueryActive ? 'Nenhum vídeo encontrado' : 'Nenhum vídeo disponível ainda'
            }
            emptySubtitle={
              isQueryActive
                ? 'Tente outro termo ou escolha um dos temas acima.'
                : 'Volte para o início enquanto carregamos novos vídeos.'
            }
            onSelectVideo={onSelectVideo}
          />
        )}

        {isQueryActive && hasMore && (
          <div className="pt-2 pb-6 flex justify-center">
            <button
              type="button"
              onClick={onLoadMore}
              disabled={isLoadingMore}
              className="h-10 px-6 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-white/[0.1] text-xs font-semibold text-white inline-flex items-center gap-2 disabled:opacity-60 cursor-pointer"
            >
              {isLoadingMore && <CrossSpinner className="w-4 h-4 text-white" />}
              <span>{isLoadingMore ? 'Carregando...' : 'Carregar mais vídeos'}</span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
