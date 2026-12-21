# 第 13 课：蜂巢传呼总机 —— 跨 Agent 主动唤醒与防积压

> **所属模块**：模块 05 · 多智能体工程与系统架构进阶  
> **互动游戏页**：[在线玩蜂巢传呼总机](https://justin-hg.github.io/ai-skill-course/comm-wakeup-game.html)（本地：`../../comm-wakeup-game.html`）

## 一句话核心
**被动等睡着的 AI 自己去看信箱永远会失联！多 Agent 协作必须改成“主动敲门唤醒 + 续接原会话 + 事务出件箱防丢信”。**

## 5 个核心概念
1. **`Pull vs Push Wakeup`（被动信箱 vs 主动敲门）**：睡着的 AI 不会主动刷信箱，必须由总线主动推送唤醒。
2. **`Stateful Session Resume`（有状态会话续接）**：按原会话 ID 叫醒续聊，告别“每次叫醒都失忆的临时工”。
3. **`Transactional Outbox`（事务出件箱）**：发消息与待唤醒记录在同一数据库事务里原子落盘，对方离线也能诚实回执重试、绝不丢信。
4. **`Auto-Steer & Preempt`（自动直投防积压）**：忙时自动直投或急件优先抢占，告别消息排死队。
5. **`HITL Config Guard`（私有配置人工审批锁）**：改动本机客户端私有配置文件前，必须先经你本人授权并留备份。
