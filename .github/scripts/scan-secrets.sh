#!/usr/bin/env bash
set -euo pipefail

# Scan every commit introduced by this PR or push, including secrets later removed.
# A manual run or a new branch has no previous revision, so scan its full history.
range=${HEAD_SHA:?}
if [[ -n ${BASE_SHA:-} && ! $BASE_SHA =~ ^0+$ ]]; then
  range="$BASE_SHA..$HEAD_SHA"
fi
git rev-list --count "$range" >/dev/null

# Include empty and binary files, which have no text patch for Gitleaks to scan.
# A remerge diff checks manual merge edits without re-scanning the base branch.
shopt -s nocasematch
git log --format= --name-only -z --diff-filter=AMT --no-renames --diff-merges=remerge "$range" |
  while IFS= read -r -d '' file; do
    case "${file##*/}" in
      .env.example|.env.sample|.env.template) continue ;;
      .env|.env.*|id_rsa|id_ed25519|id_ecdsa|id_dsa|*.pem|*.key|*.p12|*.pfx|*.jks|*.keystore)
        printf 'Sensitive file in commit history: %q\n' "$file"
        exit 1
        ;;
    esac
  done

# Keep only the location and rule in CI logs. Never upload the raw report.
scan() {
  gitleaks "$@" --config .gitleaks.toml --ignore-gitleaks-allow --redact=100 \
    --no-banner --report-format json --report-path - |
    jq -r '.[] | "Finding: \(.RuleID) \(.Commit[:12]) \(.File | @json) line \(.StartLine)"'
}

echo 'Checking committed changes'
scan git --log-opts="--diff-merges=remerge $range"
echo 'Checking commit messages'
git log --format=%B "$range" | scan stdin
if [[ ${GITHUB_EVENT_NAME:-} == pull_request ]]; then
  echo 'Checking PR title and description'
  jq -r '.pull_request | .title, (.body // "")' "$GITHUB_EVENT_PATH" | scan stdin
fi
