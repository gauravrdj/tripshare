import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { CircleCheck, CircleAlert, LoaderCircle } from 'lucide-react';
import { colorFor, initials } from '../lib/utils.js';

// ---------------------------------------------------------------------------
// Button
// ---------------------------------------------------------------------------

const VARIANTS = {
  primary:
    'bg-teal-600 text-white shadow-sm shadow-teal-700/20 hover:bg-teal-700 active:bg-teal-800 dark:bg-teal-500 dark:text-teal-950 dark:hover:bg-teal-400',
  secondary:
    'bg-white text-zinc-800 ring-1 ring-inset ring-zinc-200 hover:bg-zinc-50 active:bg-zinc-100 dark:bg-zinc-900 dark:text-zinc-100 dark:ring-zinc-800 dark:hover:bg-zinc-800',
  ghost: 'text-zinc-600 hover:bg-zinc-200/60 active:bg-zinc-200 dark:text-zinc-300 dark:hover:bg-zinc-800',
};
const SIZES = {
  lg: 'h-12 px-5 text-base gap-2 rounded-2xl',
  md: 'h-11 px-4 text-sm gap-2 rounded-xl',
  sm: 'h-9 px-3 text-sm gap-1.5 rounded-xl',
  icon: 'size-11 rounded-xl',
  'icon-sm': 'size-9 rounded-xl',
};

export function Button({ as: Comp = 'button', variant = 'secondary', size = 'md', className = '', disabled, ...props }) {
  const disabledCls = disabled ? 'pointer-events-none opacity-50' : '';
  return (
    <Comp
      {...(Comp === 'button' ? { disabled } : { 'aria-disabled': disabled || undefined })}
      className={`inline-flex shrink-0 cursor-pointer select-none items-center justify-center font-semibold whitespace-nowrap transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-500 [&_svg]:size-[1.15em] ${VARIANTS[variant]} ${SIZES[size]} ${disabledCls} ${className}`}
      {...props}
    />
  );
}

export const Spinner = ({ className = 'size-4' }) => <LoaderCircle className={`animate-spin ${className}`} />;

// ---------------------------------------------------------------------------
// Avatar: coloured initials
// ---------------------------------------------------------------------------

const AVATAR_SIZES = {
  xs: 'size-4 text-[7px]',
  sm: 'size-6 text-[10px]',
  md: 'size-9 text-xs',
  lg: 'size-12 text-base',
};

export function Avatar({ name, size = 'md', className = '' }) {
  return (
    <span
      aria-hidden="true"
      className={`inline-flex shrink-0 items-center justify-center rounded-full font-bold text-white ${colorFor(name)} ${AVATAR_SIZES[size]} ${className}`}
    >
      {initials(name)}
    </span>
  );
}

// ---------------------------------------------------------------------------
// Modal: bottom sheet on phones, centred card on larger screens
// ---------------------------------------------------------------------------

export function Modal({ open, onClose, children, labelledBy }) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation(); // don't also close a lightbox underneath
      onClose?.();
    };
    addEventListener('keydown', onKey, true);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      removeEventListener('keydown', onKey, true);
      document.body.style.overflow = prevOverflow;
    };
  }, [open, onClose]);

  if (!open) return null;
  return createPortal(
    <div className="fixed inset-0 z-70 flex items-end justify-center sm:items-center sm:p-4">
      <div className="absolute inset-0 animate-fade-in bg-zinc-950/50 backdrop-blur-sm" onClick={onClose} />
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={labelledBy}
        className="relative w-full animate-slide-up rounded-t-3xl bg-white px-6 pt-6 pb-[max(1.5rem,env(safe-area-inset-bottom))] shadow-2xl sm:max-w-md sm:rounded-3xl dark:bg-zinc-900"
      >
        <div className="mx-auto -mt-2 mb-4 h-1 w-10 rounded-full bg-zinc-200 sm:hidden dark:bg-zinc-700" />
        {children}
      </div>
    </div>,
    document.body,
  );
}

// ---------------------------------------------------------------------------
// Progress card (uploads / downloads)
// ---------------------------------------------------------------------------

/** percent = null shows a "working on it" bar with no number. */
export function ProgressCard({ icon: Icon, title, subtitle, percent }) {
  const known = percent != null;
  return (
    <div className="pointer-events-auto w-full max-w-md animate-slide-up rounded-2xl bg-white p-4 shadow-xl ring-1 ring-zinc-200 dark:bg-zinc-900 dark:ring-zinc-800">
      <div className="flex items-center gap-3">
        <div className="flex size-10 items-center justify-center rounded-xl bg-teal-50 text-teal-600 dark:bg-teal-500/10 dark:text-teal-400">
          <Icon className="size-5" />
        </div>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold">{title}</p>
          {subtitle && <p className="text-xs text-zinc-500 dark:text-zinc-400">{subtitle}</p>}
        </div>
        {known ? (
          <span className="text-sm font-semibold tabular-nums text-teal-600 dark:text-teal-400">{percent}%</span>
        ) : (
          <Spinner className="size-5 text-teal-600 dark:text-teal-400" />
        )}
      </div>
      <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-zinc-100 dark:bg-zinc-800">
        {known ? (
          <div
            className="h-full rounded-full bg-linear-to-r from-teal-500 to-sky-500 transition-[width] duration-300"
            style={{ width: `${percent}%` }}
          />
        ) : (
          <div className="h-full w-1/3 animate-indeterminate rounded-full bg-linear-to-r from-teal-500 to-sky-500" />
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Toasts
// ---------------------------------------------------------------------------

const ToastContext = createContext(() => {});
export const useToast = () => useContext(ToastContext);

export function ToastProvider({ children }) {
  const [toasts, setToasts] = useState([]);

  const show = useCallback((message, { tone = 'default', duration = 3500 } = {}) => {
    const id = crypto.randomUUID();
    setToasts((t) => [...t.slice(-2), { id, message, tone }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), duration);
  }, []);

  return (
    <ToastContext.Provider value={show}>
      {children}
      {createPortal(
        <div
          aria-live="polite"
          className="pointer-events-none fixed inset-x-0 top-[max(1rem,env(safe-area-inset-top))] z-80 flex flex-col items-center gap-2 px-4"
        >
          {toasts.map((t) => (
            <div
              key={t.id}
              className="pointer-events-auto flex max-w-md animate-slide-up items-center gap-2.5 rounded-2xl bg-zinc-900 px-4 py-3 text-sm font-medium text-white shadow-xl dark:bg-white dark:text-zinc-900"
            >
              {t.tone === 'success' && <CircleCheck className="size-5 shrink-0 text-emerald-400 dark:text-emerald-600" />}
              {t.tone === 'error' && <CircleAlert className="size-5 shrink-0 text-rose-400 dark:text-rose-600" />}
              <span>{t.message}</span>
            </div>
          ))}
        </div>,
        document.body,
      )}
    </ToastContext.Provider>
  );
}
