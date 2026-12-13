# BTP developer tooling: strategy and design spec (set 2)

| | |
|---|---|
| **Date** | 2026-11-28 |
| **Status** | Draft for review (not committed) |
| **Scope** | Five diagnostic and dev-loop tools for SAP BTP / CAP / Cloud Foundry developers, the #1 pick's design, and how to launch them |
| **Companion to** | *NPM package portfolio: strategy and design spec* (set 1: `cds-number-range`, `cds-dev-users`, `cds-deep-copy`, …) |
| **Success metric** | Weekly downloads **and** adoption signals: dependents, issues from strangers, use in CI pipelines, community mentions |

---

## TL;DR

1. **Flagship: `btp-health-check`.** A CLI plus a library that explains *why* a destination call fails, not just that it fails. It covers 401/403, OAuth flows, principal propagation, Cloud Connector location IDs and missing bindings.
   - The pain is real and constant. Today's tooling is the cockpit's "Check Connection" button and Cloud SDK debug logs, and neither explains the failure.
   - It is the hardest of the five to build safely, because it handles credentials. Ship read-only and redact by default.
2. **Build first, as a weekend warm-up: `odata-contract-diff`.** It compares two `$metadata` documents and classifies each change as breaking or compatible.
   - npm search found **no package** that does this (2026-11-28). The current workaround is OData → OpenAPI (`odata-openapi`) → `oasdiff`, which loses OData semantics.
   - It is useful **beyond SAP**: any OData V2/V4 producer, including Dynamics/Dataverse and other OData APIs.
   - It's a natural CI GitHub Action, and CI runs count as downloads.
3. **Third: `cf-node-memory-guard`.** A runtime sampler plus CLI for "exit status 137" crashes on Cloud Foundry. It also works on Kubernetes and any cgroup-limited container, so the audience is broader than SAP.
4. **Reframe before building: the mock server.** `@sap-ux/fe-mockserver` (SAP Fiori tools) already mocks OData V2/V4 from metadata, and CAP mocks imported remote services in `cds watch`. The gap that's left is narrower: **emulating BTP *platform* services locally** (XSUAA tokens, the Destination service, connectivity errors). Call it `btp-local-services`.
5. **Narrow before building: the drift detector.** The Terraform provider for SAP BTP already detects drift at subaccount level for teams that use it. The gap is **CF space-level drift** (env vars, bindings, routes, memory, buildpacks, destination *contents*) for teams that don't use Terraform.
6. **Calibrate expectations.** These are dev-time tools that get installed globally or run with `npx`, so downloads will look lower than for a `dependencies` plugin with the same number of users. The exception is CI use (contract diff), which counts on every pipeline run.

---

## 1. Method, sources, caveats

**Sources**
- **npm registry search** (2026-11-28) for each idea: `odata diff`, `odata metadata compare`, `edmx diff`, `sap destination test`, `btp drift`, `cloud foundry env compare`, `sap mock server`, `cf memory`.
- The CAP release notes and kill list from the set-1 spec (§3 there), especially **"Destinations without Cloud SDK" (Sep 2026, Beta)**.
- General knowledge of SAP Fiori tools, the SAP Cloud SDK, CF and Node.js runtime behavior.

**Caveats**
- **The npm downloads API was unreachable from this session** (HTTP 000). There are no download figures in this document, and Section 8 lists the numbers to pull before deciding.
- SAP Community and GitHub issue searches were **not** run for this set. The demand evidence below is graded **Indirect** or **Unverified** unless stated otherwise. Run the Section 8 checks before you commit more than a weekend to any idea.

**Evidence grades** (same as set 1)
- **Strong**: direct, recent evidence with links.
- **Indirect**: adjacent signals, such as an absent tool, recurring workaround patterns, or an incumbent's gaps.
- **Unverified**: plausible but not evidenced in this session.

---

## 2. Existing solutions: what's already covered

| Idea | Existing solution | What it covers | Gap left |
|---|---|---|---|
| Destination Doctor | BTP cockpit **Check Connection** | Reachability of the URL from the cockpit (HTTP only, no user context) | No explanation of OAuth failures, no user-token flows, no local/CI use, no Cloud Connector diagnosis |
| | SAP Cloud SDK (`@sap-cloud-sdk/connectivity`) debug logging | Logs of destination lookup and token retrieval | Raw logs, not a diagnosis. Doesn't cover CAP's new native destination client |
| | Destination service **Find Destination** REST API | Returns the destination plus `authTokens`, each possibly with an `error` field | It's the data source, not a tool. **Build on top of it** |
| Memory analyzer | Node built-ins: `--heapsnapshot-near-heap-limit`, `v8.writeHeapSnapshot`, `--max-old-space-size` | Heap snapshots and limits | Nothing correlates with the **container** limit or with `cf events`. Native/Buffer memory is invisible to heap tools |
| | `clinic`, `memlab`, Chrome DevTools | Deep local profiling | Not designed for a production container that gets SIGKILLed |
| Mock server | **`@sap-ux/fe-mockserver`** (Fiori tools, v2.4.x, Oct 2026) | OData V2/V4 from metadata, JSON data, custom handlers | Platform services aren't covered |
| | CAP `cds import` + `cds watch` | Auto-mocks imported remote services in-process | Same as above |
| | `msw` | Generic HTTP mocking | No SAP semantics |
| OData contract diff | `odata-openapi` → `oasdiff` | Diffing via OpenAPI | Loses navigation properties, annotations, keys, V2 specifics. Awkward in CI |
| | `@sap-ux/edmx-parser` | Parses EDMX | Parser only. **Use it as a dependency** |
| Drift detector | **Terraform provider for SAP BTP** | Subaccount entitlements, service instances, role collections; drift via `terraform plan` | Only for teams that manage BTP with Terraform. No CF app env or destination-content comparison |
| | `btp` CLI, `cf` CLI | Raw data | Manual comparison |

---

## 3. Idea catalogue

| # | Package | One line | Effort | Evidence | Download potential |
|---|---|---|---|---|---|
| 3.1 | `btp-health-check` | Explains why a destination call fails | 3–5 weeks | Indirect (strong pain, common questions) | Medium |
| 3.2 | `odata-contract-diff` | Breaking-change detection for `$metadata` | 1–2 weekends | Indirect (no tool exists) | Medium–high (CI) |
| 3.3 | `cf-node-memory-guard` | Explains and prevents exit-137 kills | 2–3 weeks | Unverified | Medium (beyond SAP) |
| 3.4 | `btp-local-services` | Local XSUAA, Destination and connectivity emulator | 3–4 weeks | Unverified | Low–medium |
| 3.5 | `cf-env-drift` | Compares CF spaces and destination contents | 2–3 weeks | Unverified | Low |

---

### 3.1 `btp-health-check`: explain destination failures (#1)

**Problem.** A destination call fails, and the developer sees a 401, a 403, a 502 from the connectivity proxy, or a timeout. The cause could be in any of these places:
- the destination's auth type or properties;
- the client credentials or token URL;
- the user JWT (scopes, audience, expiry, wrong zone or tenant);
- the trust setup for principal propagation or SAML bearer;
- Cloud Connector (mapping, location ID, not connected);
- a missing `connectivity` binding;
- `sap-client`, CSRF, or the backend itself.

None of these produces a helpful error, so every team ends up debugging the same chain by hand.

**Evidence.** Indirect. Destination and connectivity errors are among the most common BTP troubleshooting topics. SAP's own tooling stops at "Check Connection". *Section 8 lists a 30-minute check to turn this into Strong evidence.*

**What it does.** It runs a chain of checks and stops at the first failing link. It prints *what* failed, *why it probably failed*, and *what to change*.

```text
$ npx btp-health-check S4_BP --user-token ./jwt.txt

✔ Destination service binding found (instance: dest-svc)
✔ Destination "S4_BP" found (subaccount level)
✔ Properties valid for OAuth2SAMLBearerAssertion
✔ Connectivity binding present (ProxyType=OnPremise)
✖ Token exchange failed: authTokens[0].error =
  "Unable to fetch SAML assertion: user 'jane@x.com' not found in IdP"

  Likely cause: nameIdFormat=email but the backend expects the user ID
  Fix: set nameIdFormat to "urn:oasis:names:tc:SAML:1.1:nameid-format:unspecified"
       or map users in the backend (SU01 / SAML2 user mapping)
  Docs: <link>
```

**Modes**
- **CLI:** reads credentials from a service key, `default-env.json`, `.cdsrc-private.json` (hybrid profile), or `cf env <app>`.
- **CAP dev plugin:** a `/-/destination-doctor` page in `cds watch --profile hybrid`. It is disabled in production, using the same guard as set-1 `cds-dev-users`.
- **Library:** `diagnose(name, { jwt })` returns a structured report. CI health checks can use it, and other tools can build on it.
- **In-container:** `cf ssh app -c "npx btp-health-check …"` for problems that only happen in the CF network, such as the connectivity proxy.

**Why it's #1.** It solves the most frustrating BTP problem, the output is screenshot-able (good for blog posts), and it leads naturally to a companion SAP Community series. It also shows platform-engineering depth: OAuth flows, trust and networking.

**Risks**
- **Credential handling.** Mitigate with read-only checks only, redaction by default, and no telemetry. Never write tokens to disk.
- **Coverage creep.** There are many auth types. Ship the top four first (see §5.1).
- **SAP improves the cockpit.** Moderate risk. Local and CI use stays useful regardless.

---

### 3.2 `odata-contract-diff`: breaking changes in `$metadata` (#2, build first)

**Problem.** A backend team (ABAP RAP, a CDS view or a CAP service) renames a property, changes `MaxLength`, drops a navigation property or changes a key, and a Fiori or UI5 app breaks in QA or production. No one compared the metadata because there was no tool for it.

**Evidence.** Indirect. npm search finds no package that does this. The workaround (convert to OpenAPI, then diff) loses OData semantics.

**What it does**

```bash
npx odata-contract-diff old.xml new.xml --fail-on breaking
npx odata-contract-diff https://qa/sap/opu/odata/sap/API_X/$metadata ./baseline.xml
```

```text
BREAKING   EntityType A_BusinessPartner: property "SearchTerm1" removed
BREAKING   A_BusinessPartner/BusinessPartnerName: MaxLength 81 → 40
BREAKING   NavigationProperty to_Address: multiplicity * → 0..1
COMPATIBLE A_BusinessPartner: property "IsMarkedForArchiving" added (Nullable=true)
RISKY      A_BusinessPartner/Industry: Nullable false → true (consumers may assume non-null)
```

**Rules to ship.** Removed or renamed type, set, property or navigation property; type change; narrowed facets (`MaxLength`, `Precision`, `Scale`); `Nullable` true → false on input; key change; multiplicity change; removed action, function or parameter; new **non-nullable** property without a default on a creatable entity (breaks POST); and V2 `sap:creatable`/`sap:updatable` flips.

**Output formats:** text, JSON, Markdown (for a PR comment), and SARIF (for GitHub code scanning).

**Packaging:** an npm CLI and library, plus a **GitHub Action** and an **Azure DevOps task**. A `cds` mode diffs `cds compile --to edmx` output between git refs, so CAP teams get it for free.

**Beyond SAP:** works with any OData producer, including Dynamics 365/Dataverse, SharePoint, OData in .NET and Olingo.

**Risks:** low. Watch V2 vs V4 differences and annotation noise. Annotations are off by default, with an opt-in `--annotations` flag.

---

### 3.3 `cf-node-memory-guard`: explain exit 137 (#3)

**Problem.** On CF, `exit status 137` means the container was SIGKILLed, almost always for exceeding its memory quota. Developers look at a heap snapshot, find nothing, and don't realize the cause can be any of these:
- Buffers or native memory;
- a V8 heap limit set higher than the container allows;
- the many-small-instances vs few-large-instances trade-off;
- a spike from one large `$expand` or file upload.

**Evidence.** Unverified for SAP specifically. The general problem (Node OOM in containers) is widely discussed.

**What it does**
- **Runtime part (one `require`):**
  - samples RSS, heap used/total, `external` and `arrayBuffers` every N seconds;
  - reads the cgroup memory limit;
  - logs a warning at 80% and 90% of the limit;
  - optionally writes a heap snapshot before the kill, to `/tmp` and optionally to the Object Store.
- **CLI part:**
  - `cf-mem explain <app>` reads `cf events`, `cf app` stats and recent logs, then reports a likely cause;
  - `cf-mem suggest` recommends `--max-old-space-size` and memory quota for the app's actual profile.

**Beyond SAP:** works in any cgroup-limited container (Kubernetes, Docker, Heroku, Fly).

**Risks**
- Snapshot writing is itself memory-heavy and can trigger the kill. Make it opt-in and document it.
- Node's cgroup awareness has changed across versions. **Verify the current behavior** for Node 20/22/24 before writing heap-sizing advice (Section 8).

---

### 3.4 `btp-local-services`: local platform-service emulator (reframed)

**Problem.** Local development needs XSUAA tokens with specific scopes, a Destination service that returns test destinations, and realistic platform errors. Today that means `cds bind` to a real space (needs a BTP account and network access) or hand-written mocks.

**Don't build** a general OData mock server. `@sap-ux/fe-mockserver` and CAP's remote-service mocking already cover that well.

**Build instead**
- A local **OAuth token endpoint** that issues signed JWTs with configurable scopes, attributes, zone and tenant. It validates with `@sap/xssec` through generated `VCAP_SERVICES`.
- A local **Destination service** API backed by a YAML file, including Find Destination with `authTokens`.
- **Fault injection:** expired tokens, a 403 from a missing scope, the connectivity proxy returning 502, slow responses and rate limiting.
- `npx btp-local-services env > default-env.json`, so CAP, the approuter and the Cloud SDK find it with no code changes.

**Synergy:** it is the test harness for 3.1. Build it internally while building the Destination Doctor, then publish it.

**Risks**
- Keeping JWT claim formats in step with XSUAA and SAP Cloud Identity Services (IAS). This is moderate risk, because IAS is replacing XSUAA in new setups.

---

### 3.5 `cf-env-drift`: compare CF spaces (narrowed)

**Problem.** Something works in DEV but fails in QA, because QA has a different env var, a missing binding, a different service plan, lower memory, an older buildpack or a destination pointing at the wrong client.

**Scope**
- Compares two or more CF spaces using CF v3 API data: apps, env vars, bindings, service plans, routes, memory, disk, instances, buildpack and stack.
- Optionally compares **destination contents** (properties only, with secrets redacted).
- Lets you declare *expected* differences in a rules file (URLs, `sap-client`, instance counts), so only real drift is reported.
- Outputs an HTML or Markdown report, and a non-zero exit code in CI.

**Positioning:** "Terraform-style drift detection for teams that don't use Terraform." Refer Terraform users to the BTP provider instead.

**Risks**
- Access: comparing PROD needs credentials many developers don't have. This limits who can adopt it.
- Enterprise security review.
- Download potential is low, but it's a strong portfolio piece for platform engineering.

---

## 4. Ranking

| Rank | Package | Why |
|---|---|---|
| 1 (flagship) | `btp-health-check` | Biggest pain, clearest differentiation, strongest career signal |
| 2 (build first) | `odata-contract-diff` | Fastest to ship, no competitor found, CI-driven downloads, useful beyond SAP |
| 3 | `cf-node-memory-guard` | Broad audience beyond SAP, but needs evidence first |
| 4 | `btp-local-services` | Build as 3.1's test harness, then publish |
| 5 | `cf-env-drift` | Portfolio value, small audience |

**Suggested order:** `odata-contract-diff` (weeks 1–2) → `btp-health-check` (weeks 3–8, with `btp-local-services` built internally) → re-evaluate 3.3 and 3.5 against the Section 8 data.

**How this set fits with set 1:** set 1 is CAP *plugins* (inside the app), and set 2 is *diagnostic tools* (around the app). Keep them as two families with two naming patterns (`cds-*` and `btp-*`/`cf-*`) and cross-link the READMEs.

---

## 5. #1 deep dive: `btp-health-check`

### 5.1 Scope

**v1 (MVP)**
- Auth types: `NoAuthentication`, `BasicAuthentication`, `OAuth2ClientCredentials`, `OAuth2UserTokenExchange` / `OAuth2JWTBearer`, `PrincipalPropagation`.
- Proxy types: `Internet` and `OnPremise`.
- Sources: service key file, `default-env.json`, `cf env <app>`, and the hybrid profile in `.cdsrc-private.json`.
- Output: terminal report and `--json`.

**v1.1**
- `OAuth2SAMLBearerAssertion` and `ClientCertificateAuthentication`, with certificate expiry checks.
- CAP dev plugin page.
- Subaccount vs instance-level destination precedence explained.

**Later**
- IAS (SAP Cloud Identity Services) token flows.
- `--probe` mode: an actual HTTP call, a CSRF token fetch, and `sap-client` checks.
- Destination fragments and the `X-fragment-name` header.
- Multitenant subscriber lookup with `--tenant`.

**Non-goals**
- No changes to destinations or BTP config.
- No storing of tokens or credentials.
- No replacement for the Cloud SDK at runtime.

### 5.2 Check chain

Each check returns `pass`, `warn`, `fail` or `skip`, with `cause`, `fix` and `docs`. The chain stops at the first `fail` unless you pass `--all`.

| # | Check | Typical failure → explanation |
|---|---|---|
| 1 | Destination service credentials present | No `destination` binding → "bind a Destination service instance or run with `--profile hybrid`" |
| 2 | Destination service token obtainable | Wrong `clientid`/`secret`, or wrong `url` (region) |
| 3 | Destination found | Name typo or case mismatch; destination at subaccount level vs instance level (and which one wins) |
| 4 | Properties consistent with auth type | e.g. `OAuth2ClientCredentials` without `tokenServiceURL`; `PrincipalPropagation` with `ProxyType=Internet` |
| 5 | User JWT valid (when needed) | Expired; wrong `zid`/tenant; audience doesn't include the needed client; missing scopes (decoded and printed, not verified against the signature unless keys are provided) |
| 6 | `authTokens` from Find Destination | Surfaces `authTokens[].error` and maps known error strings to explanations |
| 7 | Connectivity (OnPremise) | No `connectivity` binding; `CloudConnectorLocationId` mismatch; proxy auth fails. Inside CF: is the proxy reachable? |
| 8 | Probe (opt-in) | 401 (credentials or user mapping), 403 (backend authorization), 404 (path, `sap-client`), 502/503 (Cloud Connector virtual host mapping or backend down) |

The **error knowledge base** is a JSON file mapping error patterns to causes and fixes. It's the main contribution surface for the community: "found a new error? add a pattern" makes a good first issue.

### 5.3 Architecture

```text
src/
  sources/        # credential loaders: service-key, default-env, cf-env, cds-hybrid
  clients/        # destination-service REST, xsuaa token, connectivity proxy
  checks/         # one file per check, pure functions over a context
  knowledge/      # errors.json: pattern -> cause/fix/docs
  report/         # text, json, markdown renderers + redaction
  cli.ts
  index.ts        # diagnose(name, opts): Report
cds-plugin.js     # optional dev-only page, refuses to load in production
```

- **Dependencies:** minimal. Use native `fetch` and a JWT decoder; no Cloud SDK. Optionally, a peer integration later checks *what the Cloud SDK or CAP would resolve*.
- **Redaction:** secrets, tokens and passwords are replaced with `‹redacted:sha256-prefix›`, so two reports can be compared without exposing values. `--show-secrets` exists but prints a warning.
- **TypeScript**, ESM + CJS builds, Node ≥ 20.

### 5.4 Testing

- **Unit:** each check against fixture contexts.
- **Integration:** against `btp-local-services` (§3.4) with scripted faults: expired JWT, wrong audience, missing binding, `authTokens` errors.
- **Real-world smoke tests:** a private, manually triggered workflow against a trial or free-tier subaccount. Never run it on PRs from forks.
- **Snapshot tests** for the report output, so wording changes are deliberate.

### 5.5 Milestones

| Week | Milestone |
|---|---|
| 1 | Credential sources, Destination service client, checks 1–4 |
| 2 | JWT and `authTokens` checks (5–6), knowledge base v0 (~20 patterns) |
| 3 | OnPremise and connectivity (7), redaction, JSON output |
| 4 | Docs, README with a GIF, 0.1.0 release, beta testers |
| 5–6 | SAML bearer, client certificates, CAP plugin page, 1.0.0 |

### 5.6 Launch plan

- **README:** a 10-second GIF of a failing destination being diagnosed; a "Common errors this explains" table (good for SEO, since people search the exact error string); a security section explaining what it reads and what it never stores.
- **SAP Community blog series:** "Debugging BTP destinations: the 8 links in the chain", one post per failure class, each ending with the `npx` command. Readers find these through the error strings.
- **Answer existing questions:** reply to SAP Community and Stack Overflow questions about destination errors with the explanation first and the tool second.
- **Get listed:** awesome-SAP lists, SAP Developer News submissions, and a community session (SAP Stammtisch, SAP CodeJam, devtoberfest).
- **Keywords:** `sap`, `btp`, `destination`, `cloud-connector`, `xsuaa`, `oauth`, `principal-propagation`, `cap`, `cloud-foundry`, `troubleshooting`.

---

## 6. Growing the tooling family

- **Shared core:** credential loading and redaction (`@<scope>/btp-core`) used by 3.1, 3.4 and 3.5, so a fix lands everywhere at once.
- **One docs site** for both families, with a "symptom → tool" index ("401 from S/4" → Destination Doctor; "app restarts with 137" → memory guard; "UI broke after backend transport" → contract diff).
- **CI-first packaging** (GitHub Action, Azure DevOps task) wherever it makes sense. This links to the Azure DevOps CI/CD material you already have.
- **The same release discipline as set 1:** changesets, a monthly release cadence even for small fixes (the set-1 data shows that maintained packages grow and abandoned ones decay), and a 72-hour response to issues.

---

## 7. Dropped or reframed ideas

| Idea | Decision | Why |
|---|---|---|
| General SAP OData mock server | **Reframed** to `btp-local-services` | `@sap-ux/fe-mockserver` and CAP remote-service mocking already cover OData mocking well |
| BTP-wide drift detector (entitlements, subaccounts) | **Narrowed** to CF space + destinations | The Terraform provider for SAP BTP covers subaccount-level drift |
| Generic Node heap analyzer | **Narrowed** to container-limit diagnosis | `clinic`, `memlab` and DevTools already cover deep heap analysis |

---

## 8. Validation backlog (before building)

| Check | Why | Time |
|---|---|---|
| Pull weekly downloads for `@sap-ux/fe-mockserver-core`, `@sap-ux/ui5-middleware-fe-mockserver`, `@sap-cloud-sdk/connectivity`, `@sap-ux/edmx-parser`, `odata-openapi`, `cfenv`, `cf-nodejs-logging-support` | Calibrate audience sizes (the API was blocked in this session) | 10 min |
| SAP Community search: "destination 401", "OAuth2SAMLBearerAssertion error", "Cloud Connector 502", "principal propagation not working" — count threads from the last 12 months | Upgrades 3.1's evidence to Strong | 30 min |
| GitHub issues in `SAP/cloud-sdk-js` labelled connectivity/destination | Shows the most common failure classes, which feed the knowledge base | 20 min |
| Search "metadata breaking change" / "OData contract test" on SAP Community and Stack Overflow | Evidence for 3.2 | 20 min |
| Confirm Node 20/22/24 heap-sizing behavior under cgroup v2 on CF | Correct advice in 3.3 | 30 min |
| SAP Community: "exit status 137 cloud foundry node" | Evidence for 3.3 | 15 min |
| Check npm name availability for all five names (and scoped fallbacks) | Reserve names | 5 min |
| Check whether CAP's new native destination client (Sep 2026, Beta) has its own diagnostics | Kill-list check for 3.1 | 15 min |

---

## 9. Next steps

1. Run the Section 8 checks (about 2.5 hours in total).
2. Reserve the npm names; publish `0.0.x` placeholders only if you'll ship within 4 weeks.
3. Build `odata-contract-diff` 0.1 in two weekends, including the GitHub Action.
4. Start `btp-health-check` with the week-1 milestone, and draft the first blog post at the same time.
5. Re-rank 3.3–3.5 with the evidence from Section 8.