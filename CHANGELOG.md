# Changelog

## [0.2.1] - 2026-11-28

### Fixed

- **整理状态卡死**：job 状态查询失败（宿主重启/job TTL 过期/瞬时抖动）时只清状态不重渲染，「整理中…」按钮永久卡住；现改为重试 5 次后放弃并刷新 UI + toast 提示

## [0.2.0] - 2026-11-28

### Added

- **🔍 发现项目**：领域详情页一键按领域画像搜 GitHub——AI 把领域名称+描述蒸馏成 3~5 个检索词，GitHub repo 搜索（stars 排序、去重、单词失败不拖垮整体）；`POST /api/discover`；可配 `githubToken`/`GITHUB_TOKEN` 提额

## [0.1.1] - 2026-11-27

首个公开版本。

### Added

- **领域中心知识库**：`domains.json` 注册表 + `domains/<slug>.jsonl` 分域存储 + `global.jsonl` 全局库；领域由用户手动创建（名称+描述必填），AI 可起草描述
- **人审管线**：会话轨迹（含工具调用/报错）→ AI 起草草稿 → 人审选领域/全局入库；草稿可编辑、可丢弃
- **`memory_search` 工具**：agent 只读检索，BM25 排序 + CJK bigram 召回 + AND 优先；结果附领域地图（slug/名称/描述）注入 system prompt
- **优先级 `priority`**：AI 建议 high/normal，人审可在入库选择器/编辑表单/入库后开关调整；high 条目检索 ×1.5 加权
- **领域→全局升级**：`promoted_from_id` 溯源去重
- **本机 API 面板**：领域卡片墙、新建/编辑领域、会话来源视图、待审草稿、归档/删除
- **存储**：JSONL tmp+rename 原子写、条目 history 截断快照（封顶 20）
- **迁移**：旧 `sessions/*.jsonl` 会话记忆自动迁移到领域/全局；数据目录 `memory-book` → `memory-domains` 自动改名

### Security

- 本机 HTTP API 校验 Host loopback + Origin 同源，防浏览器跨站写入（记忆投毒）

## [0.1.0] - 2026-11-26

内部开发版本，未发布。
