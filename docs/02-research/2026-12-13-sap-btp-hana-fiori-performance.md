# SAP Application Performance Handbook: BTP, HANA, Fiori and Node.js

**A thematic digest of SAPExpert.AI news coverage**

| Field             | Value                                                                                                                                                              |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Source**        | [sapexpert.ai/news](https://sapexpert.ai/news/)                                                                                                                    |
| **Snapshot**      | 13 December 2026                                                                                                                                                   |
| **Coverage**      | 77 articles: all 38 pieces tagged **Performance** by the site, plus 39 BTP / HANA / Fiori / Node.js / platform-operations articles that affect runtime performance |
| **Article dates** | September 2025 – December 2026 (date taken from each URL slug)                                                                                                     |
| **Focus**         | What makes SAP applications slow, how to find the bottleneck, and which fixes actually reduce response time                                                        |
| **Method**        | Each article was fetched, its main content extracted, then synthesised by layer. Source links are preserved in Appendix A.                                         |

> **Expanded 13 December 2026.** This edition adds 17 sources and four new areas: a UI5 release watchlist (§3.9), API governance for OData services (§4.8), Node.js / SAP Cloud SDK performance (§7.9), and BTP observability, BAS connectivity and network diagnostics (§7.10). The original 60-source synthesis remains in §§1–8 and 10–12.

**Read this first.** SAPExpert.AI publishes AI-assisted analysis, not SAP product documentation. The articles are useful for framing problems and building checklists, but their anecdotes, percentages and parameter recommendations are not universal benchmarks. Some source pages are truncated mid-section. Treat every figure as a hypothesis to test in your own landscape, and verify version-specific behaviour against SAP Help, SAP Notes and your own measurements before changing production.

---

## Contents

1. [Executive summary: the ten levers that matter most](#1-executive-summary-the-ten-levers-that-matter-most)
2. [The end-to-end performance model](#2-the-end-to-end-performance-model)
3. [Fiori, UI5 and front-end performance](#3-fiori-ui5-and-front-end-performance)
   - [3.9 UI5 release watchlist](#39-ui5-release-watchlist-fixes-that-look-like-performance-problems)
   - [3.10 Fiori performance checklist](#310-fiori-performance-checklist)
4. [OData, RAP and the CDS service layer](#4-odata-rap-and-the-cds-service-layer)
   - [4.8 API governance for OData and integration services](#48-api-governance-for-odata-and-integration-services)
5. [ABAP application code](#5-abap-application-code)
6. [SAP HANA and the data layer](#6-sap-hana-and-the-data-layer)
7. [SAP BTP integration, connectivity and runtime](#7-sap-btp-integration-connectivity-and-runtime)
   - [7.9 Node.js and SAP Cloud SDK for JavaScript](#79-nodejs-and-sap-cloud-sdk-for-javascript)
   - [7.10 BTP observability, developer connectivity and network diagnostics](#710-btp-observability-developer-connectivity-and-network-diagnostics)
8. [Basis, sizing and the application server](#8-basis-sizing-and-the-application-server)
9. [Measurement toolkit](#9-measurement-toolkit)
10. [Role-based playbooks](#10-role-based-playbooks)
11. [Running performance as a programme](#11-running-performance-as-a-programme)
12. [Quick-reference checklists](#12-quick-reference-checklists)
13. [Appendix A — Source article index](#appendix-a--source-article-index)
14. [Appendix B — Scope, exclusions and verification notes](#appendix-b--scope-exclusions-and-verification-notes)

---

## 1. Executive summary: the ten levers that matter most

Across the 77 articles, the same message repeats: most SAP performance problems are not solved by buying more hardware or by changing a single HANA parameter. They are solved by reducing the amount of work, data and distance between the user and the answer — then measuring the result.

| #   | Lever                                               | Layer               | What to do first                                                                                                                                            | Evidence to collect                                                           |
| --- | --------------------------------------------------- | ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| 1   | **Separate the layers before tuning**               | All                 | Break response time into front-end render, network, Gateway/OData, ABAP CPU, HANA DB time and wait time. Tune the largest slice, not the loudest complaint. | Browser performance trace, `/IWFND/TRACES`, ST03N/STAD, ST05, HANA plan       |
| 2   | **Cut data movement**                               | OData / ABAP / HANA | Select only required fields, filter early, paginate, avoid `SELECT *`, and aggregate in the database.                                                       | Payload size, rows transferred, DB time, bytes per request                    |
| 3   | **Remove round trips**                              | ABAP / OData        | Replace `SELECT` inside `LOOP`, chatty OData calls and per-row lookups with bulk reads, joins and hashed lookups.                                           | Number of DB calls and OData requests per screen/job                          |
| 4   | **Use the right internal table**                    | ABAP                | `HASHED` for full-key lookups, `SORTED` for ranges, `STANDARD` for sequential processing; prefer `ASSIGNING FIELD-SYMBOL` over copying work areas.          | SAT runtime, loop count, row width                                            |
| 5   | **Push set-based logic to HANA**                    | ABAP / CDS / HANA   | Use CDS views, joins, Open SQL expressions (`COALESCE`), AMDP and calculation views for work the database does better.                                      | PlanViz plan, DB time versus app-server CPU                                   |
| 6   | **Make HANA memory intentional**                    | HANA                | Set `global_allocation_limit` with OS headroom, monitor swapping/unloads, limit runaway statements, and use workload classes for priority.                  | `M_HOST_RESOURCE_UTILIZATION`, `M_SERVICE_MEMORY`, `M_CS_UNLOADS`, plan cache |
| 7   | **Tune the application server, not just the DB**    | Basis               | Check ST02 for EM/PRIV, buffer hit ratios and swaps; right-size work processes and operation modes.                                                         | ST02, ST06, SM50/SM66, ST03N                                                  |
| 8   | **Adopt Fiori Elements and annotation-driven UI**   | Fiori               | Replace hand-built freestyle screens where the use case is list/detail/edit; model `UI.LineItem`, `UI.SelectionFields`, `UI.FieldGroup` and `Search`.       | Number of custom controllers, front-end files, initial load time              |
| 9   | **Keep the UI non-blocking**                        | Fiori               | Use async OData, disable only the affected control, show local progress, debounce inputs, use optimistic updates where safe.                                | Main-thread long tasks, interaction latency, user-perceived wait              |
| 10  | **Treat BTP connectivity as part of the call path** | BTP                 | Validate Cloud Connector tunnel, location ID, virtual mapping, destination auth/proxy type and principal propagation before blaming the app.                | Cloud Connector status/logs, destination check, end-to-end request trace      |

Four cross-cutting rules from the sources:

- **Averages lie.** Measure p95/p99 and peak windows (month-end, batch windows), not just daily means.
- **One change at a time.** Baseline, change one variable, re-measure, and record the result. Several articles describe teams that changed parameters and code simultaneously and could not attribute the gain.
- **Performance is a release gate.** The cheapest fix is preventing an anti-pattern from entering production; the most expensive is discovering it during close.
- **The runtime and the network are part of the call path.** A fast HANA query cannot compensate for a blocked Node.js event loop, and a green destination check cannot prove the request path is fast.

---

## 2. The end-to-end performance model

A Fiori screen is the visible end of a chain. A slow screen can be caused by any link, and the fix belongs to whichever team owns that link.

```text
User / device
   │  browser, network, VPN, Wi-Fi
   ▼
Fiori Launchpad / UI5 app
   │  resource loading, first render, theme, i18n, client-side logic
   ▼
OData / Gateway / RAP service
   │  $select/$filter/$expand, paging, batch, metadata, serialization
   ▼
ABAP application server
   │  work processes, internal tables, buffers, RFC, locks, authorizations
   ▼
SAP HANA
   │  memory, column store, plan quality, indexes, workload class, locks
   ▼
(hybrid only) BTP Integration Suite / Cloud Connector / destination / IdP
```

### 2.1 Symptom-to-layer map

| Symptom                                           | Most likely layers                                                            | First evidence                                          |
| ------------------------------------------------- | ----------------------------------------------------------------------------- | ------------------------------------------------------- |
| Launchpad or first screen takes seconds to appear | Browser/resource loading, UI5 boot, theme, network                            | Browser Network and Performance panels; UI5 diagnostics |
| Screen renders, then spins during save            | Synchronous OData, backend processing, locks                                  | Network request timing; `/IWFND/TRACES`; ST12/ST05      |
| List loads slowly and payload is huge             | OData `$select`/paging, CDS row granularity, ABAP `SELECT *`                  | Response size, row counts, ST05                         |
| One transaction is slow for everyone              | ABAP code, HANA plan, missing index, buffer                                   | ST03N/STAD, ST05, PlanViz                               |
| Slow only at month-end or in batch                | Work-process mix, HANA memory/CPU, lock contention, scheduling                | ST06, SM50/SM66, HANA cockpit, ST03N by time window     |
| Slow only for some users                          | Authorization checks, principal propagation, destination scope, network route | STAUTHTRACE, Cloud Connector logs, token/JWT inspection |
| Intermittent 401/403/timeout                      | Destination/auth/tunnel, not code                                             | Destination check, `cf logs`, Cloud Connector trace     |
| Node.js service slows under concurrency           | Event-loop blocking, unbounded cache, pool exhaustion, GC                     | Event-loop lag, heap/GC, pool wait time                 |
| Slow only after a Cloud SDK upgrade               | SAML destination cache exclusion, XSUAA base-domain change, token lookup      | SDK version, destination fetch timing, 401 rate         |
| BAS cannot see or use a working destination       | BAS discovery/config, Cloud Connector, trust                                  | BAS logs, KBA 3689915, destination check                |
| First run after system copy is slow               | ABAP loads, DB statistics, parameters                                         | `CLU_LOADENTRIES`, ST03N, RZ10, SAP Note 3590749        |

### 2.2 The performance question to ask at each layer

1. **Front end:** How many bytes, requests and long tasks are needed before the user can act?
2. **Service:** How many round trips, and how much data does each one carry?
3. **ABAP:** Is the work set-based, or is it a loop doing row-by-row database calls?
4. **HANA:** Is the plan sensible, is memory healthy, and is the statement competing with a higher-priority workload?
5. **Platform:** Are buffers, work processes and memory sized from evidence?
6. **Hybrid:** Is the request crossing an unnecessary tunnel, proxy, identity exchange or retry loop?
7. **Runtime:** Is the event loop free, are pools and caches bounded, and is memory stable?
8. **Network:** Are latency, loss and throughput measured before blaming the application?

---

## 3. Fiori, UI5 and front-end performance

### 3.1 What "slow Fiori" actually means

The source articles describe four distinct delays that users experience as one:

1. **Cold start:** loading the launchpad shell, app resources, theme, i18n bundles and OData metadata.
2. **First render:** JavaScript bootstrapping, synchronous work on the main thread, repeated theme/style lookups, large initial lists.
3. **Interaction latency:** a click triggers one or more OData calls; the UI blocks until they return.
4. **Backend time:** the request is fast on the client but slow in Gateway, RAP, ABAP or HANA.

The practical rule: **do not optimise the UI for a backend problem, and do not optimise the backend for a payload problem.** Measure which of the four dominates.

### 3.2 Fix the app portfolio before rewriting code

The strongest Fiori article in the set makes a deliberately unglamorous argument: the biggest wins come from owning less custom code.

- Custom code is described as the leading cause of Fiori maintenance pain and a permanent upgrade and performance variable.
- Screens that primarily list, search, filter or edit entities are candidates for **Fiori Elements** rather than freestyle SAPUI5.
- In one reported engagement, a work-order approval app had 14 controllers, eight local JSON models and an OData service returning full material master data per line item. Initial load was nearly five seconds. Replacing it with a Fiori Elements List Report and Object Page driven by CDS annotations brought load below two seconds and reduced the codebase by roughly 70%.
- The article's hierarchy is: manage the custom-code portfolio, then adopt Fiori Elements, then enforce OData payload discipline.

**Portfolio review questions**

| Question                                                          | If yes                                  |
| ----------------------------------------------------------------- | --------------------------------------- |
| Does a standard Fiori app already cover this process?             | Retire or narrow the custom app         |
| Is the screen mostly a list, detail, create or edit form?         | Fiori Elements is the default candidate |
| Is the custom UI justified by unique UX or real-time interaction? | Keep it, but profile and document why   |
| Does the app duplicate another team's app?                        | Consolidate catalogs and ownership      |
| Does the app fetch whole entities for a few fields?               | Fix the service and annotations first   |

### 3.3 Fiori Elements is a performance decision, not a compromise

Fiori Elements is metadata-driven. The UI adapts to CDS annotations, so behaviour changes often require annotation and model changes rather than new front-end artefacts.

| Annotation           | Controls             | Performance effect                                                   |
| -------------------- | -------------------- | -------------------------------------------------------------------- |
| `UI.LineItem`        | Table columns        | Avoids hand-built tables and unnecessary columns                     |
| `UI.SelectionFields` | Filter bar           | Pushes filter intent to the service instead of client-side filtering |
| `UI.FieldGroup`      | Object page sections | Avoids bespoke layout code and extra round trips                     |
| `Search`             | Value help           | Standardises search behaviour and payloads                           |

The article's practical test: if a screen is primarily displaying entities, searching, filtering or editing them, do not hand-build it. The framework already provides the list/detail/edit patterns, and upgrades are cleaner.

**What to review before adopting Fiori Elements**

- Are the CDS views and annotations complete enough to drive the UI without custom controllers?
- Is row granularity correct, or will the list report fetch more rows than the screen needs?
- Are `$select`, `$filter`, `$top`/`$skip` and `$expand` supported by the service and used by the app?
- Are draft handling, side effects and validation modelled, or forced into custom code?
- Is the team trained in annotation-based UI, or will it recreate freestyle patterns inside extensions?

### 3.4 OData payload discipline

The Fiori performance article reduces the service-side rule to one sentence: **stop moving unnecessary bytes.**

| Lever            | What to do                                                   | Why it matters                                                         |
| ---------------- | ------------------------------------------------------------ | ---------------------------------------------------------------------- |
| `$select`        | Request only fields the screen displays or uses              | Shrinks payload and serialization cost                                 |
| `$filter`        | Filter on the server, not in the browser                     | Reduces rows transferred and client memory                             |
| `$top` / `$skip` | Use server-side paging for large lists                       | Avoids loading thousands of rows before first paint                    |
| `$expand`        | Expand only required navigation; avoid deep trees            | Prevents hidden secondary queries and oversized payloads               |
| `$batch`         | Combine independent requests where the framework supports it | Reduces network round trips, but do not hide slow calls inside a batch |
| Metadata caching | Let the app reuse `$metadata` and annotations                | Avoids repeated metadata fetches on navigation                         |
| Compression      | Ensure HTTP compression is enabled end to end                | Cuts transfer time for large JSON payloads                             |

A useful diagnostic is **requests and bytes per user journey**, not per transaction code. A screen that makes 12 small calls can feel slower than one that makes two larger, well-filtered calls.

### 3.5 Keep the UI thread free

The UI responsiveness article focuses on blocking behaviour: the screen freezes while a synchronous operation runs, so users cannot continue working. Its recommendations:

- Use promise-based OData APIs (`read().then()`, `submitChanges()` with callbacks) instead of synchronous calls.
- Disable only the affected control, not the whole page; show progress locally.
- Allow parallel interactions where the business process permits.
- Debounce input fields to reduce unnecessary backend calls.
- Use optimistic UI updates where safe, with rollback on failure.
- Offload long-running processes to asynchronous queues or background jobs and notify the UI on completion.

```javascript
// Illustrative pattern: keep the page interactive, block only the control being saved
const oModel = this.getView().getModel();
const oInput = this.byId('inputField');

oInput.setEnabled(false);
oModel
  .update("/EntitySet('123')", { Property: 'NewValue' })
  .then(() => oInput.setEnabled(true))
  .catch(() => {
    oInput.setEnabled(true);
    sap.m.MessageToast.show('Save failed');
  });
```

The article is explicit that spinners and overlays are not a fix. They hide the freeze; they do not remove the synchronous work or the backend wait.

### 3.6 Caching and UI5 version hygiene

Two UI5 Web Components releases in the source set matter for front-end performance:

- **v2.27.0-rc.2** caches base theme values to reduce repeated `getComputedStyle()` calls. Each call can force the browser to synchronously recalculate style and layout, so fewer calls can reduce main-thread jank. The trade-off is stale values if the theme changes at runtime; test theme switching and custom themes, not just the default theme.
- **v2.25.0-rc.0** fixes a first-render race when the language changes immediately before or during `connectedCallback`. The component now waits for the pending language change. The side effect is that first render may be deferred by a few milliseconds; code that grabs a DOM reference immediately after `appendChild` should await `customElements.whenDefined()` and `updateComplete`.

Both are release candidates. The articles recommend testing them in a sandbox branch with real locales, time zones and custom themes, and profiling style recalculations before and after. Do not treat a release note as a benchmark.

Other caching levers mentioned across the Fiori articles:

- Browser caching for static resources and theme assets.
- SAP Gateway caching for suitable, read-only reference data.
- Preload/prefetch of application resources where the launchpad supports it.
- Careful invalidation: a cache that serves stale master data is a correctness bug, not a performance win.

### 3.7 Launchpad content is part of perceived performance

A launchpad full of duplicate tiles, cryptic names and role sprawl makes a fast system feel slow because users cannot find the app they need. The launchpad article recommends:

- **Never modify SAP-delivered catalogs.** Create custom catalogs with a `Z` namespace and reference standard target mappings.
- **Group by persona, not transaction code.** Name groups after the job to be done, not `ME21N`/`ME22N`/`ME23N`.
- **Assign catalogs and groups through PFCG roles**, not directly to users. One role to revoke, a clean audit trail, and least privilege.
- **Enforce naming conventions** for catalogs, groups and roles, for example `ZC_<module>_<function>`, `ZG_<persona>_<version>`, `Z_<module>_<persona>`.
- **Validate in a sandbox with real users.** If they cannot find an app in ten seconds, rename the group or reorder tiles before transport.

This does not change milliseconds, but it changes the time-to-task, which is the number the business actually experiences.

**Additional startup and navigation checks**

The source article focuses on content governance; these are complementary engineering checks for launchpad startup latency:

- Keep the number of tiles and catalogs per role proportionate to the persona. A launchpad that loads hundreds of tiles costs metadata, rendering and memory.
- Measure cold start and returning-user start separately. The first load includes shell, theme, i18n and app index; the second may benefit from cache.
- Check custom shell plugins, headers and extensions. Code that runs on every page can dominate startup even when individual apps are fast.
- Verify cache headers for launchpad resources and app descriptors; a cache that is disabled in production turns every navigation into a download.
- Use app finder/search and persona-based groups instead of putting every app on the home page.
- Test target-mapping/intent resolution. A wrong or slow intent can add a redirect before the app even starts.

### 3.8 Fiori diagnostic sequence

1. **Reproduce with one user, one app and one action.** Record the timestamp and the exact request.
2. **Open the browser Network panel.** Count requests, inspect payload sizes, and identify the slowest request.
3. **Open the Performance panel.** Look for long tasks, style recalculations, layout thrashing and blocking scripts.
4. **Trace the OData call.** Use `/IWFND/TRACES` (and `/IWFND/GW_CLIENT` to replay) to separate Gateway time from backend time.
5. **Trace the ABAP/HANA work.** ST12 or ST05 for SQL, SAT for ABAP, PlanViz for the HANA plan.
6. **Compare against a standard app** with a similar data volume. If the standard app is fast, the custom service/UI is the likely culprit.
7. **Change one thing** — annotation, payload, async pattern, buffer — and re-measure the same journey.

### 3.9 UI5 release watchlist: fixes that look like performance problems

Not every "slow" or "broken" Fiori screen is a performance defect. Several UI5 Web Components releases in the source set fix lifecycle, rendering and i18n bugs that present as blank first paint, stale text, a component that never appears, or a search box that feels unresponsive.

These are correctness fixes, not benchmarks. Treat them as release gates and test the user-visible behaviour on the actual browsers, locales and devices in scope.

| Release     | Fix in the source                                 | Why it can look like a performance problem                                                                                                                                 | What to test                                                                                                        |
| ----------- | ------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| **v2.27.1** | i18n `languageAware` rendering drift              | A component may fail to re-render after a locale switch, leaving stale or blank text and the appearance of a hang                                                          | Switch language mid-session; check first paint and re-render; include RTL and complex date/number locales           |
| **v2.27.2** | `asyncFinished` guard changed to `hasOwnProperty` | A truthy check could read through the prototype chain, skip the expected await and render before async dependencies are ready — including an empty component with no error | Custom elements with async dependencies; slow network; assert `define()` is awaited and no empty first paint occurs |
| **v2.24.2** | Shellbar search state and overlay fixes           | Search that loses input, reopens incorrectly or repaints on every keystroke feels laggy even when the backend is fast                                                      | Rapid typing, open/close, keyboard navigation, narrow/mobile widths                                                 |
| **v2.26.0** | DatePicker width and input accessibility          | Layout shifts and inaccessible input can look like jank on small screens                                                                                                   | Narrow viewport, keyboard-only use, screen-reader labels                                                            |
| **v2.28.0** | NumericInput migration and bar-role review        | Input behaviour or validation changes can be mistaken for a performance regression during upgrade                                                                          | Numeric entry, mobile keyboard, validation and error states                                                         |

**How to use this list**

1. Pin the UI5 Web Components version and record it in the release notes.
2. Test in a branch with the same theme, locale, time zone and device mix as production.
3. Use Chrome DevTools Performance to compare long tasks and style/layout time before and after.
4. Include a language switch and a slow-network run in the regression suite.
5. Do not claim a speed improvement from a patch without measurement; the immediate benefit is often fewer support tickets and fewer "it froze" reports.

### 3.10 Fiori performance checklist

- [ ] Custom app portfolio reviewed for overlap with standard/Fiori Elements apps.
- [ ] List/detail/edit screens use Fiori Elements where the fit is reasonable.
- [ ] CDS annotations cover columns, filters, field groups and search.
- [ ] Every list uses server-side paging; no unbounded `$top`.
- [ ] `$select` and `$expand` are explicit; no full-entity payloads for a few fields.
- [ ] OData metadata is cached and not fetched on every navigation.
- [ ] Save/read calls are asynchronous; only the affected control is disabled.
- [ ] Inputs are debounced; long-running work is queued with completion feedback.
- [ ] Theme switching and custom themes are regression-tested after UI5 upgrades.
- [ ] Launchpad catalogs/groups are persona-based and assigned via PFCG roles.
- [ ] A p95 interaction target exists for the top user journeys, not just a page-load target.

---

## 4. OData, RAP and the CDS service layer

### 4.1 The RAP performance stack

A RAP application spans several layers, and a slow response can originate in any of them:

```text
Fiori UI
  → OData service (Gateway / RAP)
    → CDS projection / consumption views
      → behavior definition and implementation
        → CDS entity / database view
          → HANA plan and data
```

The RAP diagnostics article lists the common causes: inefficient CDS queries or annotations, misconfigured behaviour definitions, suboptimal OData design, backend resource bottlenecks and network latency in cloud or hybrid landscapes.

### 4.2 Ten-step RAP diagnostic checklist

The source article proposes the following sequence. It is a useful template even if you do not use every tool it names.

| Step | Check                                                                                          | Tool / evidence                                            |
| ---- | ---------------------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| 1    | Start with user-experience metrics: which transaction, which user, what latency?               | Fiori tools, SAP Cloud ALM, real-user monitoring           |
| 2    | Analyse OData call patterns: payload size, number of round trips, batch use                    | `/IWFND/GW_CLIENT`, `/IWFND/TRACES`, browser Network panel |
| 3    | Inspect CDS views and annotations for expensive joins, nested selects, missing filters         | DB EXPLAIN PLAN, PlanViz, annotation review                |
| 4    | Validate behaviour-definition efficiency: unnecessary validations, heavy `modify`/`save` logic | SAT, code review                                           |
| 5    | Review authorization checks and BAdIs for expensive operations during runtime                  | STAUTHTRACE, SAT, BAdI trace                               |
| 6    | Check database performance and locking: waits, deadlocks, temp space                           | ST12, ST05, HANA cockpit, lock monitor                     |
| 7    | Analyse network and infrastructure latency, especially cloud/hybrid                            | Cloud ALM, Focused Run, ping/traceroute, tunnel logs       |
| 8    | Use AI/telemetry-assisted root-cause analysis where available                                  | SAP AI insights, Cloud ALM anomalies                       |
| 9    | Set continuous monitoring and alerts for regressions                                           | Cloud ALM, Solution Manager, custom thresholds             |
| 10   | Enforce automated code-quality checks                                                          | ATC with RAP/performance checks                            |

The article's case study claims a 40% response-time improvement after index tuning, BAdI refactoring and fewer batch calls. Treat the number as illustrative, but the sequence is sound: UX → OData → CDS → behaviour → auth → DB → network → monitoring.

### 4.3 CDS design rules that affect runtime

The CDS articles and the HANA query article converge on a small set of rules:

1. **Filter early and as low as possible.** Do not assume the HANA optimizer will push a filter through every view layer. Put the constraint in the lowest view that can apply it.
2. **Set join cardinality correctly.** A calculation view that assumes many-to-many can build a massive intermediate result. One source reports an N:1 correction reducing memory by 70% and runtime from 40 seconds to under 5 seconds. Verify cardinality against the data model, not intuition.
3. **Prefer joins to nested selects.** A join lets the database optimise the access path; nested selects often produce repeated scans and extra round trips.
4. **Expose only what consumers need.** A CDS view with dozens of fields invites `SELECT *` behaviour downstream and increases serialization and transfer cost.
5. **Use parameters for selectivity.** A parameterised consumption view can apply tenant, client, fiscal year or other high-selectivity filters before materialising results.
6. **Check row granularity.** A view that returns one row per line item cannot be safely consumed by a query that expects one row per document. Duplicates and unnecessary rows are both performance and correctness problems.
7. **Validate before transport.** Preview representative data, compare against the intended business result, and review parameters, associations and performance before replacing production code.
8. **Do not bypass client handling.** When querying CDS views directly in HANA, set `CDS_CLIENT` first; otherwise the implicit ABAP client filter is missing and the result can mix clients.

```sql
-- Direct HANA access to a CDS view: set the client before any SELECT
SET 'CDS_CLIENT' = '400';
```

The `CDS_CLIENT` article is framed as a data-correctness issue, but it belongs in the performance chapter because it prevents a costly cycle of reconciliation, reruns and "fixes" that were never performance problems.

### 4.4 Push simple expressions into the database

`COALESCE` is a small but representative example of code pushdown. Instead of selecting rows into ABAP and looping to replace nulls:

```abap
SELECT amount, customer_name
  FROM zsales
  INTO TABLE @DATA(lt_sales).

LOOP AT lt_sales ASSIGNING FIELD-SYMBOL(<fs_sales>).
  IF <fs_sales>-amount IS NULL.
    <fs_sales>-amount = 0.
  ENDIF.
  IF <fs_sales>-customer_name IS NULL.
    <fs_sales>-customer_name = 'Unknown'.
  ENDIF.
ENDLOOP.
```

Do it in one statement:

```abap
SELECT COALESCE( amount, 0 ) AS amount,
       COALESCE( customer_name, 'Unknown' ) AS customer_name
  FROM zsales
  INTO TABLE @DATA(lt_sales).
```

The source notes that Open SQL supports `COALESCE` from ABAP 7.50, but not every expression is available in every release. If the logic is reused or the release is older, put it in a CDS view.

**Caveats**

- `COALESCE` handles nulls, not empty strings or other "falsy" values. Use `CASE` for more complex cleanup.
- Pushing logic into SQL can make debugging harder. Centralise and document it in CDS views rather than scattering expressions across programs.
- Measure with `GET RUN TIME` or SAT; do not assume a pushdown is faster if it changes the access path.

### 4.5 OData and Gateway tuning checklist

- [ ] The service exposes only the entities and fields the app needs.
- [ ] List reports use `$top`/`$skip` and a stable sort order.
- [ ] `$select` is present on every read; `$expand` is limited to required navigations.
- [ ] Filters are applied in the service, not in the browser.
- [ ] Expensive calculations are not repeated per row in a GET request.
- [ ] Batch requests are used for independent calls, but slow calls are visible individually.
- [ ] Metadata and annotations are cached.
- [ ] Error paths return quickly and do not retry synchronously in the UI.
- [ ] Gateway trace is enabled only for the investigation and disabled afterwards.
- [ ] A representative load test exercises concurrency, not just a single user.

### 4.6 CDS view entity consumption checklist

When replacing a table or older view with a CDS view entity in an ABAP `SELECT`:

- Inspect exposed elements and data types before coding.
- Confirm row granularity and whether the view already aggregates or joins.
- Preview representative data, including edge cases and empty results.
- Check parameter defaults and whether the caller must supply values.
- Review associations: are they used, and do they cause implicit joins or extra reads?
- Compare the result with the intended business data, not just row counts.
- Review the execution plan and performance before replacing production code.
- Add quality checks and a rollback path.

### 4.7 Service-layer bottom line

The service layer is where **data volume**, **round trips** and **authorization checks** meet. A service can be "correct" and still be slow because it returns too much, calls too often, or performs per-row work that belongs in a join. The highest-leverage fixes are almost always:

1. Fewer rows and fields.
2. Fewer round trips.
3. Set-based work in CDS/HANA.
4. Cheap authorization and behaviour logic on the hot path.

### 4.8 API governance for OData and integration services

API Management is infrastructure that enforces decisions; it is not the decision-making body. The governance article makes a point that matters for performance: a secure API proxy can still expose a duplicate business capability, an unsupported interface, or an endpoint with no accountable owner for its next upgrade.

**Why governance is a performance topic**

- **Duplicate APIs multiply load.** Two teams exposing the same customer or order capability create duplicate backend calls, duplicate caches and inconsistent results.
- **No traffic limits means no protection.** SAP API Management provides security policies and traffic controls. Without an agreed limit, one consumer can exhaust backend capacity and make every other consumer slow.
- **Unclear ownership slows incidents.** If an API degrades, the gateway team is not automatically the owner of the business semantics or the backend dependency.
- **Undocumented lifecycle changes break consumers.** Removing a field, tightening input validation or changing error semantics can trigger consumer retries and workarounds that look like performance regressions.

**A lightweight model**

| Artifact            | Minimum content                                                                                                                |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| **API record**      | Stable ID, business capability, contract/version, lifecycle state, owners, consumers, dependencies, data classification        |
| **Ownership**       | API product owner, technical owner, operations owner, data owner; durable support route and backup                             |
| **Inventory**       | Gateway proxies and products, Integration Suite artifacts, backend service registrations, repositories, consumer traffic       |
| **Reuse review**    | Business meaning, required fields, freshness/latency/volume, authorization, and a documented reuse/extend/compose/new decision |
| **Lifecycle gates** | Proposed → Approved → Active → Deprecated → Retired, with evidence for each transition                                         |

**Traffic and lifecycle controls to test**

- Invalid credentials are rejected at the appropriate enforcement point.
- Unauthorized access fails without leaking backend detail.
- Traffic limits protect backend capacity under a realistic consumer load.
- Logs support diagnosis without capturing full payloads or tokens.
- Alerts reach the recorded operations owner.
- Breaking changes have a replacement contract, consumer list, migration dates and an exit criterion.
- Low traffic alone is not proof that an API is unused; month-end or annual processes may be quiet during observation.

The governance model should cover OData services, SOAP services and RFC/BAPI dependencies, not only REST proxies. A reachable endpoint is not evidence of a supported contract. For performance work, the practical outcome is fewer duplicate endpoints, bounded consumer traffic, and a named owner who can answer "what changed?" during an incident.

---

## 5. ABAP application code

### 5.1 Why ABAP still decides HANA performance

Moving to HANA shifts the bottleneck but does not remove it. The database can scan and aggregate quickly; the application server still has to:

- decide what to read,
- move rows across the network,
- store them in internal tables,
- loop over them,
- and send a response back through Gateway.

The ABAP articles in the source set repeatedly find the same pattern: a report that "worked for years" slows down as data grows because it was written for a row-based database and a smaller volume. The fix is usually not a rewrite. It is respecting the cost of each statement.

### 5.2 The anti-patterns that dominate

| Anti-pattern                                        | Why it hurts                                            | Replacement                                      |
| --------------------------------------------------- | ------------------------------------------------------- | ------------------------------------------------ |
| `SELECT *` when only a few fields are used          | Moves and serialises unnecessary columns; bloats memory | Explicit field list                              |
| `SELECT` inside `LOOP`                              | One round trip per row; parsing and network overhead    | Bulk select + hashed lookup, or a join           |
| Nested loops over large internal tables             | Quadratic runtime                                       | Hashed/sorted lookup table                       |
| `READ TABLE` on a large `STANDARD TABLE`            | Linear scan                                             | `HASHED TABLE` or `SORTED TABLE` + binary search |
| `LOOP ... INTO wa` for read-only processing         | Copies every row                                        | `ASSIGNING FIELD-SYMBOL(<fs>)`                   |
| `CLEAR` on a huge table that is no longer needed    | Keeps memory allocated                                  | `FREE`                                           |
| Missing index on a selective custom-table query     | Full scan of millions of rows                           | Secondary index, verified with ST05/plan         |
| Buffering a volatile table                          | Constant invalidation; stale or contended buffer        | Buffer only small, read-mostly tables            |
| `FOR ALL ENTRIES` without deduplication/empty check | Empty driver returns all rows; huge IN lists            | Deduplicate, check emptiness, or use a join      |
| Untested code on small development data             | Problems appear only at production volume               | Test with realistic row counts and concurrency   |

### 5.3 SQL tuning: pay for the data you use

The most repeated example is `SELECT *`. One article estimates that on a 200-column table, selecting five columns can reduce data transfer by more than 90%. The exact percentage depends on the table, but the direction is reliable.

```abap
" Before: every column, including fields nobody reads
SELECT * FROM vbap
  INTO TABLE @DATA(lt_vbap)
  WHERE vbeln IN @s_vbeln.

" After: only the fields the program uses
SELECT vbeln, posnr, matnr, netwr, waerk
  FROM vbap
  INTO TABLE @DATA(lt_vbap)
  WHERE vbeln IN @s_vbeln.
```

Other SQL rules from the sources:

- **Filter in the database, not in ABAP.** A `WHERE` clause that can use an index or partition is cheaper than fetching everything and using `DELETE ... WHERE` in memory.
- **Prefer joins to nested selects.** A join gives the optimizer a chance to choose the access path; nested selects often repeat scans.
- **Check the execution plan, not just the syntax.** ST05 shows the statement and duration; DBACOCKPIT or the native plan shows whether an index or partition was used.
- **Watch implicit type conversions.** The HANA article describes a date filter comparing an `NVARCHAR` value to a `DATE` column, which prevented pruning and turned a selective query into a full scan. Align types in the predicate.
- **Do not add indexes blindly.** Every index consumes memory and slows writes. Add one for a measured, selective access path, then re-check the plan and the write workload.
- **Use `ORDER BY` only when the business needs it.** Sorting large result sets costs CPU and memory; if the consumer re-sorts, remove it.

A reported example: a custom Z-table with 30 million rows and no secondary index took eight hours to read by status. Adding a non-unique index reduced it to 25 minutes. That is a plausible order of magnitude for a full scan versus an index range scan, but verify the write overhead before copying the fix.

### 5.4 Internal tables: choose for the access pattern

| Table type       | Best at                                        | Avoid when                                                             |
| ---------------- | ---------------------------------------------- | ---------------------------------------------------------------------- |
| `STANDARD TABLE` | Append, sequential loops, small tables         | Repeated key lookup on a large table                                   |
| `SORTED TABLE`   | Range access, ordered iteration, binary search | Frequent inserts that break the sort order                             |
| `HASHED TABLE`   | Constant-time full-key lookup                  | Range scans, ordered output, non-unique keys without a secondary table |

The strongest example in the set: a purchasing reconciliation program matched 50,000 `EKPO` lines against a 30,000-row standard table using `READ TABLE ... WITH KEY`. That is roughly 750 million comparisons. Changing the lookup table to `HASHED TABLE ... WITH UNIQUE KEY matnr` reduced the matching step from four minutes to 0.3 seconds. Another article reports a 40-second report dropping to 12 seconds after converting the main lookup table to hashed and replacing `INTO` with `ASSIGN`.

```abap
TYPES: BEGIN OF ty_order,
         order_id TYPE vbeln,
         amount   TYPE netwr,
       END OF ty_order.

DATA: ht_orders TYPE HASHED TABLE OF ty_order
                WITH UNIQUE KEY order_id.

FIELD-SYMBOLS: <order> TYPE ty_order.

LOOP AT ht_orders ASSIGNING <order>.
  <order>-amount = <order>-amount * lv_factor.
ENDLOOP.
```

Field symbols avoid the implicit copy of the whole row into a work area. One source measures up to a 15% reduction in loop runtime on large tables from this change alone. The gain depends on row width and what the loop does; measure it.

**Internal-table hygiene**

- Keep the key definition stable. A hashed table with the wrong key is just a slower table.
- Use a sorted secondary table only when you need range or ordered access.
- `FREE` large tables that are no longer needed; `CLEAR` keeps the memory allocated.
- Avoid growing a table to millions of rows and then sorting it repeatedly; sort once or use a sorted table.
- For very wide structures, consider accessing only the fields you need rather than copying the whole row.

### 5.5 Break the loop-select habit

The classic pattern is a loop over documents that issues one `SELECT` per document, often followed by another `SELECT` per line item. One article describes 10,000 deliveries, each fetching a shipment and carrier record: 30,000 database round trips, each with parsing and network overhead.

The fix is to fetch in bulk and look up in memory:

```abap
" 1) Read the driving set once
SELECT vbeln FROM vbrk
  INTO TABLE @DATA(lt_vbeln)
  WHERE erdat IN @s_erdat.

" 2) Read all dependent items once
SELECT vbeln, posnr, matnr, netwr
  FROM vbrp
  INTO TABLE @DATA(lt_items)
  FOR ALL ENTRIES IN @lt_vbeln
  WHERE vbeln = @lt_vbeln-table_line.

" 3) Build a hashed lookup and process
DATA lt_item_idx TYPE HASHED TABLE OF ty_item
                 WITH UNIQUE KEY vbeln posnr.
" ... fill lt_item_idx ...
```

`FOR ALL ENTRIES` is not a universal replacement. The sources warn:

- An empty driver table makes `FOR ALL ENTRIES` return **all** rows. Check `lines( lt_driver ) > 0` first.
- Deduplicate the driver table; duplicate entries add work and can produce duplicates.
- Very large driver tables generate long `IN` lists that can hit SQL statement limits or confuse the optimizer.
- For large or complex sets, a join or a temporary key table is often better.

### 5.6 Table buffering: cheap reads, real trade-offs

SAP table buffering keeps small, read-mostly tables in the application server's shared memory, avoiding a database round trip for every read. The source article calls it a first-class performance lever, especially for master data and configuration tables read by every OData call or ML inference.

**Candidate profile:** small (the article suggests typically fewer than 2,000 rows), read frequently, written rarely, and not required to be transactionally consistent to the millisecond.

| Buffering type | Behaviour                                   | Good fit                                                           | Watch out                                                  |
| -------------- | ------------------------------------------- | ------------------------------------------------------------------ | ---------------------------------------------------------- |
| **Full**       | Entire table loaded on first access         | `T001` company codes, `T005` countries, static custom lookups      | Any update invalidates the whole buffer on all app servers |
| **Generic**    | Only rows matching a key range are buffered | `BKPF` by company code and fiscal year, medium-sized active tables | Key design must match access patterns                      |
| **Single**     | Only the last accessed row is buffered      | Small, frequently re-read single records                           | Rarely the best choice for reporting                       |

Configure in `SE11` → Technical Settings → Buffering. Monitor with `ST02`.

A reported example: a real-time scheduling service made 40,000 reads per minute to an 800-row custom configuration table. Enabling full buffering dropped average DB response time from 12 ms to under 2 ms and cut HANA CPU by 18%. Another article's rule of thumb: a table buffer hit ratio below 92% often indicates missing or poorly configured buffering.

**Caveats**

- Do not buffer tables that change frequently; invalidation can make buffering worse than direct reads.
- Buffering does not replace indexing. A large table with a bad predicate still needs a proper access path.
- Test invalidation across multiple application servers, not just one.
- A buffer hit ratio is a symptom, not a goal; a low ratio on a table that should not be buffered is not a problem to "fix" by buffering it.

### 5.7 Code pushdown: move set-based work to HANA

The S/4HANA articles describe the core principle as **minimising data movement between the database and the application layer**. The main tools:

| Tool                     | Use it for                                                                 | Notes                                                   |
| ------------------------ | -------------------------------------------------------------------------- | ------------------------------------------------------- |
| **Open SQL expressions** | Simple calculations, `COALESCE`, `CASE`, string/date functions, aggregates | Release-dependent; test on your ABAP release            |
| **CDS views**            | Reusable semantic models, joins, annotations, OData exposure               | Best when the logic is shared or needs UI annotations   |
| **AMDP**                 | Complex SQLScript transformations and procedures                           | Powerful but HANA-specific; harder to debug and port    |
| **Calculation views**    | HANA-side modelling, aggregation, complex joins                            | Requires HANA modelling skills and lifecycle discipline |

The sources are enthusiastic about pushdown but not dogmatic. They also warn:

- Do not push logic into the database if it makes the business rule invisible or unmaintainable. Centralise it in a documented CDS view.
- AMDP and HANA-specific SQL reduce portability and can complicate upgrades.
- A pushdown that changes the access path can be slower. Measure the plan, not just the elapsed time on a small dataset.
- Keep authorization and client handling in mind. A direct HANA query bypasses ABAP client handling unless `CDS_CLIENT` is set.

A sensible decision order:

1. Can a join or a `WHERE` clause remove the row-by-row work? Do that first.
2. Can a CDS view express the logic and be reused? Prefer CDS.
3. Is the transformation complex and HANA-specific? Consider AMDP or a calculation view.
4. Is the logic trivial and release-compatible? Open SQL expression.

### 5.8 Testing and code review

The sources agree that performance defects should be caught before production, not during month-end.

**Tools**

- **ST05 (SQL trace):** the truth-teller for database calls. Trace the program, sort by duration, and investigate any statement that accounts for more than a small share of runtime. Do not enable aggregation initially; the detailed record often reveals row counts and the plan.
- **SAT (ABAP Runtime Analysis):** finds non-database hotspots such as nested loops, string operations and internal-table churn.
- **ST12:** combines ABAP and SQL trace for a single transaction; useful when the boundary between code and database is unclear.
- **SCI / ATC:** static checks for `SELECT *`, missing `BINARY SEARCH`, missing `ORDER BY` keys and other patterns. Use them as a review gate, not as proof of performance.
- **Realistic test data:** a program that is fast on 1,000 rows can be unusable on 10 million. Test with production-like volumes and concurrency.

**Code-review questions**

- [ ] Is every `SELECT` field list explicit?
- [ ] Is there any `SELECT` inside a loop?
- [ ] Are large internal tables accessed by key? If so, is the table hashed or sorted?
- [ ] Are read-only loops using field symbols rather than copying work areas?
- [ ] Are large tables released with `FREE` when no longer needed?
- [ ] Are `FOR ALL ENTRIES` drivers deduplicated and checked for emptiness?
- [ ] Is the predicate type-compatible with the column type?
- [ ] Is there an index or partition that supports the access path?
- [ ] Has the change been traced with ST05/SAT on realistic data?
- [ ] Does the change affect an OData/Fiori hot path, and has the end-to-end journey been re-measured?

### 5.9 ABAP performance checklist

- [ ] Top 10 programs by DB time and CPU time identified from ST03N.
- [ ] `SELECT *` eliminated from hot paths.
- [ ] Loop-select patterns replaced with bulk reads/joins.
- [ ] Hashed/sorted tables used for large key lookups.
- [ ] Field symbols used for read-only or in-place loops.
- [ ] `FREE` used for large tables that are no longer needed.
- [ ] Buffering reviewed for small, static, read-mostly tables.
- [ ] Pushdown opportunities assessed (Open SQL, CDS, AMDP).
- [ ] ST05/SAT evidence recorded before and after the change.
- [ ] ATC/SCI performance checks part of the review.

---

## 6. SAP HANA and the data layer

### 6.1 The mental model: fast, not magic

HANA's in-memory column store removes many old bottlenecks, but it introduces new ones:

- If the working set does not fit in memory, the column store unloads or the OS swaps, and latency collapses.
- A column store still needs a sensible plan. A full scan of a fact table is expensive even in memory.
- A single statement can consume enough memory to trigger an out-of-memory event or starve other work.
- Workload management matters because analytical, transactional and batch work compete for the same resources.

The HANA performance guide puts it directly: moving to an in-memory columnar store does not eliminate tuning; it shifts the problem.

### 6.2 Memory management

**The first check: is HANA swapping or unloading?**

- `global_allocation_limit` in `global.ini` caps total HANA memory. The source recommends typically 80–90% of physical RAM, leaving headroom for the OS and other processes. The exact value depends on the host's role and co-located services.
- On multi-socket hosts, NUMA-aware placement can avoid remote-memory access. One source reports a 40% improvement in BW queries after setting affinity and aligning with SLES parameters. Treat this as a hypothesis for your hardware.
- `minimal_unload_priority` can keep frequently scanned tables resident. Monitor `M_CS_UNLOADS` weekly.
- If `M_MEMORY` shows swapped-out memory or `HANA_Disks` shows heavy paging, the in-memory advantage is already lost.

**Useful monitoring views**

```sql
-- Host-level memory and CPU
SELECT ROUND(TOTAL_MEMORY_SIZE/1024/1024, 2) AS "Total Mem (MB)",
       ROUND(USED_MEMORY_SIZE/1024/1024, 2)  AS "Used Mem (MB)"
FROM M_HOST_RESOURCE_UTILIZATION;

-- Top memory-consuming services
SELECT SERVICE_NAME,
       ROUND(USED_PHYSICAL_MEMORY/1024/1024, 2) AS USED_MB
FROM M_SERVICE_MEMORY
ORDER BY USED_PHYSICAL_MEMORY DESC
LIMIT 5;

-- Largest column-store tables
SELECT TABLE_NAME,
       ROUND(MEMORY_SIZE_IN_TOTAL/1024/1024, 2) AS MEM_MB
FROM M_CS_TABLES
ORDER BY MEMORY_SIZE_IN_TOTAL DESC
LIMIT 10;

-- Expensive statements
SELECT * FROM M_EXPENSIVE_STATEMENTS
ORDER BY DURATION_MICROSEC DESC
LIMIT 20;
```

**Limits that stop runaway statements**

- `statement_memory_limit` caps memory per SQL statement. The query article uses 32 GB as an illustrative value; choose based on your host and workload.
- `max_memory_context` and `max_memory_per_operation` control internal operation memory.
- These are safety limits, not a substitute for fixing a bad plan. A low limit can make a legitimate query fail; a high limit can let one query starve the system.

**Data lifecycle**

- Schedule column-store merges in low-usage windows.
- Use data aging/archiving to keep cold data out of the hot working set.
- Balance retention against the business need for recent data; "keep everything in memory" is a sizing decision, not a default.

### 6.3 Query optimisation with plans, not guesses

**PlanViz / EXPLAIN PLAN**

The sources consistently recommend starting with the execution plan:

```sql
EXPLAIN PLAN FOR
SELECT * FROM ZCDS_BSEG_HUGE WHERE ...;

SELECT * FROM PLAN_TABLE
WHERE OPERATION = 'TABLE SCAN';
```

In HANA Studio, PlanViz shows the operator tree. Look for:

- Full table scans on large fact tables.
- High estimated row counts versus actual rows.
- Sort or aggregation operators spilling to disk/temp.
- Missing partition pruning.
- Implicit type conversions that prevent index or partition use.
- Joins that build a large intermediate result because cardinality is wrong.

**A representative fix**

A production-planning report performed eight left outer joins and took 15 minutes. PlanViz showed a date filter applied after a full scan because the predicate was `NVARCHAR` while the column was `DATE`. Rewriting the predicate with the correct type and splitting an `OR` condition into two `UNION ALL` branches brought the query to sub-second in the source's anecdote.

**Rules that generalise**

1. Filter early, in the lowest view or subquery that can apply the filter.
2. Do not assume the optimizer pushes filters through every layer; verify in the plan.
3. Align data types in predicates.
4. Split complex `OR` conditions when each branch can use a different access path.
5. Check join cardinality in calculation views; a wrong cardinality can explode the intermediate result.
6. Avoid `SELECT *` in views consumed by ABAP or OData; expose only needed fields.
7. Re-check the plan after statistics, data volume or partitioning changes.

### 6.4 Indexing: less is often more

HANA's column store already builds inverted indexes on columns. Additional structures help specific patterns:

| Structure                          | Use for                                                                    | Cost                                   |
| ---------------------------------- | -------------------------------------------------------------------------- | -------------------------------------- |
| **Composite / concatenated index** | Predicates that filter on multiple columns together                        | Memory and write maintenance           |
| **Full-text index**                | Text search                                                                | Memory, indexing time, specialised use |
| **Secondary index**                | Selective access path not served by the column store                       | Memory and write overhead              |
| **Partitioning**                   | Large tables with a natural range (date, region) and pruning opportunities | Design and maintenance complexity      |

The HANA guide warns against classic B-tree habits and over-indexing. Every additional structure consumes memory and slows inserts/updates. Add an index for a measured, selective query, then verify the plan and the write workload. If a query scans most of the table anyway, an index may not help.

### 6.5 Workload management

A single long-running query can consume enough memory to cause an OOM event and take down critical processes. Workload classes let you separate priorities:

```sql
CREATE WORKLOAD CLASS "CRITICAL_FOREGROUND" SET 'PRIORITY' = 9;
ALTER WORKLOAD CLASS "CRITICAL_FOREGROUND" ENABLE;

ALTER USER SALES_APP_USER
  SET PARAMETER WORKLOAD_CLASS = 'CRITICAL_FOREGROUND';
```

A practical split from the source:

- High priority: real-time sales order processing, interactive Fiori transactions.
- Medium: standard reporting.
- Low: nightly loads, background aggregation, data extraction.

The non-obvious point: **developers should define workload classes with Basis**, not wait for a DBA to guess. The class must match the actual connection/user and the business criticality. The query article claims workload classification reduced critical query wait times by 40% during peak loads; treat that as a directional claim and measure your own waits.

### 6.6 Monitoring with HANA Cockpit

HANA Cockpit is often opened only during an incident. The source argues it should be used continuously because it shows:

- Used memory versus total allocation.
- Host CPU utilization.
- Data and log disk fill.
- Alert states.
- SQL plan cache and workload analysis: which statements consume execution time, CPU or memory.

The practical sequence is:

1. Configure alerts and thresholds before the incident.
2. Baseline normal behaviour, including batch windows and month-end.
3. Identify the top statements by CPU, memory and duration.
4. Correlate with application changes, data loads and configuration changes.
5. Change one thing; re-measure.

### 6.7 HANA Cloud scale-out: capacity is not throughput

The HANA Cloud article is careful about a planned capability. The key distinctions:

| Mechanism                                | Intended requirement                                      |
| ---------------------------------------- | --------------------------------------------------------- |
| Vertical scale-up                        | Data still fits on one node; need more CPU/memory         |
| Elastic compute nodes                    | Temporary peaks such as month-end reporting               |
| Permanent horizontal scale-out (planned) | Data volumes that permanently exceed single-node capacity |

The planned architecture is a shared-nothing cluster with one coordinator and multiple workers. Tables and partitions are distributed; the coordinator orchestrates query execution. Applications see one HANA Cloud instance with the same SQL interface and connection endpoint.

**What the announcement does not establish**

- Identical performance to a single node.
- A linear speed-up from adding workers.
- Zero-cost or zero-risk online resizing.
- Specific migration tools, supported topologies, regions or pricing.

**What to test before committing**

- Baseline compressed data size, peak memory, execution-memory demand, ingestion growth and retention.
- Build an acceptance workload with joins, aggregations, writes, selective reads and realistic concurrency.
- Set latency and throughput thresholds **before** testing.
- Measure p95 latency, not just average.
- Test partition balance and data locality; a join that moves large intermediate results between nodes can offset parallelism.
- Rehearse migration, object coverage, reconciliation, cutover time and fallback.
- Test backup/restore and failure handling independently; scale-out is not an availability guarantee.

Bottom line from the source: additional aggregate memory is the proposition; predictable workload performance must still be demonstrated.

### 6.8 The wider data layer

**SAP Datasphere: every remote hop costs latency**

The Datasphere article describes dashboards that should refresh in seconds taking 45 seconds or more because the model federates across too many sources. Recommendations:

- Flatten analytical models early; do not stack a dozen virtual views.
- Push aggregation to the HANA Cloud engine, not the reporting tool.
- Prefer star schemas; load dimensions locally if they do not need to be remote.
- Audit "virtualization depth." More than two layers of virtual objects between source and analytic model is a refactoring signal.
- Replace deep virtual chains with replication/snapshots for data that does not need sub-minute freshness.
- Bundle API calls instead of splitting into many small queries.
- Materialise frequently run aggregates in a HANA calculation view and schedule them after replication.

**BW aggregates: still useful, but dangerous**

The BW article argues that aggregates are not obsolete in the HANA era, but unmanaged aggregates cause stale data and batch sprawl.

- Use `RSDDV` to inspect aggregates; `RSRT` to see whether a query used one; `RSRV` to check consistency; `RSDDSTATAGGR` for usage counts.
- Schedule a rollup after every load. A missed rollup means silently wrong numbers.
- Compress aggregates regularly; open request IDs bloat them and slow rollup.
- Prune ruthlessly: the source reports 30–40% of aggregates with zero hits over a quarter in systems it audited.
- Keep an aggregate only if it covers at least three top-used queries and reduces rows by an order of magnitude.

**SAP Data Services: parallelism, pushdown, bulk**

The Data Services article lists the levers that matter:

- **Degree of parallelism (DOP):** split processing across threads/nodes; test for I/O bottlenecks and do not over-parallelise.
- **Pushdown SQL:** let the database perform transforms where supported; monitor the "pushed down" percentage.
- **Bulk loading and partitioning:** use bulk inserts and partition large dataflows.
- **Cache and memory:** persistent caches for lookups; tune job-server memory; watch for skew.
- **Profiling:** identify skewed keys before increasing DOP; skew above 20% is a signal to partition.

A reported example: a 10-million-row customer sync with single-threaded validation took 2.5 hours; DOP 8 plus pushdown brought it to 28 minutes. Another job went from four hours to 45 minutes. These are illustrative, but the levers are real.

**SLT / SDI**

For data loading performance, the HANA documentation guide recommends:

- SLT: check the number of parallel jobs, table splitting and the replication scenario (real-time versus scheduled) in `LTRC`.
- SDI: check flowgraph parallelism and adapter settings, including batch size.
- Rule out network latency with simple `ping`/`iperf` tests before changing the data flow.

### 6.9 HANA health checklist

- [ ] `global_allocation_limit` reviewed against physical RAM and host role.
- [ ] No sustained swapping or unexpected column-store unloads (`M_CS_UNLOADS`).
- [ ] Top memory consumers reviewed (`M_SERVICE_MEMORY`, `M_CS_TABLES`).
- [ ] Expensive statements reviewed (`M_EXPENSIVE_STATEMENTS`) and correlated with applications.
- [ ] PlanViz/EXPLAIN PLAN used for the slowest statements.
- [ ] Join cardinality and filter pushdown checked in calculation/CDS views.
- [ ] Indexes justified by access patterns; over-indexing avoided.
- [ ] Workload classes defined with the business and assigned to the right users/connections.
- [ ] `statement_memory_limit` set to stop runaway queries without blocking legitimate work.
- [ ] HANA Cockpit alerts and baselines configured.
- [ ] Data aging/archiving and merge windows agreed.
- [ ] Scale-out evaluated on throughput/latency evidence, not memory alone.

---

## 7. SAP BTP integration, connectivity and runtime

### 7.1 How BTP affects application performance

BTP is not just an integration layer; it is part of the call path. A Fiori app in BTP calling an on-premise S/4HANA service traverses:

```text
Browser → BTP app/router → Destination service → Connectivity proxy
        → Cloud Connector tunnel → on-prem reverse proxy/ICM → ABAP → HANA
```

Every extra hop adds latency, and every misconfiguration adds retries, timeouts or auth round trips. The BTP articles are mostly troubleshooting guides, but they are performance-relevant because **a connectivity fault often presents as a slow or hanging application**, not as an obvious network error.

### 7.2 Cloud Connector

The field guide describes the Connectivity Proxy as a "polite liar": it masks the real failure behind opaque 502/504 responses. Troubleshoot in dependency order:

1. **Tunnel health.** Is the Cloud Connector connected to the intended BTP subaccount?
2. **Location ID mapping.** Does the destination's `CloudConnectorLocationId` exactly match the connector's location ID? Location IDs are case-sensitive; a mismatch can silently return 502.
3. **Target host accessibility.** Is the on-premise host/port reachable from the connector, and is the resource path exposed?

**Useful checks**

```bash
# Cloud Connector command-line status (where available)
lscct --list

# REST status endpoint
GET /api/v1/connection/status
# expected: "connected": true, "subaccount": "<your-subaccount>"

# Outbound connectivity to the region endpoint
telnet connector.cf.eu10.hana.ondemand.com 443
```

**Common causes**

- Local proxy configuration changed on the Cloud Connector host.
- Firewall blocks outbound 443 to `connector.cf.<region>.hana.ondemand.com`.
- TLS trust problem on the Cloud Connector JVM; look for `PKIX path building failed` in `ljs_trace.log`.
- Destination uses a virtual host/port that does not match the Cloud Connector mapping.
- Resource path is not in the allowlist.
- Location ID is empty on one side and set on the other.

**Logs and traces**

- `ljs_trace.log` for tunnel, TLS and connection issues.
- `connector.log` for connector operations.
- The BTP subaccount audit/connectivity logs for the cloud side.
- Enable debug only for a bounded window; verbose logs grow quickly and may contain sensitive data.

**If the Connectivity Proxy runs on Kubernetes**

The proxy may be a containerised component rather than a fixed host. Check:

```bash
kubectl get pods -n <namespace> -l app=connectivity-proxy
kubectl logs -n <namespace> <pod-name> -c connectivity-proxy -f
kubectl exec -n <namespace> <pod-name> -c connectivity-proxy -- nslookup <on-prem-host>
```

Look for TLS handshake failures, destination-not-found and authentication errors. The proxy supports dynamic log-level changes through its management API, which avoids restarting pods during production diagnostics; revert the level afterwards. Also verify Kubernetes network policies, service/ingress configuration and DNS resolution, not just the SAP-side destination.

**Performance note:** a healthy tunnel can still be slow. Check the network path, the on-prem reverse proxy, the backend ICM and the actual service response time. Do not stop at "Cloud Connector is connected."

### 7.3 Destinations

The destination guide's core rule: **inspect the destination before changing application code.**

Before debugging OAuth or the network, confirm you have the right permissions. Creating or editing a subaccount destination requires subaccount **Administrator** access; binding a service instance and reading destination properties in Cloud Foundry requires **Space Manager** or **Developer** in the relevant space. A `403` can be a permission problem, not a token problem.

A useful model separates three questions:

| Question     | What to check                                                            |
| ------------ | ------------------------------------------------------------------------ |
| **Endpoint** | Scheme, host, port, path, environment (dev/test/prod)                    |
| **Route**    | `Internet` vs `OnPremise`, Cloud Connector mapping, DNS, firewall, proxy |
| **Identity** | Authentication type, credential validity, backend authorization          |

**Step-by-step**

1. **Find the destination the application actually resolves.** Dev, test and prod may have similar names; a test against the wrong one produces irrelevant results. Check service bindings and destination configuration scope.
2. **Verify the URL with the backend owner.** Confirm scheme, host, port, base path and environment. Check how the app combines the destination base path with the service path; duplicated or missing path segments are common.
3. **Match authentication to the backend requirement.** `NoAuthentication`, `BasicAuthentication`, `OAuth2ClientCredentials`, `OAuth2SAMLBearerAssertion`, `PrincipalPropagation` are not interchangeable. Do not switch to `NoAuthentication` just to make a test pass.
4. **Confirm proxy type.** `Internet` for an internet-reachable endpoint; `OnPremise` for a Cloud Connector-exposed backend. Choose by architecture, not by the hostname's location.
5. **Run Check Connection, but understand its limits.** It validates destination metadata and basic reachability. It does not prove the application's path, method, payload or user context works.
6. **Validate the real application request.** Capture the resolved destination, method, sanitized path, status, timestamp and correlation ID. Compare with the failing user journey.

**Triage table**

| Result                               | Next checks                                                         |
| ------------------------------------ | ------------------------------------------------------------------- |
| Name-resolution failure              | Hostname, DNS, selected route                                       |
| Timeout / connection refused         | Port, listener, firewall, mapping, backend availability             |
| TLS/certificate error                | Certificate validity, hostname match, trust chain                   |
| HTTP 401                             | Missing/rejected authentication, expired secret, token audience     |
| HTTP 403                             | Authorization, scopes, role assignment, backend auth object         |
| HTTP 404                             | Endpoint path, service activation, routing                          |
| Check Connection succeeds, app fails | Runtime binding, destination resolution, request path, user context |

### 7.4 Principal propagation

Principal propagation is a frequent source of "it works with a technical user but fails for real users" incidents. The article's rule: **prove each identity boundary separately.**

```text
User
  → UAA/XSUAA authentication
  → BTP app receives validated user context
  → Destination + Connectivity services
  → Cloud Connector receives propagated identity
  → Cloud Connector creates a short-lived user certificate
  → Backend trusts the certificate and maps it to a local user
  → Backend evaluates that user's authorizations
```

**Checks**

1. **One reproducible failure.** One user, one destination, one read-only request; record UTC time, request ID, expected backend user and status.
2. **Application retains user context.** The app must validate the token and use the user's token for the outbound call, not a client-credentials token. For custom clients, `Proxy-Authorization` authorizes the proxy; `SAP-Connectivity-Authentication` carries the user token. Prefer SDK handling.
3. **Destination and route.** The destination host/port must match the Cloud Connector **virtual** mapping, not necessarily the physical backend. Check location ID, resource allowlist and that no override changes the auth method.
4. **Certificate generation.** Check the identity provider attributes, subject pattern (`CN=${name}` is an example), certificate validity and clock sync. `${name}` may not equal the ABAP username.
5. **Backend trust and mapping.** Inspect `STRUST` for the certificate chain, `CERTRULE` for certificate-to-user mapping, the account's validity and the service authorizations. Use `STAUTHTRACE` under controlled conditions for a 403.
6. **Correlate logs.** Application → Cloud Connector → backend TLS/ICM → backend authentication → service authorization. Find the first broken boundary.

**Performance angle:** failed principal propagation can cause repeated redirects, token exchanges and retries. Fixing it removes latency as well as errors.

### 7.5 Integration Suite: retries and logging

**Hybrid integration design**

The hybrid-landscape article points out that on-premise RFC/IDoc/SOAP and cloud REST/event patterns create structural latency:

- **Data consistency and replication lag:** on-premise changes may not reach cloud analytics quickly enough, so reports look slow or wrong.
- **Network hops:** every on-premise ↔ cloud round trip adds latency; real-time SLAs can fail even when both systems are healthy.
- **Protocol translation:** middleware adds mapping and serialization cost.

Its architectural advice is API-led connectivity, reusable API contracts, event-driven patterns for decoupling, and monitoring on both sides of the tunnel. For performance, the practical rule is: **do not use a synchronous request/response chain for work that can be queued, batched or event-driven.**

**Retries**

Naive retries can cause duplicate messages, overload a struggling receiver, or create a retry storm. The source recommends:

- **Exponential backoff with jitter.** Example: five retries with a 10-second base, increasing 10/20/40/80/160 seconds, plus ±5 seconds jitter.
- **Circuit breaker.** Stop retrying after a failure threshold; allow a limited half-open probe after a cool-down.
- **Dead-letter queue.** After max retries, park the message for inspection/reprocessing instead of retrying forever.
- **Idempotency.** Use a unique message/transaction ID so a retry does not duplicate a business document.
- **Context-aware decisions.** Optionally use historical failure data to decide whether a retry is likely to succeed. Start simple; do not add AI to a broken retry loop.

**Logging**

The logging article is careful: excessive logging is an anti-pattern, but it does **not** claim a measured performance improvement. The mechanism is still real: serializing every header, property and payload into an attachment adds CPU, memory and I/O, and full payload logs are a security risk.

Recommendations:

- Define a small logging contract: correlation ID, processing stage, error category.
- Use an allowlist, not "log everything except secrets."
- Never log the full payload routinely; capture the smallest useful fragment only for a specific investigation.
- Keep error categories controlled (`VALIDATION_FAILED`, `MAPPING_FAILED`, `RECEIVER_TIMEOUT`), not raw exception text.
- Runtime Trace is separate from custom logging; enabling one does not disable the other.
- Measure before claiming a performance gain; the immediate goal is less diagnostic noise with enough context.

### 7.6 Identity, MTA and multitenant diagnostics

These are not performance topics in the narrow sense, but they generate the 401/403/timeout tickets that look like performance problems.

**XSUAA**

- Decode the JWT before changing trust configuration: `iss`, `aud`, `scope`, `iat`, `exp`.
- `insufficient_scope` means the token was accepted but the required scope is missing; check role collections and `xs-security.json`.
- An issuer mismatch usually points to trust configuration or a stale SAML metadata exchange.
- Clock skew beyond the default tolerance (~60 seconds) causes `invalid_token` even when the token looks valid.
- Build a health endpoint that returns decoded claims for a test user, and assert critical scopes after deployment.

**MTA subscription**

- Capture live `cf logs` during the subscription attempt, not just `--recent`.
- Compare working and failing subaccounts: entitlements, service plans, subdomain, route domains, service instances.
- A deployment that reports success can still leave a service instance inconsistent.

**Multitenant ABAP on BTP**

- Tenant separation is not `sy-mandt`; use the tenant context and tenant-aware CDS parameters.
- Filter SLG1 and ST22 by tenant; a log without tenant context is nearly useless.
- Check background jobs (`SJOBMON`) for missing tenant switches.
- A missing tenant filter can cause wrong data and unnecessary scanning; parameterise the view, for example `p_tenant : abap.tenant(1)`.

### 7.7 Collecting BTP traces without making things worse

The trace article recommends a coherent, scenario-specific evidence set:

1. Define the scenario: tunnel failure vs resource access failure.
2. Follow SAP KBA 2746754 for the required diagnostics; KBA 2452568 covers Cloud Connector logs/traces.
3. Preserve baseline logs and configuration before changing anything.
4. Enable only the required traces (CPIC, payload, TLS) for the shortest practical window.
5. Reproduce once; record UTC timestamps and request IDs.
6. Correlate application, connector and backend timelines.
7. Restore trace levels and package sanitized evidence for support.

Payload traces can expose business content and may capture unrelated requests for the subaccount. Treat them as sensitive, restrict access and delete them when the investigation ends.

### 7.8 BTP connectivity checklist

- [ ] Cloud Connector shows **Connected** for the intended subaccount.
- [ ] Location ID matches exactly (case included) on both sides.
- [ ] Virtual host/port and resource allowlist match the destination.
- [ ] Outbound 443 to the region endpoint is open; no TLS/PKIX errors.
- [ ] Destination URL, path composition, auth type and proxy type verified with the backend owner.
- [ ] Check Connection run, but the real application request also tested.
- [ ] Principal propagation tested with a real user, not only a technical account.
- [ ] Certificate trust (`STRUST`) and user mapping (`CERTRULE`) validated.
- [ ] Retry policy has backoff, a circuit breaker, a DLQ and idempotency.
- [ ] Logging uses an allowlist; no routine full-payload capture.
- [ ] Traces enabled only for a bounded window and restored afterwards.
- [ ] End-to-end p95 latency measured, not just "connection successful."

### 7.9 Node.js and SAP Cloud SDK for JavaScript

Node.js is now a first-class runtime in SAP landscapes: CAP Node.js services, the approuter, custom BTP microservices, Cloud SDK clients and integration workers. Performance problems in these apps rarely announce themselves as "Node is slow." They appear as a blocked event loop, an unbounded cache, a destination lookup on every request, a large JSON payload, a memory leak under concurrency, or an auth retry loop.

The Cloud SDK release notes below are source-backed. The runtime checklist also draws on standard Node.js/CAP engineering practice, not a single SAPExpert.AI article.

#### Where Node.js sits in the call path

```text
Browser / Fiori
   → approuter (auth, routing, static content, sessions)
     → CAP Node.js service or custom microservice
       → SAP Cloud SDK (destination, connectivity, OData/OpenAPI client)
         → BTP Destination/Connectivity → Cloud Connector → S/4HANA
       → HANA client pool → SAP HANA Cloud / HDI
```

Each hop can add latency. The Node.js process itself can also become the bottleneck if it blocks the event loop or holds too much memory.

#### Runtime levers

| Area                   | Lever                                                                                                                                       | Evidence to collect                                     |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------- |
| **Event loop**         | No synchronous `fs`, `crypto`, `zlib` or huge `JSON.parse` on the request path; move CPU-heavy work to worker threads or a separate service | Event-loop lag, long tasks, CPU profile, p95 latency    |
| **Connections**        | Reuse HTTP agents/clients; keep-alive; bounded socket pools; one HANA pool per process, sized across instances                              | Socket usage, pool wait time, connection errors         |
| **Caching**            | Cache destinations, IAS/XSUAA tokens, metadata and reference data with a bounded LRU and explicit invalidation                              | Cache hit ratio, heap growth, token refresh rate        |
| **Payload**            | Compression, streaming, pagination, `$select`/`$expand`, avoid buffering large files or JSON bodies                                         | Response bytes, serialization time, memory              |
| **Memory**             | Set a realistic `--max-old-space-size`; size Cloud Foundry memory; take heap snapshots; avoid unbounded arrays/maps                         | Heap used, GC time, restarts, OOM kills                 |
| **Logging**            | Structured, asynchronous, level-controlled; never log tokens or full payloads                                                               | Log volume, I/O wait, sensitive-data exposure           |
| **Build/dependencies** | Lockfile, `npm audit`, current Cloud SDK, regenerate OpenAPI clients after SDK/TypeScript upgrades                                          | Build time, audit findings, generated-client drift      |
| **Scaling**            | Horizontal instances for stateless services; sticky sessions only where required; pool size × instances must fit the DB limit               | Instance count, CPU/memory per instance, DB connections |

#### SAP Cloud SDK for JavaScript: release watchlist

The SDK releases in the source set are mostly connectivity and correctness fixes, but several have direct performance or memory implications.

| Version           | Change                                                                                                                 | Performance / operational impact                                                                                                                                                                            |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **4.1.2**         | Patches an Axios denial-of-service vulnerability                                                                       | A DoS can exhaust connections or the event loop; patch and re-test under load                                                                                                                               |
| **4.3.0**         | Native JKS support for client-certificate authentication                                                               | Removes certificate-conversion workarounds; fewer deployment and trust mistakes                                                                                                                             |
| **4.4.0**         | `transformServiceBindingToDestination()` and `getDestinationFromServiceBinding()` for IAS app-to-app auth              | Removes manual destination/token assembly and config drift; fewer auth round trips and 401 loops                                                                                                            |
| **4.5.0**         | XSUAA multi-tenant token fetching uses the base domain; OpenAPI multipart and `type: null` support                     | Removes tenant-prefix assumptions that caused 404/retry loops; native multipart avoids custom HTTP workarounds                                                                                              |
| **4.6.0**         | SAMLAssertion destinations exclude caching; custom trust stores; stricter destination options                          | SAML destination fetches now refresh each time. The source reports a 20–30% throughput drop where code assumed cache hits; cache elsewhere and test. Custom trust stores fix TLS failures without JVM hacks |
| **4.7.0**         | IAS token cache replaced with a bounded LRU (100 entries) via `@sap/xssec`; `createDestinationFromIasService()` helper | Fixes unbounded memory growth under multi-tenant/high-concurrency load; verify `@sap/xssec` 4.x compatibility                                                                                               |
| **4.8.0**         | TypeScript 6 and full inheritance of `tsconfig` options during transpilation                                           | Stricter builds and nullable types; regenerate OpenAPI clients and fix `tsconfig` before upgrading                                                                                                          |
| **4.9.0 / 4.9.2** | OpenAPI `contentSchema` fixes and generator patch                                                                      | Regenerate clients to avoid type mismatches and runtime surprises                                                                                                                                           |
| **4.10.0**        | Subscriber destination lookup handles schemeless issuers; IAS token classification fix                                 | Prevents a silent fallback to the provider account. Test destination identity, not just HTTP 200                                                                                                            |

**v4.6 caching nuance.** The article is explicit: excluding SAMLAssertion destinations from caching improves correctness for dynamic assertions but can increase latency and reduce throughput if the application assumed cache hits. If you fetch a SAML destination inside a loop, move the fetch outside the loop or cache the resolved result in your own bounded, correctly invalidated layer. Do not re-enable SDK caching for assertions just to make a benchmark look better.

#### Code patterns

**Read only what the screen needs**

```ts
import { executeHttpRequest } from '@sap-cloud-sdk/http-client';

const response = await executeHttpRequest(
  { destinationName: 'ERP_BACKEND', jwt: userJwt },
  {
    method: 'GET',
    url: '/sap/opu/odata/sap/Z_ORDER_SRV/Orders?$select=OrderId,Amount,Currency&$top=50',
  }
);
```

**Assert the destination, not just the status** (from the v4.10 guidance)

```ts
import assert from 'node:assert/strict';
import { getDestination } from '@sap-cloud-sdk/connectivity';

const destination = await getDestination({
  destinationName: 'ERP_BACKEND',
  jwt: subscriberJwt,
  useCache: false,
});

assert.ok(destination, 'Expected a resolved destination');
assert.equal(destination.url, expectedSubscriberUrl);
```

**CAP: select columns and limit rows**

```js
const { Orders } = cds.entities('my.order.service');

const rows = await SELECT.from(Orders)
  .columns('ID', 'amount', 'currency')
  .where({ status: 'OPEN' })
  .limit(100);
```

**HANA: pool once, release promptly**

```js
import hdb from '@sap/hana-client';

const pool = hdb.createPool({
  host: process.env.HANA_HOST,
  port: process.env.HANA_PORT,
  user: process.env.HANA_USER,
  password: process.env.HANA_PASSWORD,
  maxPoolSize: 20,
});

// Acquire a connection for the unit of work, then release it in finally.
// Use the callback or promise wrapper required by your installed client version.
```

Pool sizing is a total, not a per-instance, decision: `maxPoolSize × app instances` must stay within the database connection limit and the HANA workload you are willing to accept. Holding a connection across a long `await` chain or an external HTTP call is a common way to starve the pool.

#### Approuter and CAP runtime notes

- The approuter is an authentication, routing and static-content layer. Keep heavy transformation and business logic out of it; proxy to the service that owns the work.
- Enable compression and cache headers for static resources and app descriptors where appropriate.
- If you run multiple approuter instances, use a shared session store or a deliberate sticky-session design; otherwise users are re-authenticated or lose session state.
- Run CAP with `NODE_ENV=production` and without development watchers. Use the supported `cds` serve/deploy commands for the environment.
- Keep health and readiness endpoints cheap; a probe that queries HANA on every call adds load and can cause restarts under stress.

#### CAP and HDI performance checklist

- [ ] OData queries use `$select`, `$filter` and `$top`; no unbounded list reads.
- [ ] CAP queries select explicit columns and apply `LIMIT` where the UI does not need all rows.
- [ ] Long-running work is queued or moved out of the request path.
- [ ] HDI deployments are delta/incremental where supported; avoid full redeploys for small changes.
- [ ] Large data loads use batch inserts or the supported import path, not row-by-row inserts.
- [ ] Indexes/partitions are justified by access patterns; over-indexing is avoided.
- [ ] `@cds.persistence` annotations are correct for external/existing tables; no accidental table creation.
- [ ] HANA pool size is sized across instances and monitored for wait time.
- [ ] `NODE_ENV=production`; development watchers and verbose logging are off.
- [ ] Compression and caching are enabled at the approuter/CF layer where appropriate.
- [ ] Static resources are served with cache headers; sessions are stored appropriately.
- [ ] Health/readiness endpoints do not perform expensive work on every probe.

#### Node.js performance checklist

- [ ] No synchronous I/O or CPU-heavy work on the request path.
- [ ] HTTP/HANA connections are reused and pooled; no agent created per request.
- [ ] Destination and token caches are bounded and invalidated correctly.
- [ ] SAML destination caching assumptions removed after Cloud SDK v4.6.
- [ ] `@sap/xssec` is 4.x or newer; the IAS LRU cache is present.
- [ ] OpenAPI clients regenerated after SDK/TypeScript upgrades.
- [ ] `npm audit` clean or exceptions documented; Axios patched.
- [ ] Payloads are compressed, paginated and streamed where large.
- [ ] Heap, GC and restart counts monitored; no unbounded arrays/maps.
- [ ] Logs are structured, level-controlled and free of tokens/payloads.
- [ ] Pool size × instances fits the HANA connection limit.
- [ ] Load tests cover token refresh, destination lookup and concurrent tenant traffic.

### 7.10 BTP observability, developer connectivity and network diagnostics

The remaining BTP sources are not all "performance" articles, but they remove the blind spots that make performance incidents longer: missing monitoring, a developer tool that cannot see a destination, an incomplete trust setup, and no network baseline.

#### SAP Monitoring Service: start with the official scenarios

A blank dashboard in SAP Monitoring Service is rarely one root cause. The source describes a chain: a service instance misconfigured, a binding missing, a quota exhausted, or a failed update nobody noticed.

The practical sequence:

1. Start with the BTP cockpit's health, logs and configuration data.
2. Use SAP's guided troubleshooting scenarios by symptom category: provisioning failures, missing metrics, alerting gaps, integration errors.
3. Check service instance, binding, quota and recent updates before redeploying.
4. Only then use `cf logs` or restart the app.

The article's warning is worth repeating: a generic restart or redeploy can mask the real issue and destroy the evidence. For performance monitoring, the goal is not just a green dashboard; it is a signal that actually fires before users complain.

**Checklist**

- [ ] Service instance exists, is bound to the right app and is in the intended space.
- [ ] Quota and plan support the metrics/alerts you expect.
- [ ] Custom metrics are flowing after any subaccount move.
- [ ] Alert channels reach the owning team.
- [ ] Dashboard timestamps and data freshness are understood.
- [ ] Recent updates and configuration changes reviewed.

#### SAP Business Application Studio: destination discovery vs connectivity vs service access

A destination can pass its Check Connection in the BTP cockpit and still be invisible or unusable in BAS. The source separates three stages:

| Stage              | Question                                  | Typical evidence                                              |
| ------------------ | ----------------------------------------- | ------------------------------------------------------------- |
| **Discovery**      | Can BAS find the destination?             | System-selection list, Fiori generator, BAS logs              |
| **Connectivity**   | Can the request reach the endpoint?       | Hostname resolution, timeout, TLS, proxy/Cloud Connector logs |
| **Service access** | Can it authenticate and use the resource? | 401/403/404/5xx, backend authorization, service path          |

SAP KBA **3689915** is the checklist for customer-managed BAS configuration. The article does not reproduce the full KBA, but highlights the investigative leads:

- Confirm the destination is in the correct subaccount and is the one the tool actually resolves.
- Check destination properties used by the development tool. In the source discussion, `WebIDEEnabled`, `WebIDEUsage` and `HTML5.DynamicDestination` appear as leads, not universal requirements; verify against current documentation.
- Compare the cockpit check with the actual BAS operation. Selecting a system and retrieving service metadata are different tests.
- Refresh the destination configuration using the supported mechanism for your BAS version.
- Do not rebuild the development space first; it is a disruptive experiment, not a diagnosis.

**Checklist**

- [ ] Exact BAS operation and error recorded.
- [ ] Destination name, subaccount and target URL verified.
- [ ] Destination properties checked against current BAS documentation.
- [ ] Cockpit result and BAS result compared separately.
- [ ] Network/TLS/Cloud Connector path checked before changing backend code.
- [ ] One variable changed and retested; original configuration preserved.

#### Global account trust: the authentication path behind the latency

Global account trust is a one-time gatekeeper task, not a subaccount repeat. In the BTP cockpit: global account → **Security** → **Trust Configurations** → **Establish Trust**. This registers BTP as a service provider and creates the SAML/OIDC relationship that subaccounts inherit.

Performance symptoms linked to trust are usually auth symptoms:

- A redirect loop or repeated login adds seconds before the app even starts.
- A stale or invalid certificate causes TLS/auth retries.
- Attribute mapping misses groups used by role collections, so users authenticate but lack scopes, producing 403s and repeated attempts.
- Clock skew invalidates assertions even when the token looks correct.

**Checklist**

- [ ] Trust established at the global account, not re-created per subaccount.
- [ ] Metadata imported into the corporate IdP.
- [ ] Attribute mappings for groups/roles verified.
- [ ] Certificate validity and clock sync checked.
- [ ] Test user authenticated from a subaccount with the intended role collections.
- [ ] Existing trusts reviewed before adding a duplicate.

#### Network baseline with `niping`

`niping` is SAP's lightweight TCP/IP tester, shipped with the SAP Host Agent or kernel. It simulates SAP work-process network calls and can expose packet loss, latency spikes, MTU mismatches and DNS/routing problems before SWPM/SUM or a BTP request fails.

Illustrative commands (verify options for your version):

```bash
# Basic connectivity from client to target host/port
niping -c -S -H <target_host> -P <port>

# Listen in server mode
niping -s -S -P <port>

# Throughput test over 60 seconds with 10 parallel streams
niping -c -S -H <target_host> -P 1128 -t 60 -T 10

# Bidirectional test with statistics
niping -c -S -H <target_host> -P 1129 -B -t 30
```

The source uses these as starting targets for a modern stack: **under 10 ms RTT, 0% loss and more than 100 MB/s throughput**. Treat them as a baseline to discuss with your network team, not a universal SLA.

**Where to use it**

- Before a system copy or install: test APP–DB, ASCS–ENQ and app–BTP endpoint paths.
- When a destination works for one developer but not another: compare the network path, DNS and proxy.
- When Cloud Connector is "connected" but requests are slow: test the on-prem target and the tunnel endpoint separately.
- Before blaming the application: capture packet loss and latency evidence.

**Caveats:** `niping` tests TCP, not application authentication or OData semantics. Pair it with SLG1/SM21, Cloud Connector logs and an end-to-end request trace. In cloud environments, align the test with load-balancer health checks and security groups.

#### BTP platform operations checklist

- [ ] Monitoring Service health, bindings, quota and alerts verified.
- [ ] BAS destination discovery, connectivity and service access tested separately.
- [ ] Global account trust and attribute mappings documented and tested.
- [ ] Network baseline captured for critical on-prem/BTP paths.
- [ ] API inventory, ownership and traffic limits reviewed (see §4.8).
- [ ] Recent platform updates and configuration changes correlated with performance symptoms.
- [ ] Evidence preserved before restarting or redeploying.

---

## 8. Basis, sizing and the application server

### 8.1 Sizing: Quick Sizer is a starting point, not a plan

The Basis articles repeat one story: hardware is sized from a vendor template or a Quick Sizer run, then the real workload arrives and the assumptions collapse.

Quick Sizer assumes an average transaction mix, a distributed load and no heavy custom code. Production has month-end peaks, batch jobs, interfaces, ad-hoc reports and custom ABAP that the model never saw.

**A practical sizing review**

1. Pull **ST03N** workload data for at least a full business cycle, including month-end and quarter-end.
2. Identify peak concurrent dialog users, not named users.
3. List the top batch jobs and their windows; batch and dialog compete for the same CPU and memory.
4. Identify the top custom programs by CPU and DB time.
5. Compare actual peak workload with the original sizing assumptions.
6. Add headroom for growth and unplanned spikes; one source uses a 30% buffer as a rule of thumb.
7. Re-run the review after major business changes, mergers, new modules or custom applications.

A reported example: a retail system handled 800 dialog users but ran 200 concurrent background jobs at month-end. The original 64 GB app-server estimate was insufficient; the team ended up at 128 GB per app server and still had to tune the dialog/background work-process ratio. The lesson is not the specific number; it is that **sizing must include the batch and custom-code profile**.

### 8.2 The SAP memory model

SAP memory is not one bucket. The main areas:

| Area                      | What it holds                        | Key parameters                                                    | What goes wrong                         |
| ------------------------- | ------------------------------------ | ----------------------------------------------------------------- | --------------------------------------- |
| **Extended memory (EM)**  | User contexts, shared memory         | `em/initial_size_MB`, `em/max_size_MB`, `em/global_area_MB`       | Too small → roll/heap spills, PRIV mode |
| **Roll area**             | Initial user context, rolled in/out  | `ztta/roll_extension`, `ztta/roll_area`                           | Roll-in/roll-out churn, latency         |
| **Heap / private memory** | Large allocations that do not fit EM | `abap/heap_area_dia`, `abap/heap_area_nondia`                     | PRIV mode, memory pressure, swapping    |
| **Buffers**               | Program, table, CUA, nametab         | `abap/buffersize`, `zcsa/table_buffer_area`, `sap/bufdir_entries` | Swaps, repeated DB/load reads           |

**What to look for in ST02**

| Metric                   | Healthy target (starting point)  | If bad                                                   |
| ------------------------ | -------------------------------- | -------------------------------------------------------- |
| Extended memory usage    | Below ~80% of allocation         | Increase EM or find the code causing over-allocation     |
| Heap / PRIV allocations  | Low; ideally under ~5%           | Inspect SM50 for PRIV work processes and fix the program |
| Program buffer hit ratio | Above ~98%                       | Increase `abap/buffersize`; investigate dynamic loads    |
| Program buffer swaps     | Near zero; investigate >5–10/min | Resize; check program regeneration                       |
| Table buffer hit ratio   | Above ~92% for buffered tables   | Review SE11 buffering and access patterns                |
| CUA buffer               | Low utilization / few swaps      | Increase CUA buffer; check menu/role complexity          |
| Roll area / EM swaps     | Near zero                        | Review `ztta/roll_extension` and EM sizing               |

The articles give examples rather than universal values:

- A 128 GB app server with `em/initial_size_MB` left at a small default suffered paging; aligning EM with the workload removed the bottleneck.
- A single inventory BAPI allocated 4 GB of heap per call; the fix was adding `FREE` statements in ABAP, not buying more RAM.
- A site reduced `ztta/roll_extension` from a default 2 GB to a value closer to actual need (~1.2 GB), eliminated roll-area churn and improved average response time by 25%. This is a reminder to review both directions, not just increase numbers.

> **Caution:** EM sizing advice varies by SAP release, kernel, host role and co-located services. The "60–70% of physical memory" suggestion in one article is a discussion starting point, not a universal rule. Use SAP's current guidance, your ST02 history and a controlled test.

### 8.3 Buffers

Buffers avoid repeated reads of program code and table data. They are cheap to tune and easy to neglect.

- **Program buffer (PXA):** compiled ABAP loads. If ST02 shows program buffer swaps, the system is reloading objects. Increase `abap/buffersize` and re-check.
- **CUA buffer:** menu/role area. One source reports increasing it from 6 MB to 20 MB reduced menu rendering lag from ~2 seconds to under 200 ms in a high-user SAP GUI environment.
- **Table buffer:** see [§5.6](#56-table-buffering-cheap-reads-real-trade-offs). Buffer small, static, read-mostly tables; monitor hit ratio and invalidation.
- **Nametab buffer:** metadata; low hit ratio can indicate excessive dynamic object creation or a buffer that is too small.

SAP Note 78498 is referenced as a source for buffer recommendations. Validate any parameter change against ST02 before and after, and document the baseline.

### 8.4 Work processes and operation modes

A common pattern: dialog work processes sit idle at night while batch jobs queue, or batch processes are starved during the day because the profile is a one-size-fits-all default.

**Levers**

- `rdisp/wp_no_dia`: number of dialog work processes.
- `rdisp/wp_no_btc`: number of background work processes.
- `RZ04`: operation modes; switch the mix by time of day or business cycle.
- `SM50`: local work-process overview; `SM66`: global overview across instances.

**What to look for**

- Dialog work processes in `PRIV` mode → EM/heap problem or a program allocating too much memory.
- Long queues in `SM66` while other process types are idle → rebalance the mix.
- Batch jobs running into the online window → schedule or add background capacity.
- A single runaway job consuming all CPU → kill or reschedule; investigate the program.

A reported example: reducing idle dialog work processes and increasing background work processes during the nightly window cut finance month-end batch queue times by over 40%. The exact split depends on your workload; the principle is to match the process mix to the business rhythm.

### 8.5 Monitoring cadence

Performance monitoring should be a routine, not a reaction to a ticket.

| Cadence       | What to review                                                                                                | Why                                           |
| ------------- | ------------------------------------------------------------------------------------------------------------- | --------------------------------------------- |
| **Daily**     | ST02 memory/buffer health, ST06 CPU/memory/disk, SM21 system log, SM50/SM66 queues                            | Catch drift and blocked processes early       |
| **Weekly**    | ST03N top transactions by response/DB/CPU, buffer trends, expensive SQL, batch overruns                       | Find the few transactions that dominate cost  |
| **Monthly**   | HANA Cockpit/plan cache, expensive statements, memory growth, EarlyWatch Alert actions, capacity vs actuals   | Detect structural issues and plan growth      |
| **Quarterly** | Performance health day with Basis, ABAP and functional teams; code audits; sizing review; index/buffer review | Turn findings into a backlog, not a firefight |

**Alert thresholds to consider** (tune to your baseline):

- Average dialog response time above an agreed SLO for 10 minutes.
- CPU idle consistently below 10%; run queue length above ~2 per core.
- EM usage above 80%; heap/PRIV allocations rising.
- Program buffer swaps above 5–10 per minute; table buffer hit ratio below 92%.
- HANA host memory above the agreed threshold; unexpected unloads; statement memory near the limit.
- BTP tunnel disconnected; destination check failing; authentication error rate rising.

### 8.6 After a system copy

System copies are a classic source of "the code did not change, but everything is slow." The causes:

- Instance parameters reset or copied from a different-sized system.
- Database statistics stale or missing.
- Workload distribution/operation modes not adjusted.
- ABAP loads missing, so programs regenerate on first execution.
- Buffers cold.
- Background jobs or interfaces pointed at the wrong system.

**Post-copy checklist**

1. **Parameters:** compare `RZ10` instance profiles with the source/target sizing; check memory, work processes and buffers.
2. **Database statistics:** update statistics for key tables; verify the optimizer has current information.
3. **ABAP loads:** check `CLU_LOADENTRIES` for critical programs. If loads are missing, apply SAP Note 3590749 and pre-execute key programs.
4. **Workload:** run ST03N after the first business cycle; compare with the source baseline.
5. **Logs:** check SM21 and ST22 for errors during the copy and first runs.
6. **Batch/interfaces:** confirm schedules, RFC destinations and job variants point to the right system.
7. **Baselining:** run a representative set of transactions and reports before users arrive.

A reported symptom: a custom ALV report that took 2 seconds in production took 45 seconds on first run after a copy. ST05 showed a full parse/generation cycle because the load was missing. The fix was not code; it was restoring/pre-generating loads.

The ABAP load article estimates 20–50% first-run slowdowns when loads are missing and recommends pre-executing critical `Z`/`Y` programs as a background job after the copy.

### 8.7 Commercial and contractual constraints (adjacent)

One source in the performance tag is really about RISE contracts. It is included here because commercial choices constrain performance headroom:

- **FUE tier cliffs:** new Fiori users can change the licensing tier; model actual usage, not headcount.
- **SLA boundaries:** infrastructure availability does not cover application-level restore/validation. Clarify who restores, who validates ABAP, and what the effective RTO is.
- **Backup retention:** the default may not meet audit requirements; extending it has a cost.
- **Governance:** unclear ownership between SAP and the customer slows incident response, which users experience as downtime.

This is not a tuning lever, but it affects the resources and response times available when performance incidents occur.

### 8.8 Basis checklist

- [ ] Sizing reviewed against ST03N peak workload, including batch and custom code.
- [ ] ST02 baseline recorded; EM, heap/PRIV, program buffer and table buffer reviewed.
- [ ] Work-process mix and operation modes match the daily/monthly rhythm.
- [ ] RZ20/Cloud ALM alerts configured for the agreed thresholds.
- [ ] EarlyWatch Alert findings reviewed and assigned, not just downloaded.
- [ ] HANA memory/plan cache/expensive statements reviewed monthly.
- [ ] System-copy checklist includes parameters, statistics and ABAP loads.
- [ ] Buffer and parameter changes documented with before/after evidence.
- [ ] Capacity plan includes growth, mergers and new custom applications.
- [ ] A performance health day is scheduled quarterly.

---

## 9. Measurement toolkit

### 9.1 Tool map

| Tool / transaction                                | Primary question it answers                                                                                  | Layer                 |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ | --------------------- |
| **ST03N**                                         | Where is time going across the workload? Top transactions by response, DB, CPU and wait time; buffer quality | Basis / ABAP          |
| **STAD**                                          | What happened in one transaction or dialog step?                                                             | ABAP                  |
| **ST05**                                          | Which SQL statements run, how long, and what plan/rows? Also RFC, HTTP, enqueue traces                       | ABAP / DB             |
| **SAT (SE30)**                                    | Where is ABAP CPU time spent, including non-DB work?                                                         | ABAP                  |
| **ST12**                                          | Combined ABAP + SQL trace for one transaction                                                                | ABAP / DB             |
| **ST02**                                          | Are memory and buffers healthy? Swaps, hit ratios, EM/heap                                                   | Basis                 |
| **ST06 / OS07**                                   | Is the OS the bottleneck? CPU, run queue, memory, disk, paging                                               | OS / Basis            |
| **SM50 / SM66**                                   | What are the work processes doing? Queues, PRIV mode, long-running jobs                                      | Basis                 |
| **SM21**                                          | Are there system-log errors or warnings?                                                                     | Basis                 |
| **ST22**                                          | Did the transaction dump?                                                                                    | ABAP                  |
| **RZ11 / RZ10**                                   | What are the current/profile parameters?                                                                     | Basis                 |
| **SE11**                                          | Is the table buffered? What are its technical settings?                                                      | ABAP / Basis          |
| **DBACOCKPIT**                                    | What is the DB doing? Space, performance, explain plans                                                      | DB                    |
| **SQLM**                                          | Which SQL statements are expensive across the system?                                                        | ABAP / DB             |
| **HANA Studio PlanViz**                           | What is the HANA execution plan? Where is the costly operator?                                               | HANA                  |
| **HANA Cockpit**                                  | Memory, CPU, disk, alerts, SQL plan cache, workload                                                          | HANA                  |
| **HANA `M_*` views**                              | Memory consumers, expensive statements, unloads, host utilization                                            | HANA                  |
| **`/IWFND/TRACES`**                               | What did the OData/Gateway request do, and how long did the backend take?                                    | Gateway / OData       |
| **`/IWFND/GW_CLIENT`**                            | Replay/test an OData request in isolation                                                                    | Gateway               |
| **`/IWFND/ERROR_LOG`**                            | Why did the OData service fail?                                                                              | Gateway               |
| **`/IWBEP/ERROR_LOG`**                            | Backend service error details                                                                                | Gateway / ABAP        |
| **ATC / SCI**                                     | Does the code contain performance anti-patterns?                                                             | ABAP                  |
| **Chrome DevTools**                               | What is the browser doing? Requests, bytes, long tasks, style/layout                                         | Fiori / UI5           |
| **UI5 diagnostics**                               | What is the UI5 runtime doing?                                                                               | Fiori / UI5           |
| **SAP Cloud ALM / Focused Run**                   | What is the end-to-end health and real-user latency?                                                         | Cross-layer           |
| **BTP destination Check Connection**              | Is the destination metadata and basic route valid?                                                           | BTP                   |
| **Cloud Connector admin/logs**                    | Is the tunnel healthy, and where did the request stop?                                                       | BTP                   |
| **`cf logs` / `cf env` / `cf service-instances`** | What is the BTP app/runtime doing?                                                                           | BTP                   |
| **Integration Suite MPL / Trace**                 | Did the integration flow run, retry or fail?                                                                 | BTP integration       |
| **SLG1**                                          | What does the application log say (including tenant)?                                                        | ABAP / BTP ABAP       |
| **STRUST / CERTRULE / STAUTHTRACE**               | Is the certificate trusted and mapped; is authorization failing?                                             | Security / BTP        |
| **`node --prof` / Chrome DevTools / clinic**      | Where is Node.js CPU or event-loop time going?                                                               | Node.js               |
| **`cf app` / `cf logs`**                          | Is the app healthy, how much memory/CPU, and what is it logging?                                             | BTP runtime           |
| **SAP Monitoring Service**                        | Are BTP health, metrics, alerts and integrations healthy?                                                    | BTP platform          |
| **`niping`**                                      | What are the TCP latency, loss and throughput between hosts?                                                 | Network / Basis       |
| **BAS diagnostics / KBA 3689915**                 | Can the development tool discover, reach and authenticate to the destination?                                | BTP developer tooling |
| **RSDDV / RSRT / RSRV**                           | Are BW aggregates defined, used and consistent?                                                              | BW                    |
| **LTRC / SDI flowgraph / DS Management Console**  | Is data loading parallel, pushed down and within memory?                                                     | Data integration      |

### 9.2 Metrics that matter

| Metric                                     | Why it matters                                              | Where to get it                                    |
| ------------------------------------------ | ----------------------------------------------------------- | -------------------------------------------------- |
| **p95 / p99 response time**                | Averages hide the users who suffer                          | Cloud ALM/RUM, ST03N distribution, browser         |
| **Front-end render time**                  | Separates UI from backend                                   | Browser Performance panel                          |
| **Requests and bytes per journey**         | Finds payload and round-trip problems                       | Browser Network panel, Gateway trace               |
| **Gateway time vs backend time**           | Locates the slow half of an OData call                      | `/IWFND/TRACES`, ST12                              |
| **ABAP CPU vs DB time vs wait time**       | Chooses the right tuning target                             | ST03N, STAD, ST12                                  |
| **DB calls per transaction**               | Detects loop-select and chatty services                     | ST05, SAT                                          |
| **Rows/bytes transferred**                 | Quantifies data movement                                    | ST05, browser, HANA                                |
| **HANA memory, unloads, statement memory** | Detects memory pressure and runaway queries                 | HANA Cockpit, `M_*` views                          |
| **Buffer hit ratios, EM, PRIV**            | Detects app-server misconfiguration                         | ST02, SM50                                         |
| **CPU run queue / paging**                 | Detects OS-level saturation                                 | ST06                                               |
| **BTP tunnel/auth latency and error rate** | Separates connectivity from application                     | Cloud Connector logs, destination check, traces    |
| **Node.js event-loop lag**                 | Detects blocking work that no amount of DB tuning will fix  | `perf_hooks`, clinic, CPU profile                  |
| **Node.js heap/GC/restarts**               | Detects leaks and memory pressure                           | `process.memoryUsage()`, heap snapshot, CF metrics |
| **Pool wait time**                         | Detects undersized HTTP/HANA pools                          | App metrics, HANA cockpit, client pool stats       |
| **Destination lookup time**                | Detects per-request destination resolution or token refresh | Cloud SDK debug logs, app timing                   |
| **Network RTT/loss/throughput**            | Detects the path problem before blaming the app             | `niping`, `ping`, traceroute                       |

### 9.3 Measurement discipline

1. **Baseline before changing anything.** Record the same journey, data volume, user count and time window.
2. **Use production-like data.** A 1,000-row test tells you almost nothing about a 10-million-row table.
3. **Measure the tail.** p95/p99 and peak windows, not just the average.
4. **Change one variable.** Parameter, code, index or payload — not all at once.
5. **Re-measure the same journey.** A faster batch job does not prove a faster user screen.
6. **Record the evidence.** Date, system, user, transaction, before/after numbers, and the change.
7. **Roll back if the change does not help.** A "best practice" that worsens your workload is not a best practice.

---

## 10. Role-based playbooks

### 10.1 Fiori / UI5 developer

1. Profile the actual user journey in Chrome DevTools: requests, bytes, long tasks.
2. Replace hand-built list/detail/edit screens with Fiori Elements where the fit is reasonable.
3. Add `$select`, `$filter`, `$top`/`$skip` and minimal `$expand` to every read.
4. Make save/read calls asynchronous; disable only the affected control.
5. Debounce inputs and avoid duplicate requests on rapid interaction.
6. Cache metadata/annotations; do not refetch on every navigation.
7. Test with production-like data volumes and slow network throttling.
8. Re-measure after each change and keep a performance budget for the journey.

### 10.2 Fiori architect / UX lead

1. Maintain a portfolio view: standard app vs custom, Fiori Elements vs freestyle.
2. Set p95 interaction targets for the top user journeys.
3. Require annotation coverage and payload discipline in design reviews.
4. Treat launchpad content as role design: custom catalogs, persona groups, PFCG assignment.
5. Define a UI5 upgrade/test cadence for theme, i18n and rendering fixes.
6. Ensure accessibility and performance testing are not mutually exclusive.
7. Review OData service contracts for paging, filtering and payload shape.
8. Measure adoption and time-to-task, not just page-load time.

### 10.3 ABAP developer

1. Run ST05 on the slow program; find the statements that dominate runtime.
2. Remove `SELECT *`; select only the fields used.
3. Replace loop-select with a bulk read plus hashed lookup or a join.
4. Choose `HASHED`/`SORTED`/`STANDARD` by access pattern; use field symbols.
5. `FREE` large tables that are no longer needed.
6. Check `FOR ALL ENTRIES` for empty/duplicate drivers.
7. Move simple set-based logic to Open SQL/CDS; use AMDP only when justified.
8. Test with realistic volumes and re-run ST05/SAT; add an ATC check to the review.

### 10.4 HANA DBA / data engineer

1. Baseline memory, CPU, disk and the top statements.
2. Check `global_allocation_limit`, swapping and `M_CS_UNLOADS`.
3. Review the top memory consumers and largest tables.
4. Use PlanViz/EXPLAIN PLAN on the slowest statements; look for scans, spills and bad cardinality.
5. Review indexes and partitions against actual predicates; remove unused structures.
6. Define workload classes with the business and assign them correctly.
7. Set `statement_memory_limit` to contain runaway queries.
8. Monitor HANA Cockpit alerts and re-check after data growth or model changes.

### 10.5 Basis administrator

1. Build a baseline from ST02, ST06, ST03N and EarlyWatch.
2. Review EM, roll, heap/PRIV, program buffer, table buffer and CUA.
3. Match work-process mix and operation modes to the business rhythm.
4. Set alerts for response time, CPU, memory, buffers, paging and HANA health.
5. Run a quarterly performance health day with ABAP and functional teams.
6. Include parameters, statistics and ABAP loads in every system-copy checklist.
7. Revisit sizing after major business or application changes.
8. Document every change with before/after evidence.

### 10.6 BTP integration architect

1. Map the actual call path: app → destination → proxy → Cloud Connector → backend.
2. Verify tunnel, location ID, virtual mapping and resource allowlist.
3. Validate destination URL/path, auth type and proxy type with the backend owner.
4. Test principal propagation with a real user, including certificate trust and mapping.
5. Design retries with backoff, jitter, circuit breaker, DLQ and idempotency.
6. Keep logging targeted; avoid routine full-payload capture.
7. Collect traces only for a bounded window and sanitize them.
8. Measure end-to-end p95 latency and error rate, not just "connection OK."

### 10.7 QA / performance engineer

1. Define realistic journeys, data volumes and concurrency profiles.
2. Include month-end/batch overlap in the test window.
3. Measure p95/p99, throughput and error rate, not just averages.
4. Separate front-end, network, Gateway, ABAP and HANA time in the results.
5. Test the same journey after each tuning change.
6. Include negative paths: auth failure, timeout, retry, partial payload.
7. Gate releases on agreed thresholds and a regression trend.
8. Keep test data and scripts versioned with the application.

### 10.8 Node.js / CAP developer

1. Profile the event loop and remove synchronous I/O or CPU-heavy work from the request path.
2. Reuse HTTP agents and one HANA pool per process; size pools across all app instances.
3. Bound destination/token caches; do not assume SAML destination caching after Cloud SDK v4.6.
4. Keep `@sap/xssec` and the Cloud SDK current; regenerate OpenAPI clients after upgrades.
5. Query only needed columns and rows; use `$select`, `$filter`, `$top` and CAP `LIMIT`.
6. Compress and stream large payloads; avoid buffering whole files or JSON bodies.
7. Set realistic heap limits and monitor GC, restarts and OOM kills.
8. Load-test token refresh, destination lookup and concurrent tenant traffic.

### 10.9 BTP platform operator

1. Start Monitoring Service troubleshooting with the official scenarios, cockpit health and bindings.
2. Separate BAS destination discovery, connectivity and service access; use KBA 3689915.
3. Verify global account trust, attribute mappings, certificate validity and clock sync.
4. Capture a `niping` baseline for critical on-prem/BTP paths before changing the app.
5. Keep the API inventory, ownership and traffic limits current (see §4.8).
6. Preserve evidence before restarting or redeploying; change one variable at a time.
7. Correlate performance symptoms with recent platform updates and configuration changes.
8. Feed recurring findings into the release gate and the performance health day.

---

## 11. Running performance as a programme

### 11.1 A four-phase approach

| Phase             | Goal                    | Typical actions                                                                                                |
| ----------------- | ----------------------- | -------------------------------------------------------------------------------------------------------------- |
| **0. Baseline**   | Know what "normal" is   | ST03N/ST02/ST06 baselines, top journeys, HANA top statements, BTP latency, p95 targets                         |
| **1. Quick wins** | Remove obvious waste    | `SELECT *`, loop-select, missing indexes, unbounded OData, excessive logging, buffer settings                  |
| **2. Structural** | Fix design-level causes | CDS/Fiori Elements adoption, code pushdown, workload classes, launchpad/role design, connectivity architecture |
| **3. Governance** | Prevent regression      | Performance budgets, design reviews, ATC gates, load tests, quarterly health day, release checklist            |

### 11.2 Example service-level objectives

These are starting points, not universal targets. Agree them with the business.

| Journey                      | Example SLO                                                   | Measurement                              |
| ---------------------------- | ------------------------------------------------------------- | ---------------------------------------- |
| Fiori list load (p95)        | < 2–3 seconds for the first page                              | Real-user monitoring / browser           |
| Fiori save/interaction (p95) | < 2 seconds for a normal document                             | Gateway + backend trace                  |
| OData request (p95)          | < 1 second for standard reads                                 | Gateway trace                            |
| Background job               | Within its batch window, with 20–30% headroom                 | Job log / ST03N                          |
| HANA statement (p95)         | < 1 second for interactive statements                         | HANA cockpit / plan cache                |
| Buffer health                | Program buffer > 98%, table buffer > 92%                      | ST02                                     |
| BTP connectivity             | No tunnel disconnects; auth error rate below agreed threshold | Cloud Connector / destination monitoring |
| Availability                 | Agreed SLA, measured end to end                               | Cloud ALM / monitoring                   |

### 11.3 Release gate

Before a Fiori/RAP/BTP release:

- [ ] Performance test with production-like data and concurrency.
- [ ] p95/p99 for the top journeys within the agreed budget.
- [ ] No new `SELECT *`, loop-select or unbounded OData in the diff.
- [ ] CDS/query plans reviewed for new or changed views.
- [ ] Payload size and request count compared with the previous release.
- [ ] ATC/SCI performance checks clean or waived with a reason.
- [ ] HANA memory/statement impact assessed for new logic.
- [ ] BTP destination/auth/retry changes tested end to end.
- [ ] Node.js event-loop, pool and cache assumptions reviewed.
- [ ] Cloud SDK/`@sap/xssec` versions recorded; OpenAPI clients regenerated.
- [ ] API traffic limits and consumer impact reviewed.
- [ ] Monitoring, BAS and trust changes verified before rollout.
- [ ] Rollback and monitoring plan in place.

### 11.4 Common programme failure modes

- **Tuning by anecdote.** "We increased the buffer and it felt faster" is not evidence.
- **Changing several variables at once.** You cannot attribute the gain or the regression.
- **Testing on development data.** The bottleneck appears only at production volume.
- **Optimising averages.** The users with the worst latency are invisible.
- **Stopping at "connection successful."** A destination check is not an end-to-end performance test.
- **Ignoring the client runtime.** A fast backend cannot compensate for a blocked Node.js event loop or an unbounded cache.
- **No network baseline.** Without latency/loss evidence, every slow request becomes an application argument.
- **Blaming hardware first.** Many incidents are configuration, code or data volume.
- **Treating performance as a one-off project.** Workloads and data grow; the baseline must be revisited.

---

## 12. Quick-reference checklists

### 12.1 First 60 minutes of a performance incident

| Time      | Action                                                                                                             |
| --------- | ------------------------------------------------------------------------------------------------------------------ |
| 0–10 min  | Define impact: who, which app/journey, since when, what changed. Pick one reproducible case.                       |
| 10–20 min | Is it front end or back end? Browser Network/Performance; check one OData request.                                 |
| 20–30 min | If the API is slow, trace Gateway (`/IWFND/TRACES`), then ABAP (ST12/ST05/SAT).                                    |
| 30–40 min | If DB time dominates, inspect HANA plan, memory, locks and workload class.                                         |
| 40–50 min | If hybrid, check Cloud Connector tunnel, destination, auth and retries.                                            |
| 50–60 min | Mitigate safely (reschedule job, kill runaway query, roll back change, fail over), preserve evidence, communicate. |
| After     | Write the timeline, root cause, fix, and the test that would have caught it.                                       |

### 12.2 Fiori go-live

- [ ] Top journeys profiled with production-like data.
- [ ] No unbounded lists; server-side paging everywhere.
- [ ] `$select`/`$filter`/`$expand` explicit and minimal.
- [ ] Saves are asynchronous; only the affected control is disabled.
- [ ] Theme, i18n and UI5 version regression-tested.
- [ ] Launchpad content persona-based and PFCG-assigned.
- [ ] p95 interaction targets met.
- [ ] Error/timeout behaviour tested, not just the happy path.

### 12.3 ABAP code review

- [ ] No `SELECT *` in hot paths.
- [ ] No `SELECT` inside a loop.
- [ ] Correct internal-table type for the access pattern.
- [ ] Field symbols for read-only/in-place loops.
- [ ] `FREE` for large tables no longer needed.
- [ ] `FOR ALL ENTRIES` driver deduplicated and non-empty.
- [ ] Predicate types match column types.
- [ ] Index/partition supports the access path.
- [ ] ST05/SAT evidence on realistic data.
- [ ] ATC/SCI performance checks clean.

### 12.4 HANA monthly health

- [ ] Memory: allocation limit, used, swapped, unloads.
- [ ] Top memory consumers and largest tables.
- [ ] Expensive statements reviewed and correlated with apps.
- [ ] PlanViz/EXPLAIN PLAN for the worst statements.
- [ ] Workload classes and statement memory limits appropriate.
- [ ] Index/partition review against actual queries.
- [ ] Data aging/archiving and merge windows on track.
- [ ] Cockpit alerts and baselines current.

### 12.5 BTP connectivity

- [ ] Tunnel connected; location ID exact; virtual mapping correct.
- [ ] Destination URL/path/auth/proxy verified.
- [ ] Real user request tested, not just Check Connection.
- [ ] Principal propagation certificate and mapping validated.
- [ ] Retry policy has backoff/circuit breaker/DLQ/idempotency.
- [ ] Logging targeted; no routine payload capture.
- [ ] Traces bounded and sanitized.
- [ ] End-to-end p95 latency measured.

### 12.6 Basis monthly

- [ ] ST02 baseline compared; EM/heap/buffers within target.
- [ ] ST06 CPU/run queue/paging reviewed.
- [ ] ST03N top 10 by response/DB/CPU reviewed with owners.
- [ ] SM21/ST22 trends reviewed.
- [ ] EarlyWatch actions assigned.
- [ ] HANA health reviewed with the DBA.
- [ ] Capacity vs actuals updated.
- [ ] Upcoming changes assessed for performance impact.

### 12.7 Node.js / CAP release

- [ ] No synchronous I/O or CPU-heavy work on the request path.
- [ ] HTTP/HANA pools reused and sized across instances.
- [ ] Destination/token caches bounded; SAML cache assumptions removed.
- [ ] Cloud SDK and `@sap/xssec` current; OpenAPI clients regenerated.
- [ ] `npm audit` clean or exceptions documented.
- [ ] Payloads compressed, paginated and streamed where large.
- [ ] Heap/GC/restarts monitored; no unbounded arrays/maps.
- [ ] Token refresh and destination lookup load-tested.

### 12.8 BTP platform monthly

- [ ] Monitoring Service health, bindings, quota and alerts reviewed.
- [ ] BAS destinations discoverable and usable with the current tooling.
- [ ] Global account trust, attribute mappings and certificates current.
- [ ] `niping` baseline for critical paths reviewed with the network team.
- [ ] API inventory, ownership, traffic limits and deprecations current.
- [ ] Trace/log retention and access reviewed.
- [ ] Platform updates correlated with performance incidents.
- [ ] Evidence and runbooks updated.

## Appendix A — Source article index

All links point to the original SAPExpert.AI article. Dates are taken from the URL slug. The 77 articles comprise all 38 items the site tagged **Performance** when scraped, plus 39 BTP/Fiori/HANA/Node.js/platform articles selected for their effect on application runtime.

### Fiori, UI5 and front-end performance (9 articles)

| Date       | Article                                                                                                                                                                                                                             | Why it matters here                                                                                   |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| 2025-09-12 | [Maximizing SAP Fiori UI Responsiveness by Minimizing UI Blocking](https://sapexpert.ai/news/2025-09-12-maximizing-sap-fiori-ui-responsiveness-by-minimizing-ui-blocking/)                                                          | Fiori responsiveness: keep the UI thread free; async OData, partial disabling, progress feedback.     |
| 2025-11-28 | [Optimizing SAP Fiori Apps: Practical Insights for Developers and Architects](https://sapexpert.ai/news/2025-11-28-optimizing-sap-fiori-apps-practical-insights-for-developers-and-architects/)                                     | Fiori optimization portfolio: custom code, Fiori Elements, data binding, caching, load testing.       |
| 2026-05-23 | [UI5 Web Components 2.23.0-rc.0 Fixes Date Picker and Multi-ComboBox Bugs](https://sapexpert.ai/news/2026-05-23-ui5-web-components-2230-rc0-fixes-date-picker-and-multi-combobox-bugs/)                                             | UI5 Web Components 2.23.0-rc.0: date-picker and multi-combobox regression checks.                     |
| 2026-07-17 | [UI5 Web Components v2.25.0-rc.0: Two Hidden Fixes That Could Save Your Project’s Initial Render](https://sapexpert.ai/news/2026-07-17-ui5-web-components-v2250-rc0-two-hidden-fixes-that-could-save-your-projects-initial-render/) | UI5 Web Components 2.25.0-rc.0: first-render/language and calendar selection fixes.                   |
| 2026-08-20 | [SAP Fiori Performance Tuning: Three Practices That Actually Move the Needle](https://sapexpert.ai/news/2026-08-20-sap-fiori-performance-tuning-three-practices-that-actually-move-the-needle/)                                     | Three highest-leverage Fiori fixes: cut custom code, adopt Fiori Elements, discipline OData payloads. |
| 2026-08-21 | [Fiori Launchpad Content: Separate Custom Catalogs, Group by Persona, Assign via PFCG Roles](https://sapexpert.ai/news/2026-08-21-fiori-launchpad-content-separate-custom-catalogs-group-by-persona-assign-via-pfcg-roles/)         | Launchpad content hygiene: custom catalogs, persona groups, PFCG assignment, naming.                  |
| 2026-09-21 | [UI5 Web Components v2.27.0-rc.2: Build Fix & Theme Caching Worth Testing](https://sapexpert.ai/news/2026-09-21-ui5-web-components-v2270-rc2-build-fix-theme-caching-worth-testing/)                                                | UI5 Web Components 2.27.0-rc.2: theme-value caching to cut repeated getComputedStyle calls.           |
| 2026-09-24 | [UI5 Web Components v2.27.1: Fixing i18n languageAware Rendering Drift](https://sapexpert.ai/news/2026-09-24-ui5-web-components-v2271-fixing-i18n-languageaware-rendering-drift/)                                                   | UI5 v2.27.1: i18n languageAware re-render drift; test locale switches and first paint.                |
| 2026-09-25 | [UI5 Web Components v2.27.2: Fixing the asyncFinished Prototype Chain Bug](https://sapexpert.ai/news/2026-09-25-ui5-web-components-v2272-fixing-the-asyncfinished-prototype-chain-bug/)                                             | UI5 v2.27.2: asyncFinished hasOwnProperty guard; test async component initialization.                 |

### OData, RAP and CDS service layer (5 articles)

| Date       | Article                                                                                                                                                                                                   | Why it matters here                                                                                   |
| ---------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| 2025-09-13 | [ABAP RAP Performance Diagnostics: Real-World Checklist for 2025](https://sapexpert.ai/news/2025-09-13-abap-rap-performance-diagnostics-real-world-checklist-for-2025/)                                   | Ten-step RAP diagnostics checklist spanning UX, OData, CDS, behavior, auth, DB and network.           |
| 2026-05-22 | [Set CDS_CLIENT Before HANA CDS View Extracts](https://sapexpert.ai/news/2026-05-22-set-cds_client-before-hana-cds-view-extracts/)                                                                        | Set CDS_CLIENT before direct HANA extracts to avoid mixed-client results.                             |
| 2026-09-30 | [Stop Looping: Use COALESCE in ABAP on HANA to Push Null Handling to the Database](https://sapexpert.ai/news/2026-09-30-stop-looping-use-coalesce-in-abap-on-hana-to-push-null-handling-to-the-database/) | Push NULL handling into HANA with COALESCE instead of looping in ABAP.                                |
| 2026-10-16 | [Build ABAP CDS View Entities with Joins, Parameters, and Extensions](https://sapexpert.ai/news/2026-10-16-build-abap-cds-view-entities-with-joins-parameters-and-extensions/)                            | CDS view entities with joins, parameters and extensions; validate before transport.                   |
| 2026-10-19 | [Use a CDS View Entity as the Data Source in an ABAP SELECT](https://sapexpert.ai/news/2026-10-19-use-a-cds-view-entity-as-the-data-source-in-an-abap-select/)                                            | Consume a CDS view entity from ABAP SELECT; check granularity, parameters, associations, performance. |

### ABAP application code (10 articles)

| Date       | Article                                                                                                                                                                                                                             | Why it matters here                                                                       |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| 2025-09-04 | [ABAP Performance in SAP ECC: Real-World Optimization Techniques That Actually Move the Needle](https://sapexpert.ai/news/2025-09-04-abap-performance-in-sap-ecc-real-world-optimization-techniques-that-actually-move-the-needle/) | ECC tuning fundamentals: selective fields, indexes, internal-table choice, code audits.   |
| 2025-09-23 | [SAP ABAP ECC Performance Optimization: SQL Tuning & Internal Table Handling](https://sapexpert.ai/news/2025-09-23-sap-abap-ecc-performance-optimization-sql-tuning-internal-table-handling/)                                       | SQL tuning and internal tables: ST05, execution plans, bulk fetches, hashed tables, FREE. |
| 2025-09-27 | [Mastering SAP ABAP ECC Performance: SQL Tuning and Internal Table Handling](https://sapexpert.ai/news/2025-09-27-mastering-sap-abap-ecc-performance-sql-tuning-and-internal-table-handling/)                                       | Avoid full scans and nested loops; buffer data and choose the right internal-table type.  |
| 2025-10-01 | [Performance Optimization Techniques and Best Practices in SAP ABAP ECC](https://sapexpert.ai/news/2025-10-01-performance-optimization-techniques-and-best-practices-in-sap-abap-ecc/)                                              | Broad ABAP ECC optimization playbook for developers, architects and Basis.                |
| 2025-10-25 | [Mastering SAP ABAP Performance Optimization on S/4HANA](https://sapexpert.ai/news/2025-10-25-mastering-sap-abap-performance-optimization-on-s4hana/)                                                                               | S/4HANA code pushdown: Open SQL, AMDP, HANA SQL features, SAT/ST05.                       |
| 2025-11-16 | [Maximizing Performance: Optimization Techniques in SAP ABAP ECC](https://sapexpert.ai/news/2025-11-16-maximizing-performance-optimization-techniques-in-sap-abap-ecc/)                                                             | SQL tuning, internal tables and performance transactions in ECC.                          |
| 2025-11-19 | [Maximizing ABAP Performance on S/4HANA: Practical Insights for Developers](https://sapexpert.ai/news/2025-11-19-maximizing-abap-performance-on-s4hana-practical-insights-for-developers/)                                          | S/4HANA data movement, joins over nested selects, CDS/HANA views, ATC.                    |
| 2025-11-21 | [Unlocking SAP ABAP Performance Optimization on S/4HANA](https://sapexpert.ai/news/2025-11-21-unlocking-sap-abap-performance-optimization-on-s4hana/)                                                                               | ABAP on S/4HANA: pushdown, HANA-specific SQL, internal-table efficiency, analysis tools.  |
| 2026-05-23 | [Optimize ABAP Loops: Switch to HASHED Tables and ASSIGN](https://sapexpert.ai/news/2026-05-23-optimize-abap-loops-switch-to-hashed-tables-and-assign/)                                                                             | HASHED tables plus ASSIGN field symbols for large key-driven loops.                       |
| 2026-07-02 | [ABAP Performance Tuning in ECC: Hard-Earned Lessons from 25 Years in the Code](https://sapexpert.ai/news/2026-07-02-abap-performance-tuning-in-ecc-hard-earned-lessons-from-25-years-in-the-code/)                                 | 25 years of ECC tuning: SELECT *, loop-SELECT, hashed tables, ST05/SAT/SCI.               |

### SAP HANA and the data layer (10 articles)

| Date       | Article                                                                                                                                                                                                                                                           | Why it matters here                                                                       |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| 2025-09-13 | [Troubleshooting SAP HANA Memory Spikes: Practical DBA Tactics for AI-Driven Environments](https://sapexpert.ai/news/2025-09-13-troubleshooting-sap-hana-memory-spikes-practical-dba-tactics-for-ai-driven-environments/)                                         | HANA memory spikes: baseline, find consumers, tune limits, data aging, incident workflow. |
| 2026-04-30 | [SAP Data Services Performance: Features That Deliver Real Speed Gains](https://sapexpert.ai/news/2026-04-30-sap-data-services-performance-features-that-deliver-real-speed-gains/)                                                                               | Data Services: parallelism, pushdown, bulk loading, partitioning, cache and memory.       |
| 2026-07-06 | [SAP BW Aggregates: A Pragmatic Guide to Query Performance in the HANA Era](https://sapexpert.ai/news/2026-07-06-sap-bw-aggregates-when-they-still-make-sense-and-how-to-manage-them-properly/)                                                                   | BW aggregates in the HANA era: still useful, but only with rollup discipline and pruning. |
| 2026-07-08 | [SAP HANA Performance Optimization: A Practitioner’s Guide to Memory, Queries, Indexes, and Workload Management](https://sapexpert.ai/news/2026-07-08-sap-hana-performance-optimization-a-practitioners-guide-to-memory-queries-indexes-and-workload-management/) | HANA memory, PlanViz query analysis, indexing strategy and workload management.           |
| 2026-07-23 | [SAP Table Buffering: How to Slash Database Load and Speed Up AI Workloads](https://sapexpert.ai/news/2026-07-23-sap-table-buffering-how-to-slash-database-load-and-speed-up-ai-workloads/)                                                                       | Table buffering: full/generic/single, ST02 hit ratio, invalidation trade-offs.            |
| 2026-07-29 | [SAP HANA Query Optimization: From Explain Plans to Workload Classes](https://sapexpert.ai/news/2026-07-29-sap-hana-query-optimization-from-explain-plans-to-workload-classes/)                                                                                   | Explain plans, early filtering, workload classes and statement memory limits.             |
| 2026-07-31 | [SAP Datasphere Performance: Why Less Virtualization Means Faster Queries](https://sapexpert.ai/news/2026-07-31-sap-datasphere-performance-why-less-virtualization-means-faster-queries/)                                                                         | Datasphere: reduce virtual hops, replicate hot data, aggregate in HANA Cloud.             |
| 2026-08-25 | [SAP HANA Cockpit Monitoring: Turn Metrics into Tuning Results](https://sapexpert.ai/news/2026-08-25-sap-hana-cockpit-monitoring-turn-metrics-into-tuning-results/)                                                                                               | Use HANA Cockpit metrics and SQL plan cache to tune from evidence.                        |
| 2026-09-23 | [SAP HANA Performance Optimization: A Practical Documentation Guide](https://sapexpert.ai/news/2026-09-23-sap-hana-performance-optimization-a-practical-documentation-guide/)                                                                                     | Where to find HANA modeling/data-loading performance documentation and how to use it.     |
| 2026-11-21 | [SAP HANA Cloud’s Planned Scale-Out: What to Validate Before Sizing](https://sapexpert.ai/news/2026-11-21-sap-hana-clouds-planned-scale-out-what-to-validate-before-sizing/)                                                                                      | HANA Cloud planned scale-out: capacity vs throughput vs latency; what to validate.        |

### SAP BTP integration and connectivity (15 articles)

| Date       | Article                                                                                                                                                                                                                                                                   | Why it matters here                                                                            |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| 2025-09-05 | [Troubleshooting SAP BTP & Cloud Connector: A Practical Log & Trace Guide](https://sapexpert.ai/news/2025-09-05-troubleshooting-sap-btp-cloud-connector-a-practical-log-trace-guide/)                                                                                     | Cloud Connector log and trace guide: ljs_trace.log, connector.log, debug levels, sanitization. |
| 2025-09-13 | [Mastering Integration in Hybrid SAP Landscapes: Practical Strategies and Pitfalls](https://sapexpert.ai/news/2025-09-13-mastering-integration-in-hybrid-sap-landscapes-practical-strategies-and-pitfalls/)                                                               | Hybrid integration architecture: contract, ownership, monitoring and failure boundaries.       |
| 2025-09-13 | [SAP Integration Suite (CPI) Retry Patterns That Actually Work in 2025](https://sapexpert.ai/news/2025-09-13-sap-integration-suite-cpi-retry-patterns-that-actually-work-in-2025/)                                                                                        | Integration Suite retry patterns: backoff with jitter, circuit breaker, DLQ, idempotency.      |
| 2025-09-28 | [Troubleshooting SAP BTP Connectivity Proxy Issues on Kubernetes: Practical Patterns for Architects and Engineers](https://sapexpert.ai/news/2025-09-28-troubleshooting-sap-btp-connectivity-proxy-issues-on-kubernetes-practical-patterns-for-architects-and-engineers/) | Connectivity Proxy on Kubernetes: logs, dynamic log levels, DNS/TLS/network policy checks.     |
| 2026-03-15 | [Troubleshoot OAuth2SAMLBearerAssertion Failures in SAP BTP Destinations](https://sapexpert.ai/news/2026-03-15-troubleshoot-oauth2samlbearerassertion-failures-in-sap-btp-destinations/)                                                                                  | OAuth2SAMLBearerAssertion failures in BTP destinations: what to verify.                        |
| 2026-07-06 | [XSUAA Troubleshooting on SAP BTP Cloud Foundry: A Practitioner’s Token‑Level Field Guide](https://sapexpert.ai/news/2026-07-06-xsuaa-troubleshooting-on-sap-btp-cloud-foundry-a-practitioners-tokenlevel-field-guide/)                                                   | XSUAA token-level troubleshooting: issuer, audience, scopes, clock skew, role collections.     |
| 2026-07-09 | [Troubleshooting SAP BTP Trial to S/4HANA On-Prem: The Cloud Connector Checklist](https://sapexpert.ai/news/2026-07-09-troubleshooting-sap-btp-trial-to-s4hana-on-prem-the-cloud-connector-checklist/)                                                                    | Cloud Connector checklist from BTP trial to on-prem S/4HANA, layer by layer.                   |
| 2026-07-21 | [SAP BTP Cloud Connector Connectivity Troubleshooting: A Practitioner’s Field Guide](https://sapexpert.ai/news/2026-07-21-sap-btp-cloud-connector-connectivity-troubleshooting-a-practitioners-field-guide/)                                                              | Cloud Connector field guide: tunnel, location ID, virtual mapping, target reachability.        |
| 2026-07-23 | [Stop Guessing: A Systematic Troubleshooting Workflow for Multitenant ABAP on SAP BTP](https://sapexpert.ai/news/2026-07-23-stop-guessing-a-systematic-troubleshooting-workflow-for-multitenant-abap-on-sap-btp/)                                                         | Multitenant ABAP on BTP: tenant context, tenant-aware CDS, logs, jobs, authorizations.         |
| 2026-08-26 | [SAP BTP Destination Service Troubleshooting: Prerequisites and OAuth2SAMLBearerAssertion](https://sapexpert.ai/news/2026-08-26-sap-btp-destination-service-troubleshooting-prerequisites-and-oauth2samlbearerassertion/)                                                 | Destination Service prerequisites and OAuth2SAMLBearerAssertion configuration.                 |
| 2026-10-01 | [Diagnosing BTP MTA Subscription Failures: A Log Analysis Playbook](https://sapexpert.ai/news/2026-10-01-diagnosing-btp-mta-subscription-failures-a-log-analysis-playbook/)                                                                                               | MTA subscription failures: correlate runtime logs, service instances and subaccount config.    |
| 2026-10-13 | [Reduce Excessive Logging in SAP BTP Integration Suite](https://sapexpert.ai/news/2026-10-13-reduce-excessive-logging-in-sap-btp-integration-suite/)                                                                                                                      | Reduce excessive Integration Suite logging; target fields instead of full payloads.            |
| 2026-10-15 | [Troubleshoot SAP BTP Destinations: Verify Settings and Check Connectivity](https://sapexpert.ai/news/2026-10-15-troubleshoot-sap-btp-destinations-verify-settings-and-check-connectivity/)                                                                               | Destination troubleshooting: URL, auth, proxy type, Check Connection, real request.            |
| 2026-10-15 | [Troubleshoot SAP BTP Principal Propagation Through Cloud Connector](https://sapexpert.ai/news/2026-10-15-troubleshoot-sap-btp-principal-propagation-through-cloud-connector/)                                                                                            | Principal propagation through Cloud Connector: identity, certificates, mapping, authorization. |
| 2026-10-22 | [Collect SAP BTP and Cloud Connector Traces for Connectivity Troubleshooting](https://sapexpert.ai/news/2026-10-22-collect-sap-btp-and-cloud-connector-traces-for-connectivity-troubleshooting/)                                                                          | Collect BTP and Cloud Connector traces with KBA 2746754/2452568 and preserve evidence.         |

### Node.js and SAP Cloud SDK for JavaScript (10 articles)

| Date       | Article                                                                                                                                                                                                                                      | Why it matters here                                                                       |
| ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| 2025-09-24 | [Urgent Security Patch: Update SAP Cloud SDK JavaScript to 4.1.2 to Fix Axios DoS Vulnerability](https://sapexpert.ai/news/2025-09-24-urgent-security-patch-update-sap-cloud-sdk-javascript-to-412-to-fix-axios-dos-vulnerability/)          | Cloud SDK 4.1.2: patch the Axios DoS; protect availability and connection pools.          |
| 2026-01-07 | [SAP Cloud SDK JS v4.3.0: Native JKS Support Ends Cert Conversion Headaches](https://sapexpert.ai/news/2026-01-07-sap-cloud-sdk-js-v430-native-jks-support-ends-cert-conversion-headaches/)                                                  | Cloud SDK 4.3.0: native JKS support; simplify certificate trust and deployment.           |
| 2026-01-30 | [IAS App-to-App Auth Now Seamless in SAP Cloud SDK JS v4.4.0](https://sapexpert.ai/news/2026-01-30-ias-app-to-app-auth-now-seamless-in-sap-cloud-sdk-js-v440/)                                                                               | Cloud SDK 4.4.0: IAS service-binding destinations; remove manual auth/config drift.       |
| 2026-02-28 | [SAP Cloud SDK JS v4.5.0: Update XSUAA Tokens and OpenAPI Now](https://sapexpert.ai/news/2026-02-28-sap-cloud-sdk-js-v450-update-xsuaa-tokens-and-openapi-now/)                                                                              | Cloud SDK 4.5.0: XSUAA base-domain tokens; multipart/OpenAPI 3.1 support.                 |
| 2026-04-14 | [SAP Cloud SDK JS v4.6.0: Connectivity Fixes You Can’t Ignore](https://sapexpert.ai/news/2026-04-14-sap-cloud-sdk-js-v460-connectivity-fixes-you-cant-ignore/)                                                                               | Cloud SDK 4.6.0: SAML destination cache exclusion, trust stores, stricter options.        |
| 2026-05-23 | [SAP Cloud SDK JS 4.7.0: IAS Caching Fix and ESLint Migration](https://sapexpert.ai/news/2026-05-23-sap-cloud-sdk-js-470-ias-caching-fix-and-eslint-migration/)                                                                              | Cloud SDK 4.7.0: bounded IAS LRU cache fixes memory growth under load.                    |
| 2026-07-26 | [SAP Cloud SDK v4.8.0: How the TypeScript 6 Upgrade Reshapes Transpilation—and What You Must Fix Now](https://sapexpert.ai/news/2026-07-26-sap-cloud-sdk-v480-how-the-typescript-6-upgrade-reshapes-transpilationand-what-you-must-fix-now/) | Cloud SDK 4.8.0: TypeScript 6 and inherited tsconfig; regenerate clients.                 |
| 2026-08-25 | [SAP Cloud SDK v4.9.0: Regenerate OpenAPI Clients for contentSchema Type Fixes](https://sapexpert.ai/news/2026-08-25-sap-cloud-sdk-v490-regenerate-openapi-clients-for-contentschema-type-fixes/)                                            | Cloud SDK 4.9.0: OpenAPI contentSchema fixes; regenerate clients.                         |
| 2026-11-04 | [SAP Cloud SDK v4.9.2: Patch the OpenAPI Generator and Rebuild Clients](https://sapexpert.ai/news/2026-11-04-sap-cloud-sdk-v492-patch-the-openapi-generator-and-rebuild-clients/)                                                            | Cloud SDK 4.9.2: OpenAPI generator patch; rebuild generated clients.                      |
| 2026-11-06 | [SAP Cloud SDK v4.10.0: Test Subscriber Lookup with Schemeless Issuers](https://sapexpert.ai/news/2026-11-06-sap-cloud-sdk-v4100-test-subscriber-lookup-with-schemeless-issuers/)                                                            | Cloud SDK 4.10.0: subscriber lookup with schemeless issuers; assert destination identity. |

### BTP platform operations, monitoring and network diagnostics (5 articles)

| Date       | Article                                                                                                                                                                                         | Why it matters here                                                                  |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| 2026-03-30 | [Niping Mastery: Fix SAP System Copies and Installs Fast](https://sapexpert.ai/news/2026-03-30-niping-mastery-fix-sap-system-copies-and-installs-fast/)                                         | Niping network baseline: latency, loss, throughput before copies/connects.           |
| 2026-05-25 | [SAP BTP Global Account Trust Setup: Practical Steps](https://sapexpert.ai/news/2026-05-25-sap-btp-global-account-trust-setup-practical-steps/)                                                 | Global account trust: SAML/OIDC setup, attribute mapping, auth latency and errors.   |
| 2026-09-29 | [Troubleshooting SAP Monitoring Service in BTP: Use Official Scenarios First](https://sapexpert.ai/news/2026-09-29-troubleshooting-sap-monitoring-service-in-btp-use-official-scenarios-first/) | SAP Monitoring Service: use official scenarios, cockpit health, bindings and quotas. |
| 2026-10-16 | [Build an SAP API Governance Strategy Beyond API Management](https://sapexpert.ai/news/2026-10-16-build-an-sap-api-governance-strategy-beyond-api-management/)                                  | API governance: inventory, ownership, reuse, traffic limits and lifecycle gates.     |
| 2026-10-17 | [Troubleshoot SAP BAS Backend Connections Through BTP Destinations](https://sapexpert.ai/news/2026-10-17-troubleshoot-sap-bas-backend-connections-through-btp-destinations/)                    | BAS backend connections: discovery vs connectivity vs service access; KBA 3689915.   |

### Basis, sizing and application-server tuning (13 articles)

| Date       | Article                                                                                                                                                                                                                                     | Why it matters here                                                                           |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| 2025-10-24 | [Mastering SAP Work Process Monitoring: A Practical Guide for Practitioners](https://sapexpert.ai/news/2025-10-24-mastering-sap-work-process-monitoring-a-practical-guide-for-practitioners/)                                               | Work-process monitoring: utilization, queues, response times, errors, CPU/memory.             |
| 2025-11-17 | [Optimizing SAP Work Processes: A Practical Guide for Practitioners](https://sapexpert.ai/news/2025-11-17-optimizing-sap-work-processes-a-practical-guide-for-practitioners/)                                                               | Work-process optimization for Basis, analysts and developers.                                 |
| 2025-11-22 | [Mastering SAP Basis Performance Optimization: A Practical Guide](https://sapexpert.ai/news/2025-11-22-mastering-sap-basis-performance-optimization-a-practical-guide/)                                                                     | Basis performance guide: monitoring, database tuning, maintenance, parameters.                |
| 2025-11-25 | [Essential SAP Basis Performance Optimization Techniques](https://sapexpert.ai/news/2025-11-25-essential-sap-basis-performance-optimization-techniques/)                                                                                    | Essential Basis techniques: monitoring, DB tuning, maintenance, transaction analysis.         |
| 2025-11-27 | [Tackling Performance Issues After an SAP System Copy](https://sapexpert.ai/news/2025-11-27-tackling-performance-issues-after-an-sap-system-copy/)                                                                                          | Post-system-copy performance: parameters, workload, DB statistics, logs.                      |
| 2026-04-09 | [Prevent ABAP Load Loss After System Copy](https://sapexpert.ai/news/2026-04-09-prevent-abap-load-loss-after-system-copy/)                                                                                                                  | ABAP load loss after system copy: SAP Note 3590749, CLU_LOADENTRIES, pre-execution.           |
| 2026-07-03 | [The Real Cost of RISE: Technical Traps Every SAP Architect and Manager Must Address](https://sapexpert.ai/news/2026-07-03-the-real-cost-of-rise-technical-traps-every-sap-architect-and-manager-must-address/)                             | RISE contract traps (FUE tiers, SLA/RTO/RPO, governance) that constrain performance headroom. |
| 2026-07-07 | [Proactive SAP Performance Tuning: A Strategic Framework for BASIS Administrators](https://sapexpert.ai/news/2026-07-07-proactive-sap-performance-tuning-a-strategic-framework-for-basis-administrators/)                                   | Proactive Basis framework: business rhythm, operation modes, EWA, DB statistics.              |
| 2026-07-24 | [SAP Performance Tuning: What 25 Years of Firefights Taught Me About Sizing, Memory, and Monitoring](https://sapexpert.ai/news/2026-07-24-sap-performance-tuning-what-25-years-of-firefights-taught-me-about-sizing-memory-and-monitoring/) | Sizing, memory and monitoring lessons from 25 years of firefights.                            |
| 2026-07-28 | [Stop Treating SAP Basis Tuning Like a Maintenance Task—It’s Your Cheapest Performance Lever](https://sapexpert.ai/news/2026-07-28-stop-treating-sap-basis-tuning-like-a-maintenance-taskits-your-cheapest-performance-lever/)              | Basis tuning as the cheapest lever: buffers, work processes, ST03N, EarlyWatch.               |
| 2026-07-31 | [SAP System Performance Tuning: Avoid the Sizing and Memory Mistakes That Still Cripple Production](https://sapexpert.ai/news/2026-07-31-sap-system-performance-tuning-avoid-the-sizing-and-memory-mistakes-that-still-cripple-production/) | Sizing and memory mistakes: Quick Sizer limits, EM/roll/heap, buffers, ST02/ST06/ST03N.       |
| 2026-08-06 | [The Practitioner’s Guide to SAP Performance: Sizing, Memory, and Monitoring That Actually Work](https://sapexpert.ai/news/2026-08-06-the-practitioners-guide-to-sap-performance-sizing-memory-and-monitoring-that-actually-work/)          | Practitioner guide: real workload sizing, memory parameters, proactive alerting.              |
| 2026-08-17 | [SAP Performance Optimization: Stop Guessing, Start Measuring](https://sapexpert.ai/news/2026-08-17-sap-performance-optimization-stop-guessing-start-measuring/)                                                                            | Stop guessing: ST03N/STAD/ST06 evidence, memory parameters, paging prevention.                |

**Total: 77 articles.** Rows marked as supporting evidence in the body are still listed here so the coverage is auditable.

## Appendix B — Scope, exclusions and verification notes

### B.1 How the 77 articles were selected

The SAPExpert.AI news index was scraped on 13 December 2026. At that time it listed **406 articles** and exposed a **Performance** topic filter.

- **38 articles** were tagged `performance` by the site. All were included.
- **39 additional articles** were selected from the `technical`, `security` and platform-operations coverage because they directly affect application runtime or the ability to diagnose it: Fiori/UI5 behaviour, OData/CDS, HANA, BTP connectivity, Node.js/SAP Cloud SDK, BTP monitoring/BAS/network diagnostics, and Basis tuning.
- Articles that were exclusively about security patching, migration strategy, market analysis, licensing or organisational change were excluded unless they contained a performance-relevant control. The RISE contract article is included only as an adjacent constraint in [§8.7](#87-commercial-and-contractual-constraints-adjacent).

### B.2 Coverage by theme

| Theme                                                       | Articles | Main sections |
| ----------------------------------------------------------- | -------: | ------------- |
| Fiori, UI5 and front-end performance                        |        9 | §3            |
| OData, RAP and CDS service layer                            |        5 | §4            |
| ABAP application code                                       |       10 | §5            |
| SAP HANA and the data layer                                 |       10 | §6            |
| SAP BTP integration and connectivity                        |       15 | §7            |
| Node.js and SAP Cloud SDK for JavaScript                    |       10 | §7.9          |
| BTP platform operations, monitoring and network diagnostics |        5 | §7.10         |
| Basis, sizing and application-server tuning                 |       13 | §8            |
| **Total**                                                   |   **77** |               |

Some articles span themes. They are listed once under their primary theme in Appendix A; their content may be used in more than one section.

### B.3 What the source articles are — and are not

**They are:**

- Useful practitioner-oriented framings of common SAP performance problems.
- Collections of checklists, transaction codes, parameters and architectural questions.
- Starting points for a team discussion or a diagnostic plan.
- Linked to primary sources (SAP Help, SAP Community, SAP Notes, vendor documentation) in many cases.

**They are not:**

- SAP product documentation or a substitute for SAP Notes.
- Benchmarks. Percentages and elapsed-time anecdotes come from individual engagements and cannot be generalised.
- Necessarily complete. Several pages are truncated mid-section or end with placeholder references. This digest only uses what was present at scrape time.
- Version-specific in a reliable way. Parameters, transactions, UI5 releases and BTP features change; verify against your release.

### B.4 How to verify a claim before using it

1. **Identify the exact SAP component and version** (S/4HANA release, kernel, HANA SPS, UI5 version, BTP runtime).
2. **Check SAP Help** for the current parameter or transaction documentation.
3. **Check SAP Notes/KBAs** for corrections, restrictions and version dependencies. Frequently referenced in the sources:
   - SAP Note **3590749** — ABAP loads lost after a system copy.
   - SAP Note **78498** — buffer recommendations (referenced as a starting point).
   - SAP KBA **2746754** — BTP/Cloud Connector trace collection.
   - SAP KBA **2452568** — Cloud Connector log and trace files.
   - SAP KBA **3689915** — BAS backend connections through BTP destinations.
4. **Measure in a non-production system** with representative data and concurrency.
5. **Change one variable**, re-measure, and document the result.
6. **Check the write/operational cost** of index, buffer or parameter changes, not just the read gain.

### B.5 Glossary

| Term                     | Meaning in this document                                                                          |
| ------------------------ | ------------------------------------------------------------------------------------------------- |
| **AMDP**                 | ABAP Managed Database Procedure; ABAP class methods implemented in SQLScript and executed in HANA |
| **ATC**                  | ABAP Test Cockpit; static code checks, including performance-oriented checks                      |
| **BAS**                  | SAP Business Application Studio; the browser-based development environment                        |
| **CAP**                  | SAP Cloud Application Programming model; Node.js and Java service framework                       |
| **CDS**                  | Core Data Services; the semantic data model used by S/4HANA, RAP and Fiori Elements               |
| **DLQ**                  | Dead-letter queue; storage for messages that exhausted retries                                    |
| **EM**                   | Extended memory; the main SAP shared-memory area for user contexts                                |
| **FUE**                  | Full Use Equivalent; the RISE licensing metric                                                    |
| **HDI**                  | HANA Deployment Infrastructure; container-based schema and deployment model                       |
| **IAS**                  | SAP Cloud Identity Services — Identity Authentication                                             |
| **LRU**                  | Least-recently-used cache eviction policy                                                         |
| **MPL**                  | Message Processing Log in SAP Integration Suite                                                   |
| **OData**                | The HTTP-based protocol used by Fiori/Gateway/RAP services                                        |
| **PlanViz**              | HANA Studio tool for visualising SQL execution plans                                              |
| **PRIV**                 | Private/heap memory mode for a work process; can indicate EM pressure or oversized allocations    |
| **PXA**                  | Program buffer; holds compiled ABAP loads                                                         |
| **RAP**                  | ABAP RESTful Application Programming model                                                        |
| **RTO/RPO**              | Recovery time objective / recovery point objective                                                |
| **ST02/ST03N/ST05/ST06** | SAP transactions for memory tuning, workload analysis, SQL trace and OS monitoring                |
| **XSUAA**                | SAP Authorization and Trust Management service on BTP                                             |

### B.6 What this document deliberately does not do

- It does not reproduce the source articles in full. It synthesises them and links to the originals.
- It does not provide copy-paste production parameters. Values such as `global_allocation_limit`, `statement_memory_limit`, `em/initial_size_MB` and buffer sizes are context-dependent.
- It does not declare a single "root cause" for slow SAP applications. The layer model exists because the cause is usually specific to the landscape.
- It does not treat AI-assisted articles as authoritative. The source site is transparent about being AI journalism; this digest preserves that caveat.

### B.7 If you only have time for six articles

1. **SAP Fiori Performance Tuning: Three Practices That Actually Move the Needle** (2026-08-20) — the clearest front-end lever.
2. **SAP HANA Performance Optimization: A Practitioner's Guide to Memory, Queries, Indexes, and Workload Management** (2026-07-08) — the HANA mental model.
3. **SAP Performance Tuning: What 25 Years of Firefights Taught Me About Sizing, Memory, and Monitoring** (2026-07-24) — the Basis fundamentals.
4. **SAP BTP Cloud Connector Connectivity Troubleshooting: A Practitioner's Field Guide** (2026-07-21) — the hybrid call path.
5. **ABAP Performance Tuning in ECC: Hard-Earned Lessons from 25 Years in the Code** (2026-07-02) — the code-level patterns that still dominate.
6. **SAP Cloud SDK JS 4.7.0: IAS Caching Fix and ESLint Migration** (2026-05-23) — the Node.js memory/caching angle.

All six are linked in Appendix A.

---

_Compiled from publicly available SAPExpert.AI articles for internal reference. Verify all technical claims against SAP documentation and your own measurements before production use._
