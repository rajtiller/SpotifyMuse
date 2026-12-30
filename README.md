# SpotifyMuse

**StatMuse for Spotify.** Ask questions about Spotify streaming stats in plain English and get a sourced, conversational answer, backed by a table, a chart and a link to the kworb.net page every number came from.

> “What is the most streamed song of all time on Spotify?”
> **Blinding Lights** by The Weeknd is the most-streamed song of all time on Spotify, with **5,727,635,948** streams. It's still adding about **1.38M** a day.
> *Data from kworb.net/spotify/songs.html · as of Dec 17, 2026*

SpotifyMuse never makes numbers up. A parser (a free built-in rule-based parser, or optionally Claude) turns the question into a structured query plan; a deterministic executor runs that plan against a database of kworb.net scrapes and writes the answer from the rows it read.

## Features

- **Natural-language questions**: rankings, single-entity lookups, comparisons, charts by market, chart records, biggest gainers and losers, counts with thresholds, and history.
- **Streams per year**: “which song got the most streams in 2027?”. kworb publishes no yearly totals, so SpotifyMuse counts them from its daily snapshots, starting Dec 17, 2026. Years before counting began are answered with that year's releases, and the answer says so.
- **Party game** (`/play`): “Closest Wins”, a multiplayer game. Create a room, share the 3-letter code, and answer free-response questions about real numbers: name a song or artist closest to a target, guess a number, or guess a release year. See [The game](#the-game).
- **Conversation threads**: follow-ups like “what about the UK?”, “and weekly?” or “what about monthly listeners?” reuse the previous question's plan.
- **Answer first, then data**: a headline answer, a sortable-looking data table with “explain this number” tooltips on column headers, a bar or line chart, footnotes, any assumptions it made, and source links with the data date.
- **Clickable entities**: every song and artist links to a detail page (stats, chart positions in every market, chart career, history charts), and has a quick-ask button.
- **Compare mode** (`/compare`): put 2–5 artists or songs side by side, with autocomplete.
- **Export**: copy a shareable link (`/?q=…`), download the table as CSV, or the whole answer as a PNG.
- **Data status page** (`/status`): freshness, row counts, markets and the result of every scraper.
- **Dark and light mode**, responsive down to phone widths, and recent questions saved in the browser.
- **Caching and rate limiting**: answers are cached per data version (an LRU cache, invalidated by each scrape); `/api/ask` is rate-limited per IP.

## Example questions

- What is the most streamed song of all time on Spotify?
- Who has the highest daily streams right now?
- How many streams does Blinding Lights have and how many does it get per day?
- Which songs entered the global top 10 this week?
- Compare the total streams of Taylor Swift and Drake
- Top 10 songs by daily streams in the US yesterday
- What song has spent the most days on the global daily chart?
- Show me the biggest gainers in the last 7 days
- Artist with the most monthly listeners right now
- Top songs by Taylor Swift · How many songs have over 3 billion streams? · Number one song in the UK
- Which song has spent the most weeks in the top 10 of the US weekly chart? · New entries on the US daily chart
- Which artists gained the most monthly listeners today? · Show the stream history of Blinding Lights
- What are the oldest songs with over a billion streams? · Most streamed songs from 2016 · Biggest 80s songs
- Which song got the most streams in 2027? · How many streams did Blinding Lights get in 2027? · Taylor Swift's most streamed songs in 2027
- How many songs from 2024 have over 1 billion streams? · When was Blinding Lights released?
- What is Korn's 10th most streamed song? · Who is the 5th most streamed artist? · Number 5 song in the US
- What are the most streamed albums? · Taylor Swift's most streamed album

## Quick start

Requires Node.js 20+ (22 recommended) and a Postgres database. The free tier of [Neon](https://neon.tech) works well; a local Postgres works too.

```bash
git clone https://github.com/rajtiller/SpotifyMuse.git
```

```bash
cd SpotifyMuse
```

```bash
npm install
```

```bash
cp .env.example .env
```

Then put your database's connection strings in `.env` as `DATABASE_URL` (pooled) and `DIRECT_URL` (direct). With a local Postgres, use the same URL for both.

```bash
npm run setup
```

```bash
npm run dev
```

Open http://localhost:3000.

`npm run setup` creates the tables, imports the bundled snapshot (`prisma/seed/snapshot.json.gz`, so the app works on first run even offline), and then scrapes kworb.net live for the freshest data (about 2 minutes, since requests are spaced 1.5 s apart). Use `npx tsx scripts/seed.ts --offline` to skip the live scrape.

### Optional: Claude for question parsing

**SpotifyMuse is free to run by default.** With no API key, the built-in rule-based parser turns questions into query plans, and it handles the common question shapes above.

If you add a key, Claude parses the question instead, which copes with many more phrasings and follow-ups. It only rewrites the question into a small JSON plan; it never sees the data or writes the numbers. The default model is **Claude Haiku 5.5** (`claude-haiku-5-5`), the cheapest Claude model, at low effort. A question uses roughly 1–2K input and a few hundred output tokens, so this is a fraction of a cent per question. Parsed plans are also cached for an hour, so repeated questions cost nothing.

```bash
ant auth login   # or set ANTHROPIC_API_KEY in .env
```

Override the model with `SPOTIFYMUSE_MODEL` (for larger models, server-side refusal fallbacks are turned on automatically). If a Claude call fails for any reason, the rule-based parser answers instead. Each answer shows which parser was used.

## Data and the daily refresh

All data comes from public pages on [kworb.net](https://kworb.net/spotify/):

| Page | What it provides |
| --- | --- |
| `songs.html` | All-time most-streamed songs: total and daily streams |
| `artists.html` | Artist totals: total, daily, as lead, solo, as feature (published in millions; stored as full numbers) |
| `listeners.html` | Monthly listeners: rank, listeners, daily change, peak rank, peak listeners |
| `country/{market}_daily.html`, `_weekly.html` | Daily and weekly charts: position, change (NEW/RE), days/weeks, peak, times at peak, streams, change, 7-day, total |
| `country/{market}_daily_totals.html`, `_weekly_totals.html` | Chart careers: days/weeks on chart, top-10 runs, peak, biggest single day/week, total chart streams |
| `songs_{year}.html` | Most streamed songs by release year (songs with 100M+ streams, up to 1,000 per year): one page per year from 2010, eras before that (before 1960, the 1960s–1990s, 2000–2004, 2005–2009). Adds release years and totals for ~18,700 songs |
| `albums.html` | Top 200 most streamed albums: total and daily streams |

Markets default to global plus `us, gb, ca, au, de, fr, es, it, br, mx, jp, in, se, nl, ph` (`SCRAPE_COUNTRIES`); totals pages are scraped for `global, us, gb` (`SCRAPE_TOTALS_COUNTRIES`).

**Refreshing.** Every scrape stores a dated snapshot, so history and trend answers grow richer each day.

- `npm run scrape`: scrape everything now (`-- --only songs,chart:global` for a subset, `-- --force` to bypass the 30-minute HTML cache).
- `npm run scheduler`: a long-running worker for self-hosting that scrapes daily at `REFRESH_CRON` (default `20 14 * * *` UTC, after kworb's daily update). Add `-- --now` to also run immediately.
- **GitHub Actions**: `.github/workflows/refresh.yml` scrapes daily at 14:20 UTC on GitHub's free runners and writes straight to the database, whichever host serves the site. It needs the repository secrets `DATABASE_URL` and `DIRECT_URL`; the Actions tab has a "Run workflow" button for a refresh on demand.
- **External scheduler**: `GET /api/cron/refresh` with `Authorization: Bearer $CRON_SECRET` (on serverless hosts, only if functions may run for a few minutes).
- **Manual / admin**: force a refresh over HTTP.

```bash
curl -X POST http://localhost:3000/api/admin/refresh -H "Authorization: Bearer $ADMIN_TOKEN" -H "Content-Type: application/json" -d '{"only":["songs","chart:global"]}'
```

**History.** Daily charts, stream counts and listener counts are kept for `HISTORY_DAYS` (default 45); each day of history takes about 4–5 MB, so this fits Neon's free 0.5 GB. All-time chart totals and the latest values are always kept. Set `HISTORY_DAYS=0` to keep everything.

**Streams per year.** After each scrape, `updateYearlyStreams` stores each song's streams for the current year: its latest all-time total minus its last total of the previous year (zero for a song released this year, once the previous year was tracked). Subtracting totals means a missed day loses nothing. It covers the ~18,700 songs in kworb's all-time and release-year lists, adds about 19,000 small rows a year, and isn't pruned. Counting began Dec 17, 2026, so 2026 covers Dec 17–31 and 2027 is the first full year.

**Being polite.** The scraper identifies itself with a descriptive User-Agent, waits `SCRAPE_DELAY_MS` (1.5 s) between requests, sends conditional requests (`If-None-Match`/`If-Modified-Since`), retries with backoff, and caches pages on disk under `.cache/`. A full run is about 67 requests, once a day.

**Behind an HTTPS proxy?** Node's built-in `fetch` ignores `HTTPS_PROXY` unless you run with `NODE_USE_ENV_PROXY=1` (Node 22.21+).

## Architecture

```
question ──► parser ──────────────► QueryPlan ──► executor ──► Answer ──► UI
             Claude (structured        (Zod)      Prisma        headline, table,
             output) or rule-based                queries       chart, sources
             parser as fallback                      ▲
                                                     │
kworb.net ──► scraper (cheerio) ──► store (upserts, snapshots) ──► Postgres
              daily: cron / scheduler / admin endpoint
```

```
prisma/
  schema.prisma          Data model (see below)
  migrations/            SQL migrations
  seed/snapshot.json.gz  Bundled data so the first run works offline
scripts/
  scrape.ts              npm run scrape
  scheduler.ts           npm run scheduler (daily cron worker)
  seed.ts                npm run db:seed (snapshot import + live scrape)
  export-snapshot.ts     npm run db:export (refresh the bundled snapshot)
src/lib/scraper/
  http.ts                Polite fetch: User-Agent, delay, retries, conditional requests, disk cache
  parse.ts               Header-driven HTML table parsing, numbers, credits, page dates
  sources.ts             Registry of kworb pages and their parsers  ← add new pages here
  store.ts               Upserts, ID linking for songs.html, synthetic-ID reconciliation
  run.ts                 Runs all sources, logs each to ScrapeRun
src/lib/query/
  plan.ts                QueryPlan schema (intents, metrics, filters)
  llm-parser.ts          Claude → QueryPlan
  rule-parser.ts         Regex/heuristic → QueryPlan (fallback, no key needed)
  artist-songs.ts        All of an artist's songs, merged from the all-time and release-year lists
  resolve.ts             Fuzzy song/artist name resolution with popularity tie-breaks
  execute.ts             One function per intent; composes grounded answers
  index.ts               ask(): parse → execute, with caching
src/app/
  page.tsx               Ask experience (thread, examples, history)
  artist/[id], track/[id]  Detail pages
  compare/, status/      Compare mode and data status
  api/ask, api/status, api/suggest, api/admin/refresh, api/cron/refresh
```

### Data model

- `Artist`, `Track`: keyed by Spotify IDs taken from kworb's links; `TrackArtist` holds credits in order (lead first).
- `TrackStat`, `ArtistStat`, `ListenerStat`: one row per entity per data date (the history).
- `ChartEntry`: one row per song per chart (market × daily/weekly × date).
- `ChartTotal`: chart career totals per song and chart (latest values).
- `SongRelease`, `Album`: release years and totals from the release-year lists, and the top albums.
- `YearlyStreams`: streams per song per calendar year, counted by SpotifyMuse from its daily totals.
- `ScrapeRun`: a log of every scrape, used for “last updated” and the status page.

`songs.html` prints plain text with no Spotify IDs, so each row is linked to a known track with the same lead artist and title (from the chart and totals pages). Unlinked rows get a stable synthetic ID (prefixed `x`) and are merged automatically once a chart page supplies the real ID. List pages carry no date, so they take the date of the newest global daily chart, since kworb regenerates them together.

### Query plans

| Intent | Example |
| --- | --- |
| `top_tracks` | most streamed songs (all-time or daily), optionally by an artist |
| `top_artists` | by total streams, daily streams or monthly listeners |
| `chart` | a market's daily/weekly chart; new entries; songs that entered the top N |
| `track_stats` / `artist_stats` | numbers for a named song or artist |
| `compare` | 2+ artists or songs, with a gap, catch-up estimate and history lines |
| `chart_records` | most days/weeks on chart, most top-10 days, biggest single day |
| `movers` | biggest gainers/losers (1-day or 7-day streams, or monthly listeners) |
| `history` | streams, listeners or chart position over stored snapshots |
| `count` | songs over a threshold; an artist's songs on a chart |

Ambiguity is handled by stating the assumption in the answer, for example “"Who" read as an artist” or “No data is stored for that date; showing the closest available date”. Questions outside the data (revenue, YouTube, album sales) get a clear “can't answer” instead of a guess.

### Adding a kworb page

1. Write a parser in `src/lib/scraper/sources.ts` that returns one of the existing record kinds (or add a kind plus a `case` in `store.ts`). `parseMainTable` maps columns by header name, so column order doesn't matter.
2. Register it in `buildSources()` with an id, URL and priority.
3. Add a fixture under `tests/fixtures/` and a test in `tests/parsers.test.ts`.

## The game

“Closest Wins” lives at `/play`. One player creates a room and hosts; others join with the 3-letter code or the invite link (3–12 players works best, but any number from 1 can play). The host picks the number of rounds, the time to answer and the kinds of question.

| Kind | Example | Scored by |
| --- | --- | --- |
| Name a song | “Name a song by Sia with as close to 400M streams as you can, without going over.” | Place: 100, 75, 55, 40, 30… |
| Name an artist | “Name an artist with as close to 25M monthly listeners as you can.” | Place |
| Guess a number | “How many monthly listeners does Drake have?” | Place, by ratio (10% off is 10% off at any size) |
| Guess a year | “What year was Levitating by Dua Lipa released?” | Years off: 100, 60, 30, 10 |

**List mode (the default).** In song and artist rounds, players name as many as they can before time runs out: each answer is added to their list, and only their best one is scored. The round ends early once everyone presses “I'm done”. The reveal shows each player's scored answer and, underneath, the rest of their list with real numbers. The host can switch to one answer each in the lobby. Number and year rounds always take one answer (a list of numbers would make them trivial).

**Song pool.** The host can limit a game to songs from the 2010s, the 2020s, or today's top 200 ("Current hits"). Every question then draws on those songs, named songs must come from them, and named artists need at least one song in the pool. Era pools use kworb's release-year lists, so they cover songs kworb dates (2010 on).

Questions are generated from the latest kworb data, mixing the rules: closest either way, “without going over” (anything over scores 0) and “without going under”. Song questions are sometimes limited to an artist or a release year, and sometimes use one day's streams. Exact answers get a 25-point bonus. Songs and artists can be picked from suggestions or typed freely (“Song by Artist” works); the reveal shows what each answer matched, its real number, and the best possible answer.

**How it runs.** Rooms need connections that stay open, which Netlify can't host, so (as in Beyond Balderdash) a Cloudflare Worker runs one Durable Object per room (`party/server.ts`, using `partyserver`). It holds the game state and runs the pure rules in `src/game/`. When a game starts it asks the website for questions (`POST /api/game/questions`), and when a song or artist round ends it sends the answers to be looked up (`POST /api/game/judge`). The website is set in `wrangler.jsonc` as `SITE_URL`; browsers find the Worker through `NEXT_PUBLIC_PARTYKIT_HOST` in `netlify.toml`.

To run it locally, start the site (`npm run dev`) and, in a second terminal, the room server (`npm run party`, on port 1999). Open http://localhost:3000/play in two browsers to play against yourself.

**Deploying the room server.** `.github/workflows/deploy-game.yml` deploys it whenever `party/`, `src/game/` or `wrangler.jsonc` change on `main`. It needs the repository secrets `CLOUDFLARE_API_TOKEN` (an *Edit Cloudflare Workers* token) and `CLOUDFLARE_ACCOUNT_ID`; until both are set, it skips the deploy. Run it once by hand from *Actions → Deploy game server → Run workflow*. If the Worker's address isn't `spotifymuse-game.raj-tiller-0f6.workers.dev`, change `NEXT_PUBLIC_PARTYKIT_HOST` in `netlify.toml`; if the site's address changes, update `SITE_URL` in `wrangler.jsonc`.

## Deployment

Every setup below uses a hosted Postgres (for example Neon) and the GitHub Action for the daily refresh.

1. **Database**: create a Neon project and copy two connection strings: pooled (`DATABASE_URL`) and direct (`DIRECT_URL`).
2. **Data**: in the GitHub repository, add both as secrets (Settings → Secrets and variables → Actions), then run the "Refresh data" workflow once from the Actions tab. On an empty database it imports the bundled snapshot and then scrapes live.
3. **Site**:
   - **Netlify**: import the repository; `netlify.toml` sets the build (migrations run on each deploy). Add the environment variables `DATABASE_URL`, `DIRECT_URL`, `ADMIN_TOKEN` and, optionally, `ANTHROPIC_API_KEY`.
   - **Vercel**: import the repository and add the same environment variables. No other configuration is needed.
- **Any Node host**: `npm run build && npm start`, plus `npm run scheduler` as a second process (or a system cron running `npm run scrape`).

## Configuration

See `.env.example`: `DATABASE_URL`, `DIRECT_URL`, `HISTORY_DAYS`, `ANTHROPIC_API_KEY` (optional), `SPOTIFYMUSE_MODEL`, `ADMIN_TOKEN`, `CRON_SECRET`, `SCRAPE_COUNTRIES`, `SCRAPE_TOTALS_COUNTRIES`, `SCRAPE_DELAY_MS`, `REFRESH_CRON`, `RATE_LIMIT_PER_MINUTE`, `LOG_LEVEL`.

## Development

```bash
npm test          # parser + rule-parser tests (fixtures are trimmed real kworb pages)
```

```bash
npm run lint      # TypeScript type-check
```

## Credits

All statistics come from [kworb.net](https://kworb.net/), which compiles them from Spotify's public data. SpotifyMuse is not affiliated with Spotify or kworb.net.
