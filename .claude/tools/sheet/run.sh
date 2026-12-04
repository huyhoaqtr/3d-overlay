#!/bin/sh
# Dùng: .claude/tools/sheet/run.sh <script: render|msig|sig|tc|vp2|leg|ll|one> <đối số...>
# Bundle script TS bằng esbuild (gói cả three) rồi chạy bằng node. Đầu ra tạm ở .claude/tmp/sheet (đã gitignore).
set -e
D=$(cd "$(dirname "$0")" && pwd); R=$(cd "$D/../../.." && pwd); N=$1; shift
mkdir -p "$R/.claude/tmp/sheet"
cd "$R" && npx esbuild "$D/$N.ts" --bundle --platform=node --format=esm --outfile="$R/.claude/tmp/sheet/$N.mjs" --log-level=error \
  --banner:js="import{createRequire}from'module';const require=createRequire(import.meta.url);"
node "$R/.claude/tmp/sheet/$N.mjs" "$@"
