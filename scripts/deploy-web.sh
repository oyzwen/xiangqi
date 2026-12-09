#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
HOST="${XIANGQI_DEPLOY_HOST:-forin}"
SITE="${XIANGQI_DEPLOY_SITE:-/www/sites/xiangqi.forin.cc/index}"
BACKUPS="${XIANGQI_DEPLOY_BACKUPS:-/home/ubuntu/.xiangqi-web-deploys}"
BUILD=1
DRY_RUN=0

usage() {
  cat <<'EOF'
Usage: pnpm deploy:web [--no-build] [--dry-run]

Build and publish the frontend in one SSH connection. The large Pikafish
engine directory is omitted; existing content-hashed assets are preserved.

Environment overrides:
  XIANGQI_DEPLOY_HOST     SSH host alias (default: forin)
  XIANGQI_DEPLOY_SITE     Static site directory
  XIANGQI_DEPLOY_BACKUPS  Remote directory for release backups
EOF
}

for arg in "$@"; do
  case "$arg" in
    --no-build) BUILD=0 ;;
    --dry-run) DRY_RUN=1 ;;
    -h|--help) usage; exit 0 ;;
    *) echo "Unknown option: $arg" >&2; usage >&2; exit 2 ;;
  esac
done

cd "$ROOT"
if (( BUILD )); then
  pnpm --filter @xq/web build
fi

DIST="$ROOT/apps/web/dist"
test -s "$DIST/index.html" || { echo "Missing build output: $DIST/index.html" >&2; exit 1; }

# Check every relative URL referenced by index.html before sending anything.
node --input-type=module - "$DIST" <<'NODE'
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';

const dist = resolve(process.argv[2]);
const html = readFileSync(join(dist, 'index.html'), 'utf8');
const refs = [...html.matchAll(/(?:src|href)="\.\/([^"#?]+)(?:[?#][^"]*)?"/g)].map((m) => m[1]);
if (!refs.length) throw new Error('No relative assets found in dist/index.html');
for (const ref of refs) {
  const file = resolve(dist, ref);
  if (!file.startsWith(dist + sep) || !existsSync(file)) throw new Error(`Missing or unsafe index asset: ${ref}`);
}
console.log(`Validated ${refs.length} index assets.`);
NODE

if (( DRY_RUN )); then
  echo "Dry run. Files to transfer (engine directory is excluded):"
  tar -czf - -C "$DIST" index.html assets favicon.svg icon.svg fonts | wc -c
  exit 0
fi

RELEASE_ID="$(date -u +%Y%m%dT%H%M%SZ)-$$"
printf -v Q_SITE '%q' "$SITE"
printf -v Q_BACKUPS '%q' "$BACKUPS"
printf -v Q_RELEASE '%q' "$RELEASE_ID"

# One SSH session carries the compressed archive, backs up the current entry,
# copies content-hashed assets, then switches index.html with a same-filesystem mv.
REMOTE_SCRIPT=$(printf '%s\n' \
  'set -euo pipefail' \
  "site=$Q_SITE" \
  "backup_root=$Q_BACKUPS" \
  "release_id=$Q_RELEASE" \
  'stage="/tmp/xiangqi-web-${release_id}"' \
  'mkdir -p "$stage" "$backup_root" "$site/assets" "$site/fonts"' \
  'tar -xzf - -C "$stage"' \
  'test -s "$stage/index.html"' \
  'cp -p "$site/index.html" "$backup_root/index-${release_id}.html"' \
  'for file in favicon.svg icon.svg; do if [ -f "$site/$file" ]; then cp -p "$site/$file" "$backup_root/$file-${release_id}"; fi; done' \
  'if [ -d "$site/fonts" ]; then cp -a "$site/fonts" "$backup_root/fonts-${release_id}"; fi' \
  'cp -a "$stage/assets/." "$site/assets/"' \
  'for file in favicon.svg icon.svg; do if [ -f "$stage/$file" ]; then cp -a "$stage/$file" "$site/$file"; fi; done' \
  'if [ -d "$stage/fonts" ]; then cp -a "$stage/fonts/." "$site/fonts/"; fi' \
  'cp -p "$stage/index.html" "$site/index.next-${release_id}.html"' \
  'mv -f "$site/index.next-${release_id}.html" "$site/index.html"' \
  'echo "Published release ${release_id}"' \
  'echo "Backup: ${backup_root}/index-${release_id}.html"' \
  'grep -E "assets/index-.*(js|css)" "$site/index.html"')

tar -czf - -C "$DIST" index.html assets favicon.svg icon.svg fonts \
  | ssh "$HOST" "bash -c $(printf '%q' "$REMOTE_SCRIPT")"

echo "Frontend deployment complete: $RELEASE_ID"
