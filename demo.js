// Run the app against a fake, local S3 and DynamoDB so you can try it without AWS.
//   npm run demo   →  http://localhost:3000
// Data is kept in the .demo-data folder (delete it to start fresh).
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import S3rver from 's3rver';
import dynalite from 'dynalite';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const S3_PORT = 4569;
const DDB_PORT = 4570;
const APP_PORT = Number(process.env.PORT) || 3000;
const BUCKET = 'demo-bucket';
const DEMO_ADMIN_PHONE = '9999999999'; // demo only: sign up with this number to be admin

const portFree = (port) =>
  new Promise((resolve) => {
    const probe = net.createServer();
    probe.once('error', () => resolve(false));
    probe.once('listening', () => probe.close(() => resolve(true)));
    probe.listen(port, '0.0.0.0');
  });

for (const port of [S3_PORT, DDB_PORT, APP_PORT]) {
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

// Local DynamoDB, saved to disk so accounts and expenses survive a restart.
const ddb = dynalite({ path: path.join(__dirname, '.demo-data', 'dynamodb'), createTableMs: 0, deleteTableMs: 0 });
await new Promise((resolve, reject) => ddb.listen(DDB_PORT, (err) => (err ? reject(err) : resolve())));

// Demo settings win over anything in .env
Object.assign(process.env, {
  AWS_REGION: 'us-east-1',
  S3_BUCKET: BUCKET,
  S3_ENDPOINT: process.env.DEMO_S3_ENDPOINT || `http://localhost:${S3_PORT}`,
  DYNAMODB_ENDPOINT: `http://localhost:${DDB_PORT}`,
  DYNAMODB_TABLE: 'tripshare',
  AWS_ACCESS_KEY_ID: 'S3RVER',
  AWS_SECRET_ACCESS_KEY: 'S3RVER',
  ADMIN_PHONES: DEMO_ADMIN_PHONE,
  APP_SECRET: 'demo-secret-demo-secret-demo-secret',
  // Never send real Telegram messages from the demo
  TELEGRAM_BOT_TOKEN: '',
  TELEGRAM_CHAT_ID: '',
});

console.log('Demo mode: using a fake local S3 and DynamoDB (no AWS needed).');
await import('./server.js');
console.log(`Sign up with phone ${DEMO_ADMIN_PHONE} to be the admin in the demo.`);
