/**
 * llm.js — OpenAI 兼容网关单轮调用（整理记忆用）
 * 网关由 dsh-our-free-model 内置的 channel-pack openai-gateway 提供（默认 127.0.0.1:8326），
 * key 读 ~/.dsh/openai-gateway/api-key；DSH_OPENAI_GATEWAY_API_KEY 环境变量优先。
 */
import fs from 'node:fs'

export class Fail extends Error {
  constructor(reason, message) { super(message); this.reason = reason }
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
    if (!res.ok) throw new Fail('http', `HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`)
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
