/**
 * dsh-memory-domains — 人审策展的 agent 记忆库（DSH 插件）
 *
 * 定位：管理"注入上下文的记忆"——AI 绝不自主写入，人点按钮才运行：
 *   整理记忆（读会话轨迹→AI起草→候选区）→ 人审 accept → 选领域或全局入库
 *   → 领域记忆可手动"升级"进全局库（跨领域通用/精选）
 * 存储：domains/<slug>.jsonl 分领域 + global.jsonl 全局 + candidates/ 草稿暂存。
 * 读取侧：memory_search 工具让会话 agent 按需检索（只读，不写），结果附领域地图。
 *
 * 前端：conversation.composer.dock 按钮 → 记忆库面板（领域卡片墙/领域详情/全局库/会话来源）。
 * API：/memory/api/*（同源，client.js fetch）。
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { sessionsRoot, listSessions, listSessionFiles, readSession, parseSession, decodeZstdFrames, metaCache } from './lib/session-log.js'
import * as store from './lib/store.js'
import { reviewSession } from './lib/review.js'
import { chatAny as llmChatAny, describeFail } from './lib/llm.js'
import { discover } from './lib/github.js'
import { createRequestGate, NO_AUTH_MESSAGE } from './lib/trust.js'
import { toLosslessJson } from './lib/json-util.js'

export const name = 'memory-book'
// 版本号单一事实源：直接读 package.json，发版只改一处（cordis 展示用）
export const version = createRequire(import.meta.url)('./package.json').version
export const inject = ['tools', 'webServer', 'systemPrompt']

const NEW_MEMORY_DIR = path.join(os.homedir(), '.dsh', 'memory-domains')//传的默认路径


const GATEWAY_PORT = (() => { const p = parseInt(process.env.DSH_OPENAI_GATEWAY_PORT || '', 10); return p >= 1 && p <= 65535 ? p : 8326 })()//默认端口
//这个就是读取整个网关，（）这个就是箭头函数 ，因为参数没有，函数外面包一个括号，就是告诉这个函数这是一个语句，后面加个括号直接执行
const DEFAULTS = {
  enabled: true,
  baseUrl: `http://127.0.0.1:${GATEWAY_PORT}/v1`,   // dsh-our-free-model 内置 openai-gateway
  apiKeyFile: path.join(os.homedir(), '.dsh', 'openai-gateway', 'api-key'),
  apiKey: '',
  // 【取舍】不内置任何默认模型：旧默认 'gpt-4o-mini' 在 DSH 网关目录里根本不存在，
  // 必然失败一次。默认走"用户模型选择器选的模型"（从会话日志的 model/selection 事件读），
  // 没有选择记录时才用这里显式配置的 reviewModel（写在 settings.json 里）。
  reviewModel: '',
  reviewFallbackModels: [],                          // 额外的候选模型（渠道挂了自动换下一个）
  reviewTimeoutMs: 180_000,
  memoryDir: '',                    // 记忆库存在哪里
  sessionsDir: '',                  // 会话日志从哪读
  githubToken: '',                  // 空 → 匿名 GitHub 搜索（限流低）；也认环境变量 GITHUB_TOKEN
}

// Node 不展开 ~，配置里写 ~/... 会静默读不到文件——这里统一展开
//fs需要的路径展开去读写文件的一个类包含很多方法
function expandHome(p) {
  const s = String(p || '')
  if (s === '~') return os.homedir()//波浪线经常当作主目录然后这个就是展开
  if (s.startsWith('~/') || s.startsWith('~\\')) return path.join(os.homedir(), s.slice(2))
    //slice很显然就是砍掉前两个可能是反斜线的，join就是把主目录和后面的绝对路径拼接在一起

  return s
}//这个函数就是因为fs本身不支持展开~，所以这里就手动展开一下，而用户配置文件的习惯都有可能
// cordis.patch.yml 里的 config 是随仓库分发的通用默认；
// 本机差异（网关地址/模型名/密钥路径）放 memoryDir/settings.json，优先级最高、不进 git。
function loadLocalSettings(memoryDir) {
  try {
    const p = path.join(memoryDir, 'settings.json')
    if (fs.existsSync(p)) return JSON.parse(fs.readFileSync(p, 'utf8'))
  } catch (e) { log('settings.json 解析失败: ' + e.message) }
  return {}
}

function mergeConfig(raw = {}) {
  const cfg = { ...DEFAULTS, ...raw }
  cfg.memoryDir = expandHome(cfg.memoryDir) || NEW_MEMORY_DIR
  // 一次性目录迁移：用默认新路径且旧目录还在、数据未搬过 → 整体 rename（settings.json 一起走）
  
  const local = loadLocalSettings(cfg.memoryDir)
  for (const k of ['enabled', 'baseUrl', 'apiKeyFile', 'apiKey', 'reviewModel', 'reviewFallbackModels', 'reviewTimeoutMs', 'memoryDir', 'sessionsDir', 'githubToken']) {
    if (local[k] !== undefined) cfg[k] = local[k]
  }
  // settings.json 覆盖后统一归一化（~ 展开 + 默认值兜底）
  cfg.memoryDir = expandHome(cfg.memoryDir) || NEW_MEMORY_DIR
  cfg.sessionsDir = expandHome(cfg.sessionsDir) || sessionsRoot()
  cfg.apiKeyFile = expandHome(cfg.apiKeyFile)
  return cfg
}

let CURRENT = mergeConfig({})
// 【取舍】job 状态只存内存：重启即丢，客户端重试 5 次后放弃并提示——
// 整理草稿最终落盘在 candidates/*.jsonl，job 本身只是进度指示器，不值得持久化；
// 代价是"重启后查不到进行中的 job"，但草稿数据不受影响。TTL 双层：完成后 10min 清理，
// running 超过 reviewTimeoutMs+60s 由兜底定时器强制 error（客户端不轮询也不泄漏）。
const reviewJobs = new Map()   // jobId → {state, session, drafts, error, started}
const JOB_TTL_MS = 10 * 60 * 1000   // 完成的 job 留 10 分钟供前端轮询，然后清理
function finishJob(jobId, patch) {
  reviewJobs.set(jobId, { ...reviewJobs.get(jobId), ...patch })
  setTimeout(() => reviewJobs.delete(jobId), JOB_TTL_MS).unref?.()
}

const LOG_FILE = path.join(os.homedir(), '.dsh', '_local', 'memory-domains.log')
const LOG_MAX = 512 * 1024   // 单代上限；超限滚动成 .1（只留一代，够排障用）
try { fs.mkdirSync(path.dirname(LOG_FILE), { recursive: true }) } catch { /* ok */ }
function log(msg) {
  try {
    try { if (fs.statSync(LOG_FILE).size > LOG_MAX) fs.renameSync(LOG_FILE, `${LOG_FILE}.1`) } catch { /* 还没文件/滚动失败都无所谓 */ }
    fs.appendFileSync(LOG_FILE, new Date().toISOString() + ' ' + msg + '\n')
  } catch { /* ok */ }
}

/* ---- 会话元数据（标题/消息数）落盘缓存：首轮后台逐个解压预热，接口始终秒回 ---- */

function metaFile() { return path.join(CURRENT.memoryDir, 'session-meta.json') }

function primeMeta() {
  try { for (const [k, v] of Object.entries(JSON.parse(fs.readFileSync(metaFile(), 'utf8')))) metaCache.set(k, v) } catch { /* 无缓存 */ }
}
function flushMeta() {
  try { fs.writeFileSync(metaFile(), JSON.stringify(Object.fromEntries(metaCache))) } catch { /* ok */ }
}

let warming = false
async function warmSessionMeta() {
  if (warming) return
  warming = true
  try {
    // 最近的会话优先预热；每 25 个落盘一次，进程中途死掉不丢已完成的进度
    const files = listSessionFiles(CURRENT.sessionsDir).sort((a, b) => b.mtime - a.mtime)
    let dirty = false, sinceFlush = 0
    for (const f of files) {
      const cur = metaCache.get(f.id)
      if (cur && cur.size === f.size && cur.mtime === f.mtime) continue
      let entry
      try {
        const data = parseSession(decodeZstdFrames(fs.readFileSync(f.file)))
        entry = { size: f.size, mtime: f.mtime, title: data.title, cwd: data.cwd, msgs: data.msgs.length }
      } catch {
        // 解不出的会话也必须占位缓存——否则它永远 pending>0，前端每 6s 轮询
        // 都触发一轮全量重解压（实测 4 分钟 71 次请求的元凶）。文件 size/mtime
        // 变了指纹失配会自然重试，failed 标记仅作可读性说明。
        entry = { size: f.size, mtime: f.mtime, title: '', cwd: '', msgs: 0, failed: true }
      }
      metaCache.set(f.id, entry)
      dirty = true
      if (++sinceFlush >= 25) { flushMeta(); sinceFlush = 0 }
      await new Promise(r => setImmediate(r))   // 让出事件循环，不阻塞 API
    }
    // 清理已删除会话的缓存条目——metaCache 只增不删会让 session-meta.json 慢性膨胀。
    // files 为空时跳过：readdir 瞬时失败也返回 []，不能把整个缓存误清。
    if (files.length) {
      const live = new Set(files.map(f => f.id))
      for (const k of metaCache.keys()) {
        if (!live.has(k)) { metaCache.delete(k); dirty = true }
      }
    }
    if (dirty) flushMeta()
  } finally { warming = false }
}

function sessionsPending(files) {
  return files.filter(f => {
    const c = metaCache.get(f.id)
    return !(c && c.size === f.size && c.mtime === f.mtime)
  }).length
}

/* ============================== HTTP API ============================== */

function json(res, code, obj) {
  try {
    res.writeHead(code, { 'content-type': 'application/json; charset=utf-8' })
    res.end(JSON.stringify(obj))
  } catch { /* 断连 */ }
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = ''
    req.on('data', c => { data += c; if (data.length > 1_000_000) req.destroy() })
    req.on('end', () => { try { resolve(data ? JSON.parse(data) : {}) } catch (e) { reject(e) } })
    req.on('error', reject)
    // 超限 destroy 后 end/error 都可能不再触发——close 兜底，否则 Promise 永不 settle、请求挂死
    req.on('close', () => reject(new Error('request aborted')))
  })
}

function domainList() {
  return store.listDomains(CURRENT.memoryDir).map(d => ({
    ...d, count: store.countDomainMemories(CURRENT.memoryDir, d.slug),
  }))
}

const api = {
  // GET /api/sessions — 会话清单（秒回：标题走缓存，pending>0 表示后台还在预热）
  'GET /api/sessions': async () => {
    // 预热只在 apply 跑一次；运行期新会话靠这里自愈（pending>0 时补一轮，幂等+防重入）。
    // stat 一遍目录两个函数共用——sessionsPending/listSessions 各扫一遍太浪费。
    const files = listSessionFiles(CURRENT.sessionsDir)
    const pending = sessionsPending(files)
    if (pending > 0) warmSessionMeta().catch(() => {})
    return {
    ok: true,
    pending,
    sessions: listSessions(CURRENT.sessionsDir, { parseTitles: false, files }).map(s => ({
      id: s.id, title: s.title || s.id,
      cwd: s.cwd ? String(s.cwd).split(/[\\/]/).pop() : '',   // 只回 basename，不泄整机路径
      ws: s.ws, mtime: s.mtime, msgs: s.msgs,
    })),
    }
  },

  // ---- 领域 ----
  'GET /api/domains': async () => ({ ok: true, domains: domainList() }),

  'POST /api/domains': async (req) => {
    const b = await readBody(req)
    try {
      return { ok: true, domain: store.addDomain(CURRENT.memoryDir, { name: b.name, desc: b.desc }) }
    } catch (e) { return jsonErr(400, e.message) }
  },

  'POST /api/domains/update': async (req) => {
    const b = await readBody(req)
    const d = store.updateDomain(CURRENT.memoryDir, String(b.slug || ''), { name: b.name, desc: b.desc })
    return d ? { ok: true, domain: d } : jsonErr(404, '领域不存在')
  },

  'POST /api/domains/delete': async (req) => {
    const b = await readBody(req)
    const r = store.deleteDomain(CURRENT.memoryDir, String(b.slug || ''))
    return r.ok ? { ok: true } : jsonErr(400, r.error)
  },

  // POST /api/domains/draft {name, hint?} — AI 根据名称起草领域描述
  'POST /api/domains/draft': async (req) => {
    const b = await readBody(req)
    const name = String(b.name || '').trim()
    if (!name) return jsonErr(400, 'name required')
    const hint = String(b.hint || b.desc || '').trim()
    // 领域起草没有会话上下文可用（拿不到选择器记录），只能靠配置 + 兜底列表
    const models = [CURRENT.reviewModel, ...(CURRENT.reviewFallbackModels || [])].filter(Boolean)
    if (!models.length) return jsonErr(400, '没有可用模型：请在 settings.json 里配置 reviewModel 或 reviewFallbackModels')
    try {
      const { text } = await llmChatAny(CURRENT, models, [{
        role: 'user',
        content: [
          '你是知识库策展员。为下面这个领域写一段简洁的描述（100~200字），供 AI 检索时判断"任务是否属于此领域"。',
          '要求：说明这个领域覆盖什么、典型任务/关键词、不覆盖什么（防误召回）。只输出描述正文，不要标题。',
          `领域名称：${name}`,
          hint ? `补充说明：${hint}` : '',
        ].filter(Boolean).join('\n'),
      }], Math.min(CURRENT.reviewTimeoutMs, 60_000))
      return { ok: true, desc: text.trim().slice(0, 2000) }
    } catch (e) {
      return jsonErr(502, describeFail(e))
    }
  },

  // GET /api/memories?scope=domain&domain=<slug> | scope=global | scope=all&session=<sid>&archived=1
  'GET /api/memories': async (req, url) => {
    const scopeParam = url.searchParams.get('scope')
    const scope = ['domain', 'global', 'all'].includes(scopeParam) ? scopeParam : 'all'
    const includeArchived = url.searchParams.get('archived') === '1'
    const session = url.searchParams.get('session') || ''
    let entries
    if (scope === 'all' && session) {
      entries = store.listBySourceSession(CURRENT.memoryDir, session)
    } else {
      entries = store.searchMemories(CURRENT.memoryDir, {
        scope, domain: url.searchParams.get('domain') || '',
        includeArchived, limit: 500,
      })
    }
    return { ok: true, scope, entries: entries.filter(e => includeArchived || e.status !== 'archived') }
  },

  // GET /api/candidates?session=<id>
  'GET /api/candidates': async (req, url) => {
    const session = url.searchParams.get('session') || ''
    return { ok: true, session, entries: store.listCandidates(CURRENT.memoryDir, session) }
  },

  // POST /api/review {session} — 异步整理：解轨迹→AI起草→候选区
  'POST /api/review': async (req) => {
    const body = await readBody(req)
    const session = String(body.session || '').trim()
    if (!session) return jsonErr(400, 'session required')
    // 同一会话只允许一个 running job——绕过 UI 直连 API 也不会产出重复草稿；
    // 先查重再解压轨迹，重复请求不白跑 IO
    const dup = [...reviewJobs.entries()].find(([, j]) => j.session === session && j.state === 'running')
    if (dup) return { ok: true, job: dup[0], deduped: true }
    const data = readSession(CURRENT.sessionsDir, session)
    if (!data || !data.msgs.length) return jsonErr(404, '会话不存在或没有可读消息')
    // 毫秒+随机后缀：两个会话同一毫秒启动也不会互相覆盖 job 状态
    const jobId = `job-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`
    reviewJobs.set(jobId, { id: jobId, state: 'running', session, started: Date.now() })
    // running 态兜底 TTL：客户端不轮询（关面板等）时 job 也不能在 Map 里永久滞留
    setTimeout(() => {
      const j = reviewJobs.get(jobId)
      if (j && j.state === 'running') finishJob(jobId, { state: 'error', error: 'job timeout' })
    }, CURRENT.reviewTimeoutMs + 60_000).unref?.()
    // 候选模型顺序：会话模型选择器选的模型 > 配置的 reviewModel > 兜底列表
    // 【取舍】选择器优先于配置：用户在 DSH 里选哪个模型就是"我这次想用哪个"，
    // 配置只是没有选择记录时的退路；每个渠道都可能挂（401/402/429/5xx），
    // 所以把候选全试一遍，谁通用谁上。
    const models = [
      data.sessionModel, data.contextModel,
      CURRENT.reviewModel, ...(CURRENT.reviewFallbackModels || []),
    ].filter(Boolean)
    reviewSession(CURRENT, data, { domains: domainList(), models })
      .then(({ drafts, model: usedModel }) => {
        for (const d of drafts) store.addCandidate(CURRENT.memoryDir, session, { ...d, source: `review:${session}` })
        finishJob(jobId, { state: 'done', drafts: drafts.length, error: '', model: usedModel || '' })
      })
      .catch(e => finishJob(jobId, { state: 'error', error: describeFail(e).slice(0, 300) }))
    return { ok: true, job: jobId }
  },

  // GET /api/review/status?job=<id>
  'GET /api/review/status': async (req, url) => {
    const job = reviewJobs.get(url.searchParams.get('job') || '')
    if (!job) return { ok: false, error: 'job not found' }
    // 兜底：running 超过超时上限还没结束的视为卡死（进程被杀等异常路径）
    if (job.state === 'running' && Date.now() - job.started > CURRENT.reviewTimeoutMs + 60_000) {
      finishJob(url.searchParams.get('job'), { state: 'error', error: 'job timeout' })
      return { ok: true, ...reviewJobs.get(url.searchParams.get('job')) }
    }
    return { ok: true, ...job }
  },

  // POST /api/candidates/accept {session, id, scope:'domain'|'global', domain?}
  'POST /api/candidates/accept': async (req) => {
    const b = await readBody(req)
    try {
      const e = store.acceptCandidate(CURRENT.memoryDir, String(b.session || ''), String(b.id || ''),
        { scope: b.scope, domain: b.domain, priority: b.priority })
      return e ? { ok: true, entry: e } : jsonErr(404, '草稿不存在')
    } catch (e2) { return jsonErr(400, e2.message) }
  },
  'POST /api/candidates/reject': async (req) => {
    const b = await readBody(req)
    return store.rejectCandidate(CURRENT.memoryDir, String(b.session || ''), String(b.id || ''))
      ? { ok: true } : jsonErr(404, '草稿不存在')
  },

  // POST /api/candidates/update {session, id, type?, title?, content?, evidence?}
  'POST /api/candidates/update': async (req) => {
    const b = await readBody(req)
    const e = store.updateCandidate(CURRENT.memoryDir, String(b.session || ''), String(b.id || ''), b)
    return e ? { ok: true, entry: e } : jsonErr(404, '草稿不存在')
  },

  // POST /api/discover {domain: slug} — 领域画像 → AI 蒸馏检索词 → GitHub 搜索 → 项目列表
  'POST /api/discover': async (req) => {
    const b = await readBody(req)
    const d = store.getDomain(CURRENT.memoryDir, String(b.domain || ''))
    if (!d) return jsonErr(404, '领域不存在')
    try {
      return { ok: true, domain: d, ...(await discover(CURRENT, d)) }
    } catch (e) { return jsonErr(502, `发现失败：${String(e?.message || e).slice(0, 160)}`) }
  },

  // POST /api/promote {domain, id} — 领域条目升级全局
  'POST /api/promote': async (req) => {
    const b = await readBody(req)
    const e = store.promoteToGlobal(CURRENT.memoryDir, String(b.domain || ''), String(b.id || ''))
    return e ? { ok: true, entry: e } : jsonErr(404, '条目不存在')
  },

  // POST /api/archive {scope, domain?, id, archived}
  'POST /api/archive': async (req) => {
    const b = await readBody(req)
    const e = store.updateMemory(CURRENT.memoryDir, scopeOf(b), b.domain, String(b.id || ''),
      { status: b.archived === false ? 'active' : 'archived' })
    return e ? { ok: true, entry: e } : jsonErr(404, '条目不存在')
  },

  // POST /api/priority {scope, domain?, id, priority:'high'|'normal'} — 入库后调优先级
  'POST /api/priority': async (req) => {
    const b = await readBody(req)
    const e = store.updateMemory(CURRENT.memoryDir, scopeOf(b), b.domain, String(b.id || ''),
      { priority: b.priority === 'high' ? 'high' : 'normal' })
    return e ? { ok: true, entry: e } : jsonErr(404, '条目不存在')
  },

  // POST /api/delete {scope, domain?, id}
  'POST /api/delete': async (req) => {
    const b = await readBody(req)
    return store.deleteMemory(CURRENT.memoryDir, scopeOf(b), b.domain, String(b.id || ''))
      ? { ok: true } : jsonErr(404, '条目不存在')
  },

  // POST /api/create {scope:'domain'|'global', domain?, type, title, content, evidence?} — 手动记一张
  'POST /api/create': async (req) => {
    const b = await readBody(req)
    if (!b.title || !b.content) return jsonErr(400, 'title/content required')
    const scope = scopeOf(b)
    try {
      const e = store.addMemory(CURRENT.memoryDir, {
        scope, domain: b.domain, type: b.type, title: b.title, content: b.content,
        evidence: b.evidence, priority: b.priority, source: 'manual',
      })
      return { ok: true, entry: e }
    } catch (e2) { return jsonErr(400, e2.message) }
  },
}

function jsonErr(code, error) { return { ok: false, error, _code: code } }
// scope 参数归一：只认 'global'，其余一律按 'domain' 处理（与前端 data-scope 约定一致）
const scopeOf = b => (b.scope === 'global' ? 'global' : 'domain')

/* ---- 本机 API 准入（记忆投毒/删除是核心威胁）----
 * 判定只有一条路：宿主 connection 服务（带浏览器登录 cookie）。
 * 没有它 = 无法确认身份或权限 → 一律拒绝，不退回到只判 Host/Origin 的弱围栏
 * （那种做法等于默认本机任意进程都能读写整个记忆库）。见 lib/trust.js。 */

/** 当前请求闸门（apply 时建立；未建立时为 undefined → 一律拒绝）。 */
let GATE = null

async function handleApi(req, res, pathname, search) {
  const key = `${req.method} ${pathname}`
  const handler = api[key]
  const url = new URL(search || '/', 'http://x')
  const t0 = Date.now()
  try {
    // 没有闸门 = 这台宿主给不出会话鉴权 → 拒绝（fail-closed）。
    if (!GATE) {
      log(`API ${key} 503 no host gate`)
      return json(res, 503, { ok: false, error: NO_AUTH_MESSAGE })
    }
    // 宿主准入优先：连同宿主的浏览器登录 cookie 一起判。
    const denied = GATE.check(req)
    if (denied) {
      log(`API ${key} ${denied.status} denied by host gate`)
      return json(res, denied.status, { ok: false, error: denied.error })
    }
    if (!handler) { log(`API 404 ${key}`); return json(res, 404, { ok: false, error: 'not found' }) }
    const out = await handler(req, url)
    if (out && out._code) { log(`API ${key} → ${out._code} ${Date.now() - t0}ms`); return json(res, out._code, out) }
    log(`API ${key} → 200 ${Date.now() - t0}ms`)
    json(res, 200, out)
  } catch (e) {
    log(`API ${key} ERROR ${String(e?.stack || e).slice(0, 400)}`)
    json(res, 500, { ok: false, error: String(e?.message || e).slice(0, 300) })
  }
}

/* ============================== memory_search 工具 ============================== */

const TOOL_OUTPUT_SCHEMA = {
  type: 'object', additionalProperties: false, required: ['hits', 'note'],
  properties: {
    note: { type: 'string' },
    domains: {
      type: 'array',
      items: {
        type: 'object', additionalProperties: true,
        required: ['slug', 'name', 'desc'],
        properties: { slug: { type: 'string' }, name: { type: 'string' }, desc: { type: 'string' } },
      },
    },
    hits: {
      type: 'array',
      items: {
        type: 'object', additionalProperties: true,
        required: ['id', 'type', 'scope', 'title', 'content'],
        properties: {
          id: { type: 'string' }, type: { type: 'string' }, scope: { type: 'string' },
          domain: { type: 'string' }, priority: { type: 'string' }, title: { type: 'string' }, content: { type: 'string' },
          evidence: { type: 'string' }, source: { type: 'string' }, created_at: { type: 'string' },
        },
      },
    },
  },
}

export const TOOL = {
  name: 'memory_search',
  // 【取舍】描述写成"协议规范"而不是"这是什么"：模型面对一屏工具时靠 description 决定调不调，
  // 只说"这是检索工具"等于没给判据。这里明确写清何时该调、何时不必调、以及调用纪律
  // （最多 2 次、命中直接用、别换词重查）——对齐 billion-context 把 WHEN_NOT_TO_COMPRESS
  // 写进提示词的做法：约束模型的过度行动和欠行动同样重要。
  description: [
    '检索用户策展的长期记忆库（教训/事实/技能/偏好，按领域组织；只读，人审入库）。',
    '【何时该调】① 用户提到“上次/之前/老规矩/曾经”等历史经验指代；',
    '② 问题落在领域地图覆盖的范围内（见系统提示的 slug|名称：描述），尤其涉及具体技术栈、项目约定、环境坑位；',
    '③ 用户报错、你准备给方案、你要判断“这样对不对”——库里可能有同类教训。',
    '【何时不必调】与记忆库无关的通用知识问答。',
    '【纪律】一次查询覆盖全部关键词（多词按 AND 匹配、标题权重最高、中文可不加空格），最多 2 次；',
    '命中就直接采用并说明参考了哪条；未命中如实说“记忆库未命中”，不要换词反复重查。',
    'scope=domain&domain=<slug> 精搜单领域，scope=all 全库（结果附领域地图，可据此再精搜），scope=global 仅全局记忆。',
  ].join(''),
  parameters: {
    type: 'object', additionalProperties: false,
    properties: {
      query: { type: 'string', description: '检索关键词（标题/正文/来源子串匹配）' },
      scope: { type: 'string', description: 'all(默认，全部领域+全局)|domain(需配domain)|global' },
      domain: { type: 'string', description: '领域 slug（scope=domain 时必填；见结果中的领域地图）' },
      session: { type: 'string', description: '按来源会话 id 过滤（溯源）' },
      type: { type: 'string', description: 'mistake|fact|skill|pref' },
      limit: { type: 'number', description: '最多返回条数（默认10）' },
    },
    required: ['query'],
  },
  output: {
    schema: TOOL_OUTPUT_SCHEMA,
    render: (_args, value) => [{ type: 'text', text: renderHits(value) }],
  },
  async execute(args) {
    const scope = ['domain', 'global', 'all'].includes(args.scope) ? args.scope : 'all'
    const hits = store.searchMemories(CURRENT.memoryDir, {
      query: String(args.query || ''),
      scope,
      domain: String(args.domain || ''),
      session: String(args.session || ''),
      type: String(args.type || ''),
      limit: Math.min(50, Math.max(1, Number(args.limit) || 10)),
    })
    // 【取舍】返回给 agent 的命中要"瘦"：完整 entry 带 history（20 条快照）和 8000 字
    // content，10 条命中能塞进 10 万 token——agent 只需要判断"值不值得看"，
    // 所以剥掉 history、content 截 1500 字（仍远超扫读所需），要全文让用户去面板看。
    const slim = hits.map(e => ({
      // schema 必填项一律给字符串（老条目可能缺字段，undefined 会让宿主日志写入失败）
      id: String(e.id || ''), type: String(e.type || ''), scope: String(e.scope || ''),
      domain: e.domain, priority: e.priority,
      title: String(e.title || ''), content: String(e.content || '').slice(0, 1500),
      evidence: e.evidence, source: e.source, created_at: e.created_at,
    }))
    const domains = store.listDomains(CURRENT.memoryDir).map(d => ({ slug: String(d.slug || ''), name: String(d.name || ''), desc: String(d.desc || '') }))
    // 宿主把工具返回值写进会话事件日志，日志拒绝不能无损 JSON 往返的内容（undefined 字段等），
    // 报错形如 `value is not lossless JSON`——统一清洗后再返回
    return toLosslessJson({
      hits: slim, domains,
      note: slim.length ? '' : `记忆库无命中：query="${args.query}"。未命中≠没有相关经验——可建议用户整理记忆或手动记录`,
    })
  },
  presentCall: (args) => ({ card: 'generic', title: 'memory_search', rawInput: { query: String(args.query ?? '').slice(0, 120) } }),
}

function renderHits(value) {
  const hits = Array.isArray(value?.hits) ? value.hits : []
  const domains = Array.isArray(value?.domains) ? value.domains : []
  const head = domains.length
    ? `领域地图：${domains.map(d => `${d.name}(${d.slug})${d.desc ? '—' + String(d.desc).slice(0, 60) : ''}`).join('；')}\n\n`
    : ''
  if (!hits.length) return head + `（${value?.note || '记忆库无命中'}）`
  return head + hits.map(e =>
    `[${store.TYPE_LABEL[e.type] || e.type}${e.scope === 'global' ? '/全局' : e.domain ? '/' + e.domain : ''}] ${e.title}\n${e.content}` +
    (e.evidence ? `\n来源: ${e.evidence}` : '')).join('\n\n---\n\n')
}

/* ---- systemPrompt 注入：领域地图让 agent 知道"有哪些领域可搜" ---- */
// 【取舍】注入的是"地图"不是"内容"：只给 slug/名称/截断描述 + 全局标题（总预算约 2KB），
// 记忆正文一律走 memory_search 按需拉——system prompt 是每轮都付费的上下文，
// 把几百条记忆全注入既贵又稀释注意力；领域数封顶 15 防领域爆炸挤爆 prompt。
const PROMPT_MAX_DOMAINS = 15
const PROMPT_DESC_CHARS = 60
// 全局条目只注入标题：实测只给"N 条"时 AI 自主检索 scope=global 为 0 次——
// 没有可对齐的线索它就不会想到查；标题既给线索又不背正文（约 30 字/条）。
const PROMPT_MAX_GLOBAL = 10
const PROMPT_GLOBAL_CHARS = 30
function renderMemoryPrompt() {
  try {
    const domains = store.listDomains(CURRENT.memoryDir)
    // 【取舍】只展示前 10 条，按"high 优先、更新时间倒序"排：jsonl 是追加序（最旧在前），
    // 直接 slice 会在全局超过 10 条后丢掉最新条目——表现为"刚记的全局记忆 AI 却不知道"。
    const globalEntries = store.listMemories(CURRENT.memoryDir, 'global')
      .filter(e => e.status !== 'archived' && String(e.title || '').trim())
      .sort((a, b) => (Number(b.priority === 'high') - Number(a.priority === 'high'))
        || String(b.updated_at || '').localeCompare(String(a.updated_at || '')))
    if (!domains.length && !globalEntries.length) return ''
    const lines = [
      '<dsh_memory_book>',
      '用户策展的长期记忆库（memory_search 工具只读检索；AI 不会自动写入）。',
    ]
    if (domains.length) {
      lines.push('领域地图（slug|名称：描述）：')
      for (const d of domains.slice(0, PROMPT_MAX_DOMAINS)) {
        lines.push(`- ${d.slug}|${d.name}${d.desc ? '：' + String(d.desc).slice(0, PROMPT_DESC_CHARS) : ''}`)
      }
      if (domains.length > PROMPT_MAX_DOMAINS) lines.push(`- …另有 ${domains.length - PROMPT_MAX_DOMAINS} 个领域`)
    }
    if (globalEntries.length) {
      lines.push(`全局记忆 ${globalEntries.length} 条（跨领域；此处只列标题，正文用 memory_search scope="global" 取）：`)
      for (const e of globalEntries.slice(0, PROMPT_MAX_GLOBAL)) {
        const t = String(e.title || '')
        lines.push(`- [${e.type || 'fact'}] ${t.length > PROMPT_GLOBAL_CHARS ? t.slice(0, PROMPT_GLOBAL_CHARS) + '…' : t}`)
      }
      if (globalEntries.length > PROMPT_MAX_GLOBAL) lines.push(`- …另有 ${globalEntries.length - PROMPT_MAX_GLOBAL} 条`)
    }
    lines.push('用法：memory_search query="关键词"；scope=domain&domain=<slug> 精搜单领域，scope=all 全库。多词按 AND 匹配、BM25 排序（标题权重最高），中文可不加空格分词。')
    lines.push('未命中≠没有相关经验——可建议用户点「整理记忆」沉淀，或手动添加。')
    lines.push('</dsh_memory_book>')
    return lines.join('\n')
  } catch { return '' }
}

/** /search 输入解析："领域 任务"；第一段是领域 slug（或 all/global），其余全是任务。 */
export function parseSearchInput(rawInput) {
  const trimmed = String(rawInput || '').trim()
  if (!trimmed) return { error: '用法：/search <领域slug|all|global> <任务>，例：/search stm32 帮我排查串口乱码' }
  const sp = trimmed.search(/\s/)
  if (sp === -1) {
    return { error: `只写了一个词 "${trimmed}"，缺少任务或领域。正确写法：/search ${trimmed} <任务>（若 "${trimmed}" 其实是任务，写成 /search all ${trimmed}）` }
  }
  const domain = trimmed.slice(0, sp).trim()
  const task = trimmed.slice(sp).trim()
  if (!task) return { error: `只写了领域 "${domain}"，缺少任务。正确写法：/search ${domain} <任务>` }
  return { domain, task }
}

// 注册表为空但 domains/ 下还有数据文件 → 多半是 domains.json 损坏被 readJson 挪成了 .corrupt-*。
// 这时报"还没有任何领域"会让人以为知识全丢了，所以把线索一起给出来
function orphanDomainsHint() {
  try {
    const n = fs.readdirSync(path.join(CURRENT.memoryDir, 'domains')).filter(f => f.endsWith('.jsonl')).length
    return n ? `。注意：domains/ 下还有 ${n} 个领域数据文件但注册表是空的——domains.json 可能已损坏（找 domains.json.corrupt-*），请先在面板里重建领域` : ''
  } catch { return '' }
}

// 同 dsh-ai-review 的兜底：宿主缺 dsh-llm 时用原生 uuid 拼一个最小合法 user 消息
let _createUserMessage = null
async function loadCreateUserMessage() {
  if (_createUserMessage) return _createUserMessage
  try {
    const mod = await import('@deepseek-ai/dsh-llm')
    _createUserMessage = mod.createUserMessage
  } catch {
    const { randomUUID } = await import('node:crypto')
    _createUserMessage = (input) => ({ ...input, role: 'user', id: randomUUID() })
  }
  return _createUserMessage
}

/* ============================== apply ============================== */

export function apply(ctx, config) {
  const cfg = mergeConfig(config)
  CURRENT = cfg
  if (!cfg.enabled) { log('disabled by config'); return }
  log(`apply: memoryDir=${cfg.memoryDir} sessionsDir=${cfg.sessionsDir}`)
  fs.mkdirSync(cfg.memoryDir, { recursive: true })
  // 迁移失败不能拖垮插件加载——坏数据降级为"不迁移"，用户仍能进面板手动处理
  try {
    const mig = store.migrateLegacy(cfg.memoryDir)
    if (mig.migrated) log(`migrateLegacy: ${mig.migrated} 条存量记忆已迁移`)
  } catch (e) { log('migrateLegacy 失败（已跳过）: ' + String(e?.message || e).slice(0, 200)) }
  primeMeta()
  warmSessionMeta().then(() => log('warmSessionMeta done')).catch(e => log('warmSessionMeta error ' + String(e).slice(0, 200)))
  ctx.effect(() => {
    try {
      const dispose = ctx.tools.register(TOOL)
      log('memory_search registered')
      return () => dispose?.()
    } catch (e) {
      log('tools.register FAILED ' + String(e?.stack || e).slice(0, 400))
      throw e
    }
  }, 'memory-book: tool')

  // 可选：向 workflow-engine 润滑层注册 retriever 槽位（未安装 workflow-engine 时 fail-open）
  try {
    ctx.inject(['workflowBus'], (scoped) => {
      if (!scoped || typeof scoped.effect !== 'function' || !scoped.workflowBus || typeof scoped.workflowBus.register !== 'function') return;
      scoped.effect(() => {
        try {
          scoped.workflowBus.register(
            {
              id: 'memory-domains',
              slot: 'retriever',
              version,
              standaloneCapable: true,
              capabilities: ['memory_search'],
            },
            {
              search: async (query = {}) => {
                const scope = ['domain', 'global', 'all'].includes(query.scope) ? query.scope : 'all';
                const hits = store.searchMemories(CURRENT.memoryDir, {
                  query: String(query.query || ''),
                  scope,
                  domain: String(query.domain || ''),
                  session: '',
                  type: '',
                  limit: Math.min(50, Math.max(1, Number(query.limit) || 10)),
                });
                return hits.map(e => ({
                  id: String(e.id || ''),
                  sourceKind: e.scope === 'global' ? 'memory_global' : 'memory_domain',
                  ...(e.domain ? { domain: String(e.domain) } : {}),
                  title: String(e.title || ''),
                  content: String(e.content || ''),
                  source: String(e.source || e.evidence || ''),
                  ...(e.evidence ? { evidence: String(e.evidence) } : {}),
                  priority: e.priority === 'high' ? 'high' : 'normal',
                }));
              },
            },
          );
          log('workflow retriever slot registered');
          return () => { try { scoped.workflowBus.unregister?.('memory-domains'); } catch { /* ok */ } };
        } catch (e) {
          log('workflow retriever slot 注册失败（已跳过）: ' + String(e?.message || e).slice(0, 200));
          return () => {};
        }
      }, 'memory-book: workflow retriever slot');
    });
  } catch (e) {
    log('workflowBus 注入失败（已跳过）: ' + String(e?.message || e).slice(0, 200));
  }

  // slash 命令 /search <领域> <任务>（fail-open：宿主组合里没有 commands 服务就只保留工具）
  // 作用：把"先查记忆库再干活"从 AI 的自由心证变成用户显式触发，解决领域地图被忽略的问题
  try {
    ctx.inject(['commands'], (scoped) => {
      scoped.effect(() => {
        const cmd = {
          name: 'search',
          description: '先查记忆库再干活：/search <领域slug|all|global> <任务>',
          input: { hint: '<领域slug|all|global> <任务>' },
          handler: async ({ agent, rawInput }) => {
            const trimmed = String(rawInput || '').trim()
            // 注册表读不到就明确报错（不把非法 slug 推给 AI）；all/global 不依赖注册表
            let domains = null
            try { domains = store.listDomains(CURRENT.memoryDir) }
            catch (e) { log('/search 读注册表失败 ' + String(e?.message || e).slice(0, 200)) }
            // 领域名可能含空格（slugify 会把空格转 '-'，但 name 原样保留）——先做最长前缀匹配，
            // 命中即用剩余部分当任务；单词领域仍走 parseSearchInput 的首词拆分
            let parsed = null
            if (domains && trimmed) {
              const words = trimmed.split(/\s+/)
              for (let n = Math.min(words.length - 1, 8); n >= 2; n--) {
                const cand = words.slice(0, n).join(' ')
                const hit = domains.find(d => d.name === cand || d.slug === cand)
                if (hit) { parsed = { domain: hit.slug, task: words.slice(n).join(' ') }; break }
              }
            }
            if (!parsed) parsed = parseSearchInput(rawInput)
            if (parsed.error) return { kind: 'error', text: parsed.error }
            const key = parsed.domain.toLowerCase()   // all/global 大小写不敏感
            let scopeLine, scopeDesc = parsed.domain
            if (key === 'all') {
              scopeLine = 'scope 填 "all"（全库：所有领域 + 全局）'
            } else if (key === 'global') {
              scopeLine = 'scope 填 "global"（仅全局记忆）'
            } else if (!domains) {
              return { kind: 'error', text: '读取领域注册表失败，无法校验领域。请先修复 domains.json 后重试，或改用 /search all <任务> 走全库检索' }
            } else {
              const hit = domains.find(d => d.slug === parsed.domain) || domains.find(d => d.name === parsed.domain)
              if (!hit) {
                const avail = domains.map(d => `${d.slug}(${d.name})`).join('、') || '（注册表为空）'
                return { kind: 'error', text: `记忆库里没有领域 "${parsed.domain}"。可用领域：${avail}${orphanDomainsHint()}；另可写 all（全库）或 global（全局）` }
              }
              scopeLine = `scope 填 "domain"、domain 填 "${hit.slug}"（领域：${hit.name}）`
              scopeDesc = hit.name
            }
            if (!agent || typeof agent.steer !== 'function') {
              return { kind: 'error', text: '当前上下文没有可用的 agent，无法下发检索指令' }
            }
            const createUserMessage = await loadCreateUserMessage()
            try {
              agent.steer(createUserMessage({
                content: [{ type: 'text', text: [
                  `（插件指令）用户要求先检索记忆库再执行任务。任务：${parsed.task}`,
                  `第一步必须调用 memory_search 工具：query 从任务中提取核心关键词（可多词，按 AND 匹配），${scopeLine}。`,
                  '检索纪律：最多 2 次；命中即用，不要用措辞相近的 query 重复检索同一考点。',
                  '检索结果只作为已知经验参考（可一句话说明参考了哪条），随后立即执行任务本身：任务是操作就直接动手做，是提问才回答；不要只输出注意事项、操作清单或边界说明而不执行。',
                  '未命中时如实说"记忆库未命中"，然后照常执行任务。',
                  '执行完成后不要在结尾建议用户点「整理记忆」或其他沉淀动作。',
                  '不要跳过检索直接执行。',
                ].join('\n') }],
                // 宿主 v4 会话格式只认 producer-owned source：user 或 plugin+form/summary（同 dsh-ai-review 的 steer 用法）
                source: { kind: 'user' },
              }))
            } catch (e) {
              return { kind: 'error', text: '下发检索指令失败：' + String(e?.message || e).slice(0, 200) }
            }
            return { kind: 'success', text: `已下发检索指令（${scopeDesc}）：${parsed.task.slice(0, 80)}` }
          },
        }
        // fail-open：宿主已有同名命令或注册失败时只留工具，不拖垮插件
        let dispose
        try { dispose = scoped.commands.register(cmd) }
        catch (e) {
          log('/search 注册失败 ' + String(e?.message || e).slice(0, 200))
          return () => {}
        }
        log('/search command registered')
        return () => dispose?.()
      }, 'memory-book: /search command')
    })
  } catch (e) {
    log('/search 命令注册失败 ' + String(e?.message || e).slice(0, 200))
  }

  // systemPrompt 注入领域地图（fail-open：宿主没有该服务就跳过）
  if (ctx.systemPrompt && typeof ctx.systemPrompt.section === 'function') {
    try {
      const disposeSP = ctx.systemPrompt.section({ name: 'memory-book:hint', order: 700, text: renderMemoryPrompt })
      log('systemPrompt section registered')
      if (typeof ctx.on === 'function') ctx.on('dispose', () => { try { disposeSP?.() } catch { /* ok */ } })
    } catch (e) {
      log('systemPrompt.section 失败 ' + String(e?.message || e).slice(0, 200))
    }
  } else {
    log('systemPrompt 服务不可用，跳过领域地图注入')
  }

  const routeObj = {
    kind: 'prefix', path: '/memory',
    handler: async (req, res) => {
      const u = new URL(req.url, 'http://127.0.0.1')
      log('raw url: ' + req.url)
      // 确定性前缀剥离：宿主可能把前缀路由挂在 /api/ 命名空间下（/api/memory/api/x）、
      // 直给（/memory/api/x）、或剥净（/api/x、/x）——按已知前缀逐层去掉，而不是取最后一段。
      // 【取舍】这段是"防御宿主路由行为不一致"的脏代码——宿主若统一挂载方式，这里可简化成
      // 固定剥一层；保留它是因为观察到实际部署里两种挂法都出现过，错了表现为全部 API 404 很难查。
      let pathname = u.pathname.replace(/^\/api(?=\/)/, '').replace(/^\/memory(?=\/|$)/, '') || '/'
      if (!pathname.startsWith('/api')) pathname = '/api' + (pathname === '/' ? '' : pathname)
      await handleApi(req, res, pathname === '/' ? '/api' : pathname, u.search)
    },
  }
  try {
    // 准入闸门：优先用宿主的 connection 服务（同一把尺子 + 浏览器登录 cookie）。
    GATE = createRequestGate(ctx, (d) => {
      log(`请求被拒 status=${d.status} source=${d.source}`)
    })
    const disposeRoute = ctx.webServer.register(routeObj, 'dsh-memory-book: 记忆库 API')
    log('webServer /memory registered')
    try { log('prefixes: ' + JSON.stringify([...ctx.webServer.prefixes.keys()])) } catch { /* ok */ }
    if (typeof ctx.on === 'function') {
      ctx.on('dispose', () => {
        try { disposeRoute?.() } catch { /* ok */ }
        try { GATE?.dispose?.() } catch { /* ok */ }
        GATE = null
      })
    }
  } catch (e) {
    log('webServer 注册失败 ' + String(e?.stack || e).slice(0, 300))
    ctx.logger?.warn?.('memory-book: webServer 注册失败 ' + String(e).slice(0, 200))
    try { GATE?.dispose?.() } catch { /* ok */ }
    GATE = null
  }
}
