#!/usr/bin/env bash
set -euo pipefail

MSG="${1:-}"
if [ -z "$MSG" ]; then
  echo "用法: bash .agents/skills/ksheet-release/scripts/publish.sh \"<提交说明>\""
  exit 1
fi

REPO_ROOT="$(git rev-parse --show-toplevel)"
cd "$REPO_ROOT"

echo "==> [1/4] 校验 JS 语法、Manifest 与单元测试..."
for f in js/*.js sw.js tests/*.test.js; do
  [ -f "$f" ] && node --check "$f"
done
python3 -c "import json; json.load(open('manifest.webmanifest'))"
node --test tests/*.test.js

echo "==> [2/4] 检查分支与变更..."
BRANCH="$(git rev-parse --abbrev-ref HEAD)"
if [ "$BRANCH" != "main" ]; then
  echo "错误：当前位于分支 '$BRANCH'，请先切换到 main 分支后再执行直推发布。"
  exit 1
fi

if [ -z "$(git status --porcelain)" ]; then
  echo "工作区没有需要提交的变更。"
  exit 0
fi

echo "==> 当前 sw.js 缓存版本: $(head -n 1 sw.js)"
git add -A
git commit -m "$MSG"

echo "==> [3/4] 同步并推送至 origin/main..."
git pull --rebase origin main
git push origin main

echo "==> [4/4] 查询 GitHub Pages 部署状态..."
if command -v gh >/dev/null 2>&1; then
  gh api repos/CK-YU/ksheet/pages --jq '{url: .html_url, status: .status, https_enforced: .https_enforced}' || true
fi
echo "发布完成！线上地址：https://ck-yu.github.io/ksheet/"
