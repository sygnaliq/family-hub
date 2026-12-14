# Family Hub

Single-page family planner: day/week/month calendar synced with Google Calendar (when opened as a Claude artifact), to-dos, chores with stars and rewards, a parent PIN, and a kids’ Fun zone (grow-with-stars buddy, countdowns, sticker book, Memory match and Day detective games).

- `index.html` — the whole app. Opened directly in a browser it runs standalone and saves to localStorage.
- `tests/e2e.mjs` — Playwright end-to-end tests (standalone mode plus a mocked Claude runtime).

```sh
npm install
npx playwright install chromium
npm test
```

## Hosting on GitHub Pages
`.github/workflows/pages.yml` publishes `index.html` on every push to `main`.
One-time setup: repo **Settings → Pages → Source: GitHub Actions**.
On the website the app saves to each browser's own storage (no sharing between devices) and the Google Calendar tab is unavailable; those need the Claude artifact version.
