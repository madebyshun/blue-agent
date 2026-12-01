# Blue Hood — cron registry (T-B.1 #2)

Every automation Blue Hood relies on, one row per job. Reviewer's rule:
"cái nào tự chạy, schedule gì, cái nào manual-only. Bắt buộc trước prod 24/7."

## Automatic (Vercel Cron)

Registered in `vercel.json` under `crons[]`. Vercel Pro allows sub-daily
cadence (`* * * * *`); we do not run tighter than every 2 minutes to
respect GT rate-limits (see `poller.ts`).

**This table is pinned to `vercel.json` by `apps/web/scripts/docs-truth-check.ts`,
which runs in CI.** It has to be: three of these schedules had drifted from the
deployed value and two jobs were missing from the table entirely, so the doc was
describing a cadence nothing ran at.

| Path | Schedule | Cadence | Purpose |
|---|---|---|---|
| `/api/cron/blue-hood/poll` | `*/30 * * * *` | every 30 min | one M5 poll cycle over the watchlist (24 RH tokens + Base B20 desk), runs rule engine + grader, writes `bh:snapshot:latest`, `bh:base:rows:latest`, and hourly archives (`bh:series:day:*`, `bh:base:series:day:*`). Throttled from `*/5` → `*/30` on 2026-12-01 to cut Vercel compute & Upstash KV burn by ~83% while keeping 2 shots per UTC hour for zero archive gaps. **While `ARROWS_FROZEN` (since 2026-09-30) the engine fires nothing new** — every candidate is counted as `skipped_frozen`; the grader keeps closing the arrows already open. **Since 2026-10-01 (F6 price-source fix)** each RH row's DEX price is the selected pool's own exchange rate × its anchor (USDG at par, WETH at RH Chainlink ETH/USD) and the row is stamped `dex_source: "pool_rate"`. Auth: `Authorization: Bearer $CRON_SECRET`. |
| `/api/cron/blue-hood/archive-watch` | `7 * * * *` | hourly, at :07 | watchdog over the Base hourly archive — detects holes in the series and reports them rather than silently backfilling. Auth: `Authorization: Bearer $CRON_SECRET`. |
| `/api/cron/stock-actions` | `7 */6 * * *` | every 6 hours | walks Base 8453 forward for corporate-action announcements (dividends, splits) on every Coinbase Tokenized Stock and stores new action ids in `stocks:corp-actions:v1` (cursor + ids, one write per run that moved). Throttled from every 30 min → every 6h on 2026-12-01 (-92% RPC/KV). Read by `stock_quote` (`lib/base-stocks/corporate-actions.ts`). Auth: `Authorization: Bearer $CRON_SECRET`. |
| `/api/cron/market-sparks` | `3 * * * *` | hourly, at :03 | samples every read Base stock token's price (from the cached board read, no extra GeckoTerminal calls) into one point per hour, last 24 kept, for the `/markets` sparklines (`lib/markets-sparks.ts`, read by `/api/markets/sparks`). Throttled from every 15 min → hourly on 2026-12-01 (-75%, zero data loss since it stores 1 point/hour). Auth: `Authorization: Bearer $CRON_SECRET`. |
| `/api/cron/weekend` | `12 */3 * * 0,1,2,3` | every 3h Sun–Wed UTC | weekend scorecard + Blue's paper book (`lib/weekend/*`). Sunday after 22:00 UTC: takes the call from the Base desk archive's Sunday 22:00 point and opens the diary entry. After the next regular-session open: grades it and closes the entry. Read by `weekend-scorecard` / `weekend-diary` and `/markets/weekend`. Monday–Wednesday runs also refresh `weekend:sessions:v1`. Throttled from hourly → every 3h on 2026-12-01 (-67%). Auth: `Authorization: Bearer $CRON_SECRET`. |
| `/api/cron/stock-coverage` | `4 */2 * * *` | every 2 hours | Read-only Base 8453 inventory, at most 12 tokens per invocation. Cross-checks paginated Coinbase records against the official Base list by address; saves cursor progress after each pair; a completed scan refreshes after 6h. Public view: `/markets/drift/coverage`; JSON: `/api/stocks/coverage`. Throttled from every 10 min → every 2h on 2026-12-01 (-92%). Auth: `Authorization: Bearer $CRON_SECRET`. |

**Cost-cut wave (2026-12-01 — Markets + Chat focus):** Ten non-Markets / high-burn crons were **unscheduled** from `vercel.json` (routes remain intact in Manual-only below and can be re-enabled anytime): `acp-poll` (`*/2`), `user-tasks` (`*/5`), `watches` (`*/5`), `hub-index` (`*/10`), `blue-hood/sparkline-refresh` (`*/30`), `agent-feedback` (`*/30`), `brief` (hourly), `markets-intel` (hourly), `x-drafts` (3×/day), and `hub-providers` (daily). This reduces scheduled invocations from ~2,193/day (~65.8k/mo) to ~116/day (~3.5k/mo, **-95%**) and cuts Vercel compute + Upstash KV background traffic by **~85%**.

`/api/cron/blue-hood/brief-worker` (`*/3 * * * *`) was **unscheduled 2026-09-30**
together with the arrow freeze (`lib/blue-hood/arrow-freeze.ts`). It only ever
briefed arrows the engine had just fired, so with the engine firing nothing its
queue can only be empty — every tick would be a paid KV read for no work. The
route is intact and listed under Manual-only; re-add the timer in the same commit
that flips `ARROWS_FROZEN` back to `false`.

`/api/cron/blue-hood/alert-drain` (`*/2 * * * *`) was unscheduled the same day, for
the same reason. Its queue (`bh:alert:pending`) is written by exactly one caller,
`emitAlertsForArrow` inside the brief-worker, so with no arrows and no worker it
can only hold alerts for arrows fired before the freeze — which the plan says to
stop sending, not to finish sending. The queue is left in KV as it is (user/KV
state is evidence). Re-add it together with the brief-worker.

The `/api/cron/feed/daily` row was removed on 2026-09-02 when Blue Feed was
retired and its cron deleted from `vercel.json`. `research-loop` was labelled
"Blue Feed autonomous research" here, which was never true — it feeds Aeon KV
and was untouched by the retirement.

`/api/cron/research-loop` (`0 6 * * *`, daily 06:00 UTC) was **unscheduled
2026-09-05** and moved to Manual-only below. The route is unchanged and still
reachable with CRON_SECRET; only the timer is gone. Reason: reported unused, and
each run burned a burst of Upstash reads+writes against the budget that has
suspended the database three times (#148). What it feeds and how each reader
degrades is written out in the route header — read that before re-adding it.

`/api/cron/user-tasks` is the only cron here that **spends real user credits**,
so three of its behaviours are load-bearing and are documented in the route
header rather than inferred from the cadence above:

- **An idle tick costs ONE KV read.** It reads `crons:next` — a single integer
  watermark of the earliest due task — and returns if that is in the future. The
  cost is ~8.6k reads/month *flat*, independent of user count. The naive shape
  (scan every owner every 5 min) is `288 × N` reads/day and would walk the
  project back into an Upstash suspension (#123, #148) at a few hundred users.
- **A missed window is skipped, never replayed.** `nextFireAt` only ever returns
  a future instant, so a task whose window passed during downtime runs once, at
  the next window. Losing one run is recoverable; silently charging for six the
  user never asked for is not.
- **Out of credits pauses the task, it does not retry it.** Insufficient credits
  come back from `/api/cron/run` as a structured field, and the task is switched
  off with a `pausedReason` the panel renders. Leaving it active would re-attempt
  a run that cannot succeed every 5 minutes forever.

## Automatic (GitHub Actions)

| Workflow | Schedule | Cadence | Purpose |
|---|---|---|---|
| `.github/workflows/rh-rwa-semantic-smoke.yml` | `0 6 * * *` | daily 06:00 UTC | Runs `apps/web/scripts/semantic-smoke.ts` against prod for the FROZEN 30 RH RWA skills. Reduced from every 6h → daily on 2026-12-01 to cut synthetic Vercel/KV load. |

## Manual-only (no scheduler)

| Path | Notes |
|---|---|
| `GET /api/cron/acp-poll` | Virtuals ACP seller poll cycle. **Unscheduled 2026-12-01** (was `*/2`, 720 runs/day) — route intact; re-add to `vercel.json` when running live ACP seller jobs. Auth: CRON_SECRET. |
| `GET /api/cron/user-tasks` | Blue Chat background scheduled tasks (`crons:next` watermark). **Unscheduled 2026-12-01** (was `*/5`, 288 runs/day) — route intact; re-add when background chat tasks have active users. Auth: CRON_SECRET. |
| `GET /api/cron/watches` | Blue Chat price alerts & automations. **Unscheduled 2026-12-01** (was `*/5`, 288 runs/day) — route intact; re-add when price-alert subscriptions are active. Auth: CRON_SECRET. |
| `GET /api/cron/hub-index` | Blue Hub Agent Exchange settlement indexer. **Unscheduled 2026-12-01** (was `*/10`, 144 runs/day) — route intact. Auth: CRON_SECRET. |
| `GET /api/cron/hub-providers` | CDP x402 Bazaar seller crawl (~85 pages + 17 KV shards). **Unscheduled 2026-12-01** (was daily) — route intact. Auth: CRON_SECRET. |
| `POST /api/cron/blue-hood/sparkline-refresh` | RH sparkline + detail-warm pass (24 tokens × 3s stagger × 2 passes). **Unscheduled 2026-12-01** (was `*/30`, ~2h compute/day + ~70k KV cmds/mo) — route intact; UI hides sparklines cleanly when absent. Auth: CRON_SECRET. |
| `GET /api/cron/agent-feedback` | ERC-8004 reputation feedback writer for paid job unlocks. **Unscheduled 2026-12-01** (was `*/30`, inert unless `AGENT_FEEDBACK_ENABLED=1`) — route intact. Auth: CRON_SECRET. |
| `GET /api/cron/brief` | Telegram daily morning wallet brief. **Unscheduled 2026-12-01** (was hourly) — route intact. Auth: CRON_SECRET. |
| `GET /api/cron/markets-intel` | Markets Intel unusual-volume Telegram drafts (`maxDuration=300`). **Unscheduled 2026-12-01** (was hourly) — route intact. Auth: CRON_SECRET. |
| `GET /api/cron/x-drafts` | Scheduled @blueagent_ X drafts to Telegram (`/drafts now` still triggers on demand). **Unscheduled 2026-12-01** (was 3×/day) — route intact. Auth: CRON_SECRET. |
| `GET /api/cron/research-loop` | Autonomous builder-research loop; writes `aeon:deep-research` via `setAeonOutput` (26h TTL) and `research:signals:latest` (7h TTL) / `:history` (14d TTL). **Unscheduled 2026-09-05** — route intact, timer removed. Five paid x402 handlers read the Aeon key and each degrades to a generic string when it expires; none fabricates. Auth: CRON_SECRET. |
| `POST /api/cron/blue-hood/brief-worker` | Drains `bh:brief:queue` (A4 brief + chat card + Web Push fan-out per new arrow). **Unscheduled 2026-09-30** with the arrow freeze — nothing new is fired, so nothing is queued. Auth: CRON_SECRET. |
| `GET /api/cron/blue-hood/alert-drain` | Drains `bh:alert:pending` to watchlist subscribers (Telegram DM). **Unscheduled 2026-09-30** with the arrow freeze — only the brief-worker feeds it. Auth: CRON_SECRET. |
| `POST /api/cron/blue-hood/purge?confirm=1` | Wipe all arrow records + reset serial counter. Used before prod launch so `#0001` is the engine's first real arrow. Auth: CRON_SECRET. |
| `POST /api/cron/blue-hood/seed-test-arrow` | Dev-only synthetic arrow (always `origin: "seeded"`, hidden from public feed). Local UI smoke path. Endpoint 404s in prod. |
| `GET /api/hood/llm-health` | Manual poll of Virtuals, the only LLM gateway. Called by `scripts/blue-hood-smoke.ts` (see BH_SMOKE_STRICT). |

## Env dependencies

- `CRON_SECRET` — required for both Blue Hood crons above. Set in Vercel
  project env (same value that gates every other cron here).
- `INTERNAL_SERVICE_KEY` — required for the internal-bypass path the
  poller uses to call M5 / M2 / M3 / D1 / A4 tools. Set in Vercel prod.
- `VIRTUALS_API_KEY` — the LLM gateway for A4 brief attachment. `smoke` warns
  locally when it fails; STRICT mode (CI) hard-fails. `BANKR_API_KEY` used to be
  listed here as a third fallback; Bankr is 403-banned at the account level and has
  zero readers, so it is gone and must not return.
- `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` — Web Push
  fan-out (T-D D3). Generated once with
  `npx web-push generate-vapid-keys` (both keys are base64-url strings;
  `VAPID_SUBJECT` is a `mailto:` URL, e.g. `mailto:blueagent@blueagent.dev`).
  Missing → `pushArrowToAll` logs `[push] VAPID keys missing — skipping
  fan-out` and no-ops; the arrow still fires and the inbox still lists
  it, only the browser notification is suppressed. Rotate by generating a
  new pair, updating Vercel env, and redeploying — existing subscribed
  browsers will silently drop until they re-`Enable alerts`.

## Dev warning — Vercel Cron only fires on production

Localhost + Vercel preview URLs do NOT run the scheduled crons above.
The `vercel.json` entries only activate on the production deployment
under `blueagent.dev`. This means:

- A fresh dev server sees empty `bh:snapshot:latest`, empty
  `bh:spark:*`, empty arrow feed.
- The drift board renders `— · — · —` in the 24h column forever
  until you populate the sparkline cache manually.

**Fix**: `npm run hood:kick-crons` (from `apps/web/`) — POSTs both
`sparkline-refresh` and `poll` with the CRON_SECRET loaded from
`.env.local`. Takes ~3 min (24 tokens × 3s stagger, twice).

Override target with `BH_KICK_TARGET=https://<preview>.vercel.app npm run hood:kick-crons`
to warm a preview deploy against real data.

## Verifying a fresh deploy

1. Push a commit — Vercel picks up `vercel.json` `crons[]` diff on
   deploy. Confirm registration under **Vercel Dashboard → Project →
   Settings → Cron Jobs**.
2. Trigger each once manually:
   `curl -X POST "$URL/api/cron/blue-hood/poll" -H "Authorization: Bearer $CRON_SECRET"`
   `curl -X POST "$URL/api/cron/blue-hood/sparkline-refresh" -H "Authorization: Bearer $CRON_SECRET"`
   `curl -X POST "$URL/api/cron/blue-hood/brief-worker" -H "Authorization: Bearer $CRON_SECRET"` (drains any pending briefs from the last poll)
3. After ~5 min, check the metric strip on `/hood` — TOKENS WATCHED
   should show 24/26, TVL SCANNED > $500k, 24h sparkline columns
   populated.
