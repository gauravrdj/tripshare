import { useCallback, useEffect, useState } from 'react';
import { ArrowLeft, BellRing, BellOff, Inbox, ShieldCheck, ShieldOff } from 'lucide-react';
import { Button, Spinner, useToast } from '../components/ui.jsx';
import RequestCard from '../components/RequestCard.jsx';
import { api, storage } from '../lib/utils.js';

export default function Admin({ me, onAdminChange, navigate }) {
  const toast = useToast();
  const [requests, setRequests] = useState(null);
  const [busyId, setBusyId] = useState(null);

  // Opening /admin?key=... once makes this device an admin; the key leaves the address bar.
  useEffect(() => {
    const key = new URLSearchParams(location.search).get('key');
    if (key) {
      storage.setAdminKey(key);
      history.replaceState(null, '', '/admin');
      onAdminChange();
    }
  }, [onAdminChange]);

  const load = useCallback(() => {
    api('/api/admin/requests')
      .then((d) => setRequests(d.requests))
      .catch(() => setRequests([]));
  }, []);

  useEffect(() => {
    if (!me.admin) return;
    load();
    const t = setInterval(load, 15_000);
    return () => clearInterval(t);
  }, [me.admin, load]);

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

  function leaveAdmin() {
    storage.clearAdminKey();
    onAdminChange();
    navigate('/');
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
        {!me.loaded ? (
          <div className="mt-20 flex justify-center">
            <Spinner className="size-6" />
          </div>
        ) : !me.admin ? (
          <div className="mx-auto mt-20 max-w-sm text-center">
            <div className="mx-auto flex size-16 items-center justify-center rounded-3xl bg-zinc-200 text-zinc-500 dark:bg-zinc-800">
              <ShieldOff className="size-8" />
            </div>
            <h2 className="mt-5 text-xl font-bold">This device isn't an admin</h2>
            <p className="mt-2 text-zinc-500">
              Open your private admin link (<span className="font-mono text-sm">/admin?key=…</span>) on this device once.
            </p>
            {storage.getAdminKey() && (
              <Button className="mt-6" onClick={leaveAdmin}>
                Forget the saved key
              </Button>
            )}
          </div>
        ) : (
          <>
            <div className="mt-5 flex items-center gap-3 rounded-2xl bg-linear-to-br from-teal-600 to-sky-600 p-4 text-white">
              <ShieldCheck className="size-6 shrink-0" />
              <p className="text-sm">
                <b>You're the admin on this device.</b> You can create trips directly and you approve everyone else's.
              </p>
            </div>

            <div
              className={`mt-3 flex items-center gap-3 rounded-2xl p-4 text-sm ring-1 ${
                me.telegram
                  ? 'bg-white ring-zinc-200 dark:bg-zinc-900 dark:ring-zinc-800'
                  : 'bg-amber-50 text-amber-900 ring-amber-200 dark:bg-amber-500/10 dark:text-amber-200 dark:ring-amber-500/20'
              }`}
            >
              {me.telegram ? (
                <BellRing className="size-5 shrink-0 text-teal-600" />
              ) : (
                <BellOff className="size-5 shrink-0" />
              )}
              <p>
                {me.telegram
                  ? 'Telegram notifications are on: new requests also arrive on your phone with Approve buttons.'
                  : 'Telegram notifications are off, so check this page for requests. Set TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID to get them on your phone.'}
              </p>
            </div>

            <h2 className="mt-8 mb-3 flex items-center gap-2 text-sm font-semibold tracking-wider text-zinc-500 uppercase">
              Waiting for you {pending.length > 0 && <span className="rounded-full bg-amber-500 px-2 text-white">{pending.length}</span>}
            </h2>
            {requests === null ? (
              <Spinner className="size-5" />
            ) : pending.length === 0 ? (
              <div className="flex items-center gap-3 rounded-2xl border border-dashed border-zinc-300 p-5 text-sm text-zinc-500 dark:border-zinc-700">
                <Inbox className="size-5" /> No trip requests waiting.
              </div>
            ) : (
              <div className="space-y-3">
                {pending.map((r) => (
                  <RequestCard key={r.id} request={r} busy={busyId === r.id} onDecide={decide} />
                ))}
              </div>
            )}

            {done.length > 0 && (
              <>
                <h2 className="mt-8 mb-3 text-sm font-semibold tracking-wider text-zinc-500 uppercase">Earlier</h2>
                <div className="space-y-3">
                  {done.map((r) => (
                    <RequestCard key={r.id} request={r} />
                  ))}
                </div>
              </>
            )}

            <Button variant="ghost" size="sm" className="mt-10" onClick={leaveAdmin}>
              Stop being admin on this device
            </Button>
          </>
        )}
      </main>
    </div>
  );
}
