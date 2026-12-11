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
  <strong>An open-source learning system designed for students’ everyday study.</strong>
</p>

<p align="center">
  <a href="https://wqn.helema.cn">WQN Web</a> · <a href="https://github.com/helemazuba-boop/wqn-zectrix-note4-firmware">WQN NOTE 4</a> · <a href="https://github.com/helemazuba-boop/WQN-Knowledge-Registry">Knowledge Registry</a>
</p>

<p align="center">
  <a href="./README.zh-CN.md">简体中文</a> · English
</p>

---

## About WQN

Wrong Question Notebook (WQN) is an open-source learning system designed and developed with the participation of high school students, and continually tested and refined through actual study. We aim to improve the way students organize mistakes, review knowledge, and plan their studies by providing digital tools suited to different learning contexts.

WQN consists of cloud services built with Node.js, React, Next.js, and Supabase, together with several forms of clients.

- **WQN Web**: the full browser-based learning and management interface.
- **WQN App**: an Android mobile application.
- **WQN MCP**: a learning service interface for third-party AI clients.
- **WQN Skills**: another way for agents with terminal access to connect to WQN.
- **WQN NOTE 4**: a dedicated ESP32 e-paper learning device currently developed for Zectrix Note 4.

These clients are designed for different study environments and interactions, while sharing learning content, learning state, and history managed by WQN Cloud.

This repository introduces WQN Cloud, the Web application, and related cloud services. See the [WQN NOTE 4 firmware repository](https://github.com/helemazuba-boop/wqn-zectrix-note4-firmware) for details about the dedicated learning device.

## Our approach to wrong questions

In our own studies, we found that traditional paper notebooks for mistakes are difficult to organize and take considerable effort to maintain. We wanted to design a digital notebook that is easy to organize, fits existing study habits, and works across different learning contexts.

We believe that wrong questions are important evidence for personalized learning: they reveal weaknesses encountered in actual study.

WQN therefore aims to do more than simply record mistakes. It analyzes the knowledge and problem-solving methods involved, helps understand the student's mastery, and integrates targeted review into everyday learning.

A mistake can result from forgotten knowledge, an unfamiliar method, a misread question, or a calculation error. Different students can make the same mistake for entirely different reasons.

These weaknesses also change over time. A problem that a student once could not solve independently may be mastered after correction and repeated review.

We want WQN to record these changes and use the resulting information to assist students in planning subsequent study.

Most WQN features are designed around this goal.

---

## WQN Cloud

### 1. Wrong-question system

The wrong-question system is at the core of WQN. It covers problem collection, organization, analysis, review, and learning insights based on historical study records.

#### 1.1 How we define a problem

To accommodate Chinese high school study, WQN introduces the GaoKao Shell Model, designed around common problem structures in the National College Entrance Examination and everyday exercises.

A complete problem may contain a shared stem, source material, images, and one or more independently typed parts.

Each part can have its own stem, choices, answers, and answer configuration. A single problem can therefore combine multiple-choice, fill-in-the-blank, and written-response parts without splitting the original problem into unrelated learning objects merely to fit the software's data model.

A problem may also contain reference answers, explanations, the student's own approach, and related images.

WQN supports mathematical formulas, superscripts, subscripts, rich text, and images to preserve as much of the original learning material as possible.

#### 1.2 Collecting problems

To reduce the time spent organizing mistakes, WQN offers several ways to enter problems.

- **Manual entry**: create and edit problems with the Web editor.
- **AI image recognition**: extract stems, choices, answers, and related content from exam papers or exercise book images.
- **Cross-device upload**: scan a QR code generated on the Web to photograph and upload a problem with a phone.
- **Structured import**: import data conforming to WQN's problem specification without another AI recognition call.
- **MCP entry**: organize problems in a third-party AI client and save them to WQN.

Users can add images, answers, and explanations later, and review content changes proposed by AI.

#### 1.3 Organizing problems

Users can organize problems by subject, wrong-question notebook, and free-form labels, and find learning content through search and multi-condition filtering.

WQN supports two kinds of problem sets:

| Set type | Description |
| --- | --- |
| Problem Set | A collection of problems explicitly selected by the user. |
| Smart Set | A collection whose membership is determined dynamically by user-defined filters. |

Problem Sets suit a particular examination, topic, or selected group of exercises. Smart Sets continuously organize problems that share specified characteristics.

WQN also supports sharing and Discovery. Users can browse public sets, visit creator profiles, and copy shared problems or sets into their own learning space.

For students who prefer working on paper, WQN can format problems into printable practice sheets. We want digital organization to complement pen-and-paper study rather than replace it.

#### 1.4 Knowledge registry and problem marking

Free-form user labels are useful for organizing problems, but they do not necessarily describe the knowledge and methods required by a problem in a consistent or precise way.

WQN therefore introduces Canonical Marks, a standardized marking system independent of user-defined labels.

| Mark | Meaning |
| --- | --- |
| Target | The objective the problem asks the student to achieve. |
| Required Knowledge | The knowledge needed to solve the problem. |
| Required Skill | The methods and skills needed to solve it. |

For example, a problem about functions and parameter ranges may contain the following information:

**Target**

Determine the range of the parameter.

**Required Knowledge**

Functions, monotonicity, inequalities.

**Required Skill**

Parameter separation, case analysis, extremum analysis.

**User Labels**

Did not think of parameter separation, missed a case, calculation error.

The first three categories describe the problem itself. User labels preserve the student's own understanding and actual experience of it.

WQN does not aim to replace the student's expression with a standardized knowledge system. Both kinds of information are valuable and should be retained.

WQN maintains standardized knowledge, problem-solving skills, problem types, and related reference materials in the separate [WQN Knowledge Registry](https://github.com/helemazuba-boop/WQN-Knowledge-Registry) repository.

WQN's problem marking system provides two implementations:

- **RAG marking engine**: uses Retrieval-Augmented Generation to retrieve relevant knowledge and problem-solving skills from the knowledge registry and assist the model in marking a problem.
- **Agent marking engine**: based on the OpenCode Harness, an agent accesses a specified version of the knowledge registry in an independent task session, analyzes the problem autonomously, and provides supporting evidence for its marks.

Marking tasks have their own execution state, result validation, and failure recovery mechanisms. Users can view marking results and restart marking when necessary.

#### 1.5 Learning records and mistake analysis

WQN records a problem (Problem) separately from a student's actual attempt (Attempt).

A Problem describes the question and its requirements. An Attempt describes what happened during a particular study activity.

During review, WQN can record answers, correctness, self-assessment, reflections on mistakes, and historical review activity.

We particularly value genuine student feedback. AI can help analyze problems and summarize causes of mistakes, but the fact that a problem requires certain knowledge does not establish that a student lacks it. Likewise, one correct answer does not establish mastery of all the knowledge and methods involved. WQN accumulates more meaningful learning evidence through repeated study rather than judging mastery from a single answer or an AI assessment.

#### 1.6 Review system

WQN provides structured Review Sessions. Users can select problems from a wrong-question notebook or problem set for review.

Review supports answer input, automatic grading for supported question types, reference answers and explanations, self-assessment, review timing, and learning records.

WQN uses FSRS (Free Spaced Repetition Scheduler) to arrange subsequent reviews based on feedback actually provided by students.

Students can review through the Web, or perform supported learning operations through WQN NOTE 4 and third-party AI clients. Review records from different clients are collected in the same cloud learning system.

WQN respects students' judgments about their own learning. AI must not submit review results on their behalf when no actual study took place.

#### 1.7 Statistics and learning insights

WQN provides two forms of learning observation: Statistics and Insights.

Statistics primarily presents actual learning activity, including problem states, review records, learning progress, historical activity, and study across subjects.

Insights attempts to analyze learning further on the basis of these records, including classifying causes of mistakes, clustering similar mistakes, identifying weak topics, and producing periodic learning reports.

Users can also conduct targeted review based on learning insights.

We continue to improve the relationship between problem marking, actual attempts, and learning insights so these sources of information can better support personalized learning.

### 2. Notes

WQN provides an independent note management and reading system for knowledge summaries, classroom notes, problem-solving methods, and other learning content.

Users can create notebooks, edit and search notes, and attach images. Authorized third-party AI clients and the voice assistant on WQN NOTE 4 can also help create notes.

Notes can be used in independent reading sessions. WQN recommends review based on reading history and supports synchronizing notes and their images to NOTE 4 for offline reading and review.

### 3. Word Study

WQN provides vocabulary deck management, word import, learning records, and FSRS-based vocabulary review.

Users can use existing decks, create their own, and add words through the Web or authorized AI clients.

Word Study offers smart review, new-word learning, random review, and review of forgotten words. Students can choose modes according to their study plans.

WQN Web, MCP, and NOTE 4 share vocabulary learning records and scheduling state. NOTE 4 supports offline vocabulary study and synchronizes actual study results after reconnecting.

### 4. Todo

Todo helps organize everyday study tasks.

Users can create tasks, set deadlines and reminders through the Web, MCP, or the AI assistant on NOTE 4, and view or update task status across clients.

WQN supports browser push reminders. The device voice assistant can also interpret relative dates such as today, tomorrow, and the day after tomorrow, using the user's configured time zone.

---

## WQN MCP & Skills

WQN exposes cloud learning services to third-party AI clients through the Model Context Protocol (MCP), so users can work with WQN in their familiar AI environments without changing their existing habits.

### WQN MCP

WQN MCP v2 currently provides 43 tools covering problems, notes, vocabulary, Todo, learning sessions, and operation management.

Some representative MCP tools are listed below.

| Tool | Function |
| --- | --- |
| **Wrong-question system** | |
| `get_problem_creation_spec` | Retrieve the problem creation specification |
| `create_problem` | Create a structured problem |
| `create_problem_from_images` | Create a problem from uploaded images |
| `search_user_problems` | Search the user's problems |
| `get_problem_detail` | Retrieve the complete problem |
| `submit_problem_update` | Submit a problem update proposal |
| `list_problem_sets` | List problem sets |
| `list_review_due_problems` | List problems due for review |
| `record_problem_review` | Record an actual review result |
| **Notes** | |
| `list_authorized_notebooks` | List authorized notebooks |
| `create_notebook_note` | Create a note |
| `start_note_reading_session` | Start a note reading session |
| `record_note_reading_observation` | Record a note reading result |
| **Word Study** | |
| `create_word_deck` | Create a vocabulary deck |
| `add_word_entry` | Add a word |
| `list_word_progress` | Retrieve vocabulary learning progress |
| `start_word_study_session` | Start a word study session |
| `record_word_study_observation` | Record a word study result |
| **Todo** | |
| `list_todos` | List tasks |
| `create_todo` | Create a task |
| `update_todo_status` | Update task status |
| **Learning and workflows** | |
| `get_learning_overview` | Retrieve a learning overview |
| `search_learning_content` | Search across learning resources |
| `get_workflow_guide` | Retrieve WQN workflow guidance |
| **Operation management** | |
| `get_operation_status` | Query operation execution status |
| `resume_operation` | Resume an eligible unfinished operation |

See the following for complete tool definitions, parameter specifications, permission boundaries, and workflows:

- [WQN MCP v2](./docs/MCP_V2.md)
- [MCP Tool Contracts](./web/lib/mcp/v2-contracts.ts)

### MCP design

WQN MCP provides learning data interfaces and also constrains AI learning workflows and operations.

- **Progressive disclosure**: on NOTE 4, AI obtains workflow guidance, problem specifications, and relevant learning content according to the current task.
- **User review**: changes to existing learning content are saved as proposals and take effect after the user's review.
- **Resource authorization**: users decide which notebooks, word decks, and other learning resources AI can access.
- **Durable operations**: operation receipts, idempotency, and failure recovery maintain learning data consistency.

### WQN Skills

For AI clients that do not support native MCP but can execute terminal commands, WQN provides WQN Terminal Skill.

This Skill accesses WQN MCP through a Python CLI and uses OAuth Device Authorization. It shares the same tool specifications and permission system as native MCP integration.

See [WQN Terminal Skill](./docs/OAUTH_DEVICE_SKILL.md) for details.

### Connecting to WQN

**MCP Endpoint**

`https://wqn.helema.cn/api/mcp`

**Authentication**

OAuth 2.1 / Personal Access Token (PAT)

Users can manage MCP integration, resource permissions, access credentials, and pending operations through [WQN Web](https://wqn.helema.cn).

---

## ESP32 cloud services

WQN Cloud provides device management, learning data synchronization, and AI services for dedicated ESP32 learning devices, currently primarily WQN NOTE 4.

Given the resource limits of ESP32, complex scheduling, data processing, and AI inference are handled in the cloud. Devices focus on presenting learning content, user interaction, and offline study.

Device business APIs are implemented with Next.js, while real-time voice communication uses an independent WebSocket service built with Bun.

### Device management and synchronization

WQN provides versioned device APIs and data contracts, including:

| Service | Main responsibility |
| --- | --- |
| Device Control | Pairing, authentication, configuration, and synchronization control |
| Problem Study | Distribution of problems, review, and synchronization of learning records |
| Note Study | Distribution of notes, reading sessions, and record synchronization |
| Word Study | Distribution of vocabulary, learning schedules, and record synchronization |
| Todo | Task and status synchronization |
| Image Processing | Image conversion and resource distribution for e-paper |

The cloud maintains unified learning state and generates data packs according to device learning needs. Devices can use synchronized content offline and upload actual learning records when their network connection is restored.

See [Device & Study Contracts](./web/contracts/) for the relevant data contracts.

### AI services

WQN Cloud provides three AI interaction modes for dedicated learning devices.

#### Flash

Flash is designed for real-time interaction and is currently adapted primarily to StepFun real-time voice models.

The cloud uses WebSocket for bidirectional audio communication between devices and real-time voice models, handling model events, interaction state, learning context injection, and tool calls.

#### STD

STD is designed for everyday learning assistance and supports language models with reasoning capabilities.

The cloud handles speech recognition, model calls, streaming of reasoning and answers, and tool execution.

STD supports transcription confirmation, AI-initiated questions, and operation confirmation. Through progressive disclosure, it obtains relevant tools and learning context according to the task.

#### Agent

Agent is designed for longer tasks and connects to a remote OpenCode Harness through the Agent Gateway.

The cloud translates protocols between the device and OpenCode, providing access to workspaces and sessions, history, streaming responses, tool-call information, AI-initiated questions, permission interactions, and task interruption.

Models, providers, MCP, Skills, and other settings are managed by the remote OpenCode environment. The device does not need to run the entire Agent Harness.

See the [WQN NOTE 4 firmware repository](https://github.com/helemazuba-boop/wqn-zectrix-note4-firmware) for details on using the three AI modes.

### Device AI tools

WQN provides an independent learning tool interface for device AI, allowing access to learning resources such as problems, notes, and Todo.

The device AI tool interface differs from the MCP service for third-party clients in tool scope and interaction mechanisms, while sharing WQN Cloud's learning data, resource permissions, and operation consistency mechanisms.

See [ESP32 Voice](./docs/ESP32_VOICE.md) for details.

---

## WQN NOTE 4

High school students in China often have limited access to general-purpose electronic devices such as phones and tablets at school. As a result, many digital learning tools are usable only outside school and are difficult to integrate into everyday school study.

WQN NOTE 4 is our dedicated learning device designed to address this problem.

WQN NOTE 4 is currently developed with ESP32-S3 and an e-paper display. It provides learning task information, timers, vocabulary review, note and problem review, Todo, and three AI modes: Flash, STD, and Agent.

We hope it can bring parts of WQN's learning capabilities into schools while minimizing disruption to normal study. Actual use must comply with the school's rules.

**WQN NOTE 4 has no entertainment features, and never will.**

For details on the device, hardware design, firmware, and usage, see:

[WQN NOTE 4 — Firmware Repository](https://github.com/helemazuba-boop/wqn-zectrix-note4-firmware)

---

## Architecture

WQN separates learning data, business services, and client interactions.

WQN Cloud manages learning content, user permissions, review scheduling, learning insights, AI services, and cross-device data consistency. The Web, App, MCP clients, and dedicated learning devices provide interactions suited to their respective contexts.

### Technology stack

| Module | Technology |
| --- | --- |
| Runtime | Node.js 24, Bun |
| Web Framework | Next.js 16 |
| Language | TypeScript |
| UI | React, Tailwind CSS, shadcn/ui |
| Rich Text | TipTap |
| Mathematics | KaTeX |
| Database | PostgreSQL |
| Backend | Supabase |
| Authentication | Supabase Auth, OAuth |
| Object Storage | Supabase Storage |
| Data Validation | Zod |
| AI Integration | MCP, OpenCode, multi-provider AI services |
| Learning Scheduling | FSRS |
| Testing | Vitest, Playwright, database and Android tests |
| Deployment | Docker, Docker Compose |

See the repository source code, dependency lockfiles, and environment templates for exact dependency versions and service configuration.

### Self-hosting and development

WQN supports self-hosting.

Developers can work with a local Supabase environment, or run WQN Cloud using independent Supabase services and Docker containers as appropriate to their deployment needs.

AI providers, Agent Gateway, and real-time voice features require configuration of the relevant service endpoints and credentials.

Before developing or deploying, read the following documentation:

- [CONTRIBUTING.md](./CONTRIBUTING.md) — development environment and contribution guidelines.
- [CHANGELOG.md](./CHANGELOG.md) — project changes.
- [ARCHITECTURE.md](./ARCHITECTURE.md) — system architecture.
- [docs/](./docs/) — technical documentation.
- [web/contracts/](./web/contracts/) — device and learning service data contracts.
- [deploy/](./deploy/) — deployment resources.

## Project status

WQN remains under active development and is being tested through actual study.

We continue to refine the product based on student feedback, improving the knowledge registry, Agent marking, learning insights, review scheduling, and cross-device learning experience.

Some features remain experimental, and capabilities may differ between releases and validation branches. Refer to the source code, formal data contracts, and change records of the corresponding version for exact implementation details.

## Related repositories

| Repository | Description |
| --- | --- |
| [Wrong-Question-Notebook](https://github.com/helemazuba-boop/Wrong-Question-Notebook) | WQN Cloud, Web, App, MCP, Skills, and device cloud services. |
| [wqn-zectrix-note4-firmware](https://github.com/helemazuba-boop/wqn-zectrix-note4-firmware) | WQN NOTE 4 firmware. |
| [WQN-Knowledge-Registry](https://github.com/helemazuba-boop/WQN-Knowledge-Registry) | WQN's standardized subject knowledge, problem-solving skills, and problem types. |

## Upstream project and acknowledgements

WQN originated from [mrmagic2020/Wrong-Question-Notebook](https://github.com/mrmagic2020/Wrong-Question-Notebook).

The original project established WQN's earliest Web application, wrong-question management, problem sets, and review system. Building on that foundation, the current project extends the problem model, knowledge registry, learning scheduling, AI integration, and dedicated learning device capabilities to better serve high school students' actual learning needs.

We thank the original project and all contributors, as well as the students and teachers who participated in testing and provided feedback during actual study.

## License

This project is released under the **GNU General Public License v3.0**.

See [LICENSE](./LICENSE) for details.
