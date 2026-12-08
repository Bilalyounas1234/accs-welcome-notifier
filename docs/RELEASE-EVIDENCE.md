# Release evidence: Customer Welcome Notifier

As of 2026-12-08. The app is held at **Stage**. Production has not been deployed, and it must not be until a named release owner approves.

## Release decision

| Item | Status |
|---|---|
| Stage build | `main` @ `c567a0b`, deployed by run 48018987410 (2026-12-08) |
| Production | Not run: `deploy_prod.yml` has 0 runs, 0 `production` deployments, no `v*` tags |
| Recommendation | Hold at Stage until the open items below are closed |

## Evidence

| Evidence | Where / result |
|---|---|
| Approved blueprint | CDA Blueprint v2 (configurable capture URL), approved in Lab 9 |
| Baseline | `8bcb30d`: untouched CDA export |
| Team changes since baseline | 31 commits, 38 files, +2618/−74 (`git diff --stat 8bcb30d main`); PRs #1–#9, all reviewed and merged |
| Data inventory | [DATA-BOUNDARY.md](DATA-BOUNDARY.md): email is sent to the welcome service only and never stored; history keeps an HMAC customer key |
| Storage design | [DELIVERY-HISTORY.md](DELIVERY-HISTORY.md): Database Storage (`welcome_delivery_history`, unique `attempt_id`); State is not used, by design (it cannot enforce uniqueness) |
| Tests and build | `npm test`: 34/34 pass; `aio app build` + `aio app test` run in CI (`pr_test.yml`, last run 47864003508 green) |
| Secret scan | `npm run scan:secrets`: clean |
| CI/CD hardening | [CI-HARDENING-PLAN.md](CI-HARDENING-PLAN.md); PRs test and build but never deploy |
| Credential scope and owners | [GITHUB-ENVIRONMENTS.md](GITHUB-ENVIRONMENTS.md): `stage-deploy` needs a reviewer, `main` only; `production` needs a reviewer, `v*` tags only; Stage owner named, rotate by 2027-03-07 |
| Stage deployment | Runtime namespace `758521-customerwelcomenotif-stage`; installed in eguana-training-staging App Management (1.2.0, `upgradeMode: auto`); Admin menu Customers → Welcome Delivery History |
| Idempotency | Customer 5 (current build) and customer 6 (rolled-back build): one row each; replaying the same event returns `skipped: duplicate`; logs carry no personal data |
| Rollback | Rollback to `ef8bc2a` (run 48016328310) and restore to `c567a0b` (run 48018987410), both approved and verified on 2026-12-08; earlier rehearsal runs 47858616725 / 47859745276 |

## Open items before Production

- Name a Production credential owner (not the Stage owner) and populate the `production` secrets.
- Run the formal App Builder app-review checklist on the Production workspace.
- `create-indexes` must run against the Production database before the first event, or the handler fails closed.
- A rollback does not revert database changes (indexes, rows); plan data changes as forward-only.
