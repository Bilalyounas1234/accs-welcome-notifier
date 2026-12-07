# GitHub Environments and secrets (names only; values go in GitHub Settings by hand)

Never paste values into an AI prompt, issue, PR or this repo. After setup, delete local exports
(`~/Nov Visa/CustomerWelcomeNotif-758521-Stage.json` and any other workspace.json copies).

Workspace contract verified 2026-12-07 (`aio config ls --json`, codes only):
ACCS-REST-API, AdobeIOManagementAPISDK, CloudIntegrationSDK, AppBuilderDataServicesSDK, commerceeventing.

## Environments

| Environment | Used by | Required reviewer | Deployment branches |
|---|---|---|---|
| `stage` | `pr_test.yml` stage-test (same-repo PRs), `deploy_stage.yml` validate | **none** | all |
| `stage-deploy` | `deploy_stage.yml` deploy | **yes** (not the author) | `main` only |
| `production` | `deploy_prod.yml` only | **yes** (a different person) | protected tags / releases |

## Secret names (exact, as referenced by the workflows)

| Secret | `stage` | `stage-deploy` | `production` | Source |
|---|:-:|:-:|:-:|---|
| CLIENTID | ✓ | ✓ | prod value | OAuth S2S credential |
| CLIENTSECRET | ✓ | ✓ | prod value | OAuth S2S credential |
| TECHNICALACCID | ✓ | ✓ | prod value | OAuth S2S credential |
| TECHNICALACCEMAIL | ✓ | ✓ | prod value | OAuth S2S credential |
| IMSORGID | ✓ | ✓ | prod value | OAuth S2S credential |
| SCOPES | ✓ | ✓ | prod value | OAuth S2S credential (comma-separated) |
| AIO_RUNTIME_NAMESPACE | ✓ | ✓ | prod value | `.aio` runtime.namespace |
| AIO_RUNTIME_AUTH | | ✓ | prod value | `.aio` runtime.auth |
| AIO_PROJECT_ID / _NAME / _ORG_ID | | ✓ | prod value | `.aio` project |
| AIO_PROJECT_WORKSPACE_ID / _NAME | | ✓ | prod value | `.aio` project.workspace |
| AIO_PROJECT_WORKSPACE_DETAILS_SERVICES | | ✓ | prod value | `.aio` workspace.details.services (JSON) |
| WELCOME_CUSTOMER_KEY_SECRET | | ✓ | prod value | `openssl rand -hex 32`; local Stage value is in `.env` |
| AIO_COMMERCE_CONFIG_ENCRYPTION_KEY | | ✓ | prod value | App Management config encryption key |
| AIO_COMMERCE_AUTH_IMS_CLIENT_SECRETS | | ✓ | prod value | same client secret, in the format App Management expects |
| AIO_COMMERCE_AUTH_IMS_SCOPES | | ✓ | prod value | scopes for App Management install |

Variable (not secret): `LOG_LEVEL` = `info`.

Lab 10: populate `stage` and `stage-deploy` only. `production` is created with reviewers but **left empty**.

## Ownership and rotation

| Environment | Credential owner | Created | Rotate by | Revoke |
|---|---|---|---|---|
| stage / stage-deploy | Bilalyounas1234 | 2026-12-07 | 2027-03-07 | Developer Console → Customer Welcome Notifier → Stage → OAuth Server-to-Server → generate a new client secret, run `node scripts/set-github-secrets.mjs`, then delete the old secret |
| production | Unassigned: name a release owner (not the Stage owner) before the first release | Environment 2026-12-07; no secrets yet | 90 days after first populated | Same, in the Production workspace; reviewers on `production` are set separately |
