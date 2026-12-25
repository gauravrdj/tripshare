import { useMemo, useState } from 'react';
import { Check, Paperclip, Save, X } from 'lucide-react';
import { Avatar, Button, Modal, Spinner } from './ui.jsx';
import { CATEGORY_META } from './categories.jsx';
import { fileToJpeg } from '../lib/images.js';
import { api, rupees, toRupeeInput } from '../lib/utils.js';

const SPLITS = [
  ['equal', 'Equally'],
  ['exact', 'Exact ₹'],
  ['percent', 'Percent'],
  ['shares', 'Shares'],
];
const field =
  'h-11 w-full min-w-0 rounded-xl bg-zinc-100 px-3 text-base outline-none ring-teal-500 transition placeholder:text-zinc-400 focus:bg-white focus:ring-2 dark:bg-zinc-800 dark:focus:bg-zinc-900';
const today = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
const num = (v) => {
  const n = Number(String(v ?? '').replace(/,/g, ''));
  return Number.isFinite(n) ? n : 0;
};

/** Add (expense = null) or edit an expense. */
export default function ExpenseDialog({ code, people, categories, me, expense, onClose, onSaved }) {
  const editing = Boolean(expense);
  const everyone = people.map((p) => p.phone);
  const [description, setDescription] = useState(expense?.description ?? '');
  const [amount, setAmount] = useState(expense ? toRupeeInput(expense.amountPaise) : '');
  const [paidBy, setPaidBy] = useState(expense?.paidBy ?? (everyone.includes(me) ? me : everyone[0]));
  const [category, setCategory] = useState(expense?.category ?? 'food');
  const [date, setDate] = useState(expense?.date ?? today());
  const [splitType, setSplitType] = useState(expense?.splitType ?? 'equal');
  const input = expense?.splitInput ?? {};
  const [included, setIncluded] = useState(() => new Set(input.people ?? everyone));
  const [values, setValues] = useState(() => ({
    exact: { ...(input.amounts ?? {}) },
    percent: { ...(input.percents ?? {}) },
    shares: { ...(input.shares ?? Object.fromEntries(everyone.map((p) => [p, 1]))) },
  }));
  const [receiptKey, setReceiptKey] = useState(expense?.receiptKey ?? null);
  const [receiptPreview, setReceiptPreview] = useState(expense?.receiptUrl ?? null);
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  // People who left the trip but are part of this expense stay selectable.
  const rows = useMemo(() => {
    const extra = editing
      ? [...new Set([expense.paidBy, ...Object.keys(expense.split)])].filter((p) => !everyone.includes(p))
      : [];
    return [...people, ...extra.map((phone) => ({ phone, name: 'Former member' }))];
  }, [people, editing, expense, everyone]);

  const total = num(amount);
  const setValue = (phone, v) => setValues((s) => ({ ...s, [splitType]: { ...s[splitType], [phone]: v } }));

  // Live summary of the split, so mistakes show before saving.
  const summary = useMemo(() => {
    if (splitType === 'equal') {
      const n = included.size;
      return n ? `${rupees((total * 100) / n)} each · ${n} ${n === 1 ? 'person' : 'people'}` : 'Pick at least one person';
    }
    const sum = Object.values(values[splitType]).reduce((s, v) => s + num(v), 0);
    if (splitType === 'exact') {
      const left = Math.round((total - sum) * 100);
      return left === 0 ? 'Adds up ✓' : left > 0 ? `${rupees(left)} left to assign` : `${rupees(-left)} too much`;
    }
    if (splitType === 'percent') {
      const left = +(100 - sum).toFixed(2);
      return left === 0 ? 'Adds up to 100% ✓' : left > 0 ? `${left}% left` : `${-left}% too much`;
    }
    return sum > 0 ? `${sum} share${sum === 1 ? '' : 's'} in total` : 'Give someone a share';
  }, [splitType, included, values, total]);

  // What each person ends up paying, for the per-row hint.
  function shareOf(phone) {
    if (!total) return null;
    if (splitType === 'equal') return included.has(phone) && included.size ? (total * 100) / included.size : null;
    if (splitType === 'exact') return num(values.exact[phone]) * 100 || null;
    if (splitType === 'percent') return (total * num(values.percent[phone])) || null;
    const sum = Object.values(values.shares).reduce((s, v) => s + num(v), 0);
    return sum ? (total * 100 * num(values.shares[phone])) / sum || null : null;
  }

  async function attach(file) {
    if (!file) return;
    setUploading(true);
    setError('');
    try {
      const jpg = await fileToJpeg(file);
      const { key, url } = await api(`/api/trips/${code}/receipts`, { method: 'POST' });
      const res = await fetch(url, { method: 'PUT', headers: { 'Content-Type': 'image/jpeg' }, body: jpg });
      if (!res.ok) throw new Error('Could not upload the receipt.');
      setReceiptKey(key);
      setReceiptPreview(URL.createObjectURL(jpg));
    } catch (err) {
      setError(err.message || 'Could not read that photo.');
    } finally {
      setUploading(false);
    }
  }

  async function save(e) {
    e.preventDefault();
    setSaving(true);
    setError('');
    const clean = (obj) => Object.fromEntries(Object.entries(obj).filter(([, v]) => num(v) > 0).map(([p, v]) => [p, num(v)]));
    const splitInput =
      splitType === 'equal'
        ? { people: [...included] }
        : { [{ exact: 'amounts', percent: 'percents', shares: 'shares' }[splitType]]: clean(values[splitType]) };
    try {
      const body = { description, amount, paidBy, category, date, splitType, splitInput, receiptKey };
      if (editing) await api(`/api/trips/${code}/expenses/${expense.id}`, { method: 'PUT', body });
      else await api(`/api/trips/${code}/expenses`, { method: 'POST', body });
      onSaved();
    } catch (err) {
      setError(err.message);
      setSaving(false);
    }
  }

  return (
    <Modal open onClose={onClose} labelledBy="expense-title">
      <form onSubmit={save} className="-mx-6 max-h-[85dvh] overflow-y-auto px-6">
        <div className="flex items-center justify-between">
          <h2 id="expense-title" className="text-lg font-semibold">
            {editing ? 'Edit expense' : 'Add an expense'}
          </h2>
          <Button type="button" variant="ghost" size="icon-sm" onClick={onClose} aria-label="Close">
            <X />
          </Button>
        </div>

        <div className="mt-4 grid grid-cols-[1fr_auto] gap-2">
          <input
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="What was it for? e.g. Dinner"
            aria-label="Description"
            maxLength={80}
            required
            autoFocus={!editing}
            className={field}
          />
          <div className="relative w-32">
            <span className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-zinc-400">₹</span>
            <input
              value={amount}
              onChange={(e) => setAmount(e.target.value.replace(/[^\d.,]/g, ''))}
              inputMode="decimal"
              placeholder="0"
              aria-label="Amount"
              required
              className={`${field} pl-7 text-right font-semibold tabular-nums`}
            />
          </div>
        </div>

        {/* Category */}
        <div className="scrollbar-none -mx-6 mt-3 flex gap-1.5 overflow-x-auto px-6">
          {categories.map((c) => {
            const { Icon, label } = CATEGORY_META[c];
            return (
              <button
                key={c}
                type="button"
                onClick={() => setCategory(c)}
                className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-3 py-1.5 text-sm font-medium transition ${
                  category === c
                    ? 'bg-teal-600 text-white dark:bg-teal-500 dark:text-teal-950'
                    : 'bg-zinc-100 text-zinc-700 hover:bg-zinc-200 dark:bg-zinc-800 dark:text-zinc-300'
                }`}
              >
                <Icon className="size-4" /> {label}
              </button>
            );
          })}
        </div>

        <div className="mt-3 grid grid-cols-2 gap-2">
          <label className="block">
            <span className="mb-1 block text-xs font-semibold text-zinc-500">Paid by</span>
            <select value={paidBy} onChange={(e) => setPaidBy(e.target.value)} className={field}>
              {rows.map((p) => (
                <option key={p.phone} value={p.phone}>
                  {p.phone === me ? `You (${p.name})` : p.name}
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className="mb-1 block text-xs font-semibold text-zinc-500">Date</span>
            <input type="date" value={date} onChange={(e) => setDate(e.target.value)} max={today()} className={field} />
          </label>
        </div>

        {/* Split */}
        <div className="mt-4">
          <span className="mb-1 block text-xs font-semibold text-zinc-500">Split</span>
          <div className="grid grid-cols-4 rounded-xl bg-zinc-100 p-1 text-sm font-semibold dark:bg-zinc-800">
            {SPLITS.map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setSplitType(key)}
                className={`rounded-lg py-1.5 transition ${splitType === key ? 'bg-white shadow-sm dark:bg-zinc-900' : 'text-zinc-500'}`}
              >
                {label}
              </button>
            ))}
          </div>

          <ul className="mt-2 divide-y divide-zinc-100 dark:divide-zinc-800">
            {rows.map((p) => {
              const share = shareOf(p.phone);
              return (
                <li key={p.phone} className="flex items-center gap-3 py-2">
                  <Avatar name={p.name} size="sm" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium">{p.phone === me ? 'You' : p.name}</span>
                    {share != null && splitType !== 'exact' && (
                      <span className="block text-xs text-zinc-500 tabular-nums">{rupees(share)}</span>
                    )}
                  </span>
                  {splitType === 'equal' ? (
                    <button
                      type="button"
                      role="checkbox"
                      aria-checked={included.has(p.phone)}
                      aria-label={`Include ${p.name}`}
                      onClick={() =>
                        setIncluded((s) => {
                          const n = new Set(s);
                          n.has(p.phone) ? n.delete(p.phone) : n.add(p.phone);
                          return n;
                        })
                      }
                      className={`flex size-7 items-center justify-center rounded-lg border-2 transition ${
                        included.has(p.phone) ? 'border-teal-600 bg-teal-600 text-white' : 'border-zinc-300 dark:border-zinc-600'
                      }`}
                    >
                      {included.has(p.phone) && <Check className="size-4" strokeWidth={3} />}
                    </button>
                  ) : (
                    <div className="relative w-28">
                      {splitType === 'exact' && (
                        <span className="pointer-events-none absolute inset-y-0 left-2.5 flex items-center text-sm text-zinc-400">₹</span>
                      )}
                      <input
                        value={values[splitType][p.phone] ?? ''}
                        onChange={(e) => setValue(p.phone, e.target.value.replace(/[^\d.]/g, ''))}
                        inputMode="decimal"
                        placeholder="0"
                        aria-label={`${p.name} ${splitType}`}
                        className={`h-9 w-full rounded-lg bg-zinc-100 px-2.5 text-right text-sm tabular-nums outline-none ring-teal-500 focus:ring-2 dark:bg-zinc-800 ${
                          splitType === 'exact' ? 'pl-6' : 'pr-7'
                        }`}
                      />
                      {splitType !== 'exact' && (
                        <span className="pointer-events-none absolute inset-y-0 right-2.5 flex items-center text-xs text-zinc-400">
                          {splitType === 'percent' ? '%' : '×'}
                        </span>
                      )}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
          <p className="mt-1 text-right text-xs font-medium text-zinc-500">{summary}</p>
        </div>

        {/* Receipt */}
        <div className="mt-3 flex items-center gap-3">
          {receiptPreview ? (
            <>
              <img src={receiptPreview} alt="Receipt" className="size-14 rounded-lg object-cover ring-1 ring-zinc-200 dark:ring-zinc-700" />
              <span className="flex-1 text-sm text-zinc-500">Receipt attached</span>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => {
                  setReceiptKey(null);
                  setReceiptPreview(null);
                }}
              >
                Remove
              </Button>
            </>
          ) : (
            <Button as="label" size="sm" disabled={uploading}>
              {uploading ? <Spinner /> : <Paperclip />} {uploading ? 'Uploading…' : 'Attach receipt photo'}
              <input type="file" accept="image/*" hidden onChange={(e) => attach(e.target.files[0])} />
            </Button>
          )}
        </div>

        {error && <p role="alert" className="mt-3 text-sm font-medium text-rose-600 dark:text-rose-400">{error}</p>}

        <Button variant="primary" size="lg" className="sticky bottom-0 mt-5 w-full" disabled={saving || uploading}>
          {saving ? <Spinner /> : <Save />} {editing ? 'Save changes' : 'Add expense'}
        </Button>
      </form>
    </Modal>
  );
}
