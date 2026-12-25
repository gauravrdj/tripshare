import { useCallback, useEffect, useState } from 'react';
import { Camera, ChevronRight, Clock, Crown, ImagePlus, LogIn, Send, ShieldCheck, Sparkles, Wallet } from 'lucide-react';
import { Avatar, Button, Spinner, useToast } from '../components/ui.jsx';
import { useSession } from '../App.jsx';
import { api, colorFor, initials, normalizeCode } from '../lib/utils.js';
import { inputCls } from './Login.jsx';

const STATUS_TEXT = {
  pending: 'Waiting for approval',
  declined: 'Request declined',
  removed: 'Removed from event',
};

export default function Home({ navigate }) {
  const { user } = useSession();
  const toast = useToast();
  const [data, setData] = useState(null); // { trips, requests }
  const [tripName, setTripName] = useState('');
  const [code, setCode] = useState('');
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(
    () =>
      api('/api/my-trips')
        .then(setData)
        .catch(() => setData((d) => d ?? { trips: [], requests: [] })),
    [],
  );

  // Refresh now, and every few seconds while something is waiting for approval.
  const waiting = data?.requests.some((r) => r.status === 'pending') || data?.trips.some((t) => t.status === 'pending');
  useEffect(() => {
    load();
    if (!waiting) return;
    const t = setInterval(load, 8000);
    return () => clearInterval(t);
  }, [load, waiting]);

  useEffect(() => {
    document.title = 'Trip Paglus';
  }, []);

  async function create(e) {
    e.preventDefault();
    setError('');
    setCreating(true);
    try {
      if (user.admin) {
        const trip = await api('/api/trips', { method: 'POST', body: { name: tripName } });
        navigate(`/t/${trip.code}`);
        return;
      }
      await api('/api/trip-requests', { method: 'POST', body: { tripName } });
      setTripName('');
      toast("Request sent. You'll see it here when the admin approves.", { tone: 'success', duration: 5000 });
      load();
    } catch (err) {
      setError(err.message);
    } finally {
      setCreating(false);
    }
  }

  function join(e) {
    e.preventDefault();
    if (code.length !== 8) {
      setError('Event codes are 8 letters and numbers.');
      return;
    }
    navigate(`/t/${code}`);
  }

  const visibleRequests = (data?.requests ?? []).filter((r) => r.status !== 'approved' || !data.trips.some((t) => t.code === r.tripCode));

  return (
    <div className="relative min-h-dvh overflow-hidden">
      <div className="pointer-events-none absolute -top-48 left-1/2 h-[520px] w-[820px] -translate-x-1/2 rounded-full bg-linear-to-br from-teal-300/50 via-sky-300/40 to-violet-300/40 blur-3xl dark:from-teal-500/20 dark:via-sky-500/15 dark:to-violet-500/15" />

      <main className="relative mx-auto max-w-lg px-5 pt-[max(1.5rem,env(safe-area-inset-top))] pb-16">
        <div className="flex items-center gap-2.5">
          <div className="flex size-10 items-center justify-center rounded-2xl bg-teal-600 text-white shadow-lg shadow-teal-600/30">
            <Camera className="size-5" />
          </div>
          <span className="flex-1 text-lg font-bold tracking-tight">Trip Paglus</span>
          {user.admin && (
            <Button size="sm" onClick={() => navigate('/admin')}>
              <ShieldCheck /> Admin
            </Button>
          )}
          <button onClick={() => navigate('/profile')} title="Your profile" className="rounded-full ring-teal-500 transition hover:ring-2">
            <Avatar name={user.name} size="md" />
          </button>
        </div>

        <h1 className="mt-8 text-3xl font-extrabold tracking-tight text-balance sm:text-4xl">
          Hi {user.name.split(' ')[0]} 👋
        </h1>
        <p className="mt-2 text-pretty text-zinc-600 dark:text-zinc-400">
          Share photos and split the bills for trips, dinners and every get-together.
        </p>

        {/* Your events */}
        <section className="mt-6">
          <h2 className="mb-3 px-1 text-sm font-semibold tracking-wider text-zinc-500 uppercase">Your events</h2>
          {data === null ? (
            <div className="flex justify-center py-6">
              <Spinner className="size-5" />
            </div>
          ) : data.trips.length === 0 ? (
            <p className="rounded-3xl border border-dashed border-zinc-300 p-5 text-sm text-zinc-500 dark:border-zinc-700">
              No events yet. Start one below, or join with a code a friend sent you.
            </p>
          ) : (
            <ul className="divide-y divide-zinc-200/70 overflow-hidden rounded-3xl bg-white ring-1 ring-zinc-200/80 dark:divide-zinc-800 dark:bg-zinc-900 dark:ring-zinc-800">
              {data.trips.map((t) => (
                <li key={t.code}>
                  <a
                    href={`/t/${t.code}`}
                    onClick={(e) => {
                      e.preventDefault();
                      navigate(`/t/${t.code}`);
                    }}
                    className="flex items-center gap-3.5 px-4 py-3.5 transition-colors hover:bg-zinc-50 dark:hover:bg-zinc-800/60"
                  >
                    <span className={`flex size-11 shrink-0 items-center justify-center rounded-2xl text-sm font-bold text-white ${colorFor(t.name)}`}>
                      {initials(t.name)}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-1.5 truncate font-semibold">
                        {t.name}
                        {t.owner && <Crown className="size-3.5 shrink-0 text-amber-500" />}
                      </span>
                      <span className="block text-xs text-zinc-500">
                        <span className="font-mono tracking-wider">{t.code}</span>
                        {STATUS_TEXT[t.status] && (
                          <span className={t.status === 'pending' ? 'text-amber-600' : ''}> · {STATUS_TEXT[t.status]}</span>
                        )}
                      </span>
                    </span>
                    <ChevronRight className="size-5 text-zinc-400" />
                  </a>
                </li>
              ))}
            </ul>
          )}
        </section>

        {/* Start / join */}
        <section className="mt-6 rounded-3xl bg-white/80 p-5 shadow-xl shadow-zinc-900/5 ring-1 ring-zinc-200/80 backdrop-blur dark:bg-zinc-900/80 dark:ring-zinc-800">
          <h2 className="flex items-center gap-2 font-semibold">
            <Sparkles className="size-4 text-teal-600 dark:text-teal-400" /> Start a new event
          </h2>
          {!user.admin && <p className="mt-1 text-sm text-zinc-500 dark:text-zinc-400">New events are approved by the app's admin.</p>}
          <form onSubmit={create} className="mt-3 flex flex-col gap-2.5 sm:flex-row">
            <input
              value={tripName}
              onChange={(e) => setTripName(e.target.value)}
              placeholder="e.g. Goa trip, Friday dinner"
              aria-label="Event name"
              maxLength={80}
              required
              className={`${inputCls} sm:flex-1`}
            />
            <Button variant="primary" size="lg" disabled={creating}>
              {creating ? <Spinner /> : user.admin ? <ImagePlus /> : <Send />}
              {user.admin ? 'Create event' : 'Request event'}
            </Button>
          </form>

          {visibleRequests.length > 0 && (
            <ul className="mt-4 space-y-2">
              {visibleRequests.map((r) => (
                <li key={r.id} className="flex items-center gap-3 rounded-2xl bg-zinc-100 px-4 py-3 text-sm dark:bg-zinc-800/70">
                  {r.status === 'pending' && <Clock className="size-5 shrink-0 text-amber-500" />}
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-semibold">{r.tripName}</p>
                    <p className="text-xs text-zinc-500 dark:text-zinc-400">
                      {r.status === 'pending' && 'Waiting for the admin to approve…'}
                      {r.status === 'approved' && 'Approved! Your event is ready.'}
                      {r.status === 'declined' && 'Not approved.'}
                    </p>
                  </div>
                  {r.status === 'approved' && (
                    <Button variant="primary" size="sm" onClick={() => navigate(`/t/${r.tripCode}`)}>
                      Open
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          )}

          <div className="my-5 flex items-center gap-3 text-xs font-medium tracking-wider text-zinc-400 uppercase">
            <span className="h-px flex-1 bg-zinc-200 dark:bg-zinc-800" /> or join one
            <span className="h-px flex-1 bg-zinc-200 dark:bg-zinc-800" />
          </div>

          <form onSubmit={join} className="flex flex-col gap-2.5 sm:flex-row">
            <input
              value={code}
              onChange={(e) => {
                setCode(normalizeCode(e.target.value).slice(0, 8));
                setError('');
              }}
              placeholder="EVENT CODE"
              aria-label="Event code"
              autoComplete="off"
              autoCapitalize="characters"
              spellCheck={false}
              className="h-12 w-full min-w-0 rounded-2xl bg-zinc-100 px-4 text-center font-mono text-lg font-semibold tracking-[0.3em] uppercase outline-none ring-teal-500 transition placeholder:tracking-[0.2em] placeholder:text-zinc-400 focus:bg-white focus:ring-2 sm:flex-1 dark:bg-zinc-800 dark:focus:bg-zinc-900"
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

        {!user.upiId && (
          <button
            onClick={() => navigate('/profile')}
            className="mt-6 flex w-full items-center gap-3 rounded-3xl bg-teal-50 p-4 text-left text-sm text-teal-900 ring-1 ring-teal-200 transition hover:bg-teal-100 dark:bg-teal-500/10 dark:text-teal-200 dark:ring-teal-500/20"
          >
            <Wallet className="size-5 shrink-0" />
            <span className="flex-1">
              <b>Add your UPI ID</b> so friends can pay you back in one tap.
            </span>
            <ChevronRight className="size-5" />
          </button>
        )}
      </main>
    </div>
  );
}
