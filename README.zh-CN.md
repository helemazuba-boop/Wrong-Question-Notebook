<h1 align="center">Wrong Question Notebook</h1>

<p align="center">
  <img src="./assets/readme/hero.webp" alt="Wrong Question Notebook" width="100%">
</p>

<p align="center">
  <a href="https://github.com/helemazuba-boop/Wrong-Question-Notebook/stargazers"><img src="https://img.shields.io/github/stars/helemazuba-boop/Wrong-Question-Notebook?style=flat&amp;logo=github" alt="GitHub Stars"></a>
  <a href="https://github.com/helemazuba-boop/Wrong-Question-Notebook"><img src="https://img.shields.io/github/license/helemazuba-boop/Wrong-Question-Notebook?style=flat&amp;color=007ec6" alt="License"></a>
</p>

<p align="center">
  <img src="./assets/readme/badges/next.svg" alt="Next.js 16">
  <img src="./assets/readme/badges/react.svg" alt="React 19">
  <img src="./assets/readme/badges/node.svg" alt="Node.js 24+">
  <img src="./assets/readme/badges/supabase.svg" alt="Backend Supabase">
  <img src="./assets/readme/badges/bun.svg" alt="Runtime Bun">
  <img src="./assets/readme/badges/mcp.svg" alt="MCP v2">
</p>

<p align="center">
  <strong>一套面向学生实际学习场景设计的开源学习辅助系统。</strong>
</p>

<p align="center">
  <a href="https://wqn.helema.cn">WQN Web</a> · <a href="https://github.com/helemazuba-boop/wqn-zectrix-note4-firmware">WQN NOTE 4</a> · <a href="https://github.com/helemazuba-boop/WQN-Knowledge-Registry">Knowledge Registry</a>
</p>

<p align="center">
  简体中文 · <a href="./README.md">English</a>
</p>

---

## 介绍 WQN

Wrong Question Notebook（简称 WQN）是一套由高中生参与设计、开发，并在实际学习过程中不断验证与改进的开源学习辅助系统。我们希望通过数字化的方式，改善学生在错题整理、知识复习、学习规划等方面的体验，为学生提供适合不同学习场景的辅助工具。

WQN 由基于 Node.js、React、Next.js 和 Supabase 构建的云端服务，以及多个不同形式的客户端组成。

- **WQN Web**：完整的网页端学习与管理界面。
- **WQN App**：基于 Android 的移动端应用。
- **WQN MCP**：面向第三方 AI 客户端的学习服务接口。
- **WQN Skills**：为具备终端执行能力的 Agent 提供另一种接入 WQN 的方式。
- **WQN NOTE 4**：目前基于 Zectrix Note 4 开发的 ESP32 墨水屏专用学习终端。

不同客户端针对不同的学习环境与交互需求设计，并共享由 WQN Cloud 管理的学习内容、学习状态与历史记录。

本仓库主要介绍 WQN Cloud、Web 应用及相关云端服务。有关专用学习终端的详细介绍，请参阅 [WQN NOTE 4 固件仓库](https://github.com/helemazuba-boop/wqn-zectrix-note4-firmware)。

## WQN 的错题思想

在实际学习中，我们发现使用传统纸质错题本不仅难以组织，还需要耗费大量精力。我们希望从易于组织、融入现有学习方式出发，设计一款适用于不同学习场景的数字错题本。

我们认为，错题是指导个性化学习的重要证据，它反映了学生在实际学习中暴露出的薄弱之处。

因此，WQN 想做的并不是单单将错题记录下来，而是深入分析其归属的知识点与解题方法，研究学生的掌握情况，并将有针对性的复习融入日常学习中。

一道题目的错误可能来自对知识的遗忘、对解题方法的不熟悉，也可能来自审题、计算等方面的问题。即使是同一道题目，不同学生的错误原因也可能完全不同。

随着学习的进行，这些错误也并非始终存在。曾经无法独立完成的题目，可能在订正与数次复习后得到掌握。

我们希望 WQN 能够记录这一变化过程，并利用这些信息辅助学生安排之后的学习。

WQN 的大部分功能都是围绕这一目标设计。

---

## WQN Cloud

### 1. 错题系统

错题系统是 WQN 的核心。它涵盖题目的收集、组织、分析、复习，以及基于历史学习记录的学情分析。

#### 1.1 我们如何定义一道题目

为了适应中国高中阶段的学习场景，WQN 针对高考及日常练习中常见的题目结构设计了 GaoKao Shell Model。

在 WQN 中，一道完整的题目可以包含公共题干、材料、图片，以及 1 至数个具有独立题型的小问。

每个小问可以拥有自己的题干、选项、答案与答案配置。一道题目因此可以同时包含选择题、填空题和解答题，而无需为了适应软件的数据结构，将原本完整的题目拆分为多个相互独立的学习对象。

题目还可以包含参考答案、解析、学生自己的解题思路及相关图片。

WQN 对题目中的数学公式、上下标、富文本和图片提供支持，以尽可能保留原始学习材料中的信息。

#### 1.2 题目的收集

为了减少整理错题所需的时间，WQN 提供多种题目录入方式。

- **手动录入**：使用 Web 端的题目编辑器创建与编辑题目。
- **AI 图像识别**：从试卷、练习册等图片中提取题干、选项、答案及相关内容。
- **跨设备上传**：通过 Web 端生成的二维码，使用手机拍摄并上传题目。
- **结构化导入**：将符合 WQN 题目规范的数据直接导入，无需再次调用 AI 识别。
- **MCP 录入**：在第三方 AI 客户端中完成题目整理，并保存至 WQN。

用户可以在之后补充题目图片、答案及解析，也可以审核 AI 提出的内容修改建议。

#### 1.3 题目的组织

用户可以按照学科、错题本和自由标签组织自己的题目，并通过搜索及多条件筛选查找学习内容。

WQN 提供两种题集：

| 题集类型 | 说明 |
| --- | --- |
| Problem Set | 由用户主动选择题目组成的普通题集。 |
| Smart Set | 根据用户设置的筛选条件，动态确定其中包含的题目。 |

普通题集适合整理某一次考试、某一专题或一组指定的练习题；智能题集则适合持续组织具有共同特征的题目。

WQN 还支持题集分享与发现（Discovery）。用户可以浏览公开题集、访问创作者主页，并将其他用户分享的题目或题集复制到自己的学习空间中。

对于仍然习惯在纸上完成练习的学生，WQN 支持将题目排版为独立练习卷进行打印。我们希望数字化的题目管理能够与传统的纸笔学习相结合，而不是取代它。

#### 1.4 知识体系与题目标注

用户自由设置的标签能够帮助整理题目，但这些标签并不一定能够准确、统一地描述一道题目所涉及的学科知识及解题方法。

因此，WQN 引入了 Canonical Marks，建立独立于用户自由标签的标准化题目标注体系。

| Mark | 含义 |
| --- | --- |
| Target | 题目要求完成的目标。 |
| Required Knowledge | 完成题目所需要掌握的知识。 |
| Required Skill | 完成题目所需要的解题方法与技能。 |

例如，一道涉及函数与参数范围的数学题，可能包含以下信息：

**Target**

求参数的取值范围。

**Required Knowledge**

函数、单调性、不等式。

**Required Skill**

参变分离、分类讨论、最值分析。

**User Labels**

没有想到参变分离、分类讨论遗漏、计算错误。

前三类信息描述题目本身的要求，而用户标签可以保留学生对题目的个人理解与实际学习情况。

WQN 不希望使用统一的知识体系取代学生自己的表达。两类信息具有不同的价值，并应当同时保留。

WQN 使用独立的 [WQN Knowledge Registry](https://github.com/helemazuba-boop/WQN-Knowledge-Registry) 仓库维护标准知识体系、解题技能、题型及相关参考资料。

WQN 的题目标注系统提供两种实现方案：

- **RAG 标注引擎**：通过检索增强生成（Retrieval-Augmented Generation），从知识库中检索与题目相关的知识及解题技能，辅助模型完成标注。
- **Agent 标注引擎**：基于 OpenCode Harness，Agent 在独立的任务会话中访问指定版本的知识库，自主分析题目并为标注结果提供相应依据。

标注任务具有独立的执行状态、结果验证及失败恢复机制。用户可以查看标注结果，并在需要时重新发起标注。

#### 1.5 学习记录与错误分析

WQN 将题目本身（Problem）与学生的实际作答（Attempt）分别记录。

Problem 描述的是一道题目及其要求，Attempt 描述的是学生在某一次学习中实际发生的情况。

在复习过程中，WQN 可以记录学生的作答、正误情况、自我评价、错误反思以及历史复习行为。

我们尤其关注学生的真实反馈。AI 可以参与题目的分析及错误原因的归纳，但题目需要某一项知识，并不意味着学生一定缺乏这项知识。同样，一次正确作答也不能完全说明学生已经掌握了题目所涉及的全部知识和解题方法。WQN 通过对多次学习产生的记录，逐渐积累更有价值的学习证据，而不是仅凭一次作答或 AI 的判断对学生的掌握情况作出结论。

#### 1.6 复习系统

WQN 提供结构化的复习会话（Review Session），用户可以从错题本或题集中选择题目进行复习。

复习过程中支持答案输入、部分题型自动判分、参考答案及解析查看、自我评价、复习计时与学习记录保存。

WQN 引入了 FSRS（Free Spaced Repetition Scheduler）算法，根据学生实际提供的复习反馈安排后续复习。

学生可以在 Web 端完成复习，也可以通过 WQN NOTE 4 或第三方 AI 客户端进行受支持的学习操作。不同客户端产生的复习记录最终汇入同一套云端学习系统。

WQN 尊重学生对自身学习情况的判断。AI 不能代替学生提交未经实际学习产生的复习结果。

#### 1.7 学情统计与分析

WQN 提供 Statistics 与 Insights 两类学情观察功能。

Statistics 主要用于展示学生的实际学习活动，包括题目状态、复习记录、学习进度、历史活动及不同学科的学习情况。

Insights 则尝试在这些记录的基础上进一步分析学生的学习情况，包括错误原因分类、相似错误聚类、薄弱主题识别，以及阶段性学情报告。

用户还可以根据学情分析结果开展针对性的复习。

我们正在持续完善题目标注、实际作答记录与学情分析之间的联系，希望这些信息最终能够更好地服务于个性化学习。

### 2. 笔记系统

WQN 提供独立的笔记管理与阅读系统，用于记录知识总结、课堂笔记、解题方法及其他学习内容。

用户可以创建笔记本、编辑和搜索笔记，并为笔记添加图片。经过授权的第三方 AI 客户端及 WQN NOTE 4 上的语音助手也可以帮助用户创建笔记。

笔记可以进入独立的阅读会话，WQN 根据历史阅读情况提供复习推荐，并支持将笔记及其图片同步至 NOTE 4，在离线环境下完成阅读与复习。

### 3. 单词系统

WQN 提供词库管理、单词导入、学习记录及基于 FSRS 的单词复习功能。

用户可以使用已有词库，也可以创建自己的词库，并通过 Web 或经过授权的 AI 客户端补充单词。

单词系统提供智能复习、新词学习、随机复习及遗忘单词复习等学习方式。用户可以根据自己的学习安排选择不同的学习模式。

WQN Web、MCP 与 NOTE 4 共享单词学习记录与调度状态。NOTE 4 支持在离线环境下学习单词，并在重新联网后将实际学习结果同步至云端。

### 4. Todo 系统

Todo 用于安排日常学习任务。

用户可以通过 Web、MCP 或 NOTE 4 上的 AI 助手创建待办事项，设置截止日期与提醒，并在不同客户端中查看和更新任务状态。

WQN 支持浏览器推送提醒。设备语音助手还可以理解今天、明天、后天等相对日期，并根据用户设置的时区安排任务。

---

## WQN MCP & Skills

WQN 通过 Model Context Protocol（MCP）向第三方 AI 客户端开放云端学习服务，使用户能够在自己熟悉的 AI 交互环境中使用 WQN，而无需改变原有的学习习惯。

### WQN MCP

WQN MCP v2 目前提供 43 个工具，覆盖错题、笔记、单词、Todo、学习会话及操作管理等功能。

以下列出部分具有代表性的 MCP 工具。

| 工具 | 功能 |
| --- | --- |
| **错题系统** |  |
| `get_problem_creation_spec` | 获取题目创建规范 |
| `create_problem` | 创建结构化题目 |
| `create_problem_from_images` | 根据已上传的图片创建题目 |
| `search_user_problems` | 搜索用户题目 |
| `get_problem_detail` | 获取完整题目内容 |
| `submit_problem_update` | 提交题目修改提案 |
| `list_problem_sets` | 获取题集列表 |
| `list_review_due_problems` | 获取待复习题目 |
| `record_problem_review` | 记录实际复习结果 |
| **笔记系统** |  |
| `list_authorized_notebooks` | 获取已授权的笔记本 |
| `create_notebook_note` | 创建笔记 |
| `start_note_reading_session` | 创建笔记阅读会话 |
| `record_note_reading_observation` | 记录笔记阅读结果 |
| **单词系统** |  |
| `create_word_deck` | 创建词库 |
| `add_word_entry` | 添加单词 |
| `list_word_progress` | 获取单词学习进度 |
| `start_word_study_session` | 创建单词学习会话 |
| `record_word_study_observation` | 记录单词学习结果 |
| **Todo 系统** |  |
| `list_todos` | 获取待办事项 |
| `create_todo` | 创建待办事项 |
| `update_todo_status` | 更新待办状态 |
| **学习与工作流** |  |
| `get_learning_overview` | 获取学习概况 |
| `search_learning_content` | 跨学习资源搜索 |
| `get_workflow_guide` | 获取 WQN 工作流指南 |
| **操作管理** |  |
| `get_operation_status` | 查询操作执行状态 |
| `resume_operation` | 恢复符合条件的未完成操作 |

完整工具定义、参数规范、权限限制及工作流设计请参阅：

- [WQN MCP v2](./docs/MCP_V2.md)
- [MCP Tool Contracts](./web/lib/mcp/v2-contracts.ts)

### MCP 的设计

WQN MCP 不仅提供学习数据的访问接口，也对 AI 的学习工作流及操作行为作出约束。

- **渐进式信息披露**：在 NOTE 4 设备上，AI 根据当前任务获取工作流指南、题目规范及所需的学习内容。
- **用户审核**：对已有学习内容的修改以提案形式保存，经用户审核后生效。
- **资源授权**：用户自主决定 AI 对笔记本、词库等学习资源的访问权限。
- **持久化操作**：通过操作回执、幂等机制及失败恢复保证学习数据的一致性。

### WQN Skills

对于不具备原生 MCP 支持，但具备终端执行能力的 AI 客户端，WQN 提供 WQN Terminal Skill。

该 Skill 通过 Python CLI 访问 WQN MCP 服务，并使用 OAuth Device Authorization 完成用户授权，与原生 MCP 接入共享相同的工具规范及权限体系。

详情请参阅 [WQN Terminal Skill](./docs/OAUTH_DEVICE_SKILL.md)。

### 接入 WQN

**MCP Endpoint**

`https://wqn.helema.cn/api/mcp`

**Authentication**

OAuth 2.1 / Personal Access Token（PAT）

用户可以在 [WQN Web](https://wqn.helema.cn) 中管理 MCP 接入、资源权限、访问凭据及待审核操作。

---

## ESP32 云端服务

WQN Cloud 为基于 ESP32 的专用学习终端提供设备管理、学习数据同步及 AI 服务，目前主要服务于 WQN NOTE 4。

考虑到 ESP32 的硬件资源限制，WQN 将复杂的学习调度、数据处理及 AI 推理交由云端完成，设备端主要负责学习内容展示、人机交互及离线学习。

设备业务接口基于 Next.js 实现，实时语音通信则由基于 Bun 的独立 WebSocket 服务实现。

### 设备管理与数据同步

WQN 为设备提供版本化的数据接口及数据契约，包括：

| 服务 | 主要职责 |
| --- | --- |
| Device Control | 设备配对、身份认证、配置管理及同步控制 |
| Problem Study | 错题内容分发、复习及学习记录同步 |
| Note Study | 笔记内容分发、阅读会话及记录同步 |
| Word Study | 单词内容分发、学习调度及记录同步 |
| Todo | 待办事项及状态同步 |
| Image Processing | 面向墨水屏的图片转换与资源分发 |

云端负责维护统一的学习状态，并根据设备的学习需求生成相应的数据包。设备可以在离线环境下使用已同步的学习内容，并在网络恢复后将实际学习记录同步至云端。

相关数据契约请参阅 [Device & Study Contracts](./web/contracts/)。

### AI 服务

WQN Cloud 为专用学习终端提供三种不同的 AI 交互模式。

#### Flash

Flash 定位于实时交互，目前主要针对 StepFun 实时语音模型进行适配。

云端通过 WebSocket 实现设备与实时语音模型之间的双向音频传输，并负责模型事件处理、交互状态管理、学习上下文注入及工具调用。

#### STD

STD 定位于日常学习辅助，推荐接入具有推理能力的语言模型。

云端负责语音识别、模型调用、Reasoning 与回答的流式传输及工具执行，并支持通过渐进式信息披露机制，引导模型根据任务需求获取相关工具及学习上下文。

在 NOTE 4 上，STD 支持语音识别结果确认、AI 主动提问及操作确认。

#### Agent

Agent 定位于长程任务，通过云端 Agent Gateway 接入远程 OpenCode Harness。

云端负责设备与 OpenCode 之间的协议转换，提供工作区与会话访问、历史记录、流式响应、工具调用信息、Agent 主动提问、权限交互及任务中断等能力。

模型、Provider、MCP、Skills 等配置由远程 OpenCode 环境管理，设备端无需运行完整的 Agent Harness。

详情请参阅 [Agent Gateway Protocol](./web/contracts/agent-gateway-v0/README.md)。

关于三种 AI 模式的使用方式，请参阅 [WQN NOTE 4 固件仓库](https://github.com/helemazuba-boop/wqn-zectrix-note4-firmware)。

### 设备 AI 工具

WQN 为设备 AI 提供独立的学习工具接口，用于访问错题、笔记及 Todo 等学习资源。

设备 AI 工具接口与面向第三方客户端的 MCP 服务具有不同的工具范围及交互机制，但共享 WQN Cloud 的学习数据、资源权限及操作一致性机制。

详情请参阅 [ESP32 Voice](./docs/ESP32_VOICE.md)。

---
---

## WQN NOTE 4

中国高中阶段的学生通常难以在校内使用手机、平板电脑等通用电子设备。这使许多数字化学习工具只能在校外使用，难以融入学生日常的校内学习。

WQN NOTE 4 是我们针对这一问题设计的专用学习终端。

目前，WQN NOTE 4 基于 ESP32-S3 与电子墨水屏开发，提供学习任务展示、计时、单词复习、笔记与错题复习、Todo 以及 Flash、STD、Agent 三种 AI 交互方式。

我们希望它能够在尽可能减少对正常学习秩序干扰的前提下，将 WQN 的部分学习能力带入校内场景。设备的实际使用应当遵守所在学校的管理规定。

**WQN NOTE 4 没有，也不会提供娱乐功能。**

关于终端的详细功能、硬件设计、固件实现及使用方式，请参阅：

[WQN NOTE 4 — Firmware Repository](https://github.com/helemazuba-boop/wqn-zectrix-note4-firmware)

---

## 技术架构

WQN 将学习数据、业务服务与客户端交互进行分离。

WQN Cloud 负责学习内容、用户权限、复习调度、学情分析、AI 服务以及跨设备的数据一致性。Web、App、MCP 客户端和专用学习终端则根据各自的使用场景提供不同的交互方式。

### 技术栈

| 模块 | 技术 |
| --- | --- |
| Runtime | Node.js 24、Bun |
| Web Framework | Next.js 16 |
| Language | TypeScript |
| UI | React、Tailwind CSS、shadcn/ui |
| Rich Text | TipTap |
| Mathematics | KaTeX |
| Database | PostgreSQL |
| Backend | Supabase |
| Authentication | Supabase Auth、OAuth |
| Object Storage | Supabase Storage |
| Data Validation | Zod |
| AI Integration | MCP、OpenCode、多 Provider AI 服务 |
| Learning Scheduling | FSRS |
| Testing | Vitest、Playwright、数据库与 Android 测试 |
| Deployment | Docker、Docker Compose |

具体依赖版本与服务配置以仓库中的源码、依赖锁文件及环境变量模板为准。

### 自托管与开发

WQN 支持自托管部署。

开发者可以使用本地 Supabase 环境进行开发，也可以根据部署需求使用独立的 Supabase 服务及 Docker 容器运行 WQN Cloud。

涉及 AI Provider、Agent Gateway、实时语音服务等功能时，需要配置相应的服务地址及访问凭据。

在开始开发或部署之前，请阅读以下文档：

- [CONTRIBUTING.md](./CONTRIBUTING.md) — 开发环境及贡献规范。
- [CHANGELOG.md](./CHANGELOG.md) — 项目变更记录。
- [ARCHITECTURE.md](./ARCHITECTURE.md) — 系统架构。
- [docs/](./docs/) — 专项技术文档。
- [web/contracts/](./web/contracts/) — 设备及学习服务数据契约。
- [deploy/](./deploy/) — 部署相关资源。

## 项目状态

WQN 仍处于活跃开发与实际学习验证阶段。

我们持续根据学生的使用反馈调整产品设计，并完善知识体系、Agent 标注、学情分析、复习调度及跨设备学习体验。

部分功能仍具有实验性质，不同发布版本及验证分支所包含的功能可能存在差异。具体实现应以对应版本的源码、正式数据契约及变更记录为准。

## 相关仓库

| Repository | 说明 |
| --- | --- |
| [Wrong-Question-Notebook](https://github.com/helemazuba-boop/Wrong-Question-Notebook) | WQN Cloud、Web、App、MCP、Skills 及设备云端服务。 |
| [wqn-zectrix-note4-firmware](https://github.com/helemazuba-boop/wqn-zectrix-note4-firmware) | WQN NOTE 4 固件。 |
| [WQN-Knowledge-Registry](https://github.com/helemazuba-boop/WQN-Knowledge-Registry) | WQN 标准学科知识、解题技能及题型知识体系。 |

## 上游项目与致谢

WQN 起源于 [mrmagic2020/Wrong-Question-Notebook](https://github.com/mrmagic2020/Wrong-Question-Notebook)。

原项目建立了 WQN 最早的 Web 应用、错题管理、题集与复习系统。当前项目在此基础上，进一步针对高中阶段的实际学习需求扩展了题目模型、知识体系、学习调度、AI 接入及专用学习终端等能力。

感谢原项目及所有贡献者，也感谢在实际学习中参与 WQN 测试、提出意见和反馈的学生与老师。

## License

本项目基于 **GNU General Public License v3.0** 发布。

详见 [LICENSE](./LICENSE)。
