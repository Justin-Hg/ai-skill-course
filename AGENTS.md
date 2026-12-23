# AGENTS.md · ai-skill-course 工程协作规程

> 流程唯一真源：https://justin-hg.github.io/ai-skill-course/playbook/index.html （Step 0–7）

## 1. 两行工程化总控公式
```text
Flow: Idea → ColdSpec(1x,P0) → Freeze(Tag) → Issue+WT → Smoke → Polish → Release
Guard: OutOfScope ∧ Diff≤Scope ∧ PreCommitHook ∧ (0 P0 → ShipGate) ∧ Cleanup
```

## 2. 分支与 Worktree 规则
- `gh-pages`：旧站只读备份与一键回滚基线，已启用 `protect-gh-pages` 全套规则集（**严禁直推**，必走 PR + Code Owner 签字）。
- `main`（默认受保护主干）与 `work-pc/v2`（集成主干）：均已启用规则集（禁直推/强推、必走 PR + Code Owner + `build` 必过门禁）；后续新工单默认提 PR 合入 `main`（附 `Closes #N` 自动销单）。合并策略选型：多 AI / 单人仓默认 **Squash**（删本地分支前须确认 `git diff --quiet` 为空且远端已删再用 `git branch -D`）；需留细粒度提交史用 **Merge**；仅纯自用单线分支才用 **Rebase**。
- 每张子单独立开分支与隔离工位：分支 `work-pc/iss-<N>-<slug>`，工位 `<工作区>/_runtime/worktrees/ai-skill-course/iss-<N>-<slug>`。
- **Cleanup**：PR 合入后必须及时删除对应 worktree 与本地/远端任务分支。

## 3. 提交与上云验货（四格流转）
- 提交信息遵循 **Conventional Commits**（如 `feat(site): ...`、`chore(guard): ...`、`docs(spec): ...`）。
- 严格执行四格流：`git add` 仅精准挑选本单相关文件（禁止盲目全加半成品）→ `git commit` → `git push`。
- 推送后必须用 `gh repo view --web` 或 `git ls-remote origin <branch>` 核对远端最新 7 位 Commit ID 与本地一致。
- **Ref-Only 交接**：跨 AI 沟通、Issue、PR、黑板中只写环境变量名（如 `$API_KEY`），严禁出现明文密钥或本机绝对路径。
- **Git 10 秒急救矩阵与防改写历史红线**：未推用 `reset` / 已推用 `revert` / 误删查 `reflog` / 单文件用 `restore` / 查凶用 `bisect+blame` / 误传密钥先吊销再 `filter-repo`；动手前先评估对未提交改动影响，凡覆盖文件或改写历史必先问人并建备份 tag/branch 作退路；施工同错连试 3 次未果触发三振熔断并回退基线。

## 4. PR 审阅与范围红线
- **OutOfScope**：每张 Issue 顶部必须写明本期不做项。
- **Diff ≤ Scope**：PR 仅修改本单声明的文件，不顺手重写无关模块。
- **AI 说通过 ≠ 正式 Approve**：聊天框口头“通过”不算数，必须以 GitHub PR 页面状态为准。
- **返工禁擅自合并**：按审阅意见返工时，只更新原 PR 并等待确认，严禁自行点击合并。
- **ShipGate**：必须满足 `0 P0` 且本地/CI 真实冒烟全绿后方可合入与发版。

## 5. 本地铁闸钩子与媒体红线
- 严禁将大视频（`.mp4/.mov/.wav/.m4v/.avi/.mkv`）、超过 2MB 的文件、`node_modules/`、`dist/`、`.env`（`.env.example` 除外）提交入 Git 仓；大视频一律使用外链或 R2 对象存储。
- 受版本管理的钩子模板位于 `scripts/hooks/`，首次克隆或换机请按 `scripts/hooks/README.md` 复制到 `.git/hooks/`（勿配置 `core.hooksPath` 避免切换旧分支失效）。
- 每次提交前与收尾前可运行 `powershell -NoProfile -ExecutionPolicy Bypass -File scripts/guard-check.ps1` 执行 0 档确定性安检。

## 6. 分级审查上线门（Review Gate）
- **L1 本地自查**：写码会话先自查，跑通 `scripts/guard-check.ps1` 与本地构建/冒烟。
- **L2 空房间复审**：派全新上下文子代理复审 diff，仅拦 P0（bug/边界/回归/安全），报告落 `scratch/`、回执 ≤5 行。
- **L3 CI 门禁**：S2 落地后 `ci.yml` 构建检查成为 `work-pc/v2` PR 合并必过门禁。
- **L4 人工精审**：打开 Files changed 只判业务语义与 `Diff ≤ Scope`，在 GitHub 正式 Approve/合并（默认 Squash）。
- **L5 快速回滚兜底**：线上随时一键切回 `gh-pages` 分支发布，或 `git revert` 对应 Squash 提交。
- **分级路由**：仅改课程正文/文案的 PR 走 `L1+L3+L4`；改 `site/` 配置、`.github/`、钩子/脚本或部署的 PR 必走 `L1–L5` 全链路。

## 7. 多 AI 并行与权限分级
- **并行隔离（严禁自造锁工具）**：只读调研分身直接共享当前目录；写文件分身须先在 Issue 或 prompt 声明文件归属清单（Ownership Split，单文件唯一归属）；并行改核心代码时各自开 `work-pc/iss-*` worktree，合入 `work-pc/v2` 后统一跑 `guard-check.ps1` 与 CI。
- **权限分级**：
  - 绿灯（只读、项目内改草稿、本地测试）：合并成极简脚本一次静默跑完。
  - 黄灯（整体方案/大改动）：先给 1 页蓝图确认方向。
  - 红灯（删文件、`git rm`、推送或改设置 `gh-pages`/`main`、切换 Pages 来源、对外发布或发信、花钱）：必须单独弹窗确认。
- **工单驱动（Issue-Driven）**：1 个 AI 只认领 1 个编号并开独立 `work-pc/iss-<N>-<slug>` 分支与 worktree；PR 必须写 `Closes #N`。
- **自动/手动销单与离线兜底**：PR 附 `Closes #N` 合入默认分支 `main` 时自动销单（若合入非默认分支如 `work-pc/v2` 则手动 `gh issue close <N> -c "Merged via PR #<P> (<7位sha>)"`），收尾同步追加一行至独立体系仓 `solo-multi-ai-team/records/`；断网时先记入 `<工作区>/_runtime/工单板.md`，联网后补建。
- **规则压缩（Rule Compaction）**：规则类文档改动一律原地合并重写，严禁在文末堆叠「补充/例外/备注」补丁。
- **优先级口径**：工单标签里的 `P0` 表示「首发必需」（`P1` 表示可延后增强），与审查报告里的「P0 阻塞漏洞」分属两套概念，切勿混淆。
- **认领格式**：认领工单时须在对应 Issue 评论 `claimed-by: <AI名> · work-pc/iss-<N>-<slug>`。
- **主干分支保护**：`main` 与 `work-pc/v2` 均已启用规则集：禁止直推和强推，必须走 PR 并通过 `build`（含真 Chrome 冒烟）与 Code Owner 签字；管理员仅保留 PR 旁路。


