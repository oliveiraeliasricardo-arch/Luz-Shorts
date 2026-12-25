import React, { useEffect, useRef, useState } from 'react';
import { Heart, MessageCircle, Send, Trash2, X } from 'lucide-react';
import type { ChristianShort } from '../types/shorts';
import type { VideoComment } from '../hooks/useTikTokSocialState';

interface TikTokCommentsSheetProps {
  short: ChristianShort | null;
  isOpen: boolean;
  comments: VideoComment[];
  onClose: () => void;
  onAddComment: (short: ChristianShort, text: string) => void;
  onDeleteComment: (videoId: string, commentId: string) => void;
  onToggleCommentLike: (videoId: string, commentId: string) => void;
}

const QUICK_EMOJIS = ['🙏', '🙌', '❤️', '🔥', '✝️', '✨', '👏', '🕊️'];

function formatRelativeTime(iso: string): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
  if (diffSec < 60) return 'agora';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin} min`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr} h`;
  const diffDays = Math.floor(diffHr / 24);
  return `${diffDays} d`;
}

export const TikTokCommentsSheet: React.FC<TikTokCommentsSheetProps> = ({
  short,
  isOpen,
  comments,
  onClose,
  onAddComment,
  onDeleteComment,
  onToggleCommentLike,
}) => {
  const [draft, setDraft] = useState('');
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [isOpen, onClose]);

  useEffect(() => {
    if (!isOpen) setDraft('');
  }, [isOpen, short?.id]);

  if (!isOpen || !short) return null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = draft.trim();
    if (!clean) return;
    onAddComment(short, clean);
    setDraft('');
  };

  const handleEmoji = (emoji: string) => {
    setDraft((prev) => `${prev}${emoji}`);
    inputRef.current?.focus();
  };

  return (
    <div
      className="gracaplay-backdrop-enter fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 backdrop-blur-[2px] p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Comentários e notas do vídeo"
      onClick={onClose}
    >
      <div
        className="gracaplay-sheet-enter w-full sm:max-w-[440px] h-[68dvh] sm:h-[580px] bg-[#121212] rounded-t-2xl sm:rounded-2xl border border-white/[0.08] flex flex-col overflow-hidden text-zinc-100 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sm:hidden w-10 h-1 bg-zinc-600 rounded-full mx-auto mt-2.5 shrink-0" />

        <div className="relative flex items-center justify-center h-12 px-4 border-b border-white/[0.08] shrink-0">
          <h2 className="text-sm font-semibold text-white tabular-nums">
            {comments.length === 0
              ? 'Comentários e notas'
              : comments.length === 1
                ? '1 comentário'
                : `${comments.length} comentários`}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar comentários"
            className="absolute right-2 w-10 h-10 flex items-center justify-center rounded-full text-zinc-400 hover:text-white hover:bg-white/[0.06] transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" aria-hidden="true" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-4 py-3 space-y-4">
          {comments.length === 0 ? (
            <div className="h-full flex flex-col items-center justify-center text-center gap-2.5 py-12 text-zinc-400">
              <MessageCircle className="w-9 h-9 text-zinc-600" aria-hidden="true" />
              <p className="text-sm font-medium text-zinc-300">
                Nenhuma nota ainda neste vídeo
              </p>
              <p className="text-xs text-zinc-500 max-w-[260px]">
                Escreva um pensamento, versículo ou anotação pessoal para este vídeo. Fica salvo neste aparelho.
              </p>
            </div>
          ) : (
            comments.map((comment) => {
              const initial = (comment.authorName || 'V').charAt(0).toUpperCase();
              return (
                <div key={comment.id} className="flex items-start gap-3">
                  <div className="w-9 h-9 rounded-full bg-zinc-800 border border-white/[0.08] flex items-center justify-center text-xs font-bold text-white shrink-0">
                    {initial}
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-1.5 text-xs">
                      <span className="font-semibold text-zinc-300 truncate">
                        {comment.authorName}
                      </span>
                      <span className="text-zinc-500">·</span>
                      <span className="text-zinc-500 tabular-nums shrink-0">
                        {formatRelativeTime(comment.createdAt)}
                      </span>
                    </div>
                    <p className="text-sm text-zinc-100 leading-relaxed mt-0.5 break-words">
                      {comment.text}
                    </p>
                    <button
                      type="button"
                      onClick={() => onDeleteComment(short.id, comment.id)}
                      className="inline-flex items-center gap-1 text-[11px] text-zinc-500 hover:text-zinc-300 mt-1 cursor-pointer"
                    >
                      <Trash2 className="w-3 h-3" aria-hidden="true" />
                      <span>Excluir</span>
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={() => onToggleCommentLike(short.id, comment.id)}
                    aria-label={comment.likedByMe ? 'Descurtir comentário' : 'Curtir comentário'}
                    className="flex flex-col items-center justify-center min-w-[36px] min-h-[36px] gap-0.5 text-zinc-400 hover:text-white cursor-pointer"
                  >
                    <Heart
                      className={`w-4 h-4 transition-transform ${
                        comment.likedByMe ? 'fill-[#FE2C55] text-[#FE2C55] tiktok-action-pop' : ''
                      }`}
                      aria-hidden="true"
                    />
                    {comment.likes > 0 && (
                      <span className="text-[10px] tabular-nums text-zinc-400">
                        {comment.likes}
                      </span>
                    )}
                  </button>
                </div>
              );
            })
          )}
        </div>

        <div className="shrink-0 border-t border-white/[0.08] bg-[#121212] px-3 pt-2 pb-3 safe-pb space-y-2">
          <div className="flex items-center justify-between gap-1 overflow-x-auto no-scrollbar">
            {QUICK_EMOJIS.map((emoji) => (
              <button
                key={emoji}
                type="button"
                onClick={() => handleEmoji(emoji)}
                className="min-w-[36px] h-8 flex items-center justify-center rounded-full hover:bg-white/[0.08] text-lg active:scale-110 transition-transform cursor-pointer shrink-0"
              >
                {emoji}
              </button>
            ))}
          </div>

          <form onSubmit={handleSubmit} className="flex items-center gap-2">
            <input
              ref={inputRef}
              type="text"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              placeholder="Adicionar comentário ou nota..."
              maxLength={500}
              className="flex-1 min-w-0 h-10 px-4 rounded-full bg-zinc-900 border border-white/[0.08] text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-white/30"
            />
            <button
              type="submit"
              disabled={!draft.trim()}
              aria-label="Enviar comentário"
              className="w-10 h-10 rounded-full bg-[#FE2C55] hover:bg-[#e8224a] disabled:bg-zinc-800 disabled:text-zinc-500 text-white flex items-center justify-center shrink-0 transition-colors cursor-pointer disabled:cursor-default"
            >
              <Send className="w-4 h-4 translate-x-[0.5px]" aria-hidden="true" />
            </button>
          </form>
        </div>
      </div>
    </div>
  );
};
