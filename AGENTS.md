---
description: Ksheet 测量工具箱（离线 PWA）项目核心约束、开发发布与 Token 节流规范
---

# Ksheet 项目规则

## 1. 语言偏好
- 所有思考过程与面向用户的回复均使用**中文**显示，除非用户明确指定其他语言。

## 2. 本地优先调试，确认后再上传
- 所有功能修改与优化均须先在本地完成修改、通过自动化测试并在本地预览/浏览器中完成 Debug 验证，确认无误后再上传至 GitHub。
- 上传 GitHub 默认采用精简流程（通过发布脚本直接推送至 `main` 触发 GitHub Pages 自动部署），除非用户明确要求创建 Pull Request 审阅。

## 3. Token 节流与 Pro 每周额度提醒
- 用户使用 Google AI Pro 订阅，需注重节省 Token：
  - 优先按行号范围精准读取文件、使用局部替换工具，避免整文件重复读取或全量重写；
  - 回复简洁明了，避免无意义的重复总结；
  - 简单改动不滥用额外子代理或冗余命令。
- 由于 Agent 无法读取账号后台实时配额百分比：每当单次任务消耗较重（如涉及 3 个以上文件修改、超过 8 次工具调用或启动浏览器实测）时，在最终回复末尾附带一行简短提示，提醒用户在 `Settings > Models & Usage`（或 `/usage`）检查每周额度进度（以每 5% 为节奏节点）。

## 4. 零依赖离线 PWA 红线
- 保持纯原生 HTML / CSS / Vanilla JS 架构，不引入 npm 构建链、前端框架或外部 CDN 资源，确保工地无网络环境可离线运行。
- 自动化测试仅使用 Node.js 内置的 `node:test` 与 `node:assert/strict`（`node --test tests/*.test.js`）。

## 5. PWA 缓存与版本不变量
- 只要修改了 `index.html`、`css/*`、`js/*` 或 `manifest.webmanifest`，发版前必须：
  1. 递增 `sw.js` 第 1 行的 `CACHE_NAME` 版本号；
  2. 若新增静态资源文件，同步加入到 `sw.js` 的 `ASSETS` 预缓存数组；
  3. 同步更新 `index.html` 顶栏版本号徽章（`.brand-ver`）。

## 6. 测量数学与本地数据不变量
- 内部坐标统一存储为规范结构 `{ e (Easting), n (Northing), z (Level|null) }`，仅在 UI 展示与导入导出层按 `settings.convention`（`EN` / `NE`）映射为 X/Y。
- 直线与圆曲线放样的偏距统一遵循**左负右正**（面对 A→B 前进方向）。
- 任何 `localStorage` 存储键或结构升级必须提供向后兼容迁移，避免清除或破坏用户已保存的工地控制点。
