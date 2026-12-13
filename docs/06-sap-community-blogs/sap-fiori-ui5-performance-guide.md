# SAP Fiori, UI5 and CAP performance guide

A practical guide to finding and fixing the performance problems that make SAP
Fiori feel slow — from launchpad design and browser bootstrapping through OData,
Gateway caches, SAPUI5 async loading and CAP application caching.

- Status: current
- Snapshot: 2026-12-13
- Scope: SAP S/4HANA Fiori launchpad, SAPUI5 applications, classic UIs embedded
  in the launchpad, and CAP Node.js services
- Sources: four SAP Community PDFs in this directory (see
  [Source register](#19-source-register-and-confidence))
- Related: [`docs/02-research/2026-12-13-sap-btp-hana-fiori-performance.md`](../02-research/2026-12-13-sap-btp-hana-fiori-performance.md)
  covers the wider BTP, HANA, ABAP and Node.js performance picture
- Evidence quality: community guidance and single-system measurements, not
  controlled benchmarks. Verify every number and parameter in your own
  landscape before changing production.

> **Read this first.** The sources are SAP Community blog posts. Some are
> several years old, some measurements come from one S/4HANA test system, and
> some code samples contain typos or inconsistent comments. This guide keeps
> the useful reasoning, marks the measurements as directional evidence, and
> corrects obvious code errors. Use the SAP Notes and the current product
> documentation as the authority for version-specific behaviour.

## Contents

1. [How to use this guide](#1-how-to-use-this-guide)
2. [The end-to-end model and a disciplined method](#2-the-end-to-end-model-and-a-disciplined-method)
3. [Lever 1 — design the launchpad for the role](#3-lever-1--design-the-launchpad-for-the-role)
4. [Lever 2 — govern SAP Enterprise Search](#4-lever-2--govern-sap-enterprise-search)
5. [Lever 3 — size and constrain embedded analytics](#5-lever-3--size-and-constrain-embedded-analytics)
6. [Lever 4 — tune launchpad configuration with evidence](#6-lever-4--tune-launchpad-configuration-with-evidence)
7. [Lever 5 — keep classic UIs healthy](#7-lever-5--keep-classic-uis-healthy)
8. [Lever 6 — manage Gateway caches and housekeeping](#8-lever-6--manage-gateway-caches-and-housekeeping)
9. [Lever 7 — treat clients, devices and network as part of the stack](#9-lever-7--treat-clients-devices-and-network-as-part-of-the-stack)
10. [Lever 8 — write UI5 code that does not waste the stack](#10-lever-8--write-ui5-code-that-does-not-waste-the-stack)
11. [Lever 9 — size from concurrency, throughput and bandwidth](#11-lever-9--size-from-concurrency-throughput-and-bandwidth)
12. [Lever 10 — patch, read SAP Notes and regression-test](#12-lever-10--patch-read-sap-notes-and-regression-test)
13. [Architecture considerations for S/4HANA](#13-architecture-considerations-for-s4hana)
14. [Async loading in SAPUI5 — deep dive](#14-async-loading-in-sapui5--deep-dive)
15. [CAP application caching with cds-caching — deep dive](#15-cap-application-caching-with-cds-caching--deep-dive)
16. [Measurement toolkit](#16-measurement-toolkit)
17. [Role-based checklists](#17-role-based-checklists)
18. [Anti-patterns](#18-anti-patterns)
19. [Source register and confidence](#19-source-register-and-confidence)
20. [Appendix — performance review template](#20-appendix--performance-review-template)

## 1. How to use this guide

Start from the symptom, not from a favourite parameter. The same "slow Fiori"
complaint can be a launchpad design problem, a browser CPU problem, a missing
cache, a chatty OData service or an oversized analytical query.

| Symptom                                                     | Start with                                                 |
| ----------------------------------------------------------- | ---------------------------------------------------------- |
| Login to the launchpad takes seconds                        | §3, §6, §8, §9                                             |
| First screen of an app takes seconds                        | §10, §14, §8                                               |
| Screen renders, then the table or chart takes seconds       | §8, §10, §15                                               |
| Search is slow or HANA CPU spikes                           | §4                                                         |
| Analytical app consumes huge HANA memory                    | §5, §11                                                    |
| Classic transaction embedded in the launchpad is slow       | §7                                                         |
| CAP service is slow because a remote API is slow            | §15                                                        |
| Only some users are slow                                    | §3, §9 — role assignment, tiles, device, network, location |
| First logon after a transport or patch is slow              | §8, §12                                                    |
| Batch or month-end activity slows interactive users         | §11, §13                                                   |
| Performance is fine in the office but bad at home or abroad | §9, §13 — latency and bandwidth, not just server CPU       |

Three rules apply everywhere:

1. **Measure the whole path before tuning one link.** A fast HANA query cannot
   compensate for a blocked browser main thread or a 300 ms network round trip.
2. **Change one variable at a time.** Record the baseline, the change and the
   result. Several source anecdotes describe teams that changed parameters and
   code together and could not attribute the gain.
3. **Measure cold and warm.** Cache state changes the answer. A launchpad that
   takes 12 seconds cold may take 4 seconds warm; users experience both.

## 2. The end-to-end model and a disciplined method

The source series defines performance as the **total effectiveness of a
computer system**, including throughput, individual response time and
availability. That definition matters: tuning one component can move the
bottleneck somewhere else without improving the user's experience.

A Fiori request crosses these layers:

```text
User / device
   │  CPU, memory, browser, display, power saving
   ▼
Network
   │  latency, bandwidth, VPN, proxy, Wi-Fi, distance
   ▼
SAP Fiori launchpad shell
   │  bootstrap, theme, tiles, target mapping, search
   ▼
SAPUI5 application
   │  resources, views, models, bindings, rendering, long tasks
   ▼
OData / Gateway / RAP
   │  $select, $filter, $expand, paging, batch, metadata, serialisation
   ▼
ABAP application server
   │  work processes, internal tables, buffers, RFC, locks, authorisations
   ▼
SAP HANA
   │  memory, column store, plan quality, indexes, workload class, locks
```

The source article puts the method bluntly: _"It's no good tuning the engine if
you have a flat tire."_ Run an end-to-end performance trace first, identify
where the bottleneck is, and only then choose a resolution.

### 2.1 The question to ask at each layer

| Layer            | Question                                                                     | First evidence                                          |
| ---------------- | ---------------------------------------------------------------------------- | ------------------------------------------------------- |
| Device / browser | How many bytes and long tasks before the user can act?                       | Browser Performance and Network panels; CPU throttling  |
| Network          | How far away is the server, and what is the round-trip time?                 | Network panel, `ping`/`traceroute`, SAP Note 2240690    |
| Launchpad        | How many tiles, roles, themes and search connectors are loaded?              | `STATS_FE`, browser trace, launchpad configuration      |
| UI5 app          | Is the app loading synchronously, rendering too much or blocking the thread? | UI5 Support Assistant, Performance panel, Network panel |
| OData / Gateway  | How many round trips, how much payload, and is metadata cached?              | Network panel, `/IWFND/TRACES`, ST05                    |
| ABAP             | Is the work set-based, or is a loop doing row-by-row database calls?         | ST03N/STAD, SAT, ST05                                   |
| HANA             | Is the plan sensible, is memory healthy, is the statement competing?         | PlanViz, HANA cockpit, `M_*` views                      |
| CAP / Node.js    | Is the event loop free, are caches bounded, are external calls timing out?   | Logs, metrics, event-loop lag, cache statistics         |

### 2.2 The measurement loop

1. **Define the scenario.** One user, one role, one app, one action, one time
   window. "The launchpad is slow" is not a scenario.
2. **Capture a baseline.** Record cold and warm load, p50 and p95, payload size,
   request count, browser long tasks and backend time.
3. **Split the time.** Attribute each large slice to a layer. Do not tune a
   layer that owns 5% of the response time.
4. **Fix the largest slice.** Prefer removing work, data and round trips over
   buying more hardware.
5. **Re-measure the same scenario.** Use the same user, device class, cache
   state and data volume.
6. **Write down the result.** Update the baseline so the next change starts
   from evidence, not memory.

A useful baseline table is in the [appendix](#20-appendix--performance-review-template).

### 2.3 The ten levers at a glance

| #   | Lever                                          | First action                                                         | Evidence to collect                              |
| --- | ---------------------------------------------- | -------------------------------------------------------------------- | ------------------------------------------------ |
| 1   | Design the launchpad for role                  | Remove unused tiles; adopt Spaces and Pages where supported.         | Role count, tile count, cold/warm login trace.   |
| 2   | Govern Enterprise Search                       | Restrict search connectors by business role.                         | HANA CPU during search, result relevance.        |
| 3   | Constrain embedded analytics                   | Cap data volume and time range; size HANA for analytical throughput. | Queries per page, HANA memory and CPU.           |
| 4   | Tune launchpad configuration                   | Baseline; change one parameter; re-measure the same role.            | `STATS_FE` cold/warm result.                     |
| 5   | Keep classic UIs healthy                       | Patch Unified Rendering; use a supported browser.                    | Separate trace for the classic screen.           |
| 6   | Manage caches and housekeeping                 | Enable metadata caching; schedule index jobs; run cleanup.           | Metadata token, job duration, table growth.      |
| 7   | Treat clients and network as part of the stack | Set a device/browser standard; test with CPU and network throttling. | Long tasks, round-trip time, KB per interaction. |
| 8   | Write efficient UI5 code                       | Async bootstrap, async views, OData V2/V4, `$select`.                | UI5 Support Assistant, Performance panel.        |
| 9   | Size from concurrency                          | Use Quick Sizer and the bandwidth formula with measured inputs.      | p95 response time, HANA CPU/RAM, bandwidth.      |
| 10  | Patch and read SAP Notes                       | Maintain a version matrix; read performance-restriction notes.       | Regression baseline after every patch.           |

## 3. Lever 1 — design the launchpad for the role

SAP Fiori is a role-based model, not a one-to-one replacement for the SAP GUI
menu. The source article calls launchpad design "often the most underestimated
aspect" of a Fiori implementation. When every user receives every tile, the
launchpad becomes a catalogue instead of a workspace.

The source's strongest example is a login trace for a user with a very large
number of roles:

| Scenario                        | Login performance (source measurement) |
| ------------------------------- | -------------------------------------- |
| Poorly designed workspace       | ~48.4 seconds                          |
| More reasonable role assignment | ~4.5 seconds                           |
| Improvement                     | nearly 90%                             |

The measurement is from the author's system and should be treated as
directional, but the mechanism is real: more roles mean more target mappings,
more tiles, more metadata and more browser work before the user can act.

### 3.1 Design principles

The source reproduces a set of SAP Activate launchpad design principles. They
are as much performance rules as UX rules:

| Principle                 | What it means                                                               | Performance effect                                        |
| ------------------------- | --------------------------------------------------------------------------- | --------------------------------------------------------- |
| **Keep the page lean**    | A page should contain the apps a user needs, not every app they can access. | Fewer tiles, fewer requests, less rendering.              |
| **Only frequently used**  | Remove apps that are used rarely; provide an exception path for them.       | Less metadata and fewer target mappings at login.         |
| **Sort by frequency**     | Put the most-used apps first within a section.                              | Faster task completion; less searching.                   |
| **Insight before action** | Analytical tiles that help prioritise work belong before action tiles.      | Users act on the right work instead of opening many apps. |
| **Focus on efficiency**   | Keep related actions in context; do not add unnecessary navigation.         | Fewer round trips and screen loads.                       |
| **New before old**        | Prefer the new app over the classic transaction when both exist.            | Newer apps usually have better Fiori integration.         |
| **Logical groupings**     | Group by business topic, not by organisational accident.                    | Less scrolling and fewer wrong turns.                     |
| **Avoid duplicate apps**  | One business object should not appear as several near-identical tiles.      | Less clutter and fewer redundant launches.                |
| **Avoid display tiles**   | Prefer numeric, trend or analytical tiles over decorative display tiles.    | Display tiles add visual cost without adding action.      |

The source's practical limits: aim for **no more than ~25 apps per page** and
use multiple pages for larger role portfolios. A page is not a folder for
everything a role can technically access.

### 3.2 Prefer Spaces and Pages over groups

Older launchpads used groups. The source states that groups are deprecated and
recommends adopting **Spaces and Pages** as soon as the release supports them.
The hierarchy is:

```text
Business role
   └── Space
        └── Page
             └── Section
                  └── Tile / app
```

Spaces and Pages let a user see only the pages relevant to their role, whereas
a group-based home page can expose a much larger set of apps at once. The source
also notes that the newer design can improve performance because the user only
loads the visible page rather than the full group overview.

### 3.3 Launchpad design checklist

- [ ] Map each business role to the tasks it actually performs.
- [ ] Remove unused and duplicate tiles.
- [ ] Keep each page to roughly 25 apps or fewer.
- [ ] Use sections and pages instead of one long page.
- [ ] Put high-frequency apps first.
- [ ] Prefer standard Fiori apps over classic transactions.
- [ ] Use analytical tiles only where they change a decision.
- [ ] Test with a real user who has several roles, not with an administrator.
- [ ] Measure cold and warm login for the heaviest role.
- [ ] Revisit role design after go-live; roles grow over time.

## 4. Lever 2 — govern SAP Enterprise Search

SAP Enterprise Search is a powerful launchpad feature, but it is not a
general-purpose internet search engine. If every search connector is available
to every user, the search can scan data the user does not need and should not
see.

The source describes a live-system test in which two colleagues repeatedly
searched the same criteria. HANA CPU rose by about **75% over roughly two
minutes**, just from Enterprise Search. The same section describes a customer
who had left all search connectors enabled for all users; a project manager
could search for bank information that should not have been visible. That is a
security problem first and a performance problem second.

### 4.1 What to do

1. **Map search connectors to business roles.** A user should search the object
   types needed for their job, not the whole system.
2. **Remove unused connectors.** Every connector adds search surface and
   potential query load.
3. **Test with a non-privileged user.** Confirm that the result set is both
   relevant and authorised.
4. **Monitor HANA CPU during search.** Search can be a heavy analytical
   workload disguised as a simple input field.
5. **Review search object access regularly.** Role changes and new connectors
   creep in after go-live.

The source points to SAP Community material on limiting search object access in
the Fiori launchpad. Search governance belongs in the launchpad role design,
not in a separate security review at the end of the project.

## 5. Lever 3 — size and constrain embedded analytics

SAP Embedded Analytics is often underestimated. The source describes customers
who discover it late, after hardware and training decisions are already made,
and then use overview pages for reporting they were never designed to handle.

The cautionary example: a telecommunications customer let business users run
**10 years of data** through an overview page. The result was massive HANA
memory and CPU consumption — in the region of **1 TB of HANA RAM per user** in
the source's example. The author's point is not that Fiori cannot display the
data; it is that an overview page is not the right tool for a 10-year detail
report.

### 5.1 Analytical sizing is throughput sizing

A transactional Fiori app is often sized by concurrent users. An analytical app
must be sized by **queries and data volume**. An overview page can contain up to
20 cards, each executing two queries, which means **40 parallel queries** against
HANA for a single user interaction. A handful of analysts can therefore consume
more database resources than a much larger group of transactional users.

### 5.2 Keep the tool fit for purpose

- Use overview pages for curated, aggregated, decision-oriented information.
- Use a reporting or analytics tool for large, free-form, historical analysis.
- Apply default filters and restrict the data volume before the query reaches
  HANA.
- Aggregate in the database; do not transfer detail rows to the browser and sum
  them there.
- Test analytical apps with realistic data volumes and concurrent analysts.
- Size HANA for the analytical workload, not only for transactional users.

### 5.3 Design Studio deprecation

The source notes that most SAP Design Studio apps are no longer supported and
are removed from SAP S/4HANA 2022. It recommends the **ABAP Web Dynpro Grid**
for drill-down reports, with more features than the Design Studio versions. See
SAP Note **3081996** — _Deprecation of SAP Design Studio Apps in SAP S/4HANA
2021_.

### 5.4 Embedded analytics checklist

- [ ] Classify each analytical app as operational, tactical or exploratory.
- [ ] Cap the time range and result set by default.
- [ ] Push aggregation to CDS/HANA.
- [ ] Count the queries per card and per page.
- [ ] Load-test with several analysts at once.
- [ ] Monitor HANA memory and CPU during user acceptance testing.
- [ ] Replace unsupported Design Studio content.
- [ ] Train users in the intended use case; a fast query cannot fix a bad question.

## 6. Lever 4 — tune launchpad configuration with evidence

The launchpad exposes parameters that change how the shell loads and renders.
The source measured several of them on an S/4HANA 2021 system. The author is
explicit that these are **cached scenarios**, from one system, and are not a
benchmark or a universal recommendation. Treat them as hypotheses to test.

| Property                           | Value tested | Source result | Directional reading                         |
| ---------------------------------- | ------------ | ------------- | ------------------------------------------- |
| `HOMEPAGE_GROUPSELECTIONBAR_MODE`  | `tabs`       | ~8.49 s       | Tabs were faster than scroll in this test   |
| `HOMEPAGE_GROUPSELECTIONBAR_MODE`  | `scroll`     | ~11.20 s      | More content rendered / scrolled at once    |
| `SPACES`                           | `true`       | ~7.48 s       | Spaces mode was faster than home page       |
| `SPACES`                           | `false`      | ~9.94 s       | Classic home page                           |
| `SPACES_MYHOME`                    | `true`       | ~5.99 s       | Slightly faster in this test                |
| `SPACES_MYHOME`                    | `false`      | ~6.36 s       | Difference is small; test with real content |
| `HOMEPAGE_BACKGROUNDSHAPES`        | `true`       | ~6.41 s       | Background shapes add rendering work        |
| `HOMEPAGE_BACKGROUNDSHAPES`        | `false`      | ~4.43 s       | Hiding them was faster                      |
| Theme `Quartz`                     | —            | ~4.11 s       | Similar to Belize in this test              |
| Theme `Belize`                     | —            | ~4.11 s       | Similar to Quartz in this test              |
| Theme `Quartz` high-contrast black | —            | ~4.82 s       | Slightly slower in this test                |
| Theme `Belize` high-contrast black | —            | ~4.14 s       | Similar to standard themes                  |

The source also measured classic-UI navigation parameters:

| Property                 | Value   | Scenario                     | Source result |
| ------------------------ | ------- | ---------------------------- | ------------- |
| `NAVIGATION_GUI_INPLACE` | `false` | Bank Accounts Display, F9K3  | ~5.51 s       |
| `NAVIGATION_GUI_INPLACE` | `true`  | Bank Accounts Display, F9K3  | ~4.21 s       |
| `NAVIGATION_WDA_INPLACE` | `false` | Financial Status, Book Value | ~11.62 s      |
| `NAVIGATION_WDA_INPLACE` | `true`  | Financial Status, Book Value | ~7.35 s       |

### 6.1 How to use these results

1. Confirm the parameter exists and is supported in your release. The source
   used the _SAP Fiori Launchpad Configuration Parameters_ guide for S/4HANA
   2021 FPS01.
2. Record the current value and the baseline for a representative role.
3. Change one parameter.
4. Keep the cache state consistent between measurements; state whether the run
   is cold or warm.
5. Re-measure the same user, app and time window.
6. Check UX, accessibility and user preference, not only milliseconds. Tabs may
   be faster but less discoverable; high-contrast themes may be required.

Do not copy every "faster" value into production. A launchpad parameter that
wins on a test system can lose on a different role mix, device fleet or network.

## 7. Lever 5 — keep classic UIs healthy

Fiori has not replaced every transaction. Most launchpads coexist with classic
SAP GUI for HTML, Web Dynpro ABAP and Unified Rendering content. Users
experience those screens through the same browser, so their performance still
matters.

Key source points:

- **SAP GUI for HTML has limitations.** SAP documents them per release. The
  source cites SAP Notes **314568** (functionality/limitations) and **3143031**
  (S/4HANA 2021 limitations).
- **Internet Explorer has memory leaks** that the framework cannot avoid. The
  source recommends a modern browser such as Chrome, especially in terminal
  server scenarios (for example Windows Terminal Services). See SAP Note
  **2163772**.
- **Unified Rendering** is the SAP-owned HTML/JavaScript rendering layer used by
  Web Dynpro ABAP, SAP GUI for HTML, BSP and HTMLB. Its restrictions are
  documented in SAP Note **1927011**; cumulative patches in SAP Note
  **2500800**.
- **In-place navigation** can be faster than opening a new browser window or
  tab. The source's tests show a meaningful difference for both SAP GUI for HTML
  and Web Dynpro ABAP (see the table in §6).

### 7.1 Classic UI checklist

- [ ] Patch Unified Rendering and the relevant UI technology.
- [ ] Use a supported, modern browser; avoid IE for terminal-server users.
- [ ] Test classic transactions from the launchpad, not only from SAP GUI.
- [ ] Prefer in-place navigation where the UX and security model allow it.
- [ ] Review SAP GUI for HTML limitations before blaming the network.
- [ ] Check Web Dispatcher and ICM sizing for classic UI traffic.
- [ ] Measure the classic screen separately from the launchpad shell.

## 8. Lever 6 — manage Gateway caches and housekeeping

Fiori is a web application, so caching is part of the performance model. The
source identifies several caches and housekeeping jobs that are easy to
misunderstand:

| Cache / job                      | What it does                                                        | Why it matters                                                |
| -------------------------------- | ------------------------------------------------------------------- | ------------------------------------------------------------- |
| Browser cache                    | Stores static resources and responses according to cache headers.   | Avoids repeated downloads; stale entries cause old behaviour. |
| SAP Fiori Front-End Server cache | UI2 application index, metadata and related content.                | Reduces server work but must be invalidated after changes.    |
| ICM cache                        | SAP NetWeaver Internet Communication Manager resource cache.        | Saves processing when a resource is already cached.           |
| OData metadata cache             | Caches `$metadata` so apps do not fetch and parse it on every load. | Large effect on first-screen time.                            |
| Gateway tables and statistics    | `/IWFND/L_MET_DAT`, `/IWFND/SU_STATS` and related data.             | Uncontrolled growth wastes disk and slows housekeeping.       |

### 8.1 Cache buster jobs

The source names two important jobs:

- **`/UI5/APP_INDEX_CALCULATE`** — calculates the SAPUI5 application index.
  SAP Note **2449635**.
- **`/UI5/UPD_ODATA_METADATA_CACHE`** — updates the OData metadata cache.

Scheduling matters. The default is every 15 minutes, but a **full calculation**
can run longer than the interval. If jobs overlap, the system can spend its time
re-indexing instead of serving users. The source describes customers who used
"full calculation" repeatedly and created performance problems because the job
never finished before the next one started.

After a change that affects Fiori apps, use the appropriate cache cleanup rather
than clearing everything. SAP Note **2319491** covers cache cleanup after
changes.

### 8.2 Metadata cache

Metadata caching is one of the cheapest wins in a Fiori app. The source's test
shows a load time of about **14.6 seconds with metadata caching disabled** and
**12.74 seconds with it enabled** — roughly a 13% improvement in that scenario,
before considering the reduced backend load.

Check that the metadata cache token is present in the request URL in the
browser's Network panel. In the backend, transaction **`/iwfnd/med_activate`**
shows and activates metadata cache settings. If metadata is fetched on every
navigation, the cache is not doing its job.

### 8.3 Housekeeping

`/IWFND/R_SM_CLEANUP` purges data collected by the Gateway. The source cites
SAP Notes **2499354** (report documentation) and **2385250** (rapid growth of
Gateway tables such as `/IWFND/L_MET_DAT` and `/IWFND/SU_STATS`). If cleanup jobs
cannot finish before the next run, logging and statistics tables grow, disk
space is wasted, and CPU is spent aggregating data nobody reads.

The opposite failure also exists: clearing the UI2 cache every week "to be
safe" makes performance worse, because every user must rebuild caches that were
already warm. Clear a cache because you changed something it contains, not on a
calendar.

### 8.4 Cache and housekeeping checklist

- [ ] Confirm OData metadata caching is active.
- [ ] Check the metadata cache token in the browser Network panel.
- [ ] Schedule application-index and metadata-cache jobs off-peak.
- [ ] Avoid overlapping full calculations.
- [ ] Monitor job runtime and completion, not only job start.
- [ ] Run Gateway cleanup regularly and check table growth.
- [ ] Invalidate only the cache affected by a change.
- [ ] Document which transport or patch requires which cache action.
- [ ] Measure cold and warm load after any cache change.

## 9. Lever 7 — treat clients, devices and network as part of the stack

A Fiori app runs on a browser, on a device, over a network. The source's client
tests are a reminder that server tuning cannot fix a slow client.

### 9.1 Device CPU

The source tested an uncached launchpad login on a modern laptop and then applied
Chrome CPU throttling:

| Scenario          | Login performance (source measurement) |
| ----------------- | -------------------------------------- |
| No CPU throttling | ~10.6 seconds                          |
| 6× CPU throttling | ~24.4 seconds                          |

The 6× slowdown is a rough stand-in for an older or heavily loaded device. The
lesson: a Fiori rollout needs a device standard. An application that is fast on a
developer laptop can be painful on a five-year-old office PC, a terminal server
or a low-power tablet.

### 9.2 Browser

The source compared browsers for the same user:

| Browser            | Login performance (source measurement) |
| ------------------ | -------------------------------------- |
| Google Chrome 104  | ~4.57 seconds                          |
| Microsoft Edge 104 | ~5.02 seconds                          |
| Firefox 104        | ~7.4 seconds                           |

These numbers are old and not a browser recommendation. They show that the
browser and its version are part of the performance baseline. Use the browser
versions supported by your SAP release, keep them current, and test the actual
browser mix in your organisation.

Internet Explorer is a special case: the source cites memory leaks that the
framework cannot avoid and recommends a modern browser, especially for terminal
server users. See SAP Note **2163772**.

### 9.3 Network and bandwidth

Fiori requires more bandwidth than SAP GUI. The source estimates bandwidth from
four inputs:

```text
Estimated bandwidth (Mbps) =
  concurrent users × (60 / think time in seconds) × KB per interaction
  × 0.25 / 1024
```

The source's example: **500 peak concurrent users**, **10 seconds think time**,
**20 KB per interaction**, calculation factor **0.25** → **~14.6 Mbps**. The
same table notes that a typical think time is around 30 seconds and an average
interaction is often 10–25 KB, but analytical load can be much higher.

Use ST03N/STAD and real measurements for the KB-per-interaction value. Then add
headroom for peak windows, retries, VPN overhead and future growth. SAP Notes
**1612245** (front-end hardware requirements), **2240690** (front-end network
bandwidth sizing) and **1888428** (sizing SAP GUI for HTML) are the reference
points named by the source.

### 9.4 Client and network checklist

- [ ] Define a minimum device and browser standard for Fiori users.
- [ ] Test with CPU throttling and a realistic network profile.
- [ ] Measure from the user's location, not only from the data centre.
- [ ] Check VPN, proxy, reverse proxy and Cloud Connector hops.
- [ ] Measure KB per interaction with ST03N/STAD.
- [ ] Size bandwidth for peak concurrency, not average headcount.
- [ ] Avoid Internet Explorer for terminal-server and long-running sessions.
- [ ] Refresh devices on a planned cycle; old CPUs dominate scripting time.
- [ ] Monitor client-side long tasks, not only server response time.

## 10. Lever 8 — write UI5 code that does not waste the stack

The source is direct: custom code is only as good as its developers, and no
amount of system tuning makes up for fundamentally poor code. For freestyle
applications, the minimum review baseline is the **SAPUI5 SDK Performance: Speed
Up Your App** guidance.

### 10.1 The main code-level levers

| Lever                           | What to do                                                          | Why it matters                                              |
| ------------------------------- | ------------------------------------------------------------------- | ----------------------------------------------------------- |
| **Metadata caching**            | Keep OData metadata cached; verify the cache token.                 | Avoids fetching and parsing `$metadata` on every load.      |
| **Asynchronous module loading** | Use `sap.ui.define` and async bootstrap; avoid synchronous loading. | Frees the browser to load dependencies in parallel.         |
| **Async XML views**             | Set `rootView.async` or use `XMLView.create()`.                     | Avoids blocking the UI thread while the view is parsed.     |
| **OData V4 over V2**            | Prefer OData V4 where the backend and app support it.               | Better performance and a more modern programming model.     |
| **OData model preload**         | Set `preload: true` and use `metadataLoaded()`.                     | Starts metadata loading in parallel with component preload. |
| **Network request review**      | Inspect slow requests, payloads and response times in DevTools.     | Finds chatty services and oversized responses.              |
| **UI5 Support Assistant**       | Run it and fix the performance rules it reports.                    | Catches common anti-patterns with contextual guidance.      |
| **Runtime profiling**           | Use the Chrome Performance panel, not only the Network panel.       | Separates loading from scripting, rendering and painting.   |
| **Interaction tracking**        | Use SAPUI5 interaction tracking where available.                    | Measures what users actually wait for.                      |

On Windows, the UI5 Support Assistant opens with **Ctrl+Alt+Shift+P**.

The source also names UI5ers Buzz #47 (Performance Checklist for UI5 Apps) and
UI5ers Buzz #50 (The Loading Evolution) as further reading. Part 2 of the Fiori
series adds the SAPUI5 performance checklist, "Speed Up Your App", "Performance
Issues", the Chrome DevTools Performance Profiler tutorial, "Evolved Web Apps
with SAPUI5" and SAPUI5 interaction tracking.

### 10.2 Metadata caching in practice

The source's example shows the effect clearly:

| Metadata cache | Load time (source measurement) |
| -------------- | ------------------------------ |
| Disabled       | ~14.6 seconds                  |
| Enabled        | ~12.74 seconds                 |

The exact numbers depend on the app and network. The mechanism does not: every
navigation that refetches metadata pays for a request, parsing and model
initialisation that could have been cached.

### 10.3 UI5 code review checklist

- [ ] No synchronous XHR or synchronous module loading.
- [ ] Bootstrap uses `data-sap-ui-async="true"`.
- [ ] Initialisation is in a module referenced by `data-sap-ui-oninit`.
- [ ] XML views are created asynchronously.
- [ ] OData V2/V4 models are used; V1 is not used for new work.
- [ ] `preload: true` is set only where the model is needed at startup.
- [ ] `metadataLoaded()` is used instead of relying on a one-time event.
- [ ] Lists use `$select`, `$filter`, `$top`/`$skip` and growing thresholds.
- [ ] No `SELECT *` equivalent in OData: request only visible fields.
- [ ] Large JSON models are not copied or deep-cloned per request.
- [ ] Formatters and bindings do not run repeatedly over large collections.
- [ ] Unused models, bindings and controls are destroyed.
- [ ] Third-party libraries are bundled intentionally, not loaded globally.
- [ ] UI5 Support Assistant reports no unresolved performance findings.
- [ ] Cold and warm load are measured on a throttled profile.

## 11. Lever 9 — size from concurrency, throughput and bandwidth

Sizing is frequently missed. The source lists the main drivers:

- number of concurrent users;
- front-end network bandwidth;
- SAP Web Dispatcher sizing;
- SAP Cloud Connector sizing;
- application server CPU and RAM;
- HANA memory and CPU, especially for analytical apps.

The source uses the **SAP Quick Sizer** for the sizing exercise. For
transactional apps, the focus is CPU and application-server RAM; HANA RAM is
driven mainly by table-data throughput. Analytical apps are the exception and
need their own HANA memory model.

SAP Fiori apps are largely stateless: a logged-in user is not necessarily an
active user. Size for **concurrently active users** at peak, not for the number
of accounts in the user master.

### 11.1 Transactional versus analytical sizing

For transactional apps, user-based sizing with a mix of users and transactions
is usually enough. For analytical apps, use a **throughput-based** approach:

- Count the queries per card, per page and per interaction.
- Multiply by concurrent analysts.
- Add the cost of parallel queries and large result sets.
- Size HANA memory for the largest realistic query, not the average.
- Test with production-like data volumes.

The source's example of 20 cards × 2 queries = 40 parallel queries is a useful
sanity check. If one user can generate 40 queries, a "small" group of analysts
can generate a large database workload.

### 11.2 Front-end bandwidth

Use the formula in §9.3 with measured values:

```text
Mbps = users × (60 / thinkTimeSeconds) × KBPerInteraction × 0.25 / 1024
```

Add headroom for:

- peak periods and month-end;
- analytical apps with larger payloads;
- VPN and proxy overhead;
- retries and unstable connections;
- future user and app growth.

### 11.3 Sizing checklist

- [ ] List all apps and technical components in scope.
- [ ] Classify greenfield, delta or additional-system sizing.
- [ ] Estimate peak concurrent users, not total accounts.
- [ ] Estimate think time and KB per interaction from ST03N/STAD.
- [ ] Count analytical queries and data volume.
- [ ] Size HANA for the analytical worst case.
- [ ] Size Web Dispatcher, ICM and Cloud Connector.
- [ ] Load-test the end-to-end path.
- [ ] Monitor after go-live and adjust before the next peak.

## 12. Lever 10 — patch, read SAP Notes and regression-test

Many performance fixes arrive through patches. The source recommends keeping
support and patching up to date, and names a set of notes that are worth
checking before deep tuning.

| SAP Note | Topic                                                                            | Use it for                                                       |
| -------- | -------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| 3090070  | S/4HANA 2021 FPS0 performance restrictions                                       | Know which scenarios have known higher response times.           |
| 2881803  | FAQ: S/4HANA Fiori Best Practices — Collective Note                              | Find details and resolutions across Fiori apps.                  |
| 2916959  | Fiori Performance Troubleshooting                                                | General troubleshooting guidance: network, browser, SAPUI5, etc. |
| 2500800  | Cumulative patches for Unified Rendering                                         | Keep the HTML framework for classic UIs current.                 |
| 2217489  | Maintenance and Update Strategy for SAP Fiori Front-End Server                   | Plan FES maintenance and upgrades.                               |
| 3033053  | FLP performance issue at first logon: inefficient hash table access              | Investigate first-logon launchpad delays.                        |
| 1801618  | Performance tuning guidelines for SAP NetWeaver Gateway                          | Tune Gateway and OData processing.                               |
| 3029431  | SAP Fiori launchpad loading performance for spaces mode                          | Check spaces-mode loading behaviour.                             |
| 2943781  | Is the usage of SAP's Content Delivery Network for on-premise systems permitted? | Decide whether a CDN is allowed.                                 |
| 1612245  | Frontend hardware requirements for browser-based SAP UI                          | Set client hardware expectations.                                |
| 2240690  | Frontend network bandwidth sizing for SAP Fiori apps and S/4HANA                 | Size the network.                                                |
| 1888428  | Sizing for SAP GUI for HTML                                                      | Size classic UI traffic.                                         |

Additional notes named by the sources:

| SAP Note | Topic                                                                  |
| -------- | ---------------------------------------------------------------------- |
| 2629143  | Best practices for gathering Fiori usage statistics                    |
| 2267692  | Shared memory usage in SAP Gateway Foundation                          |
| 2007212  | Tuning SAP Web Dispatcher and ICM for high load                        |
| 2327539  | How to create an SE30 trace for a Web Dynpro ABAP application          |
| 2689405  | FAQ: S/4HANA performance best practices — collective note              |
| 2658822  | Release notes for SAP GUI for HTML                                     |
| 2981366  | How to use FESR logging in ITS WEBGUI (SAP GUI for HTML)               |
| 2504011  | SAP GUI for HTML: Unified Rendering update — instructions and forecast |
| 2050838  | SAP Screen Personas — limitations, restrictions and behaviour          |

The source also points to the SAP Fiori for S/4HANA best-practices material for
upgrades and patch application. Patching is not only about new features: it is
how known performance defects leave the system.

### 12.1 Patch and regression checklist

- [ ] Maintain a version matrix: S/4HANA, FES, SAPUI5, Unified Rendering, browser.
- [ ] Read the performance restrictions note for every release.
- [ ] Read the collective Fiori best-practices note before go-live.
- [ ] Patch Unified Rendering and SAPUI5 together where required.
- [ ] Re-run the performance baseline after every patch.
- [ ] Include the heaviest roles and analytical apps in regression tests.
- [ ] Test first logon after a transport, not only a warm session.
- [ ] Record which note or patch fixed which issue.

## 13. Architecture considerations for S/4HANA

Part 2 of the Fiori series looks beyond the launchpad. Architecture choices can
create performance problems that no amount of front-end tuning will fix.

The source lists the factors that typically determine Fiori performance:

- network bandwidth, pipeline, latency, HTTP compression and CDN placement;
- browser settings and cache scheduling;
- Gateway and SAP Fiori launchpad configuration;
- parallelisation and co-deployment of OData services;
- CDS view optimisation for the expected data volume;
- filtering and default values for specific apps and UIs;
- the extension/build approach for custom components;
- patching of the kernel, Unified Rendering and SAPUI5 versions.

### 13.1 Embedded versus side-by-side

Moving from a side-by-side solution to an embedded solution changes how the
system is used:

- Heavy data tasks that did not affect the main system in a side-by-side model
  can now compete with interactive users.
- A CRM, BPC or SRM workload that used to run on its own system now shares the
  S/4HANA system.
- High-volume analytics that ran in a side-by-side BW system may now run through
  embedded analytics.
- Local printing may move to remote printing, adding load to the application
  server and Adobe Document Server (ADS).

The source gives a concrete example: heavy pricing updates in CRM may need
additional application servers and load balancing to quarantine the batch load
from interactive users. The architecture decision is also a sizing decision.

### 13.2 SAPUI5 development guidelines

For custom apps and extensions, follow the SAPUI5 development guidelines. The
source lists:

- Performance Checklist
- Performance: Speed Up Your App
- Performance Issues
- UI5ers Buzz #50: The Loading Evolution
- Chrome DevTools Performance Profiler tutorial
- Evolved Web Apps with SAPUI5
- SAPUI5 Interaction Tracking

The distinction between **loading** and **runtime** performance is important.
The Network panel tells you what was downloaded; the Performance panel tells you
what the browser did with it.

### 13.3 Content Delivery Networks

A CDN places static content closer to users. The source calls a CDN best
practice for optimal performance in global enterprises, subject to the
permission check below. It describes the ICM cache as helpful when a resource is
already cached on the server, but insufficient when users are spread across
countries and continents. A CDN's cache servers
are prefilled from the origin web server and serve requests from a nearby
location.

Before using a CDN, check whether it is permitted for your deployment. SAP Note
**2943781** covers CDN usage for on-premise systems. The source also points to
SAP Fiori material on what a CDN is, how to set up a CDN for SAPUI5 on an
on-premise ABAP server, and how to load SAPUI5 from a CDN.

### 13.4 CDS and high data volumes

The source lists CDS view optimisation for high data volumes and dynamic cache
for CDS view performance as areas to review. The architectural questions are:

- Does the CDS view expose only the fields and rows the app needs?
- Is filtering pushed down, or does the app fetch a large result and filter in
  the browser?
- Are default values and selection fields reducing the initial data set?
- Is the extension/build approach adding joins or calculations to a hot path?
- Is a cache appropriate for this view, and how is it invalidated?

### 13.5 Architecture review checklist

- [ ] Map heavy batch, analytics and printing workloads to the target system.
- [ ] Decide what must be quarantined with separate app servers or schedules.
- [ ] Review CDS views for row and column granularity.
- [ ] Confirm filtering and default values before the query reaches HANA.
- [ ] Evaluate CDN eligibility and value for the user distribution.
- [ ] Check spaces-mode launchpad loading (SAP Note 3029431).
- [ ] Include front-end, network and client standards in the architecture.
- [ ] Re-size after moving from side-by-side to embedded.

## 14. Async loading in SAPUI5 — deep dive

The UI5ers Buzz #41 article explains why async loading matters and how to wire
it through the bootstrap, views and OData models. The core idea: synchronous
requests block the UI thread; asynchronous loading lets the browser issue
multiple requests in parallel and keeps the interface responsive.

> The article is from 2018. The APIs have evolved, but the principles still
> apply. Check the current SAPUI5 documentation for the exact attribute and API
> names in your release.

### 14.1 Bootstrap with `data-sap-ui-async`

The old bootstrap loaded libraries and dependencies synchronously. The async
bootstrap uses the browser's ability to run requests in parallel:

```html
<script
  id="sap-ui-bootstrap"
  src="/resources/sap-ui-core.js"
  data-sap-ui-theme="sap_belize"
  data-sap-ui-libs="sap.m"
  data-sap-ui-compatversion="edge"
  data-sap-ui-async="true"
  data-sap-ui-oninit="module:my/app/main"
  data-sap-ui-resourceroots='{"my.app": "./"}'
></script>
```

Key points:

- `data-sap-ui-async="true"` enables asynchronous loading.
- `data-sap-ui-oninit="module:my/app/main"` names the entry module that runs
  after the UI5 core is booted. Use it instead of an inline
  `sap.ui.getCore().attachInit(...)` block.
- `data-sap-ui-resourceroots` maps the application namespace to its folder.
- `data-sap-ui-libs` is convenient for a small page, but a component should
  declare its libraries in `manifest.json` so only the component's dependencies
  are loaded.

The entry module is a normal `sap.ui.define` module:

```js
sap.ui.define(['sap/base/Log', 'sap/base/strings/camelize'], function (Log, camelize) {
  'use strict';

  Log.info(camelize('camelize-my-strings')); // camelizeMyStrings
});
```

### 14.2 Declarative component loading

Instead of writing imperative bootstrapping code, use `ComponentSupport`:

```html
<script
  id="sap-ui-bootstrap"
  src="/resources/sap-ui-core.js"
  data-sap-ui-theme="sap_belize"
  data-sap-ui-libs="sap.m"
  data-sap-ui-compatversion="edge"
  data-sap-ui-async="true"
  data-sap-ui-oninit="module:sap/ui/core/ComponentSupport"
  data-sap-ui-resourceroots='{"my.app": "./"}'
></script>

<body class="sapUiBody">
  <div data-sap-ui-component data-name="my.app.Component" data-id="container"></div>
</body>
```

`ComponentSupport` reads the `data-sap-ui-component` elements and creates the
components for you. This removes a block of imperative startup code and keeps
the HTML declarative.

### 14.3 Async XML views

An XML view can be created asynchronously in two ways.

**Manifest root view** — set `async: true`:

```json
{
  "sap.ui5": {
    "rootView": {
      "viewName": "my.app.Main",
      "type": "XML",
      "async": true
    }
  }
}
```

**Factory API** — use `XMLView.create()`, which returns a Promise:

```js
sap.ui.define(['sap/ui/core/mvc/XMLView'], function (XMLView) {
  'use strict';

  XMLView.create({
    viewName: 'my.app.Root',
  }).then(function (oView) {
    oView.placeAt('content');
  });
});
```

The old `sap.ui.view()` factory is synchronous and deprecated. The async
factory returns a Promise that resolves with the processed view instance; place
the view in the DOM in the callback.

### 14.4 OData models and metadata preload

Use OData V2 or V4 models. The V1 model is deprecated and synchronous; V2/V4 are
fully asynchronous. If the model is declared in `manifest.json`, set
`preload: true` to start the metadata request in parallel with component
preload:

```json
{
  "sap.ui5": {
    "models": {
      "myModel": {
        "preload": true
      }
    }
  }
}
```

Then wait for metadata with the Promise API (shown for the V2 model, which is
the model used in the source example):

```js
myModel.metadataLoaded().then(function () {
  // The model metadata is available.
});
```

Do **not** use the one-time `metadataLoaded` event when `preload` is enabled.
The metadata may already have loaded before your code attaches the listener, so
the event would never fire. The Promise resolves even if the metadata loaded
earlier — that is exactly the behaviour you want.

### 14.5 EventBus ordering and other async pitfalls

Async loading changes the order in which code runs. The article's warning is
important for older applications:

- The `EventBus` relies on a fixed call order. If one part of the app publishes
  an event before another part has subscribed, the event is lost.
- Use Promises or explicit lifecycle hooks instead of assuming event ordering.
- Test the app on a slow network, not only on localhost.
- Check that dependencies are declared in `manifest.json` or `sap.ui.define`,
  not loaded implicitly by a view.
- Watch for code that assumes a view or model exists immediately after creation.

The article's troubleshooting guide is the place to start when an older app
breaks after switching to async APIs.

### 14.6 Async migration sequence

1. Set `data-sap-ui-async="true"` in the bootstrap.
2. Move startup code into a module referenced by `data-sap-ui-oninit`.
3. Use `ComponentSupport` or an explicit `ComponentContainer` with async
   creation.
4. Set `rootView.async = true` or use `XMLView.create()`.
5. Declare libraries and models in `manifest.json`.
6. Set `preload: true` only for models needed at startup.
7. Replace `metadataLoaded` event handlers with the Promise API.
8. Replace synchronous OData V1 usage with V2/V4.
9. Replace EventBus ordering assumptions with Promises or lifecycle hooks.
10. Test cold start, warm start, slow network and low-end device.

### 14.7 Async anti-patterns

| Anti-pattern                                             | Better                                                  |
| -------------------------------------------------------- | ------------------------------------------------------- |
| `data-sap-ui-async="false"`                              | `true`, unless a documented dependency forces otherwise |
| `sap.ui.getCore().attachInit(...)` as the main bootstrap | `data-sap-ui-oninit` module                             |
| `sap.ui.view(...)` / synchronous view creation           | `XMLView.create(...)` or async manifest root view       |
| OData V1 model                                           | OData V2 or V4                                          |
| `metadataLoaded` event with `preload: true`              | `metadataLoaded()` Promise                              |
| Relying on EventBus order                                | Promises, lifecycle hooks or explicit sequencing        |
| Loading every library globally                           | Declare per-component dependencies in `manifest.json`   |
| Testing only on localhost                                | Throttled CPU and network, cold cache                   |

## 15. CAP application caching with cds-caching — deep dive

The cds-caching article addresses a different layer: a CAP Node.js service that
waits on a slow remote API or an expensive calculation. The author built
**cds-caching**, an open-source CAP plugin that provides a CAP service for
caching, with an in-memory or Redis store.

### 15.1 Caching versus replication

The source distinguishes two ideas that are often conflated:

| Caching                                                          | Replication                                                     |
| ---------------------------------------------------------------- | --------------------------------------------------------------- |
| Temporarily stores data to reduce latency.                       | Creates a persistent copy of remote data in your application.   |
| Does not guarantee integrity or awareness of data semantics.     | Aims for availability and seamless data sharing across systems. |
| Good for expensive queries, calculations and external API calls. | Good for resilience and local access to remote data.            |
| Needs TTL, invalidation and a freshness strategy.                | Needs replication logic, conflict handling and storage.         |

cds-caching is a cache, not a replication solution. If the requirement is "the
data must always be present and consistent", replication is the better model.

### 15.2 Architecture and configuration

cds-caching is based on the Keyv library and adds CAP-specific features:
flexible key-value storage, cache events, CQN and `cds.Request` caching, TTL,
tags, pluggable storage, compression and (work in progress) cache statistics.

The plugin integrates as a `cds.Service` with a pluggable store:

```text
cds.Service
   ├── DatabaseService
   │     ├── HANAService
   │     └── PostgresService
   ├── ApplicationService
   │     └── <Your Domain Service>
   ├── MessagingService
   │     └── KafkaService
   └── CachingService
         └── cds-caching
```

Install it in the CAP project:

```sh
npm install cds-caching
```

Configure one or more cache services in `package.json`. Multiple services are
useful when different data types need different TTLs, stores or invalidation
rules:

```json
{
  "cds": {
    "requires": {
      "caching": {
        "impl": "cds-caching",
        "namespace": "my::app::caching"
      },
      "bp-caching": {
        "impl": "cds-caching",
        "namespace": "my::app::bp-caching"
      }
    }
  }
}
```

Advanced options include:

```json
{
  "cds": {
    "requires": {
      "caching": {
        "impl": "cds-caching",
        "namespace": "my::app::caching",
        "store": "redis",
        "compression": "lz4",
        "credentials": {
          "host": "localhost",
          "port": 6379,
          "password": "optional"
        }
      }
    }
  }
}
```

- `store`: `"in-memory"` or `"redis"`.
- `compression`: `"lz4"` (faster) or `"gzip"` (smaller).
- `credentials`: Redis connection details when `store` is `"redis"`.

`in-memory` is simple and fast but not persistent and not shared across app
instances. It is suitable for local development or small, single-instance
scenarios, not for production scale. Redis is persistent, shared across
instances and available as a managed service on SAP BTP through hyperscaler
options (AWS, Azure or Google Cloud); trial accounts also include Redis access.

### 15.3 Low-level API

Connect to the cache service and use the key-value API:

```js
const cache = await cds.connect.to('caching');

await cache.set('key', 'value');
await cache.get('key'); // => "value"
await cache.has('key'); // => true / false
await cache.delete('key');
await cache.clear();
```

Cache events follow the CAP service event pattern. You can hook `before` and
`after` `SET`, `GET`, `CLEAR` and related operations for logging or debugging.
Each event carries the key and a data structure containing the value, tags and
timestamp.

### 15.4 TTL and compression

TTL (time-to-live) expires cached values automatically:

```js
await cache.set('key', 'value', { ttl: 60_000 }); // 60 seconds
```

Current cds-caching documentation (3.x, checked 2026-12-13;
[programmatic API](https://github.com/mikezaschka/cds-caching/blob/main/docs/programmatic-api.md))
defines TTL in **milliseconds**. The PDF's `ttl: 6000` comment says 60 seconds,
but 6000 ms is six seconds; its 6100 ms wait confirms that. Use `60_000` for one
minute. The
important design point is that every cached entry needs a deliberate freshness
window; there is no universal TTL.

Compression is applied when storing data. `lz4` favours speed; `gzip` favours
storage size at the cost of more CPU. Compress large cached payloads, and
measure the trade-off rather than assuming compression is always a win.

### 15.5 Caching CQN queries

CQN queries are common in CAP for database operations and remote OData services.
cds-caching treats a CQN query as a first-class cache key: the query structure,
including clauses, produces a unique entry.

```js
const query = SELECT.from(Foo);
const result = await cds.run(query);

await cache.set(query, result);
const cachedResult = await cache.get(query);

const key = cache.createKey(query);
await cache.delete(query);
```

The benefit is largest when the same query runs repeatedly and the underlying
data does not change on every request.

### 15.6 Caching `cds.Request`s

A `cds.Request` carries context that matters for correctness: tenant, user and
locale. cds-caching includes that context in the cache key, so a cached response
is not accidentally served to another tenant or in the wrong language.

```js
this.on('READ', BusinessPartners, async (req, next) => {
  const bupa = await cds.connect.to('API_BUSINESS_PARTNER');
  let value = await cache.get(req);

  if (!value) {
    value = await bupa.run(req);
    await cache.set(req, value, { ttl: 3_600_000 }); // 1 hour
  }

  return value;
});
```

The source's printed snippet passes `next` instead of the fetched `value` to
`cache.set`; that is a typo. Cache the value you fetched or computed, not the
continuation object.

### 15.7 Do not cache a whole OData service

The article is explicit: caching an entire OData service is generally not
recommended. Reasons:

1. **Data inconsistency** — business data changes frequently; stale responses
   can be wrong, not just old.
2. **Query variability** — `$filter`, `$expand`, `$select` and paging create
   many variants, which multiplies cache entries.
3. **Large payloads** — full OData responses can be much larger than the
   specific result the app needs.

Cache a specific function, query or request result whose data is frequently
read and rarely changed. Do not put a blanket cache in front of a business
service and hope invalidation will be easy.

### 15.8 Read-through caching

Manual get-or-fetch logic is repetitive. The read-through API executes the
query through the cache service:

> **Version note (checked 2026-12-13).** The PDF describes the 2025 API
> (`cache.run`, `cache.send`, `cache.wrap`, direct result). cds-caching 3.x
> exposes the read-through helpers under `cache.rt` and returns `{ result }`,
> for example `const { result } = await cache.rt.run(query, db, { ttl: 30000 })`.
> Use the API of the version you install; do not copy the PDF snippets unchanged.

```js
this.on('READ', BusinessPartners, async (req, next) => {
  const bupa = await cds.connect.to('API_BUSINESS_PARTNER');
  return cache.run(req, bupa, { ttl: 3_600_000 });
});
```

Other forms:

```js
// Read-through for a CQN query
const queryResult = await cache.run(SELECT.from('Foo'), db, { ttl: 360_000 });

// Read-through for a custom REST request
const restService = await cds.connect.to({
  kind: 'rest',
  credentials: {
    url: 'https://services.odata.org/V3/Northwind/Northwind.svc/',
  },
});
const restResult = await cache.send({ method: 'GET', path: 'Products' }, restService, {
  ttl: 3_600_000,
});
```

`cache.run` executes CQN queries or requests against a database or remote OData
service. `cache.send` sends custom synchronous requests to REST APIs. Both
handle the read-through pattern: return the cached value if present, otherwise
execute and store. The first request is still slow because the cache is cold;
read-through removes the manual cache code, not the cold-start penalty.

### 15.9 Wrapping async functions

For non-CAP-specific work, `cache.wrap` caches the result of any asynchronous
function:

```js
const expensiveFunction = async (param) => {
  // Do something complex.
};

const cachedExpensiveFunction = await cache.wrap('key', expensiveFunction, {
  ttl: 360_000,
});

const result = await cachedExpensiveFunction('someParam'); // cache miss
const secondResult = await cachedExpensiveFunction('someParam'); // cache hit
```

This is useful for complex calculations, external lookups or report generation
that should run once per TTL period rather than once per request. In cds-caching
3.x the helper is `cache.rt.wrap`; see the version note in §15.8.

### 15.10 Keys, tags and invalidation

cds-caching generates MD5-based keys from:

- the key parameter;
- request metadata where applicable;
- the query structure, including `WHERE` clauses;
- request context such as tenant, user and locale.

You can override the generated key with a static value, a prefix, a suffix or a
template. Templates can include `tenant`, `locale`, `user` and `hash`
placeholders. Be careful: a template that omits the tenant or user can leak data
across users.

Tags group related entries so they can be invalidated together. Supported tag
configurations include:

- a static value;
- a prefix or suffix;
- a field from the data (for example `ID`);
- a request parameter;
- a template with dynamic placeholders.

```js
const tagConfig = [{ value: 'books' }, { data: 'ID', prefix: 'book::' }];

await cache.set('key', data, { tags: tagConfig });
await cache.deleteByTag('book::3');
```

Tags make invalidation more precise, but they have a cost: the cache stores the
tag metadata and deletion by tag may need to iterate over entries. Use multiple
cache services to keep each tag space small, and a bounded tag strategy rather
than tagging everything with everything.

### 15.11 Annotation-driven caching

cds-caching can apply read-through caching to entities and functions through
the `@cache` annotation:

```cds
service AppService {
  entity Foo as projection on db.Foo actions {
    @cache: {
      service: 'caching',
      key: { template: '{hash}' },
      tags: [
        { param: 'param1', prefix: 'param1-' },
        { data: 'ID', prefix: 'foo-' }
      ]
    }
    function getBoundCachedValue(param1: String) returns String;
  };

  @cache: {
    service: 'caching-bp',
    ttl: 3_600_000, // 1 hour; the PDF prints 0, which needs a deliberate meaning
    tags: [{ prefix: 'bp:', field: 'BusinessPartner' }]
  }
  @readonly
  entity BusinessPartners as projection on API_BUSINESS_PARTNER.A_BusinessPartner;
}
```

The service implementation can stay cache-agnostic; the annotation handles the
read-through behaviour. The article recommends annotations for internally
complex functions with limited permutations. Cache an entire service only when
the external service is extremely slow and the API has a small, predefined set
of requests.

### 15.12 Pre-warming

Pre-warming fills the cache before the first user request. It reduces the
initial-response penalty but requires accurate prediction of what will be
accessed; pre-warming the wrong data wastes memory.

For lightweight pre-warming, use `cds.spawn` on an interval:

```js
cds.once('served', () => {
  cds.spawn({ every: 3_600_000 }, async () => {
    const cache = await cds.connect.to('caching');
    const AppService = await cds.connect.to('AppService');
    const relevantEntities = await SELECT.from(Foo).where({ relevant: true });

    for (const foo of relevantEntities) {
      for (const param of ['param', 'param1', 'param2']) {
        const req = new cds.Request({
          locale: 'en',
          tenant: 't0',
          user: cds.User.Privileged,
          event: 'getBoundCachedValue',
          data: [foo.ID],
          params: { param1: param },
        });

        await cache.run(req, AppService);
      }
    }
  });
});
```

For enterprise-scale or multi-tenant scenarios, the source recommends SAP BTP
Job Scheduling Service: it supports multiple tenants, schedules across app
instances and provides a central UI for monitoring. Pre-warm before business
hours or after a batch load, not during peak interactive time.

### 15.13 Event-driven invalidation

A cache is only useful if it is fresh enough. For dynamic data, invalidate on
the relevant business event rather than waiting for TTL:

```js
messaging.on('sap.s4.beh.businesspartner.v1.BusinessPartner.Changed.v1', async (event) => {
  const cache = await cds.connect.to('bp-cache');
  await cache.deleteByTag(`bp:${event.data.BusinessPartner}`);
});
```

The source positions CAP's event-driven architecture and SAP Event Mesh as the
mechanism: when the source system changes a business object, delete the cache
entries tagged with that object so the next read regenerates them.

### 15.14 Redis locally and on SAP BTP

For local development, run Redis with Docker:

```yaml
services:
  redis:
    image: redis:latest
    container_name: local-redis
    ports:
      - '6379:6379'
```

```sh
docker compose up -d
```

Point the development configuration at it:

```json
{
  "cds": {
    "requires": {
      "caching": {
        "impl": "cds-caching",
        "namespace": "myCache",
        "store": "redis",
        "[development]": {
          "credentials": {
            "host": "localhost",
            "port": 6379
          }
        }
      }
    }
  }
}
```

On SAP BTP, bind a managed Redis instance in `mta.yaml`:

```yaml
modules:
  - name: cap-app-srv
    requires:
      - name: redis-cache

resources:
  - name: redis-cache
    type: org.cloudfoundry.managed-service
    parameters:
      service: redis-cache
      service-plan: trial
      service-tags:
        - cds-caching
```

The `service-tags` value must match the `kind` in the cds-caching configuration.
CAP then injects the credentials automatically. Match the Redis plan and size to
the cache footprint and availability requirements; a trial plan is not a
production capacity plan.

### 15.15 When to use cds-caching — and when not to

| Use caching when                                            | Avoid caching when                                             |
| ----------------------------------------------------------- | -------------------------------------------------------------- |
| Remote APIs are frequent and slow.                          | Data changes on every request and must be fresh.               |
| Database queries are expensive and change infrequently.     | There is no clear invalidation strategy.                       |
| Calculations are expensive and repeat with the same inputs. | The payload is huge and the hit rate would be low.             |
| Static or master data is read often and updated rarely.     | Tenant, user or locale scoping cannot be guaranteed.           |
| Traffic is high and response time must stay low.            | The cache would become a second, inconsistent source of truth. |

### 15.16 CAP caching checklist

- [ ] Identify the exact query, function or remote call to cache.
- [ ] Measure the current latency and call frequency.
- [ ] Choose TTL from business freshness requirements, not guesswork.
- [ ] Scope the key by tenant, user and locale where required.
- [ ] Define invalidation for every write path that changes the data.
- [ ] Bound memory, payload size and number of entries.
- [ ] Use Redis for production, not process-local memory.
- [ ] Monitor hit rate, miss rate, latency and memory.
- [ ] Protect against cache stampedes on hot keys.
- [ ] Test cold start, warm start, expiry and invalidation.
- [ ] Document the cache as part of the data-flow architecture.

## 16. Measurement toolkit

| Tool                                      | Question it answers                                        | Cautions                                                       |
| ----------------------------------------- | ---------------------------------------------------------- | -------------------------------------------------------------- |
| Browser Network panel                     | How many requests, how large, how long, what is cached?    | Disable cache for cold measurements; check the metadata token. |
| Browser Performance panel                 | Where did the main thread spend time?                      | Use CPU throttling; record the same interaction.               |
| `STATS_FE`                                | How long did the launchpad login take, and in which phase? | Understand cached versus uncached runs.                        |
| ST03N / STAD                              | What is the backend response time and KB per step?         | Separate dialog from background and batch.                     |
| `/IWFND/TRACES`                           | Which OData/Gateway calls are slow?                        | Trace one scenario; avoid production overhead.                 |
| ST05                                      | Which SQL, RFC or lock calls dominate?                     | Use a representative user and time window.                     |
| SAT                                       | Which ABAP code consumes CPU?                              | Focus on the hot path, not every line.                         |
| PlanViz                                   | What is the HANA plan doing?                               | Check data volume and parameter values.                        |
| HANA cockpit                              | Is CPU, memory or a workload class under pressure?         | Correlate with the user's action window.                       |
| UI5 Support Assistant                     | Does the app break UI5 performance rules?                  | Fix the app, not just the report.                              |
| SAPUI5 interaction tracking               | What do users actually wait for?                           | Sampling and overhead need review.                             |
| cds-caching statistics (work in progress) | Are cache hits and misses healthy?                         | Confirm availability in the version you use.                   |

`STATS_FE`, ST03N/STAD, the UI5 Support Assistant and cds-caching statistics are
named in the source PDFs. The ABAP and HANA tools come from the wider
performance digest and are included because they are needed to attribute time
once the front end is ruled out.

Measurement rules:

- Compare like with like: same user, role, app, device class, network profile
  and data volume.
- Record cold and warm separately.
- Prefer p95 over averages for user-perceived performance.
- Keep a change log with the exact parameter, code version and cache state.
- Re-measure after the next patch; performance is not a one-time project.

## 17. Role-based checklists

### 17.1 Launchpad administrator

- [ ] Review role-to-tile mappings and remove unused apps.
- [ ] Keep each page to roughly 25 apps or fewer.
- [ ] Prefer Spaces and Pages over deprecated groups.
- [ ] Restrict Enterprise Search connectors by role.
- [ ] Verify `HOMEPAGE_BACKGROUNDSHAPES`, spaces mode and group-selection mode
      against a measured baseline.
- [ ] Confirm OData metadata caching and application-index jobs are healthy.
- [ ] Avoid clearing UI2 caches on a calendar; clear only after changes.
- [ ] Test first login with a heavy role after every transport.

### 17.2 SAPUI5 developer

- [ ] Bootstrap asynchronously and initialise through `data-sap-ui-oninit`.
- [ ] Use async XML views and OData V2/V4.
- [ ] Set `preload` and use `metadataLoaded()` correctly.
- [ ] Request only visible fields and rows.
- [ ] Avoid synchronous XHR, global libraries and duplicate dependencies.
- [ ] Run UI5 Support Assistant and fix performance findings.
- [ ] Profile cold start on a throttled CPU and network.
- [ ] Measure runtime, not only download time.

### 17.3 CAP developer

- [ ] Measure the remote call or query before adding a cache.
- [ ] Choose a cache key that includes tenant, user and locale when relevant.
- [ ] Set a TTL that matches business freshness.
- [ ] Define write-path invalidation, preferably event-driven.
- [ ] Avoid caching entire OData services.
- [ ] Use Redis for multi-instance production.
- [ ] Pre-warm only data you can predict.
- [ ] Monitor hits, misses, memory and latency.

### 17.4 Basis and operations

- [ ] Keep S/4HANA, FES, SAPUI5 and Unified Rendering patched.
- [ ] Read performance-restriction notes for each release.
- [ ] Monitor Gateway tables and cleanup job duration.
- [ ] Schedule index and metadata-cache jobs off-peak.
- [ ] Size Web Dispatcher, ICM and Cloud Connector.
- [ ] Monitor HANA CPU and memory during search and analytics.
- [ ] Provide a supported browser and device standard.
- [ ] Keep a performance baseline for the heaviest roles.

### 17.5 Architect

- [ ] Decide embedded versus side-by-side with heavy workloads in mind.
- [ ] Include batch, analytics, printing and ADS in the sizing model.
- [ ] Design CDS views for the required granularity.
- [ ] Evaluate CDN eligibility and user distribution.
- [ ] Define front-end, network and client standards.
- [ ] Plan for peak concurrency, not headcount.
- [ ] Include performance acceptance criteria in the release gate.
- [ ] Revisit the architecture after every major release or acquisition.

## 18. Anti-patterns

| Anti-pattern                                             | Why it hurts                                                            | Better                                                       |
| -------------------------------------------------------- | ----------------------------------------------------------------------- | ------------------------------------------------------------ |
| Giving every user every role and tile                    | More metadata, more rendering, slower login and a confusing workspace.  | Role-based pages with the apps a user actually needs.        |
| Leaving all Enterprise Search connectors enabled         | Heavy HANA scans and potential data exposure.                           | Map connectors to roles and remove unused ones.              |
| Running 10-year detail reports through an overview page  | Analytical queries can consume huge HANA memory and CPU.                | Use an analytics tool and aggregate/filter before the query. |
| Copying "faster" launchpad parameters without a baseline | Results depend on role mix, cache state, device and data.               | Measure one change at a time in your own system.             |
| Clearing the UI2 cache weekly "to be safe"               | Destroys warm caches and makes every user pay the cold cost.            | Invalidate only after a change that requires it.             |
| Running a full application-index calculation repeatedly  | Jobs overlap and consume CPU without completing.                        | Schedule off-peak and use the appropriate update mode.       |
| Synchronous UI5 bootstrap                                | Blocks the UI thread and serialises requests.                           | `data-sap-ui-async="true"` and async views/models.           |
| OData V1 in a new app                                    | Deprecated and synchronous.                                             | OData V2 or V4.                                              |
| Refetching OData metadata on every navigation            | Wastes a request and parsing time on every screen.                      | Enable and verify metadata caching.                          |
| Caching an entire OData service                          | Data inconsistency, huge key space and large payloads.                  | Cache specific queries, functions or requests.               |
| Caching without invalidation                             | Users see stale or wrong business data.                                 | TTL plus event-driven or write-path invalidation.            |
| Using in-memory cache in a multi-instance production app | Each instance has a different cache and data is lost on restart.        | Redis or another shared, persistent store.                   |
| Sizing only by named users                               | Peak concurrency, analytical queries and bandwidth drive the real load. | Size by active users, throughput and KB per interaction.     |
| Measuring only averages                                  | Averages hide the slow tail users complain about.                       | Measure p95/p99 and peak windows.                            |
| Changing several parameters and code at once             | You cannot attribute the improvement or the regression.                 | One variable per measurement.                                |

## 19. Source register and confidence

| #   | Source                                                                                                | Author / date                               | Pages | Used for                                                                                        | Confidence / caveat                                                                     |
| --- | ----------------------------------------------------------------------------------------------------- | ------------------------------------------- | ----- | ----------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| 1   | _SAP Fiori Peak Performance — Introduction & Top 10 Ways to Prevent Performance Issues_               | Adam Cody, Sean Walsh; 2022-09-09           | 21    | Ten levers, launchpad design, search, analytics, configuration, caching, clients, sizing, notes | Community article; single S/4HANA 2021 test system; measurements are directional.       |
| 2   | _SAP Fiori for SAP S/4HANA — Performance Optimization & Best Practice Part 2 Architecture_            | Leslie Castle; 2021-11-22, updated 2026-12  | 8     | Architecture, embedded versus side-by-side, SAPUI5 guidelines, CDN, SAP Notes                   | Community article; guidance and note index, not a benchmark.                            |
| 3   | _UI5ers Buzz #41 — Best practices for async loading in UI5_                                           | UI5 core team (Thorsten, Tommy); 2018-12-18 | 9     | Async bootstrap, ComponentSupport, async views, OData preload, EventBus pitfalls                | Framework guidance from 2018; verify current API names against SAPUI5 documentation.    |
| 4   | _Boosting performance in SAP Cloud Application Programming Model (CAP) applications with cds-caching_ | Mike Zaschka; 2025-01-30                    | 14    | CAP caching, cds-caching API, Redis, invalidation, pre-warming                                  | Author is the plugin author; code samples contain some typos and inconsistent comments. |

### 19.1 Source links and local PDFs

- **SAP Fiori Peak Performance — Introduction & Top 10 Ways to Prevent
  Performance Issues**
  - [SAP Community](https://community.sap.com/t5/technology-blog-posts-by-sap/sap-fiori-peak-performance-introduction-top-10-ways-to-prevent-performance/ba-p/13537569)
  - [Local PDF](ui5-performance.pdf)
- **SAP Fiori for SAP S/4HANA — Performance Optimization & Best Practice Part 2
  Architecture**
  - [SAP Community](https://community.sap.com/t5/technology-blog-posts-by-sap/sap-fiori-for-sap-s-4hana-performance-optimization-amp-best-practice-part-2/ba-p/13505442)
  - [Local PDF](ui5-performance-2.pdf)
- **UI5ers Buzz #41 — Best practices for async loading in UI5**
  - [SAP Community](https://community.sap.com/t5/technology-blog-posts-by-sap/ui5ers-buzz-41-best-practices-for-async-loading-in-ui5/ba-p/13402707)
  - [Local PDF](Ui5Buzzers-41.pdf)
- **Boosting performance in SAP Cloud Application Programming Model (CAP)
  applications with cds-caching**
  - [SAP Community](https://community.sap.com/t5/technology-blog-posts-by-members/boosting-performance-in-sap-cloud-application-programming-model-cap/ba-p/14002015)
  - [Local PDF](ui5-caching.pdf)

The PDFs are printouts of the SAP Community pages. The source links above were
verified on 2026-12-13. The comments and related-content sections in the PDFs
were not used as evidence.

### 19.2 Known source inconsistencies

- The cds-caching TTL example uses `ttl: 6000` and comments that say 60 seconds,
  but 6000 ms is six seconds; the 6100 ms wait confirms milliseconds. Current
  documentation also defines TTL in milliseconds.
- The cds-caching request example passes `next` to `cache.set` instead of the
  fetched `value`. The corrected version is shown in §15.6.
- Some key-override examples in the printed article are ambiguous about whether
  the second argument is the value or an options object. Verify the current API
  shape before copying them.
- The Fiori launchpad measurements are cached scenarios from one system. They
  illustrate direction, not guaranteed improvement.
- The browser, device and launchpad versions in the source are older than the
  current release. Re-test on your supported versions.

### 19.3 What this guide does not cover

- ABAP and HANA deep tuning (see the related research digest and SAP Notes).
- BTP destinations, Cloud Connector and principal propagation (see the wider
  BTP performance digest).
- Security hardening, authorisation design and data privacy.
- Capacity planning for a specific hardware model or cloud contract.

## 20. Appendix — performance review template

Copy this into a change record for each performance investigation.

```text
Scenario:
  User / role:
  App / transaction:
  Action:
  Date / time window:
  System / release:
  Browser / device:
  Network location:

Baseline:
  Cold load:
  Warm load:
  p50 / p95:
  Requests:
  Payload:
  Front-end long tasks:
  Backend response time:
  HANA / DB time:
  Cache state:

Change:
  One variable:
  Parameter / code / note:
  Expected effect:

Result:
  Cold load:
  Warm load:
  p50 / p95:
  Side effects:
  Decision: keep / revert / investigate

Follow-up:
  Regression test:
  Owner:
  Date:
```
