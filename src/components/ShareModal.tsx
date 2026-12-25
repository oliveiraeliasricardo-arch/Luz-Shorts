import React, { useEffect, useState } from 'react';
import {
  Check,
  Copy,
  Disc3,
  ExternalLink,
  EyeOff,
  FastForward,
  Gauge,
  HeartCrack,
  MessageCircle,
  PictureInPicture2,
  Repeat2,
  Send,
  Share2,
  X,
} from 'lucide-react';
import type { ChristianShort } from '../types/shorts';

interface ShareModalProps {
  short: ChristianShort | null;
  isOpen: boolean;
  onClose: () => void;
  isReposted?: boolean;
  onToggleRepost?: (short: ChristianShort) => void;
  onNotInterested?: (short: ChristianShort) => void;
  playbackRate?: number;
  onChangePlaybackRate?: (rate: number) => void;
  cleanDisplayMode?: boolean;
  onToggleCleanDisplay?: () => void;
  autoAdvance?: boolean;
  onToggleAutoAdvance?: () => void;
  onOpenSound?: (short: ChristianShort) => void;
  onOpenPip?: () => void;
}

const SPEED_OPTIONS = [0.5, 0.75, 1, 1.25, 1.5, 2];

export const ShareModal: React.FC<ShareModalProps> = ({
  short,
  isOpen,
  onClose,
  isReposted = false,
  onToggleRepost,
  onNotInterested,
  playbackRate = 1,
  onChangePlaybackRate,
  cleanDisplayMode = false,
  onToggleCleanDisplay,
  autoAdvance = true,
  onToggleAutoAdvance,
  onOpenSound,
  onOpenPip,
}) => {
  const [copied, setCopied] = useState(false);
  const [showSpeedPicker, setShowSpeedPicker] = useState(false);

  useEffect(() => {
    setCopied(false);
    setShowSpeedPicker(false);
  }, [short?.id, isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [isOpen, onClose]);

  if (!isOpen || !short) return null;

  const youtubeDirectUrl =
    short.category === 'louvores' ||
    short.category === 'pregacoes' ||
    short.category === 'escola_sabatina' ||
    short.category === 'feliz7play'
      ? short.youtubeUrl
      : short.shortsUrl;
  const shareUrl = `https://youtu.be/${encodeURIComponent(short.id)}`;
  const shareText = `${short.title} — ${short.channelTitle}`;

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2200);
    } catch {
      const el = document.createElement('textarea');
      el.value = shareUrl;
      el.setAttribute('readonly', '');
      el.style.position = 'absolute';
      el.style.left = '-9999px';
      document.body.appendChild(el);
      el.select();
      document.execCommand('copy');
      document.body.removeChild(el);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2200);
    }
  };

  const handleNativeShare = async () => {
    if (navigator.share) {
      try {
        await navigator.share({
          title: short.title,
          text: shareText,
          url: shareUrl,
        });
        return;
      } catch {
        // Ignore cancel
      }
    }
    await handleCopy();
  };

  const whatsappHref = `https://wa.me/?text=${encodeURIComponent(`${shareText}\n${shareUrl}`)}`;
  const telegramHref = `https://t.me/share/url?url=${encodeURIComponent(shareUrl)}&text=${encodeURIComponent(shareText)}`;

  return (
    <div
      className="gracaplay-backdrop-enter fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/65 backdrop-blur-[2px] p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="share-modal-title"
      onClick={onClose}
    >
      <div
        className="gracaplay-sheet-enter w-full sm:max-w-[460px] bg-[#161823] rounded-t-2xl sm:rounded-2xl border border-white/[0.08] shadow-2xl pt-2.5 pb-4 safe-pb text-zinc-100 overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sm:hidden w-10 h-1 bg-zinc-600 rounded-full mx-auto mb-2" />

        <div className="relative flex items-center justify-center h-10 px-4">
          <h2 id="share-modal-title" className="text-sm font-semibold text-white">
            Enviar para
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar"
            className="absolute right-2 w-9 h-9 rounded-full flex items-center justify-center text-zinc-400 hover:text-white hover:bg-white/[0.08] cursor-pointer"
          >
            <X className="w-5 h-5" aria-hidden="true" />
          </button>
        </div>

        {/* Row 1: TikTok horizontal share actions */}
        <div className="flex items-start gap-4 overflow-x-auto no-scrollbar px-5 py-3.5">
          {onToggleRepost && (
            <button
              type="button"
              onClick={() => {
                onToggleRepost(short);
                onClose();
              }}
              className="flex flex-col items-center gap-1.5 w-[64px] shrink-0 cursor-pointer group"
            >
              <span
                className={`w-12 h-12 rounded-full flex items-center justify-center transition-transform group-active:scale-95 ${
                  isReposted ? 'bg-[#FACE15] text-black' : 'bg-[#FACE15]/90 text-black'
                }`}
              >
                <Repeat2 className="w-5 h-5 stroke-[2.2]" aria-hidden="true" />
              </span>
              <span className="text-[11px] text-zinc-200 text-center leading-tight">
                {isReposted ? 'Remover' : 'Republicar'}
              </span>
            </button>
          )}

          <a
            href={whatsappHref}
            target="_blank"
            rel="noopener noreferrer"
            className="flex flex-col items-center gap-1.5 w-[64px] shrink-0 group"
          >
            <span className="w-12 h-12 rounded-full bg-[#25D366] text-black flex items-center justify-center transition-transform group-active:scale-95">
              <MessageCircle className="w-5 h-5 stroke-[2.2]" aria-hidden="true" />
            </span>
            <span className="text-[11px] text-zinc-200 text-center leading-tight">
              WhatsApp
            </span>
          </a>

          <a
            href={telegramHref}
            target="_blank"
            rel="noopener noreferrer"
            className="flex flex-col items-center gap-1.5 w-[64px] shrink-0 group"
          >
            <span className="w-12 h-12 rounded-full bg-[#229ED9] text-white flex items-center justify-center transition-transform group-active:scale-95">
              <Send className="w-5 h-5" aria-hidden="true" />
            </span>
            <span className="text-[11px] text-zinc-200 text-center leading-tight">
              Telegram
            </span>
          </a>

          <button
            type="button"
            onClick={handleCopy}
            className="flex flex-col items-center gap-1.5 w-[64px] shrink-0 cursor-pointer group"
          >
            <span
              className={`w-12 h-12 rounded-full flex items-center justify-center transition-colors group-active:scale-95 ${
                copied ? 'bg-emerald-600 text-white' : 'bg-[#25F4EE] text-black'
              }`}
            >
              {copied ? (
                <Check className="w-5 h-5 stroke-[2.4]" aria-hidden="true" />
              ) : (
                <Copy className="w-5 h-5 stroke-[2.2]" aria-hidden="true" />
              )}
            </span>
            <span className="text-[11px] text-zinc-200 text-center leading-tight">
              {copied ? 'Copiado' : 'Copiar link'}
            </span>
          </button>

          <a
            href={youtubeDirectUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="flex flex-col items-center gap-1.5 w-[64px] shrink-0 group"
          >
            <span className="w-12 h-12 rounded-full bg-[#FE2C55] text-white flex items-center justify-center transition-transform group-active:scale-95">
              <ExternalLink className="w-5 h-5" aria-hidden="true" />
            </span>
            <span className="text-[11px] text-zinc-200 text-center leading-tight">
              YouTube
            </span>
          </a>

          <button
            type="button"
            onClick={handleNativeShare}
            className="flex flex-col items-center gap-1.5 w-[64px] shrink-0 cursor-pointer group"
          >
            <span className="w-12 h-12 rounded-full bg-zinc-800 text-white flex items-center justify-center transition-transform group-active:scale-95">
              <Share2 className="w-5 h-5" aria-hidden="true" />
            </span>
            <span className="text-[11px] text-zinc-200 text-center leading-tight">
              Mais
            </span>
          </button>
        </div>

        <div className="h-px bg-white/[0.08] mx-4" />

        {/* Inline playback speed picker */}
        {showSpeedPicker && onChangePlaybackRate ? (
          <div className="px-5 py-4 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-zinc-300">
                Velocidade de reprodução
              </span>
              <button
                type="button"
                onClick={() => setShowSpeedPicker(false)}
                className="text-xs text-zinc-400 hover:text-white cursor-pointer"
              >
                Voltar
              </button>
            </div>
            <div className="grid grid-cols-6 gap-1.5">
              {SPEED_OPTIONS.map((rate) => {
                const active = playbackRate === rate;
                return (
                  <button
                    key={rate}
                    type="button"
                    onClick={() => {
                      onChangePlaybackRate(rate);
                      setShowSpeedPicker(false);
                      onClose();
                    }}
                    className={`h-10 rounded-lg text-xs font-semibold tabular-nums transition-colors cursor-pointer ${
                      active
                        ? 'bg-white text-black'
                        : 'bg-zinc-800/90 text-zinc-200 hover:bg-zinc-700'
                    }`}
                  >
                    {rate}x
                  </button>
                );
              })}
            </div>
          </div>
        ) : (
          /* Row 2: TikTok playback & feed options */
          <div className="flex items-start gap-4 overflow-x-auto no-scrollbar px-5 py-3.5">
            {onNotInterested && (
              <button
                type="button"
                onClick={() => {
                  onNotInterested(short);
                  onClose();
                }}
                className="flex flex-col items-center gap-1.5 w-[64px] shrink-0 cursor-pointer group"
              >
                <span className="w-12 h-12 rounded-full bg-zinc-800/90 hover:bg-zinc-700 text-zinc-100 flex items-center justify-center transition-transform group-active:scale-95">
                  <HeartCrack className="w-5 h-5" aria-hidden="true" />
                </span>
                <span className="text-[11px] text-zinc-300 text-center leading-tight">
                  Não curti
                </span>
              </button>
            )}

            {onChangePlaybackRate && (
              <button
                type="button"
                onClick={() => setShowSpeedPicker(true)}
                className="flex flex-col items-center gap-1.5 w-[64px] shrink-0 cursor-pointer group"
              >
                <span className="w-12 h-12 rounded-full bg-zinc-800/90 hover:bg-zinc-700 text-zinc-100 flex items-center justify-center transition-transform group-active:scale-95 relative">
                  <Gauge className="w-5 h-5" aria-hidden="true" />
                </span>
                <span className="text-[11px] text-zinc-300 text-center leading-tight tabular-nums">
                  {playbackRate === 1 ? 'Velocidade' : `${playbackRate}x`}
                </span>
              </button>
            )}

            {onToggleCleanDisplay && (
              <button
                type="button"
                onClick={() => {
                  onToggleCleanDisplay();
                  onClose();
                }}
                className="flex flex-col items-center gap-1.5 w-[64px] shrink-0 cursor-pointer group"
              >
                <span
                  className={`w-12 h-12 rounded-full flex items-center justify-center transition-colors group-active:scale-95 ${
                    cleanDisplayMode
                      ? 'bg-white text-black'
                      : 'bg-zinc-800/90 hover:bg-zinc-700 text-zinc-100'
                  }`}
                >
                  <EyeOff className="w-5 h-5" aria-hidden="true" />
                </span>
                <span className="text-[11px] text-zinc-300 text-center leading-tight">
                  Tela limpa
                </span>
              </button>
            )}

            {onToggleAutoAdvance && (
              <button
                type="button"
                onClick={() => {
                  onToggleAutoAdvance();
                  onClose();
                }}
                className="flex flex-col items-center gap-1.5 w-[64px] shrink-0 cursor-pointer group"
              >
                <span
                  className={`w-12 h-12 rounded-full flex items-center justify-center transition-colors group-active:scale-95 ${
                    autoAdvance
                      ? 'bg-white text-black'
                      : 'bg-zinc-800/90 hover:bg-zinc-700 text-zinc-100'
                  }`}
                >
                  <FastForward className="w-5 h-5" aria-hidden="true" />
                </span>
                <span className="text-[11px] text-zinc-300 text-center leading-tight">
                  Auto-rolar
                </span>
              </button>
            )}

            {onOpenPip && (
              <button
                type="button"
                onClick={() => {
                  onOpenPip();
                  onClose();
                }}
                className="flex flex-col items-center gap-1.5 w-[64px] shrink-0 cursor-pointer group"
              >
                <span className="w-12 h-12 rounded-full bg-zinc-800/90 hover:bg-zinc-700 text-zinc-100 flex items-center justify-center transition-transform group-active:scale-95">
                  <PictureInPicture2 className="w-5 h-5" aria-hidden="true" />
                </span>
                <span className="text-[11px] text-zinc-300 text-center leading-tight">
                  Flutuante
                </span>
              </button>
            )}

            {onOpenSound && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenSound(short);
                }}
                className="flex flex-col items-center gap-1.5 w-[64px] shrink-0 cursor-pointer group"
              >
                <span className="w-12 h-12 rounded-full bg-zinc-800/90 hover:bg-zinc-700 text-zinc-100 flex items-center justify-center transition-transform group-active:scale-95">
                  <Disc3 className="w-5 h-5" aria-hidden="true" />
                </span>
                <span className="text-[11px] text-zinc-300 text-center leading-tight">
                  Som / Canal
                </span>
              </button>
            )}
          </div>
        )}

        <button
          type="button"
          onClick={onClose}
          className="w-full h-11 mt-1 border-t border-white/[0.08] text-sm font-medium text-zinc-300 hover:text-white cursor-pointer"
        >
          Cancelar
        </button>
      </div>
    </div>
  );
};
