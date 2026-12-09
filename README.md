# BD 9th & 10th Grade Government Job Circular Tracker

Automated daily scraper (10:00 AM BST), **WhatsApp notification bot**, and mobile-friendly **PWA dashboard** for **Bangladesh 9th Grade (`৯ম গ্রেড`) and 10th Grade (`১০ম গ্রেড`) government job circulars**.

## Features
- **3 Live Sources**:
  - `bdgovtjob.net` (WP REST API — Ministries, Directorates, Public Universities, Police/Defence, State Banks with post-wise grade, salary, qualifications, fee, and apply URL)
  - `alljobs.teletalk.com.bd` (Official REST API + cached `ben+eng` PDF OCR in GitHub Actions)
  - `bpsc.gov.bd` (Official BPSC BCS & Non-Cadre recruitment circulars)
- **Daily 10:00 AM BST (`04:00 UTC`) Cron via GitHub Actions** — 100% free, runs in the cloud even when your phone is off.
- **3 Deduplicated WhatsApp Triggers**:
  1. **New Circular** alert
  2. **7 Days Before Closing** reminder
  3. **2 Days Before Closing** urgent reminder
- **Detailed WhatsApp Messages**: Post name, grade, salary scale, required qualifications, vacancies, age limit, application fee, closing date, circular link, PDF link, and apply online link.
- **Installable Mobile PWA** (GitHub Pages): Filter by 9th/10th grade, urgency, source, search in Bengali & English, bookmark, mark applied, preview WhatsApp alerts, and export `.ics` calendar deadlines.

---

## Setup Guide (5 Minutes, 100% Free)

### Step 1 — Activate Free WhatsApp Alerts (CallMeBot)
1. Save **CallMeBot**'s WhatsApp number (`+34 644 31 95 65` — or check latest at [callmebot.com/blog/free-api-whatsapp-messages](https://www.callmebot.com/blog/free-api-whatsapp-messages/)) in your contacts.
2. Send this exact WhatsApp message to that number:
   ```text
   I allow callmebot to send me messages
   ```
3. Wait a few seconds for CallMeBot to reply with your personal **`apikey`**.

### Step 2 — Push to GitHub & Add Secrets
1. Create a new GitHub repository (public or private — public gets free GitHub Pages).
2. Push this project to the `main` branch.
3. Go to **Repository Settings → Secrets and variables → Actions → New repository secret** and add:
   - `WHATSAPP_PHONE` — your WhatsApp number with country code (e.g., `88017XXXXXXXX`)
   - `WHATSAPP_APIKEY` — the `apikey` from CallMeBot
   - *(Optional backup)* `NTFY_TOPIC` — an [ntfy.sh](https://ntfy.sh) topic name as a push fallback
   - *(Optional alternative)* `META_WA_TOKEN` + `META_WA_PHONE_ID` if you prefer Meta's Official WhatsApp Cloud API instead of CallMeBot

### Step 3 — Enable GitHub Pages
1. Go to **Repository Settings → Pages**.
2. Under **Build and deployment → Source**, choose **GitHub Actions**.

### Step 4 — Test Your First Run
1. Go to the **Actions** tab → **Daily 10 AM BST Scrape, WhatsApp Alerts & Deploy PWA**.
2. Click **Run workflow** (leave `dry_run` as `false` for a live WhatsApp test, or `true` to preview in logs first).
3. Open your live dashboard URL (`https://<your-username>.github.io/<repo-name>/`) on Android Chrome and tap **Install / Add to Home Screen**.

---

## Local Development Commands
```bash
pnpm install        # Install dependencies
pnpm test           # Run unit tests (date parser, grade matcher, alert rules)
pnpm scrape:dry     # Scrape live portals & preview WhatsApp messages without sending
pnpm dev            # Run local PWA dev server
pnpm build          # Typecheck & build production PWA bundle
```
