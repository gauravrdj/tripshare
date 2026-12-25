// Splitwise-style expenses. All money is whole paise (₹1 = 100) so sums are exact.

export const CATEGORIES = ['food', 'travel', 'stay', 'activities', 'shopping', 'other'];
export const SPLIT_TYPES = ['equal', 'exact', 'percent', 'shares'];
const MAX_PAISE = 100_000_000_00; // ₹1 crore

const fail = (message) => Object.assign(new Error(message), { status: 400 });

/** "1,234.50" / 1234.5 → 123450 paise. */
export function toPaise(value) {
  const n = typeof value === 'number' ? value : Number(String(value ?? '').replace(/[,\s₹]/g, ''));
  if (!Number.isFinite(n)) return null;
  const paise = Math.round(n * 100);
  return paise > 0 && paise <= MAX_PAISE ? paise : null;
}

// Hand out `total` in whole paise in proportion to weights; leftover paise go
// to the largest fractional parts (then by order), so the parts always add up.
function proportional(total, weights) {
  const sum = weights.reduce((s, [, w]) => s + w, 0);
  const parts = weights.map(([who, w]) => {
    const exact = (total * w) / sum;
    return { who, paise: Math.floor(exact), frac: exact - Math.floor(exact) };
  });
  let left = total - parts.reduce((s, p) => s + p.paise, 0);
  [...parts].sort((a, b) => b.frac - a.frac).forEach((p) => {
    if (left > 0) {
      p.paise++;
      left--;
    }
  });
  return Object.fromEntries(parts.filter((p) => p.paise > 0).map((p) => [p.who, p.paise]));
}

/**
 * Work out who owes what for one expense.
 *   type equal:   input.people = [phone, ...]
 *   type exact:   input.amounts = { phone: rupees }
 *   type percent: input.percents = { phone: number }  (adds up to 100)
 *   type shares:  input.shares = { phone: number }
 * allowed: phones that may take part. Returns { phone: paise }.
 */
export function computeSplit(amount, type, input, allowed) {
  const check = (phones) => {
    if (phones.length === 0) throw fail('Pick at least one person to split with.');
    for (const p of phones) if (!allowed.has(p)) throw fail('Everyone in the split must be in this event.');
  };

  if (type === 'equal') {
    const people = [...new Set(input?.people ?? [])];
    check(people);
    return proportional(amount, people.map((p) => [p, 1]));
  }

  const values = Object.entries(input?.[{ exact: 'amounts', percent: 'percents', shares: 'shares' }[type]] ?? {})
    .map(([p, v]) => [p, Number(v)])
    .filter(([, v]) => v !== 0);
  check(values.map(([p]) => p));
  if (values.some(([, v]) => !Number.isFinite(v) || v < 0)) throw fail('Amounts in the split cannot be negative.');

  if (type === 'exact') {
    const split = Object.fromEntries(values.map(([p, v]) => [p, Math.round(v * 100)]));
    const sum = Object.values(split).reduce((s, v) => s + v, 0);
    if (sum !== amount) {
      throw fail(`The split adds up to ₹${(sum / 100).toFixed(2)}, but the expense is ₹${(amount / 100).toFixed(2)}.`);
    }
    return Object.fromEntries(Object.entries(split).filter(([, v]) => v > 0));
  }
  if (type === 'percent') {
    const total = values.reduce((s, [, v]) => s + v, 0);
    if (Math.abs(total - 100) > 0.01) throw fail(`Percentages add up to ${+total.toFixed(2)}%, not 100%.`);
    return proportional(amount, values);
  }
  if (type === 'shares') return proportional(amount, values);
  throw fail('Unknown split type.');
}

/**
 * Net balance per person: positive = others owe them, negative = they owe.
 * Paying for an expense adds to your balance; your share of it subtracts.
 * A payment from A to B moves A up and B down.
 */
export function balances(expenses, payments) {
  const net = {};
  const add = (p, v) => (net[p] = (net[p] ?? 0) + v);
  for (const e of expenses) {
    add(e.paidBy, e.amountPaise);
    for (const [p, v] of Object.entries(e.split)) add(p, -v);
  }
  for (const pay of payments) {
    add(pay.from, pay.amountPaise);
    add(pay.to, -pay.amountPaise);
  }
  return net;
}

/** The fewest payments that settle everyone: biggest debtor pays biggest creditor, repeat. */
export function settleUp(net) {
  const owe = Object.entries(net).filter(([, v]) => v < 0).map(([p, v]) => ({ p, v: -v }));
  const owed = Object.entries(net).filter(([, v]) => v > 0).map(([p, v]) => ({ p, v }));
  const out = [];
  while (owe.length && owed.length) {
    owe.sort((a, b) => b.v - a.v);
    owed.sort((a, b) => b.v - a.v);
    const d = owe[0];
    const c = owed[0];
    const amt = Math.min(d.v, c.v);
    out.push({ from: d.p, to: c.p, amountPaise: amt });
    d.v -= amt;
    c.v -= amt;
    if (d.v === 0) owe.shift();
    if (c.v === 0) owed.shift();
  }
  return out;
}

export const publicExpense = (e) => ({
  id: e.id,
  description: e.description,
  amountPaise: e.amountPaise,
  paidBy: e.paidBy,
  splitType: e.splitType,
  splitInput: e.splitInput,
  split: e.split,
  category: e.category,
  date: e.date,
  receiptKey: e.receiptKey ?? null,
  createdBy: e.createdBy,
  createdAt: e.createdAt,
  updatedAt: e.updatedAt ?? null,
});

export const publicPayment = (p) => ({
  id: p.id,
  from: p.from,
  to: p.to,
  amountPaise: p.amountPaise,
  method: p.method,
  note: p.note ?? '',
  createdBy: p.createdBy,
  createdAt: p.createdAt,
});
