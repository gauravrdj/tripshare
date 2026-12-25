import { BedDouble, Car, Receipt, ShoppingBag, Ticket, UtensilsCrossed } from 'lucide-react';

// Full class names so Tailwind keeps them.
export const CATEGORY_META = {
  food: { label: 'Food', Icon: UtensilsCrossed, tint: 'bg-orange-100 text-orange-600 dark:bg-orange-500/15 dark:text-orange-400', bar: 'bg-orange-500' },
  travel: { label: 'Travel', Icon: Car, tint: 'bg-sky-100 text-sky-600 dark:bg-sky-500/15 dark:text-sky-400', bar: 'bg-sky-500' },
  stay: { label: 'Stay', Icon: BedDouble, tint: 'bg-violet-100 text-violet-600 dark:bg-violet-500/15 dark:text-violet-400', bar: 'bg-violet-500' },
  activities: { label: 'Activities', Icon: Ticket, tint: 'bg-emerald-100 text-emerald-600 dark:bg-emerald-500/15 dark:text-emerald-400', bar: 'bg-emerald-500' },
  shopping: { label: 'Shopping', Icon: ShoppingBag, tint: 'bg-rose-100 text-rose-600 dark:bg-rose-500/15 dark:text-rose-400', bar: 'bg-rose-500' },
  other: { label: 'Other', Icon: Receipt, tint: 'bg-zinc-200 text-zinc-600 dark:bg-zinc-700 dark:text-zinc-300', bar: 'bg-zinc-500' },
};

export function CategoryIcon({ category, className = 'size-10' }) {
  const { Icon, tint } = CATEGORY_META[category] ?? CATEGORY_META.other;
  return (
    <span className={`flex shrink-0 items-center justify-center rounded-xl ${tint} ${className}`}>
      <Icon className="size-5" />
    </span>
  );
}
