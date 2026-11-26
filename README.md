# dsh-memory-book

人审策展的 agent 记忆库 —— DeepSeek Harness (DSH) 本地插件。

核心纪律：**AI 绝不自主写入记忆**。整理、升级、归档全部由人点按钮触发；AI 只负责起草，人审后才入库。

## 它是什么

管理"注入上下文的记忆"（上下文记忆），覆盖四种类型：

| 类型 | 内容 | 例子 |
|---|---|---|
| `mistake` 教训 | 负知识：什么不能做 | "波特率必须用 115200，9600 会乱码" |
| `fact` 事实 | 领域知识 | "MCU 寄存器基址 0x4000_0000" |
| `skill` 技能 | 流程/模板 | "接新传感器的五步流程" |
| `pref` 偏好 | 用户约定 | "输出用中文，先给结论" |

两级存储：

- **会话记忆**（默认单元）：`sessions/<sessionId>.jsonl` —— 某次会话的教训先放这
- **全局记忆**：`global.jsonl` —— 认为跨会话通用的条目，手动「升级全局」进入（复制+溯源，不删原件）

生命周期：整理草稿（`candidates/` 暂存）→ 人审（可编辑）→ 入库 → 使用中可归档/恢复/删除。"没用的就不要记住"由人手动执行，AI 只提名不决策。

## 功能

- **会话卡片墙**：顶部搜索框过滤会话卡片；每张卡可直接「✨ 整理」或点进去看专属记忆库
- **整理记忆**：AI 回顾该会话的完整对话轨迹，起草记忆卡到待审区（异步 job，1-2 分钟）
- **人审流**：草稿可编辑（类型/标题/正文/来源）→ ✓入库 / ✗丢弃
- **升级全局**：会话条目一键复制进全局库，带 `promoted_from` 溯源
- **`memory_search` 工具**：会话 agent 可按需检索记忆库（只读，关键词匹配），供"遇到同样问题避免"使用

## 架构

```
index.js          host 半区：apply(ctx) → memory_search 工具 + /memory/api/* 路由
client.js         前端半区：ModuleLoader bundle，零构建手写 React
  ├── conversation.composer.dock  输入框上方「🧠 记忆库」按钮
  └── sidebar.footer.action       侧栏入口
lib/
  ├── session-log.js  DSH 会话日志解码（多帧 zstd，复用 session-search 验证过的实现）
  ├── store.js        jsonl 存储：global / sessions / candidates 三级 + 检索
  ├── llm.js          DSH OpenAI 兼容网关调用（同 ai-dispatcher 通道）
  └── review.js       轨迹→AI起草记忆卡（deps 注入，prompt 可独立测试）
cordis.patch.yml   bundle patch：把插件插进 profile 名册 + config
```

数据目录 `~/.dsh/memory-book/`：

```
global.jsonl              全局记忆
sessions/<sid>.jsonl      会话记忆
candidates/<sid>.jsonl    待审草稿
session-meta.json         会话标题/消息数缓存（后台预热，落盘加速）
```

## 安装

**方式一：dshmarket / dsh plugin（推荐）**

```cmd
dsh plugin --profile desktop add github:<owner>/dsh-memory-book
```

或在 App 的 Settings → Plugins 里通过市场安装。仓库需为 public。

**方式二：link 本地开发**

DSH profile 的 `package.json` 加依赖并列入 `dsh.profile.bundles`：

```json
"dependencies": { "@local/dsh-memory-book": "link:<本仓库路径>" },
"dsh": { "profile": { "bundles": ["@local/dsh-memory-book"] } }
```

并在 `node_modules/@local/` 建 junction/symlink 指向本目录。重启 DSH 后输入框上方出现「🧠 记忆库」。

## 配置

`cordis.patch.yml` 只带通用默认值。**本机差异配置写到 `~/.dsh/memory-book/settings.json`**（优先级最高、不进 git）：

```json
{
  "baseUrl": "http://127.0.0.1:8326/v1",
  "apiKeyFile": "C:/Users/<you>/.dsh/openai-gateway/api-key",
  "reviewModel": "<你的网关支持的模型>",
  "reviewTimeoutMs": 180000
}
```

所有键都可省略走代码默认值；`apiKey` 可代替 `apiKeyFile` 直接内联密钥（不建议提交进任何 git）。

## API

同源 `/memory/api/*`（宿主把前缀路由挂在 `/api/` 命名空间下）：

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/api/sessions` | 会话清单（`pending`>0 表示标题还在后台预热） |
| GET | `/api/memories?scope=&session=` | 记忆条目（`archived=1` 含归档） |
| GET/POST | `/api/candidates*` | 草稿列表 / accept / reject / update |
| POST | `/api/review` | 异步整理 `{session}` → `{job}` |
| GET | `/api/review/status?job=` | job 状态轮询 |
| POST | `/api/promote` `/api/archive` `/api/delete` `/api/create` | 条目操作 |

## 设计边界

- **人管记忆，AI 只起草**：所有写入路径（整理/入库/升级/归档/删除）都由 UI 按钮或用户显式调用触发；`memory_search` 只读
- **会话隔离优先**：记忆默认按会话存放，避免"别的会话读同一本账"；升级全局是显式人工决策
- **文件化可审计**：jsonl 纯文本、可 diff、可手改、可版本控制；无向量库、无嵌入服务
- **fail-open**：前端任何环节失败都不影响 DSH 主流程

## 与 workflow-engine 的关系

`workflow-engine` 的 `mistakes.jsonl` + `learn.js` 是同一思想的领域实例（裁判 critique → AI 起草 → 人审入库）。本插件把它泛化成通用 agent 记忆层：轨迹源从"engine run 存档"换成"任意 DSH 会话"，检索从"pack 工具"换成"memory_search"。两者的 jsonl 格式同构，可互相迁移。
