import { useEffect, useState } from 'react';
import {
  Camera,
  ChevronRight,
  Clock,
  Download,
  ImagePlus,
  LogIn,
  Send,
  ShieldCheck,
  Sparkles,
  UserPlus,
  X,
} from 'lucide-react';
import { Button, Spinner, useToast } from '../components/ui.jsx';
import { api, colorFor, initials, normalizeCode, plural, storage } from '../lib/utils.js';

const inputCls =
  'h-12 w-full min-w-0 rounded-2xl bg-zinc-100 px-4 text-base outline-none ring-teal-500 transition placeholder:text-zinc-400 focus:bg-white focus:ring-2 dark:bg-zinc-800 dark:focus:bg-zinc-900';

export default function Home({ me, navigate }) {
  const toast = useToast();
  const [trips] = useState(storage.getTrips);
  const [tripName, setTripName] = useState('');
  const [myName, setMyName] = useState(storage.getName);
  const [code, setCode] = useState('');
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState('');
  // Trip requests sent from this device, with their latest status
  const [requests, setRequests] = useState(() => storage.getRequests().map((r) => ({ ...r, status: 'pending' })));
  const needName = !me.admin && !storage.getName();

  // Keep checking pending requests until they're decided.
  const pendingIds = requests
    .filter((r) => r.status === 'pending')
    .map((r) => r.id)
    .join(',');
  useEffect(() => {
    if (!pendingIds) return;
    const ids = pendingIds.split(',');
    const check = async () => {
      const results = await Promise.all(
        ids.map((id) =>
          api(`/api/trip-requests/${id}`).catch((err) => (err.status === 404 ? { id, gone: true } : null)),
        ),
      );
      setRequests((list) =>
        list.flatMap((r) => {
          const res = results.find((x) => x?.id === r.id);
          if (!res) return [r];
          if (res.gone) {
            storage.removeRequest(r.id);
            return [];
          }
          if (res.status === 'approved') storage.rememberTrip(res.tripCode, res.tripName, 0);
          return [{ ...r, ...res }];
        }),
      );
    };
    check();
    const timer = setInterval(check, 8000);
    return () => clearInterval(timer);
  }, [pendingIds]);

  async function create(e) {
    e.preventDefault();
    setError('');
    setCreating(true);
    try {
      if (me.admin) {
        const trip = await api('/api/trips', {
          method: 'POST',
          body: { name: tripName, ownerName: storage.getName() || 'Admin' },
        });
        navigate(`/t/${trip.code}`);
        return;
      }
      const name = myName.trim();
      const r = await api('/api/trip-requests', { method: 'POST', body: { tripName, name } });
      storage.setName(name);
      storage.addRequest({ id: r.id, tripName: r.tripName });
      setRequests((list) => [r, ...list]);
      setTripName('');
      toast('Request sent. You can close this page; it will be here when you come back.', {
        tone: 'success',
        duration: 5000,
      });
    } catch (err) {
      setError(err.message);
    } finally {
      setCreating(false);
    }
  }

  function dismiss(id) {
    storage.removeRequest(id);
    setRequests((list) => list.filter((r) => r.id !== id));
  }

  function join(e) {
    e.preventDefault();
    if (code.length !== 8) {
      setError('Trip codes are 8 letters and numbers.');
      return;
    }
    navigate(`/t/${code}`);
  }

  return (
    <div className="relative min-h-dvh overflow-hidden">
      {/* soft background glow */}
      <div className="pointer-events-none absolute -top-48 left-1/2 h-[520px] w-[820px] -translate-x-1/2 rounded-full bg-linear-to-br from-teal-300/50 via-sky-300/40 to-violet-300/40 blur-3xl dark:from-teal-500/20 dark:via-sky-500/15 dark:to-violet-500/15" />

      <main className="relative mx-auto max-w-lg px-5 pt-[max(2rem,env(safe-area-inset-top))] pb-16">
        <div className="flex items-center gap-2.5">
          <div className="flex size-10 items-center justify-center rounded-2xl bg-teal-600 text-white shadow-lg shadow-teal-600/30">
            <Camera className="size-5" />
          </div>
          <span className="flex-1 text-lg font-bold tracking-tight">TripShare</span>
          {me.admin && (
            <Button size="sm" onClick={() => navigate('/admin')}>
              <ShieldCheck /> Admin
            </Button>
          )}
        </div>

        <h1 className="mt-10 text-4xl font-extrabold tracking-tight text-balance sm:text-5xl">
          Every trip photo,{' '}
          <span className="bg-linear-to-r from-teal-600 to-sky-600 bg-clip-text text-transparent dark:from-teal-400 dark:to-sky-400">
            in one album.
          </span>
        </h1>
        <p className="mt-4 text-lg text-pretty text-zinc-600 dark:text-zinc-400">
          Make an album, share the code with your friends, and everyone saves every photo to their gallery.
        </p>

        {/* Create */}
        <section className="mt-8 rounded-3xl bg-white/80 p-5 shadow-xl shadow-zinc-900/5 ring-1 ring-zinc-200/80 backdrop-blur dark:bg-zinc-900/80 dark:ring-zinc-800">
          <h2 className="flex items-center gap-2 font-semibold">
            <Sparkles className="size-4 text-teal-600 dark:text-teal-400" /> Start a new trip
          </h2>
          {!me.admin && (
            <p className="mt-1 text-sm text-zinc-500 dark:text-zinc-400">New trips are approved by the app's admin.</p>
          )}
          <form onSubmit={create} className={`mt-3 flex flex-col gap-2.5 ${needName ? '' : 'sm:flex-row'}`}>
            <input
              value={tripName}
              onChange={(e) => setTripName(e.target.value)}
              placeholder="e.g. Goa 2026"
              aria-label="Trip name"
              maxLength={80}
              required
              className={`${inputCls} sm:flex-1`}
            />
            {needName && (
              <input
                value={myName}
                onChange={(e) => setMyName(e.target.value)}
                placeholder="Your name"
                aria-label="Your name"
                maxLength={40}
                required
                className={inputCls}
              />
            )}
            <Button variant="primary" size="lg" disabled={creating || !me.loaded}>
              {creating ? <Spinner /> : me.admin ? <ImagePlus /> : <Send />}
              {me.admin ? 'Create album' : 'Request album'}
            </Button>
          </form>

          {requests.length > 0 && (
            <ul className="mt-4 space-y-2">
              {requests.map((r) => (
                <li
                  key={r.id}
                  className="flex items-center gap-3 rounded-2xl bg-zinc-100 px-4 py-3 text-sm dark:bg-zinc-800/70"
                >
                  {r.status === 'pending' && <Clock className="size-5 shrink-0 text-amber-500" />}
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-semibold">{r.tripName}</p>
                    <p className="text-xs text-zinc-500 dark:text-zinc-400">
                      {r.status === 'pending' && 'Waiting for the admin to approve…'}
                      {r.status === 'approved' && 'Approved! Your album is ready.'}
                      {r.status === 'declined' && 'Not approved.'}
                    </p>
                  </div>
                  {r.status === 'approved' && (
                    <Button
                      variant="primary"
                      size="sm"
                      onClick={() => {
                        storage.removeRequest(r.id);
                        navigate(`/t/${r.tripCode}`);
                      }}
                    >
                      Open
                    </Button>
                  )}
                  {r.status === 'declined' && (
                    <Button variant="ghost" size="icon-sm" aria-label="Dismiss" onClick={() => dismiss(r.id)}>
                      <X />
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          )}

          <div className="my-5 flex items-center gap-3 text-xs font-medium uppercase tracking-wider text-zinc-400">
            <span className="h-px flex-1 bg-zinc-200 dark:bg-zinc-800" /> or join one
            <span className="h-px flex-1 bg-zinc-200 dark:bg-zinc-800" />
          </div>

          {/* Join */}
          <form onSubmit={join} className="flex flex-col gap-2.5 sm:flex-row">
            <input
              value={code}
              onChange={(e) => {
                setCode(normalizeCode(e.target.value).slice(0, 8));
                setError('');
              }}
              placeholder="TRIP CODE"
              aria-label="Trip code"
              autoComplete="off"
              autoCapitalize="characters"
              spellCheck={false}
              className="h-12 w-full min-w-0 rounded-2xl sm:flex-1 bg-zinc-100 px-4 text-center font-mono text-lg font-semibold tracking-[0.3em] uppercase outline-none ring-teal-500 transition placeholder:tracking-[0.2em] placeholder:text-zinc-400 focus:bg-white focus:ring-2 dark:bg-zinc-800 dark:focus:bg-zinc-900"
            />
            <Button size="lg" disabled={code.length === 0}>
              <LogIn /> Join
            </Button>
          </form>

          {error && (
            <p role="alert" className="mt-3 text-sm font-medium text-rose-600 dark:text-rose-400">
              {error}
            </p>
          )}
        </section>

        {/* Recent trips */}
        {trips.length > 0 && (
          <section className="mt-10">
            <h2 className="mb-3 px-1 text-sm font-semibold uppercase tracking-wider text-zinc-500">Your trips</h2>
            <ul className="divide-y divide-zinc-200/70 overflow-hidden rounded-3xl bg-white ring-1 ring-zinc-200/80 dark:divide-zinc-800 dark:bg-zinc-900 dark:ring-zinc-800">
              {trips.map((t) => (
                <li key={t.code}>
                  <a
                    href={`/t/${t.code}`}
                    onClick={(e) => {
                      e.preventDefault();
                      navigate(`/t/${t.code}`);
                    }}
                    className="flex items-center gap-3.5 px-4 py-3.5 transition-colors hover:bg-zinc-50 dark:hover:bg-zinc-800/60"
                  >
                    <span
                      className={`flex size-11 shrink-0 items-center justify-center rounded-2xl text-sm font-bold text-white ${colorFor(t.name)}`}
                    >
                      {initials(t.name)}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-semibold">{t.name}</span>
                      <span className="block text-xs text-zinc-500">
                        <span className="font-mono tracking-wider">{t.code}</span>
                        {t.count != null && ` · ${plural(t.count, 'photo')}`}
                      </span>
                    </span>
                    <ChevronRight className="size-5 text-zinc-400" />
                  </a>
                </li>
              ))}
            </ul>
          </section>
        )}

        {/* How it works */}
        <section className="mt-10 grid grid-cols-3 gap-3 text-center">
          {[
            [ImagePlus, 'Create', 'an album for the trip'],
            [UserPlus, 'Invite', 'friends with the code'],
            [Download, 'Save', 'all photos to your gallery'],
          ].map(([Icon, title, text]) => (
            <div key={title} className="rounded-2xl p-3">
              <div className="mx-auto flex size-11 items-center justify-center rounded-2xl bg-white text-teal-600 shadow-sm ring-1 ring-zinc-200/80 dark:bg-zinc-900 dark:text-teal-400 dark:ring-zinc-800">
                <Icon className="size-5" />
              </div>
              <p className="mt-2 text-sm font-semibold">{title}</p>
              <p className="text-xs text-zinc-500">{text}</p>
            </div>
          ))}
        </section>
      </main>
    </div>
  );
}
