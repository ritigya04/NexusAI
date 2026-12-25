# Owner analytics (Insights)

NexusAI records anonymous page views so the platform owner can see how many people visit, on which devices, from
where, and how far they get. It runs on the existing PostgreSQL database, costs nothing, and sets no cookies.

Open it at **Owner → Insights** (`/owner/insights`). Only emails listed in `OWNER_EMAILS` on the backend can open
it; everyone else, including other workspaces' admins, gets a 404 from the API and the not-found page in the app.
Hiding the sidebar link is only cosmetic: the API checks the owner list on every request.

## What the page shows

| Section | Source | Notes |
| --- | --- | --- |
| Unique visitors, new, returning | page views | "Returning" = seen on at least two different days |
| Visits, page views | page views | a visit is one browser tab (`sessionStorage` id), not a person |
| Visitors / sign-ups / questions per day | page views, `users`, `messages` | days run midnight to midnight in `ANALYTICS_TIMEZONE` (Asia/Kolkata by default) |
| Operating systems | page views | iPhone (iOS), iPad (iPadOS), Android, Windows, Mac (macOS), Linux, ChromeOS |
| Devices, browsers | page views | phone / tablet / desktop; Chrome, Safari, Edge, Firefox, Samsung Internet, Opera |
| Countries | Cloudflare | only when the site runs behind the Worker with `PROXY_SHARED_SECRET` set |
| Where visits came from | first page of each visit | the referring site reduced to a name: LinkedIn, Google, GitHub, WhatsApp, ChatGPT...; "Direct or unknown" when the browser sends none |
| Most viewed pages | page views | ids in paths become `:id` |
| Sign-up funnel | page views + database | visited → signed up → uploaded a document → asked a question (people who signed up in the period) |
| Product use | database | workspaces, documents, incidents, investigations, evaluations, sign-ins by method, password resets |
| Most active workspaces | database | questions asked per workspace |
| Health | database + browser | AI requests and failures (and how many were rate limits), median and slowest-5% answer time, uncaught browser errors |

Account and product numbers come from the app's own tables, so they are exact and include activity from before
analytics existed. Visitor numbers start on the day you deploy.

## What is stored for each page view

`analytics_events` row: local day, `page_view` or `client_error`, normalized path, visitor code, tab id, user and
workspace id if signed in (taken from the session cookie on the server, never from the browser), device, OS, browser,
country, referrer name, and for errors only a category (`js_error`, `unhandled_rejection`).

**Never stored:** the IP address, the user-agent string, names, emails, document contents, query strings, or error
messages (they can contain file names or personal data).

The visitor code is `HMAC-SHA256(key derived from JWT_SECRET, IP + user-agent)`, cut to 32 hex characters. It lets
the server count unique visitors without keeping the IP, and it cannot be turned back into an IP without the key.
Changing `JWT_SECRET` starts visitor counting afresh.

## What is not recorded

- Visitors whose browser sends **Do Not Track** or **Global Privacy Control** (checked in the browser and again on the
  server).
- Automated browsers (`navigator.webdriver`) and user-agents that look like bots, crawlers, uptime monitors or
  scripts.
- The owner's own visits, and any `/owner` page.
- Events older than `ANALYTICS_RETENTION_DAYS` (180) are deleted, at most once an hour when Insights is opened.

## How it works

```
browser: route change → trackPageView()                           (src/lib/analytics.ts)
         classify device/OS/browser (iPad-as-Mac via touch points, User-Agent Client Hints)
         sendBeacon / fetch keepalive → POST /api/v1/analytics/events (1–20 events, validated)
Worker:  adds X-Nexus-Client-IP and X-Nexus-Country, signed with PROXY_SHARED_SECRET
backend: drop bots, DNT/GPC and the owner → hash IP+UA → one row per event   (services/analytics.py)
owner:   GET /api/v1/owner/insights?days=7|30|90 → SQL aggregates + database counts → Insights page
```

The collector always answers 204 and is rate-limited to 120 requests a minute per visitor IP.

## Honest limits

- People on the same Wi-Fi or mobile network can share an IP and count as one visitor; one person on a phone and a
  laptop counts as two.
- A phone in "desktop site" mode reports a desktop user-agent. Android then counts as Linux; an iPhone counts as an
  iPad or Mac.
- Ad blockers may block the request, so visitor numbers are a lower bound. Sign-ups and product numbers are complete.
- Countries come from Cloudflare's IP lookup, which can be wrong for VPNs and some mobile networks.

## Files

| File | Role |
| --- | --- |
| `frontend/src/lib/analytics.ts` | browser tracker and device classification (unit tested in `src/test/analytics.test.ts`) |
| `frontend/src/components/analytics-tracker.tsx` | one page view per route change, mounted in the root layout |
| `frontend/src/app/(app)/owner/insights/page.tsx` | the Insights page |
| `frontend/worker.ts` | adds the signed visitor IP and country headers |
| `backend/app/api/routes/analytics.py` | collector and owner-only Insights API |
| `backend/app/services/analytics.py` | classification fallback, hashing, aggregates |
| `backend/tests/test_analytics.py` | privacy rules, owner-only access, numbers, spoofing |
| `frontend/src/app/(marketing)/privacy/page.tsx` | the public privacy page that explains all of this |
