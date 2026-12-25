# 开发日志（W1）

模板：日期 / 做了什么 / 怎么验证 / 阻塞

## 2026-12-25 · D1 立项与骨架

- 做了什么：`git init`；`.gitignore`（node_modules/、.goalnav/、*.log、.DS_Store）、MIT LICENSE、`package.json`；
  `pnpm add zod @dagrejs/dagre`（zod 3.25.76、@dagrejs/dagre 1.1.8）；建立 src/tests/evals/examples/docs/scripts 目录；
  `src/cli.js` 骨架（parseArgs、`--help` 列出 init/plan/claim/verify/status/open、`--version` 输出 0.0.1、未知命令退出码 1）；
  4 篇 ADR（001 技术栈、002 DAG+事件溯源、003 证据绑定、004 复用边界）。
- 怎么验证：`node --version` v24.22.3、`pnpm --version` 11.28.5、`git --version` 2.55.0；
  `node src/cli.js --help`、`node src/cli.js --version`、`node src/cli.js nope`（退出码 1）的输出见提交记录。
- 阻塞：无。（笔记：`pnpm install` 首次因无法创建项目注册 symlink 报 EPERM，随后 `pnpm add` 正常完成安装；
  依赖已可用、ESM import 验证通过。）
