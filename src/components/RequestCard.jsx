import { Check, X } from 'lucide-react';
import { Avatar, Button, Spinner } from './ui.jsx';
import { prettyPhone, timeAgo } from '../lib/utils.js';

const BADGES = {
  pending: 'bg-amber-100 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300',
  approved: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300',
  declined: 'bg-zinc-200 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300',
  removed: 'bg-zinc-200 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300',
};

export function StatusBadge({ status }) {
  return (
    <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold capitalize ${BADGES[status] ?? BADGES.declined}`}>
      {status}
    </span>
  );
}

/** A request to create an event, with Approve / Decline when it's pending. */
export default function RequestCard({ request: r, busy, onDecide }) {
  return (
    <div className="flex items-start gap-3 rounded-2xl bg-white p-4 ring-1 ring-zinc-200 dark:bg-zinc-900 dark:ring-zinc-800">
      <Avatar name={r.name} size="md" />
      <div className="min-w-0 flex-1">
        <p className="text-sm">
          <span className="font-semibold">{r.name}</span>
          {r.phone && <span className="text-zinc-500"> · {prettyPhone(r.phone)}</span>} wants to start
        </p>
        <p className="truncate text-base font-bold">{r.tripName}</p>
        <div className="mt-1 flex items-center gap-2 text-xs text-zinc-500">
          <StatusBadge status={r.status} />
          <span>{timeAgo(r.createdAt)}</span>
          {r.tripCode && <span className="font-mono tracking-wider">{r.tripCode}</span>}
        </div>
        {r.status === 'pending' && onDecide && (
          <div className="mt-3 flex gap-2">
            <Button variant="primary" size="sm" disabled={busy} onClick={() => onDecide(r, true)}>
              {busy ? <Spinner /> : <Check />} Approve
            </Button>
            <Button size="sm" disabled={busy} onClick={() => onDecide(r, false)}>
              <X /> Decline
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}
