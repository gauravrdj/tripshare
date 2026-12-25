import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { ArrowRight, Banknote, CircleCheck, Copy, QrCode, Smartphone, X } from 'lucide-react';
import { Avatar, Button, Modal, Spinner, useToast } from './ui.jsx';
import { api, isTouch, rupees, toRupeeInput, upiAppLinks, upiLink } from '../lib/utils.js';

/**
 * Settle a debt: pay through any UPI app (link on phones, QR code on laptops),
 * then record it so the balances update. from/to are people { phone, name, upiId }.
 */
export default function PayDialog({ code, tripName, from, to, amountPaise, me, onClose, onSaved }) {
  const [amount, setAmount] = useState(toRupeeInput(amountPaise));
  const [method, setMethod] = useState(to.upiId ? 'upi' : 'cash');
  const [qr, setQr] = useState(null);
  const [showQr, setShowQr] = useState(!isTouch);
  const toast = useToast();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const iPay = from.phone === me;
  const paise = Math.round(Number(amount) * 100) || 0;
  const details = { upiId: to.upiId, name: to.name, paise, note: `Trip Paglus ${tripName}` };
  const link = to.upiId && paise > 0 ? upiLink(details) : null;
  const apps = link ? upiAppLinks(details) : [];

  async function copyUpi() {
    try {
      await navigator.clipboard.writeText(to.upiId);
      toast(`UPI ID copied. Pay ${rupees(paise)} in any UPI app.`, { tone: 'success' });
    } catch {
      prompt('Copy this UPI ID:', to.upiId);
    }
  }

  useEffect(() => {
    if (!link || !iPay) return setQr(null);
    QRCode.toDataURL(link, { margin: 1, width: 220 }).then(setQr).catch(() => setQr(null));
  }, [link, iPay]);

  async function record() {
    setSaving(true);
    setError('');
    try {
      await api(`/api/trips/${code}/payments`, {
        method: 'POST',
        body: { from: from.phone, to: to.phone, amount, method },
      });
      onSaved();
    } catch (err) {
      setError(err.message);
      setSaving(false);
    }
  }

  return (
    <Modal open onClose={onClose} labelledBy="pay-title">
      <div className="flex items-center justify-between">
        <h2 id="pay-title" className="text-lg font-semibold">
          {iPay ? `Pay ${to.name}` : to.phone === me ? `Payment from ${from.name}` : 'Record a payment'}
        </h2>
        <Button variant="ghost" size="icon-sm" onClick={onClose} aria-label="Close">
          <X />
        </Button>
      </div>

      <div className="mt-4 flex items-center justify-center gap-3">
        <div className="flex flex-col items-center gap-1 text-xs">
          <Avatar name={from.name} size="lg" />
          {from.phone === me ? 'You' : from.name}
        </div>
        <ArrowRight className="size-5 text-zinc-400" />
        <div className="flex flex-col items-center gap-1 text-xs">
          <Avatar name={to.name} size="lg" />
          {to.phone === me ? 'You' : to.name}
        </div>
      </div>

      <div className="relative mx-auto mt-4 w-48">
        <span className="pointer-events-none absolute inset-y-0 left-4 flex items-center text-2xl text-zinc-400">₹</span>
        <input
          value={amount}
          onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, ''))}
          inputMode="decimal"
          aria-label="Amount"
          className="h-14 w-full rounded-2xl bg-zinc-100 pr-4 pl-10 text-center text-2xl font-bold tabular-nums outline-none ring-teal-500 focus:ring-2 dark:bg-zinc-800"
        />
      </div>

      {iPay && (
        <div className="mt-4 rounded-2xl bg-zinc-50 p-4 text-center dark:bg-zinc-800/60">
          {to.upiId ? (
            <>
              <p className="text-sm text-zinc-500">
                UPI ID: <b className="text-zinc-800 dark:text-zinc-200">{to.upiId}</b>
              </p>
              <button
                type="button"
                onClick={copyUpi}
                className="mt-1 inline-flex items-center gap-1 text-xs font-semibold text-teal-600 dark:text-teal-400"
              >
                <Copy className="size-3.5" /> Copy UPI ID
              </button>

              {isTouch && (
                <>
                  <p className="mt-3 text-xs font-semibold text-zinc-500">Pay {paise ? rupees(paise) : ''} with</p>
                  <div className="mt-2 grid grid-cols-3 gap-2">
                    {apps.map((a) => (
                      <Button key={a.id} as="a" href={a.href} variant="primary" size="sm" className="w-full">
                        {a.label}
                      </Button>
                    ))}
                  </div>
                  <a href={link} className="mt-2 inline-flex items-center gap-1 text-xs font-medium text-zinc-600 underline dark:text-zinc-300">
                    <Smartphone className="size-3.5" /> Other UPI app
                  </a>
                </>
              )}

              {showQr ? (
                qr && (
                  <>
                    <img src={qr} alt="UPI QR code" className="mx-auto mt-3 size-44 rounded-xl bg-white p-2" />
                    <p className="mt-2 text-xs text-zinc-500">Scan with GPay, PhonePe, Paytm or any UPI app.</p>
                  </>
                )
              ) : (
                <button
                  type="button"
                  onClick={() => setShowQr(true)}
                  className="mt-3 flex w-full items-center justify-center gap-1 text-xs text-zinc-500"
                >
                  <QrCode className="size-3.5" /> Show QR code
                </button>
              )}
              <p className="mt-2 text-[11px] text-zinc-400">
                If an app won't open or refuses the payment, copy the UPI ID and pay from inside the app.
              </p>
              <p className="mt-3 text-xs text-zinc-500">After paying, come back and tap the button below.</p>
            </>
          ) : (
            <p className="text-sm text-zinc-500">
              {to.name} hasn't added a UPI ID yet. Pay them another way, or ask them to add it in their profile.
            </p>
          )}
        </div>
      )}

      <div className="mt-4 flex justify-center gap-1.5 text-sm">
        {[
          ['upi', Smartphone, 'UPI'],
          ['cash', Banknote, 'Cash'],
          ['other', CircleCheck, 'Other'],
        ].map(([key, Icon, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => setMethod(key)}
            className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 font-medium transition ${
              method === key ? 'bg-zinc-900 text-white dark:bg-white dark:text-zinc-900' : 'bg-zinc-100 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300'
            }`}
          >
            <Icon className="size-4" /> {label}
          </button>
        ))}
      </div>

      {error && <p role="alert" className="mt-3 text-center text-sm text-rose-600 dark:text-rose-400">{error}</p>}

      <Button variant={iPay ? 'secondary' : 'primary'} size="lg" className="mt-4 w-full" disabled={saving || paise <= 0} onClick={record}>
        {saving ? <Spinner /> : <CircleCheck />}
        {iPay ? `I've paid ${paise ? rupees(paise) : ''}` : to.phone === me ? `I received ${paise ? rupees(paise) : ''}` : 'Record payment'}
      </Button>
    </Modal>
  );
}
