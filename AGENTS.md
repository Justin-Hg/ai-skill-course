# AGENTS.md · ai-skill-course 工程协作规程

> 流程唯一真源：https://justin-hg.github.io/ai-skill-course/playbook/index.html （Step 0–7）

## 1. 两行工程化总控公式
```text
Flow: Idea → ColdSpec(1x,P0) → Freeze(Tag) → Issue+WT → Smoke → Polish → Release
Guard: OutOfScope ∧ Diff≤Scope ∧ PreCommitHook ∧ (0 P0 → ShipGate) ∧ Cleanup
```

## 2. 分支与 Worktree 规则
- `gh-pages`：旧站只读备份与回滚基线（`protect-gh-pages` 规则集，严禁直推，必走 PR + Code Owner 签字）。
- `main`（默认主干）与 `work-pc/v2`（集成主干）：均启用保护锁（禁直推/强推、必走 PR + Code Owner + `build` 含真 Chrome 冒烟必过）；新工单默认 PR 合入 `main`（附 `Closes #N` 自动销单）。合并策略默认 **Squash**（删本地分支前须确认 `git diff --quiet` 且远端已删再用 `git branch -D`）；留细粒度历史用 **Merge**，纯自用单线用 **Rebase**。
- 每张子单开独立分支 `work-pc/iss-<N>-<slug>` 与工位 `<工作区>/_runtime/worktrees/ai-skill-course/iss-<N>-<slug>`；PR 合入后必须及时清理 worktree 与本地/远端分支（Cleanup）。

## 3. 提交、验货与急救红线
- 遵循 **Conventional Commits**，严守四格流：仅精准 `git add` 本单文件 → `git commit` → `git push`，推送后用 `git ls-remote origin <branch>` 核对 7 位 SHA 与本地一致。
- **Ref-Only 交接**：跨 AI 沟通、Issue、PR、黑板只写环境变量名（如 `$API_KEY`），严禁明文密钥或本机绝对路径。
- **Git 急救与防改写历史**：未推 `reset` / 已推 `revert` / 误删 `reflog` / 单文件 `restore` / 查凶 `bisect+blame` / 误传密钥先吊销再 `filter-repo`；覆盖文件或改历史必先问人并建备份 tag/branch；同错连试 3 次未果触发三振熔断并回退基线。

## 4. 课程演进与三档深挖规范
- **广度对齐路线图**：新专题先查 `/learn/` 全院路线图与 `llms.txt` 定位归属，避免重复造课；组件与构建脚本严守零业务词热插拔红线。
- **深度原地进抽屉**：针对已点亮课程的进阶追问与实战细节，优先扩充至对应课底 `<details class="deep-dive">` 折叠抽屉，保持上半屏 1 分钟微课轻量易读。
- **零散追问进蓄水池**：跨课零散新疑问先记入蓄水池，同一主题累计满 3 次再升格为正式新课；规则类文档改动一律原地合并重写（Rule Compaction），严禁文末贴补丁。

## 5. PR 范围、媒体红线与本地铁闸
- **范围与合并纪律**：Issue 顶部写明 `OutOfScope`；`Diff ≤ Scope` 不动无关模块；聊天口头“通过”不算数，以 GitHub PR Approve 为准；返工仅更新原 PR 严禁擅自合并；须满足 `0 P0` 与真实冒烟全绿（ShipGate）。
- **媒体与钩子**：禁提交大视频（`.mp4/.mov/.wav/.m4v/.avi/.mkv`）、>2MB 文件、`node_modules/`、`dist/`、`.env`（`.env.example` 除外）；钩子模板位于 `scripts/hooks/`，首次克隆按其 README 复制到 `.git/hooks/`（勿设 `core.hooksPath`）；提交与收尾前跑通 `powershell -NoProfile -ExecutionPolicy Bypass -File scripts/guard-check.ps1`。

## 6. 分级审查上线门（Review Gate）
- **L1 本地自查**：跑通 `guard-check.ps1`、构建与本地冒烟。
- **L2 空房间复审**：全新上下文子代理仅拦 P0（bug/边界/回归/安全），报告落 `scratch/`、回执 ≤5 行。
- **L3 CI 门禁**：`ci.yml` 构建与真 Chrome 冒烟为 PR 必过门禁。
- **L4 人工精审**：只判业务语义与 `Diff ≤ Scope`，在 GitHub 正式 Approve/Squash 合并。
- **L5 快速回滚**：随时一键切回 `gh-pages` 或 `git revert` 对应 Squash 提交。
- **分级路由**：仅改课程正文/文案走 `L1+L3+L4`；改 `site/` 配置、`.github/`、钩子/脚本或部署必走 `L1–L5`。

## 7. 多 AI 并行、工单与权限分级
- **并行隔离**：只读调研分身共享当前目录；写文件分身先声明单文件唯一归属（Ownership Split），并行改核心代码各自开 `work-pc/iss-*` worktree，严禁自造锁工具。
- **权限分级**：绿灯（只读/改草稿/本地测试）合并静默跑完；黄灯（整体方案/大改动）先亮 1 页蓝图确认；红灯（删文件/`git rm`/推或改 `gh-pages`/`main`/切 Pages/外发/花钱）必单独弹窗确认。
- **工单与销单**：1 AI 认领 1 单（评论 `claimed-by: <AI名> · work-pc/iss-<N>-<slug>`），PR 写 `Closes #N`；合入非默认分支时手动 `gh issue close <N> -c "Merged via PR #<P> (<7位sha>)"`，收尾追加一行至 `solo-multi-ai-team/records/`；断网先记 `<工作区>/_runtime/工单板.md`。标签 `P0`（首发必需）与审查 `P0`（阻塞漏洞）分属两套口径，切勿混淆。
