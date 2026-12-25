import { useState } from 'react';
import { Camera, Eye, EyeOff, LogIn, UserPlus } from 'lucide-react';
import { Button, Spinner } from '../components/ui.jsx';
import { useSession } from '../App.jsx';
import { api, storage } from '../lib/utils.js';

export const inputCls =
  'h-12 w-full min-w-0 rounded-2xl bg-zinc-100 px-4 text-base outline-none ring-teal-500 transition placeholder:text-zinc-400 focus:bg-white focus:ring-2 dark:bg-zinc-800 dark:focus:bg-zinc-900';

export default function Login() {
  const { setUser, navigate } = useSession();
  const next = storage.getNext();
  const invited = next.startsWith('/t/');
  const [mode, setMode] = useState(invited ? 'signup' : 'login');
  const [phone, setPhone] = useState('');
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const signup = mode === 'signup';

  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const { user } = await api(signup ? '/api/auth/signup' : '/api/auth/login', {
        method: 'POST',
        body: signup ? { phone, name, password } : { phone, password },
      });
      storage.clearNext();
      setUser(user);
      navigate(next === '/login' ? '/' : next, { replace: true });
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  }

  return (
    <div className="relative flex min-h-dvh items-center justify-center overflow-hidden p-5">
      <div className="pointer-events-none absolute -top-48 left-1/2 h-[520px] w-[820px] -translate-x-1/2 rounded-full bg-linear-to-br from-teal-300/50 via-sky-300/40 to-violet-300/40 blur-3xl dark:from-teal-500/20 dark:via-sky-500/15 dark:to-violet-500/15" />
      <main className="relative w-full max-w-sm">
        <div className="mb-6 flex flex-col items-center text-center">
          <div className="flex size-14 items-center justify-center rounded-2xl bg-teal-600 text-white shadow-lg shadow-teal-600/30">
            <Camera className="size-7" />
          </div>
          <h1 className="mt-4 text-2xl font-extrabold tracking-tight">Trip Paglus</h1>
          <p className="mt-1 text-sm text-zinc-500 dark:text-zinc-400">
            {invited ? "You've been invited to an event. Log in or create an account to join." : 'Photos and shared expenses for trips, dinners and get-togethers.'}
          </p>
        </div>

        <div className="rounded-3xl bg-white/90 p-5 shadow-xl shadow-zinc-900/5 ring-1 ring-zinc-200/80 backdrop-blur dark:bg-zinc-900/90 dark:ring-zinc-800">
          <div className="mb-5 grid grid-cols-2 rounded-2xl bg-zinc-100 p-1 text-sm font-semibold dark:bg-zinc-800">
            {[
              ['login', 'Log in'],
              ['signup', 'Create account'],
            ].map(([m, label]) => (
              <button
                key={m}
                type="button"
                onClick={() => {
                  setMode(m);
                  setError('');
                }}
                className={`rounded-xl py-2 transition ${mode === m ? 'bg-white shadow-sm dark:bg-zinc-900' : 'text-zinc-500'}`}
              >
                {label}
              </button>
            ))}
          </div>

          <form onSubmit={submit} className="space-y-3">
            <label className="block">
              <span className="mb-1 block text-xs font-semibold text-zinc-500">Mobile number</span>
              <input
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                type="tel"
                inputMode="tel"
                autoComplete="tel"
                placeholder="98765 43210"
                required
                className={inputCls}
              />
            </label>
            {signup && (
              <label className="block">
                <span className="mb-1 block text-xs font-semibold text-zinc-500">Your name</span>
                <input
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  autoComplete="name"
                  placeholder="Shown to your friends"
                  maxLength={40}
                  required
                  className={inputCls}
                />
              </label>
            )}
            <label className="block">
              <span className="mb-1 block text-xs font-semibold text-zinc-500">Password</span>
              <div className="relative">
                <input
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  type={show ? 'text' : 'password'}
                  autoComplete={signup ? 'new-password' : 'current-password'}
                  placeholder={signup ? 'At least 6 characters' : ''}
                  minLength={signup ? 6 : undefined}
                  required
                  className={`${inputCls} pr-12`}
                />
                <button
                  type="button"
                  onClick={() => setShow(!show)}
                  aria-label={show ? 'Hide password' : 'Show password'}
                  className="absolute inset-y-0 right-0 flex w-12 items-center justify-center text-zinc-400"
                >
                  {show ? <EyeOff className="size-5" /> : <Eye className="size-5" />}
                </button>
              </div>
            </label>

            {error && <p role="alert" className="text-sm font-medium text-rose-600 dark:text-rose-400">{error}</p>}

            <Button variant="primary" size="lg" className="w-full" disabled={busy}>
              {busy ? <Spinner /> : signup ? <UserPlus /> : <LogIn />}
              {signup ? 'Create account' : 'Log in'}
            </Button>
          </form>

          {!signup && (
            <p className="mt-4 text-center text-xs text-zinc-500">
              Forgot your password? Ask the app's admin to reset it.
            </p>
          )}
        </div>
      </main>
    </div>
  );
}
