# NPM package portfolio: strategy and design spec

| | |
|---|---|
| **Date** | 2026-11-28 |
| **Status** | Draft for review (not committed) |
| **Scope** | Which small npm packages to build, the #1 pick's design, and how to launch and grow them |
| **Success metric** | Weekly downloads **and** adoption signals: dependents, issues from strangers, community mentions |

---

## TL;DR

1. **Build first: `cds-number-range`.** It generates human-readable document numbers (`INV-2026-000123`, item positions 10/20/30) from one annotation. It is concurrency-safe, multitenant and draft-aware.
   - The only existing package, `cds-numberrange-plugin`, gets **~840 downloads/month**.
   - It has an open race-condition bug, no multitenancy support, no dynamic values in patterns, and no release since May 2026.
   - So demand is proven and the gap is clear.
2. **Then `cds-dev-users`: switch mocked users in the browser.**
   - CAP's mocked auth is HTTP Basic with no logout, and capire tells you to use an incognito window.
   - It's a weekend build with the widest reach.
   - It also has the highest risk that SAP ships it natively: SAP's dev "Service Browser" appeared as Beta in Oct 2026.
3. **Then `cds-deep-copy`: a "Copy" action for draft-enabled entities.**
   - RAP has factory actions. Capire's Fiori guide has zero hits for copy, factory or NewAction.
   - Hand-written copy actions commit straight to the database.
4. **Best beyond-SAP bet: `pdf-lib-font-fallback`.**
   - `pdf-lib` gets 32.9M downloads/week and hasn't released since 2021-11-06.
   - Its "WinAnsi cannot encode" issue is open with 22 reactions.
   - This repo already contains font-fallback chains.
5. **Career track: `xdp-pdf-render` + `cds-adobe-forms`.** Expect low downloads but unique positioning. Nobody else ships an open-source Node XDP renderer or a CAP client for SAP Forms Service by Adobe.
6. **Calibrate expectations.**
   - Your reference numbers are **monthly**: `cap-js-trim` gets about 189/week.
   - The four similar-sized reference packages are downloaded together (daily r = 0.94–0.99), so they are one signal, not four.
   - In the CAP community tier, dev-loop and infrastructure plugins (1k–23k/week) beat annotation one-liners (about 150–250/week).
7. **Dropped because SAP now ships them:** MCP/AI plugins, e-mail, print, BPA, validation and state machines, upgrade codemods, ER diagrams, scheduling. A pure-JS XSD validator is also already covered. See §8.

---

## 1. Method, sources, caveats

**Sources**
- **npm:** registry search and the downloads API.
  - "Weekly" means 2026-11-20 → 2026-11-26.
  - "Monthly" means npm's `last-month` window or calendar-month sums from the range API. Nov 2026 covers 1–27 Nov.
- **CAP:** all 13 release notes from May 2025 to Oct 2026 (cds 9.0 → 10.2), searched for each candidate topic, plus capire pages (Plugins, Fiori guide, Authorization).
- **GitHub:** issue search (`Hopding/pdf-lib`, `abdulbasitg/cds-numberrange-plugin`, `cap-js/cds-test`) and code search for dependents.
- **Stack Overflow:** the Stack Exchange API, for view and answer counts.
- **SAP Community:** direct fetches are blocked (HTTP 403 from Cloudflare). Evidence comes from two places:
  - search-engine snippets, until Brave rate-limited us with HTTP 429;
  - one research thread that used SAP's public sitemaps and Internet Archive snapshots.

**Caveats**
- Five research threads ran in parallel; only the dev-tooling thread returned in time. Ideas that depended on the other four are marked **Unverified**. Section 9 lists the short checks to run before building them.
- npm counts include CI runs, mirrors and bots. Use them to compare packages, not as user counts.

**Evidence grades used below**
- **Strong**: direct, recent evidence with links (threads, issues, downloads).
- **Indirect**: adjacent signals, such as an incumbent's downloads and issues, or a feature absent from 18 months of release notes.
- **Unverified**: plausible but not evidenced in this session.

---

## 2. Calibration: what "success" looks like in this niche

| Package | Kind | Weekly downloads | Notes |
|---|---|---:|---|
| `@sap/cds` | core | 205,955 | Upper bound of the CAP Node.js universe (incl. CI) |
| `@sap/cds-dk` | CLI | 136,777 | |
| `cds-plugin-ui5` | community · dev loop | 23,365 | |
| `@cap-js-community/odata-v2-adapter` | community org | 17,736 | |
| `cds-swagger-ui-express` | community · dev loop | 9,527 | 59,240/month |
| `@cap-js/change-tracking` | official plugin | 9,356 | Ceiling for a business-app plugin backed by SAP |
| `@cap-js/attachments` | official plugin | 7,870 | |
| `cds-launchpad-plugin` | community · dev loop | 3,820 | 5.3k → 15.3k/month in 12 months |
| `@cap-js-community/websocket` | community org | 2,168 | |
| `cds-caching` | community · infrastructure | ~1,100 (4,949/month) | 0.7k → 4.5k/month in 12 months |
| `eslint-plugin-better-cap-config` | community · lint | 366 | |
| `cds-numberrange-plugin` | community · annotation | 256 (840/month) | Last release 2026-05-01; open race-condition bug |
| `@neoimpulse/cap-js-notifications` | your reference set | 190 (974/month) | |
| `@neoimpulse/cap-js-trim` | your reference set | 189 (923/month) | |
| `cap-js-mockdata` | community · test data | 65 (0.6–1.1k/month) | Unmaintained since 2024-04 |
| `@neoimpulse/cap-js-mcp` | your reference set | 36 (107/month) | Crowded out by `@cap-js/mcp` (3,222/wk) |
| `@neoimpulse/cap-js-bootstrap` | your reference set | 21 (68/month) | |
| `@cap-js/print` | official plugin | 14 | Being official doesn't make a plugin popular |

**What the numbers say**
- **Your reference figures are monthly.** A "successful" tiny annotation plugin sits at roughly 150–250 downloads/week.
- **Co-installation inflates families.**
  - Daily downloads of the four similar-sized reference packages (trim, uppercase, restore-types, notifications) correlate at r = 0.94–0.99 over the last 60 days, versus 0.22–0.56 with unrelated CAP packages.
  - All four doubled together after simultaneous releases on 2026-10-21.
  - Read them as one install base, not four independent demand signals.
- **"Tiny beats broad" holds, but "in the dev loop beats tiny".** `cap-js-bootstrap` gets 21/week and `cap-js-trim` 189/week. Plugins that every project installs (dev loop, infrastructure) get 1k–23k/week and keep growing.
- **Maintenance shows in the curve.**
  - `cds-launchpad-plugin` (3×) and `cds-caching` (6×) grew while maintained.
  - The unmaintained `cds-numberrange-plugin` peaked in May 2026 (1,436/month) and fell to about 600–780.
  - `cap-js-mockdata` is also falling (Appendix B).
- **Public adoption is mostly invisible.** GitHub code search finds `cds-numberrange-plugin` in only 3 external public repos, despite ~840 downloads/month. SAP projects are mostly private, so treat downloads plus inbound issues as your signal.

---

## 3. What SAP shipped natively (cds 9.0 → 10.2): the kill list

| Native capability | Release | Status | Consequence |
|---|---|---|---|
| Declarative constraints `@assert: (case when … then 'msg' end)` | [Dec 2025](https://cap.cloud.sap/docs/releases/2025/dec25) → GA [Apr 2026](https://cap.cloud.sap/docs/releases/2026/apr26) | GA | Kills generic validation plugins |
| Custom messages for `@assert.range`, `@assert.format`, `@mandatory` | [Jul 2025](https://cap.cloud.sap/docs/releases/2025/jul25) | GA | Kills "better validation messages" plugins |
| Status-transition flows `@flow.status` | [Nov 2025](https://cap.cloud.sap/docs/releases/2025/nov25) → Gamma [Dec 2025](https://cap.cloud.sap/docs/releases/2025/dec25) | Gamma | Kills state-machine plugins |
| Expressions in annotations (`@UI.Hidden: (…)`, `@restrict` with `where`) | [Aug 2025](https://cap.cloud.sap/docs/releases/2025/aug25) | GA | UI field control is native. SAP expects to add expressions to "further CAP annotations", a risk for 4.7 |
| Enums in annotation expressions; extending derived enums | [Dec 2025](https://cap.cloud.sap/docs/releases/2025/dec25), [Apr 2026](https://cap.cloud.sap/docs/releases/2026/apr26) | — | SAP is actively working on enums, a risk for 4.5 |
| Event scheduling `srv.schedule().after()/.every()` | [May 2025](https://cap.cloud.sap/docs/releases/2025/may25) | Alpha | Kills scheduler plugins |
| `cds upgrade` (breaking-change detection + guidance) | [Jun 2026](https://cap.cloud.sap/docs/releases/2026/jun26) | Alpha (Beta in current docs) | Kills upgrade codemods |
| `cds compile --to mermaid`, CDS Graphical Modeler | [cds-dk ≥ 8](https://cap.cloud.sap/docs/tools/cds-cli#mermaid) | GA | Kills ER-diagram generators |
| `cds add data --records` | [cds-dk ≥ 7.9](https://cap.cloud.sap/docs/tools/cds-cli#data) | GA | Weakens test-data generators |
| `@cap-js/notifications` v1: `@notification` annotations, e-mail templates | [Sep 2026](https://cap.cloud.sap/docs/releases/2026/sep26) | GA | Kills e-mail and notification plugins |
| `@cap-js/print` (SAP Print Service) | [Apr 2026](https://cap.cloud.sap/docs/releases/2026/apr26) | 0.x | Kills print plugins |
| `@cap-js/process` (Build Process Automation) | npm, created 2026-03-27 | 0.x | Kills BPA plugins |
| `@cap-js/data-privacy` (DPI blocking/deletion) | [Jun 2026](https://cap.cloud.sap/docs/releases/2026/jun26) | Beta | Kills PII-retention plugins |
| MCP adapter, `@cap-js/mcp`, `@cap-js/mcp-server`, `@cap-js/agents`, `@cap-js/ai` | [Jun 2026](https://cap.cloud.sap/docs/releases/2026/jun26) → GA [Sep 2026](https://cap.cloud.sap/docs/releases/2026/sep26) | GA/Gamma | Kills community MCP plugins |
| Service Browser (dev index page, HTML data tables) | [Oct 2026](https://cap.cloud.sap/docs/releases/2026/oct26) | Beta | Threatens dev-UI plugins, incl. 4.2 |
| Attachments `copy()` API | [Apr 2026](https://cap.cloud.sap/docs/releases/2026/apr26) | — | *Enables* 4.3 |
| Destinations without Cloud SDK | [Sep 2026](https://cap.cloud.sap/docs/releases/2026/sep26) | Beta | *Simplifies* 4.11 |

**Rule of thumb (my inference from this list):**
- Generic runtime concerns (validation, eventing, protocols, AI) are on SAP's roadmap.
- Business-pattern plugins (numbering, copying, soft delete) and dev-experience gaps are open for you.

---

## 4. Idea catalogue

| # | Package | Category | Evidence | Gap | Effort | Download potential (12 months) |
|---|---|---|---|---|---|---|
| 4.1 | `cds-number-range` | Medium · headline | Indirect, strong | Open (incumbent flawed) | 3–4 weekends | **High** · 300–1,000/wk |
| 4.2 | `cds-dev-users` | Quick win | Strong (small volume) | Open; SAP risk | 1–2 weekends | **Medium-high** · 200–1,500/wk |
| 4.3 | `cds-deep-copy` | Medium | Strong (one thread) + docs gap | Open | 2–3 weekends | **Medium** · 100–500/wk |
| 4.4 | `cds-soft-delete` | Quick win | Unverified | Likely open | 1–2 weekends | Medium · 100–400/wk |
| 4.5 | `cds-enum-valuehelp` | Quick win | Unverified | Partial; SAP active | 1–2 weekends | Low-medium · 50–300/wk |
| 4.6 | `cds-user-names` | Quick win | Unverified | Likely open | 1 weekend | Low-medium · 50–300/wk |
| 4.7 | `cds-field-guard` | Medium | Unverified | Partial; SAP roadmap | 3–4 weekends | Low-medium · 50–300/wk |
| 4.8 | `cds-i18n-check` | Medium · tool | Weak | Partial | 1–2 weekends | Low-medium · 50–300/wk |
| 4.9 | `cds-test-factory` | Medium · tool | Indirect, weak | Partial (native) | 2 weekends | Low · 50–250/wk |
| 4.10 | `eslint-plugin-cds-extra` | Medium · tool | Weak | Partial | 2 weekends | Low-medium · 100–400/wk |
| 4.11 | `cds-adobe-forms` | Ambitious | Gap verified; demand unverified | Open | 4–6 weekends | Low · 50–300/wk (career: high) |
| 4.12 | `xdp-pdf-render` | Ambitious · beyond SAP | Moderate, old | Open | Ongoing | Low-medium · 50–500/wk (career: very high) |
| 4.13 | `pdf-lib-font-fallback` | Beyond SAP | Moderate | Not checked yet | 1–2 weekends | Medium-high, uncertain |
| 4.14 | `xfa-tools` | Beyond SAP | Moderate, old | Getting crowded | 1–2 weekends | Low · 20–150/wk |

Download ranges are my estimates, anchored to the comparables in §2. All package names were free on npm on 2026-11-28 (Appendix A), except as noted.

### 4.1 `cds-number-range`: readable, concurrency-safe document numbers (#1)

**One-liner.** Human-readable sequential numbers from one annotation. They are concurrency-safe, gapless by default, draft-aware and multitenant.

**Problem.**
- CAP models use UUID keys (`cuid`), but users need numbers they can read out on the phone: `INV-2026-000123`, `PO-00004711`, item positions 10/20/30.
- Teams hand-write "select max + 1" handlers.
- Those handlers produce duplicate numbers under concurrent requests, burn or reuse numbers with drafts, and break in multitenant apps.

**Evidence (indirect, strong)**
- [`cds-numberrange-plugin`](https://www.npmjs.com/package/cds-numberrange-plugin) is the only dedicated package. It gets **~840 downloads/month** (peak 1,436 in May 2026), although it's v1.0.2 with no release since 2026-05-01.
- Its open issues are exactly the hard parts:
  - [#4](https://github.com/abdulbasitg/cds-numberrange-plugin/issues/4): a race condition ("relies on select followed by update"), open since 2025-06-18.
  - [#13](https://github.com/abdulbasitg/cds-numberrange-plugin/issues/13): "Plugin does not support multitenancy", open since 2025-10-15.
  - [#10](https://github.com/abdulbasitg/cds-numberrange-plugin/issues/10): dynamic values in patterns, promised "in the next release" on 2025-06-27 and still open.
- No number-range, sequence or auto-increment feature appears in any CAP release note from May 2025 to Oct 2026.
- SAP Community threads were not verified in this session (§9).

**Usage**

```cds
using { cuid, managed } from '@sap/cds/common';

entity Invoices : cuid, managed {
  companyCode : String(4);
  @numberRange: { pattern: 'INV-{YYYY}-{seq:6}', scope: [companyCode] }
  invoiceNo   : String(20);          // INV-2026-000001 …, restarts yearly, per company code
  items       : Composition of many InvoiceItems on items.invoice = $self;
}

entity InvoiceItems : cuid {
  invoice  : Association to Invoices;
  @numberRange: { step: 10, scope: [invoice] }
  position : Integer;                // 10, 20, 30 … per invoice
}

entity Tickets : cuid {
  @numberRange ticketNo : Integer;   // 1, 2, 3 …
}
```

```js
// in custom handlers or actions
const { next } = require('cds-number-range')
const invoiceNo = await next('Invoices.invoiceNo', { scope: { companyCode: '1000' } })
```

**Who and how many.**
- Who: any CAP line-of-business app with documents (orders, invoices, tickets, incidents, claims). That is a large share of Fiori Elements apps on CAP.
- Proxy for audience size: `@cap-js/change-tracking` reaches 9.4k/week in the same audience.

**Effort and risks.** About 2–3 weekends for the core with SQLite and PostgreSQL tests, plus roughly 1 for multitenancy and HANA verification. Risks, all addressed in §6:
- correctness across SQLite, PostgreSQL and HANA;
- the draft lifecycle;
- deep inserts (child-entity handlers aren't triggered);
- bulk inserts;
- deadlocks when one request allocates from several counters;
- gapless mode serializing writers per counter;
- fiscal-year numbering, deferred past v1.

**Download potential: high for the niche, 300–1,000/week within 12 months.** It's a runtime dependency, so every CI build and deployment installs it, and there's a proven incumbent audience to win over.

**Candid take.** This is a displacement play, and a nicer API alone won't win it. You win by:
- being visibly more correct (show the race-condition demo);
- offering a migration path from the incumbent;
- responding quickly to issues.

### 4.2 `cds-dev-users`: switch mocked users without incognito windows (#2)

**One-liner.** A dev-only plugin for CAP's mocked authentication. It adds a user picker (`/-/users`), a logout, and a "logged in as" badge.

**Problem.**
- Mocked auth is HTTP Basic. Browsers cache the credentials and there is no logout.
- So testing role-dependent behavior as `alice` and then `bob` means incognito windows, clearing the cache, or `user@host` URL tricks.

**Evidence (strong, small volume)**, from the dev-tooling research thread:
- Capire's [mocked authentication docs](https://cap.cloud.sap/docs/node.js/authentication#mocked) advise using an incognito window.
- `basic-auth.js` in `@sap/cds@10.2.2` has no logout or switch endpoint (checked in the package source).
- [How to properly logout from a CAP mocked authentication?](https://community.sap.com/t5/technology-q-a/how-to-properly-logout-from-a-cap-mocked-authentication/qaq-p/14396590) (May 2026): about 209 views in 5 days. The accepted answer is a workaround.
- [No User Prompt When Testing CAP Project Locally in BAS](https://community.sap.com/t5/technology-q-a/no-user-prompt-when-testing-cap-project-locally-in-bas/qaq-p/12725487): a Jul 2025 reply says "clear the cache".
- [401 Unauthorized error on CAP application with mocked authentication](https://community.sap.com/t5/technology-q-a/401-unauthorized-error-on-cap-application-with-mocked-authentication/qaq-p/13599335) (about Feb 2024).
- No npm package does this. The Service Browser ([Oct 2026](https://cap.cloud.sap/docs/releases/2026/oct26), Beta) lists mocked *services*, not users.

**Usage**

```jsonc
// package.json: zero config; users come from cds.requires.auth.users
{ "devDependencies": { "cds-dev-users": "^1" } }
```

```text
http://localhost:4004/-/users    → pick alice / bob / admin (shows roles + attributes)
Fiori / UI5 apps                 → floating badge "alice · switch"
http://localhost:4004/-/logout   → forget the user; the next request asks again
```

**Mechanism.**
- A middleware registered *before* CAP's auth middleware translates a `cds-dev-user` cookie into the `Authorization` header, so the browser's Basic-auth cache no longer decides who you are.
- It activates only when `auth.kind` is `mocked` or `basic` **and** the production profile is off. Otherwise it stays off (fail closed).

**Who and how many.**
- Who: every CAP developer who tests roles locally, which is most projects using `@requires` or `@restrict`.
- Proxy: `@sap/cds-dk` gets 137k/week. Dev-loop plugins like `cds-launchpad-plugin` reach 3.8k/week and are growing.

**Effort and risks.** About 1 weekend, plus 1 more for the badge in UI5 apps served by `cds-plugin-ui5` or the launchpad plugin. Risks:
- **SAP adds a user picker to the Service Browser (high).**
- The plugin must never activate in production. That needs a security review and tests for every profile.
- Proxied URLs in SAP Business Application Studio.

**Download potential: medium-high, 200–1,500/week** if it becomes a default devDependency. Near zero if SAP ships the feature.

**Candid take.** Ship fast and keep it tiny. Say openly that it fills a gap until SAP covers it. Low maintenance, lots of goodwill.

### 4.3 `cds-deep-copy`: "Copy" for draft-enabled entities (#3)

**One-liner.** `@copy` generates a bound action that:
- deep-copies an instance and its compositions into a **new draft**;
- resets keys and managed fields;
- lets Fiori Elements navigate to the copy.

**Problem.**
- Users expect "Copy" or "Create with reference", and RAP offers factory actions.
- In CAP you hand-write all of it: the deep read; resetting keys, managed fields and number-range fields; compositions of compositions.
- The result is usually inserted straight into the active table. Users then can't change keys in a draft, and draft validation is skipped.

**Evidence (strong, one thread, plus a docs gap)**
- [COPY Feature in SAP Fiori Element List Report App](https://community.sap.com/t5/technology-q-a/copy-feature-in-sap-fiori-element-list-report-app/qaq-p/12352639) was still active in Jul 2026. A reply explains that the hand-written copy action "commits to the database immediately", so key fields "cannot be modified within Fiori Elements".
- Capire's [Fiori guide](https://cap.cloud.sap/docs/guides/uis/fiori) has **0 hits** for *copy*, *factory* or *NewAction* (checked 2026-11-28).
- The Attachments plugin gained a `copy()` API in [Apr 2026](https://cap.cloud.sap/docs/releases/2026/apr26), so attachment compositions can be copied natively.

**Usage**

```cds
annotate TravelService.Travels with @copy: {
  exclude : [ status, approvedBy ],   // reset to defaults in the copy
  label   : '{i18n>CopyTravel}'
};
// → bound action Travels.copy() returns a NEW DRAFT; Fiori Elements opens it in edit mode.
//   Keys and managed fields are regenerated; @numberRange fields are cleared and re-assigned on save.
```

**Who and how many.**
- Who: Fiori Elements V4 draft apps on CAP.
- Proxy: official Fiori-centric plugins reach 8–9k/week.

**Effort and risks.** About 2–3 weekends. Risks:
- Creating drafts programmatically. Lean-draft APIs changed across cds 8–10:
  - "Simplified API of DraftService" ([Jul 2025](https://cap.cloud.sap/docs/releases/2025/jul25));
  - direct CRUD on draft-enabled entities ([Dec 2025](https://cap.cloud.sap/docs/releases/2025/dec25));
  - delta save mode for drafts ([Oct 2026](https://cap.cloud.sap/docs/releases/2026/oct26)).
- Fiori Elements navigation to the returned draft.
- `texts` compositions (localized data).
- Associations that must keep pointing at the originals.
- Attachments.
- Native risk is medium, because SAP iterates on drafts every release.

**Download potential: medium, 100–500/week.**

**Candid take.** A strong portfolio piece that pairs with 4.1: copies get fresh numbers. Find two or three more demand threads first (§9).

### 4.4 `cds-soft-delete`: logical deletion with one annotation

**One-liner.**
- `DELETE` becomes "mark as deleted" (`deletedAt`, `deletedBy`).
- Reads hide deleted rows.
- A `restore` action brings rows back, and admins can see the recycle bin.

**Problem.** Many business objects must not be physically deleted, because of references, audit or undo requirements. Hand-rolled versions break on compositions, unique constraints and associations.

**Evidence: unverified.** Demand was not checked (§9). The gap looks open: "soft delete" has 0 hits in the cds 9/10 release notes, and no such package appeared in the 256-package CAP npm scan.

**Usage**

```cds
annotate AdminService.Products with @softDelete;
// adds deletedAt/deletedBy; DELETE → UPDATE; READ adds "deletedAt is null";
// bound action Products.restore(); @softDelete.bin: 'admin' exposes deleted rows to admins
```

**Who:** broad; any CAP app. **Effort:** 1–2 weekends.

**Risks:**
- cascading through compositions;
- unique constraints on deleted rows;
- associations pointing at deleted rows;
- drafts;
- interplay with change-tracking and audit logging;
- choosing between filtering in projections (robust) and filtering in handlers (leaky).

**Download potential:** medium, 100–400/week, if validated.

**Candid take.** The edge cases make this a support sink unless v1 states exactly what is and isn't handled.

### 4.5 `cds-enum-valuehelp`: dropdowns and translated texts for CDS enums

**One-liner.** One annotation turns a CDS enum into a Fiori Elements dropdown with translated labels. It generates the code-list entity, its texts, and the `@Common.ValueList` annotations.

**Problem.** Enums are the natural model for status fields. But Fiori Elements needs code-list entities plus value-list annotations to show labeled dropdowns, so teams duplicate enum values as code lists by hand.

**Evidence: unverified.**
- Capire's Fiori guide has 0 hits for "enum" or "ValueListWithFixedValues", which is inconclusive.
- SAP is actively improving enums: enums in annotation expressions (Dec 2025) and extending derived enums (Apr 2026). **Native risk is high.**

**Usage**

```cds
type TravelStatus : String(1) enum { Open = 'O'; Accepted = 'A'; Canceled = 'X'; }
annotate Travels:status with @enum.valueHelp;   // labels from i18n: TravelStatus_Open, …
```

**Who:** Fiori Elements apps. **Effort:** 1–2 weekends.

**Risks:**
- SAP ships it natively.
- The generated entities change the deployed schema.
- i18n key conventions.

**Download potential:** low-medium, 50–300/week.

**Candid take.** Read the current capire code-list and value-help docs before writing a line.

### 4.6 `cds-user-names`: names instead of IDs in `createdBy` and `modifiedBy`

**One-liner.**
- Copies given and family names from the JWT into a small user cache.
- Annotates `createdBy` and `modifiedBy` with `@Common.Text`, so Fiori shows "Jane Doe" instead of `jane.doe@corp.com` or a technical ID.

**Evidence: unverified.** No such package exists in the CAP npm scan.

**Usage**

```cds
annotate my.Orders with @userNames;   // createdBy/modifiedBy show names; value help on users
```

**Who:** Fiori apps with `managed` entities. **Effort:** 1 weekend.

**Risks:**
- **Personal data.** A cache of names needs `@PersonalData` annotations, a retention policy, and a story for `@cap-js/data-privacy` and audit logging.
- IAS and XSUAA token claims differ.
- Users who never log in again keep stale names.

**Download potential:** low-medium, 50–300/week.

**Candid take.** Useful, but only credible if v1 includes the privacy story.

### 4.7 `cds-field-guard`: enforce field rules on the server, not only in Fiori

**One-liner.** Enforces `@readonly: (expr)`, `@Common.FieldControl` and per-role field rules in the service layer. API clients (and AI agents via MCP) then can't write what the UI hides or locks.

**Problem.**
- Expression-valued annotations (GA [Aug 2025](https://cap.cloud.sap/docs/releases/2025/aug25)) only drive the *UI*. A direct `PATCH` can still change a field that Fiori shows as read-only.
- This matters more now:
  - the MCP adapter is GA ([Sep 2026](https://cap.cloud.sap/docs/releases/2026/sep26));
  - active data is directly addressable through "Bypass Drafts by Default" ([Jun 2026](https://cap.cloud.sap/docs/releases/2026/jun26)).

**Evidence: unverified.**
- I couldn't confirm from the capire authorization page whether `@restrict` works at element level (§9).
- SAP's Aug 2025 release notes say expressions in "further CAP annotations" are "to be expected", which is roadmap risk.

**Usage**

```cds
annotate Travels with {
  price    @readonly: (status <> #Open);              // rejected on PATCH/PUT/UPSERT unless Open
  discount @restrict.write: [{ to: 'Manager' }];
  margin   @restrict.read:  [{ to: 'Controller' }];   // masked for everyone else
}
```

**Who:** apps with role-dependent field rules, or with non-Fiori clients writing to them (APIs, MCP agents). Proxy: most apps that use `@restrict`.

**Effort:** 3–4 weekends.

**Risks:**
- **It's a security product, so bugs are vulnerabilities.**
- Draft activation, plus the `$select`, `$expand` and `$apply` request paths.
- Annotation-name collisions with SAP's own `@restrict`.

**Download potential:** low-medium, 50–300/week.

**Candid take.** High value but high liability. Build it only after validating it and confirming SAP has no near-term plan for it.

### 4.8 `cds-i18n-check`: missing, unused and duplicate i18n keys across CAP and UI5

**One-liner.** A CI-friendly CLI that cross-checks `{i18n>key}` usage in CDS files, UI5 XML views and `manifest.json` against every language bundle (`.properties` or `.csv`).

**Evidence (weak)**, from the dev-tooling research thread:
- The CDS editor has a "Maintain missing translation" quick fix ([capire](https://cap.cloud.sap/docs/tools/cds-editors#translation-support)), but no cross-bundle CLI exists.
- `ui5-task-i18ncheck` (410/week) only checks XML views.
- `@sap-ux/i18n` (37,775/week) is a library, not a checker.
- The generic `i18n-ai-translate` (6,229/week) already covers machine translation of `.properties` files.
- The VS Code extension *UI5 i18n Check* has 8,595 installs but has been stale since 2020.
- No SAP Community demand threads were found.

**Usage**

```text
npx cds-i18n-check --langs de,fr,ja --fail-on missing,unused
✖ missing  de  TravelStatus_Open   srv/annotations.cds:42
✖ unused   en  oldLabel            app/travel/webapp/i18n/i18n.properties:17
```

**Who:** multilingual CAP and UI5 projects. Proxy: `ui5-task-i18ncheck` gets 410/week.

**Effort:** 1–2 weekends. **Risks:** parse CDS through the compiler API rather than regexes; UI5 binding syntax variants; false positives for keys built at runtime.

**Download potential:** low-medium, 50–300/week; running in CI gives steady downloads.

**Candid take.** A reasonable medium-sized tool, but the demand is indirect.

### 4.9 `cds-test-factory`: semantic test data and factories for `cds.test`

**One-liner.** Factory-style, faker-backed, type-aware test data for `cds.test`, for example `factory('Travels').with({…}).create({ items: 3 })`.

**Evidence (indirect, weak)**
- `cap-js-mockdata` still gets about 600–1,100 downloads/month although it has been unmaintained since 2024-04. Its [launch blog](https://community.sap.com/t5/technology-blog-posts-by-sap/introducing-a-sap-cap-node-js-plugin-to-generate-semantic-mock-data-cap-js/ba-p/13756407) has 3,250 views.
- The native `cds add data --records` covers generic data.
- The concrete open pain is [cap-js/cds-test#112](https://github.com/cap-js/cds-test/issues/112). `data.reset()` takes 3–5 s with about 11k CSV rows, and the reporter's workaround uses internal APIs.

**Usage**

```js
const { factory } = require('cds-test-factory')
const travel = await factory('TravelService.Travels').with({ status: 'O' }).create({ items: 3 })
```

**Who:** teams with large `cds.test` suites. Proxy: `@cap-js/cds-test` gets 30,674/week.

**Effort:** 2 weekends. **Risks:** overlap with native `cds add data`; keeping up with CDS type changes; faker's install size.

**Download potential:** low, 50–250/week.

**Candid take.** Likely a flop as a standalone package. Contribute the reset-speed fix to `@cap-js/cds-test` instead: the CAP team will see it, and it builds reputation.

### 4.10 `eslint-plugin-cds-extra`: the CDS lint rules SAP doesn't ship

Name availability not checked.

**One-liner.** Extra lint rules for CDS models:
- unused entities and types;
- missing `@title` labels;
- semantic keys without `@assert.unique`;
- configurable naming conventions.

**Evidence (weak)**
- An **unanswered** SAP Community question, [Adding custom linting rule for @sap/eslint-plugin-cds](https://community.sap.com/t5/technology-q-a/cap-adding-custom-linting-rule-for-sap-eslint-plugin-cds/qaq-p/13794921), has 411 views.
- `@sap/eslint-plugin-cds` (24,629/week) has 26 rules, 14 of them in the recommended set.
- `eslint-plugin-better-cap-config` (366/week) shows that a community rule pack can get adopted.
- `@sap-ux/eslint-plugin-fiori-tools` (31,347/week) adds Fiori rules quickly.

**Usage**

```js
// eslint.config.mjs: add next to your existing @sap/eslint-plugin-cds setup
import cdsExtra from 'eslint-plugin-cds-extra'
export default [
  // …existing CDS lint config
  cdsExtra.configs.recommended,   // no-unused-entities, require-title, semantic-key-unique, naming
]
```

```text
db/schema.cds:12:8   warning  Entity "Archive" is never used                 cds-extra/no-unused-entities
srv/travel.cds:30:3  warning  Semantic key "travelID" lacks @assert.unique   cds-extra/semantic-key-unique
```

**Who:** teams that already lint CDS. Proxy: `@sap/eslint-plugin-cds` gets 24,629/week.

**Effort:** 2 weekends. **Risks:** the plugin API for custom CDS rules is barely documented (hence the unanswered question); SAP may add the same rules.

**Download potential:** low-medium, 100–400/week.

**Candid take.** A blog post, "How to write custom CDS lint rules", may earn more reputation than the package. Write the post first.

### 4.11 `cds-adobe-forms`: SAP Forms Service by Adobe for CAP, with offline preview (ambitious)

**One-liner.** Declarative PDF output from Adobe Forms (XDP) templates in CAP.
- In production it calls SAP Forms Service by Adobe through a destination.
- Locally it renders offline with `xdp-pdf-render`, so you can develop without the BTP service.

**Problem.**
- Today every CAP project hand-writes the plumbing: OAuth and destination setup, base64 XML payloads, template-store calls, and mapping CDS entities to the form's XML schema.
- Without the service binding there is no local development at all.

**Evidence: gap verified, demand unverified.**
- npm searches for "adobe forms", "sap forms service adobe", "adobe document services" and "sap ads pdf" return no Node or CAP client for SAP's service.
- Two recent CAP changes make a lightweight plugin feasible:
  - CAP dropped its Cloud SDK dependency ([Apr 2026](https://cap.cloud.sap/docs/releases/2026/apr26));
  - CAP supports destinations natively ([Sep 2026](https://cap.cloud.sap/docs/releases/2026/sep26), Beta).
- Community demand was not verified (§9).

**Usage**

```cds
service InvoiceService {
  entity Invoices as projection on my.Invoices actions {
    @form: { template: 'Invoice/InvoiceForm' }      // data = deep read of the instance as XML
    function pdf() returns LargeBinary @Core.MediaType: 'application/pdf';
  };
}
```

```jsonc
"cds": { "requires": { "adobe-forms": {
  "[production]":  { "kind": "forms-service", "credentials": { "destination": "ADS" } },
  "[development]": { "kind": "local", "templates": "forms/" }      // offline via xdp-pdf-render
}}}
```

**Who:** SAP customers moving Adobe Forms output from ABAP to BTP and CAP; a small but high-value audience. **Effort:** 4–6 weekends.

**Risks:**
- service entitlement and licensing;
- the fidelity gap between the local preview and ADS (say so explicitly);
- generating XML/XSD from CDS;
- support load from form-layout questions.

**Download potential:** low, 50–300/week. **Career value: high.** It showcases unique expertise and attracts consulting work.

**Candid take.** Do it for positioning, not downloads. Validate demand first (§9).

### 4.12 `xdp-pdf-render`: open-source XDP → PDF rendering (this repo; ambitious, beyond SAP)

**One-liner.** Render Adobe XFA/XDP templates plus XML data to PDF in pure Node.js, with no Adobe server.

**Evidence (moderate, mostly old).** XFA questions draw steady traffic but rarely get answered:

| Stack Overflow question | Year | Views | Accepted answer |
|---|---|---:|---|
| [PDF XFA File convert to "normal" PDF file](https://stackoverflow.com/questions/21482083/pdf-xfa-file-convert-to-normal-pdf-file) | 2014 | 13,083 | none |
| [Convert Livecycle dynamic fillable PDF to static fillable PDF](https://stackoverflow.com/questions/35008763/convert-livecycle-dynamic-fillable-pdf-to-static-fillable-pdf-not-to-flattened) | 2016 | 18,203 | none |

- The only JS XFA renderer is the young web renderer [`@quorbe/xfa.js`](https://www.npmjs.com/package/@quorbe/xfa.js) (v0.4.1, 32/week).
- Other XFA packages on npm get 17–138/week.

**Status.**
- About 22.9k lines of TypeScript and 77 test files.
- [ARCHITECTURE-EVALUATION.md](../../../ARCHITECTURE-EVALUATION.md) is explicit that the output is "not byte- or layout-identical" to Adobe's.
- **npm name:** a canary was published 2026-06-14 and unpublished 2026-11-05, so the name currently has no versions. Re-publish a 0.x preview soon so you don't risk losing it.

**Usage**

```text
xdp-pdf render --xdp invoice.xdp --xsd invoice.xsd --data invoice.xml --output invoice.pdf
```

**Who:** Adobe Forms teams that need local or CI rendering, ADS migration projects, and developers stuck with XFA documents. A small audience.

**Effort:** ongoing.

**Risks:**
- **Fidelity expectations.** Position it as a dev/test/CI preview and migration aid, not as an "ADS replacement".
- **Fonts.** Ship only DejaVu, never Adobe fonts.
- **Scripting.** FormCalc and JavaScript in forms are unsupported.

**Download potential:** low-medium, 50–500/week. **Career value: very high.**

### 4.13 `pdf-lib-font-fallback`: mixed-script text for pdf-lib (beyond SAP)

**One-liner.** Draw text that mixes Latin, CJK, Arabic and symbols with `pdf-lib`.
- It splits text into runs and gives each glyph the first embedded font that has it.
- It measures widths correctly, so text can be wrapped.

**Problem.**
- `pdf-lib` gets 32.9M downloads/week and has had no release since 2021-11-06.
- With its standard fonts it throws "WinAnsi cannot encode". It also has no fallback between embedded fonts.
- So any string mixing scripts has to be split into runs by hand.

**Evidence (moderate)**
- [pdf-lib#1152](https://github.com/Hopding/pdf-lib/issues/1152) "WinAnsi cannot encode with some non-latin text dropdown value" has been open since 2022-01, with 22 reactions.
- [#1759](https://github.com/Hopding/pdf-lib/issues/1759) (Sep 2025) and [#1570](https://github.com/Hopding/pdf-lib/issues/1570) are also still open; 13 issues match in total.
- The maintained fork, `@cantoo/pdf-lib`, gets 4.48M/week.
- **Not yet checked:** whether an npm package already solves this (§9).

**Head start.** This repo already has font fallback chains, including CJK, in [font-sequences.ts](../../../src/adobe/font-sequences.ts) and [font-substitution.ts](../../../src/rendering/font-substitution.ts). Splitting text into per-glyph runs would be new work.

**Usage**

```js
import { PDFDocument } from 'pdf-lib'
import fontkit from '@pdf-lib/fontkit'
import { createFallbackFont } from 'pdf-lib-font-fallback'

const doc = await PDFDocument.create(); doc.registerFontkit(fontkit)
const font = await createFallbackFont(doc, [notoSans, notoSansJP, notoSansArabic])
font.drawText(page, 'Invoice 請求書 فاتورة №42', { x: 50, y: 700, size: 12 })
font.widthOfTextAtSize('Invoice 請求書', 12)   // for wrapping
```

**Who:** pdf-lib users generating multilingual documents such as invoices, tickets and certificates. Proxy: `pdf-lib` plus its fork get about 37M downloads/week.

**Effort:** 1–2 weekends.

**Risks:**
- Right-to-left text and complex shaping (Arabic, Indic scripts) need a shaper such as harfbuzzjs. v1 can state left-to-right only.
- Font subsetting size.
- An existing package may already cover this.

**Download potential:** medium-high, but uncertain. The audience is huge; being found is the problem. Answer the open issues with working snippets.

**Candid take.** Your best bet outside SAP, and it spreads your audience beyond SAP's roadmap.

### 4.14 `xfa-tools`: inspect, extract, fill and strip XFA in PDFs (beyond SAP)

**One-liner.** A CLI and library that:
- detects XFA in a PDF;
- lists form fields;
- extracts or injects the `datasets` XML;
- strips XFA, leaving an AcroForm fallback.

**Evidence (moderate, old)**
- [Extract xdp or xfa from PDF](https://stackoverflow.com/questions/18587878/extract-xdp-or-xfa-from-pdf): 8,195 views, no accepted answer.
- [How to get a list of the fields in an XFA form?](https://stackoverflow.com/questions/14864669/how-to-get-a-list-of-the-fields-in-an-xfa-form): 7,227 views, no accepted answer.
- [How to use pdf.js lib to fill xfa pdf forms?](https://stackoverflow.com/questions/76895019/how-to-use-pdf-js-lib-to-fill-xfa-pdf-forms) (2023): 2,732 views, no accepted answer.
- Existing packages are new and tiny:
  - `@patrickdk77/xfa-flatten`: 97/week, created 2026-11-19;
  - `pdf-xfa-clean`: 22/week;
  - `formcalc`: 17/week.

**Usage**

```text
npx xfa-tools info form.pdf               # XFA? static or dynamic? fields
npx xfa-tools extract form.pdf -o data.xml
npx xfa-tools fill form.pdf data.xml -o filled.pdf
npx xfa-tools strip form.pdf -o acroform-only.pdf
```

**Who:** developers handling government or enterprise XFA forms. A small audience: existing XFA packages get 17–138/week.

**Effort:** 1–2 weekends. **Risks:** static versus dynamic XFA variants; filling signed PDFs breaks their signatures; editing Reader-extended PDFs without incremental saves invalidates their usage rights.

**Download potential:** low, 20–150/week.

**Candid take.** Likely a flop as a standalone package. Ship these as `xdp-pdf` subcommands instead: they share the XFA parser and feed the renderer's audience.

---

## 5. Ranking

| Criterion | 4.1 number-range | 4.2 dev-users | 4.3 deep-copy | 4.13 font-fallback | 4.11 adobe-forms |
|---|---|---|---|---|---|
| Demand evidence | **High**: incumbent installs + issues | Medium: fresh, small | Medium: one thread | Medium: issues | Unverified |
| Gap | **High** | **High** | High | Unknown | **High** |
| Reach | High | **Very high** | Medium-high | **Huge** | Low |
| Effort | Medium | **Low** | Medium | Low | High |
| Risk SAP ships it | Low | **High** | Medium | n/a | Low |
| Your moat/fit | Medium | Low | Medium | High | **Very high** |

**Top 3**
1. **`cds-number-range`.**
   - It's the only idea where people already install an imperfect solution (~840/month), and the incumbent's open issues spell out the spec for a better one.
   - It's a runtime dependency with low risk of SAP shipping it, and it fits the one-annotation pattern.
   - Getting concurrency and multitenancy right is both a moat and a great blog story.
2. **`cds-dev-users`.** Verified pain, near-universal reach, a weekend of work. It ranks second only because SAP is actively building the dev index page (Service Browser), so its lifetime may be short.
3. **`cds-deep-copy`.** Verified pain plus a documentation gap, and natural synergy with #1. It still needs more demand validation and careful draft engineering.

**Honorable mention:** `pdf-lib-font-fallback`. Run the one-hour check for existing solutions (§9). If nothing comparable exists, it moves up to #3.

**Build order**

| Weeks | Work |
|---|---|
| 1–4 | `cds-number-range` 1.0 |
| 5 | `cds-dev-users` |
| 6–8 | `cds-deep-copy` |
| Then | `pdf-lib-font-fallback` or `cds-adobe-forms`, depending on the §9 results |
| In parallel | `xdp-pdf-render` as the career track |

---

## 6. #1 deep dive: `cds-number-range`

### 6.1 Scope

**v1 includes**
- `@numberRange` on Integer and String elements.
- Patterns with date tokens and zero-padded sequences.
- Scoped counters, including per-parent item positions.
- Yearly, monthly and daily reset.
- Gapless (default) and fast modes.
- Drafts (numbers assigned on save), deep inserts and bulk inserts.
- Multitenancy.
- SQLite, PostgreSQL and SAP HANA via the `@cap-js/*` database services.
- A programmatic `next()` API.
- Migration from existing data (`initFromExisting`).

**Later, only if users ask**
- Fiscal-year variants.
- HANA native sequences.
- An admin service or UI for counters.
- External number intervals.
- Keys as targets.
- CAP Java.

### 6.2 Developer experience

```cds
@numberRange                                   // Integer: 1, 2, 3 …
@numberRange: 'PO-{seq:8}'                     // shorthand: the string is the pattern
@numberRange: { pattern: 'INV-{YYYY}-{seq:6}', scope: [companyCode], mode: 'gapless' }
```

| Option | Default | Meaning |
|---|---|---|
| `pattern` | Integer: none · String: `'{seq}'` | Output format; text outside `{…}` is literal |
| `scope` | `[]` | Elements whose values partition the counter, e.g. company code, or the parent association for item positions (associations resolve to their foreign keys) |
| `reset` | Derived from the pattern's date tokens (`{YYYY}` → yearly) | `never` · `yearly` · `monthly` · `daily` |
| `start` / `step` | `1` / `1` | First value per counter and period; increment |
| `mode` | `gapless` | `gapless`: allocate inside the business transaction; a rollback returns the number, and writers to the same counter serialize. `fast`: allocate in a separate short transaction; higher throughput, but rollbacks leave gaps |
| `assignOn` | `save` | For draft-enabled entities. `save`: assign at activation, so discarded drafts burn nothing. `draft`: assign at draft creation, so the number is visible while editing, but gaps are possible |
| `overflow` | `error` | When the sequence outgrows `{seq:N}`: `error` or `grow` |
| `initFromExisting` | `false` | On first use, continue after the highest existing value (migrating from hand-written logic or the incumbent) |

| Token | Example | Notes |
|---|---|---|
| `{seq}`, `{seq:6}` | `42`, `000042` | Sequence, optionally zero-padded |
| `{YYYY}` `{YY}` `{MM}` `{DD}` | `2026` `26` `11` `28` | From the request timestamp (`cds.context.timestamp`). UTC unless `cds.requires['number-range'].timezone` is set |
| `{<element>}` | `{companyCode}` → `1000` | The element must also be listed in `scope` |

**Behavior rules**
- Annotated elements are marked `@readonly` at model load. Clients can't spoof numbers, and Fiori renders them read-only.
- A number is assigned once. UPDATEs never change it, even if a scope element changes later.
- Configuration errors fail fast at server start with a clear message. These include:
  - an invalid pattern;
  - an unknown scope element;
  - an `{<element>}` token whose element is not in `scope`;
  - a `pattern` on an Integer element (use `start` and `step` instead);
  - a String element too short for the pattern.

### 6.3 Architecture

The plugin follows the functional-core / thin-adapter style of this repo's [sap-cap-sicp-architecture](../../../.agents/skills/sap-cap-sicp-architecture/) skill. Everything except allocation and the CAP glue is pure and unit-testable without CAP.

| Unit | Kind | Responsibility |
|---|---|---|
| `lib/rules.js` | pure | CSN → number-range rules (entity, element, options, composition paths); startup validation |
| `lib/pattern.js` | pure | `compile(pattern)`, `format(compiled, { seq, date, row })`, and `parse(compiled, value) → seq` for `initFromExisting` |
| `lib/period.js` | pure | `periodKey(date, reset, tz)` → `'2026'`, `'2026-11'` or `''` |
| `lib/plan.js` | pure | Walks `req.data` (root, compositions, arrays) and returns targets grouped by counter key `{ range, scope, period }`, sorted |
| `lib/allocate.js` | DB | `ensureCounter()`, `allocate(tx, key, count, step)` |
| `cds-plugin.js` | CAP glue | Adds `@readonly` in `cds.on('loaded')`; registers handlers in `cds.on('served')`; exports `next()` |
| `index.cds` | model | `numberrange.Counters`, contributed through the plugin's `package.json` (`cds.requires`) |

```text
model load ─► rules.js: validate annotations, add @readonly
request    ─► before CREATE (root entity)
                 ─► plan.js:     targets grouped by counter key, sorted
                 ─► allocate.js: one UPDATE … += count·step per key (takes the row lock)
                 ─► pattern.js:  format each number ─► write into req.data
```

```cds
namespace numberrange;   // not "cds.": that namespace is reserved for CAP
entity Counters {
  key range  : String(255);   // 'my.Invoices.invoiceNo'
  key scope  : String(255);   // 'companyCode=1000' or ''
  key period : String(10);    // '2026', '2026-11' or ''
  value      : Integer64 not null default 0;
}
```

### 6.4 Allocation and concurrency

```js
// gapless: tx = the request's transaction · fast: tx = a new short root transaction
async function allocate (tx, key, count, step) {
  await ensureCounter(key)   // own short transaction; idempotent (see below)
  await tx.run(UPDATE(Counters).where(key).with({ value: { '+=': count * step } }))  // takes the row lock
  const { value } = await tx.run(SELECT.one.from(Counters).columns('value').where(key))
  return Array.from({ length: count }, (_, i) => value - (count - 1 - i) * step)
}
```

- **Increment first, read second.**
  - `UPDATE … += n` takes a row lock that is held until commit.
  - So concurrent allocations for the same counter run one after another, and no two transactions can see the same value.
  - The incumbent's "select, then update" ([#4](https://github.com/abdulbasitg/cds-numberrange-plugin/issues/4)) lacks this property.
- **Create counter rows outside the business transaction.**
  - `ensureCounter()` inserts the row in its own short transaction and ignores unique-constraint violations.
  - On PostgreSQL a failed statement aborts the whole surrounding transaction, so this insert must never run inside the business transaction.
- **Lock ordering.** One request may need several counters, e.g. an invoice number plus item positions. Keys are sorted before allocation, so two requests can't deadlock.
- **Blocks for bulk inserts.** N rows for the same counter cost one `UPDATE … += N·step`.
- **SQLite caveat.** SQLite serializes all writers, so concurrency tests always pass there. Real concurrency tests must run on PostgreSQL (§6.8) and be verified on HANA.
- **Throughput trade-off (document it in the README).** Gapless mode serializes writers per counter for the length of the business transaction. Use `fast` for high-volume ingestion.

### 6.5 Drafts, deep and bulk inserts, multitenancy

- **Drafts.**
  - `assignOn: 'save'` (default) assigns numbers when a draft is activated, so discarded drafts don't burn numbers.
  - `assignOn: 'draft'` assigns at `NEW`; the README documents that gaps are possible.
- **Direct writes to active data** (`IsActiveEntity=true`, cds 10, [Jun 2026](https://cap.cloud.sap/docs/releases/2026/jun26)) take the same CREATE path.
- **Deep inserts.** Handlers are registered on root entities only. `plan.js` walks the composition data in `req.data`, because custom handlers on child entities are not expected to fire for deep inserts (the spike verifies this).
- **Bulk inserts.** `INSERT.entries([...])` and OData `$batch` changesets are handled per request, with one block allocation per counter.
- **Multitenancy.**
  - `Counters` is part of the app model, so it is deployed into every tenant's database container.
  - All counter work is lazy and per request in the tenant's context; nothing touches the database at startup.
  - So tenants are isolated by construction.
- **Uniqueness backstop.** The README recommends `@assert.unique` on the number plus its scope elements, so the database still guarantees uniqueness if something bypasses the plugin.

### 6.6 Error handling

| Situation | Behavior |
|---|---|
| Invalid annotation (pattern, scope, length) | Server start fails, naming entity and element, with a fix hint |
| Lock timeout or retries exhausted | `503 NUMBER_RANGE_BUSY` (retryable) |
| Sequence outgrows `{seq:N}` with `overflow: 'error'` | `409 NUMBER_RANGE_EXHAUSTED` |
| Client sends a value for a numbered element | Treated like any `@readonly` element (confirmed in the spike) |
| `next()` called with an unknown range id | `Error` listing the known ranges |

All messages come from i18n bundles (`messages.properties`), so apps can translate them, consistent with CAP's error handling.

### 6.7 Day-1 spike: verify CAP behavior before coding

Build a throwaway `cds.test` app and confirm the following on cds 9 **and** 10. Each answer becomes a regression test.

1. Which events fire on draft activation in lean draft: `CREATE`/`UPDATE` on the active entity, or `SAVE`?
2. Do `before('CREATE', Child)` handlers fire for deep inserts? Expected: no, hence the composition walk.
3. Does a value set by a `before` handler on a `@readonly` element get persisted? Are client-provided values stripped first?
4. How does a handler open a separate root transaction, for `fast` mode and `ensureCounter`? Try `cds.tx({ tenant })` and `cds.spawn`.
5. Does `UPDATE(...).with({ value: { '+=': n } })` produce a single atomic statement on SQLite, PostgreSQL and HANA?
6. Is a model contributed through the plugin's `cds.requires` included in tenant deployments by the multitenancy sidecar (`@sap/cds-mtxs`)? Likely yes: `@cap-js/change-tracking` uses the same mechanism.
7. Do creates with `IsActiveEntity=true` go through `CREATE` on the active entity?

### 6.8 Testing with `cds.test`

| Layer | Runner | What |
|---|---|---|
| Unit (pure) | Vitest | Pattern compile/format/parse; period keys (time zones, year boundary); scope keys; plan grouping and sorting; rule validation |
| Integration | `@cap-js/cds-test` + Vitest, SQLite in-memory | See the case list below |
| Concurrency | Same suite on PostgreSQL (CI service container) | 50 parallel POSTs must yield 50 unique, contiguous numbers. A "naive max+1" control test shows duplicates; it doubles as blog material |
| Multitenancy | `cds.test` with `cds.requires.multitenancy: true` and two subscribed tenants | Counters are isolated per tenant. If this is too heavy for every PR, run it nightly |
| SAP HANA | Manual pre-release checklist on a HANA Cloud instance (free tier or trial) | Smoke tests plus the concurrency script |

Integration cases run against a sample app in `test/app`:
- single create;
- deep insert (header number plus item positions);
- bulk insert;
- draft NEW → PATCH → activate assigns exactly once;
- discarding a draft burns no number;
- edit and save keeps the number;
- a client-sent value never overrides the assigned number;
- period rollover (with an injected clock);
- scope isolation;
- `initFromExisting`;
- the `next()` API.

**Why Vitest:** CAP announced it is "Going for Vitest & ESM" ([Jun 2026](https://cap.cloud.sap/docs/releases/2026/jun26)), and cds-test 1.0 features Vitest ([Apr 2026](https://cap.cloud.sap/docs/releases/2026/apr26)).

### 6.9 CI, releases, versioning

- **`ci.yml`** runs on pull requests and pushes:
  - lint (ESLint + `@sap/eslint-plugin-cds`) and unit tests;
  - an integration matrix of Node 20/22/24 × `@sap/cds` 9/10, excluding Node 20 with cds 10, which requires Node 22;
  - a PostgreSQL job.
- **`nightly.yml`** runs the suite against `@sap/cds@latest`, to catch CAP changes before users do.
- **`release.yml`:**
  - release-please, which this repo already uses (`release-please-config.json`), turns Conventional Commits into a release PR with a CHANGELOG, then a tag;
  - `npm publish --provenance` through npm trusted publishing (GitHub OIDC, no long-lived npm token).
- **Versioning:**
  - SemVer.
  - `0.x` while design partners test; `1.0.0` at public launch, once the concurrency and multitenancy tests pass.
  - Breaking changes only in majors, with deprecations announced one minor release ahead.
- **Support policy:** the current and previous CAP major. `peerDependencies: { "@sap/cds": ">=9" }`, zero runtime dependencies.

### 6.10 Milestones

Weeks assume part-time work, about one weekend each.

| Week | Deliverable |
|---|---|
| 1 | Spike (§6.7) done; pure core (`pattern`, `period`, `plan`, `rules`) with unit tests |
| 2 | Allocation and handlers (root, deep, bulk, drafts); SQLite integration suite; PostgreSQL concurrency job passing |
| 3 | Multitenancy test, `initFromExisting`, `next()`, README and migration guide; `0.x` to 3–5 design partners |
| 4 | HANA verification, partner feedback fixed; `1.0.0`, blog post, listings |

**Definition of done for 1.0:**
- every §6.8 layer passes on cds 9 and 10;
- the README explains the race condition and includes a migration guide;
- at least one design partner runs the plugin on HANA.

### 6.11 Launch plan

**README structure**
1. Name, one-liner, badges: version, weekly downloads, CI, provenance, license, "tested with @sap/cds 9 & 10".
2. A 10-second example: CDS on the left, resulting numbers on the right.
3. Why: UUID keys versus business numbers, and why `max()+1` breaks under load.
4. Features: concurrency-safe, gapless or fast, patterns, scoped and periodic counters, drafts, deep and bulk inserts, multitenancy.
5. Install: `npm add cds-number-range` (zero config).
6. Annotation and token reference (the tables in §6.2).
7. Drafts and Fiori Elements tips (`assignOn`, `@Common.SemanticKey`).
8. Database and multitenancy support matrix.
9. Programmatic API.
10. FAQ: gaps and legal requirements, HANA sequences, performance, fiscal years.
11. Comparison with alternatives (hand-written handler, HANA sequence, `cds-numberrange-plugin`), factual and polite.
12. Migration guide.
13. Compatibility and support policy, contributing, license, and a footer linking your other CAP plugins.

**npm keywords:** `cds-plugin`, `cds`, `cap`, `sap-cap`, `sap`, `sap-btp`, `fiori`, `fiori-elements`, `draft`, `number-range`, `sequence`, `auto-increment`, `document-number`, `readable-id`, `multitenancy`.

**GitHub topics:** `sap-cap`, `cds-plugin`, `sap-btp`, `sap-fiori`, `nodejs`. Add a social-preview image showing before and after.

**SAP Community blog post** (Technology Blog Posts by Members). Working title: *"Gap-free invoice numbers in CAP: why max()+1 breaks under load, and a one-annotation fix"*. Outline:
1. The business need.
2. The naive handler, plus a 20-line script that produces duplicate numbers with parallel requests (show the output).
3. Row-locked counters, gapless versus fast, and drafts.
4. Multitenancy.
5. The plugin in three lines, with a Fiori Elements GIF.
6. Limits and roadmap.
7. A request for feedback through GitHub issues.

Posts that teach get shared; product announcements don't.

**Where to announce**
- **[bestofcapjs.org](https://bestofcapjs.org/):** capire's [plugins page](https://cap.cloud.sap/docs/plugins/) points there for "a broader collection of plugins". Submit a listing on launch day.
- **SAP Community Q&A:** answer existing auto-increment and number-range questions with a complete answer (explain the pattern itself) and mention the plugin as one option. No drive-by links.
- **LinkedIn:** SAP developers discuss CAP there; the incumbent's race-condition bug was reported from a LinkedIn comment ([#4](https://github.com/abdulbasitg/cds-numberrange-plugin/issues/4)). Post the duplicate-number demo with the GIF.
- **Talks:** SAP Inside Track, Stammtisch or CodeJam-style meetups, and SAP's annual Devtoberfest (its call for sessions runs before October).
- **The incumbent's maintainer:** send a courteous note with your migration guide and offer to cross-link. In a small community, credibility matters.
- **Later: the `cap-js-community` GitHub org.** Capire's plugin page points readers there. Once the plugin has users, consider proposing it. The trade-off is reach and trust from an SAP-adjacent home versus personal branding and control.

**Early users and feedback**
- 3–5 design partners from your consulting network before 1.0, including at least one on HANA and one multitenant app.
- GitHub Discussions for Q&A.
- Issue templates that ask for a `cds init` reproduction.
- "Good first issue" labels.
- A first response to every issue within 48 hours.
- Ask adopters for a "Used by" mention or a quote, and collect them in the README.

**Targets** (relative to the incumbent's ~200/week)

| After launch | Weekly downloads | Other signals |
|---|---|---|
| 1 month | 50 | First issue from a stranger |
| 3 months | 150 | |
| 6 months | ≥ 250, overtaking the incumbent | |
| 12 months | 500 | Mentions in other people's blog posts |

---

## 7. Growing a family of packages

1. **Aim to be installed by default.** Dev-loop and infrastructure plugins reach 1k–23k/week; annotation plugins sit at about 150–250/week. Prefer ideas that every project of a kind needs, like numbering or user switching, over clever niches.
2. **Use one naming pattern.**
   - Unscoped `cds-<capability>` mirrors the most-downloaded community plugins: `cds-plugin-ui5`, `cds-swagger-ui-express`, `cds-launchpad-plugin`, `cds-caching`.
   - Avoid names like `cap-js-*` or `@cap-js*` that suggest SAP ownership.
   - Keep the repo name and package name identical. This repo is `xdp-pdf-renderer`, but its package is `xdp-pdf-render`.
3. **Treat metadata as marketing.** The npm description, the `cds-plugin` keyword and the README's first screen decide search ranking and first impressions. For example, one reference package (`@neoimpulse/cap-js-mcp`) carries a copy-pasted description ("trim string attributes").
4. **Cross-link deliberately.** Use one README template, a family footer, and "works well with" sections where they're true (number-range ↔ deep-copy ↔ soft-delete). Co-installation is real: r = 0.94–0.99 in the reference set.
5. **Skip the meta-package; ship a template.** A "starter" meta-package inflates download numbers without creating users. CAP discovers plugins from the app's own dependencies, so a meta-package would have to load its children explicitly (verify this before relying on it). Better: a GitHub template or demo app that already uses the family.
6. **Keep one demo repo.** A Fiori Elements CAP app that uses every plugin, deploys to a BTP trial, and has one GIF per plugin. Reuse it in blogs, talks and READMEs.
7. **Use a monorepo with per-package releases.** npm workspaces plus release-please manifest mode, which you already know, give you shared CI and tooling with independent versions and changelogs.
8. **Keep changelog discipline.**
   - Conventional Commits.
   - Every release says "tested with @sap/cds X.Y".
   - Nightly CI against the latest cds.
   - A compatibility release within a week of each CAP major (they ship around May or June).
9. **Respond fast and in public.** First response within 48 hours, a public roadmap in the README, and every fix announced on the issue it closes.
10. **Retire packages gracefully.** When SAP ships a feature natively (likely for `cds-dev-users`, possibly `cds-enum-valuehelp`), publish a migration note and deprecate. It builds trust for the rest of the family.
11. **Show trust signals:**
    - zero runtime dependencies (peer `@sap/cds` only);
    - npm provenance and 2FA;
    - a SECURITY.md;
    - an MIT or Apache-2.0 license;
    - no telemetry.
12. **Publish on a schedule.** One "CAP pain point" blog post per package, one LinkedIn post per notable release, one talk per year. Content compounds; packages without a story don't spread.
13. **Measure adoption, not just downloads.** CI and deployments inflate counts. Also track GitHub dependents, issue authors you don't know, and mentions in other people's posts.

---

## 8. Dropped ideas (and why)

| Idea | Why dropped | Evidence |
|---|---|---|
| MCP server/plugin for CAP | SAP owns it | `@cap-js/mcp` 3,222/wk; `@cap-js/mcp-server` 51,154/wk; MCP adapter GA [Sep 2026](https://cap.cloud.sap/docs/releases/2026/sep26); `@neoimpulse/cap-js-mcp` 36/wk |
| E-mail plugin | Covered | `@cap-js/notifications` v1 e-mail templates ([Sep 2026](https://cap.cloud.sap/docs/releases/2026/sep26)); `@sap-cloud-sdk/mail-client` 2,038/wk |
| Print Service plugin | Official plugin exists; low demand | `@cap-js/print` 14/wk |
| Build Process Automation trigger | Official plugin exists | `@cap-js/process` 84/wk |
| Validation / state-machine plugins | Native | `@assert` GA ([Apr 2026](https://cap.cloud.sap/docs/releases/2026/apr26)); `@flow.status` ([Dec 2025](https://cap.cloud.sap/docs/releases/2025/dec25)) |
| Upgrade codemods | Native, short shelf life | `cds upgrade` ([Jun 2026](https://cap.cloud.sap/docs/releases/2026/jun26)). 51.6% of `@sap/cds` downloads are still below v10, but SAP owns the checks |
| ER diagrams / model docs | Native; no demand found | `cds compile --to mermaid`; CDS Graphical Modeler (20,600 installs) |
| Scheduling / cron | Native or covered | `srv.schedule()` ([May 2025](https://cap.cloud.sap/docs/releases/2025/may25)); `@cap-js-community/event-queue` 1,060/wk; `@amag-ch/cds-jobs` 55/wk |
| Pure-JS XSD validator | Covered | `xmllint-wasm` 1.38M/wk (released 2026-08); `libxmljs2` 614k/wk; top Stack Overflow question has 27,308 views |
| PII retention / purge | Official plugin covers PII | `@cap-js/data-privacy` ([Jun 2026](https://cap.cloud.sap/docs/releases/2026/jun26)); generic purge not researched |
| More string normalizers | Covered, marginal | `@neoimpulse/cap-js-trim`, `@neoimpulse/cap-js-uppercase` |

---

## 9. Validation backlog

Run these checks before building anything marked Unverified. An idea passes if it has **at least 3 independent threads or issues since 2024 with workaround-style or missing answers**, or an equivalent package with at least 50 downloads/week.

| Idea | Check (SAP Community search unless noted) | Time |
|---|---|---|
| 4.1 number-range | "CAP auto increment", "CAP number range", "CAP sequence HANA", "readable ID CAP" (also confirms the blog angle) | 30 min |
| 4.3 deep-copy | "CAP copy action draft", "Fiori elements copy CAP", "deep copy CAP" | 30 min |
| 4.4 soft-delete | "CAP soft delete", "logical deletion CAP" | 20 min |
| 4.5 enum-valuehelp | "CAP enum value help", "enum dropdown Fiori elements CAP"; read capire *Code Lists* and *Value Helps* for native generation | 30 min |
| 4.6 user-names | "CAP createdBy name", "display user name instead of email CAP" | 20 min |
| 4.7 field-guard | "CAP field level authorization", "element level restrict CAP"; read the capire `@restrict` docs | 30 min |
| 4.11 adobe-forms | "CAP Adobe Forms", "Forms Service by Adobe Node.js", "ADS REST API CAP"; check SAP-samples on GitHub | 30 min |
| 4.13 font-fallback | npm: "pdf-lib font fallback", "pdf-lib unicode"; GitHub code search for existing fallback helpers | 60 min |

---

## 10. Next steps

1. Review this spec, especially the top 3 and the dropped list.
2. Run the §9 check for 4.1 (30 minutes).
3. Create a separate repository, `cds-number-range`. Turn §6 into a step-by-step implementation plan and start with the day-1 spike.
4. Re-publish an `xdp-pdf-render` 0.x preview to hold the npm name.

---

## Appendix A: npm name availability (checked 2026-11-28)

| Names | Status |
|---|---|
| `cds-number-range`, `cds-numbering`, `cds-sequence`, `cds-readable-id`, `cds-autonumber`, `cds-doc-number` | free |
| `cds-dev-users`, `cds-mock-users`, `cds-user-switch` | free |
| `cds-deep-copy`, `cds-copy`, `cds-copy-action` | free |
| `cds-soft-delete`, `cds-softdelete` | free |
| `cds-enum-valuehelp`, `cds-enum-codelist`, `cds-enum-texts` | free |
| `cds-user-names`, `cds-display-names`, `cds-managed-names` | free |
| `cds-field-guard`, `cds-field-auth`, `cds-field-restrict`, `cds-field-control` | free |
| `cds-i18n-check`, `cds-i18n-lint`, `ui5-i18n-lint` | free |
| `cds-test-factory`, `cds-factory`, `cds-fixtures`, `cds-test-data` | free |
| `cds-adobe-forms`, `cds-forms`, `cds-forms-service`, `cds-ads`, `cds-pdf` | free |
| `pdf-lib-font-fallback`, `pdf-font-fallback` | free |
| `xfa-tools`, `xfa-data`, `xfa-fill`, `pdf-xfa` | free |
| `xdp-pdf-render` | registered, no versions (canary unpublished 2026-11-05) |
| `eslint-plugin-cds-extra` | not checked |

"Free" means the registry returned 404 at check time. Names can be claimed by anyone at any moment. Publish when a working 0.1 exists; avoid empty placeholder packages.

## Appendix B: Monthly download trends (Dec 2025 – Nov 2026)

| Package | Dec | Jan | Feb | Mar | Apr | May | Jun | Jul | Aug | Sep | Oct | Nov* |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| `cds-launchpad-plugin` | 5,334 | 4,762 | 7,528 | 9,612 | 10,292 | 7,911 | 10,306 | 19,642 | 10,233 | 10,721 | 12,581 | 15,321 |
| `cds-caching` | 708 | 991 | 1,902 | 1,892 | 1,811 | 6,397 | 1,749 | 3,159 | 2,361 | 2,803 | 2,466 | 4,480 |
| `cds-numberrange-plugin` | 543 | 630 | 1,341 | 891 | 1,337 | 1,436 | 1,117 | 1,052 | 861 | 745 | 592 | 784 |
| `cap-js-mockdata` | 1,233 | 963 | 1,104 | 1,085 | 1,050 | 1,137 | 1,024 | 1,120 | 884 | 776 | 701 | 563 |
| `@neoimpulse/cap-js-trim` | 393 | 262 | 423 | 352 | 517 | 371 | 326 | 349 | 282 | 349 | 784 | 817 |
| `@neoimpulse/cap-js-notifications` | 395 | 337 | 569 | 465 | 658 | 559 | 406 | 394 | 305 | 365 | 1,011 | 852 |

\*Nov 2026 covers 1–27 Nov.

Daily-download correlation over the last 60 days (Pearson r): the four similar-sized reference packages correlate with each other at 0.94–0.99, and with unrelated CAP packages at 0.22–0.56.
