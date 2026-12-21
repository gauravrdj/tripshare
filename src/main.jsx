import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.jsx';
import { syncDeviceKey } from './lib/utils.js';
import './index.css';

// Make sure we use this device's remembered key before any page asks the server anything.
await syncDeviceKey();

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
