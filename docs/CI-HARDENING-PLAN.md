# CI/CD hardening plan (for approval before any workflow edit)

Baseline: Adobe's workflows from `aio app add ci`, committed unmodified in a separate commit.
Adobe's `aio-cli-setup-action` and `aio-apps-action` (`oauth_sts`, `build`, `test`, `deploy`) stay as the only auth and deploy path.

## Problems in the generated workflows

| # | Generated behaviour | Risk |
|---|---|---|
| 1 | Node 20 | Actions run on `nodejs:24`; `aio-commerce-lib-app` needs Node 24. CI tests a different runtime |
| 2 | `npm i` | Lockfile not enforced; dependency drift between PR and deploy |
| 3 | `pr_test` uses the `stage` environment for **every** PR, including forks | Fork PRs either fail or (if secrets were ever exposed) leak Stage creds. A reviewer rule on `stage` would block every PR |
| 4 | Deploy runs in the same `stage` environment, with no approval | Any push to `main` deploys with no human gate |
| 5 | No `permissions:` block | Default `GITHUB_TOKEN` scope is broader than needed |
| 6 | No `concurrency` | Two merges can deploy to the same workspace at once |
| 7 | Actions pinned by tag | A moved tag changes what runs with Stage credentials |
| 8 | No test, typecheck, secret scan or generated-artifact check before deploy | Broken or drifted App Management artifacts can reach Stage |
| 9 | Deploy does not pass app inputs (`WELCOME_CUSTOMER_KEY_SECRET`, `AIO_COMMERCE_AUTH_IMS_*`, `AIO_COMMERCE_CONFIG_ENCRYPTION_KEY`, `LOG_LEVEL`) | Actions deploy with empty inputs: history fails closed, App Management install fails |
| 10 | macOS/Windows matrix on PRs | 3x credential exposure for no runtime benefit (Runtime is Linux) |

## Job graph after hardening

```
pull_request ─┬─ checks (no secrets; all PRs incl. forks)
              │    npm ci → generated-artifact drift check → npm test → typecheck → scan:secrets
              └─ stage-test (needs checks; same-repo PRs only; env: stage, no reviewer)
                   aio oauth_sts → aio app build → aio app test

push main ──── validate (env: stage) ── checks + build + test → upload evidence (no .env/.aio/workspace.json)
                   └─ deploy (needs validate; env: stage-deploy, REQUIRED REVIEWER; concurrency: aio-stage-workspace)
                        aio oauth_sts → build → deploy (noPublish) with app inputs from stage-deploy secrets

release ────── evidence-gate (release must carry release-evidence.md)
                   └─ deploy (env: production, REQUIRED REVIEWER; concurrency: aio-production-workspace)
                        NOT executed in this lab
```

## Threat analysis

| Threat | Control |
|---|---|
| Fork PR runs contributor code with Stage secrets | `stage-test` only when `head.repo.full_name == github.repository`; `checks` has no `environment`; never `pull_request_target` |
| Unreviewed deploy to Stage | Deploy job uses `stage-deploy` with a required reviewer; `stage` stays reviewer-free so trusted PR tests don't pause |
| Production creds reachable from Stage jobs | Production secrets exist only on the `production` environment; only the release workflow references it |
| Compromised or moved action tag | Pin every action to the commit SHA of the tag Adobe generated (resolved 2026-12-07; tag kept as a comment) |
| Token over-scope | `permissions: contents: read` workflow-wide |
| Concurrent deploys corrupt a workspace | `concurrency: { group: aio-stage-workspace, cancel-in-progress: false }` |
| Secrets in artifacts or logs | Evidence upload is an explicit allowlist (test report, build summary); `.env`, `.aio`, `workspace.json` never uploaded; `scan:secrets` runs before deploy |
| Generated App Management artifacts drift from `app.commerce.config.ts` | `npm ci` runs the postinstall generator, then `git diff --exit-code` must be clean |

## Proposed changes (YAML diff summary)

- All three: `permissions: contents: read`; Node `24`; `npm ci`; actions pinned:
  - `actions/checkout@11d5960a326750d5838078e36cf38b85af677262 # v4`
  - `actions/setup-node@49933ea5288caeca8642d1e84afbd3f7d6820020 # v4`
  - `actions/upload-artifact@ea165f8d65b6e75b540449e92b4886f43607fa02 # v4`
  - `adobe/aio-cli-setup-action@5a7a7313f7024283e7eb384dc79b69b02effb307 # 1.3.0`
  - `adobe/aio-apps-action@f15291d0b44a1a11bd076a9890ba4889594333de # 4.1.0`
- `pr_test.yml`: split into `checks` (no env) + `stage-test` (same-repo only, env `stage`); ubuntu only.
- `deploy_stage.yml`: `validate` job (env `stage`) + `deploy` job (env `stage-deploy`, `needs: validate`), concurrency, app inputs passed as env to the Deploy step.
- `deploy_prod.yml`: kept; adds evidence gate, concurrency, app inputs. Not run.

## GitHub settings the repo owner must create (not in Git)

| Environment | Reviewer | Secrets |
|---|---|---|
| `stage` | none | Stage OAuth S2S (`CLIENTID`, `CLIENTSECRET`, `TECHNICALACCID`, `TECHNICALACCEMAIL`, `IMSORGID`, `SCOPES`), `AIO_RUNTIME_NAMESPACE` |
| `stage-deploy` | required | same Stage values + `AIO_RUNTIME_AUTH`, `AIO_PROJECT_*`, app inputs |
| `production` | required (different person) | Production workspace values only |

Rotation: the Stage client secret is rotated in Developer Console → OAuth Server-to-Server, then updated in `stage` and `stage-deploy` together. `WELCOME_CUSTOMER_KEY_SECRET` rotation orphans existing history lookups, so it's a planned migration, not routine.

## Rollback (Stage)

1. Pick the last good commit on `main` (a merge commit whose Deploy to Stage run succeeded).
2. GitHub → Actions → **Deploy to Stage** → **Run workflow**, branch `main`, `ref` = that SHA.
3. The reviewer approves `stage-deploy`. Validate and deploy both check out `ref`.
4. Verify on Stage (deployed action code, a smoke-test customer if behaviour changed).
5. To restore, run the workflow again with `ref` empty (head of `main`), or merge a fix.

Keep `metadata.version` in mind: rolling back to a lower version than the installed app makes the
post-app-deploy hook plan a downgrade. Rolling back within one version only redeploys code.
The delivery-history unique index stays in the database across rollbacks.
