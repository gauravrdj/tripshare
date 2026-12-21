// Two pages ("/" and "/t/CODE") don't need a router library.
import { useCallback, useEffect, useState } from 'react';

export function useRoute() {
  const [path, setPath] = useState(() => location.pathname);

  useEffect(() => {
    const onPop = () => setPath(location.pathname);
    addEventListener('popstate', onPop);
    return () => removeEventListener('popstate', onPop);
  }, []);

  const navigate = useCallback((to, { replace = false } = {}) => {
    if (replace) history.replaceState(null, '', to);
    else history.pushState(null, '', to);
    setPath(to);
    scrollTo(0, 0);
  }, []);

  return [path, navigate];
}
