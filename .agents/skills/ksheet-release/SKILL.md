---
name: ksheet-release
description: >-
  Local debug verification and streamlined one-step GitHub publishing workflow
  for CK-YU/ksheet PWA. Use when the user finishes local debugging and asks to
  test, verify, upload, push, or publish Ksheet updates to GitHub / GitHub Pages.
---

# Ksheet 本地验证与极简发布工作流

## 阶段一：本地优化与 Debug（上传前必做）

1. **检查 PWA 缓存与版本号**
   - 确认 `sw.js` 第 1 行 `CACHE_NAME` 已递增，新增静态资源已列入 `ASSETS`。
   - 确认 `index.html` 的 `.brand-ver` 与新版本号一致。

2. **运行本地全量零依赖校验**
   ```bash
   for f in js/*.js sw.js tests/*.test.js; do node --check "$f"; done
   python3 -c "import json; json.load(open('manifest.webmanifest'))"
   node --test tests/*.test.js
   ```

3. **本地预览与浏览器 Debug**
   - 如涉及 UI/交互改动，启动本地静态服务（`python3 -m http.server 8000 --bind 127.0.0.1`）在浏览器中实测，确认零控制台报错且交互正常。

## 阶段二：一键极简上传 GitHub（本地 Debug 通过且用户确认上传后）

- 默认执行一键发布脚本 [publish.sh](./scripts/publish.sh) 直接推送 `main`（不再繁琐建 PR；仅当用户明确要求审阅时才改用 `gh pr create --base main --head <branch>`）：
  ```bash
  bash .agents/skills/ksheet-release/scripts/publish.sh "<简洁提交说明>"
  ```
- 脚本自动串联：语法/Manifest/单元测试校验 → `main` 分支确认与 `git pull --rebase` → 提交并推送 `origin/main` → 查询 GitHub Pages 构建状态（`https://ck-yu.github.io/ksheet/`）。
