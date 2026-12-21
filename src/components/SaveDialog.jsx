import { useEffect, useMemo, useRef, useState } from 'react';
import { CircleCheck, Download } from 'lucide-react';
import { Button, Modal, Spinner } from './ui.jsx';
import { fetchFiles, makeShareBatches } from '../lib/transfer.js';
import { plural } from '../lib/utils.js';

/**
 * Phone "save to gallery" flow. Downloads one batch, then the user taps Save,
 * which opens the share sheet ("Save Images" on iPhone, gallery app on Android).
 * Browsers only allow the share sheet straight after a tap, hence one tap per batch.
 */
export default function SaveDialog({ list, onClose, onDownloadInstead }) {
  const batches = useMemo(() => makeShareBatches(list), [list]);
  const [index, setIndex] = useState(0);
  const [phase, setPhase] = useState('preparing'); // preparing | ready | sharing | done | error
  const [loaded, setLoaded] = useState(0);
  const [note, setNote] = useState('');
  const files = useRef(null);

  useEffect(() => {
    let cancelled = false;
    files.current = null;
    setPhase('preparing');
    setLoaded(0);
    setNote('');
    fetchFiles(batches[index], () => !cancelled && setLoaded((n) => n + 1)).then((results) => {
      if (cancelled) return;
      const ok = results.filter((r) => r.ok).map((r) => r.value);
      const failed = results.length - ok.length;
      if (failed) setNote(`${plural(failed, 'item')} couldn't be downloaded.`);
      if (ok.length === 0) return setPhase('error');
      files.current = ok;
      setPhase('ready');
    });
    return () => {
      cancelled = true;
    };
  }, [batches, index]);

  // Must call navigator.share directly from the tap: no awaits before it.
  async function share() {
    if (!files.current) return;
    setPhase('sharing');
    try {
      await navigator.share({ files: files.current });
    } catch (err) {
      setPhase('ready');
      if (err.name !== 'AbortError') setNote(`Couldn't open the share sheet: ${err.message}`);
      return;
    }
    files.current = null;
    if (index + 1 < batches.length) setIndex(index + 1);
    else setPhase('done');
  }

  const batch = batches[index];
  const percent = batch ? Math.round((loaded / batch.length) * 100) : 100;

  return (
    <Modal open onClose={onClose} labelledBy="save-title">
      <div className="flex items-center gap-3">
        <div className="flex size-12 items-center justify-center rounded-2xl bg-teal-50 text-teal-600 dark:bg-teal-500/10 dark:text-teal-400">
          {phase === 'done' ? <CircleCheck className="size-6" /> : <Download className="size-6" />}
        </div>
        <div>
          <h2 id="save-title" className="text-lg font-semibold">
            {phase === 'done' ? 'Saved!' : 'Save to your gallery'}
          </h2>
          <p className="text-sm text-zinc-500 dark:text-zinc-400">
            {phase === 'done'
              ? `${plural(list.length, 'item')} sent to your gallery.`
              : batches.length > 1
                ? `Part ${index + 1} of ${batches.length} · ${plural(batch.length, 'item')}`
                : plural(list.length, 'item')}
          </p>
        </div>
      </div>

      {batches.length > 1 && (
        <div className="mt-5 flex gap-1.5">
          {batches.map((_, i) => (
            <span
              key={i}
              className={`h-1.5 flex-1 rounded-full transition-colors ${
                i < index || phase === 'done' ? 'bg-teal-500' : i === index ? 'bg-teal-500/40' : 'bg-zinc-200 dark:bg-zinc-800'
              }`}
            />
          ))}
        </div>
      )}

      {phase === 'done' ? (
        <Button variant="primary" size="lg" className="mt-6 w-full" onClick={onClose}>
          Done
        </Button>
      ) : (
        <Button
          variant="primary"
          size="lg"
          className="relative mt-6 w-full overflow-hidden"
          disabled={phase !== 'ready'}
          onClick={share}
        >
          {phase === 'preparing' && (
            <span
              className="absolute inset-y-0 left-0 bg-white/20 transition-[width] duration-300"
              style={{ width: `${percent}%` }}
            />
          )}
          <span className="relative inline-flex items-center gap-2">
            {phase === 'preparing' && (
              <>
                <Spinner /> Preparing {loaded} / {batch.length}
              </>
            )}
            {phase === 'ready' && (
              <>
                <Download /> Save {plural(files.current?.length ?? batch.length, 'item')}
              </>
            )}
            {phase === 'sharing' && (
              <>
                <Spinner /> Waiting for share sheet…
              </>
            )}
            {phase === 'error' && "Couldn't download these"}
          </span>
        </Button>
      )}

      {note && <p className="mt-3 text-sm text-rose-600 dark:text-rose-400">{note}</p>}

      {phase !== 'done' && (
        <>
          <p className="mt-4 text-center text-xs text-zinc-500 dark:text-zinc-400">
            In the share sheet, tap <b>Save Images</b> (iPhone) or pick your gallery app (Android).
          </p>
          <div className="mt-5 flex items-center justify-between">
            <button
              onClick={() => onDownloadInstead(batches.slice(index).flat())}
              className="text-sm font-medium text-teal-600 hover:underline dark:text-teal-400"
            >
              Download as files instead
            </button>
            <Button variant="ghost" size="sm" onClick={onClose}>
              Close
            </Button>
          </div>
        </>
      )}
    </Modal>
  );
}
