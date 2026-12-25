import { useEffect, useState } from 'react';
import { CircleAlert } from 'lucide-react';
import { Button, Spinner } from '../components/ui.jsx';
import RequestCard from '../components/RequestCard.jsx';
import { api } from '../lib/utils.js';

// Opened from the "Open in Trip Paglus" button in a Telegram notification.
export default function Approve({ id, navigate }) {
  const sig = new URLSearchParams(location.search).get('sig') ?? '';
  const [request, setRequest] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api(`/api/admin/requests/${encodeURIComponent(id)}?sig=${encodeURIComponent(sig)}`)
      .then(setRequest)
      .catch((err) => setError(err.message));
  }, [id, sig]);

  async function decide(r, approve) {
    setBusy(true);
    try {
      setRequest(await api(`/api/admin/requests/${encodeURIComponent(r.id)}/decide`, {
        method: 'POST',
        body: { approve, sig },
      }));
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex min-h-dvh items-center justify-center p-5">
      <div className="w-full max-w-sm">
        <h1 className="mb-4 text-center text-xl font-bold">Event request</h1>
        {error ? (
          <p className="flex items-center gap-2 rounded-2xl bg-rose-50 p-4 text-sm text-rose-700 dark:bg-rose-500/10 dark:text-rose-300">
            <CircleAlert className="size-5 shrink-0" /> {error}
          </p>
        ) : !request ? (
          <div className="flex justify-center">
            <Spinner className="size-6" />
          </div>
        ) : (
          <RequestCard request={request} busy={busy} onDecide={decide} />
        )}
        <Button variant="ghost" className="mt-6 w-full" onClick={() => navigate('/')}>
          Go to Trip Paglus
        </Button>
      </div>
    </div>
  );
}
