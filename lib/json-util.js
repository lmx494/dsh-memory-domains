/**
 * json-util.js — 工具返回值的无损 JSON 清洗（纯函数）
 *
 * DSH 会把工具返回值写进会话事件日志，而日志拒绝任何不能无损 JSON 往返的内容：
 * 显式 undefined 字段、NaN/Infinity、函数、Error 实例都会让整轮失败
 * （报错形如 `value is not lossless JSON`）。memory_search 的命中来自 jsonl 里的
 * 历史条目，字段缺失很常见（手改过、迁移过、升级全局的副本），所以返回前统一过一遍这里。
 */

export function toLosslessJson(value, seen = new WeakSet()) {
  if (value === null) return null
  const t = typeof value
  if (t === 'number') return Number.isFinite(value) ? value : null
  if (t === 'string' || t === 'boolean') return value
  if (t === 'bigint') return value.toString()
  if (t !== 'object') return null                    // undefined / function / symbol
  if (value instanceof Date) return value.toISOString()
  if (seen.has(value)) return null                   // 循环引用
  seen.add(value)
  if (Array.isArray(value)) return value.map(v => toLosslessJson(v, seen))
  const out = {}
  for (const [k, v] of Object.entries(value)) {
    if (v === undefined) continue                    // 直接去掉，而不是写成 null
    out[k] = toLosslessJson(v, seen)
  }
  return out
}
