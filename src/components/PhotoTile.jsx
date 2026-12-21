import { memo, useState } from 'react';
import { Check, ImageOff, Play } from 'lucide-react';
import { Avatar, Spinner } from './ui.jsx';
import { isTouch } from '../lib/utils.js';

function PhotoTile({ photo, selected, selecting, onOpen, onToggle }) {
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);
  const isVideo = photo.kind === 'video';

  const activate = () => (selecting ? onToggle(photo.id) : onOpen(photo.id));
  const mediaCls = `h-full w-full object-cover transition duration-300 ${loaded ? 'opacity-100' : 'opacity-0'} ${
    selecting ? '' : 'group-hover:scale-105'
  }`;

  return (
    <div
      role="button"
      tabIndex={0}
      aria-label={photo.uploader ? `Photo by ${photo.uploader}` : 'Photo'}
      onClick={activate}
      onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), activate())}
      className={`group relative aspect-square cursor-pointer overflow-hidden rounded-md outline-none focus-visible:ring-2 focus-visible:ring-teal-500 sm:rounded-xl ${
        selected ? 'bg-teal-100 dark:bg-teal-500/20' : 'bg-zinc-200 dark:bg-zinc-800'
      }`}
    >
      <div
        className={`h-full w-full overflow-hidden transition-all duration-200 ${
          selected ? 'scale-[0.84] rounded-lg' : ''
        }`}
      >
        {failed ? (
          <div className="flex h-full flex-col items-center justify-center gap-1 px-2 text-center text-zinc-500">
            {photo.heic ? <Spinner className="size-5" /> : <ImageOff className="size-6" />}
            <span className="text-[10px] font-semibold uppercase">
              {photo.heic ? 'Preparing preview' : photo.ext}
            </span>
          </div>
        ) : isVideo ? (
          <video
            src={`${photo.gridSrc}#t=0.1`}
            preload="metadata"
            muted
            playsInline
            onLoadedMetadata={() => setLoaded(true)}
            onError={() => setFailed(true)}
            className={mediaCls}
          />
        ) : (
          <img
            src={photo.gridSrc}
            alt=""
            loading="lazy"
            decoding="async"
            draggable={false}
            onLoad={() => setLoaded(true)}
            onError={() => setFailed(true)}
            className={mediaCls}
          />
        )}
      </div>

      {!loaded && !failed && <div className="absolute inset-0 animate-pulse bg-zinc-200 dark:bg-zinc-800" />}

      {isVideo && (
        <span className="pointer-events-none absolute top-1.5 left-1.5 rounded-md bg-black/55 p-1 text-white backdrop-blur">
          <Play className="size-3 fill-current" />
        </span>
      )}

      {photo.uploader && !selected && (
        <div className="pointer-events-none absolute inset-x-0 bottom-0 flex items-center gap-1.5 bg-linear-to-t from-black/65 to-transparent px-2 pt-6 pb-1.5 text-[11px] font-medium text-white">
          <Avatar name={photo.uploader} size="xs" className="ring-1 ring-white/60" />
          <span className="truncate">{photo.uploader}</span>
        </div>
      )}

      <button
        type="button"
        aria-label={selected ? 'Deselect' : 'Select'}
        aria-pressed={selected}
        onClick={(e) => {
          e.stopPropagation();
          onToggle(photo.id);
        }}
        className={`absolute top-1 right-1 flex size-8 items-center justify-center rounded-full transition ${
          isTouch || selecting ? 'opacity-100' : 'opacity-0 group-hover:opacity-100 focus-visible:opacity-100'
        }`}
      >
        <span
          className={`flex size-6 items-center justify-center rounded-full border-2 shadow transition ${
            selected
              ? 'border-teal-500 bg-teal-500 text-white'
              : 'border-white bg-black/25 text-transparent hover:bg-black/40'
          }`}
        >
          <Check className="size-3.5" strokeWidth={3.5} />
        </span>
      </button>
    </div>
  );
}

export default memo(PhotoTile);
