/**
 * @local/dsh-memory-book — 人审策展的 agent 记忆库（DSH 插件）
 *
 * 定位：管理"注入上下文的记忆"——AI 绝不自主写入，人点按钮才运行：
 *   整理记忆（读会话轨迹→AI起草→候选区）→ 人审 accept → 会话记忆库
 *   → 认为跨会话通用 → 手动"升级"进全局库
 * 读取侧：memory_search 工具让会话 agent 按需检索（只读，不写）。
 *
 * 前端：conversation.composer.dock 按钮 → 记忆卡面板（会话库/全局库/待审）。
 * API：/memory/api/*（同源，client.js fetch）。
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { sessionsRoot, listSessions, listSessionFiles, readSession, parseSession, decodeZstdFrames, metaCache } from './lib/session-log.js'
import * as store from './lib/store.js'
import { reviewSession } from './lib/review.js'

export const name = 'memory-book'
export const version = '0.1.0'
export const inject = ['tools', 'webServer']

const DEFAULTS = {
  enabled: true,
  baseUrl: 'http://127.0.0.1:8326/v1',
  apiKeyFile: path.join(os.homedir(), '.dsh', 'openai-gateway', 'api-key'),
  apiKey: '',
  reviewModel: 'gpt-4o-mini',
  reviewTimeoutMs: 180_000,
  memoryDir: '',                    // 空 → ~/.dsh/memory-book
  sessionsDir: '',                  // 空 → ~/.dsh/sessions
}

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
  cfg.memoryDir = cfg.memoryDir || path.join(os.homedir(), '.dsh', 'memory-book')
  cfg.sessionsDir = cfg.sessionsDir || sessionsRoot()
  const local = loadLocalSettings(cfg.memoryDir)
  for (const k of ['enabled', 'baseUrl', 'apiKeyFile', 'apiKey', 'reviewModel', 'reviewTimeoutMs', 'memoryDir', 'sessionsDir']) {
    if (local[k] !== undefined) cfg[k] = local[k]
  }
  return cfg
}

let CURRENT = mergeConfig({})
const reviewJobs = new Map()   // jobId → {state, session, drafts, error, started}
const JOB_TTL_MS = 10 * 60 * 1000   // 完成的 job 留 10 分钟供前端轮询，然后清理
function finishJob(jobId, patch) {
  reviewJobs.set(jobId, { ...reviewJobs.get(jobId), ...patch })
  setTimeout(() => reviewJobs.delete(jobId), JOB_TTL_MS).unref?.()
}

const LOG_FILE = path.join(os.homedir(), '.dsh', '_local', 'memory-book.log')
function log(msg) {
  try { fs.appendFileSync(LOG_FILE, new Date().toISOString() + ' ' + msg + '\n') } catch { /* ok */ }
}

/* ---- 会话元数据（标题/消息数）落盘缓存：首轮后台逐个解压预热，接口始终秒回 ---- */

function metaFile() { return path.join(CURRENT.memoryDir, 'session-meta.json') }

function primeMeta() {
  try { for (const [k, v] of Object.entries(JSON.parse(fs.readFileSync(metaFile(), 'utf8')))) metaCache.set(k, v) } catch { /* 无缓存 */ }
}
function flushMeta() {
  try { fs.writeFileSync(metaFile(), JSON.stringify(Object.fromEntries(metaCache))) } catch { /* ok */ }
}

async function warmSessionMeta() {
  const files = listSessionFiles(CURRENT.sessionsDir)
  let dirty = false
  for (const f of files) {
    const cur = metaCache.get(f.id)
    if (cur && cur.size === f.size && cur.mtime === f.mtime) continue
    try {
      const data = parseSession(decodeZstdFrames(fs.readFileSync(f.file)))
      metaCache.set(f.id, { size: f.size, mtime: f.mtime, title: data.title, cwd: data.cwd, msgs: data.msgs.length })
      dirty = true
    } catch { /* 解不出跳过 */ }
    await new Promise(r => setImmediate(r))   // 让出事件循环，不阻塞 API
  }
  if (dirty) flushMeta()
}

function sessionsPending() {
  return listSessionFiles(CURRENT.sessionsDir).filter(f => {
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
  })
}

const api = {
  // GET /api/sessions — 会话清单（秒回：标题走缓存，pending>0 表示后台还在预热）
  'GET /api/sessions': async () => ({
    ok: true,
    pending: sessionsPending(),
    sessions: listSessions(CURRENT.sessionsDir, { parseTitles: false }).map(s => ({
      id: s.id, title: s.title || s.id,
      cwd: s.cwd ? String(s.cwd).split(/[\\/]/).pop() : '',   // 只回 basename，不泄整机路径
      ws: s.ws, mtime: s.mtime, msgs: s.msgs,
    })),
  }),

  // GET /api/memories?scope=session|global&session=<id>&archived=1
  'GET /api/memories': async (req, url) => {
    const scope = url.searchParams.get('scope') === 'global' ? 'global' : 'session'
    const session = url.searchParams.get('session') || ''
    const includeArchived = url.searchParams.get('archived') === '1'
    const entries = store.listMemories(CURRENT.memoryDir, scope, session || undefined)
      .filter(e => includeArchived || e.status !== 'archived')
    return { ok: true, scope, session, entries }
  },

  // GET /api/candidates?session=<id>
  'GET /api/candidates': async (req, url) => ({
    ok: true, session: url.searchParams.get('session') || '',
    entries: store.listCandidates(CURRENT.memoryDir, url.searchParams.get('session') || ''),
  }),

  // POST /api/review {session} — 异步整理：解轨迹→AI起草→候选区
  'POST /api/review': async (req) => {
    const body = await readBody(req)
    const session = String(body.session || '').trim()
    if (!session) return jsonErr(400, 'session required')
    const data = readSession(CURRENT.sessionsDir, session)
    if (!data || !data.msgs.length) return jsonErr(404, '会话不存在或没有可读消息')
    const jobId = `job-${Date.now().toString(36)}`
    reviewJobs.set(jobId, { state: 'running', session, started: Date.now() })
    reviewSession(CURRENT, data)
      .then(({ drafts }) => {
        for (const d of drafts) store.addCandidate(CURRENT.memoryDir, session, { ...d, source: `review:${session}` })
        finishJob(jobId, { state: 'done', drafts: drafts.length, error: '' })
      })
      .catch(e => finishJob(jobId, { state: 'error', error: String(e?.message || e).slice(0, 300) }))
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

  // POST /api/candidates/accept|reject {session, id}
  'POST /api/candidates/accept': async (req) => {
    const b = await readBody(req)
    const e = store.acceptCandidate(CURRENT.memoryDir, String(b.session || ''), String(b.id || ''))
    return e ? { ok: true, entry: e } : jsonErr(404, '草稿不存在')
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

  // POST /api/promote {session, id} — 会话条目升级全局
  'POST /api/promote': async (req) => {
    const b = await readBody(req)
    const e = store.promoteToGlobal(CURRENT.memoryDir, String(b.session || ''), String(b.id || ''))
    return e ? { ok: true, entry: e } : jsonErr(404, '条目不存在')
  },

  // POST /api/archive {scope, session?, id, archived}
  'POST /api/archive': async (req) => {
    const b = await readBody(req)
    const scope = b.scope === 'global' ? 'global' : 'session'
    const e = store.updateMemory(CURRENT.memoryDir, scope, b.session, String(b.id || ''),
      { status: b.archived === false ? 'active' : 'archived' })
    return e ? { ok: true, entry: e } : jsonErr(404, '条目不存在')
  },

  // POST /api/delete {scope, session?, id}
  'POST /api/delete': async (req) => {
    const b = await readBody(req)
    const scope = b.scope === 'global' ? 'global' : 'session'
    return store.deleteMemory(CURRENT.memoryDir, scope, b.session, String(b.id || ''))
      ? { ok: true } : jsonErr(404, '条目不存在')
  },

  // POST /api/create {scope, session?, type, title, content, evidence?} — 手动记一张
  'POST /api/create': async (req) => {
    const b = await readBody(req)
    if (!b.title || !b.content) return jsonErr(400, 'title/content required')
    const scope = b.scope === 'global' ? 'global' : 'session'
    const e = store.addMemory(CURRENT.memoryDir, {
      scope, session: b.session, type: b.type, title: b.title, content: b.content,
      evidence: b.evidence, domain: b.domain, source: 'manual',
    })
    return { ok: true, entry: e }
  },
}

function jsonErr(code, error) { return { ok: false, error, _code: code } }

/* ---- 本机 API 防浏览器跨站调用（记忆投毒/删除是核心威胁）----
 * 浏览器跨域请求必带 Origin 且伪造不了；非浏览器本机客户端不带 Origin（本机已可信）。
 * Host 必须是 loopback——防 DNS rebinding 把 attacker.com 解析到 127.0.0.1。 */
const HOST_RE = /^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/i
function hostAllowed(req) { return HOST_RE.test(String(req.headers?.host || '')) }
function originOk(req) {
  const o = req.headers?.origin
  if (!o) return true
  try { return new URL(o).host.toLowerCase() === String(req.headers.host || '').toLowerCase() } catch { return false }
}

async function handleApi(req, res, pathname, search) {
  const key = `${req.method} ${pathname}`
  const handler = api[key]
  const url = new URL(search || '/', 'http://x')
  const t0 = Date.now()
  try {
    if (!hostAllowed(req)) { log(`API ${key} 403 bad host=${req.headers?.host}`); return json(res, 403, { ok: false, error: 'forbidden: untrusted host' }) }
    if (req.method !== 'GET' && req.method !== 'HEAD' && !originOk(req)) {
      log(`API ${key} 403 bad origin=${req.headers?.origin}`)
      return json(res, 403, { ok: false, error: 'forbidden: cross-origin' })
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
    hits: {
      type: 'array',
      items: {
        type: 'object', additionalProperties: true,
        required: ['id', 'type', 'scope', 'title', 'content'],
        properties: {
          id: { type: 'string' }, type: { type: 'string' }, scope: { type: 'string' },
          session: { type: 'string' }, title: { type: 'string' }, content: { type: 'string' },
          evidence: { type: 'string' }, domain: { type: 'string' }, source: { type: 'string' }, created_at: { type: 'string' },
        },
      },
    },
  },
}

const TOOL = {
  name: 'memory_search',
  description: '检索用户策展的记忆库（教训/事实/技能/偏好）。记忆由人审后入库；命中即有参考价值，未命中不代表没有相关经验。',
  parameters: {
    type: 'object', additionalProperties: false,
    properties: {
      query: { type: 'string', description: '检索关键词（标题/正文/来源子串匹配）' },
      scope: { type: 'string', description: "all(默认)|session|global" },
      session: { type: 'string', description: '限定会话 id（scope=session 时有用）' },
      type: { type: 'string', description: 'mistake|fact|skill|pref' },
      domain: { type: 'string', description: '领域标签过滤（如 robotics/stm32）；未标 domain 的通用条目始终命中' },
      limit: { type: 'number', description: '最多返回条数（默认10）' },
    },
    required: ['query'],
  },
  output: {
    schema: TOOL_OUTPUT_SCHEMA,
    render: (_args, value) => [{ type: 'text', text: renderHits(value) }],
  },
  async execute(args) {
    const hits = store.searchMemories(CURRENT.memoryDir, {
      query: String(args.query || ''),
      scope: ['session', 'global', 'all'].includes(args.scope) ? args.scope : 'all',
      session: String(args.session || ''),
      type: String(args.type || ''),
      domain: String(args.domain || ''),
      limit: Math.min(50, Math.max(1, Number(args.limit) || 10)),
    })
    return { hits, note: hits.length ? '' : `记忆库无命中：query="${args.query}"。未命中≠没有相关经验——可建议用户整理记忆或手动记录` }
  },
  presentCall: (args) => ({ card: 'generic', title: 'memory_search', rawInput: { query: String(args.query ?? '').slice(0, 120) } }),
}

function renderHits(value) {
  const hits = Array.isArray(value?.hits) ? value.hits : []
  if (!hits.length) return `（${value?.note || '记忆库无命中'}）`
  return hits.map(e =>
    `[${store.TYPE_LABEL[e.type] || e.type}${e.scope === 'global' ? '/全局' : ''}${e.domain ? '/' + e.domain : ''}] ${e.title}\n${e.content}` +
    (e.evidence ? `\n来源: ${e.evidence}` : '')).join('\n\n---\n\n')
}

/* ============================== apply ============================== */

export function apply(ctx, config) {
  const cfg = mergeConfig(config)
  CURRENT = cfg
  if (!cfg.enabled) { log('disabled by config'); return }
  log(`apply: memoryDir=${cfg.memoryDir} sessionsDir=${cfg.sessionsDir}`)
  fs.mkdirSync(cfg.memoryDir, { recursive: true })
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

  const routeObj = {
    kind: 'prefix', path: '/memory',
    handler: async (req, res) => {
      const u = new URL(req.url, 'http://127.0.0.1')
      log('raw url: ' + req.url)
      // 确定性前缀剥离：宿主可能把前缀路由挂在 /api/ 命名空间下（/api/memory/api/x）、
      // 直给（/memory/api/x）、或剥净（/api/x、/x）——按已知前缀逐层去掉，而不是取最后一段。
      let pathname = u.pathname.replace(/^\/api(?=\/)/, '').replace(/^\/memory(?=\/|$)/, '') || '/'
      if (!pathname.startsWith('/api')) pathname = '/api' + (pathname === '/' ? '' : pathname)
      await handleApi(req, res, pathname === '/' ? '/api' : pathname, u.search)
    },
  }
  try {
    const disposeRoute = ctx.webServer.register(routeObj, 'dsh-memory-book: 记忆库 API')
    log('webServer /memory registered')
    try { log('prefixes: ' + JSON.stringify([...ctx.webServer.prefixes.keys()])) } catch { /* ok */ }
    if (typeof ctx.on === 'function') ctx.on('dispose', () => { try { disposeRoute?.() } catch { /* ok */ } })
  } catch (e) {
    log('webServer 注册失败 ' + String(e?.stack || e).slice(0, 300))
    ctx.logger?.warn?.('memory-book: webServer 注册失败 ' + String(e).slice(0, 200))
  }
}
