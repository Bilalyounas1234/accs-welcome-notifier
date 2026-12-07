#!/usr/bin/env node
// Sets the GitHub Environment secrets the workflows need, reading values from the
// local .env / .aio created by `aio app use`. Values are piped to `gh` on stdin and
// never printed. Run it yourself:  node scripts/set-github-secrets.mjs [--dry-run]
// Needs: GitHub CLI (`gh auth login` done) unless --dry-run.
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { createInterface } from 'node:readline';

const REPO = 'bilalyounas1234/accs-welcome-notifier';
const dryRun = process.argv.includes('--dry-run');

const env = Object.fromEntries(
  readFileSync('.env', 'utf8').split('\n')
    .filter((line) => /^[A-Za-z_][\w-]*=/.test(line))
    .map((line) => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)]),
);
const aio = JSON.parse(readFileSync('.aio', 'utf8'));
const project = aio.project ?? {};
const workspace = project.workspace ?? {};

const imsKey = (suffix) => Object.keys(env).find((k) => k.startsWith('AIO_ims_contexts_') && k.endsWith(`_${suffix}`));
const fromIms = (suffix) => env[imsKey(suffix)];
// Some values are stored as JSON arrays; the generated workflows expect plain strings.
const first = (value) => { try { const v = JSON.parse(value); return Array.isArray(v) ? String(v[0]) : value; } catch { return value; } };
const joined = (value) => { try { const v = JSON.parse(value); return Array.isArray(v) ? v.join(',') : value; } catch { return value; } };

const stage = {
  CLIENTID: fromIms('client__id'),
  CLIENTSECRET: first(fromIms('client__secrets')),
  TECHNICALACCID: fromIms('technical__account__id'),
  TECHNICALACCEMAIL: fromIms('technical__account__email'),
  IMSORGID: fromIms('ims__org__id'),
  SCOPES: joined(fromIms('scopes')),
  AIO_RUNTIME_NAMESPACE: env.AIO_runtime_namespace,
};
const stageDeploy = {
  ...stage,
  AIO_RUNTIME_AUTH: env.AIO_runtime_auth,
  AIO_PROJECT_ID: project.id,
  AIO_PROJECT_NAME: project.name,
  AIO_PROJECT_ORG_ID: project.org?.id,
  AIO_PROJECT_WORKSPACE_ID: workspace.id,
  AIO_PROJECT_WORKSPACE_NAME: workspace.name,
  AIO_PROJECT_WORKSPACE_DETAILS_SERVICES: workspace.details?.services ? JSON.stringify(workspace.details.services) : undefined,
  WELCOME_CUSTOMER_KEY_SECRET: env.WELCOME_CUSTOMER_KEY_SECRET,
  AIO_COMMERCE_AUTH_IMS_CLIENT_SECRETS: env.AIO_COMMERCE_AUTH_IMS_CLIENT_SECRETS,
  AIO_COMMERCE_AUTH_IMS_SCOPES: env.AIO_COMMERCE_AUTH_IMS_SCOPES,
  AIO_COMMERCE_CONFIG_ENCRYPTION_KEY: env.AIO_COMMERCE_CONFIG_ENCRYPTION_KEY,
};

async function askHidden(question) {
  const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
  rl._writeToOutput = (s) => { if (s.includes(question)) process.stdout.write(s); };
  return new Promise((resolve) => rl.question(question, (answer) => { rl.close(); process.stdout.write('\n'); resolve(answer.trim()); }));
}

if (!stageDeploy.AIO_COMMERCE_CONFIG_ENCRYPTION_KEY && !dryRun) {
  stageDeploy.AIO_COMMERCE_CONFIG_ENCRYPTION_KEY = await askHidden(
    'AIO_COMMERCE_CONFIG_ENCRYPTION_KEY (from CDA Integrations > Project Env; input hidden, Enter to skip): ',
  ) || undefined;
}

let failed = 0;
for (const [environment, secrets] of [['stage', stage], ['stage-deploy', stageDeploy]]) {
  for (const [name, value] of Object.entries(secrets)) {
    if (!value) { console.log(`MISSING  ${environment}/${name}`); failed++; continue; }
    if (dryRun) { console.log(`ready    ${environment}/${name} (${value.length} chars)`); continue; }
    const result = spawnSync('gh', ['secret', 'set', name, '--env', environment, '--repo', REPO], { input: value, encoding: 'utf8' });
    if (result.status === 0) console.log(`set      ${environment}/${name}`);
    else { console.log(`FAILED   ${environment}/${name}: ${(result.stderr || '').split('\n')[0]}`); failed++; }
  }
}
// Display names the post-app-deploy hook needs; not secret, so set as environment variables.
const stageDeployVars = {
  AIO_PROJECT_ORG_NAME: project.org?.name,
  AIO_PROJECT_TITLE: project.title,
  AIO_PROJECT_WORKSPACE_TITLE: workspace.title,
};
for (const [name, value] of Object.entries(stageDeployVars)) {
  if (!value) { console.log(`MISSING  stage-deploy/${name} (variable)`); failed++; continue; }
  if (dryRun) { console.log(`ready    stage-deploy/${name} (variable) = ${value}`); continue; }
  const result = spawnSync('gh', ['variable', 'set', name, '--env', 'stage-deploy', '--repo', REPO], { input: value, encoding: 'utf8' });
  if (result.status === 0) console.log(`set      stage-deploy/${name} (variable)`);
  else { console.log(`FAILED   stage-deploy/${name}: ${(result.stderr || '').split('\n')[0]}`); failed++; }
}
console.log(failed ? `${failed} secret(s)/variable(s) missing or failed.` : 'All secrets and variables set.');
process.exit(failed ? 1 : 0);
