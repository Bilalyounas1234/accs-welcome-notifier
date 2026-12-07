#!/usr/bin/env bash
# Repository secret + PII scan: tracked files and the full git history.
# CI should also run a maintained scanner (e.g. gitleaks); this is the local, dependency-free gate.
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"

PATTERNS=(
  '-----BEGIN [A-Z ]*PRIVATE KEY-----'
  'p8e-[A-Za-z0-9_-]{20,}'                                  # Adobe IMS client secret
  'eyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}\.'              # JWT / IMS access token
  'AKIA[0-9A-Z]{16}'                                         # AWS access key
  'gh[pousr]_[A-Za-z0-9]{30,}'                               # GitHub token
  '"client_secrets?"[[:space:]]*:[[:space:]]*\["?[^]"$ ]'    # workspace.json secret value
  '(SECRET|TOKEN|PASSWORD|API_KEY)[A-Z_]*=[^$[:space:]]{8,}' # env assignment with a literal value
)
EXCLUDE=(':!package-lock.json' ':!scripts/secret-scan.sh')

status=0
for pattern in "${PATTERNS[@]}"; do
  if git grep -nIE -e "$pattern" -- . "${EXCLUDE[@]}"; then status=1; fi
  if git log -p --all -G"$pattern" --format='%h %s' -- . "${EXCLUDE[@]}" | grep -E -e "^[+].*($pattern)"; then status=1; fi
done

# PII: e-mail addresses outside reserved example domains (RFC 2606), in tracked files.
if git grep -nIoE '[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}' -- . "${EXCLUDE[@]}" \
  | grep -vE '@(example\.(com|org|net)|[a-z0-9.-]*\.example|anthropic\.com|AdobeOrg)\b' \
  | grep -vE 'noreply@|@adobe/|@react-spectrum/|@types/|@babel/|@tsconfig/|@ljharb/|@parcel/'; then
  status=1
fi

for forbidden in .env .aio workspace.json; do
  if git ls-files --error-unmatch "$forbidden" >/dev/null 2>&1; then echo "tracked forbidden file: $forbidden"; status=1; fi
done

[ "$status" -eq 0 ] && echo "secret-scan: clean" || echo "secret-scan: FINDINGS above"
exit "$status"
