import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { Spinner, ToastProvider } from './components/ui.jsx';
import { useRoute } from './lib/router.js';
import { api, normalizeCode, storage } from './lib/utils.js';
import Home from './pages/Home.jsx';
import Trip from './pages/Trip.jsx';
import Admin from './pages/Admin.jsx';
import Approve from './pages/Approve.jsx';
import Login from './pages/Login.jsx';
import Profile from './pages/Profile.jsx';

// Who is logged in: { user, telegram, setUser, reload }
const SessionContext = createContext(null);
export const useSession = () => useContext(SessionContext);

export default function App() {
  const [path, navigate] = useRoute();
  const [session, setSession] = useState({ loaded: false, user: null, telegram: false });

  const reload = useCallback(
    () =>
      api('/api/me')
        .then((d) => setSession({ loaded: true, user: d.user, telegram: d.telegram }))
        .catch(() => setSession((s) => ({ ...s, loaded: true }))),
    [],
  );
  useEffect(() => {
    reload();
  }, [reload]);

  // Any 401 from the server (session expired, password reset) → back to login.
  useEffect(() => {
    const out = () => setSession((s) => ({ ...s, user: null }));
    addEventListener('tripshare:logged-out', out);
    return () => removeEventListener('tripshare:logged-out', out);
  }, []);

  const setUser = useCallback((user) => setSession((s) => ({ ...s, user })), []);
  const value = { ...session, setUser, reload, navigate };

  const trip = path.match(/^\/t\/([^/]+)/);
  const approve = path.match(/^\/approve\/([^/]+)/);

  let page;
  if (!session.loaded) {
    page = (
      <div className="flex min-h-dvh items-center justify-center">
        <Spinner className="size-7 text-teal-600" />
      </div>
    );
  } else if (approve) {
    // Telegram's "Open" link carries its own signature; works logged in or not.
    page = <Approve id={decodeURIComponent(approve[1])} navigate={navigate} />;
  } else if (!session.user) {
    if (path !== '/login') storage.setNext(path + location.search);
    page = <Login />;
  } else if (trip) {
    const code = normalizeCode(decodeURIComponent(trip[1]));
    page = <Trip key={code} code={code} navigate={navigate} />;
  } else if (path.startsWith('/admin')) {
    page = <Admin navigate={navigate} />;
  } else if (path.startsWith('/profile')) {
    page = <Profile navigate={navigate} />;
  } else {
    page = <Home navigate={navigate} />;
  }

  return (
    <SessionContext.Provider value={value}>
      <ToastProvider>{page}</ToastProvider>
    </SessionContext.Provider>
  );
}
