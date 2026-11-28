/**
 * github.js — 「发现相关项目」：领域画像 → LLM 蒸馏检索词 → GitHub 搜索 → 聚合去重
 *
 * 链路：domain.name+desc → 3~5 个英文检索 query（走 reviewModel 网关）
 *      → GitHub search/repositories（stars 排序）→ 按 repo 去重、按 star 排序取前 N。
 * token 可选：settings.json 的 githubToken 或环境变量 GITHUB_TOKEN（提额+更稳）。
 */
import { chat as llmChat } from './llm.js'

const GH_HEADERS = {
  'user-agent': 'dsh-memory-domains',
  'accept': 'application/vnd.github+json',
}

/** 领域画像 → GitHub 检索关键词（3~5 个，英文优先）。 */
export async function distillQueries(cfg, domain, { chat } = {}) {
  const _chat = chat || llmChat
  let text
  try {
    text = await _chat(cfg, cfg.reviewModel, [{
      role: 'user',
      content: [
        '你是 GitHub 项目发现助手。根据下面这个技术领域，输出 3~5 个适合在 GitHub 搜索的关键词 query。',
        '要求：优先 repo name/description/topics 里常见的英文术语（可中英混合）；简短精准，避免过长。',
        '只输出一个 JSON 数组，如 ["ros robotics", "embedded stm32 control"]，不要解释。',
        `领域名称：${domain.name}`,
        `领域描述：${domain.desc}`,
      ].join('\n'),
    }], Math.min(cfg.reviewTimeoutMs || 180_000, 60_000))
  } catch {
    // 【取舍】LLM 蒸馏挂了不等于发现功能全灭——降级用领域名本身当检索词，
    // 中文 query 在 GitHub 上召回差但非零；比直接 502 强。
    return [domain.name].filter(s => s && s.length >= 2)
  }
  const clean = s => String(s || '').trim().replace(/^`+|`+$/g, '').slice(0, 80)
  const ok = s => s.length >= 2 && !/[。！？；：]/.test(s)   // 全角句读是解释性文字的特征；ASCII ':' 保留（language:python 限定符）
  // 【取舍】prompt 要 JSON 数组但模型经常不守格式，所以双保险：先试 JSON，
  // 失败退回行解析再过滤解释行。过滤器只认"全角句读"——太激进的过滤会误杀
  // 'ros2, humble' 这类合法 query；漏进来的垃圾 query 最多浪费一次 GitHub 调用。
  // 优先 JSON 数组解析；失败退回逐行解析（容忍模型不守格式）
  const m = String(text || '').match(/\[[^\[\]]*\]/)   // 首个无嵌套括号组，防 '["a"] 说明 [b]' 贪婪误配
  if (m) {
    try {
      const arr = JSON.parse(m[0])
      if (Array.isArray(arr)) {
        const qs = arr.map(clean).filter(ok).slice(0, 5)
        if (qs.length) return qs
      }
    } catch { /* 落回行解析 */ }
  }
  return String(text || '').split('\n')
    .map(l => clean(l.replace(/^[-*\d.、)）\s]+/, '')))
    .filter(ok)
    .slice(0, 5)
}

/** 单次 GitHub repo 搜索（stars 降序）。 */
export async function searchRepos(query, { token = '', perPage = 5 } = {}) {
  const url = 'https://api.github.com/search/repositories?q=' + encodeURIComponent(query)
    + `&sort=stars&order=desc&per_page=${perPage}`
  const res = await fetch(url, {
    headers: { ...GH_HEADERS, ...(token ? { authorization: `Bearer ${token}` } : {}) },
    signal: AbortSignal.timeout(15_000),
  })
  if (res.status === 403) throw new Error('GitHub API 限流（可配 githubToken/GITHUB_TOKEN 提额）')
  if (!res.ok) throw new Error(`GitHub API HTTP ${res.status}`)
  const data = await res.json()
  return (data.items || []).map(r => ({
    full_name: r.full_name,
    url: r.html_url,
    description: r.description || '',
    stars: r.stargazers_count || 0,
    language: r.language || '',
    topics: (r.topics || []).slice(0, 5),
  }))
}

/** 主入口：蒸馏 → 逐词搜索 → 去重合并 → 按 star 排序。
 * 【取舍】串行+300ms 间隔而不是并发：GitHub search API 匿名限流 10 次/分钟，
 * 并发只会集体 403；5 个 query 串行最坏 ~10s，用户点按钮能接受。
 * 结果只取前 12——这是"发现"不是"搜索引擎"，人扫一眼挑感兴趣的就够。 */
export async function discover(cfg, domain, { chat } = {}) {
  const queries = await distillQueries(cfg, domain, { chat })
  if (!queries.length) return { queries: [], repos: [], errors: ['关键词蒸馏失败：AI 没给出可用 query'] }
  const token = cfg.githubToken || process.env.GITHUB_TOKEN || ''
  const seen = new Map()
  const errors = []
  for (const q of queries) {
    try {
      for (const r of await searchRepos(q, { token })) {
        if (!seen.has(r.full_name)) seen.set(r.full_name, { ...r, query: q })
      }
    } catch (e) {
      errors.push(`${q}: ${String(e?.message || e).slice(0, 120)}`)
    }
    await new Promise(r => setTimeout(r, 300))   // 礼貌限速
  }
  const repos = [...seen.values()].sort((a, b) => b.stars - a.stars).slice(0, 12)
  return { queries, repos, errors }
}
