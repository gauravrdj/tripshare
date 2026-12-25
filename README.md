# Trip Paglus

Shared photos and expenses for any get-together: trips, dinners, parties, flatmates.
Each **event** gets an 8-character code and invite link. Approved members add photos
and videos, save them all to their phone's gallery in one go, and split the bills
Splitwise-style with one-tap UPI payments. Photos live in AWS S3, everything else in
DynamoDB.

> In the code and database an event is still called a "trip" (`/t/CODE` links,
> `TRIP#` keys, `server/trips.js`). Only the wording people see changed, so no data
> had to move.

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

npm run demo       # try it without AWS: fake local S3 + DynamoDB, http://localhost:3000
                   # (sign up with 9999999999 to be the demo admin)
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

## Accounts and who can do what

- **Everyone logs in with mobile number + password.** Logins last 180 days (an
  HttpOnly cookie). There's no OTP, so a forgotten password is reset by the admin
  on the Admin page, which gives a temporary password to pass on.
- **Admin:** any number listed in `ADMIN_PHONES`. Admins create events directly,
  approve everyone else's event requests, open every event, reset passwords,
  **delete photos** added by mistake (viewer, or select several → Delete) and
  **delete whole events** (People → Delete event, type the code to confirm). Deleting
  an event removes all its files from S3 and all its records from DynamoDB.
- **New trips:** anyone else taps *Request trip*. You get a Telegram message with
  ✅ Approve / ❌ Decline (or use the Admin page). On approval the requester
  becomes the trip's **owner**.
- **Joining:** a trip link asks you to log in, then *Ask to join*. The owner
  approves people under **People** (you also get a Telegram ping for your own
  trips). Owners can remove people at any time.

## Expenses (Splitwise)

Each trip has an **Expenses** tab:

- Add an expense: what, amount, who paid, date, category (food, travel, stay,
  activities, shopping, other) and an optional receipt photo (stored in S3).
- Split it **equally**, by **exact amounts**, by **percent** or by **shares**.
  Money is kept in whole paise, so splits always add up exactly.
- **Balances** show who's owed and who owes; **Settle up** lists the fewest
  payments that square everyone up.
- **Pay via UPI:** add your UPI ID in your profile. Friends who owe you get a
  *Pay* button that opens GPay/PhonePe/Paytm with your ID and the amount filled
  in (a QR code on laptops). They then tap *I've paid* to record it.
- Whoever added or paid for an expense, or the trip owner, can edit or delete it.

## Data

- **DynamoDB** (table `tripshare`, created by the app on first start) holds
  users, login sessions, trips, members, trip requests, expenses and payments.
  Its provisioned capacity (10 + 5 units) is inside DynamoDB's always-free tier.
- **S3** holds photos, thumbnails/previews and receipt photos.
- Trips made before the database existed (only a `trip.json` in S3) are brought
  over automatically the first time they're opened. They have no owner, so the
  admin manages them, and friends ask to join again.

### Telegram setup (optional, ~3 minutes)

1. In Telegram, message **@BotFather** → `/newbot` → pick a name → copy the token.
2. Put it in `.env` as `TELEGRAM_BOT_TOKEN=…`, open your new bot and tap **Start**.
3. Run `npm run telegram` and copy the `TELEGRAM_CHAT_ID=…` line it prints into `.env`.
4. Add the same values on Render. The Approve buttons need the https site, so they
   work once deployed; locally, approve from the Admin page.

## Security notes

- Passwords are stored as scrypt hashes; sessions as SHA-256 hashes of a random
  token kept in an HttpOnly, SameSite cookie. 5 wrong passwords lock a number for
  15 minutes, and sign-ups/logins are rate-limited per IP.
- Photos, receipts and expenses are only visible to the trip's approved members
  (and admins), through short-lived S3 links.
- People in the same trip can see each other's names, phone numbers and UPI IDs.
- No one can delete photos through the app; delete them from the S3 console if needed.
- Keep `.env` (AWS keys, `ADMIN_KEY`/`APP_SECRET`, bot token) out of git; it's in `.gitignore`.

## Project layout

```
server.js                     routes: accounts, trips, photos, expenses, Telegram
server/db.js                  DynamoDB table + helpers (creates the table)
server/auth.js                phone + password accounts, sessions, admins
server/trips.js               trips, members, trip requests (+ old-trip import)
server/expenses.js            split maths, balances, settle-up
server/s3.js, sign.js, telegram.js
demo.js                       fake local S3 + DynamoDB (npm run demo)
src/pages/                    Login, Home, Trip, Profile, Admin, Approve
src/components/Expenses.jsx   the Expenses tab (balances, settle up, list)
src/components/ExpenseDialog.jsx, PayDialog.jsx, categories.jsx
src/components/               photo grid, uploads, lightbox, dialogs, UI kit
aws/cors.json, iam-policy.json
```
