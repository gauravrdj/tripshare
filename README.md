# TripShare

Shared photo albums for trips. Each trip gets an 8-character code; anyone with the
code (or the invite link) can add photos and videos, and save all of them to their
phone's gallery in one go. Everything is stored in AWS S3.

## How it works

```
 phone ──(1) "I want to upload 5 photos"──▶ server ──▶ returns 5 presigned S3 URLs
 phone ──(2) PUT each photo directly──────────────────────────────▶ S3
 phone ──(3) "show trip ABCD2345"─────────▶ server ──▶ list + presigned view URLs
 phone ──(4) GET photos directly ◀──────────────────────────────── S3
```

- Photos never pass through the server, so a small server can handle a lot.
- There is no database. A trip is just a folder in the bucket:
  ```
  trips/ABCD2345/trip.json                         { "name": "Goa 2026", ... }
  trips/ABCD2345/photos/<time>.<random>.<who>.jpg
  ```
- The bucket stays private. All access goes through links that expire.
- **Save to gallery:** on phones the app downloads a batch of photos and opens the
  share sheet, where friends pick **Save Images** (iPhone) or their gallery app
  (Android). It goes 20 photos per tap, because browsers only open a share sheet
  right after a tap. Laptops get normal downloads or a single **ZIP**.
- Original files are saved unchanged, so the photo's date and location (EXIF)
  are kept and photos land at the right date in the gallery.
- **Previews:** the uploader's browser also makes a small JPG thumbnail for the
  grid (fast on mobile data) and, for iPhone HEIC photos, a full-size JPG preview
  so they show in every browser. These are for viewing only; saving, downloading
  and the ZIP always give the untouched original. Photos missing a thumbnail
  (e.g. uploaded earlier) get one made automatically by the next visitor.

## AWS setup (one time, about 10 minutes)

1. **Create a bucket.** In the S3 console, create a bucket (e.g. `tripshare-photos-yourname`)
   in a region near you (`ap-south-1` is Mumbai). Leave **Block all public access** on.
2. **Allow the browser to talk to the bucket (CORS).** Bucket → Permissions → CORS →
   paste the `CORSRules` array from [aws/cors.json](aws/cors.json). Put your app's address in
   `AllowedOrigins` (keep `http://localhost:3000` for local testing).
   With the AWS CLI:
   ```sh
   aws s3api put-bucket-cors --bucket YOUR_BUCKET --cors-configuration file://aws/cors.json
   ```
3. **Create a user for the server.** In IAM, create a user and attach an inline policy
   from [aws/iam-policy.json](aws/iam-policy.json), replacing `your-tripshare-bucket`
   with your bucket name. Then create an **access key** for it (use case: "Application
   running outside AWS").
4. **Configure the app.** Copy `.env.example` to `.env` and fill in the region,
   bucket name and access key.

## Run it

```sh
npm install

npm run demo       # try it without AWS: fake local S3, http://localhost:3000
npm run dev        # develop against your real bucket (.env), with hot reload
npm run build      # build the React app into dist/
npm start          # production: serves dist/ + the API on PORT
```

The frontend is React + Tailwind CSS, built with Vite. In `demo`/`dev` mode Vite
runs inside the Express server, so the app and the API share one port, and edits
under `src/` show up instantly in the browser.

### Trying it on your phone

The share-to-gallery button needs **HTTPS** (browsers block it on plain `http://`
except for `localhost`). To test from your phone before deploying, use a tunnel:

```sh
npx cloudflared tunnel --url http://localhost:3000
```

Open the `https://….trycloudflare.com` link it prints on your phone. Add that
address to `AllowedOrigins` in the bucket's CORS settings first.

## Deploying (Render)

The repo includes [render.yaml](render.yaml), so Render configures itself:

1. Push this repo to GitHub (keep it private if you like).
2. On [render.com](https://render.com): **New → Blueprint**, pick the repo.
3. Paste `AWS_ACCESS_KEY_ID` and `AWS_SECRET_ACCESS_KEY` when asked, then **Apply**.
4. When it's live, add its address (e.g. `https://tripshare.onrender.com`) to
   `AllowedOrigins` in the bucket's CORS settings.

Every push to `main` redeploys automatically. On Render's free plan the app sleeps
after 15 minutes without visitors and takes ~30–60 s to wake up on the next visit.

Any other Node host works too: build with `npm ci --include=dev && npm run build`,
start with `npm start`.
Set the same environment variables as in `.env`, and add the final `https://`
domain to the bucket's CORS `AllowedOrigins`. On AWS (EC2/App Runner) you can give
the server an IAM role with the same policy instead of access keys.

## Costs (roughly, ap-south-1)

- Storage is about $0.025 per GB per month, so a 5 GB trip costs about ₹10 a month.
- Downloads cost about $0.11 per GB after the free 100 GB a month. 10 friends each
  saving a 5 GB album is 50 GB.
- To clean up automatically, add an S3 **lifecycle rule** on the `trips/` prefix
  that moves photos to a cheaper storage class or deletes them after, say, a year.

## Who can do what (approvals)

- **Admin (you):** open `<site>/admin?key=<ADMIN_KEY>` once on each of your own
  devices. Admin devices create trips directly, can open every trip, and approve
  everyone else's trip requests. Never share this link.
- **New trips:** anyone else taps *Request album*. You get a Telegram message with
  ✅ Approve / ❌ Decline (or see it on the Admin page). On approval the trip is
  created and the requester becomes its **owner**.
- **Joining:** a trip link alone shows nothing but *Ask to join*. The owner
  approves people under **People** in the trip (you also get a Telegram ping for
  your own trips). Owners can remove people at any time.
- There are no accounts: each browser keeps a random device key (only its hash is
  stored). The server also keeps it in a year-long HttpOnly cookie, so it survives
  Safari wiping a site's saved data after 7 days without a visit. A friend on a
  new phone or browser, in a private window, or who cleared cookies, asks again.
- Requests are rate-limited per IP and per device to stop spam.

### Telegram setup (optional, ~3 minutes)

1. In Telegram, message **@BotFather** → `/newbot` → pick a name → copy the token.
2. Put it in `.env` as `TELEGRAM_BOT_TOKEN=…`, open your new bot and tap **Start**.
3. Run `npm run telegram` and copy the `TELEGRAM_CHAT_ID=…` line it prints into `.env`.
4. Add the same three values (`ADMIN_KEY`, `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`)
   on Render. The Approve buttons need the https site, so they work once deployed;
   locally, approve from the Admin page.

## Security notes

- Photos are private to approved people: the API only hands out (short-lived)
  photo links to the owner, approved members and the admin.
- No one can delete photos through the app; delete them from the S3 console if needed.
- Keep `.env` (AWS keys, `ADMIN_KEY`, bot token) out of git; it's in `.gitignore`.

## Project layout

```
server.js                   Express API (create trip, list, upload URLs, ZIP) + serves the app
demo.js                     runs everything against a fake local S3 (npm run demo)
index.html, vite.config.js  Vite entry + config
src/
  App.jsx                   picks the page from the URL (/ or /t/CODE)
  pages/Home.jsx            create / join / your trips
  pages/Trip.jsx            the album: upload, grid, people filter, select, save
  components/PhotoTile.jsx  one photo in the grid
  components/Lightbox.jsx   full-screen viewer (swipe / arrow keys)
  components/SaveDialog.jsx phone save-to-gallery flow (share sheet, in batches)
  components/NameDialog.jsx asks for your name once
  components/ui.jsx         Button, Avatar, Modal, Toast, ProgressCard
  lib/transfer.js           uploads to / downloads from S3
  lib/utils.js              API helper, localStorage, small utilities
aws/cors.json               bucket CORS rules
aws/iam-policy.json         least-privilege policy for the server
```
