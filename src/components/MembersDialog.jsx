import { useCallback, useEffect, useState } from 'react';
import { Check, Crown, Trash, X } from 'lucide-react';
import { Avatar, Button, Modal, Spinner, useToast } from './ui.jsx';
import { StatusBadge } from './RequestCard.jsx';
import { api, prettyPhone, timeAgo } from '../lib/utils.js';

/** Owner/admin: approve people waiting to join, or remove people. */
export default function MembersDialog({ code, onClose, onChanged, isAdmin, eventName, onDeleted }) {
  const toast = useToast();
  const [data, setData] = useState(null);
  const [busyId, setBusyId] = useState(null);
  const [confirming, setConfirming] = useState(false);
  const [typed, setTyped] = useState('');
  const [deleting, setDeleting] = useState(false);

  async function deleteEvent(e) {
    e.preventDefault();
    setDeleting(true);
    try {
      await api(`/api/trips/${code}`, { method: 'DELETE', body: { confirm: typed } });
      onDeleted?.();
    } catch (err) {
      toast(err.message, { tone: 'error' });
      setDeleting(false);
    }
  }

  const load = useCallback(
    () =>
      api(`/api/trips/${code}/members`)
        .then(setData)
        .catch((err) => setData({ error: err.message, members: [] })),
    [code],
  );

  useEffect(() => {
    load();
    const timer = setInterval(load, 10_000);
    return () => clearInterval(timer);
  }, [load]);

  async function setStatus(member, status) {
    if (status === 'removed' && !confirm(`Remove ${member.name}? They won't be able to see this event any more.`)) {
      return;
    }
    setBusyId(member.phone);
    try {
      await api(`/api/trips/${code}/members/${encodeURIComponent(member.phone)}`, { method: 'POST', body: { status } });
      await load();
      onChanged?.();
      if (status === 'approved') toast(`${member.name} can now see and add photos`, { tone: 'success' });
    } catch (err) {
      toast(err.message, { tone: 'error' });
    } finally {
      setBusyId(null);
    }
  }

  const members = data?.members ?? [];
  const pending = members.filter((m) => m.status === 'pending');
  const approved = members.filter((m) => m.status === 'approved' && !m.owner);
  const others = members.filter((m) => m.status === 'declined' || m.status === 'removed');

  const row = (m, actions) => (
    <li key={m.phone} className="flex items-center gap-3 py-2.5">
      <Avatar name={m.name} size="md" />
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-semibold">{m.name}</p>
        <p className="text-xs text-zinc-500">
          {prettyPhone(m.phone)} · {m.status === 'pending' ? `asked ${timeAgo(m.requestedAt)}` : <StatusBadge status={m.status} />}
        </p>
      </div>
      {busyId === m.phone ? <Spinner /> : actions}
    </li>
  );

  return (
    <Modal open onClose={onClose} labelledBy="people-title">
      <div className="flex items-center justify-between">
        <h2 id="people-title" className="text-lg font-semibold">
          People
        </h2>
        <Button variant="ghost" size="icon-sm" onClick={onClose} aria-label="Close">
          <X />
        </Button>
      </div>
      <p className="text-sm text-zinc-500 dark:text-zinc-400">Only approved people can see and add photos.</p>

      <div className="-mx-6 mt-4 max-h-[60vh] overflow-y-auto px-6">
        {!data ? (
          <div className="flex justify-center py-8">
            <Spinner className="size-6" />
          </div>
        ) : data.error ? (
          <p className="py-4 text-sm text-rose-600">{data.error}</p>
        ) : (
          <>
            {pending.length > 0 && (
              <section className="mb-4 rounded-2xl bg-amber-50 px-4 py-2 dark:bg-amber-500/10">
                <h3 className="pt-2 text-xs font-semibold tracking-wider text-amber-800 uppercase dark:text-amber-300">
                  Asking to join
                </h3>
                <ul className="divide-y divide-amber-200/60 dark:divide-amber-500/20">
                  {pending.map((m) =>
                    row(
                      m,
                      <div className="flex gap-1.5">
                        <Button variant="primary" size="sm" onClick={() => setStatus(m, 'approved')}>
                          <Check /> Approve
                        </Button>
                        <Button size="icon-sm" aria-label="Decline" onClick={() => setStatus(m, 'declined')}>
                          <X />
                        </Button>
                      </div>,
                    ),
                  )}
                </ul>
              </section>
            )}

            <h3 className="text-xs font-semibold tracking-wider text-zinc-500 uppercase">In this event</h3>
            <ul className="divide-y divide-zinc-100 dark:divide-zinc-800">
              <li className="flex items-center gap-3 py-2.5">
                <Avatar name={data.ownerName || 'Admin'} size="md" />
                <p className="flex-1 truncate text-sm font-semibold">{data.ownerName || 'Admin'}</p>
                <span className="inline-flex items-center gap-1 text-xs font-semibold text-amber-600">
                  <Crown className="size-3.5" /> Owner
                </span>
              </li>
              {approved.map((m) =>
                row(
                  m,
                  <Button variant="ghost" size="sm" onClick={() => setStatus(m, 'removed')}>
                    Remove
                  </Button>,
                ),
              )}
            </ul>
            {approved.length === 0 && pending.length === 0 && (
              <p className="py-3 text-sm text-zinc-500">
                Nobody else yet. Tap <b>Invite</b> to send friends the link; they'll show up here to approve.
              </p>
            )}

            {others.length > 0 && (
              <>
                <h3 className="mt-4 text-xs font-semibold tracking-wider text-zinc-500 uppercase">Not in the event</h3>
                <ul className="divide-y divide-zinc-100 dark:divide-zinc-800">
                  {others.map((m) =>
                    row(
                      m,
                      <Button variant="ghost" size="sm" onClick={() => setStatus(m, 'approved')}>
                        Let in
                      </Button>,
                    ),
                  )}
                </ul>
              </>
            )}
          </>
        )}

        {isAdmin && data && !data.error && (
          <section className="mt-6 rounded-2xl border border-rose-200 p-4 dark:border-rose-900">
            {!confirming ? (
              <div className="flex items-center gap-3">
                <p className="flex-1 text-sm text-zinc-600 dark:text-zinc-400">
                  <b className="text-rose-700 dark:text-rose-400">Admin:</b> delete this event, with all its photos and expenses.
                </p>
                <Button size="sm" variant="ghost" className="text-rose-600!" onClick={() => setConfirming(true)}>
                  <Trash /> Delete event
                </Button>
              </div>
            ) : (
              <form onSubmit={deleteEvent}>
                <p className="text-sm text-zinc-700 dark:text-zinc-300">
                  This permanently deletes <b>{eventName}</b> for everyone: every photo, video, receipt, expense and payment.
                  It can't be undone.
                </p>
                <p className="mt-2 text-sm text-zinc-500">
                  Type the event code <b className="font-mono tracking-wider text-zinc-800 dark:text-zinc-200">{code}</b> to confirm:
                </p>
                <div className="mt-2 flex gap-2">
                  <input
                    value={typed}
                    onChange={(e) => setTyped(e.target.value.toUpperCase())}
                    aria-label="Event code"
                    autoCapitalize="characters"
                    autoComplete="off"
                    spellCheck={false}
                    className="h-10 min-w-0 flex-1 rounded-xl bg-zinc-100 px-3 font-mono tracking-widest uppercase outline-none ring-rose-500 focus:ring-2 dark:bg-zinc-800"
                  />
                  <Button
                    variant="primary"
                    className="bg-rose-600! hover:bg-rose-500! dark:text-white!"
                    disabled={deleting || typed.replace(/[^A-Z0-9]/g, '') !== code}
                  >
                    {deleting ? <Spinner /> : <Trash />} Delete
                  </Button>
                </div>
                <button type="button" onClick={() => setConfirming(false)} className="mt-2 text-xs text-zinc-500 underline">
                  Cancel
                </button>
              </form>
            )}
          </section>
        )}
      </div>
    </Modal>
  );
}
