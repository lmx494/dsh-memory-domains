/**
 * test/run.mjs — dsh-memory-book 离线测试（store + review 纯函数，不碰真实 ~/.dsh）
 * 运行：node test/run.mjs   （或 npm test）
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import * as store from '../lib/store.js'
import { parseDrafts, buildTrajectory, buildReviewPrompt } from '../lib/review.js'
import { parseSession } from '../lib/session-log.js'
import { distillQueries, discover } from '../lib/github.js'
import { createRequestGate, admissionFacts } from '../lib/trust.js'
import { toLosslessJson } from '../lib/json-util.js'
import { chatAny, describeFail, Fail } from '../lib/llm.js'
import { TOOL } from '../index.js'

const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'dshmb-test-'))
let pass = 0, fail = 0
let chain = Promise.resolve()   // 串行执行：async 测试共享 globalThis.fetch 等全局态，不能并发
function t(name, fn) {
  chain = chain.then(async () => {
    try { await fn(); pass++; console.log('  ok', name) }
    catch (e) { fail++; console.log('  FAIL', name, '—', e.message) }
  })
}
const fresh = () => fs.rmSync(DIR, { recursive: true, force: true })

/** 造一个假宿主：只提供 inject/get，够 createRequestGate 用。 */
function fakeCtx(connection) {
  return {
    inject(names, cb) {
      const scope = cb({ get: () => connection })
      return { dispose: () => { scope?.() } }
    },
    get: () => connection,
  }
}

/* ---------------- 工具描述（触发判据） ---------------- */
t('TOOL.description 含"何时该调/何时不必调/纪律"三段判据', () => {
  const d = TOOL.description
  assert.match(d, /【何时该调】/)
  assert.match(d, /【何时不必调】/)
  assert.match(d, /【纪律】/)
  // 纪律必须写死上限，否则模型会反复换词重查
  assert.match(d, /最多 2 次/)
  // 必须点名三个 scope 用法
  assert.match(d, /scope=domain/)
  assert.match(d, /scope=all/)
  assert.match(d, /scope=global/)
})
t('TOOL.description 说明未命中要如实说，不要重查', () => {
  assert.match(TOOL.description, /未命中/)
  assert.match(TOOL.description, /不要换词反复重查/)
})

/* ---------------- 领域注册表 ---------------- */
t('addDomain: name 必填、desc 选填', () => {
  fresh()
  assert.throws(() => store.addDomain(DIR, { name: '', desc: 'x' }), /名称/)
  const d = store.addDomain(DIR, { name: 'nodesc' })          // 描述留空不再抛错
  assert.equal(d.desc, '')
  assert.equal(store.getDomain(DIR, d.slug).desc, '')
})
t('updateDomain: 显式空串可清空描述', () => {
  fresh()
  const d = store.addDomain(DIR, { name: 'd1', desc: 'x' })
  assert.equal(store.updateDomain(DIR, d.slug, { desc: '' }).desc, '')   // 清空
  assert.equal(store.updateDomain(DIR, d.slug, {}).desc, '')            // 不传则不动
  assert.equal(store.updateDomain(DIR, d.slug, { desc: 'y' }).desc, 'y')
})
t('addDomain: slug 生成与去重', () => {
  fresh()
  const d1 = store.addDomain(DIR, { name: '机器人控制', desc: '运动控制 PID' })
  const d2 = store.addDomain(DIR, { name: '机器人控制', desc: '另一描述' })
  assert.equal(d1.slug.includes('机器人'), true)
  assert.notEqual(d1.slug, d2.slug)
  assert.equal(store.getDomain(DIR, d1.slug).name, '机器人控制')
})
t('deleteDomain: 非空拒绝、空可删', () => {
  fresh()
  const d = store.addDomain(DIR, { name: 'd1', desc: 'x' })
  assert.equal(store.deleteDomain(DIR, d.slug).ok, true)
  const d2 = store.addDomain(DIR, { name: 'd2', desc: 'x' })
  store.addMemory(DIR, { scope: 'domain', domain: d2.slug, title: 't', content: 'c' })
  assert.equal(store.deleteDomain(DIR, d2.slug).ok, false)
})

/* ---------------- 记忆条目 ---------------- */
t('addMemory: domain 必须存在', () => {
  fresh()
  assert.throws(() => store.addMemory(DIR, { scope: 'domain', domain: 'nope', title: 't', content: 'c' }), /不存在/)
})
t('acceptCandidate: 选领域/全局 + source_session 溯源', () => {
  fresh()
  const d = store.addDomain(DIR, { name: 'robotics', desc: 'x' })
  store.addCandidate(DIR, 'sess1', { type: 'fact', title: 't', content: 'c', domain: d.slug })
  const id = store.listCandidates(DIR, 'sess1')[0].id
  const e = store.acceptCandidate(DIR, 'sess1', id, { scope: 'domain', domain: d.slug })
  assert.equal(e.scope, 'domain'); assert.equal(e.domain, d.slug)
  assert.equal(e.source_session, 'sess1')
  // 无目标且草稿也没建议 → 抛错
  store.addCandidate(DIR, 'sess1', { title: 't2', content: 'c2' })
  const id2 = store.listCandidates(DIR, 'sess1')[0].id
  assert.throws(() => store.acceptCandidate(DIR, 'sess1', id2, {}), /领域或全局/)
  // 显式全局
  const e2 = store.acceptCandidate(DIR, 'sess1', id2, { scope: 'global' })
  assert.equal(e2.scope, 'global')
})
t('promoteToGlobal + all 检索去重', () => {
  fresh()
  const d = store.addDomain(DIR, { name: 'd', desc: 'x' })
  const m = store.addMemory(DIR, { scope: 'domain', domain: d.slug, title: 'PID整定', content: '内容' })
  store.promoteToGlobal(DIR, d.slug, m.id)
  assert.equal(store.searchMemories(DIR, { query: 'PID整定' }).length, 1)          // all=1 全局版
  assert.equal(store.searchMemories(DIR, { query: 'PID整定', scope: 'domain', domain: d.slug }).length, 1) // domain=1 原件
  assert.equal(store.searchMemories(DIR, { query: 'PID整定', scope: 'global' }).length, 1)
})
t('acceptCandidate: 领域被删时抛错且草稿不丢', () => {
  fresh()
  const d = store.addDomain(DIR, { name: 'd', desc: 'x' })
  store.addCandidate(DIR, 's1', { title: 't', content: 'c', domain: d.slug })
  const id = store.listCandidates(DIR, 's1')[0].id
  // 候选区引用未清时 deleteDomain 应拒绝；模拟"领域已不在"直接删注册表场景改用不存在 slug
  store.addCandidate(DIR, 's1', { title: 't2', content: 'c2', domain: 'ghost-slug' })
  const id2 = store.listCandidates(DIR, 's1')[1].id
  assert.throws(() => store.acceptCandidate(DIR, 's1', id2, { scope: 'domain', domain: 'ghost-slug' }), /不存在/)
  assert.equal(store.listCandidates(DIR, 's1').length, 2)   // 草稿还在
  // 正常路径不受影响
  const e = store.acceptCandidate(DIR, 's1', id, { scope: 'domain', domain: d.slug })
  assert.equal(e.domain, d.slug)
})
t('deleteDomain: 候选区有引用时拒绝', () => {
  fresh()
  const d = store.addDomain(DIR, { name: 'd', desc: 'x' })
  store.addCandidate(DIR, 's1', { title: 't', content: 'c', domain: d.slug })
  assert.equal(store.deleteDomain(DIR, d.slug).ok, false)
  store.rejectCandidate(DIR, 's1', store.listCandidates(DIR, 's1')[0].id)
  assert.equal(store.deleteDomain(DIR, d.slug).ok, true)
})
t('promoteToGlobal: 重复升级幂等', () => {
  fresh()
  const d = store.addDomain(DIR, { name: 'd', desc: 'x' })
  const m = store.addMemory(DIR, { scope: 'domain', domain: d.slug, title: 't', content: 'c' })
  const g1 = store.promoteToGlobal(DIR, d.slug, m.id)
  const g2 = store.promoteToGlobal(DIR, d.slug, m.id)
  assert.equal(g1.id, g2.id)
  assert.equal(store.listMemories(DIR, 'global').length, 1)
})
t('promoteToGlobal: 副本新 id + 溯源去重 + 归档副本复活', () => {
  fresh()
  const d = store.addDomain(DIR, { name: 'd', desc: 'x' })
  const m = store.addMemory(DIR, { scope: 'domain', domain: d.slug, title: 't', content: 'c', source_session: 'sessX' })
  const g = store.promoteToGlobal(DIR, d.slug, m.id)
  assert.notEqual(g.id, m.id)                                    // 副本不沿用原 id
  assert.equal(store.listBySourceSession(DIR, 'sessX').length, 1) // 原件+副本不再显示成两张卡
  // 全局副本被归档后再升级 → 复活（旧逻辑返回归档条目，前端提示成功但库里不可见）
  store.updateMemory(DIR, 'global', null, g.id, { status: 'archived' })
  const g2 = store.promoteToGlobal(DIR, d.slug, m.id)
  assert.equal(g2.id, g.id)
  assert.equal(g2.status, 'active')
  assert.equal(store.listMemories(DIR, 'global').length, 1)
})
t('deleteDomain: 归档条目单独报数（与卡片 active 口径一致）', () => {
  fresh()
  const d = store.addDomain(DIR, { name: 'd', desc: 'x' })
  const m = store.addMemory(DIR, { scope: 'domain', domain: d.slug, title: 't', content: 'c' })
  store.updateMemory(DIR, 'domain', d.slug, m.id, { status: 'archived' })
  assert.equal(store.countDomainMemories(DIR, d.slug), 0)   // 卡片显示 0 条
  const r = store.deleteDomain(DIR, d.slug)
  assert.equal(r.ok, false)
  assert.match(r.error, /归档/)
})
t('updateMemory: scope/domain patch 被白名单拦截', () => {
  fresh()
  const d = store.addDomain(DIR, { name: 'd', desc: 'x' })
  const g = store.addDomain(DIR, { name: 'g', desc: 'x' })
  const m = store.addMemory(DIR, { scope: 'domain', domain: d.slug, title: 't', content: 'c' })
  const u = store.updateMemory(DIR, 'domain', d.slug, m.id, { scope: 'global', domain: g.slug, title: '新' })
  assert.equal(u.scope, 'domain')
  assert.equal(u.domain, d.slug)
  assert.equal(u.title, '新')
})
t('updateMemory: 内容修改进 history，status 不进', () => {
  fresh()
  const d = store.addDomain(DIR, { name: 'd', desc: 'x' })
  const m = store.addMemory(DIR, { scope: 'domain', domain: d.slug, title: '旧标题', content: '旧内容' })
  const u = store.updateMemory(DIR, 'domain', d.slug, m.id, { title: '新标题' })
  assert.equal(u.title, '新标题')
  assert.equal(u.history.length, 1)
  assert.equal(u.history[0].title, '旧标题')
  assert.ok(u.updated_at)
  const u2 = store.updateMemory(DIR, 'domain', d.slug, m.id, { status: 'archived' })
  assert.equal(u2.history.length, 1)   // status 变化不产生快照
})

/* ---------------- 检索 ---------------- */
t('searchMemories: 多词 AND + 部分回退', () => {
  fresh()
  const d = store.addDomain(DIR, { name: 'robotics', desc: 'x' })
  store.addMemory(DIR, { scope: 'domain', domain: d.slug, title: 'PID参数整定', content: '先大Kp再调Ki，机器人关节用' })
  store.addMemory(DIR, { scope: 'domain', domain: d.slug, title: '波特率', content: '115200 是 STM32 串口默认' })
  store.addMemory(DIR, { scope: 'global', title: '通用习惯', content: '先读文档再动手' })
  // AND：两个词都命中的只有第一条
  const andHits = store.searchMemories(DIR, { query: 'PID 机器人' })
  assert.equal(andHits.length, 1); assert.equal(andHits[0].title, 'PID参数整定')
  // 部分回退：'PID 波特率' 无 AND 命中 → 回退命中部分词的两条
  const part = store.searchMemories(DIR, { query: 'PID 波特率' })
  assert.equal(part.length, 2)
  // 标题权重：title 命中排前
  const w = store.searchMemories(DIR, { query: 'PID' })
  assert.equal(w[0].title, 'PID参数整定')
  // scope=domain 只搜该领域
  assert.equal(store.searchMemories(DIR, { query: '115200', scope: 'domain', domain: d.slug }).length, 1)
})
t('searchMemories: BM25 排序——词频/长度/IDF 起作用', () => {
  fresh()
  const d = store.addDomain(DIR, { name: 'd', desc: 'x' })
  // A：title 命中 + 短文档；B：content 命中多次但文档很长 → A 应排前（字段权重+长度归一）
  store.addMemory(DIR, { scope: 'domain', domain: d.slug, title: 'PID整定', content: '简短' })
  store.addMemory(DIR, { scope: 'domain', domain: d.slug, title: '其他', content: 'PID ' + '填充词 '.repeat(200) + 'PID PID PID' })
  const r = store.searchMemories(DIR, { query: 'PID' })
  assert.equal(r[0].title, 'PID整定')
  // IDF：'稀有词'只出现在一篇 → 比常见词贡献更高分（这里验证不报错且命中）
  store.addMemory(DIR, { scope: 'global', title: '稀有概念', content: '独一份的知识' })
  assert.equal(store.searchMemories(DIR, { query: '稀有概念' })[0].title, '稀有概念')
})
t('searchMemories: CJK bigram 召回——跨写法命中', () => {
  fresh()
  const d = store.addDomain(DIR, { name: 'd', desc: 'x' })
  // 文档写"参数 整定"（有空格），查询写"参数整定"（无空格）——bigram 桥接
  store.addMemory(DIR, { scope: 'domain', domain: d.slug, title: 'PID 调参', content: '参数 整定 的顺序：先大Kp' })
  store.addMemory(DIR, { scope: 'domain', domain: d.slug, title: '无关', content: '天气不错' })
  const hits = store.searchMemories(DIR, { query: '参数整定' })
  assert.equal(hits.length, 1)
  assert.equal(hits[0].title, 'PID 调参')
})
t('priority: AI建议→人审覆盖→检索加权', () => {
  fresh()
  const d = store.addDomain(DIR, { name: 'd', desc: 'x' })
  // 草稿带 high 建议，accept 默认保留；显式 normal 降级
  store.addCandidate(DIR, 's1', { title: '踩坑', content: 'PID 内容', priority: 'high' })
  const id1 = store.listCandidates(DIR, 's1')[0].id
  const e1 = store.acceptCandidate(DIR, 's1', id1, { scope: 'domain', domain: d.slug })
  assert.equal(e1.priority, 'high')
  store.addCandidate(DIR, 's1', { title: '踩坑2', content: 'PID 内容2', priority: 'high' })
  const id2 = store.listCandidates(DIR, 's1')[0].id
  const e2 = store.acceptCandidate(DIR, 's1', id2, { scope: 'domain', domain: d.slug, priority: 'normal' })
  assert.equal(e2.priority, undefined)
  // 同内容 normal vs high：high 排前（×1.5 权重）
  store.addMemory(DIR, { scope: 'domain', domain: d.slug, title: '普通PID', content: 'PID 说明', priority: 'normal' })
  store.addMemory(DIR, { scope: 'domain', domain: d.slug, title: '高PID', content: 'PID 说明', priority: 'high' })
  const hits = store.searchMemories(DIR, { query: 'PID 说明' })
  assert.equal(hits[0].priority, 'high')
  // updateMemory 调优先级（不进 history）
  const u = store.updateMemory(DIR, 'domain', d.slug, e1.id, { priority: 'normal' })
  assert.equal(u.priority, undefined)
  assert.equal((u.history || []).length, 0)
})
t('parseDrafts: priority 归一化', () => {
  const ds = parseDrafts('[{"type":"fact","title":"t","content":"c","priority":"high"},{"type":"fact","title":"t2","content":"c2","priority":"urgent"}]')
  assert.equal(ds[0].priority, 'high')
  assert.equal(ds[1].priority, 'normal')
})
t('updateMemory: history 快照截断', () => {
  fresh()
  const d = store.addDomain(DIR, { name: 'd', desc: 'x' })
  const m = store.addMemory(DIR, { scope: 'domain', domain: d.slug, title: 't'.repeat(300), content: 'c'.repeat(2000) })
  const u = store.updateMemory(DIR, 'domain', d.slug, m.id, { title: '新' })
  assert.ok(u.history[0].title.length <= 120)
  assert.ok(u.history[0].content.length <= 400)
})
t('searchMemories: 空 query 返回全部（面板列表）', () => {
  fresh()
  const d = store.addDomain(DIR, { name: 'd', desc: 'x' })
  store.addMemory(DIR, { scope: 'domain', domain: d.slug, title: 'a', content: 'c' })
  store.addMemory(DIR, { scope: 'global', title: 'b', content: 'c' })
  assert.equal(store.searchMemories(DIR, {}).length, 2)
})

/* ---------------- 迁移 ---------------- */
t('migrateLegacy: 幂等 + domain 标签归领域/无标签进全局', () => {
  fresh()
  fs.mkdirSync(path.join(DIR, 'sessions'), { recursive: true })
  fs.writeFileSync(path.join(DIR, 'sessions', 's1.jsonl'), [
    JSON.stringify({ id: 'm1', type: 'fact', scope: 'session', session: 's1', domain: 'robotics', title: 'A', content: 'a', status: 'active' }),
    JSON.stringify({ id: 'm2', type: 'fact', scope: 'session', session: 's1', title: 'B', content: 'b', status: 'active' }),
  ].join('\n') + '\n')
  assert.equal(store.migrateLegacy(DIR).migrated, 2)
  assert.equal(store.migrateLegacy(DIR).migrated, 0)   // 幂等
  // 模拟崩溃重跑：删 marker 再迁——同 id 不重复入库
  fs.rmSync(path.join(DIR, 'sessions', '.migrated'))
  assert.equal(store.migrateLegacy(DIR).migrated, 0)
  assert.equal(store.searchMemories(DIR, {}).length, 2)
  const all = store.searchMemories(DIR, {})
  assert.equal(all.length, 2)
  assert.equal(all.find(e => e.title === 'A').scope, 'domain')
  assert.equal(all.find(e => e.title === 'B').scope, 'global')
  assert.equal(all.find(e => e.title === 'A').source_session, 's1')
})

/* ---------------- review ---------------- */
t('parseDrafts: 容忍代码块/非法项/缺字段', () => {
  const ok = parseDrafts('```json\n[{"type":"mistake","title":"t","content":"c","domain":"robotics"}]\n```')
  assert.equal(ok.length, 1); assert.equal(ok[0].domain, 'robotics')
  assert.equal(parseDrafts('[{"type":"bad","title":"t"}]').length, 0)      // 缺 content
  assert.equal(parseDrafts('not json').length, 0)
  assert.equal(parseDrafts('[{"type":"x","title":"t","content":"c"}]')[0].type, 'fact') // 非法 type 降级
})
t('buildTrajectory: 角色标签 + 截断', () => {
  const msgs = [
    { role: 'user', seq: 1, text: '你好' },
    { role: 'assistant', seq: 2, text: 'a'.repeat(5000) },
    { role: 'tool', seq: 3, text: 'cmd 输出' },
  ]
  const t = buildTrajectory(msgs, { perMsg: 100 })
  assert.ok(t.includes('[用户 #1]'))
  assert.ok(t.includes('[AI #2]'))
  assert.ok(t.includes('[工具 #3]'))
  assert.ok(t.includes('截断'))
})
t('buildReviewPrompt: 注入领域清单', () => {
  const p = buildReviewPrompt('轨迹', '标题', [{ slug: 'robotics', name: '机器人', desc: '运动控制' }])
  assert.ok(p.includes('robotics|机器人'))
  assert.ok(p.includes('已有领域'))
})

/* ---------------- github 发现（chat/fetch 全注入，不打真实网络） ---------------- */
t('distillQueries: 解析 AI 输出的 query 列表', async () => {
  const qs = await distillQueries({}, { name: '机器人控制', desc: 'PID 运动控制' }, {
    chat: async () => 'robomaster robot\n- ROS robotics competition\n1. embedded STM32 control\n\n（忽略这行）',
  })
  assert.deepEqual(qs.slice(0, 3), ['robomaster robot', 'ROS robotics competition', 'embedded STM32 control'])
})
t('distillQueries: 空输出返回空数组', async () => {
  assert.deepEqual(await distillQueries({}, { name: 'x', desc: 'y' }, { chat: async () => '   ' }), [])
})
t('distillQueries: JSON 数组优先 + 解释行被过滤', async () => {
  // JSON 输出
  const qs = await distillQueries({}, { name: 'd', desc: 'x' }, {
    chat: async () => '说明：以下是检索词\n["ros robot", "stm32 embedded", "bad。query"]',
  })
  assert.deepEqual(qs, ['ros robot', 'stm32 embedded'])   // 带句号的被过滤
  // 退回行解析：模型输出解释+列表混排
  const qs2 = await distillQueries({}, { name: 'd', desc: 'x' }, {
    chat: async () => '我建议这些关键词：\nros robot\n这是解释性的一句话。\nstm32',
  })
  assert.deepEqual(qs2, ['ros robot', 'stm32'])
})
t('distillQueries: LLM 失败降级为领域名', async () => {
  const qs = await distillQueries({}, { name: '机器人控制', desc: 'x' }, {
    chat: async () => { throw new Error('gateway down') },
  })
  assert.deepEqual(qs, ['机器人控制'])
})
t('discover: 蒸馏→搜索→去重→按 star 排序', async () => {
  const fakeFetch = async (url) => {
    const q = decodeURIComponent(url)
    const mk = (name, stars) => ({ full_name: name, html_url: `https://github.com/${name}`, description: 'd', stargazers_count: stars, language: 'JS', topics: [] })
    const items = q.includes('q1') ? [mk('a/repo1', 100), mk('a/dup', 50)]
      : q.includes('q2') ? [mk('a/dup', 50), mk('a/repo2', 10)] : []
    return { ok: true, status: 200, json: async () => ({ items }) }
  }
  const oldFetch = globalThis.fetch
  globalThis.fetch = fakeFetch
  try {
    const r = await discover({}, { name: 'd', desc: 'x' }, {
      chat: async () => 'q1\nq2',
    })
    assert.deepEqual(r.queries, ['q1', 'q2'])
    assert.equal(r.repos.length, 3)                       // dup 去重
    assert.equal(r.repos[0].full_name, 'a/repo1')          // star 降序
    assert.equal(r.repos[0].stars, 100)
    assert.equal(r.errors.length, 0)
  } finally { globalThis.fetch = oldFetch }
})
t('discover: 单词搜索失败不拖垮整体', async () => {
  const fakeFetch = async (url) => {
    if (decodeURIComponent(url).includes('bad')) return { ok: false, status: 403, json: async () => ({}) }
    return { ok: true, status: 200, json: async () => ({ items: [{ full_name: 'a/ok', html_url: 'u', description: '', stargazers_count: 1, language: '', topics: [] }] }) }
  }
  const oldFetch = globalThis.fetch
  globalThis.fetch = fakeFetch
  try {
    const r = await discover({}, { name: 'd', desc: 'x' }, { chat: async () => 'bad\ngood' })
    assert.equal(r.repos.length, 1)
    assert.equal(r.repos[0].full_name, 'a/ok')
    assert.equal(r.errors.length, 1)
  } finally { globalThis.fetch = oldFetch }
})

t('readJsonl: 坏行触发 .corrupt 备份且条目不丢', () => {
  fresh()
  const d = store.addDomain(DIR, { name: 'jsonltest', desc: 'x' })
  const f = path.join(DIR, 'domains', `${d.slug}.jsonl`)
  store.addMemory(DIR, { scope: 'domain', domain: d.slug, type: 'fact', title: '好行', content: 'c' })
  fs.appendFileSync(f, '{"broken json\n')   // 注入坏行
  const list = store.listMemories(DIR, 'domain', d.slug)
  assert.equal(list.length, 1)               // 好行还在
  const corrupt = fs.readdirSync(path.dirname(f)).filter(x => x.includes('.corrupt-'))
  assert.equal(corrupt.length, 1)            // 原文件留了备份
  // 自愈后重读不再产生新备份
  store.listMemories(DIR, 'domain', d.slug)
  assert.equal(fs.readdirSync(path.dirname(f)).filter(x => x.includes('.corrupt-')).length, 1)
})

t('parseSession: 标题/消息/tool 配对', () => {
  const lines = [
    JSON.stringify({ type: 'session', cwd: '/tmp/x', createdAt: 1 }),
    JSON.stringify({ type: 'session/title', data: { title: '测试会话' } }),
    JSON.stringify({ type: 'user/message', seq: 1, data: { content: [{ type: 'text', text: '你好' }] } }),
    JSON.stringify({ type: 'tool/call', seq: 2, data: { callId: 'c1', name: 'bash', arguments: '{"cmd":"ls"}' } }),
    JSON.stringify({ type: 'tool/result', seq: 3, data: { message: { toolCallId: 'c1', content: [{ type: 'text', text: 'a.txt' }] } } }),
    JSON.stringify({ type: 'assistant/message', seq: 4, data: { message: { content: [{ type: 'text', text: '完成' }] } } }),
    'not json',
  ].join('\n')
  const s = parseSession(lines)
  assert.equal(s.title, '测试会话')
  assert.equal(s.cwd, '/tmp/x')
  assert.equal(s.msgs.length, 3)                     // user + tool(配对合成) + assistant，坏行跳过
  assert.equal(s.msgs[1].role, 'tool')
  assert.ok(s.msgs[1].text.includes('[bash]'))
  assert.ok(s.msgs[1].text.includes('a.txt'))
})
t('parseSession: 读出模型选择器选的模型（provider/model）', () => {
  const lines = [
    JSON.stringify({ type: 'request/context', seq: 1, data: { provider: 'p1', model: 'm1' } }),
    JSON.stringify({ type: 'model/selection', seq: 2, data: { provider: 'op', model: 'deepseek-v4.1-flash-1214' } }),
    JSON.stringify({ type: 'request/context', seq: 3, data: { provider: 'op', model: 'deepseek-v4.1-flash-1214' } }),
  ].join('\n')
  const s = parseSession(lines)
  assert.equal(s.sessionModel, 'op/deepseek-v4.1-flash-1214')  // 选择器记录优先
  assert.equal(s.contextModel, 'op/deepseek-v4.1-flash-1214')   // 实际请求用的模型
})
t('parseSession: 没有选择记录时退回实际请求的模型', () => {
  const lines = [
    JSON.stringify({ type: 'request/context', seq: 1, data: { provider: 'p1', model: 'm1' } }),
  ].join('\n')
  const s = parseSession(lines)
  assert.equal(s.sessionModel, '')
  assert.equal(s.contextModel, 'p1/m1')
})
t('llm: chatAny 第一个模型失败自动换下一个', async () => {
  const calls = []
  const fakeFetch = async (url, init) => {
    const body = JSON.parse(init.body)
    calls.push(body.model)
    if (body.model === 'bad') return { ok: false, status: 502, text: async () => '{"error":{"message":"boom"}}' }
    return { ok: true, json: async () => ({ choices: [{ message: { content: 'ok-content' } }] }) }
  }
  const origin = globalThis.fetch
  globalThis.fetch = fakeFetch
  try {
    const r = await chatAny({ baseUrl: 'http://x/v1', apiKey: 'k' }, ['bad', 'good', 'unused'], [{ role: 'user', content: 'q' }], 60000)
    assert.equal(r.text, 'ok-content')
    assert.equal(r.model, 'good')
    assert.deepEqual(calls, ['bad', 'good'])     // 成功后不再试第三个
  } finally { globalThis.fetch = origin }
})
t('llm: chatAny 全部失败时报出每个候选的失败原因', async () => {
  const origin = globalThis.fetch
  globalThis.fetch = async () => ({ ok: false, status: 401, text: async () => 'nope' })
  try {
    await assert.rejects(
      () => chatAny({ baseUrl: 'http://x/v1', apiKey: 'k' }, ['a', 'b'], [{ role: 'user', content: 'q' }], 60000),
      /所有候选模型都失败/
    )
  } finally { globalThis.fetch = origin }
})
t('llm: chatAny 没有候选时直接报"没有可用模型"', async () => {
  await assert.rejects(
    () => chatAny({ baseUrl: 'http://x/v1' }, [], [{ role: 'user', content: 'q' }], 60000),
    /没有可用模型/
  )
})
t('llm: describeFail 把状态码翻成人话', () => {
  assert.match(describeFail(new Fail('http', 'HTTP 502: xx', 502)), /上游网关错误/)
  assert.match(describeFail(new Fail('http', 'HTTP 401: xx', 401)), /鉴权失败/)
  assert.match(describeFail(new Fail('timeout', 'timeout')), /超时/)
})
t('store: 路径穿越 key 被拒', () => {
  fresh()
  assert.throws(() => store.listMemories(DIR, 'domain', '../escape'), /非法/)
  assert.throws(() => store.listCandidates(DIR, '../../x'), /非法/)
  assert.throws(() => store.addMemory(DIR, { scope: 'domain', domain: '..', title: 't', content: 'c' }), /非法|不存在/)
})
t('searchMemories: 空 query 按 created_at 倒序', () => {
  fresh()
  const d = store.addDomain(DIR, { name: 'd', desc: 'x' })
  store.addMemory(DIR, { scope: 'domain', domain: d.slug, title: '旧', content: 'c', created_at: '2020-01-01T00:00:00Z' })
  store.addMemory(DIR, { scope: 'domain', domain: d.slug, title: '新', content: 'c', created_at: '2026-01-01T00:00:00Z' })
  const r = store.searchMemories(DIR, { scope: 'domain', domain: d.slug })
  assert.equal(r[0].title, '新')
})

/* ---------------- 准入闸门（lib/trust.js） ---------------- */
const mreq = (headers, method = 'GET') => ({ method, headers, url: '/memory/api/domains', socket: {} })

t('admissionFacts: url 按 Host 拼绝对地址', () => {
  const facts = admissionFacts(mreq({ host: '127.0.0.1:52802' }))
  assert.equal(facts.method, 'GET')
  assert.equal(facts.url, 'http://127.0.0.1:52802/memory/api/domains')
})
t('createRequestGate: 用宿主 admit 的判定', () => {
  const g1 = createRequestGate(fakeCtx({ admit: () => ({ rejection: 401 }) }))
  assert.equal(g1.check(mreq({ host: '127.0.0.1:52802' })).status, 401)
  const g2 = createRequestGate(fakeCtx({ admit: () => ({ rejection: 403 }) }))
  assert.equal(g2.check(mreq({ host: '127.0.0.1:52802' })).status, 403)
  const g3 = createRequestGate(fakeCtx({ admit: () => ({ peer: { id: 'p', principal: { kind: 'owner' } } }) }))
  assert.equal(g3.check(mreq({ host: '127.0.0.1:52802' })), undefined)
})
t('createRequestGate: 老宿主裸状态码；放行但给不出身份 → 503；抛错 → 503', () => {
  const g1 = createRequestGate(fakeCtx({ requestRejection: () => 401 }))
  assert.equal(g1.check(mreq({ host: '127.0.0.1:52802' })).status, 401)
  const g2 = createRequestGate(fakeCtx({ requestRejection: () => undefined }))
  assert.equal(g2.check(mreq({ host: '127.0.0.1:52802' })).status, 503)
  const g3 = createRequestGate(fakeCtx({ admit: () => { throw new Error('boom') } }))
  assert.equal(g3.check(mreq({ host: '127.0.0.1:52802' })).status, 503)
})
t('createRequestGate: 宿主没给出结论 → 503 不放行（fail-closed）', () => {
  const g = createRequestGate(fakeCtx({ admit: () => ({}) }))
  assert.equal(g.check(mreq({ host: '127.0.0.1:52802' })).status, 503)
})
t('createRequestGate: 无 connection 服务 → 403（无法确认身份或权限，不退回复刻围栏）', () => {
  const g = createRequestGate(fakeCtx(undefined))
  assert.equal(g.check(mreq({ host: 'evil.example.com' })).status, 403)
  // 这一条是本次修复的核心：loopback + 无 Origin 也不再放行。
  assert.equal(g.check(mreq({ host: '127.0.0.1:52802' })).status, 403)
})

/* ---------------- 无损 JSON（修复 value is not lossless JSON） ---------------- */
t('toLosslessJson: 去掉 undefined、NaN/Infinity 转 null、循环引用转 null', () => {
  const v = { a: 1, b: undefined, c: NaN, d: Infinity, e: 'x', f: null, g: [1, undefined, { h: undefined }], i: new Date(0) }
  const clean = toLosslessJson(v)
  assert.equal('b' in clean, false)
  assert.equal(clean.c, null)
  assert.equal(clean.d, null)
  assert.deepEqual(clean.g, [1, null, {}])
  assert.equal(clean.i, '1970-01-01T00:00:00.000Z')
  assert.deepEqual(JSON.parse(JSON.stringify(clean)), clean)   // 无损往返
  const cyc = { n: 1 }; cyc.self = cyc
  assert.equal(toLosslessJson(cyc).self, null)
})
t('toLosslessJson: memory_search 命中缺字段也能无损往返', () => {
  const slim = [{ id: 'm-1', type: 'fact', scope: 'global', title: 't', content: 'c', domain: undefined, priority: undefined, evidence: undefined, source: undefined, created_at: undefined }]
  const clean = toLosslessJson({ hits: slim, domains: [{ slug: 's', name: 'n', desc: '' }], note: '' })
  assert.equal('domain' in clean.hits[0], false)
  assert.deepEqual(JSON.parse(JSON.stringify(clean)), clean)
})

await chain
console.log(`\n${pass} passed, ${fail} failed`)
fs.rmSync(DIR, { recursive: true, force: true })
process.exit(fail ? 1 : 0)
