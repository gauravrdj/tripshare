import { useEffect, useState } from 'react';
import { ArrowLeft, Ban, Clock, Lock, Send } from 'lucide-react';
import { Button, Spinner } from './ui.jsx';
import { api, storage } from '../lib/utils.js';

/**
 * Shown instead of the album until the trip owner approves this device.
 * gate: { status: 'none' | 'pending' | 'declined' | 'removed', tripName, ownerName }
 */
export default function JoinGate({ code, gate, onRefresh, navigate }) {
  const [name, setName] = useState(storage.getName);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const owner = gate.ownerName || 'the trip owner';
  const pending = gate.status === 'pending';

  // While waiting, check every few seconds; the album opens by itself once approved.
  useEffect(() => {
    if (!pending) return;
    const timer = setInterval(onRefresh, 5000);
    return () => clearInterval(timer);
  }, [pending, onRefresh]);

  useEffect(() => {
    document.title = `${gate.tripName ?? 'Trip'} · TripShare`;
  }, [gate.tripName]);

  async function ask(e) {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) return;
    setSending(true);
    setError('');
    try {
      storage.setName(trimmed);
      await api(`/api/trips/${code}/join`, { method: 'POST', body: { name: trimmed } });
      await onRefresh();
    } catch (err) {
      setError(err.message);
    } finally {
      setSending(false);
    }
  }

  const Icon = pending ? Clock : gate.status === 'declined' ? Ban : Lock;
  const title = pending
    ? 'Waiting for approval'
    : gate.status === 'declined'
      ? 'Request declined'
      : `Join "${gate.tripName}"`;
  const text = pending
    ? `${owner} needs to approve you. This page opens the album by itself as soon as they do. You can also close it and come back later.`
    : gate.status === 'declined'
      ? `${owner} declined your request. If that was a mistake, ask again.`
      : gate.status === 'removed'
        ? `You were removed from this trip. Ask ${owner} to let you back in.`
        : `This album is private. Ask ${owner} to let you in, and you'll be able to see and add photos.`;

  return (
    <div className="relative flex min-h-dvh items-center justify-center overflow-hidden p-5">
      <div className="pointer-events-none absolute -top-48 left-1/2 h-[480px] w-[720px] -translate-x-1/2 rounded-full bg-linear-to-br from-teal-300/40 via-sky-300/30 to-violet-300/30 blur-3xl dark:from-teal-500/15 dark:via-sky-500/10 dark:to-violet-500/10" />
      <div className="relative w-full max-w-sm rounded-3xl bg-white p-6 text-center shadow-xl ring-1 ring-zinc-200 dark:bg-zinc-900 dark:ring-zinc-800">
        <div
          className={`mx-auto flex size-14 items-center justify-center rounded-2xl ${
            pending
              ? 'bg-amber-100 text-amber-600 dark:bg-amber-500/15 dark:text-amber-400'
              : 'bg-teal-50 text-teal-600 dark:bg-teal-500/10 dark:text-teal-400'
          }`}
        >
          <Icon className="size-7" />
        </div>
        {pending && <p className="mt-4 text-sm font-semibold text-zinc-500">{gate.tripName}</p>}
        <h1 className={`${pending ? 'mt-1' : 'mt-4'} text-xl font-bold text-balance`}>{title}</h1>
        <p className="mt-2 text-sm text-pretty text-zinc-500 dark:text-zinc-400">{text}</p>

        {pending ? (
          <div className="mt-6 flex items-center justify-center gap-2 text-sm text-zinc-500">
            <Spinner /> Checking…
          </div>
        ) : (
          <form onSubmit={ask} className="mt-6 space-y-2.5 text-left">
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Your name"
              aria-label="Your name"
              maxLength={40}
              required
              className="h-12 w-full rounded-2xl bg-zinc-100 px-4 text-base outline-none ring-teal-500 transition placeholder:text-zinc-400 focus:bg-white focus:ring-2 dark:bg-zinc-800 dark:focus:bg-zinc-900"
            />
            <Button variant="primary" size="lg" className="w-full" disabled={sending || !name.trim()}>
              {sending ? <Spinner /> : <Send />} {gate.status === 'none' ? 'Ask to join' : 'Ask again'}
            </Button>
            {error && <p className="text-sm text-rose-600 dark:text-rose-400">{error}</p>}
          </form>
        )}

        <Button variant="ghost" size="sm" className="mt-4" onClick={() => navigate('/')}>
          <ArrowLeft /> Home
        </Button>
      </div>
    </div>
  );
}
