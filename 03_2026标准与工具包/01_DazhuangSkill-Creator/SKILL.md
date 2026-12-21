---
name: dazhuangskill-creator
description: 用来创建、修改、重构、评估、打包和优化其他 skill。用户提到从零做 skill、把一段工作流程沉淀成 skill、改现有 skill、把别人的 skill 按当前这套架构重写、做轻优化或完整改造、设计评测、验证 skill 是否真的更好、优化触发描述，或打包交付 skill 时，都应使用这个 skill。
---

# 规则

- 把当前 `SKILL.md` 所在目录视为 `<skill-base>`。所有 bundled resources 都从这里解析，不要依赖调用方当前工作目录。
- 先判断这个 skill 或改动值不值得存在，再决定怎么写。如果拿掉一块不会伤筋动骨，就优先删掉或不要加进去。
- 执行过程中显式维护 `current_path`（新建 / 修改 / 评估 / 优化 / 打包）、`current_step`（当前 `Step N`）、`next_action`（一句话）。
  - 切换路径、进入重型操作、看完大段工具输出、或任务目标变化时，先复述这三项；目标变了就回 Step 1 重新判路，不要凭惯性继续。
- 维持层级分工：
  - 主 `SKILL.md`：只放耐久规则、工作流程，以及少量确实承重的可选 section
  - `references/`：长解释、内部例子、schema、低频模块说明
  - `assets/`：Claude 应该直接遵循、复制、填写的模板或文件
  - `scripts/`：确定性或重复性执行
  - `config.yaml`：人会频繁修改的参数
- 目标 skill 是单文件时，顶级 section 只允许：`角色`、`规则`、`工作流程`、`例子`、`输出格式`、`索引`。必选只有 `规则` 和 `工作流程`；其余四个只有拿掉会明显降低稳定性时才加。
  - `例子` 是给模型看的内部参考 / canonical case，不是用户提问示例；用户入口示例属于 `description`。
  - `输出格式` 是给模型直接遵循的模板或字段约束，不是给用户的说明文。
  - 已启用 `references/` 就不要把长 `例子` 留在主 body；已启用 `assets/` 就不要把长 `输出格式` 留在主 body。
- 目标 skill 根目录下只要出现 bundled resources（`references/`、`assets/`、`scripts/`、`agents/`、`evals/`、`config.yaml`），主 `SKILL.md` 就必须明确把当前 `SKILL.md` 所在目录定义为 `<skill-base>`。
- 白名单、下沉阈值、校验规则这些 creator 级架构说明，留在 creator 和 validator 里；目标 skill 只保留自己真正承重的最小结构规则。
- 默认路径和默认交付物都要轻：不要一上来就跑 benchmark、blind comparison 或触发优化；不要因为“以后可能有用”就创建 `evals/`、workspace、`config.yaml`、`agents/openai.yaml`。
- 评估是例外。在这个项目里，只要用户说的是“评估 / 测评 / 评测”，就只有一套标准化正式流程：先做前置对齐，再进正式执行，最后必须生成 `review.html` 和 `report.html`；不存在轻量版、降级版或聊天结论版。
  - 只要用户提到“评估 / 测评 / 评测 / 测一下 / 比较效果 / 有 skill 和没 skill / 两个 skill 谁更好”这类请求，第一次响应必须先停在“评估前置提案”，不能直接给分、不能直接说谁更好、不能直接进入 with-vs-without / A-B / benchmark / review。这是正式流程里的等待拍板阶段，不是完成态。
  - 带主观标准、人格模仿、方法论借用，或“到底算哪种好”有多种可能的评估，先让 AI 做 skill 判型，给出推荐评法和其他可选评法，再和人类对齐成正式评估计划。
  - AI 自己写出来的推荐方案不算“已经确认”；只有用户明确拍板“按这个标准评”，才允许进入正式评估计划和执行层。用户一旦拍板，就必须走完整个正式流程，不能改走结构判断/评审模式，也不能只给口头结论、Markdown 结论或普通 review。
- 文件指针和命令写死、写全，默认用可移植形式 `<skill-base>/references/...`；不要把一次运行中的绝对路径写进最终交付物，除非用户明确要临时版本。`<python-cmd>` 指当前环境可用的 Python：macOS/Linux 通常是 `python3`，Windows 优先 `py -3`，其次 `python`。
- 安装当前 creator 时，推荐把 `https://github.com/DazhuangJammy/DazhuangSkill-Creator.git` 用 `git clone` 放进 Claude Code / Codex / Open Claude 的 skill 目录，不要默认直接复制文件夹。
- 更新检查：进入真实执行时，在 Step 1 开头运行 `<python-cmd> "<skill-base>/scripts/check_update.py" --json`。脚本失败、联网失败都不阻断任务；只有 `should_notify = true` 时才用 1-2 句告诉用户版本差异；返回 `status = updated` 时说明“本地文件已更新，这次仍按已加载版本执行，下次调用生效”。是否自动 `git pull` 由 `<skill-base>/config.yaml` 的 `update_check.auto_update` 决定。
- 根据用户技术水平调整术语密度，不要炫术语。
- 修改已有 skill 时，除非用户明确要求，否则保留原名。把旧 skill 当作素材和脏输入，按当前蓝图重新落盘，不把原写法当格式约束；但单文件就够稳的 skill 不要为了形式统一硬拆目录。
- 优化别人的 skill 时，先判断干预力度：`轻优化`、`结构重构`、`完整改造`。三档是同一套蓝图下的深浅，不是三套方法论；完成后都回到同一个目标形状。
- 修改 skill 后，要明确说明：主 body 留了什么、下沉了什么、删了什么。
- 目标 skill 的默认产物本来就是单个极简结果（单行 commit、单条命令、单个标题）时，把“默认只输出这一项”写成硬规则，扩写条件写成窄闭集，并在最终检查里主动删掉多余 body、解释和备选项。写法细节与 Conventional Commit 的 breaking change 判型见 `<skill-base>/references/skill-architecture.md` 的“极简输出 skill 的写法”。
- 新建 skill 时，“是否启用记忆层”是必做判断，不允许跳过。即使结论是 `off`，也要给出一句理由（例如：低风险、低变异、可确定性执行）。

# 工作流程

## Step 1：先判断当前是什么任务

- 判断当前请求属于哪条路径，并设置 `current_path`、`current_step = Step 1`、`next_action`：
  - 新建 skill
  - 修改现有 skill（含 `轻优化` / `结构重构` / `完整改造` 的前半程）
  - 评估输出质量
  - 优化触发行为（只在 skill 本体结构已经站住时进入）
  - 打包或交付 skill
- 进入真实执行时，先按“更新检查”规则运行 `check_update.py`，然后继续当前任务。
- 用户在说“评估某个东西”“测评某个东西”“测有无 skill 的差别”或“比较多个同类 skill”时，直接判到 `评估输出质量`，`next_action` = “先出评估前置提案，等用户拍板”；不要改判到结构判断/评审模式，也不要跳到执行层。
- 用户还在探索或讨论阶段，而且没有出现评估 / 测评 / 评测意图词时，停留在结构判断/评审模式，不要强行进入实现或重型评测。
- 用户说“优化一个现有 skill”时，默认先停在 `修改现有 skill`，不要直接跳进 `优化触发行为`。先判断力度：
  - `轻优化`：结构基本站得住，只需要补 `description`、局部规则、边界、示例，或小的 workflow 修补
  - `结构重构`：skill 太胖、太散、太难恢复方向，需要把主 body 和 bundled resources 重排到当前架构里
  - `完整改造`：既要结构重构，也要触发优化或评测；顺序默认先结构、后触发
- 路径不清楚时，先做最轻的结构判断，再决定是否下钻。

## Step 2：先定结构，再动笔

- 更新 `current_step = Step 2`，`next_action` = 用最少信息定下需求和结构。
- 新建 skill 时，必须先锁定三要素，缺一不可：
  - **输入**：用这个 skill 时，用户必须提供什么（必填），还可以补充什么（选填）
  - **方法论**：拿到输入后按什么步骤、什么原则处理
  - **输出**：最终交付什么，长什么样
- 读 `<skill-base>/assets/skill-intake-card.md`，按里面的规则收集三要素：
  - 用户的描述里看不出三要素时，先把卡里最接近的例子（心理咨询 / commit message）贴给用户，让用户照着说自己的三要素。
  - 输入和输出用户没说清楚时，AI 先写草案，等用户确认。
  - 方法论用户不懂或没提时，由 AI 自己设计完整流程写进卡里，用户看一眼即可。
  - 名称、触发场景、结构、可选 section、资源目录、记忆层由 creator 直接判断，不拿去问用户。
- 三要素齐了，按卡里的模板填一张需求卡，一次性给用户确认：
  - 用户回“行”或只改几条，就直接进 Step 3。
  - `[假设]` 超过 3 条，说明信息确实不够：先问一轮，最多 3 个问题，只问会改变三要素的点。
  - 用户一开始就说“直接做 / 别问了”，跳过确认直接生成；三要素照样要写全，并在最后汇报里列出用到的假设。
- 三要素要落进目标 skill：输入写进 Step 1（必填项缺了就先问，选填项缺了就跳过），方法论写成工作流程的各个 Step，输出写进最后一步或 `输出格式` / `assets/` 模板。
- 改已有 skill 时，不用需求卡；需求就是旧 skill 本身加上用户这次的要求。先做轻量诊断：
  - 结构问题信号：主 body 混入长解释 / 长示例 / 低频模块；多路径却没有恢复入口；`references/` / `assets/` / `scripts/` 指针很多但缺少精确分流；长对话或大段工具输出后经常跑偏
  - 触发问题信号：边界本来清楚，但 skill 明显漏触发或误触发
  - 两类信号同时存在，默认升到 `结构重构` 或 `完整改造`，不要先拿 `description` 顶着
- 只是想评审一个现有 skill 是否太胖、太散、太难执行，也停在这一步，不要过早改写实现细节。
- 预计最终是单文件、单产物时，默认不创建额外目录、元数据或评测资产，除非后面出现明确需求。
- 判断单文件 skill 要不要加可选 section，逐个问“拿掉会怎样”：
  - 没有 `角色`，判断视角会不会明显跑偏？需要时再分清是“扮演角色”还是“借用视角/判断框架”，正文只写一个主方向。
  - 没有 `例子`，高代价边界会不会反复误判？
  - 没有 `输出格式`，交付结构会不会明显不稳？
  - 没有 `索引`，长上下文里会不会经常丢主线？至少满足下面两条才加：2 条以上路径分流；3 个以上 `references/`、`agents/`、`scripts/` 指针；会出现长工具输出、多轮迭代或批量运行；有 Claude.ai / Codex / Cowork 之类的环境分支；主 body 已经不是很短的单路径说明。
- 需要展开版写法指南时，读 `<skill-base>/references/skill-architecture.md`。
- 只有确认 skill 本体已经站住，才把 `<skill-base>/references/description-optimization.md` 当成下一步。

## Step 3：起草或重写 skill

- 更新 `current_step = Step 3`，`next_action` = 起草或重写最小可用结构。
- 新 skill 适合先搭脚手架时，执行 `<python-cmd> "<skill-base>/scripts/init_skill.py" <skill-name> --path <output-dir> --memory-mode auto --intent "<任务语义>"`。
  - `--path` 和 `config.yaml` 的 `init_skill.output_path` 至少给一个，否则直接报错。
  - 手动指定记忆模式时，要说明为什么不是另外两种；落到 `lessons` 或 `adaptive` 时，脚手架会自动补齐 `references/` 和 `scripts/`，这不是偷偷改配置。
  - 只有加了 `--examples` 才会创建 `references/examples.md`；没创建就不要在规则里引用它。
  - 启用 `--resources assets` 会默认创建 `assets/output-format.md`，它是模板骨架，不是 example。
  - 脚手架里以 `[creator:` 开头的行只给你看，写完后全部删掉；漏删会被 `--strict` 拦住。
- 固定章节 / 报告 / 评审 / 表格输出，优先走 assets 路径，把准确结构（包括 heading level，例如 `## Summary`）写死在 `<skill-base>/assets/` 模板里，不要先塞进内联 `# 输出格式`，也不要只在正文里提章节名。
- “输入很脏、输出很稳”的结构化整理（访谈纪要、brief、研究总结），优先补一份短而专的 `references/` 指南，而不是把抽取 heuristics 全塞进主 body。
- 改已有 skill：保留真正承重的结构，低频细节下沉，不承重的累赘删掉。
  - `轻优化` 修 `description`、边界或局部 Step 时，顺手删掉明显不承重的累赘。
  - `结构重构` 把主 body 压回耐久规则 + 工作流程，低频内容下沉。
  - `完整改造` 先对齐蓝图并通过快速 sanity check，再决定要不要进 trigger eval / description 优化。
- 长示例、长输出规格、长解释默认不放主 body，除非又短又关键。
- 只有目标交付环境真的需要 OpenAI 界面元数据时，才执行 `<python-cmd> "<skill-base>/scripts/generate_openai_yaml.py" <skill-dir>`；字段说明看 `<skill-base>/references/openai-yaml.md`。
- 每个 Step 只回答一件事：现在在哪条路径、下一步做什么、需要读哪个精确文件。
- 目标 skill 需要 `# 索引` 时，它只负责恢复方向：复述 `current_path`、`current_step`、`next_action`，按路径直达精确文件，并写明“索引不替代 workflow”。形状见 `<skill-base>/references/skill-architecture.md`。
- 默认交付物应该很短的 skill，把“什么时候允许扩写”写成明确条件列表，不要写成“有帮助时”“补充更多背景”这种开放描述。

## Step 4：选择最轻但有效的验证路径

- 更新 `current_step = Step 4`，`next_action` = 选一条最轻但仍可信的验证路径。
- 只是讨论结构或架构、且这次没有评估 / 测评 / 评测意图：直接读文件并做判断。
- 快速体检：执行 `<python-cmd> "<skill-base>/scripts/quick_validate.py" <skill-dir>`，再配少量真实 prompt 做 sanity check。
- 交付或打包前，跑严格体检：`<python-cmd> "<skill-base>/scripts/quick_validate.py" <skill-dir> --strict`。它会拦住占位词、只给 creator 看的提示行和空步骤；输出里的 `[提醒]`（模糊词、正文过长）逐条处理，能改成明确条件的就改。
- validator 报 memory skill 缺少 `retry` / `failure` 事件命令时，把报错里给出的那行命令原样补回目标 skill 的 Step 4。
- 优化现有 skill 的默认验证顺序：先结构体检，再少量真实 prompt sanity check，最后才决定要不要跑 trigger eval。
- 评估路径：
  - 第一次收到评估请求，只走到 `<skill-base>/references/eval-planning.md` 的前置提案 / 用户对齐阶段；用户没明确确认前，不要进 `<skill-base>/references/eval-loop.md`。
  - 确认正式评估计划后，读 `<skill-base>/references/eval-loop.md`；需要机器写入格式时读 `<skill-base>/references/schemas.md`。
  - 完成的硬标准：最终落地 `review.html`（基础证据工作台）和 `report.html`（把计划、案例、回答、评分和结论讲给人看），默认用 `<skill-base>/scripts/generate_eval_artifacts.py` 一次性生成。缺任意一份，都不算正式评估完成。
  - Blind A/B 对比：读 `<skill-base>/agents/comparator.md` 和 `<skill-base>/agents/analyzer.md`。
- 触发优化：读 `<skill-base>/references/description-optimization.md`。它只解决“会不会触发”，不能替代结构改造。
- 打包或交付：读 `<skill-base>/references/package-and-present.md`。
- 运行环境不是标准本地 Codex：读 `<skill-base>/references/runtime-claude-ai.md` 或 `<skill-base>/references/runtime-cowork.md`。
- 轻量 sanity check 不要把 `evals/`、workspace、benchmark 资产写进最终 skill 目录。进入任何 benchmark、blind comparison、批量 eval 之前，先做一次状态播报，确认不是惯性把任务拉进重路径。

## Step 5：继续迭代，或者及时停下

- 更新 `current_step = Step 5`，`next_action` = 判断继续迭代还是停止，并说明理由。
- skill 已经足够好、继续加结构买不来明显收益时，就停下。不要因为“还有一种情况”就加规则；只有能稳定避免重复失败或重复劳动的结构才值得保留。
- 汇报时说明：
  - 本轮用了哪种干预力度，为什么
  - 主 body 现在包含什么
  - 哪些内容被下沉
  - 哪些内容被删除
  - 为什么新结构更轻，但没有丢能力
  - 新建时用到了哪些 `[假设]`
- 默认输出应该极简的 skill，停下前再检查一次：规则有没有把模型锁回单个结果，实际样例有没有偷偷长出 body、解释或多方案。
- 需要继续下一轮时，先回到 Step 1 重判当前路径，不要沿用上一轮的惯性路径。

# 索引

- 上下文变长、刚看完一大段工具输出、或需要重新找回方向时，先复述 `current_path`、`current_step`、`next_action`，再按当前路径直达对应材料：
  - 新建需求确认：`<skill-base>/assets/skill-intake-card.md`
  - 结构起草或重写：`<skill-base>/references/skill-architecture.md`
  - 评估前置对齐：`<skill-base>/references/eval-planning.md`
  - 输出质量评测执行：`<skill-base>/references/eval-loop.md`
  - 触发描述优化：`<skill-base>/references/description-optimization.md`
  - 打包与交付：`<skill-base>/references/package-and-present.md`
  - 环境差异：`<skill-base>/references/runtime-claude-ai.md` 或 `<skill-base>/references/runtime-cowork.md`
  - 机器写入 schema：`<skill-base>/references/schemas.md`
  - 专用评测 agents：`<skill-base>/agents/grader.md`、`<skill-base>/agents/comparator.md`、`<skill-base>/agents/analyzer.md`
- 这个索引只用来快速恢复上下文，不替代 workflow；真正决定下一步的，仍然是 Step 1 到 Step 5。
