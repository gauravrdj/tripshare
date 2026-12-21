import { memo } from 'react';
import { Check, Clock, ImageIcon, Play, RotateCw, X } from 'lucide-react';
import { Spinner } from './ui.jsx';

// Circular progress ring (0..1)
function Ring({ value }) {
  const r = 16;
  const c = 2 * Math.PI * r;
  return (
    <svg viewBox="0 0 40 40" className="size-11 -rotate-90 drop-shadow">
      <circle cx="20" cy="20" r={r} fill="none" stroke="rgba(255,255,255,0.3)" strokeWidth="4" />
      <circle
        cx="20"
        cy="20"
        r={r}
        fill="none"
        stroke="white"
        strokeWidth="4"
        strokeLinecap="round"
        strokeDasharray={c}
        strokeDashoffset={c * (1 - value)}
        className="transition-[stroke-dashoffset] duration-300"
      />
    </svg>
  );
}

/** A photo that is on its way up: shows its own progress, then ✓ or Retry. */
function UploadTile({ item, onRetry, onDismiss }) {
  const { status, progress = 0, thumb, kind } = item;
  const failed = status === 'failed';
  const done = status === 'done';

  return (
    <div className="relative aspect-square overflow-hidden rounded-md bg-zinc-200 sm:rounded-xl dark:bg-zinc-800">
      {thumb ? (
        kind === 'video' ? (
          <video src={`${thumb}#t=0.1`} muted playsInline preload="metadata" className="h-full w-full object-cover" />
        ) : (
          <img src={thumb} alt="" className="h-full w-full animate-fade-in object-cover" />
        )
      ) : (
        <div className="flex h-full items-center justify-center text-zinc-400">
          <ImageIcon className="size-7" />
        </div>
      )}

      {kind === 'video' && (
        <span className="absolute top-1.5 left-1.5 rounded-md bg-black/55 p-1 text-white">
          <Play className="size-3 fill-current" />
        </span>
      )}

      {/* Overlay: what's happening to this photo */}
      {!done && (
        <div
          className={`absolute inset-0 flex flex-col items-center justify-center gap-1 text-white ${
            failed ? 'bg-rose-950/70' : 'bg-black/45'
          }`}
        >
          {status === 'queued' && (
            <>
              <Clock className="size-6 opacity-90" />
              <span className="text-[11px] font-medium">Waiting</span>
            </>
          )}
          {status === 'preparing' && (
            <>
              <Spinner className="size-6" />
              <span className="text-[11px] font-medium">Preparing</span>
            </>
          )}
          {status === 'uploading' && (
            <div className="relative flex items-center justify-center">
              <Ring value={progress} />
              <span className="absolute text-[10px] font-bold tabular-nums">{Math.round(progress * 100)}%</span>
            </div>
          )}
          {failed && (
            <>
              <button
                onClick={() => onRetry(item.key)}
                className="inline-flex items-center gap-1 rounded-full bg-white px-3 py-1.5 text-xs font-semibold text-rose-700"
              >
                <RotateCw className="size-3.5" /> Retry
              </button>
              <span className="px-2 text-center text-[10px] leading-tight opacity-80">Didn't upload</span>
              <button
                onClick={() => onDismiss(item.key)}
                aria-label="Remove"
                className="absolute top-1 right-1 rounded-full p-1 hover:bg-white/20"
              >
                <X className="size-4" />
              </button>
            </>
          )}
        </div>
      )}

      {done && (
        <span className="absolute top-1.5 right-1.5 flex size-6 animate-pop items-center justify-center rounded-full bg-emerald-500 text-white shadow">
          <Check className="size-4" strokeWidth={3} />
        </span>
      )}
    </div>
  );
}

export default memo(UploadTile);
