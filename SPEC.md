# SPEC.md · ai-skill-course v2 重构规格书

## Out-of-Scope（本期明确不做）
1. 不魔改 Starlight 主题、不引入多余 Starlight 插件。
2. 本期不动旧站目录内容与 URL，不一次性迁移全部 100+ 交互小游戏（仅完成第 1 批 10–15 课迁移与流水线闭环）；是否切默认分支至 `main` 另行拍板。
3. 严禁退回 Python 手拼 HTML，严禁将长正文塞进 JSON。

## 两行需求公式
```text
Need: Starlight0.43/Astro7素颜(zh-CN root) ∧ site/src/content/docs/<学科>/<概念>.md(x)+docsSchema校验 ∧ public/widgets/<id>.html⇢<WidgetEmbed 620/275自适应+全屏> ∧ 脚本生成llms.txt+@markmap/view@1学科导图(展开2级·明暗) ∧ 发布=旧站快照+/learn/ 合成产物(旧URL零404)
Accept: CI(build+0档脚本+Chromium冒烟)全绿 ∧ Pagefind中文命中 ∧ 0个>2MB/视频入库 ∧ migration_manifest进度可查 ∧ 切Pages→Actions须用户拍板
```

## 验收标准（Acceptance Criteria）
1. `/learn/` 可正常构建且 Pagefind 中文搜索命中目标课程，旧站抽样 URL 全返回 HTTP 200。
2. CI（构建 + 0 档校验脚本 + Chromium 冒烟）全绿，全仓 0 视频且新增文件 0 个 >2MB。
3. 第 1 批 10–15 课完成迁移，`migration_manifest.json` 准确记录每课迁移状态与验证结果。

## 已核实技术基线（核实日期：2026-12-23）
| 组件 | 锁定版本 | 说明 |
|---|---|---|
| `astro` | `7.5.3` | 要求 Node `>=22.23.4`（本地便携 Node LTS `26.15.1`） |
| `@astrojs/starlight` | `0.43.4` | 素颜模板，原生 Pagefind + 明暗主题 |
| `@markmap/core` + `@markmap/view` | `1.1.2` | 替代已废弃的 `markmap-lib` / `markmap-view` 0.18.13 |
| `git` | `2.56.1.windows.1` | 配合 `pre-commit` / `pre-push` 双铁闸与 `guard-check.ps1` |

## 反向拦截与主流查证结论（8 条）
1. **Pages 合成部署（Tag 触发）**：`workflow_dispatch` 仅认默认分支故弃用；`ci.yml` 监听 `pull_request`/`push`（`work-pc/v2`）仅构建，`deploy.yml` 由附注 tag `release-v2-*` 触发。合成组装 5 步：① `git fetch origin gh-pages` 并 `git archive origin/gh-pages | tar -x -C _out/` 取最新旧站快照；② 防御性清理 `_out/` 内 `.github/`、`site/`、`scripts/hooks/`、`SPEC.md`、`AGENTS.md`；③ 复制 `site/dist/` 至 `_out/learn/`；④ 写 `_out/learn/build-info.json`（`{legacy_sha, v2_sha, built_at}`）；⑤ `upload-pages-artifact` 上传 `_out/`（`site: 'https://justin-hg.github.io'`、`base: '/ai-skill-course/learn'`）。
2. **Markmap v1 选型**：仅用 `@markmap/core` + `@markmap/view` 1.1.2（API 见 https://markmap.js.org/docs/migration ），默认展开 2 级、随 Starlight `data-theme` 切色。
3. **中文分词搜索**：Starlight 配置 `locales: { root: { label: '简体中文', lang: 'zh-CN' } }` 启用 Pagefind 中文分词。
4. **双层体积闸门与 YAML 校验**：YAML 用 `docsSchema({ extend })` 构建期强校验；全仓由 `scripts/guard-check.ps1` 守门（0 视频、>2MB 仅豁免 `scripts/guard-legacy-allowlist.txt` 内 2 张存量旧图），`site/` 内由 S3 Node 脚本守门（0 视频、不允许 >2MB、单 widget >10KB 告警、孤儿检测、生成 `site/public/llms.txt`）。
5. **Obsidian 兼容**：正文默认 `.md`（Obsidian 原生直读），仅需嵌 `<WidgetEmbed />` 的课用 `.mdx`。
6. **响应式小窗**：`<WidgetEmbed />` 用 `max-width: 100%; aspect-ratio: 620 / 275`（大屏 620×275、零滚动条、带全屏按钮，手机不撑破）。
7. **本地钩子耗时**：Windows 上 `sh` 启动存在固定开销，目标 ≤0.3s、硬红线 ≤1s，实测值写入交付回执。
8. **模板生效范围**：`.github/` 模板仅在默认分支（`gh-pages`）网页生效，合入前建单统一走 `gh issue create --body-file`。

## 目录约定与内容/Widget 契约
- **目录隔离**：Starlight 工程置于 `site/`（`site/src/content/docs/<学科>/<概念>.md(x)`、`site/public/widgets/<id>.html`、`site/public/llms.txt`、`site/src/components/WidgetEmbed.astro`、`site/migration_manifest.json`、`site/scripts/`），根目录旧站文件原样保留不动。
- **学科与排序**：一级目录名即学科（匹配 `^[a-z0-9-]+$`，S3 校验；S1 先建 `ai-agent`、`anime`）；排序用 Starlight 自带 `sidebar.order`。
- **`docsSchema({ extend })` 最小 3 字段**：`summary: z.string().min(10).max(160)`（必填，供 `llms.txt` 与导图）、`widgets: z.array(z.string().regex(/^[a-z0-9-]+$/)).default([])`、`legacy_source: z.string().optional()`（记录旧站来源 URL 与锚点）。
- **Widget 引用与运行壳**：仅在 `.mdx` 中写 `<WidgetEmbed id="<id>" title="<可选>" />`，组件内用 `import.meta.env.BASE_URL + 'widgets/' + id + '.html'` 拼路径；统一微型画布运行壳固定放 `site/public/widgets/_shell/shell.js` 与 `shell.css`（widget 用 `./_shell/...` 引用），`_` 前缀不入孤儿检查、不计 10KB 告警（10KB 仅计单个 `<id>.html`）。
- **S3 孤儿与引用铁律**（任一违背非 0 退出）：① 正文正则 `<WidgetEmbed\s[^>]*id="([a-z0-9-]+)"` 与 frontmatter `widgets` 双向完全一致；② `widgets` 所指文件必须存在；③ `site/public/widgets/` 下非 `_` 开头 `.html` 未被任何课引用即判孤儿。

## 阶段拆解（S1–S7）
| 阶段 | 范围 | 硬验收 |
|---|---|---|
| **S1 骨架** | `site/` 素颜 Starlight + `zh-CN` + `base: '/ai-skill-course/learn'` + `ai-agent`/`anime` 各 2 节样板课 | 本地 `npm.cmd run build` 通过；Pagefind 中文搜中样板课 |
| **S2 CI** | `ci.yml`（PR/push `work-pc/v2` 仅构建上传合成产物）+ `deploy.yml`（`release-v2-*` tag 触发，按 5 步组装规则） | Actions 绿；产物含根 `index.html`、`learn/index.html`、`learn/build-info.json`；ruleset 绑 build check |
| **S3 0 档脚本** | `docsSchema` 3 字段 + Node 脚本（学科目录名/Widget 3 条铁律/`site/` 体积与 10KB 告警/`llms.txt`） | 故意写错 YAML/孤儿动画/缺文件均报错退出；正常态产出 `llms.txt` |
| **S4 交互壳** | `<WidgetEmbed />` + `_shell/shell.js` & `shell.css` + 2 个 demo widget（~6–10KB） | 620px 与 375px 宽度均零滚动条，全屏按钮可用 |
| **S5 学科导图** | 脚本从目录生成导图数据 + `@markmap/view` 客户端渲染 | 节点点击直达对应课程；明暗主题清晰可读、默认展开 2 级 |
| **S6 首批迁移** | `migration_manifest.json` + Chromium 自动化冒烟 + 第 1 批 10–15 课迁移（旧站存量文件完全不动） | 冒烟全绿、manifest 100% 对应、旧站原页无损 |
| **S7 Release** | 用户拍板后依次：① Pages 来源切 Actions；② `github-pages` environment 加 `release-v2-*` 规则；③ 推首个 release tag | 旧站抽样 URL 全 200，`/learn/` 线上可访问且中文搜索可用 |

## 风险与回滚
- v2 所有文件仅存放在 `work-pc/v2`，**绝不改写 `gh-pages` 分支**。回滚只需在仓库 Settings → Pages 一键切回「从 `gh-pages` 分支 `/` 根目录发布」，旧站立即可用、零数据丢失。

## 冷审记录（1 轮封顶 · 已闭环）
- **审阅口径**：独立空房间 1 轮 Blocker-Only 冷审（Implementation Readiness 视角），完整报告见 `scratch/cold-review.md`，检出 3 个 P0 并全部收口：
  - **P0-1**：弃用 `workflow_dispatch`，改由 `release-v2-*` tag 触发 `deploy.yml`，锁定 `git archive origin/gh-pages` 5 步合成规则与 S7 前置条件，回滚不改写 `gh-pages`。
  - **P0-2**：删除 S6 旧图压缩任务以守住旧站零改动，明确全仓（`guard-check.ps1` + 2 图豁免清单）与 `site/`（S3 Node 脚本）双层体积闸门。
  - **P0-3**：补齐目录决定学科、`docsSchema` 3 个扩展字段、`<WidgetEmbed id>` 匹配正则、`_shell/` 固定路径与 S3 孤儿检测 3 条铁律。
