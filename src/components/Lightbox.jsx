import { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { ChevronLeft, ChevronRight, Download, Trash, X } from 'lucide-react';
import { Avatar, Spinner } from './ui.jsx';
import { timeAgo } from '../lib/utils.js';

export default function Lightbox({ photos, id, onNavigate, onClose, onSave, onDelete }) {
  const index = photos.findIndex((p) => p.id === id);
  const photo = photos[index];
  const prev = index > 0 ? photos[index - 1] : null;
  const next = index >= 0 && index < photos.length - 1 ? photos[index + 1] : null;
  const touchX = useRef(null);

  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape') onClose();
      if (e.key === 'ArrowLeft' && prev) onNavigate(prev.id);
      if (e.key === 'ArrowRight' && next) onNavigate(next.id);
    };
    addEventListener('keydown', onKey);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      removeEventListener('keydown', onKey);
      document.body.style.overflow = prevOverflow;
    };
  }, [prev, next, onNavigate, onClose]);

  if (!photo) return null;

  // HEIC: show the full-size JPG preview (browsers can't show HEIC). Others: the original.
  const viewSrc = photo.heic ? (photo.preview ?? photo.thumb) : photo.url;

  const navBtn =
    'absolute top-1/2 hidden -translate-y-1/2 rounded-full bg-white/10 p-3 text-white backdrop-blur transition hover:bg-white/20 sm:flex';

  return createPortal(
    <div
      className="fixed inset-0 z-60 flex animate-fade-in flex-col bg-black"
      onTouchStart={(e) => (touchX.current = e.touches[0].clientX)}
      onTouchEnd={(e) => {
        if (touchX.current == null) return;
        const dx = e.changedTouches[0].clientX - touchX.current;
        touchX.current = null;
        if (dx > 60 && prev) onNavigate(prev.id);
        if (dx < -60 && next) onNavigate(next.id);
      }}
    >
      <div className="flex items-center gap-3 px-3 pt-[max(0.75rem,env(safe-area-inset-top))] pb-3 text-white">
        <button onClick={onClose} aria-label="Close" className="rounded-full p-2 transition hover:bg-white/10">
          <X className="size-6" />
        </button>
        {photo.uploader && <Avatar name={photo.uploader} size="md" />}
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold">{photo.uploader || 'Someone'}</p>
          <p className="text-xs text-white/60">
            {timeAgo(photo.uploadedAt)} · {index + 1} of {photos.length}
          </p>
        </div>
        <button
          onClick={() => onSave(photo)}
          className="inline-flex items-center gap-2 rounded-full bg-white px-4 py-2 text-sm font-semibold text-zinc-900 transition hover:bg-zinc-200"
        >
          <Download className="size-4" /> Save
        </button>
        {onDelete && (
          <button
            onClick={() => onDelete(photo)}
            aria-label="Delete photo"
            title="Delete photo (admin)"
            className="rounded-full bg-rose-600 p-2 text-white transition hover:bg-rose-500"
          >
            <Trash className="size-4" />
          </button>
        )}
      </div>

      <div className="relative flex min-h-0 flex-1 items-center justify-center">
        {photo.kind === 'video' ? (
          <video key={photo.id} src={photo.url} controls playsInline autoPlay className="max-h-full max-w-full" />
        ) : viewSrc ? (
          <img
            key={photo.id}
            src={viewSrc}
            alt=""
            draggable={false}
            className="max-h-full max-w-full animate-fade-in object-contain select-none"
          />
        ) : (
          <div className="flex flex-col items-center gap-3 text-center text-white/70">
            <Spinner className="size-6" />
            <p className="text-sm">Preparing a preview of this HEIC photo…</p>
            <p className="max-w-xs text-xs text-white/50">You can already save it: the original is ready.</p>
          </div>
        )}
        {prev && (
          <button onClick={() => onNavigate(prev.id)} aria-label="Previous" className={`${navBtn} left-4`}>
            <ChevronLeft className="size-6" />
          </button>
        )}
        {next && (
          <button onClick={() => onNavigate(next.id)} aria-label="Next" className={`${navBtn} right-4`}>
            <ChevronRight className="size-6" />
          </button>
        )}
      </div>
    </div>,
    document.body,
  );
}
