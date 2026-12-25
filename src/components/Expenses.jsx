import { useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowRight, ChartPie, HandCoins, Pencil, Plus, Receipt, Scale, Trash, UserCheck, X } from 'lucide-react';
import { Avatar, Button, Modal, Spinner, useToast } from './ui.jsx';
import ExpenseDialog from './ExpenseDialog.jsx';
import PayDialog from './PayDialog.jsx';
import { CATEGORY_META, CategoryIcon } from './categories.jsx';
import { api, rupees } from '../lib/utils.js';

const REFRESH_MS = 20_000;
const fmtDate = (iso) =>
  new Date(`${iso}T00:00:00`).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });

export default function Expenses({ code, tripName }) {
  const toast = useToast();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState(null); // null | 'new' | expense
  const [viewing, setViewing] = useState(null); // expense
  const [paying, setPaying] = useState(null); // { from, to, amountPaise }

  const load = useCallback(
    () =>
      api(`/api/trips/${code}/expenses`)
        .then((d) => {
          setData(d);
          setError('');
        })
        .catch((err) => setError(err.message)),
    [code],
  );

  useEffect(() => {
    load();
    const t = setInterval(() => !document.hidden && load(), REFRESH_MS);
    return () => clearInterval(t);
  }, [load]);

  const person = useCallback(
    (phone) => data?.people.find((p) => p.phone === phone) ?? { phone, name: data?.names[phone] ?? 'Former member', upiId: '' },
    [data],
  );
  const nameOf = (phone) => (phone === data?.me ? 'You' : person(phone).name);

  const grouped = useMemo(() => {
    const groups = [];
    for (const e of data?.expenses ?? []) {
      const last = groups[groups.length - 1];
      if (last?.date === e.date) last.items.push(e);
      else groups.push({ date: e.date, items: [e] });
    }
    return groups;
  }, [data]);

  if (!data) {
    return (
      <div className="flex justify-center py-20">
        {error ? <p className="text-sm text-rose-600">{error}</p> : <Spinner className="size-6" />}
      </div>
    );
  }

  const me = data.me;
  const myBalance = data.balances[me] ?? 0;
  const inSplit = data.people.some((p) => p.phone === me);
  const mySuggestions = data.suggestions.filter((s) => s.from === me || s.to === me);
  const otherSuggestions = data.suggestions.filter((s) => s.from !== me && s.to !== me);
  const maxCategory = Math.max(1, ...Object.values(data.byCategory));

  async function joinSplit() {
    try {
      await api(`/api/trips/${code}/join`, { method: 'POST' });
      load();
    } catch (err) {
      toast(err.message, { tone: 'error' });
    }
  }

  async function deleteExpense(e) {
    if (!confirm(`Delete "${e.description}"?`)) return;
    try {
      await api(`/api/trips/${code}/expenses/${e.id}`, { method: 'DELETE' });
      setViewing(null);
      toast('Expense deleted');
      load();
    } catch (err) {
      toast(err.message, { tone: 'error' });
    }
  }

  async function deletePayment(p) {
    if (!confirm(`Remove this ${rupees(p.amountPaise)} payment?`)) return;
    try {
      await api(`/api/trips/${code}/payments/${p.id}`, { method: 'DELETE' });
      load();
    } catch (err) {
      toast(err.message, { tone: 'error' });
    }
  }

  const canEdit = (e) => data.canManage || e.createdBy === me || e.paidBy === me;
  const canDeletePayment = (p) => data.canManage || [p.createdBy, p.from, p.to].includes(me);
  const section = 'mt-6 rounded-3xl bg-white p-4 ring-1 ring-zinc-200 sm:p-5 dark:bg-zinc-900 dark:ring-zinc-800';
  const heading = 'mb-3 flex items-center gap-2 text-sm font-semibold tracking-wider text-zinc-500 uppercase';

  const suggestionRow = (s, i) => {
    const mine = s.from === me || s.to === me || data.canManage;
    return (
      <li key={i} className="flex items-center gap-2 py-2.5">
        <Avatar name={person(s.from).name} size="sm" />
        <span className="min-w-0 flex-1 text-sm">
          <b>{nameOf(s.from)}</b> {s.from === me ? 'pay' : 'pays'} <b>{nameOf(s.to)}</b>
        </span>
        <span className="font-semibold tabular-nums">{rupees(s.amountPaise)}</span>
        {mine && (
          <Button
            size="sm"
            variant={s.from === me ? 'primary' : 'secondary'}
            onClick={() => setPaying({ from: person(s.from), to: person(s.to), amountPaise: s.amountPaise })}
          >
            {s.from === me ? 'Pay' : s.to === me ? 'Received' : 'Record'}
          </Button>
        )}
      </li>
    );
  };

  return (
    <main className="mx-auto max-w-3xl px-3 pb-24 sm:px-6">
      {/* Summary */}
      <section className="mt-4 rounded-3xl bg-linear-to-br from-teal-600 to-sky-600 p-5 text-white shadow-lg shadow-teal-700/20">
        <p className="text-sm text-teal-50">
          {!inSplit ? "You're not part of this event's split" : myBalance > 0 ? 'You are owed' : myBalance < 0 ? 'You owe' : 'Your balance'}
        </p>
        <p className="mt-1 text-4xl font-extrabold tabular-nums">
          {inSplit ? (myBalance === 0 ? 'Settled up ✓' : rupees(Math.abs(myBalance))) : '—'}
        </p>
        <p className="mt-2 text-sm text-teal-50">
          Trip total {rupees(data.totalPaise)} · {data.expenses.length} {data.expenses.length === 1 ? 'expense' : 'expenses'}
        </p>
        <div className="mt-4 flex gap-2">
          {inSplit ? (
            <Button className="flex-1 bg-white! text-teal-700! ring-0!" onClick={() => setEditing('new')}>
              <Plus /> Add expense
            </Button>
          ) : (
            <Button className="flex-1 bg-white! text-teal-700! ring-0!" onClick={joinSplit}>
              <UserCheck /> Join the split
            </Button>
          )}
        </div>
      </section>

      {/* Settle up */}
      {data.suggestions.length > 0 && (
        <section className={section}>
          <h2 className={heading}>
            <HandCoins className="size-4" /> Settle up
          </h2>
          <p className="-mt-1 mb-2 text-xs text-zinc-500">The fewest payments that square everyone up.</p>
          <ul className="divide-y divide-zinc-100 dark:divide-zinc-800">
            {mySuggestions.map(suggestionRow)}
            {otherSuggestions.map(suggestionRow)}
          </ul>
        </section>
      )}

      {/* Balances */}
      {data.people.length > 0 && data.expenses.length > 0 && (
        <section className={section}>
          <h2 className={heading}>
            <Scale className="size-4" /> Balances
          </h2>
          <ul className="space-y-2">
            {Object.entries(data.balances)
              .sort((a, b) => b[1] - a[1])
              .map(([phone, v]) => (
                <li key={phone} className="flex items-center gap-3 text-sm">
                  <Avatar name={person(phone).name} size="sm" />
                  <span className="flex-1 truncate">{nameOf(phone)}</span>
                  <span
                    className={`font-semibold tabular-nums ${
                      v > 0 ? 'text-emerald-600 dark:text-emerald-400' : v < 0 ? 'text-rose-600 dark:text-rose-400' : 'text-zinc-400'
                    }`}
                  >
                    {v > 0 ? `gets back ${rupees(v)}` : v < 0 ? `owes ${rupees(-v)}` : 'settled'}
                  </span>
                </li>
              ))}
          </ul>
        </section>
      )}

      {/* Spending by category */}
      {data.totalPaise > 0 && (
        <section className={section}>
          <h2 className={heading}>
            <ChartPie className="size-4" /> Spending by category
          </h2>
          <ul className="space-y-2.5">
            {Object.entries(data.byCategory)
              .sort((a, b) => b[1] - a[1])
              .map(([c, v]) => {
                const meta = CATEGORY_META[c] ?? CATEGORY_META.other;
                return (
                  <li key={c} className="text-sm">
                    <div className="flex items-center justify-between">
                      <span className="flex items-center gap-2">
                        <meta.Icon className="size-4 text-zinc-500" /> {meta.label}
                      </span>
                      <span className="font-semibold tabular-nums">
                        {rupees(v)} <span className="text-xs font-normal text-zinc-500">{Math.round((v / data.totalPaise) * 100)}%</span>
                      </span>
                    </div>
                    <div className="mt-1 h-2 overflow-hidden rounded-full bg-zinc-100 dark:bg-zinc-800">
                      <div className={`h-full rounded-full ${meta.bar}`} style={{ width: `${(v / maxCategory) * 100}%` }} />
                    </div>
                  </li>
                );
              })}
          </ul>
        </section>
      )}

      {/* Expense list */}
      <section className="mt-6">
        <h2 className={`${heading} px-1`}>
          <Receipt className="size-4" /> Expenses
        </h2>
        {data.expenses.length === 0 ? (
          <div className="rounded-3xl border border-dashed border-zinc-300 p-8 text-center text-sm text-zinc-500 dark:border-zinc-700">
            No expenses yet. Add the first one: who paid, how much, and who it's split between.
          </div>
        ) : (
          grouped.map((g) => (
            <div key={g.date} className="mb-4">
              <p className="mb-1.5 px-1 text-xs font-semibold text-zinc-500">{fmtDate(g.date)}</p>
              <ul className="divide-y divide-zinc-100 overflow-hidden rounded-3xl bg-white ring-1 ring-zinc-200 dark:divide-zinc-800 dark:bg-zinc-900 dark:ring-zinc-800">
                {g.items.map((e) => {
                  const myShare = e.split[me] ?? 0;
                  const mine = e.paidBy === me ? e.amountPaise - myShare : -myShare;
                  return (
                    <li key={e.id}>
                      <button onClick={() => setViewing(e)} className="flex w-full items-center gap-3 px-4 py-3 text-left transition hover:bg-zinc-50 dark:hover:bg-zinc-800/60">
                        <CategoryIcon category={e.category} />
                        <span className="min-w-0 flex-1">
                          <span className="flex items-center gap-1.5 truncate font-semibold">
                            {e.description}
                            {e.receiptKey && <Receipt className="size-3.5 shrink-0 text-zinc-400" />}
                          </span>
                          <span className="block text-xs text-zinc-500">
                            {nameOf(e.paidBy)} paid {rupees(e.amountPaise)}
                          </span>
                        </span>
                        <span className="text-right text-xs">
                          {mine > 0 ? (
                            <span className="text-emerald-600 dark:text-emerald-400">
                              you lent
                              <br />
                              <b className="text-sm tabular-nums">{rupees(mine)}</b>
                            </span>
                          ) : mine < 0 ? (
                            <span className="text-rose-600 dark:text-rose-400">
                              you owe
                              <br />
                              <b className="text-sm tabular-nums">{rupees(-mine)}</b>
                            </span>
                          ) : (
                            <span className="text-zinc-400">not involved</span>
                          )}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))
        )}
      </section>

      {/* Payments */}
      {data.payments.length > 0 && (
        <section className={section}>
          <h2 className={heading}>
            <HandCoins className="size-4" /> Payments
          </h2>
          <ul className="divide-y divide-zinc-100 dark:divide-zinc-800">
            {data.payments.map((p) => (
              <li key={p.id} className="flex items-center gap-2 py-2.5 text-sm">
                <span className="min-w-0 flex-1">
                  <b>{nameOf(p.from)}</b> <ArrowRight className="inline size-3.5 text-zinc-400" /> <b>{nameOf(p.to)}</b>
                  <span className="block text-xs text-zinc-500">
                    {p.method === 'upi' ? 'UPI' : p.method === 'cash' ? 'Cash' : 'Other'} ·{' '}
                    {new Date(p.createdAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}
                  </span>
                </span>
                <span className="font-semibold tabular-nums text-emerald-600 dark:text-emerald-400">{rupees(p.amountPaise)}</span>
                {canDeletePayment(p) && (
                  <Button variant="ghost" size="icon-sm" aria-label="Remove payment" onClick={() => deletePayment(p)}>
                    <X />
                  </Button>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* Floating add button on phones once you've scrolled past the summary */}
      {inSplit && (
        <Button
          variant="primary"
          size="icon"
          aria-label="Add expense"
          onClick={() => setEditing('new')}
          className="fixed right-5 bottom-[max(1.25rem,env(safe-area-inset-bottom))] z-30 size-14! rounded-full! shadow-xl sm:hidden"
        >
          <Plus className="size-6!" />
        </Button>
      )}

      {editing && (
        <ExpenseDialog
          code={code}
          people={data.people}
          categories={data.categories}
          me={me}
          expense={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            setViewing(null);
            toast(editing === 'new' ? 'Expense added' : 'Saved', { tone: 'success' });
            load();
          }}
        />
      )}
      {viewing && !editing && (
        <ExpenseDetail
          e={viewing}
          nameOf={nameOf}
          personName={(p) => person(p).name}
          canEdit={canEdit(viewing)}
          onEdit={() => setEditing(viewing)}
          onDelete={() => deleteExpense(viewing)}
          onClose={() => setViewing(null)}
        />
      )}
      {paying && (
        <PayDialog
          code={code}
          tripName={tripName}
          me={me}
          {...paying}
          onClose={() => setPaying(null)}
          onSaved={() => {
            setPaying(null);
            toast('Payment recorded', { tone: 'success' });
            load();
          }}
        />
      )}
    </main>
  );
}

function ExpenseDetail({ e, nameOf, personName, canEdit, onEdit, onDelete, onClose }) {
  const splitLabel = { equal: 'split equally', exact: 'split by exact amounts', percent: 'split by percent', shares: 'split by shares' }[e.splitType];
  return (
    <Modal open onClose={onClose} labelledBy="detail-title">
      <div className="-mx-6 max-h-[85dvh] overflow-y-auto px-6">
        <div className="flex items-start gap-3">
          <CategoryIcon category={e.category} className="size-12" />
          <div className="min-w-0 flex-1">
            <h2 id="detail-title" className="text-lg font-semibold">
              {e.description}
            </h2>
            <p className="text-sm text-zinc-500">
              {fmtDate(e.date)} · {(CATEGORY_META[e.category] ?? CATEGORY_META.other).label}
            </p>
          </div>
          <Button variant="ghost" size="icon-sm" onClick={onClose} aria-label="Close">
            <X />
          </Button>
        </div>

        <p className="mt-4 text-3xl font-extrabold tabular-nums">{rupees(e.amountPaise)}</p>
        <p className="text-sm text-zinc-500">
          Paid by <b className="text-zinc-800 dark:text-zinc-200">{nameOf(e.paidBy)}</b>, {splitLabel}
        </p>

        <ul className="mt-4 divide-y divide-zinc-100 dark:divide-zinc-800">
          {Object.entries(e.split)
            .sort((a, b) => b[1] - a[1])
            .map(([phone, v]) => (
              <li key={phone} className="flex items-center gap-3 py-2 text-sm">
                <Avatar name={personName(phone)} size="sm" />
                <span className="flex-1">{nameOf(phone)}</span>
                <span className="font-semibold tabular-nums">{rupees(v)}</span>
              </li>
            ))}
        </ul>

        {e.receiptUrl && (
          <a href={e.receiptUrl} target="_blank" rel="noreferrer" className="mt-4 block">
            <img src={e.receiptUrl} alt="Receipt" className="max-h-72 w-full rounded-2xl bg-zinc-100 object-contain dark:bg-zinc-800" />
            <span className="mt-1 block text-center text-xs text-zinc-500">Tap to open the full receipt</span>
          </a>
        )}

        {canEdit && (
          <div className="mt-5 flex gap-2">
            <Button className="flex-1" onClick={onEdit}>
              <Pencil /> Edit
            </Button>
            <Button variant="ghost" className="text-rose-600!" onClick={onDelete}>
              <Trash /> Delete
            </Button>
          </div>
        )}
      </div>
    </Modal>
  );
}
