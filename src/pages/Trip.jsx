import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Copy,
  Download,
  FileArchive,
  ImageOff,
  ImagePlus,
  Images,
  RefreshCw,
  Upload,
  User,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import JoinGate from '../components/JoinGate.jsx';
import MembersDialog from '../components/MembersDialog.jsx';
import { Avatar, Button, ProgressCard, useToast } from '../components/ui.jsx';
import PhotoTile from '../components/PhotoTile.jsx';
import Lightbox from '../components/Lightbox.jsx';
import SaveDialog from '../components/SaveDialog.jsx';
import NameDialog from '../components/NameDialog.jsx';
import {
  canShareFiles,
  downloadFiles,
  fillMissingDerivatives,
  needsDerivatives,
  uploadFiles,
} from '../lib/transfer.js';
import { api, formatBytes, isTouch, plural, storage } from '../lib/utils.js';

const REFRESH_MS = 20_000; // look for friends' new photos this often
const SOMEONE = 'Someone';

export default function Trip({ code, navigate }) {
  const toast = useToast();
  const [trip, setTrip] = useState(null);
  const [photos, setPhotos] = useState(null); // null while loading; upload order
  const [notFound, setNotFound] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [filter, setFilter] = useState(null); // uploader name
  const [selected, setSelected] = useState(() => new Set());
  const [viewing, setViewing] = useState(null); // photo id in the lightbox
  const [upload, setUpload] = useState(null); // upload progress
  const [download, setDownload] = useState(null); // download progress
  const [saveList, setSaveList] = useState(null); // photos for the save dialog
  const [namePrompt, setNamePrompt] = useState(null); // { initial, resolve }
  const [me, setMe] = useState(storage.getName);
  const [dragging, setDragging] = useState(false);
  const [gate, setGate] = useState(null); // { status, tripName, ownerName } when not approved
  const [showPeople, setShowPeople] = useState(false);
  const fileInput = useRef(null);

  // ---- data ----------------------------------------------------------------

  const lastPending = useRef(0);

  const refresh = useCallback(async () => {
    const data = await api(`/api/trips/${code}`);
    setLoadError('');
    setGate(null);
    setTrip({
      name: data.name,
      code: data.code,
      role: data.role,
      ownerName: data.ownerName,
      pendingCount: data.pendingCount,
    });
    if (data.pendingCount > lastPending.current) {
      toast(`${plural(data.pendingCount, 'person is', 'people are')} asking to join. Tap People to approve.`);
    }
    lastPending.current = data.pendingCount;
    storage.rememberTrip(data.code, data.name, data.photos.length);
    // Grid image: the small thumb when there is one, else the HEIC preview, else the original.
    // Keep a tile's first URL so it never re-downloads; `url` stays fresh for saving.
    setPhotos((prev) => {
      const old = new Map((prev ?? []).map((p) => [p.id, p]));
      return data.photos.map((p) => {
        const gridKind = p.thumb ? 'thumb' : p.preview ? 'preview' : 'original';
        const before = old.get(p.id);
        const gridSrc = before?.gridKind === gridKind ? before.gridSrc : (p.thumb ?? p.preview ?? p.url);
        return { ...p, gridKind, gridSrc };
      });
    });
    return data.photos;
  }, [code, toast]);

  // 404: no such trip. 403: not approved (yet), so show the "ask to join" screen.
  const handleLoadError = useCallback(
    (err, { quiet = false } = {}) => {
      if (err.status === 404) {
        storage.forgetTrip(code);
        setNotFound(true);
      } else if (err.status === 403) {
        setGate(err.data);
      } else if (!quiet) {
        setLoadError(err.message);
      }
    },
    [code],
  );

  useEffect(() => {
    let alive = true;
    refresh().catch((err) => alive && handleLoadError(err));
    const tick = () => !document.hidden && refresh().catch((err) => alive && handleLoadError(err, { quiet: true }));
    const timer = setInterval(tick, REFRESH_MS);
    document.addEventListener('visibilitychange', tick);
    return () => {
      alive = false;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', tick);
    };
  }, [code, refresh, handleLoadError]);

  useEffect(() => {
    document.title = trip ? `${trip.name} · TripShare` : 'TripShare';
  }, [trip]);

  // Quietly make thumbnails/previews for photos that don't have them yet.
  const backfilling = useRef(false);
  useEffect(() => {
    if (!photos || backfilling.current || !photos.some(needsDerivatives)) return;
    backfilling.current = true;
    fillMissingDerivatives(code, photos)
      .then((made) => made > 0 && refresh())
      .catch(() => {})
      .finally(() => (backfilling.current = false));
  }, [code, photos, refresh]);

  const people = useMemo(() => {
    const counts = new Map();
    for (const p of photos ?? []) counts.set(p.uploader || SOMEONE, (counts.get(p.uploader || SOMEONE) ?? 0) + 1);
    return [...counts].sort((a, b) => b[1] - a[1]);
  }, [photos]);

  // Newest first, optionally only one person's photos.
  const shown = useMemo(
    () => (photos ?? []).filter((p) => !filter || (p.uploader || SOMEONE) === filter).reverse(),
    [photos, filter],
  );

  // ---- name ----------------------------------------------------------------

  const askName = (initial = '') => new Promise((resolve) => setNamePrompt({ initial, resolve }));
  const ensureName = async () => me || (await askName());

  function finishName(name) {
    if (name) {
      storage.setName(name);
      setMe(name);
    }
    namePrompt.resolve(name);
    setNamePrompt(null);
  }

  // ---- upload --------------------------------------------------------------

  async function addFiles(fileList) {
    if (upload) return;
    const files = [...fileList].filter((f) => /^(image|video)\//.test(f.type) || /\.(heic|heif)$/i.test(f.name));
    if (files.length === 0) {
      toast('Only photos and videos can be added.', { tone: 'error' });
      return;
    }
    const name = await ensureName();
    if (!name) return;

    const result = await uploadFiles(code, files, name, setUpload);
    await refresh().catch(() => {});
    setUpload(null);
    if (result.failed) {
      toast(`${result.done} added, ${result.failed} failed. ${result.lastError}`, { tone: 'error', duration: 6000 });
    } else {
      toast(`Added ${plural(result.done, 'photo')}`, { tone: 'success' });
    }
  }

  // Drag & drop anywhere on the page (desktop)
  const addFilesRef = useRef(addFiles);
  useEffect(() => {
    addFilesRef.current = addFiles;
  });
  useEffect(() => {
    let depth = 0;
    const hasFiles = (e) => [...(e.dataTransfer?.types ?? [])].includes('Files');
    const onEnter = (e) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      depth++;
      setDragging(true);
    };
    const onOver = (e) => hasFiles(e) && e.preventDefault();
    const onLeave = (e) => {
      if (!hasFiles(e)) return;
      depth = Math.max(0, depth - 1);
      if (depth === 0) setDragging(false);
    };
    const onDrop = (e) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      depth = 0;
      setDragging(false);
      addFilesRef.current(e.dataTransfer.files);
    };
    addEventListener('dragenter', onEnter);
    addEventListener('dragover', onOver);
    addEventListener('dragleave', onLeave);
    addEventListener('drop', onDrop);
    return () => {
      removeEventListener('dragenter', onEnter);
      removeEventListener('dragover', onOver);
      removeEventListener('dragleave', onLeave);
      removeEventListener('drop', onDrop);
    };
  }, []);

  // ---- save ----------------------------------------------------------------

  async function startSave(list) {
    if (list.length === 0 || download) return;
    // Fresh links, in case the page has been open for hours.
    const fresh = await refresh().catch(() => null);
    const byId = new Map((fresh ?? photos).map((p) => [p.id, p]));
    const items = list.map((p) => byId.get(p.id)).filter(Boolean);
    if (canShareFiles()) setSaveList(items);
    else downloadAsFiles(items);
  }

  async function downloadAsFiles(items) {
    setSaveList(null);
    setDownload({ ok: 0, failed: 0, total: items.length });
    const { ok, failed } = await downloadFiles(items, setDownload);
    setDownload(null);
    toast(failed ? `${ok} downloaded, ${failed} failed.` : `Downloaded ${plural(ok, 'file')}`, {
      tone: failed ? 'error' : 'success',
    });
  }

  // ---- selection -----------------------------------------------------------

  const toggle = useCallback(
    (id) =>
      setSelected((s) => {
        const next = new Set(s);
        if (next.has(id)) next.delete(id);
        else next.add(id);
        return next;
      }),
    [],
  );
  const clearSelection = () => setSelected(new Set());
  const selectedPhotos = (photos ?? []).filter((p) => selected.has(p.id));
  const selecting = selected.size > 0;

  // ---- sharing -------------------------------------------------------------

  async function invite() {
    const url = `${location.origin}/t/${code}`;
    const text = `Add your photos to "${trip?.name}" on TripShare. Trip code: ${code}`;
    if (isTouch && navigator.share) {
      try {
        await navigator.share({ title: trip?.name, text, url });
        return;
      } catch (err) {
        if (err.name === 'AbortError') return;
      }
    }
    try {
      await navigator.clipboard.writeText(`${text}\n${url}`);
      toast('Invite link copied. Paste it in your group chat.', { tone: 'success' });
    } catch {
      prompt('Copy this invite link:', url);
    }
  }

  async function copyCode() {
    try {
      await navigator.clipboard.writeText(code);
      toast('Trip code copied', { tone: 'success' });
    } catch {
      /* ignore */
    }
  }

  // ---- render --------------------------------------------------------------

  if (notFound) {
    return (
      <div className="flex min-h-dvh items-center justify-center p-6">
        <div className="max-w-sm text-center">
          <div className="mx-auto flex size-16 items-center justify-center rounded-3xl bg-zinc-200 text-zinc-500 dark:bg-zinc-800">
            <ImageOff className="size-8" />
          </div>
          <h1 className="mt-5 text-xl font-bold">No trip with that code</h1>
          <p className="mt-2 text-zinc-500">
            We couldn't find <span className="font-mono font-semibold tracking-wider">{code}</span>. Check the code
            with whoever invited you.
          </p>
          <Button variant="primary" className="mt-6" onClick={() => navigate('/', { replace: true })}>
            <ArrowLeft /> Back home
          </Button>
        </div>
      </div>
    );
  }

  if (gate) {
    return (
      <JoinGate
        code={code}
        gate={gate}
        onRefresh={() => refresh().catch((err) => handleLoadError(err, { quiet: true }))}
        navigate={navigate}
      />
    );
  }

  const count = photos?.length ?? 0;
  const uploadPct = upload ? Math.round((upload.bytesSent / Math.max(1, upload.bytesTotal)) * 100) : 0;
  const canManage = trip?.role === 'owner' || trip?.role === 'admin';

  async function downloadZip() {
    try {
      const { url } = await api(`/api/trips/${code}/zip-link`, { method: 'POST' });
      location.href = url;
    } catch (err) {
      toast(err.message, { tone: 'error' });
    }
  }

  return (
    <div className="min-h-dvh pb-40">
      {/* Header */}
      <header className="sticky top-0 z-30 border-b border-zinc-200/70 bg-zinc-50/80 backdrop-blur-xl dark:border-zinc-800/70 dark:bg-zinc-950/80">
        <div className="mx-auto flex max-w-6xl items-center gap-2 px-3 pt-[max(0.5rem,env(safe-area-inset-top))] pb-2 sm:px-6">
          <Button variant="ghost" size="icon" onClick={() => navigate('/')} aria-label="All trips">
            <ArrowLeft className="size-5!" />
          </Button>
          <div className="min-w-0 flex-1">
            {trip ? (
              <h1 className="truncate text-lg font-bold tracking-tight">{trip.name}</h1>
            ) : (
              <div className="h-5 w-40 animate-pulse rounded bg-zinc-200 dark:bg-zinc-800" />
            )}
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              {photos ? `${plural(count, 'photo')} · ${plural(people.length, 'person', 'people')}` : 'Loading…'}
            </p>
          </div>
          {canManage && (
            <Button size="sm" className="relative" onClick={() => setShowPeople(true)} aria-label="People">
              <Users /> <span className="hidden sm:inline">People</span>
              {trip.pendingCount > 0 && (
                <span className="absolute -top-1.5 -right-1.5 flex size-5 items-center justify-center rounded-full bg-rose-500 text-[11px] font-bold text-white ring-2 ring-zinc-50 dark:ring-zinc-950">
                  {trip.pendingCount}
                </span>
              )}
            </Button>
          )}
          <Button variant="primary" size="sm" onClick={invite}>
            <UserPlus /> Invite
          </Button>
          <button
            onClick={() => askName(me)}
            title={me ? `You're ${me} (tap to change)` : 'Set your name'}
            className="ml-1 rounded-full ring-teal-500 transition hover:ring-2"
          >
            {me ? (
              <Avatar name={me} size="md" />
            ) : (
              <span className="flex size-9 items-center justify-center rounded-full bg-zinc-200 text-zinc-500 dark:bg-zinc-800">
                <User className="size-5" />
              </span>
            )}
          </button>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-3 sm:px-6">
        {/* Code + actions */}
        <section className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-center">
          <button
            onClick={copyCode}
            className="group flex items-center gap-4 rounded-2xl bg-linear-to-br from-teal-600 to-sky-600 px-5 py-3 text-left text-white shadow-lg shadow-teal-700/20 transition active:scale-[0.99]"
          >
            <div>
              <div className="text-[11px] font-semibold tracking-wider text-teal-100 uppercase">Trip code</div>
              <div className="font-mono text-xl font-bold tracking-[0.25em]">{code}</div>
            </div>
            <Copy className="ml-auto size-5 opacity-70 transition group-hover:opacity-100" />
          </button>

          <div className="flex gap-2 sm:ml-auto">
            <Button as="label" variant="primary" className="flex-1 sm:flex-none" disabled={!!upload}>
              <ImagePlus /> Add photos
              <input
                ref={fileInput}
                type="file"
                accept="image/*,video/*"
                multiple
                hidden
                onChange={(e) => {
                  addFiles(e.target.files);
                  e.target.value = '';
                }}
              />
            </Button>
            <Button className="flex-1 sm:flex-none" disabled={shown.length === 0 || !!download} onClick={() => startSave(shown)}>
              <Download /> {filter ? `Save ${shown.length}` : 'Save all'}
            </Button>
            <Button
              onClick={downloadZip}
              size="icon"
              title="Download everything as a ZIP"
              aria-label="Download ZIP"
              disabled={count === 0}
            >
              <FileArchive />
            </Button>
          </div>
        </section>

        {loadError && (
          <div className="mt-4 flex items-center gap-3 rounded-2xl bg-rose-50 px-4 py-3 text-sm text-rose-700 dark:bg-rose-500/10 dark:text-rose-300">
            <span className="flex-1">{loadError}</span>
            <Button size="sm" variant="ghost" onClick={() => refresh().catch((e) => setLoadError(e.message))}>
              <RefreshCw /> Retry
            </Button>
          </div>
        )}

        {/* People filter */}
        {people.length > 1 && (
          <div className="scrollbar-none -mx-3 mt-5 flex gap-2 overflow-x-auto px-3 sm:-mx-6 sm:px-6">
            <FilterChip active={!filter} onClick={() => setFilter(null)}>
              <Images className="size-4" /> Everyone <Count n={count} />
            </FilterChip>
            {people.map(([name, n]) => (
              <FilterChip key={name} active={filter === name} onClick={() => setFilter(filter === name ? null : name)}>
                <Avatar name={name} size="sm" /> {name === me ? 'You' : name} <Count n={n} />
              </FilterChip>
            ))}
          </div>
        )}

        {/* Grid */}
        {photos === null ? (
          <div className="mt-5 grid grid-cols-3 gap-1 sm:grid-cols-4 sm:gap-2 lg:grid-cols-5 xl:grid-cols-6">
            {Array.from({ length: 12 }, (_, i) => (
              <div key={i} className="aspect-square animate-pulse rounded-md bg-zinc-200 sm:rounded-xl dark:bg-zinc-800" />
            ))}
          </div>
        ) : count === 0 ? (
          <EmptyState onAdd={() => fileInput.current?.click()} />
        ) : (
          <div className="mt-4 grid grid-cols-3 gap-1 sm:grid-cols-4 sm:gap-2 lg:grid-cols-5 xl:grid-cols-6">
            {shown.map((p) => (
              <PhotoTile
                key={`${p.id}:${p.gridKind}`}
                photo={p}
                selected={selected.has(p.id)}
                selecting={selecting}
                onOpen={setViewing}
                onToggle={toggle}
              />
            ))}
          </div>
        )}
      </main>

      {/* Bottom stack: progress + selection bar */}
      <div className="pointer-events-none fixed inset-x-0 bottom-0 z-40 flex flex-col items-center gap-2 px-3 pb-[max(1rem,env(safe-area-inset-bottom))]">
        {download && (
          <ProgressCard
            icon={Download}
            title={`Downloading ${Math.min(download.ok + download.failed + 1, download.total)} of ${download.total}`}
            subtitle="Files go to your Downloads folder"
            percent={Math.round(((download.ok + download.failed) / download.total) * 100)}
          />
        )}
        {upload && (
          <ProgressCard
            icon={Upload}
            title={`Uploading ${Math.min(upload.done + upload.failed + 1, upload.total)} of ${upload.total}`}
            subtitle={`${formatBytes(upload.bytesSent)} of ${formatBytes(upload.bytesTotal)}`}
            percent={uploadPct}
          />
        )}
        {selecting && (
          <div className="pointer-events-auto flex animate-slide-up items-center gap-1 rounded-full bg-zinc-900 p-1.5 pl-5 text-white shadow-2xl dark:bg-white dark:text-zinc-900">
            <span className="pr-2 text-sm font-semibold tabular-nums">{selected.size} selected</span>
            <button
              onClick={() => setSelected(new Set(shown.map((p) => p.id)))}
              className="rounded-full px-3 py-2 text-sm font-medium transition hover:bg-white/10 dark:hover:bg-zinc-900/10"
            >
              All
            </button>
            <button
              onClick={() => startSave(selectedPhotos)}
              disabled={!!download}
              className="inline-flex items-center gap-1.5 rounded-full bg-teal-500 px-4 py-2 text-sm font-semibold text-white transition hover:bg-teal-400 disabled:opacity-50"
            >
              <Download className="size-4" /> Save
            </button>
            <button
              onClick={clearSelection}
              aria-label="Clear selection"
              className="rounded-full p-2 transition hover:bg-white/10 dark:hover:bg-zinc-900/10"
            >
              <X className="size-5" />
            </button>
          </div>
        )}
      </div>

      {/* Drop overlay */}
      {dragging && (
        <div className="pointer-events-none fixed inset-0 z-50 flex animate-fade-in items-center justify-center bg-teal-600/15 p-6 backdrop-blur-sm">
          <div className="flex h-full w-full flex-col items-center justify-center rounded-3xl border-4 border-dashed border-teal-500 text-teal-700 dark:text-teal-300">
            <ImagePlus className="size-12" />
            <p className="mt-3 text-xl font-bold">Drop to add to {trip?.name ?? 'this trip'}</p>
          </div>
        </div>
      )}

      {viewing && (
        <Lightbox
          photos={shown}
          id={viewing}
          onNavigate={setViewing}
          onClose={() => setViewing(null)}
          onSave={(p) => startSave([p])}
        />
      )}
      {saveList && (
        <SaveDialog list={saveList} onClose={() => setSaveList(null)} onDownloadInstead={downloadAsFiles} />
      )}
      {namePrompt && <NameDialog initial={namePrompt.initial} onDone={finishName} />}
      {showPeople && (
        <MembersDialog
          code={code}
          onClose={() => setShowPeople(false)}
          onChanged={() => refresh().catch(() => {})}
        />
      )}
    </div>
  );
}

function FilterChip({ active, children, ...props }) {
  return (
    <button
      {...props}
      className={`inline-flex shrink-0 items-center gap-2 rounded-full py-1.5 pr-3 pl-2 text-sm font-medium whitespace-nowrap transition ${
        active
          ? 'bg-zinc-900 text-white dark:bg-white dark:text-zinc-900'
          : 'bg-white text-zinc-700 ring-1 ring-zinc-200 hover:bg-zinc-100 dark:bg-zinc-900 dark:text-zinc-300 dark:ring-zinc-800 dark:hover:bg-zinc-800'
      }`}
    >
      {children}
    </button>
  );
}

const Count = ({ n }) => <span className="text-xs tabular-nums opacity-60">{n}</span>;

function EmptyState({ onAdd }) {
  return (
    <div className="mx-auto mt-16 max-w-sm text-center">
      <div className="relative mx-auto size-24">
        <div className="absolute inset-0 rotate-6 rounded-3xl bg-sky-200 dark:bg-sky-500/20" />
        <div className="absolute inset-0 -rotate-6 rounded-3xl bg-teal-200 dark:bg-teal-500/20" />
        <div className="absolute inset-0 flex items-center justify-center rounded-3xl bg-white text-teal-600 shadow-lg dark:bg-zinc-900 dark:text-teal-400">
          <Images className="size-10" />
        </div>
      </div>
      <h2 className="mt-8 text-xl font-bold">No photos yet</h2>
      <p className="mt-2 text-zinc-500 dark:text-zinc-400">
        Be the first to add some. Invite your friends so they can add theirs too.
      </p>
      <Button variant="primary" size="lg" className="mt-6" onClick={onAdd}>
        <ImagePlus /> Add photos
      </Button>
      {!isTouch && <p className="mt-3 text-xs text-zinc-400">or drag and drop them anywhere on this page</p>}
    </div>
  );
}
