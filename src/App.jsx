import { ToastProvider } from './components/ui.jsx';
import { useRoute } from './lib/router.js';
import { normalizeCode } from './lib/utils.js';
import Home from './pages/Home.jsx';
import Trip from './pages/Trip.jsx';

export default function App() {
  const [path, navigate] = useRoute();
  const match = path.match(/^\/t\/([^/]+)/);
  const code = match ? normalizeCode(decodeURIComponent(match[1])) : null;

  return (
    <ToastProvider>
      {code ? <Trip key={code} code={code} navigate={navigate} /> : <Home navigate={navigate} />}
    </ToastProvider>
  );
}
