# Documentation rules for AI agents and maintainers

This file is binding for every AI agent and human maintainer working in this
repository. The docs tree is part of the product: unmaintained docs cause wrong
code.

## Layout

| Path                           | Purpose                               | Who owns it     |
| ------------------------------ | ------------------------------------- | --------------- |
| `docs/README.md`               | Index and reading order               | Maintainer      |
| `docs/AGENTS.md`               | This rule file                        | Maintainer      |
| `docs/01-canonical/`           | Single source of truth (AI_WIKI)      | Code author     |
| `docs/02-research/`            | Evidence, analysis, observations      | Research author |
| `docs/03-plans/`               | Implementation plans                  | Plan author     |
| `docs/04-decisions/`           | Historical decisions and rationale    | Code author     |
| `docs/05-reference/`           | External/spec behaviour evidence      | Research author |
| `docs/06-sap-community-blogs/` | SAP Community source PDFs and digests | Research author |

Filenames are lowercase kebab-case. Dated working documents use
`YYYY-MM-DD-slug.md` (for example `2026-11-28-new-lifecycle-hook.md`).

`02-research/`, `03-plans/`, `04-decisions/` and `05-reference/` each contain a
`_TEMPLATE.md`. Use the decisions template when a choice needs justification,
and the reference template when a source needs to be quoted as evidence.

## Mandatory research + plan rule

**No non-trivial code change without two markdown files.**

Before writing or modifying source code for any task that changes behaviour,
touches more than one file, or introduces a new API, create:

1. a research note in `docs/02-research/YYYY-MM-DD-slug.md`, and
2. an implementation plan in `docs/03-plans/YYYY-MM-DD-slug.md`.

Use the templates `_TEMPLATE.md` in each directory. Both files must exist before
the first source edit. Exempt: typo fixes, formatting-only changes, and changes
that only rename files/directories.

Research notes must record: question, evidence sources, findings with
confidence, and open unknowns. Plans must record: goal, scope, file-by-file
steps, tests to add, verification commands, and rollback conditions.

After implementation:

- tick the plan steps that were completed and add an `Outcome` section;
- update `docs/01-canonical/AI_WIKI.md` with what changed and why, plus a dated
  ledger entry;
- update `docs/README.md` if a new document becomes canonical or long-lived.
