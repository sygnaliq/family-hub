# Family Hub

Single-page family planner: day/week/month calendar synced with Google Calendar (when opened as a Claude artifact), to-dos, chores with stars and rewards, and a parent PIN.

- `index.html` — the whole app. Opened directly in a browser it runs standalone and saves to localStorage.
- `tests/e2e.mjs` — Playwright end-to-end tests (standalone mode plus a mocked Claude runtime).

```sh
npm install
npx playwright install chromium
npm test
```
