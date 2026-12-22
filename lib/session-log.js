/**
 * session-log.js — DSH 会话日志读取（解码自 dsh-session-search/lib/store.js 的验证过的实现）
 *
 * 数据源：<DSH_HOME>/sessions/<workspace>/<session>/session.v4.jsonl.zstd
 *   多帧拼接 zstd（每次追加一帧），按帧魔数切开逐帧解压再拼接。
 * 提供：listSessions（轻量：不解压）/ readSession（解压+解析消息流）。
 */
import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'

const MAGIC = Buffer.from([0x28, 0xb5, 0x2f, 0xfd])

export function sessionsRoot(dshHome) {
  return path.join(dshHome || process.env.DSH_HOME || path.join(process.env.USERPROFILE || process.env.HOME || '.', '.dsh'), 'sessions')
}

/** 多帧 zstd → utf8 文本。帧边界猜错（魔数偶现）时试下一个边界。
 * 【取舍】魔数 0x28b52ffd 可能偶然出现在压缩数据内部，切错边界会解压失败；
 * 策略是"失败不推进 start、试下一个候选边界"——代价是最坏情况重复解压前缀，
 * 但 zstd 对非法输入 fail-fast，实际开销可忽略；换精确帧索引要改 DSH 写入侧，不值。 */
export function decodeZstdFrames(buf) {
  const offs = []
  let i = 0
  while ((i = buf.indexOf(MAGIC, i)) >= 0) { offs.push(i); i += 4 }
  if (!offs.length) return ''
  const parts = []
  let start = 0
  for (const end of [...offs.filter(x => x > 0), buf.length]) {
    if (end <= start) continue
    try { parts.push(zlib.zstdDecompressSync(buf.subarray(start, end))); start = end } catch { /* 试下一个边界 */ }
  }
  return Buffer.concat(parts).toString('utf8')
}

function textOf(content) {
  if (!Array.isArray(content)) return ''
  return content.filter(c => c && c.type === 'text' && typeof c.text === 'string' && c.text.trim())
    .map(c => c.text).join('\n')
}

/** 解析会话日志 → { title, cwd, created, msgs:[{seq,time,role,text}], sessionModel }
 *  role: user | assistant | tool（tool 为 call+result 配对合成的单条轨迹）
 *  sessionModel：用户在模型选择器里选的模型（provider/model），无则空串 */
export function parseSession(text) {
  const out = { title: '', cwd: '', created: 0, msgs: [], sessionModel: '', contextModel: '' }
  const pendingCalls = new Map()   // toolCallId → {name,args,seq}
  for (const line of text.split('\n')) {
    if (!line) continue
    let r
    try { r = JSON.parse(line) } catch { continue }
    if (r.type === 'session') { out.cwd = r.cwd || ''; out.created = r.createdAt || 0 }
    else if (r.type === 'session/title') { out.title = (r.data && r.data.title) || out.title }
    // 【取舍】模型选择器记录：model/selection 是用户显式切换（最权威），
    // request/context 是本次请求实际用的模型（选择器没切过时也有）。
    // 两者分开存：选择器优先，没有则退到实际用的模型。
    else if (r.type === 'model/selection' || r.type === 'request/context') {
      const d = r.data || {}
      if (d.model) {
        const id = d.provider ? d.provider + '/' + d.model : d.model
        if (r.type === 'model/selection') out.sessionModel = id
        else out.contextModel = id
      }
    }
    else if (r.type === 'user/message' || r.type === 'assistant/message') {
      const d = r.data || {}
      const body = r.type === 'user/message' ? textOf(d.content) : textOf(d.message && d.message.content)
      if (body) out.msgs.push({ seq: r.seq || 0, time: r.time || 0, role: r.type === 'user/message' ? 'user' : 'assistant', text: body })
    } else if (r.type === 'tool/call') {
      const d = r.data || {}
      const callId = d.callId || ''
      if (callId) pendingCalls.set(callId, { name: d.name || 'tool', args: String(d.arguments || '').slice(0, 300), seq: r.seq || 0 })
    } else if (r.type === 'tool/result') {
      const d = r.data || {}
      const m = d.message || {}
      const callId = m.toolCallId || (m.source && m.source.callId) || ''
      // 【取舍】tool/call 与 tool/result 靠 callId 配对合成单条轨迹；
      // 配对不上的 result 仍以裸 'tool' 名输出（不丢信息），孤儿 call 直接丢弃——
      // 会话日志是追加写，call 的 result 理论上必然在后续帧里，丢孤儿是安全的。
      const call = pendingCalls.get(callId) || { name: 'tool', args: '', seq: r.seq || 0 }
      pendingCalls.delete(callId)
      const body = (textOf(m.content) || String(d.error || '')).slice(0, 800)
      if (body) out.msgs.push({
        seq: r.seq || 0, time: r.time || 0, role: 'tool',
        text: `[${call.name}](${call.args})${m.isError ? ' ✗' : ''} → ${body}`,
      })
    }
  }
  return out
}

/** 列出全部会话文件（不解压，轻量）。 */
export function listSessionFiles(root) {
  const out = []
  let dirs = []
  try { dirs = fs.readdirSync(root, { withFileTypes: true }).filter(d => d.isDirectory()) } catch { return out }
  for (const d of dirs) {
    const wsDir = path.join(root, d.name)
    let subs = []
    try { subs = fs.readdirSync(wsDir, { withFileTypes: true }).filter(x => x.isDirectory()) } catch { continue }
    for (const s of subs) {
      const f = path.join(wsDir, s.name, 'session.v4.jsonl.zstd')
      try {
        const st = fs.statSync(f)
        if (st.isFile()) out.push({ file: f, id: s.name, ws: d.name, size: st.size, mtime: Math.floor(st.mtimeMs) })
      } catch { /* 无日志跳过 */ }
    }
  }
  return out
}

export const metaCache = new Map()   // id → {size,mtime,title,cwd,msgs}（可持久化到 session-meta.json）
// 【取舍】缓存键只有 session id + size/mtime 指纹：同 id 文件被原地重写且 size+mtime
// 都恰好不变是极小概率，不值得上内容 hash；代价是极端情况下标题显示旧值，刷新即愈。

/** 会话清单（标题需要解压——按 size+mtime 增缓存，首轮慢之后秒回）。
 *  files 可传入 listSessionFiles 的结果复用——调用方若已 stat 过目录就别再来一遍。 */
export function listSessions(root, { parseTitles = true, files } = {}) {
  files = files || listSessionFiles(root)
  const out = []
  for (const f of files) {
    let title = '', cwd = '', msgs = 0
    const cur = metaCache.get(f.id)
    if (cur && cur.size === f.size && cur.mtime === f.mtime) {
      title = cur.title; cwd = cur.cwd; msgs = cur.msgs
    } else if (parseTitles) {
      try {
        const data = parseSession(decodeZstdFrames(fs.readFileSync(f.file)))
        title = data.title; cwd = data.cwd; msgs = data.msgs.length
        metaCache.set(f.id, { size: f.size, mtime: f.mtime, title, cwd, msgs })
      } catch {
        // 失败也占位缓存（与 warmSessionMeta 同策略）：否则每次调用都重解压坏文件
        metaCache.set(f.id, { size: f.size, mtime: f.mtime, title: '', cwd: '', msgs: 0, failed: true })
      }
    }
    out.push({ id: f.id, ws: f.ws, title, cwd, mtime: f.mtime, size: f.size, msgs })
  }
  return out.sort((a, b) => b.mtime - a.mtime)
}

/** 读单个会话的完整消息流。 */
export function readSession(root, sessionId) {
  const files = listSessionFiles(root)
  const f = files.find(x => x.id === sessionId)
  if (!f) return null
  const text = decodeZstdFrames(fs.readFileSync(f.file))
  return parseSession(text)
}
