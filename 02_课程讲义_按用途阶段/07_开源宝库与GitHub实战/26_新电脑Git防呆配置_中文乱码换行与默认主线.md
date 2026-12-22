# 26 · 新电脑 Git 防呆配置：防中文乱码、跨系统换行与默认 main 主线

> **所属学院**：🐙 开源宝库与 GitHub 实战学院 · ⚙️ 阶段 7 · Git 实战排雷与收口  
> **一句话解决痛点**：新电脑装完 Git 如果直接开干，中文文件名会变成八进制数字乱码、Windows 与 Mac 切换会满屏换行符假红、新仓库主分支名还和云端打架——花 10 秒用 `git config --global` 打开 3 个防呆开关，本机所有仓库永久省心！

---

## 一、本课只记 2 句话 + 2 个词

1. **`core.quotepath`（关闭中文文件名乱码）**：设为 `false` 后，Git 查状态和日志直接显示清晰中文，不再变八进制数字乱码。
2. **`git config --global`（全局防呆配置）**：一次配好防乱码、换行换算与默认 `main` 主线，整台电脑所有仓库永久生效。

---

## 二、本课新增专业词汇

| 英文术语 | 大白话翻译 | 一句话怎么用 |
| --- | --- | --- |
| `core.quotepath` | 关闭中文文件名乱码 | 设为 `false` 后，Git 查状态和日志会直接显示清晰中文文件名，不再变成八进制数字乱码。 |
| `git config --global` | 整台电脑全局防呆配置 | 一次配好 `core.quotepath=false`、`core.autocrlf` 换行换算与 `init.defaultBranch=main`，本机所有仓库永久生效。 |

---

## 三、本课 1 句实战口令（直接复制发给 AI）

```text
请帮我检查并一键配好这台电脑的 Git 全局防呆设置（git config --global）：① 把 core.quotepath 设为 false 彻底杜绝中文文件名乱码；② 按当前操作系统配好 core.autocrlf 防止跨系统换行符假冲突；③ 把 init.defaultBranch 统一设为 main，并顺便核对我的用户名与邮箱是否配齐。
```
