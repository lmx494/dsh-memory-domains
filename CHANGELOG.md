# Changelog

## [Unreleased]

### Changed

- **`memory_search` 的工具描述改写成"协议规范"**（[index.js](file:///c:/Users/lmxzsa/.dsh/local-plugins/dsh-memory-book/index.js) `TOOL.description`，110 → 359 字符）：原文只说"这是什么"，没给模型判据——而模型面对一屏工具时正是靠 description 决定调不调。新增三段：【何时该调】三条具体触发条件（历史经验指代 / 落在领域地图范围内 / 用户报错或要方案或要评判对错）、【何时不必调】与记忆库无关的通用问答、【纪律】最多 2 次、命中直接用并说明参考了哪条、未命中如实说且不换词重查。对齐 billion-context 把 `WHEN_NOT_TO_COMPRESS` 写进提示词的做法——约束过度行动和欠行动同样重要
- **整理记忆不再有内置默认模型，模型由用户在 DSH 模型选择器里选的那个决定**。旧默认 `reviewModel: 'gpt-4o-mini'` 在 DSH 网关目录里根本不存在，新用户第一次整理必然失败；`settings.json` 里写的 `qodercn/q37fmodel` 也只是 qoder 的公共路由，不是本机账号（实测 502 `pricingUrl` 报错）。现在候选链按顺序取：会话日志 `model/selection` 事件里的选择器模型 → 该会话实际用的模型（`request/context`）→ `settings.json` 的 `reviewModel` → `reviewFallbackModels`。`lib/session-log.js` 的 `parseSession` 新增 `sessionModel`/`contextModel` 两个字段
- **候选模型逐个试，成功即止**（`lib/llm.js` 新增 `chatAny`）：渠道故障面很广（401 key 失效 / 402 余额不足 / 403 账号受限 / 429 限流 / 5xx 上游挂），但都是**某个渠道**的问题，换一个渠道照样能用。`reviewTimeoutMs` 改为**总预算**，按剩余候选数动态分配（单模型挂死不能吃掉全部预算，但也不能切得太碎——实测一次完整整理要 20~70s）
- **报错翻成人话**（`lib/llm.js` 新增 `describeFail`）：原来直接把上游 JSON 甩到 toast（`HTTP 502: {"error":{"message":"coder: ...pricingUrl..."}}`），现在按状态码给出中文说明；全失败时列出每个候选各自的原因
- 「AI 起草领域描述」同样走候选链；没有配置任何模型时明确报「没有可用模型」，不再用一个必然失败的默认值

### Fixed

- 领域起草描述接口此前会把模型返回的描述截到 500 字符（与 100~200 字的要求不符），现按 2000 字符上限截断

## [0.3.3] - 2026-12-11

记忆读取与草稿审批接口的准入改成只有一条路：宿主会话鉴权。鉴权不可用时一律拒绝，不再退回复刻围栏。

### Security

- `lib/trust.js` 删掉自建围栏（Host loopback + Origin 同源）兜底，`index.js` 不再保留 `hostAllowed`/`originOk`。判定只剩宿主 `connection` 一条路：
  - `connection.admit` 返回 `{ peer }` → 放行（`peer.principal` 就是身份）
  - 宿主没有 `connection` 服务 → 403（无法确认身份或权限）
  - 闸门没建立起来 → 503
  - 宿主判定抛错、或没给出结论 → 503（fail-closed，不放行）
  - 老宿主（DSH < 0.2.3）只有 `requestRejection`、给不出身份 → 503（确认不了是谁在读、谁在审批）
- 原因：旧围栏只看 Host/Origin、不看登录，等于默认本机任意进程都能读走整个记忆库，并能代替人审批草稿入库
- 读取与审批走同一个闸门，不存在"只挡读取、不挡审批"的路径

### Test

- 离线测试 42 项全绿（`npm test`）

## [0.3.2] - 2026-12-11

### Changed

- **全局记忆注入从"条数"改为"标题清单"**：原来 systemPrompt 里只有 `全局记忆 7 条`，模型没有任何可对齐的线索。扫全部 90 个会话日志实测：26 次 `memory_search` 调用中 **`scope=global` 为 0 次**——只给数字等于不存在。现在注入最多 10 条标题（每条截 30 字，约 250 token），正文仍走 `memory_search scope="global"` 按需取。条数超限时按 `priority=high` 优先、`updated_at` 倒序取，避免 jsonl 追加序把最新条目截掉；空标题条目跳过
- **`/search` 增加检索纪律**：指令里限定"最多 2 次，命中即用，不要用措辞相近的 query 重复检索同一考点"。实测一个任务出现过 18 次检索，其中至少 4 组是同一考点的重复 query，累计约 2–3 万 token

## [0.3.1] - 2026-12-08

### Added

- **`/search <领域slug|all|global> <任务>` slash 命令**：`ctx.inject(['commands'])` 注册（宿主无 commands 服务时 fail-open 只留工具），handler 用 `agent.steer` 下发"先调 `memory_search` 再执行任务"的指令——把"要不要查记忆库"从模型自由心证变成用户显式触发，解决领域地图被忽略的问题
- 领域不存在时直接报错并列出可用领域；领域名含空格走最长前缀匹配；`ALL`/`GLOBAL` 大小写不敏感；`agent` 缺失时给明确错误而不是 TypeError；注册表为空但 `domains/` 下仍有数据文件时提示 `domains.json` 可能已损坏（不再误报"还没有任何领域"）
- steer 指令任务中立化：命中后必须**执行**任务本身（操作直接动手、提问才回答），不再把流程框成"检索→汇报"（修复"让 AI 去上传它只输出避坑清单"）；移除结尾"建议点「整理记忆」"的强制话术

### Fixed

- **`Error: tool "memory_search" returned invalid output: value is not lossless JSON`**：宿主把工具返回值写进会话事件日志，日志拒绝不能无损 JSON 往返的内容；命中条目来自 jsonl 历史数据，字段缺失很常见（实测 24 条里 10 条缺 `priority`、6 条缺 `domain`、1 条缺 `evidence`），`undefined` 字段让整轮工具调用失败。新增 `lib/json-util.js` 的 `toLosslessJson()`（去掉 undefined 字段、NaN/Infinity→null、Date→ISO、循环引用→null），`memory_search` 返回前统一清洗；schema 必填项（id/type/scope/title/content）一律给字符串
- 离线测试 42 → 44 项

### Changed

- **领域描述改为选填**：`addDomain` 不再因空描述抛错，`updateDomain` 显式传空串即清空（原来空串被静默忽略，UI 看着清了刷新又回来）；前端只校验名称
- 领域地图在描述为空时不再输出悬空分隔符（systemPrompt 注入 / `memory_search` 返回 / 整理 prompt 三处）；「发现项目」蒸馏检索词时描述为空降级为按领域名理解

## [0.3.0] - 2026-12-05

### Security

- **记忆库接口改为走宿主准入检查**：路由挂在 `/memory/api/*` 长前缀下，webServer 最长前缀优先命中，**根本走不到宿主 `/api` 的准入检查**；原来的自建围栏只查 Host loopback + Origin 同源，未登录的浏览器只要同源就能读到记忆条目（写接口在 Origin 缺失时也会放行）
- 新增 `lib/trust.js`：`createRequestGate()` 优先用宿主 `connection.admit`（老宿主退回 `requestRejection`），宿主调用抛错一律 503 不放行（fail-closed），没有 connection 服务时才退回自建围栏（自 0.3.3 起失效：不再退回 `requestRejection` 与自建围栏，只走宿主会话鉴权，见本文顶部 [0.3.3]）
- 准入判定必须在声明了 `connection` registry 的 context 里读取（否则 `admit` 抛错 → 全部 403，这是 dshmarket issue #1299 记过的坑）
- 复刻宿主 `isTrustedApiRequest` 的判定形状：loopback/trustedHosts、cross-site 拒、Origin 同源、`Origin: null` 拒、Chrome 151+ loopback 无端口按 hostname 匹配
- 实测：未带宿主 cookie 401、跨域 Origin 403、带 cookie 200，与宿主 `/api` 路由行为一致
- 离线测试 34 → 41 项

## [0.2.15] - 2026-12-03

### Fixed

- **草稿超一屏时点「✓ 入库」/「确认」页面跳回顶部**：`bodyEl` 自身是滚动容器，`renderBody()` 的 `innerHTML=''` 让 scrollHeight 塌缩、scrollTop 被钳到 0。现在同视图重渲前记录 `scrollTop`，内容异步落地（`fetchInto`）后恢复一次；切视图/切 tab 仍归零。入库选领域、丢弃、编辑、整理完成等所有就地操作不再跳屏

## [0.2.14] - 2026-12-03

### Fixed

- **整理完成后顶部栏按钮永远卡「整理中」**：review done 分支在"正查看该会话"时只调 `renderBody()` 漏了 `syncBar()`——而「✨ 整理」按钮有两处渲染（顶部栏 syncBar + 会话卡 renderBody），顶部栏那份永远不刷新。现在无条件双刷。会话卡按钮此前正常，所以表现为"草稿进来了但按钮还卡着"

## [0.2.13] - 2026-12-03

### Docs

- README 双语化：英文文档在前、中文文档在后，结构一一对应（npm/GitHub 页面直接可读）

## [0.2.12] - 2026-11-29

### Fixed

- **升级全局幂等漏洞**：全局副本被归档后再点「升级全局」，去重查询命中归档条目直接返回——前端提示成功但库里不可见。现在归档副本会被复活（status→active）
- **升级副本沿用原 id**：`promoteToGlobal` 的 `rest` 把原条目 id 带进全局副本，「本会话记忆」视图把原件和副本显示成两张同 id 卡。副本现在分配新 id，溯源视图按 promoted_from_id 去重（与 searchMemories 口径一致）
- **删除领域计数口径矛盾**：`deleteDomain` 统计含归档条目，而卡片用 `countDomainMemories` 只算 active——用户看到"0 条记忆"却删不掉。现在 active>0 报"还有记忆条目"，仅剩归档时报"还有 N 条归档记忆"并说明会一并清除
- **jobId 毫秒碰撞**：`job-${Date.now().toString(36)}` 两个会话同一毫秒启动会互相覆盖 job 状态——加随机后缀
- **日志可能整体静默失效**：`~/.dsh/_local/` 目录不存在时 `appendFileSync` 每次抛错被 catch 吞掉——启动时 mkdirSync 兜底；超 512KB 滚动成 `.1` 单代

### Changed

- `index.js` `export const version` 改为 `createRequire` 读 package.json——版本号单一事实源，发版只改一处
- package.json 增加 `engines: node>=22.15`（`zlib.zstdDecompressSync` 的最低要求，老环境 import 阶段就能看懂报错）
- README 新增「命名沿革」表：仓库目录 `dsh-memory-book` / npm 包 `dsh-memory-domains` / cordis 名 `memory-book` / 数据目录 `memory-domains` 的对应关系

## [0.2.11] - 2026-11-29

### Fixed

- **「整理中」永久卡死（根因修复）**：client `fetch` 无超时——一条半开连接的 `/api/review/status` 请求永不 settle，`pollReview` 先 clearTimeout 再等回调重排，挂起=轮询链静默死亡，job 实际已完成但按钮永远「整理中」。实测日志：02:42:29 最后一次轮询成功后再无请求，草稿已落盘。GET 类请求统一 `AbortSignal.timeout(15s)`，超时走 catch→pollFail 重试自愈；POST 默认 90s（discover 显式放宽 150s）

## [0.2.10] - 2026-11-28

### Fixed

- **memory_search 上下文膨胀**：命中返回完整 entry（含 history 20 条快照 + 8000 字 content），10 条命中可塞入 10 万+ token——改为瘦身结构（剥 history、content 截 1500 字），agent 只需判断"值不值得看"
- **路径穿越防护**：`domainFileFor`/`candFileFor` 的 slug/session 参数直拼文件路径，API 入参可达——加 safeKey 校验拒绝 `/`、`\`、`..`
- **空查询截断藏最新条目**：`searchMemories` 空 query 按文件顺序 slice，超 limit 时最新记忆不可见——改 created_at 倒序
- **discover 结果丢失**：请求途中离开又回到同一领域，renderBody 摘掉结果卡后响应回来只更新 detached 节点——现在重新挂回顶部
- **预热轮询定时器不随关面板清理**：面板关闭后 6s 重试仍在隐藏 DOM 上空转——sessTimer 随 setOpen(false) 清除
- **顶层表单可叠加**：连点「＋添加」/「新建领域」会堆多个表单——新表单插入前清掉已有顶层表单

### Changed

- `GET /api/sessions` 的 `sessionsPending`/`listSessions` 共用一次 `listSessionFiles`（原各 stat 一遍目录）
- `buildReviewPrompt` 领域清单封顶 15 条（与 systemPrompt 注入同规格）
- `acceptCandidate` 剥掉草稿冗余的 `session` 字段（正式条目用 `source_session`）；history 快照不再记恒等于文件 slug 的 `domain`
- `slugify` 截断后再收一次首尾 `-`；`listSessions` 支持传入预取 files

## [0.2.9] - 2026-11-28

### Fixed

- **草稿「✗ 丢弃」按钮失灵**：前端渲染了 `data-op="reject"` 但 `cardOp` 没有对应分支，点击静默无反应——补上 `POST /api/candidates/reject` 调用（后端路由本已存在）
- **JSONL 坏行静默丢条目**：`readJsonl` 解析失败的行直接被过滤且无备份——现在与 `readJson` 同策略：先留 `.corrupt-<ts>` 备份原文件，再把干净行原子写回
- **坏会话文件导致永久轮询**：`warmSessionMeta`/`listSessions` 对解压失败的会话不写缓存，占位缺失使 `pending` 永远 >0，前端每 6s 轮询触发全量重解压——失败条目也按 size/mtime 指纹缓存（文件变动自然重试）

### Changed

- `api()` 对非 JSON 响应（代理/宿主 HTML 错误页）抛出带 HTTP 状态码的错误，区分"接口未注册"与业务 `ok:false`

## [0.2.8] - 2026-11-28

### Fixed

- **CSS 非法值**：`.dshmb-ddesc` 的 `-webkit-box-orient:all` → `vertical`（非法值会被丢弃，靠默认值侥幸工作，显式写对）

### Changed

- `typeBadge`/`prioBadge` 抽出共用（memCardHtml/candCardHtml 徽章拼接去重）；`renderSessionView` 合并重复的 tabs 赋值；`runDiscover` 的 `discBusy` 复位改 `.finally`

## [0.2.7] - 2026-11-28

### Fixed

- **表单被杀·根治**：`renderBody` 重渲染前摘出顶层 `.dshmb-form`、渲染完插回——之前 hasTransientUI 守卫只挡了轮询路径，`pollReview` 完成/`cardOp`/`acceptgo`/`startReview` 等异步回调仍会清掉正在输入的表单。守卫降级为防抖动优化；显式导航（返回/点卡片/切 tab/重开面板）仍会丢弃表单，避免跨视图错位提交
- **readBody 超限挂死**：body >1MB 时 `req.destroy()` 后 `end`/`error` 可能不再触发，Promise 永不 settle——补 `close` 兜底 reject

### Changed

- `showCandidateForm` 找卡片改 `querySelector`+`closest`（原来遍历全部卡片逐个找）；`GET /api/candidates` 去重取参；`addDomain` slug 去重循环不再重复 `slugify`

## [0.2.6] - 2026-11-28

### Changed

- **纯精简重构，无行为变化**：client.js 抽出 `mkBtn`/`fetchInto`/`chipsHtml`+`wireChips`/`pollFail` 四个公共件，删除死代码 `useOpen`/`subs`/`setBodyHtml`/`showDomainEdit`/`cardOp.accept`；`fetchInto` 改为只 replaceWith 加载提示节点、不再重写 innerHTML，瞬态 UI（表单/发现卡）存活机制更简单更稳
- index.js：`scopeOf` 归一 scope 参数、`sessionsPending` 去重调用、mergeConfig 去掉冗余的 sessionsDir 预解析
- store.js：`writeJsonl`/`writeJson` 合并为 `atomicWrite`，字符串截断统一走 `clip`
- review.js：动态 `await import('./llm.js')` 改静态 import
- metaCache 清理补两个边界：删除条目计入 dirty 触发落盘；`files` 为空（readdir 瞬时失败）时跳过清理，防误清整个缓存

## [0.2.5] - 2026-11-28

### Fixed

- **残留守卫缺口**：`refreshSessions` catch 分支补 `hasTransientUI`；`pollReview` catch 与 `!ok` 统一走 5 次重试（一次 fetch 抖动不再放弃追踪）
- **discover 防连点**：`discBusy` 锁，避免重复 LLM 调用+重复结果卡
- **metaCache 慢性膨胀**：预热结束后清理已删除会话的缓存条目
- **promotedIds 误伤**：已归档的全局副本不再隐藏领域原件（否则记忆在 all 检索凭空消失）
- **readJson 静默丢数据**：domains.json 解析失败先备份为 `.corrupt-*` 再返回 fallback，防止下次写入覆盖损坏文件
- **migrateLegacy 崩插件**：apply 中迁移失败降级为跳过，不再拖垮加载
- **discover LLM 单点**：蒸馏失败降级用领域名直接搜，不再整体 502
- `index.js` 导出 version 与 package.json 保持同步机制（本次 0.2.5）

## [0.2.4] - 2026-11-28

### Fixed

- **表单被自动刷新销毁**：会话预热期间 `refreshSessions` 每 6s `renderBody` 重建卡片墙，新建/编辑领域表单打字到一半被清掉；自动轮询（sessions/domains）与卡片墙搜索框在检测到 `.dshmb-form`/`.dshmb-disc` 瞬态 UI 时跳过重渲染，数据照常更新
- **`renderMemories` 异步回包杀表单**：进领域后 fetch 未返回时打开「＋添加」，回包 `innerHTML` 重写把表单清掉；改 `setBodyHtml` 先摘出瞬态节点写完插回

## [0.2.3] - 2026-11-28

### Fixed

- **新会话标题不预热**：`warmSessionMeta` 只在启动跑一次，运行期新会话永远进不了缓存、列表一直显示 id 前缀；`GET /api/sessions` 在 pending>0 时自愈补预热（幂等+防重入），并按 mtime 倒序
- **review 去重顺序**：重复 POST 先查重再解压轨迹，不再白跑 IO
- **updateMemory 补齐校验**：type 枚举过滤、title/content/evidence 截断、status 归一——与 addMemory 同规格
- **distillQueries JSON 提取**：贪婪正则改首个无嵌套括号组，防 `'["a"] 说明 [b]'` 误配

## [0.2.2] - 2026-11-28

### Fixed

- **acceptCandidate 丢草稿**：领域在草稿待审期间被删时，splice 先于 addMemory 执行导致草稿静默丢失；现先校验领域存在再动草稿；`deleteDomain` 同步把"候选区有引用"纳入拒绝条件
- **关面板卡死复发**：`setOpen(false)` 停轮询但 `reviewJob` 残留，重开后按钮永远显示「整理中」；重开时恢复 `pollReview`
- **promoteToGlobal 重复升级**：同一条目可产生多条全局副本；现按 `promoted_from_id` 幂等
- **review job 泄漏**：客户端不轮询时 running job 永久滞留 Map；加超时兜底 + 同会话 running 去重
- **updateMemory 越权 patch**：`scope`/`domain` 可被 patch 改写造成文件与归属错位；加字段白名单
- **migrateLegacy 崩溃重跑重复**：按目标库同 id 去重
- **distillQueries 吃进解释行**：改 JSON 数组优先解析 + 全角句读过滤（保留 `language:python` 类限定符）
- **warmSessionMeta**：按 mtime 倒序预热 + 每 25 个增量落盘，崩溃不丢进度

## [0.2.1] - 2026-11-28

### Fixed

- **整理状态卡死**：job 状态查询失败（宿主重启/job TTL 过期/瞬时抖动）时只清状态不重渲染，「整理中…」按钮永久卡住；现改为重试 5 次后放弃并刷新 UI + toast 提示

## [0.2.0] - 2026-11-28

### Added

- **🔍 发现项目**：领域详情页一键按领域画像搜 GitHub——AI 把领域名称+描述蒸馏成 3~5 个检索词，GitHub repo 搜索（stars 排序、去重、单词失败不拖垮整体）；`POST /api/discover`；可配 `githubToken`/`GITHUB_TOKEN` 提额

## [0.1.1] - 2026-11-27

首个公开版本。

### Added

- **领域中心知识库**：`domains.json` 注册表 + `domains/<slug>.jsonl` 分域存储 + `global.jsonl` 全局库；领域由用户手动创建（名称+描述必填），AI 可起草描述
- **人审管线**：会话轨迹（含工具调用/报错）→ AI 起草草稿 → 人审选领域/全局入库；草稿可编辑、可丢弃
- **`memory_search` 工具**：agent 只读检索，BM25 排序 + CJK bigram 召回 + AND 优先；结果附领域地图（slug/名称/描述）注入 system prompt
- **优先级 `priority`**：AI 建议 high/normal，人审可在入库选择器/编辑表单/入库后开关调整；high 条目检索 ×1.5 加权
- **领域→全局升级**：`promoted_from_id` 溯源去重
- **本机 API 面板**：领域卡片墙、新建/编辑领域、会话来源视图、待审草稿、归档/删除
- **存储**：JSONL tmp+rename 原子写、条目 history 截断快照（封顶 20）
- **迁移**：旧 `sessions/*.jsonl` 会话记忆自动迁移到领域/全局；数据目录 `memory-book` → `memory-domains` 自动改名

### Security

- 本机 HTTP API 校验 Host loopback + Origin 同源，防浏览器跨站写入（记忆投毒）（自 0.3.3 起失效：改为只走宿主会话鉴权，见本文顶部 [0.3.3]）

## [0.1.0] - 2026-11-26

内部开发版本，未发布。
