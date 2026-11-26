/**
 * store.js — 记忆库持久化（JSONL 文件，人审策展的事实源）
 *
 * 目录结构（memoryDir，默认 ~/.dsh/memory-book/）：
 *   global.jsonl              全局记忆（跨会话共享，人工升级进入）
 *   sessions/<sessionId>.jsonl  会话记忆（默认单元）
 *   candidates/<sessionId>.jsonl 整理草稿暂存区（人审前不进检索）
 *
 * 条目 schema：
 *   { id, type:'mistake'|'fact'|'skill'|'pref', scope:'session'|'global',
 *     session?, domain?, title, content, evidence?, source,
 *     status:'active'|'archived', created_at, promoted_from? }
 *   domain: 可选领域标签（如 robotics/stm32）；空=通用，任何领域检索都命中。
 * 文件小（几十~几百条），更新=整文件重写，简单可靠。
 */
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'

export const TYPES = ['mistake', 'fact', 'skill', 'pref']
export const TYPE_LABEL = { mistake: '教训', fact: '事实', skill: '技能', pref: '偏好' }

function fileFor(dir, scope, session) {
  if (scope === 'global') return path.join(dir, 'global.jsonl')
  if (!session) throw new Error('session scope 需要 session id')
  return path.join(dir, 'sessions', `${session}.jsonl`)
}
function candFileFor(dir, session) {
  return path.join(dir, 'candidates', `${session}.jsonl`)
}

function readJsonl(p) {
  try {
    return fs.readFileSync(p, 'utf8').split(/\r?\n/).map(l => l.trim()).filter(Boolean)
      .map(l => { try { return JSON.parse(l) } catch { return null } }).filter(Boolean)
  } catch { return [] }
}
function writeJsonl(p, entries) {
  fs.mkdirSync(path.dirname(p), { recursive: true })
  // 原子写：先写临时文件再 rename——崩溃/断电不会留下半截 jsonl
  const tmp = p + '.tmp'
  fs.writeFileSync(tmp, entries.map(e => JSON.stringify(e)).join('\n') + (entries.length ? '\n' : ''))
  fs.renameSync(tmp, p)
}

export function newId() {
  return 'm-' + Date.now().toString(36) + '-' + crypto.randomBytes(3).toString('hex')
}

/* ---------------- 记忆条目 ---------------- */

export function listMemories(dir, scope, session) {
  return readJsonl(fileFor(dir, scope, session))
}

export function addMemory(dir, entry) {
  const scope = entry.scope === 'global' ? 'global' : 'session'
  const p = fileFor(dir, scope, entry.session)
  const entries = readJsonl(p)
  const e = {
    id: entry.id || newId(),
    type: TYPES.includes(entry.type) ? entry.type : 'fact',
    scope,
    ...(scope === 'session' ? { session: entry.session } : {}),
    title: String(entry.title || '').slice(0, 200),
    content: String(entry.content || '').slice(0, 8000),
    ...(entry.evidence ? { evidence: String(entry.evidence).slice(0, 500) } : {}),
    ...(entry.domain ? { domain: String(entry.domain).slice(0, 50) } : {}),
    source: entry.source || 'manual',
    status: entry.status === 'archived' ? 'archived' : 'active',
    created_at: entry.created_at || new Date().toISOString(),
    ...(entry.promoted_from ? { promoted_from: entry.promoted_from } : {}),
    ...(entry.promoted_from_id ? { promoted_from_id: entry.promoted_from_id } : {}),
  }
  entries.push(e)
  writeJsonl(p, entries)
  return e
}

/** 按 id 更新条目（archive/编辑）。返回更新后的条目或 null。 */
export function updateMemory(dir, scope, session, id, patch) {
  const p = fileFor(dir, scope, session)
  const entries = readJsonl(p)
  const i = entries.findIndex(e => e.id === id)
  if (i < 0) return null
  entries[i] = { ...entries[i], ...patch, id: entries[i].id }
  writeJsonl(p, entries)
  return entries[i]
}

export function deleteMemory(dir, scope, session, id) {
  const p = fileFor(dir, scope, session)
  const entries = readJsonl(p)
  const next = entries.filter(e => e.id !== id)
  if (next.length === entries.length) return false
  writeJsonl(p, next)
  return true
}

/** 会话条目升级为全局（复制，不删原件；带 promoted_from 溯源）。
 *  promoted_from_id 记原条目 id——检索时用它去重，避免同一内容命中两次。 */
export function promoteToGlobal(dir, session, id) {
  const src = listMemories(dir, 'session', session)
  const e = src.find(x => x.id === id)
  if (!e) return null
  const { session: _s, scope: _sc, ...rest } = e
  return addMemory(dir, { ...rest, scope: 'global', promoted_from: session, promoted_from_id: id, source: e.source })
}

/* ---------------- 整理草稿（candidates） ---------------- */

export function listCandidates(dir, session) {
  return readJsonl(candFileFor(dir, session))
}

export function addCandidate(dir, session, draft) {
  const p = candFileFor(dir, session)
  const entries = readJsonl(p)
  const e = {
    id: draft.id || newId(),
    type: TYPES.includes(draft.type) ? draft.type : 'fact',
    scope: 'session',
    session,
    title: String(draft.title || '').slice(0, 200),
    content: String(draft.content || '').slice(0, 8000),
    ...(draft.evidence ? { evidence: String(draft.evidence).slice(0, 500) } : {}),
    ...(draft.domain ? { domain: String(draft.domain).slice(0, 50) } : {}),
    source: draft.source || `review:${session}`,
    status: 'candidate',
    created_at: new Date().toISOString(),
  }
  entries.push(e)
  writeJsonl(p, entries)
  return e
}

/** 草稿转正：从 candidates 移到 sessions 库，返回正式条目。 */
export function acceptCandidate(dir, session, id) {
  const cp = candFileFor(dir, session)
  const cands = readJsonl(cp)
  const i = cands.findIndex(c => c.id === id)
  if (i < 0) return null
  const draft = cands[i]
  cands.splice(i, 1)
  writeJsonl(cp, cands)
  const { status: _st, ...rest } = draft
  return addMemory(dir, { ...rest, scope: 'session', session, source: draft.source })
}

export function rejectCandidate(dir, session, id) {
  const cp = candFileFor(dir, session)
  const cands = readJsonl(cp)
  const next = cands.filter(c => c.id !== id)
  if (next.length === cands.length) return false
  writeJsonl(cp, next)
  return true
}

/** 草稿编辑（人审时改标题/正文/类型/来源），改完仍留在候选区。 */
export function updateCandidate(dir, session, id, patch) {
  const cp = candFileFor(dir, session)
  const cands = readJsonl(cp)
  const i = cands.findIndex(c => c.id === id)
  if (i < 0) return null
  const d = cands[i]
  cands[i] = {
    ...d,
    ...(patch.type && TYPES.includes(patch.type) ? { type: patch.type } : {}),
    ...(patch.title != null ? { title: String(patch.title).slice(0, 200) } : {}),
    ...(patch.content != null ? { content: String(patch.content).slice(0, 8000) } : {}),
    ...(patch.evidence != null ? { evidence: String(patch.evidence).slice(0, 500) } : {}),
    ...(patch.domain != null ? { domain: String(patch.domain).slice(0, 50) } : {}),
  }
  writeJsonl(cp, cands)
  return cands[i]
}

/* ---------------- 检索（memory_search 工具 + 面板共用） ---------------- */

/** 关键词检索：title/content/evidence 包含即命中（大小写不敏感，中文按子串）。
 *  domain 过滤：命中 domain 相同的条目 + 未标 domain 的通用条目。 */
export function searchMemories(dir, { query = '', scope = 'all', session = '', type = '', domain = '', includeArchived = false, limit = 20 } = {}) {
  const q = String(query).toLowerCase()
  const d = String(domain).toLowerCase()
  const out = []
  const scopes = scope === 'global' ? ['global'] : scope === 'session' ? ['session'] : ['session', 'global']
  // all 模式去重：已被全局版引用（promoted_from_id）的会话原件不再单独命中
  const promotedIds = new Set()
  if (scopes.length > 1) {
    for (const g of listMemories(dir, 'global')) if (g.promoted_from_id) promotedIds.add(g.promoted_from_id)
  }
  for (const sc of scopes) {
    const sessions = sc === 'global' ? [null] : (session ? [session] : listSessionFilesForStore(dir))
    for (const s of sessions) {
      for (const e of listMemories(dir, sc, s)) {
        if (sc === 'session' && promotedIds.has(e.id)) continue
        if (!includeArchived && e.status === 'archived') continue
        if (type && e.type !== type) continue
        if (d && e.domain && String(e.domain).toLowerCase() !== d) continue
        if (q && !(`${e.title}\n${e.content}\n${e.evidence || ''}`.toLowerCase().includes(q))) continue
        out.push(e)
        if (out.length >= limit) return out
      }
    }
  }
  return out
}

function listSessionFilesForStore(dir) {
  try { return fs.readdirSync(path.join(dir, 'sessions')).filter(f => f.endsWith('.jsonl')).map(f => f.replace(/\.jsonl$/, '')) }
  catch { return [] }
}
