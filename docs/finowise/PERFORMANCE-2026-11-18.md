# BOSS — slow loading after refresh: root cause, fixes, measurements

18 November 2026.

## How it was measured

`tests/perf/boot-bench.js` starts a real server on a store the size of a
working firm's:
- 16 MB of data;
- 2,300 clients, 3,000 leads, 3,000 reviews and 3,000 tasks;
- 40 portfolio uploads of 400 rows each;
- 20,000 audit lines and 60 people.

It signs in and presses refresh several times over a simulated connection
(Chrome's own network throttling), timing from pressing refresh to the first
screen with data on it.

```bash
node tests/perf/boot-bench.js 60 20 3     # latency ms, download Mbps, runs
```

## Root causes, in order of cost

| # | Root cause | Cost on a refresh |
|---|---|---|
| 1 | The loader read **123 stores one after another** (`await sget(...)` in a row, then upload rows 8 at a time), each a full round trip. | ~13 s of the 14.8 s at 60 ms latency; ~41 s at 150 ms |
| 2 | **No compression of data.** nginx compresses pages, not JSON, and Express did not compress anything. | 19 MB downloaded per refresh instead of 0.7 MB |
| 3 | **A refresh wrote to the database.** An old clean-up from the removed "levels" feature deleted `config.departments`, which is now the live department list. A repair then rebuilt it. That meant two saves of `config` per refresh, each answered with the whole 865 KB config. Each save also told **every other open tab** to re-read config. | ~1.3 s per refresh, plus a re-read on every colleague's screen per refresh anyone made. **Also a data bug:** a department nobody was filed under was removed on every refresh. Creation dates and deactivations were lost. |
| 4 | Six more one-by-one reads, only to check whether stores from removed modules still exist. | ~0.4 s |

Not causes (measured):
- **Rendering.** The page script is ready in ~0.3 s, and the work after the
  data arrives takes ~0.3 s.
- **The startup migrations.** They write nothing once applied.
- **Authentication.** `/api/build` and `/config.js` answer in one round trip.
- **The 6 MB page itself.** On a refresh it is revalidated (304 "not
  modified") and not re-downloaded.

So server-side rendering would not have helped: the time was in fetching
data, not in drawing it.

## Fixes

1. **One request for all stores.** `POST /api/storage-batch` (server.js)
   reads many stores at once. Each store goes through the same
   `access.filterRead` as a single read, so nobody sees anything more.
   - The loader (`loadAll`) asks for every store it needs in one request,
     and `sget` takes each from that.
   - The upload rows come in a second request.
   - The prefetched copies are thrown away the moment loading ends, so no
     later read can ever be served from them.
   - If the batch fails, each store is read on its own as before.
2. **Compression.** JSON responses, the page and its scripts are gzipped
   when the browser accepts it, using Node's own zlib (no new dependency,
   nothing compiled).
   - Scripts and the page are compressed once per file version and kept in
     memory.
   - Every refresh still revalidates with an ETag, so a deploy is picked up
     at once.
3. **Opening writes nothing.** The old clean-up removes `departments` only
   when it is the old-format value, never the department list.
4. The removed-module check is part of the single request.

## Results

| Connection | Before | After |
|---|---|---|
| 60 ms latency, 20 Mbps | **14.8 s**, 140 requests, 19 MB | **1.46 s**, 19 requests, 0.73 MB |
| 150 ms latency, 5 Mbps (slow) | **46.5 s** | **3.2 s** |

**Many people at once.** The largest load possible is an admin pulling the
whole 16 MB store:
- one load takes 0.3 s on the server;
- 20 such loads at the same instant all finish within 4.3 s, with no errors.

Staff with own/team/branch scope receive only their rows, so their loads are
smaller.

A refresh no longer writes, so colleagues' screens are no longer sent to
re-read config whenever somebody refreshes.

## Not changed, and why

- **The page is still one 6 MB file** (1.7 MB compressed). A first visit
  downloads it once. Refreshes get "not modified". Splitting it into
  lazily loaded modules would be a rewrite of the application, for a gain
  that is small next to the above.
- **Pagination and server-side search.** The page works on the records it
  holds (already narrowed by the server to what the person may see).
  Paging it would change how every module works. With loading at 1–3 s it
  is not the bottleneck.

## Data safety

- Same stores, same access rules. A test checks that the batch read equals
  single reads for three different people.
- Prefetched data is used only during the load it was fetched for.
- Saves, conflict handling and live updates are untouched.
- Departments a firm created are now kept across refreshes. Departments
  removed by the old clean-up before this fix can be restored by an admin
  from Setup › Version History & Recovery (the history keeps every
  `config` change).

## Tests

- New: `tests/suites/fast-open.js`. It checks that:
  - a refresh makes one batch read and no single reads;
  - a refresh writes nothing;
  - a department with no members survives refreshes with its own creation
    date;
  - the batch read equals single reads, and a missing store comes back as
    null;
  - data, the page and scripts go compressed, and a refreshed script gets
    304.
- `tests/suites/record-access-server.js`: the batch read is narrowed
  exactly as single reads are (Arjun, Omar, Meera).
- `tests/perf/boot-bench.js`: the benchmark above.

## Also in this change

The Approvals button moved from the sidebar to the top bar, left of Ask AI,
with the pending count. Tests updated: `changes-17c.js`, `approvals-page.js`.

## Second round, 18 November (night): a refresh moves only what changed

**Why it could still be slow.** The live server holds 337 stores, against
about 130 in the benchmark. The first round sent all of a person's data in
one compressed request, so every refresh still downloaded, unpacked and
parsed everything. How long that takes grows with the firm's data.

**Fixes**

1. **The browser keeps what it read.** Each store is kept in IndexedDB with a
   fingerprint (SHA-1) of exactly what the server sent.
   - On a refresh the page sends those fingerprints (`have`) with its single
     request.
   - The server compares each one with what it holds this moment, through
     the same access filter, and answers "same" for unchanged stores.
   - Only changed stores are sent. The browser's copy is never used without
     that check, so nothing stale is shown. A test changes a client from
     "another person" between two refreshes and checks the change is on
     screen.
   - The cache is wiped on sign-out and whenever the sign-in page shows. If
     another person signs in on the same browser, it is replaced.
   - Server memory does not grow: only whole-store fingerprints are kept,
     and they are dropped on every write.
2. **The small start-up reads run together.** `/api/build`, connections,
   connectors, attendance and accounts start at once, at the start, instead
   of one after another.
3. **Every load measures itself.** Each step `boot()` waits on is timed
   automatically, and so is every write made before the first screen.
   - One report per load goes to `/api/load-report`, and the last 40 are
     visible at **/api/load-stats**.
   - Reports carry only timings, byte counts and store names: no record and
     no person.
   - `/api/load-stats` also lists the largest stores.
   - This is how a slow open on the live site is diagnosed from its real
     numbers.

**Results** (same benchmark store, steady state after the first visit):

| Connection | 17 Nov | 18 Nov morning | Now |
|---|---|---|---|
| 60 ms, 20 Mbps | 14.8 s | 1.46 s | **0.64 s**, 0.01 MB of data |
| 150 ms, 5 Mbps | 46.5 s | 3.2 s | **~1.2 s** |

On the live site the gain is larger than in the benchmark, because the
unchanged stores are exactly the large ones.

**Tests added** (`tests/suites/fast-open.js`):
- a refresh reuses the browser's stores and the server sends nothing
  unchanged;
- a colleague's change made between refreshes is shown;
- each load reports, with zero writes;
- signing out wipes the browser's copy.
