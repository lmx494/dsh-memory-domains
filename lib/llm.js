/**
 * llm.js — OpenAI 兼容网关单轮调用（整理记忆用）
 * 网关由 dsh-our-free-model 内置的 channel-pack openai-gateway 提供（默认 127.0.0.1:8326），
 * key 读 ~/.dsh/openai-gateway/api-key；DSH_OPENAI_GATEWAY_API_KEY 环境变量优先。
 */
import fs from 'node:fs'

export class Fail extends Error {
  constructor(reason, message, status) { super(message); this.reason = reason; this.status = status }
}

export async function readApiKey(apiKeyFile, envKey) {
  const env = String(envKey ?? process.env.DSH_OPENAI_GATEWAY_API_KEY ?? '').trim()
  if (env) return env
  try { return fs.readFileSync(apiKeyFile, 'utf8').trim() } catch { return '' }
}

/**
 * @param cfg { baseUrl, apiKeyFile, apiKey }
 * @param model 模型 ref（如 'qodercn/q37fmodel'）
 * @param messages OpenAI messages
 * @param timeoutMs
 * @returns 文本 content
 */
export async function chat(cfg, model, messages, timeoutMs = 180_000) {
  const apiKey = cfg.apiKey || await readApiKey(cfg.apiKeyFile)
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), timeoutMs)
  try {
    const res = await fetch(`${cfg.baseUrl.replace(/\/+$/, '')}/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}) },
      body: JSON.stringify({ model, messages, temperature: 0.2 }),
      signal: ctrl.signal,
    })
    if (!res.ok) throw new Fail('http', `HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`, res.status)
    const data = await res.json()
    const content = data?.choices?.[0]?.message?.content
    if (!content || !String(content).trim()) throw new Fail('empty', 'empty completion')
    return String(content)
  } catch (e) {
    if (e instanceof Fail) throw e
    if (ctrl.signal.aborted) throw new Fail('timeout', `timeout after ${timeoutMs}ms`)
    throw new Fail('network', String(e?.message || e).slice(0, 200))
  } finally {
    clearTimeout(timer)
  }
}

/**
 * 依次尝试多个模型，返回第一个成功的结果。
 * 【取舍】不做"只对 5xx 换模型"的白名单：渠道故障面很广（401 key 失效 / 402 余额不足 /
 * 403 账号状态异常 / 429 限流 / 5xx 上游挂），但它们都是**某个渠道**的问题，
 * 换另一个渠道照样能用——所以按候选顺序全试一遍更实用。
 * timeoutMs 是**总预算**，按剩余候选数动态分配：单模型挂死不能把整份预算耗光，
 * 但也不能切得太碎（实测一次完整整理要 20~70s，切成 20s 会误杀慢模型）。
 */
export async function chatAny(cfg, models, messages, timeoutMs = 180_000) {
  const list = [...new Set((models || []).map(m => String(m || '').trim()).filter(Boolean))]
  if (!list.length) throw new Fail('no_model', '没有可用模型：既没有会话模型选择记录，也没有配置 reviewModel')
  const deadline = Date.now() + timeoutMs
  const errors = []
  for (let i = 0; i < list.length; i++) {
    const m = list[i]
    const remaining = deadline - Date.now()
    if (remaining < 10_000) { errors.push(`${m}: 时间预算已耗尽，未尝试`); break }
    const left = list.length - i
    let per = Math.floor(remaining / left)
    if (per < 60_000) per = Math.max(15_000, per)   // 别切太碎：慢模型需要 20~70s
    if (per > remaining) per = remaining
    try {
      const text = await chat(cfg, m, messages, per)
      return { text, model: m }
    } catch (e) {
      errors.push(`${m}: ${describeFail(e)}`)
    }
  }
  throw new Fail('all_models_failed', `所有候选模型都失败 → ${errors.join(' | ')}`)
}

/** 把上游错误翻成人话（原始 JSON 直接甩给用户没法看）。 */
export function describeFail(e) {
  if (!(e instanceof Fail)) return String(e?.message || e).slice(0, 200)
  if (e.reason === 'http') {
    const status = e.status || 0
    const body = String(e.message || '')
    const hint = {
      401: '网关/渠道鉴权失败（API key 失效或不被接受）',
      402: '账户余额不足',
      403: '账号状态异常或该模型无权限',
      404: '模型 id 不存在于网关目录',
      429: '触发限流',
      500: '上游服务内部错误',
      502: '上游网关错误（渠道挂掉或额度用尽）',
      503: '上游服务暂不可用',
      504: '上游网关超时',
    }[status] || ''
    return hint ? `HTTP ${status} ${hint}` : body.slice(0, 160)
  }
  if (e.reason === 'timeout') return '请求超时'
  if (e.reason === 'network') return `网络失败（${e.message}）`
  if (e.reason === 'empty') return '模型返回空内容'
  return String(e.message || e).slice(0, 200)
}
