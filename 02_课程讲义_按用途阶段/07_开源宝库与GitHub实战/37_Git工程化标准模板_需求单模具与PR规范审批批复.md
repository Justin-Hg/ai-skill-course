# 37 · Git 工程化标准模板：需求单模具与 PR 规范审批批复

> **所属学院**：🐙 开源宝库与 GitHub 实战学院 · ➕ 深入进阶方向 K  
> **一句话解决痛点**：不管单人开发还是多 AI 协同，没有统一格式模具就会变成“需求单只写改一下页面、PR 只写改好了合并吧、批复只写看着还行”的一笔糊涂账——把极简的 `.github/ISSUE_TEMPLATE` 需求单模具与 `PULL_REQUEST_TEMPLATE.md` 交卷表放进仓库，再统一按三档标准审批批复（批准 / 仅 P0 打回 / 建议不拦合并），换人换 AI 都能永久按同一条流水线稳步运转！

---

## 一、本课只记 2 句话 + 2 个词

1. **`Issue / PR Template`（仓库自带标准填空模具）**：把 5 行极简需求单模具（`.github/ISSUE_TEMPLATE`）与 PR 交卷表（`PULL_REQUEST_TEMPLATE.md`）放进仓库；不管单人还是多 AI 提单交卷，强制填齐目标、不做项、关联单号与实测证据。
2. **`Standardized Review`（三档标准审批批复）**：PR 审批严禁写模糊的“看着还行”，固定按三档签批：`Approve`（绿灯合并）、`Request Changes`（仅因 P0 阻断打回并给修改指令）、`Comment`（非阻断建议不拦合并）。

---

## 二、本课新增专业词汇

| 英文术语 | 大白话翻译 | 一句话怎么用 |
| --- | --- | --- |
| `Issue / PR Template` | 仓库自带标准填空模具 | 把 5 行极简需求单模具（`.github/ISSUE_TEMPLATE`）与 PR 交卷表（`PULL_REQUEST_TEMPLATE.md`）放进仓库；不管单人还是多 AI 提单交卷，强制填齐目标、不做项、关联单号与实测证据。 |
| `Standardized Review` | 三档标准审批批复 | PR 审批严禁写模糊的“看着还行”，固定按三档签批：`Approve`（绿灯合并）、`Request Changes`（仅因 P0 阻断打回并给修改指令）、`Comment`（非阻断建议不拦合并）。 |

---

## 三、本课 1 句实战口令（直接复制发给 AI）

```text
我想让这个仓库不管是我单人做还是多 AI 协同，都按统一工程化标准稳定运转。请帮我在 .github/ 目录下生成两份极简（每份不超过 8 行，拒绝官僚长表）的填空模具：① ISSUE_TEMPLATE（强制带：1 句目标、本期不做项、3 条可验标准、责任人）；② PULL_REQUEST_TEMPLATE.md（强制带：Closes #单号、最小改动范围、实测验证证据与退出码）；并附 3 行 Standardized Review 审批批复规矩（Approve / 仅 P0 Request Changes / Comment 不拦合并），以后所有需求单、PR 和批复都严格照模具执行。
```
