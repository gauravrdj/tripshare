// Run the app against a fake, local S3 so you can try the UI without AWS.
//   npm run demo   →  http://localhost:3000
// Photos are stored in the .demo-data folder (delete it to start fresh).
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import S3rver from 's3rver';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const S3_PORT = 4569;
const APP_PORT = Number(process.env.PORT) || 3000;
const BUCKET = 'demo-bucket';
const DEMO_ADMIN_KEY = 'demo-admin-key-123'; // demo only; the real one lives in .env / Render

const portFree = (port) =>
  new Promise((resolve) => {
    const probe = net.createServer();
    probe.once('error', () => resolve(false));
    probe.once('listening', () => probe.close(() => resolve(true)));
    probe.listen(port, '0.0.0.0');
  });

for (const port of [S3_PORT, APP_PORT]) {
  if (!(await portFree(port))) {
    console.error(
      `\nPort ${port} is already in use, so TripShare is probably already running in another terminal.\n` +
        `Open http://localhost:${APP_PORT}, or stop the other one (Ctrl+C in that terminal) and try again.\n`,
    );
    process.exit(1);
  }
}

await new S3rver({
  port: S3_PORT,
  address: '0.0.0.0', // so phones on the same Wi-Fi can load photos too
  silent: true,
  directory: path.join(__dirname, '.demo-data'),
  configureBuckets: [
    {
      name: BUCKET,
      configs: [
        `<CORSConfiguration><CORSRule>
           <AllowedOrigin>*</AllowedOrigin>
           <AllowedMethod>GET</AllowedMethod><AllowedMethod>PUT</AllowedMethod>
           <AllowedHeader>*</AllowedHeader>
         </CORSRule></CORSConfiguration>`,
      ],
    },
  ],
}).run();

// Demo settings win over anything in .env
Object.assign(process.env, {
  AWS_REGION: 'us-east-1',
  S3_BUCKET: BUCKET,
  S3_ENDPOINT: process.env.DEMO_S3_ENDPOINT || `http://localhost:${S3_PORT}`,
  AWS_ACCESS_KEY_ID: 'S3RVER',
  AWS_SECRET_ACCESS_KEY: 'S3RVER',
  ADMIN_KEY: DEMO_ADMIN_KEY,
  // Never send real Telegram messages from the demo
  TELEGRAM_BOT_TOKEN: '',
  TELEGRAM_CHAT_ID: '',
});

console.log('Demo mode: using a fake local S3 (no AWS needed).');
await import('./server.js');
console.log(`Become admin on this computer: http://localhost:${APP_PORT}/admin?key=${DEMO_ADMIN_KEY}`);
