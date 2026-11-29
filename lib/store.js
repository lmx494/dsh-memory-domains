/**
 * store.js — 记忆库持久化（JSONL 文件，人审策展的事实源）
 *
 * 目录结构（memoryDir，默认 ~/.dsh/memory-domains/）：
 *   domains.json                领域注册表 [{slug,name,desc,created_at}]
 *   domains/<slug>.jsonl        领域记忆（专业知识，单归属）
 *   global.jsonl                全局记忆（跨领域通用 + 从领域升级来的精选）
 *   candidates/<sessionId>.jsonl 整理草稿暂存区（人审前不进检索）
 *   sessions/<sessionId>.jsonl  存量会话记忆（仅迁移来源，迁移后不再写入）
 *
 * 条目 schema：
 *   { id, type:'mistake'|'fact'|'skill'|'pref', scope:'domain'|'global',
 *     domain?,                  // scope=domain 时是领域 slug
 *     source_session?,          // 溯源：记忆提炼自哪个会话
 *     title, content, evidence?, source,
 *     status:'active'|'archived', created_at, promoted_from?, promoted_from_id?,
 *     history?: [{at,title,content,type,evidence?,domain?}] }  // 截断快照，封顶 20
 * 文件小（几十~几百条），更新=临时文件+rename 原子写。
 * 检索：子串命中（保中文召回）+ BM25 排序；CJK 查询额外产生 bigram 补充词。
 */
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'

export const TYPES = ['mistake', 'fact', 'skill', 'pref']
export const TYPE_LABEL = { mistake: '教训', fact: '事实', skill: '技能', pref: '偏好' }

/* ---------------- 基础读写 ---------------- */

// key/session 会拼进文件路径——API 参数直达这里，拒绝分隔符与 .. 防目录逃逸
// （localhost 信任模型下非必需，但一行校验的成本远低于"哪天信任边界变了"的代价）
const SAFE_KEY = /^[^/\\]+$/
function safeKey(k, what) {
  const s = String(k || '')
  if (!s || s.includes('..') || !SAFE_KEY.test(s)) throw new Error(`非法${what}: ${s.slice(0, 40)}`)
  return s
}

function domainFileFor(dir, slug) { return path.join(dir, 'domains', `${safeKey(slug, '领域 slug')}.jsonl`) }
function globalFile(dir) { return path.join(dir, 'global.jsonl') }
function candFileFor(dir, session) { return path.join(dir, 'candidates', `${safeKey(session, '会话 id')}.jsonl`) }
function domainsFile(dir) { return path.join(dir, 'domains.json') }

function readJsonl(p) {
  let raw
  try { raw = fs.readFileSync(p, 'utf8') } catch { return [] }
  const items = []
  let bad = 0
  for (const l of raw.split(/\r?\n/)) {
    const t = l.trim()
    if (!t) continue
    try {
      const o = JSON.parse(t)
      if (o) items.push(o)   // 与旧 filter(Boolean) 同语义：null/false/0 行不算坏行也不入列
    } catch { bad++ }
  }
  // 坏行不能静默丢——条目会无声消失且无法追溯。与 readJson 同策略：
  // 先留 .corrupt 备份原文件，再把解析成功的行写回（原子写，重读即干净）。
  if (bad) {
    try { fs.copyFileSync(p, `${p}.corrupt-${Date.now().toString(36)}`) } catch { /* ok */ }
    try { writeJsonl(p, items) } catch { /* ok */ }
  }
  return items
}
function readJson(p, fallback) {
  try { return JSON.parse(fs.readFileSync(p, 'utf8')) } catch (e) {
    // 解析失败不能静默——否则下次 writeJson 会把损坏文件"覆盖修复"成空注册表，
    // 用户所有领域名存实亡。先把坏文件挪成 .corrupt 留证，再返回 fallback。
    if (e instanceof SyntaxError) {
      try { fs.renameSync(p, `${p}.corrupt-${Date.now().toString(36)}`) } catch { /* ok */ }
    }
    return fallback
  }
}
// writeJsonl/writeJson 共用的原子写：同目录随机临时文件 + rename——
// 崩溃/断电不留半截，多进程也不撞名
function atomicWrite(p, content) {
  fs.mkdirSync(path.dirname(p), { recursive: true })
  const tmp = `${p}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`
  fs.writeFileSync(tmp, content)
  try { fs.renameSync(tmp, p) } catch (err) { try { fs.rmSync(tmp, { force: true }) } catch { /* ok */ } throw err }
}
function writeJsonl(p, entries) {
  atomicWrite(p, entries.map(e => JSON.stringify(e)).join('\n') + (entries.length ? '\n' : ''))
}
function writeJson(p, obj) {
  atomicWrite(p, JSON.stringify(obj, null, 2))
}

const clip = (s, n) => String(s || '').slice(0, n)

export function newId() {
  return 'm-' + Date.now().toString(36) + '-' + crypto.randomBytes(3).toString('hex')
}

/* ---------------- 领域注册表 ---------------- */

/** 名称 → slug：保留中英文/数字/-/_，其余转 '-'，去重时加序号。 */
export function slugify(name) {
  const s = String(name || '').trim().toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fff_-]+/g, '-')
    .replace(/^-+|-+$/g, '').slice(0, 40)
    .replace(/^-+|-+$/g, '')   // 截断可能重新露出 '-'，再收一次尾
  return s || 'domain'
}

export function listDomains(dir) {
  return readJson(domainsFile(dir), [])
}

function saveDomains(dir, domains) { writeJson(domainsFile(dir), domains) }

export function getDomain(dir, slug) {
  return listDomains(dir).find(d => d.slug === slug) || null
}

/** 新建领域：name/desc 必填（desc 是检索路标，写不清等于没有）。 */
export function addDomain(dir, { name, desc }) {
  name = String(name || '').trim().slice(0, 60)
  desc = String(desc || '').trim().slice(0, 500)
  if (!name) throw new Error('领域名称必填')
  if (!desc) throw new Error('领域描述必填——它是 agent 检索时的路标')
  const domains = listDomains(dir)
  const base = slugify(name)
  let slug = base, i = 2
  while (domains.some(d => d.slug === slug)) slug = `${base}-${i++}`
  const d = { slug, name, desc, created_at: new Date().toISOString() }
  domains.push(d)
  saveDomains(dir, domains)
  return d
}

export function updateDomain(dir, slug, { name, desc }) {
  const domains = listDomains(dir)
  const d = domains.find(x => x.slug === slug)
  if (!d) return null
  if (name != null) { const n = String(name).trim().slice(0, 60); if (n) d.name = n }
  if (desc != null) { const s = String(desc).trim().slice(0, 500); if (s) d.desc = s }
  saveDomains(dir, domains)
  return d
}

/** 候选区里是否有草稿建议归属该领域（删领域前要一起考虑）。 */
function candidatesReferenceDomain(dir, slug) {
  const candDir = path.join(dir, 'candidates')
  let files = []
  try { files = fs.readdirSync(candDir).filter(f => f.endsWith('.jsonl')) } catch { return false }
  return files.some(f => readJsonl(path.join(candDir, f)).some(c => c.domain === slug))
}

/** 删除领域：还有记忆条目或待审草稿引用时拒绝（避免误删知识/草稿悬空），先归档/删除/迁移。 */
export function deleteDomain(dir, slug) {
  const domains = listDomains(dir)
  const i = domains.findIndex(d => d.slug === slug)
  if (i < 0) return { ok: false, error: '领域不存在' }
  // 计数口径与卡片一致（countDomainMemories 只算 active）——归档条目单独报数，
  // 否则用户看到"0 条记忆"却删不掉，提示还对不上
  const mems = listMemories(dir, 'domain', slug)
  const active = mems.filter(e => e.status !== 'archived').length
  if (active > 0) {
    return { ok: false, error: '该领域下还有记忆条目，请先归档/删除或迁移' }
  }
  const archived = mems.length - active
  if (archived > 0) {
    return { ok: false, error: `该领域下还有 ${archived} 条归档记忆，删除领域会一并清除，请先迁移或彻底删除` }
  }
  if (candidatesReferenceDomain(dir, slug)) {
    return { ok: false, error: '该领域还有待审草稿引用，请先处理草稿' }
  }
  domains.splice(i, 1)
  saveDomains(dir, domains)
  try { fs.rmSync(domainFileFor(dir, slug), { force: true }) } catch { /* ok */ }
  return { ok: true }
}

export function countDomainMemories(dir, slug) {
  return readJsonl(domainFileFor(dir, slug)).filter(e => e.status !== 'archived').length
}

/* ---------------- 记忆条目 ---------------- */

function fileForScope(dir, scope, key) {
  if (scope === 'global') return globalFile(dir)
  if (scope === 'domain') {
    if (!key) throw new Error('domain scope 需要领域 slug')
    return domainFileFor(dir, key)
  }
  throw new Error(`未知 scope: ${scope}`)
}

export function listMemories(dir, scope, key) {
  return readJsonl(fileForScope(dir, scope, key))
}

/** 跨领域+全局按 source_session 溯源（会话"贡献了哪些记忆"视图）。
 *  已升级全局的领域原件不再单列——全局副本带同一 source_session，
 *  不去重会显示成两张卡（与 searchMemories 的 promotedIds 口径一致）。 */
export function listBySourceSession(dir, sessionId) {
  const promoted = new Set()
  for (const g of readJsonl(globalFile(dir))) if (g.promoted_from_id && g.status !== 'archived') promoted.add(g.promoted_from_id)
  const out = []
  for (const d of listDomains(dir)) {
    for (const e of readJsonl(domainFileFor(dir, d.slug))) {
      if (e.source_session === sessionId && !promoted.has(e.id)) out.push(e)
    }
  }
  for (const e of readJsonl(globalFile(dir))) {
    if (e.source_session === sessionId) out.push(e)
  }
  return out
}

export function addMemory(dir, entry) {
  const scope = entry.scope === 'global' ? 'global' : 'domain'
  const domain = scope === 'domain' ? String(entry.domain || '') : ''
  if (scope === 'domain' && !domain) throw new Error('domain scope 需要领域 slug')
  if (scope === 'domain' && !getDomain(dir, domain)) throw new Error(`领域不存在: ${domain}`)
  const p = fileForScope(dir, scope, domain || null)
  const entries = readJsonl(p)
  const e = {
    id: entry.id || newId(),
    type: TYPES.includes(entry.type) ? entry.type : 'fact',
    scope,
    ...(scope === 'domain' ? { domain } : {}),
    ...(entry.source_session ? { source_session: clip(entry.source_session, 80) } : {}),
    title: clip(entry.title, 200),
    content: clip(entry.content, 8000),
    ...(entry.evidence ? { evidence: clip(entry.evidence, 500) } : {}),
    source: entry.source || 'manual',
    status: entry.status === 'archived' ? 'archived' : 'active',
    created_at: entry.created_at || new Date().toISOString(),
    ...(entry.priority === 'high' ? { priority: 'high' } : {}),   // 稀疏存储：只存 high，缺省即 normal——存量数据零迁移，检索时 === 'high' 判断
    ...(entry.promoted_from ? { promoted_from: entry.promoted_from } : {}),
    ...(entry.promoted_from_id ? { promoted_from_id: entry.promoted_from_id } : {}),
  }
  entries.push(e)
  writeJsonl(p, entries)
  return e
}

/** 按 id 更新条目（archive/编辑）。改内容类字段时把旧版本压进 history（封顶 20 条，只读审计）。
 *  返回更新后的条目或 null。 */
// 'domain' 不在列：条目物理位置由所在文件决定，domain 字段不可改（PATCHABLE 也不放行），
// 进 CONTENT_FIELDS 只会让 history 快照记一个恒等于文件 slug 的冗余值
const CONTENT_FIELDS = ['title', 'content', 'type', 'evidence']
const HISTORY_CAP = 20
// patch 白名单：scope/domain 不允许改——条目物理上躺在哪个文件里由 scope+key 决定，
// 放开会造成"文件在 A 领域、条目自称 B 领域"的错位。跨库移动请走 promote/delete+create。
const PATCHABLE = new Set(['title', 'content', 'type', 'evidence', 'status', 'priority'])
export function updateMemory(dir, scope, key, id, patch) {
  const p = fileForScope(dir, scope, key || null)
  const entries = readJsonl(p)
  const i = entries.findIndex(e => e.id === id)
  if (i < 0) return null
  const prev = entries[i]
  const clean = {}
  for (const k of Object.keys(patch || {})) if (PATCHABLE.has(k)) clean[k] = patch[k]
  // 与 addMemory 同规格：type 校验枚举、字符串截断
  if (clean.type !== undefined && !TYPES.includes(clean.type)) delete clean.type
  if (clean.title !== undefined) clean.title = clip(clean.title, 200)
  if (clean.content !== undefined) clean.content = clip(clean.content, 8000)
  if (clean.evidence !== undefined) clean.evidence = clip(clean.evidence, 500)
  if (clean.status !== undefined) clean.status = clean.status === 'archived' ? 'archived' : 'active'
  const touched = CONTENT_FIELDS.some(f => clean[f] !== undefined && clean[f] !== prev[f])
  const next = { ...prev, ...clean, id: prev.id, updated_at: new Date().toISOString() }
  if (clean.priority !== undefined) {   // 元数据不进 history；'normal' 即删除标记
    if (clean.priority === 'high') next.priority = 'high'; else delete next.priority
  }
  // 【取舍】history 只记"内容类"字段的旧快照，且截断存（title≤120/content≤400）。
  // 审计要的是"这条记忆改过什么"，不是完整版本库——全文快照会让单条 entry 膨胀，
  // jsonl 全量重写时放大 IO。status/priority 这类元数据变化不进 history：
  // 归档/调优先级是高频操作，记了会把审计流刷成噪音。
  if (touched) {
    const snap = {
      at: next.updated_at,
      title: String(prev.title || '').slice(0, 120),
      content: String(prev.content || '').slice(0, 400),
      type: prev.type,
    }
    if (prev.evidence) snap.evidence = String(prev.evidence).slice(0, 120)
    next.history = [...(Array.isArray(prev.history) ? prev.history : []), snap].slice(-HISTORY_CAP)
  }
  entries[i] = next
  writeJsonl(p, entries)
  return entries[i]
}

export function deleteMemory(dir, scope, key, id) {
  const p = fileForScope(dir, scope, key || null)
  const entries = readJsonl(p)
  const next = entries.filter(e => e.id !== id)
  if (next.length === entries.length) return false
  writeJsonl(p, next)
  return true
}

/** 领域记忆升级全局（复制不删原件；promoted_from_id 用于检索去重）。重复升级幂等。
 *  副本分配新 id——沿用原 id 会让"本会话记忆"视图把原件和副本显示成两张同 id 卡。
 *  已有副本处于归档态时复活它：否则前端提示"已升级"但条目在库里不可见。 */
export function promoteToGlobal(dir, domainSlug, id) {
  const src = listMemories(dir, 'domain', domainSlug)
  const e = src.find(x => x.id === id)
  if (!e) return null
  const dup = listMemories(dir, 'global').find(x => x.promoted_from_id === id && x.promoted_from === `domain:${domainSlug}`)
  if (dup) {
    if (dup.status === 'archived') return updateMemory(dir, 'global', null, dup.id, { status: 'active' }) || dup
    return dup
  }
  const { domain: _d, scope: _sc, id: _id, ...rest } = e
  return addMemory(dir, { ...rest, scope: 'global', promoted_from: `domain:${domainSlug}`, promoted_from_id: id, source: e.source })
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
    session,
    ...(draft.domain ? { domain: clip(draft.domain, 50) } : {}),   // AI 建议的领域 slug（可能为空）
    ...(draft.priority === 'high' ? { priority: 'high' } : {}),              // AI 建议的优先级（normal 缺省不存）
    title: clip(draft.title, 200),
    content: clip(draft.content, 8000),
    ...(draft.evidence ? { evidence: clip(draft.evidence, 500) } : {}),
    source: draft.source || `review:${session}`,
    status: 'candidate',
    created_at: new Date().toISOString(),
  }
  entries.push(e)
  writeJsonl(p, entries)
  return e
}

/**
 * 草稿转正：从 candidates 移到目标库。
 * target = { scope:'domain', domain:slug } | { scope:'global' }
 */
export function acceptCandidate(dir, session, id, target) {
  const cp = candFileFor(dir, session)
  const cands = readJsonl(cp)
  const i = cands.findIndex(c => c.id === id)
  if (i < 0) return null
  const draft = cands[i]
  const scope = target?.scope === 'global' ? 'global' : 'domain'
  const domain = scope === 'domain' ? String(target?.domain || draft.domain || '') : ''
  // 先校验再动草稿：领域被删等情况必须在 splice 之前抛，否则草稿已删却入库失败=静默丢失
  if (scope === 'domain' && !domain) throw new Error('入库需要选择领域或全局')
  if (scope === 'domain' && !getDomain(dir, domain)) throw new Error(`领域不存在: ${domain}`)
  cands.splice(i, 1)
  writeJsonl(cp, cands)
  // 草稿上的 session 字段与正式条目的 source_session 重复，剥掉保持 schema 干净
  const { status: _st, domain: _dd, session: _sess, ...rest } = draft
  const entry = { ...rest, scope, domain: domain || undefined, source_session: session, source: draft.source }
  if (target?.priority === 'high') entry.priority = 'high'
  else if (target?.priority === 'normal') delete entry.priority   // 人审显式降级
  return addMemory(dir, entry)
}

export function rejectCandidate(dir, session, id) {
  const cp = candFileFor(dir, session)
  const cands = readJsonl(cp)
  const next = cands.filter(c => c.id !== id)
  if (next.length === cands.length) return false
  writeJsonl(cp, next)
  return true
}

/** 草稿编辑（人审时改标题/正文/类型/来源/建议领域），改完仍留在候选区。 */
export function updateCandidate(dir, session, id, patch) {
  const cp = candFileFor(dir, session)
  const cands = readJsonl(cp)
  const i = cands.findIndex(c => c.id === id)
  if (i < 0) return null
  const d = cands[i]
  cands[i] = {
    ...d,
    ...(patch.type && TYPES.includes(patch.type) ? { type: patch.type } : {}),
    ...(patch.title != null ? { title: clip(patch.title, 200) } : {}),
    ...(patch.content != null ? { content: clip(patch.content, 8000) } : {}),
    ...(patch.evidence != null ? { evidence: clip(patch.evidence, 500) } : {}),
    ...(patch.domain != null ? { domain: clip(patch.domain, 50) } : {}),
  }
  if (patch.priority === 'high') cands[i].priority = 'high'
  else if (patch.priority === 'normal') delete cands[i].priority
  writeJsonl(cp, cands)
  return cands[i]
}

/* ---------------- 存量迁移（sessions/*.jsonl → domain/global） ---------------- */

/**
 * 一次性迁移：旧版按会话存储的条目 → 按 domain 标签归入领域，无标签进全局。
 * domain 自由文本 → 同名领域（描述占位，用户之后补）；幂等（.migrated 标记）。
 */
export function migrateLegacy(dir) {
  const marker = path.join(dir, 'sessions', '.migrated')
  if (fs.existsSync(marker)) return { migrated: 0 }
  const sessDir = path.join(dir, 'sessions')
  let files = []
  try { files = fs.readdirSync(sessDir).filter(f => f.endsWith('.jsonl')) } catch { /* 无目录 */ }
  let n = 0
  for (const f of files) {
    const session = f.replace(/\.jsonl$/, '')
    for (const old of readJsonl(path.join(sessDir, f))) {
      let target
      if (old.domain) {
        // 自由文本 domain → 找同名领域，没有就建（描述占位待补）
        let d = listDomains(dir).find(x => x.name === old.domain || x.slug === old.domain)
        if (!d) {
          d = addDomain(dir, { name: old.domain, desc: `（自动迁移）${old.domain} 领域，描述待补充` })
        }
        target = { scope: 'domain', domain: d.slug }
      } else {
        target = { scope: 'global' }
      }
      const { session: _s, scope: _sc, domain: _od, ...rest } = old
      // 崩溃中途重跑的幂等：目标库已有同 id 条目就跳过（addMemory 保留原 id）
      const exists = (target.scope === 'global' ? listMemories(dir, 'global') : listMemories(dir, 'domain', target.domain))
        .some(x => x.id === old.id)
      if (exists) continue
      addMemory(dir, { ...rest, ...target, source_session: session, source: old.source || 'migrated' })
      n++
    }
  }
  try { fs.writeFileSync(marker, new Date().toISOString()) } catch { /* ok */ }
  return { migrated: n }
}

/* ---------------- 检索（memory_search 工具 + 面板共用） ---------------- */

/** query 分词：空白与常见中英文标点都是分隔符，去重去空。 */
function tokenizeQuery(query) {
  return [...new Set(String(query || '').toLowerCase()
    .split(/[\s,，、。;；:：\/\\|()（）\[\]【】「」“”"']+/).filter(Boolean))]
}

/** CJK 连续串的相邻双字组合——弥补"参数整定"与"参数 整定"的分词差异。 */
function cjkBigrams(text) {
  const out = []
  for (const m of String(text).toLowerCase().matchAll(/[\u3400-\u9fff\uf900-\ufaff]+/g)) {
    const run = m[0]
    for (let i = 0; i + 1 < run.length; i++) out.push(run.slice(i, i + 2))
  }
  return out
}

/** 查询词 = 分词 + CJK bigram（去重）。bigram 让跨写法的中文查询也能 AND 命中。 */
function queryTerms(query) {
  const set = new Set(tokenizeQuery(query))
  for (const b of cjkBigrams(query)) set.add(b)
  return [...set]
}

/** 字段在检索中的先验权重（title 最强）。 */
const FIELD_W = { title: 4, content: 2, evidence: 1 }
const BM25_K1 = 1.2
const BM25_B = 0.75

/** 子串出现次数（上限 20，防长文本刷屏）；命中判定与旧 includes() 语义一致。 */
function countOcc(hay, needle) {
  let n = 0, i = 0
  while (n < 20 && (i = hay.indexOf(needle, i)) !== -1) { n++; i += needle.length }
  return n
}

/** 文档长度：分词数 + bigram 数（与 queryTerms 同尺度，仅用于长度归一化）。 */
function docLen(e) {
  let n = 0
  for (const f of ['title', 'content', 'evidence']) {
    const s = String(e[f] || '')
    n += tokenizeQuery(s).length + cjkBigrams(s).length
  }
  return Math.max(1, n)
}

/**
 * 关键词检索（子串命中 + BM25 排序）：
 * - 空 query：按文件顺序返回全部（面板列表用）。
 * - 命中判定保持子串语义（中文不依赖分词器）；排序用 BM25：
 *   idf（词越稀有分越高）× tf 饱和 × 文档长度归一，字段权重 title+4/content+2/evidence+1。
 * - 多词 AND 优先：全部词命中才算全命中；无全命中回退部分命中（matched 越多越靠前由 score 体现）。
 *
 * 【取舍】为什么不用真分词/向量检索：
 *   - 子串匹配让中文召回不依赖分词器（"参数整定" vs "参数 整定" 由 bigram 桥接）；
 *   - 语料是人审策展的库，量级几十~几百条，全量扫+现场算 idf 是微秒级，
 *     建索引/向量库是过度工程；等条目上万再考虑。
 *   - 代价：长 query 的 bigram 会让词项数膨胀（AND 全命中变难），
 *     所以 AND 失败有"部分命中"回退兜底——宁可多召回让人/agent 自己筛。
 * scope: 'domain'(需 domain=slug) | 'global' | 'all'(全部领域+全局)
 * session: 按 source_session 溯源过滤。
 */
export function searchMemories(dir, { query = '', scope = 'all', domain = '', session = '', type = '', includeArchived = false, limit = 20 } = {}) {
  const terms = queryTerms(query)
  let files = []   // [filePath, isGlobal]
  if (scope === 'domain') {
    if (!domain) return []
    files = [[domainFileFor(dir, domain), false]]
  } else if (scope === 'global') {
    files = [[globalFile(dir), true]]
  } else {
    for (const d of listDomains(dir)) files.push([domainFileFor(dir, d.slug), false])
    files.push([globalFile(dir), true])
  }
  // all 模式去重：已被全局版引用（promoted_from_id）的领域原件不再单独命中。
  // 【取舍】只统计 active 的全局副本——若全局副本被归档，领域原件应在 all 检索里
  // 重新浮现，否则这条记忆在两边都不可见（原件被隐藏+副本被归档过滤）。
  const promotedIds = new Set()
  if (files.length > 1) {
    for (const e of readJsonl(globalFile(dir))) if (e.promoted_from_id && e.status !== 'archived') promotedIds.add(e.promoted_from_id)
  }
  // 过滤 + 预处理：小写字段文本与长度（每条一次，供 df/avgdl/打分共用）
  const docs = []
  for (const [p, isGlobal] of files) {
    for (const e of readJsonl(p)) {
      if (!isGlobal && promotedIds.has(e.id)) continue
      if (!includeArchived && e.status === 'archived') continue
      if (type && e.type !== type) continue
      if (session && e.source_session !== session) continue
      docs.push({
        e,
        f: {
          title: String(e.title || '').toLowerCase(),
          content: String(e.content || '').toLowerCase(),
          evidence: String(e.evidence || '').toLowerCase(),
        },
        dl: docLen(e),
      })
    }
  }
  // 空 query（面板列表/工具兜底）按 created_at 倒序——文件顺序是入库顺序，
  // 直接 slice(0,limit) 在条目超限时会把最新的藏掉
  if (!terms.length) {
    return docs.sort((a, b) => String(b.e.created_at || '').localeCompare(String(a.e.created_at || '')))
      .slice(0, limit).map(d => d.e)
  }

  // 语料统计：df = 含该词的文档数；avgdl = 平均文档长度
  const N = docs.length
  const avgdl = docs.reduce((s, d) => s + d.dl, 0) / Math.max(1, N)
  const df = new Map()
  for (const t of terms) {
    let n = 0
    for (const d of docs) {
      if (d.f.title.includes(t) || d.f.content.includes(t) || d.f.evidence.includes(t)) n++
    }
    df.set(t, n)
  }

  const hits = []
  for (const d of docs) {
    let matched = 0, score = 0
    const lenNorm = BM25_K1 * (1 - BM25_B + BM25_B * d.dl / avgdl)
    for (const t of terms) {
      const inTitle = d.f.title.includes(t)
      const inContent = d.f.content.includes(t)
      const inEvidence = d.f.evidence.includes(t)
      if (!inTitle && !inContent && !inEvidence) continue
      matched++
      const n = df.get(t) || 0
      const idf = Math.log(1 + (N - n + 0.5) / (n + 0.5))   // 非负 BM25 idf
      for (const [field, w] of Object.entries(FIELD_W)) {
        const tf = countOcc(d.f[field], t)
        if (tf) score += w * idf * (tf * (BM25_K1 + 1)) / (tf + lenNorm)
      }
    }
    if (matched > 0) hits.push({ e: d.e, score: score * (d.e.priority === 'high' ? 1.5 : 1), matched })
  }
  const full = hits.filter(h => h.matched === terms.length)
  const pool = full.length ? full : hits   // AND 优先，全空回退部分命中
  pool.sort((a, b) => b.score - a.score)
  return pool.slice(0, limit).map(h => h.e)
}
