import { useCallback, useEffect, useState } from 'react';
import { ArrowLeft, BellOff, BellRing, Copy, Inbox, KeyRound, ShieldCheck, ShieldOff } from 'lucide-react';
import { Button, Spinner, useToast } from '../components/ui.jsx';
import RequestCard from '../components/RequestCard.jsx';
import { useSession } from '../App.jsx';
import { api, prettyPhone } from '../lib/utils.js';
import { inputCls } from './Login.jsx';

export default function Admin({ navigate }) {
  const { user, telegram } = useSession();
  const toast = useToast();
  const [requests, setRequests] = useState(null);
  const [busyId, setBusyId] = useState(null);
  const [resetPhone, setResetPhone] = useState('');
  const [resetResult, setResetResult] = useState(null);
  const [resetting, setResetting] = useState(false);

  const load = useCallback(() => {
    api('/api/admin/requests')
      .then((d) => setRequests(d.requests))
      .catch(() => setRequests([]));
  }, []);

  useEffect(() => {
    if (!user.admin) return;
    load();
    const t = setInterval(load, 15_000);
    return () => clearInterval(t);
  }, [user.admin, load]);

  async function decide(r, approve) {
    setBusyId(r.id);
    try {
      await api(`/api/admin/requests/${r.id}/decide`, { method: 'POST', body: { approve } });
      toast(approve ? `Approved "${r.tripName}"` : 'Declined', { tone: approve ? 'success' : 'default' });
      load();
    } catch (err) {
      toast(err.message, { tone: 'error' });
    } finally {
      setBusyId(null);
    }
  }

  async function reset(e) {
    e.preventDefault();
    if (!confirm(`Reset the password for ${resetPhone}? They'll be logged out everywhere.`)) return;
    setResetting(true);
    setResetResult(null);
    try {
      setResetResult(await api('/api/admin/reset-password', { method: 'POST', body: { phone: resetPhone } }));
      setResetPhone('');
    } catch (err) {
      toast(err.message, { tone: 'error' });
    } finally {
      setResetting(false);
    }
  }

  const pending = requests?.filter((r) => r.status === 'pending') ?? [];
  const done = requests?.filter((r) => r.status !== 'pending') ?? [];

  return (
    <div className="min-h-dvh">
      <header className="sticky top-0 z-30 border-b border-zinc-200/70 bg-zinc-50/80 backdrop-blur-xl dark:border-zinc-800/70 dark:bg-zinc-950/80">
        <div className="mx-auto flex max-w-2xl items-center gap-2 px-3 pt-[max(0.5rem,env(safe-area-inset-top))] pb-2">
          <Button variant="ghost" size="icon" onClick={() => navigate('/')} aria-label="Home">
            <ArrowLeft className="size-5!" />
          </Button>
          <h1 className="flex-1 text-lg font-bold">Admin</h1>
        </div>
      </header>

      <main className="mx-auto max-w-2xl px-4 pb-16">
        {!user.admin ? (
          <div className="mx-auto mt-20 max-w-sm text-center">
            <div className="mx-auto flex size-16 items-center justify-center rounded-3xl bg-zinc-200 text-zinc-500 dark:bg-zinc-800">
              <ShieldOff className="size-8" />
            </div>
            <h2 className="mt-5 text-xl font-bold">You're not an admin</h2>
            <p className="mt-2 text-zinc-500">Admins are the phone numbers set in ADMIN_PHONES on the server.</p>
          </div>
        ) : (
          <>
            <div className="mt-5 flex items-center gap-3 rounded-2xl bg-linear-to-br from-teal-600 to-sky-600 p-4 text-white">
              <ShieldCheck className="size-6 shrink-0" />
              <p className="text-sm">
                <b>You're an admin.</b> You create events directly, approve everyone else's, and can open every event.
              </p>
            </div>

            <div
              className={`mt-3 flex items-center gap-3 rounded-2xl p-4 text-sm ring-1 ${
                telegram
                  ? 'bg-white ring-zinc-200 dark:bg-zinc-900 dark:ring-zinc-800'
                  : 'bg-amber-50 text-amber-900 ring-amber-200 dark:bg-amber-500/10 dark:text-amber-200 dark:ring-amber-500/20'
              }`}
            >
              {telegram ? <BellRing className="size-5 shrink-0 text-teal-600" /> : <BellOff className="size-5 shrink-0" />}
              <p>
                {telegram
                  ? 'Telegram notifications are on: new requests also arrive on your phone with Approve buttons.'
                  : 'Telegram notifications are off, so check this page for requests.'}
              </p>
            </div>

            <h2 className="mt-8 mb-3 flex items-center gap-2 text-sm font-semibold tracking-wider text-zinc-500 uppercase">
              Event requests {pending.length > 0 && <span className="rounded-full bg-amber-500 px-2 text-white">{pending.length}</span>}
            </h2>
            {requests === null ? (
              <Spinner className="size-5" />
            ) : pending.length === 0 ? (
              <div className="flex items-center gap-3 rounded-2xl border border-dashed border-zinc-300 p-5 text-sm text-zinc-500 dark:border-zinc-700">
                <Inbox className="size-5" /> No event requests waiting.
              </div>
            ) : (
              <div className="space-y-3">
                {pending.map((r) => (
                  <RequestCard key={r.id} request={r} busy={busyId === r.id} onDecide={decide} />
                ))}
              </div>
            )}

            {/* Password reset */}
            <h2 className="mt-8 mb-3 text-sm font-semibold tracking-wider text-zinc-500 uppercase">Forgotten password</h2>
            <form onSubmit={reset} className="rounded-2xl bg-white p-4 ring-1 ring-zinc-200 dark:bg-zinc-900 dark:ring-zinc-800">
              <p className="mb-3 text-sm text-zinc-500">
                Enter a friend's number to give them a temporary password. Send it to them yourself; they can change it in their profile.
              </p>
              <div className="flex gap-2">
                <input
                  value={resetPhone}
                  onChange={(e) => setResetPhone(e.target.value)}
                  type="tel"
                  placeholder="Their mobile number"
                  required
                  className={inputCls}
                />
                <Button size="lg" disabled={resetting}>
                  {resetting ? <Spinner /> : <KeyRound />} Reset
                </Button>
              </div>
              {resetResult && (
                <div className="mt-3 flex items-center gap-3 rounded-xl bg-emerald-50 p-3 text-sm text-emerald-900 dark:bg-emerald-500/10 dark:text-emerald-200">
                  <span className="flex-1">
                    New password for <b>{resetResult.name}</b> ({prettyPhone(resetResult.phone)}):{' '}
                    <code className="rounded bg-white px-1.5 py-0.5 font-mono font-bold dark:bg-zinc-900">{resetResult.tempPassword}</code>
                  </span>
                  <Button
                    type="button"
                    size="icon-sm"
                    variant="ghost"
                    aria-label="Copy"
                    onClick={() =>
                      navigator.clipboard
                        ?.writeText(`Your new Trip Paglus password: ${resetResult.tempPassword}`)
                        .then(() => toast('Copied', { tone: 'success' }))
                    }
                  >
                    <Copy />
                  </Button>
                </div>
              )}
            </form>

            {done.length > 0 && (
              <>
                <h2 className="mt-8 mb-3 text-sm font-semibold tracking-wider text-zinc-500 uppercase">Earlier requests</h2>
                <div className="space-y-3">
                  {done.slice(0, 20).map((r) => (
                    <RequestCard key={r.id} request={r} />
                  ))}
                </div>
              </>
            )}
          </>
        )}
      </main>
    </div>
  );
}
