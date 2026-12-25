import { useState } from 'react';
import { ArrowLeft, IndianRupee, KeyRound, LogOut, Save, ShieldCheck } from 'lucide-react';
import { Avatar, Button, Spinner, useToast } from '../components/ui.jsx';
import { useSession } from '../App.jsx';
import { api, prettyPhone } from '../lib/utils.js';
import { inputCls } from './Login.jsx';

export default function Profile({ navigate }) {
  const { user, setUser } = useSession();
  const toast = useToast();
  const [name, setName] = useState(user.name);
  const [upiId, setUpiId] = useState(user.upiId);
  const [saving, setSaving] = useState(false);
  const [pw, setPw] = useState({ current: '', next: '' });
  const [pwBusy, setPwBusy] = useState(false);

  async function save(e) {
    e.preventDefault();
    setSaving(true);
    try {
      const d = await api('/api/me', { method: 'POST', body: { name, upiId } });
      setUser(d.user);
      toast('Saved', { tone: 'success' });
    } catch (err) {
      toast(err.message, { tone: 'error' });
    } finally {
      setSaving(false);
    }
  }

  async function changePassword(e) {
    e.preventDefault();
    setPwBusy(true);
    try {
      await api('/api/me/password', { method: 'POST', body: pw });
      setPw({ current: '', next: '' });
      toast('Password changed. Your other devices have been logged out.', { tone: 'success' });
    } catch (err) {
      toast(err.message, { tone: 'error' });
    } finally {
      setPwBusy(false);
    }
  }

  async function logout() {
    await api('/api/auth/logout', { method: 'POST' }).catch(() => {});
    setUser(null);
    navigate('/', { replace: true });
  }

  const card = 'rounded-3xl bg-white p-5 ring-1 ring-zinc-200 dark:bg-zinc-900 dark:ring-zinc-800';

  return (
    <div className="min-h-dvh pb-16">
      <header className="sticky top-0 z-30 border-b border-zinc-200/70 bg-zinc-50/80 backdrop-blur-xl dark:border-zinc-800/70 dark:bg-zinc-950/80">
        <div className="mx-auto flex max-w-lg items-center gap-2 px-3 pt-[max(0.5rem,env(safe-area-inset-top))] pb-2">
          <Button variant="ghost" size="icon" onClick={() => navigate('/')} aria-label="Home">
            <ArrowLeft className="size-5!" />
          </Button>
          <h1 className="text-lg font-bold">Your profile</h1>
        </div>
      </header>

      <main className="mx-auto max-w-lg space-y-4 px-4 pt-5">
        <div className="flex items-center gap-4">
          <Avatar name={user.name} size="lg" />
          <div>
            <p className="text-lg font-bold">{user.name}</p>
            <p className="text-sm text-zinc-500">{prettyPhone(user.phone)}</p>
            {user.admin && (
              <p className="mt-1 inline-flex items-center gap-1 text-xs font-semibold text-teal-600 dark:text-teal-400">
                <ShieldCheck className="size-3.5" /> Admin
              </p>
            )}
          </div>
        </div>

        <form onSubmit={save} className={card}>
          <label className="block">
            <span className="mb-1 block text-xs font-semibold text-zinc-500">Name</span>
            <input value={name} onChange={(e) => setName(e.target.value)} maxLength={40} required className={inputCls} />
          </label>
          <label className="mt-3 block">
            <span className="mb-1 flex items-center gap-1 text-xs font-semibold text-zinc-500">
              <IndianRupee className="size-3.5" /> UPI ID (optional)
            </span>
            <input
              value={upiId}
              onChange={(e) => setUpiId(e.target.value)}
              placeholder="yourname@okaxis"
              autoCapitalize="none"
              spellCheck={false}
              className={inputCls}
            />
            <span className="mt-1.5 block text-xs text-zinc-500">
              Friends in your events see it, and can pay what they owe you in one tap with GPay, PhonePe or Paytm.
            </span>
          </label>
          <Button variant="primary" className="mt-4" disabled={saving}>
            {saving ? <Spinner /> : <Save />} Save
          </Button>
        </form>

        <form onSubmit={changePassword} className={card}>
          <h2 className="mb-3 flex items-center gap-2 font-semibold">
            <KeyRound className="size-4" /> Change password
          </h2>
          <input
            type="password"
            value={pw.current}
            onChange={(e) => setPw({ ...pw, current: e.target.value })}
            placeholder="Current password"
            autoComplete="current-password"
            required
            className={inputCls}
          />
          <input
            type="password"
            value={pw.next}
            onChange={(e) => setPw({ ...pw, next: e.target.value })}
            placeholder="New password (6+ characters)"
            autoComplete="new-password"
            minLength={6}
            required
            className={`${inputCls} mt-2`}
          />
          <Button className="mt-4" disabled={pwBusy}>
            {pwBusy ? <Spinner /> : <KeyRound />} Change password
          </Button>
        </form>

        <Button variant="ghost" className="w-full text-rose-600!" onClick={logout}>
          <LogOut /> Log out
        </Button>
      </main>
    </div>
  );
}
