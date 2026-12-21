import { useCallback, useEffect, useState } from 'react';
import { ToastProvider } from './components/ui.jsx';
import { useRoute } from './lib/router.js';
import { api, normalizeCode } from './lib/utils.js';
import Home from './pages/Home.jsx';
import Trip from './pages/Trip.jsx';
import Admin from './pages/Admin.jsx';
import Approve from './pages/Approve.jsx';

export default function App() {
  const [path, navigate] = useRoute();
  const [me, setMe] = useState({ admin: false, telegram: false, loaded: false });

  const loadMe = useCallback(() => {
    api('/api/me')
      .then((data) => setMe({ ...data, loaded: true }))
      .catch(() => setMe((m) => ({ ...m, loaded: true })));
  }, []);
  useEffect(loadMe, [loadMe]);

  const trip = path.match(/^\/t\/([^/]+)/);
  const approve = path.match(/^\/approve\/([^/]+)/);

  let page;
  if (trip) {
    const code = normalizeCode(decodeURIComponent(trip[1]));
    page = <Trip key={code} code={code} navigate={navigate} />;
  } else if (approve) {
    page = <Approve id={decodeURIComponent(approve[1])} navigate={navigate} />;
  } else if (path.startsWith('/admin')) {
    page = <Admin me={me} onAdminChange={loadMe} navigate={navigate} />;
  } else {
    page = <Home me={me} navigate={navigate} />;
  }

  return <ToastProvider>{page}</ToastProvider>;
}
