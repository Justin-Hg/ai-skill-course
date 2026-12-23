# AGENTS.md · ai-skill-course 工程协作规程

> 流程唯一真源：https://justin-hg.github.io/ai-skill-course/playbook/index.html （Step 0–7）

## 1. 两行工程化总控公式
```text
Flow: Idea → ColdSpec(1x,P0) → Freeze(Tag) → Issue+WT → Smoke → Polish → Release
Guard: OutOfScope ∧ Diff≤Scope ∧ PreCommitHook ∧ (0 P0 → ShipGate) ∧ Cleanup
```

## 2. 分支与 Worktree 规则
- `gh-pages`：线上发布分支，**严禁直推**（仅在用户明确拍板后按 Release 流程处理）。
- `work-pc/v2`：v2 重构集成主干，所有工单 PR 合入此分支，默认采用 **Squash** 合并。
- 每张子单独立开分支与隔离工位：
  - 分支名：`work-pc/iss-<N>-<slug>`
  - 工位路径：`<工作区>/_runtime/worktrees/ai-skill-course/iss-<N>-<slug>`
- **Cleanup**：PR 合入后必须及时删除对应 worktree 与本地/远端任务分支。

## 3. 提交与上云验货（四格流转）
- 提交信息遵循 **Conventional Commits**（如 `feat(site): ...`、`chore(guard): ...`、`docs(spec): ...`）。
- 严格执行四格流：`git add` 仅精准挑选本单相关文件（禁止盲目全加半成品）→ `git commit` → `git push`。
- 推送后必须用 `gh repo view --web` 或 `git ls-remote origin <branch>` 核对远端最新 7 位 Commit ID 与本地一致。
- **Ref-Only 交接**：跨 AI 沟通、Issue、PR、黑板中只写环境变量名（如 `$API_KEY`），严禁出现明文密钥或本机绝对路径。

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
