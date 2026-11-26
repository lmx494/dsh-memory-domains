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

/** 多帧 zstd → utf8 文本。帧边界猜错（魔数偶现）时试下一个边界。 */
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

/** 解析会话日志 → { title, cwd, created, msgs:[{seq,time,role,text}] }
 *  role: user | assistant | tool（tool 为 call+result 配对合成的单条轨迹） */
export function parseSession(text) {
  const out = { title: '', cwd: '', created: 0, msgs: [] }
  const pendingCalls = new Map()   // toolCallId → {name,args,seq}
  for (const line of text.split('\n')) {
    if (!line) continue
    let r
    try { r = JSON.parse(line) } catch { continue }
    if (r.type === 'session') { out.cwd = r.cwd || ''; out.created = r.createdAt || 0 }
    else if (r.type === 'session/title') { out.title = (r.data && r.data.title) || out.title }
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

/** 会话清单（标题需要解压——按 size+mtime 增缓存，首轮慢之后秒回）。 */
export function listSessions(root, { parseTitles = true } = {}) {
  const files = listSessionFiles(root)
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
      } catch { /* 解不出就只有元数据 */ }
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
