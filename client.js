/**
 * dsh-memory-domains 客户端半边：记忆库面板（领域中心版）。
 *
 * 挂载点：conversation.composer.dock（输入框上方）+ sidebar.footer.action。
 * 视图结构：
 *   wall     领域卡片墙（领域卡 + 全局库卡 + 新建领域 + 会话整理入口；搜索过滤领域名/会话标题）
 *   domain   领域详情（记忆条目；条目可升级全局）
 *   global   全局记忆库
 *   session  会话来源视图（本会话贡献的记忆 + 待审草稿；草稿入库时选领域或全局）
 * 纪律：fail-open；浮层挂 document.body；主题变量着色；AI 只在点按钮时运行。
 */
window.__ModuleLoader__.load({
  id: 'dsh-memory-domains',
  factory: function (require) {
    var module = { exports: {} };
    var React = require('react');
    var h = React.createElement;

    var API = '/memory/api';
    var inject = ['slots'];
    var TYPE_LABEL = { mistake: '教训', fact: '事实', skill: '技能', pref: '偏好' };

    /* ------------------------------------------------------------ 样式 */

    var CSS = [
      ".dshmb-btn{display:inline-flex;align-items:center;gap:5px;cursor:pointer;",
      "border:1px solid var(--dsw-alias-border-l2,rgba(0,0,0,.14));border-radius:8px;",
      "background:var(--dsw-alias-bg-layer-1,transparent);color:var(--dsw-alias-label-secondary,#3d5470);",
      "font-size:12px;line-height:22px;padding:0 8px;white-space:nowrap}",
      ".dshmb-btn:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(0,0,0,.06))}",
      "#dshmb-root{position:fixed;left:0;top:0;right:0;bottom:0;z-index:2147483000;display:none}",
      "#dshmb-root.dshmb-on{display:block}",
      ".dshmb-mask{position:absolute;left:0;top:0;right:0;bottom:0;background:rgba(12,20,30,.28)}",
      ".dshmb-panel{position:absolute;left:50%;top:6vh;transform:translateX(-50%);",
      "width:min(780px,94vw);max-height:82vh;display:flex;flex-direction:column;box-sizing:border-box;",
      "background:var(--dsw-alias-bg-overlay,#fff);color:var(--dsw-alias-label-primary,#16283c);",
      "border:1px solid var(--dsw-alias-border-l2,rgba(0,0,0,.16));border-radius:12px;",
      "box-shadow:0 20px 52px rgba(0,0,0,.26);overflow:hidden;font-size:13px}",
      ".dshmb-head{display:flex;align-items:center;gap:8px;padding:10px 12px;flex-wrap:wrap;",
      "border-bottom:1px solid var(--dsw-alias-border-l1,rgba(0,0,0,.08))}",
      ".dshmb-title{font-weight:600;font-size:14px}",
      ".dshmb-bar{display:flex;align-items:center;gap:8px;padding:8px 12px;flex-wrap:wrap;",
      "border-bottom:1px solid var(--dsw-alias-border-l1,rgba(0,0,0,.08))}",
      ".dshmb-search{flex:1;min-width:140px;border:1px solid var(--dsw-alias-border-l2,rgba(0,0,0,.14));",
      "border-radius:6px;background:transparent;color:inherit;font-size:12px;padding:4px 9px;outline:none}",
      ".dshmb-vtitle{font-weight:600;font-size:13px;flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}",
      ".dshmb-count{font-size:11px;color:var(--dsw-alias-label-tertiary,#5b7288);white-space:nowrap}",
      ".dshmb-tabs{display:flex;gap:4px}",
      ".dshmb-tab{cursor:pointer;border:1px solid transparent;border-radius:6px;padding:2px 10px;font-size:12px;color:var(--dsw-alias-label-secondary,#3d5470)}",
      ".dshmb-tab.on{background:var(--dsw-alias-interactive-bg-hover,rgba(0,0,0,.06));border-color:var(--dsw-alias-border-l2,rgba(0,0,0,.14));color:inherit}",
      ".dshmb-act{cursor:pointer;border:1px solid var(--dsw-alias-border-l2,rgba(0,0,0,.14));border-radius:6px;",
      "background:transparent;color:inherit;font-size:12px;padding:3px 10px;white-space:nowrap}",
      ".dshmb-act:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(0,0,0,.06))}",
      ".dshmb-act.primary{background:var(--dsw-alias-button-primary-bg,#2f6fed);border-color:transparent;color:#fff}",
      ".dshmb-close{cursor:pointer;border:0;background:transparent;color:inherit;font-size:15px;line-height:1;padding:2px 6px;margin-left:auto}",
      ".dshmb-body{overflow:auto;padding:8px 12px 14px}",
      ".dshmb-tip{padding:18px;font-size:12px;color:var(--dsw-alias-label-tertiary,#5b7288);line-height:1.8}",
      ".dshmb-sect{font-size:11px;font-weight:600;color:var(--dsw-alias-label-tertiary,#5b7288);margin:12px 2px 6px;letter-spacing:.04em}",
      ".dshmb-dcards{display:grid;grid-template-columns:repeat(auto-fill,minmax(210px,1fr));gap:8px;padding-top:2px}",
      ".dshmb-dcard{border:1px solid var(--dsw-alias-border-l1,rgba(0,0,0,.1));border-radius:10px;padding:10px 12px;cursor:pointer;",
      "background:var(--dsw-alias-bg-layer-1,transparent);min-height:64px;display:flex;flex-direction:column}",
      ".dshmb-dcard:hover{border-color:var(--dsw-alias-border-l2,rgba(0,0,0,.26));background:var(--dsw-alias-interactive-bg-hover,rgba(0,0,0,.03))}",
      ".dshmb-dcard.add{border-style:dashed;align-items:center;justify-content:center;color:var(--dsw-alias-label-tertiary,#5b7288);min-height:64px}",
      ".dshmb-dname{font-weight:600;font-size:13px;word-break:break-word}",
      ".dshmb-ddesc{font-size:11px;color:var(--dsw-alias-label-secondary,#3d5470);margin-top:4px;line-height:1.5;",
      "display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:all;overflow:hidden;word-break:break-word}",
      ".dshmb-dfoot{margin-top:auto;padding-top:6px;font-size:11px;color:var(--dsw-alias-label-tertiary,#5b7288)}",
      ".dshmb-scards{display:flex;flex-direction:column;gap:8px;padding-top:2px}",
      ".dshmb-scard{border:1px solid var(--dsw-alias-border-l1,rgba(0,0,0,.1));border-radius:10px;padding:10px 12px;cursor:pointer;",
      "background:var(--dsw-alias-bg-layer-1,transparent)}",
      ".dshmb-scard:hover{border-color:var(--dsw-alias-border-l2,rgba(0,0,0,.26));background:var(--dsw-alias-interactive-bg-hover,rgba(0,0,0,.03))}",
      ".dshmb-scard.gcard{border-style:dashed}",
      ".dshmb-scard-top{display:flex;align-items:center;gap:8px}",
      ".dshmb-sctitle{flex:1;font-weight:600;font-size:13px;word-break:break-word}",
      ".dshmb-scmeta{font-size:11px;color:var(--dsw-alias-label-tertiary,#5b7288);margin-top:4px;word-break:break-all}",
      ".dshmb-card{border:1px solid var(--dsw-alias-border-l1,rgba(0,0,0,.08));border-radius:8px;padding:8px 10px;margin:8px 0}",
      ".dshmb-card.arch{opacity:.55}",
      ".dshmb-card-top{display:flex;align-items:center;gap:8px;margin-bottom:4px;flex-wrap:wrap}",
      ".dshmb-badge{font-size:10px;border-radius:4px;padding:1px 6px;background:var(--dsw-alias-interactive-bg-hover,rgba(0,0,0,.06));color:var(--dsw-alias-label-secondary,#3d5470);white-space:nowrap}",
      ".dshmb-badge.g{background:rgba(47,111,237,.12);color:#2f6fed}",
      ".dshmb-badge.m{background:rgba(214,69,69,.12);color:#d64545}",
      ".dshmb-badge.d{background:rgba(20,140,90,.12);color:#1a8a5c}",
      ".dshmb-badge.p{background:rgba(200,140,0,.14);color:#9a6b00}",
      ".dshmb-ctitle{font-weight:600;font-size:13px;flex:1;word-break:break-word}",
      ".dshmb-content{font-size:12px;line-height:1.65;white-space:pre-wrap;word-break:break-word;color:var(--dsw-alias-label-primary,#16283c)}",
      ".dshmb-meta{font-size:11px;color:var(--dsw-alias-label-tertiary,#5b7288);margin-top:5px;word-break:break-all}",
      ".dshmb-ops{display:flex;gap:6px;margin-top:6px;flex-wrap:wrap}",
      ".dshmb-mini{cursor:pointer;border:1px solid var(--dsw-alias-border-l2,rgba(0,0,0,.14));border-radius:5px;",
      "background:transparent;color:var(--dsw-alias-label-secondary,#3d5470);font-size:11px;padding:1px 8px}",
      ".dshmb-mini:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(0,0,0,.06))}",
      ".dshmb-mini:disabled,.dshmb-act:disabled{opacity:.55;cursor:default}",
      ".dshmb-busy{display:inline-block;animation:dshmb-pulse 1.2s ease-in-out infinite}",
      "@keyframes dshmb-pulse{0%,100%{opacity:1}50%{opacity:.35}}",
      ".dshmb-form{display:flex;flex-direction:column;gap:6px;margin:10px 0;padding:10px;border:1px dashed var(--dsw-alias-border-l2,rgba(0,0,0,.18));border-radius:8px}",
      ".dshmb-form input,.dshmb-form textarea{border:1px solid var(--dsw-alias-border-l2,rgba(0,0,0,.14));border-radius:6px;",
      "background:transparent;color:inherit;font-size:12px;padding:5px 7px;font-family:inherit}",
      ".dshmb-form textarea{min-height:64px;resize:vertical}",
      ".dshmb-types{display:flex;gap:4px;margin-bottom:2px;flex-wrap:wrap}",
      ".dshmb-tchip{border:1px solid var(--dsw-alias-border-l2,rgba(0,0,0,.14));border-radius:999px;",
      "padding:1px 10px;font-size:12px;cursor:pointer;background:transparent;color:inherit}",
      ".dshmb-tchip.on{background:var(--dsw-alias-interactive-bg-hover,rgba(0,0,0,.1));font-weight:600}",
      ".dshmb-pick{display:flex;gap:6px;margin-top:6px;flex-wrap:wrap;align-items:center}",
      ".dshmb-toast{position:absolute;left:50%;bottom:24px;transform:translateX(-50%);background:rgba(12,20,30,.85);color:#fff;",
      "font-size:12px;padding:6px 14px;border-radius:16px;pointer-events:none}",
    ].join('');

    function ensureStyle() {
      if (document.getElementById('dshmb-style')) return;
      var st = document.createElement('style');
      st.id = 'dshmb-style';
      st.textContent = CSS;
      document.head.appendChild(st);
    }

    /* ------------------------------------------------------------ 状态 */

    var rootEl = null, panelEl = null, barEl = null, bodyEl = null, toastEl = null;
    var openFlag = false;
    // 【取舍】view/pickState/reviewJob 都是模块级 JS 变量而非 React state——
    // 面板是手写 DOM 不是 React 树，整套用原生事件+innerHTML 重渲染；
    // 代价是状态与 DOM 可能短暂不同步（所以处处 renderBody() 收口），
    // 收益是零构建、零依赖、和 DSH ModuleLoader 机制完全解耦。
    var view = { name: 'wall' };            // wall | domain{slug} | global | session{id}
    var sessTab = 'mem';                    // session 视图内：mem | cand
    var query = '';
    var sessions = [];
    var domains = [];                       // [{slug,name,desc,count}]
    var reviewJob = null, reviewTimer = null, reviewSessionId = null;
    var showAllSessions = false, warmTries = 0;
    var candCache = {};                     // 草稿 id → 条目
    var pickState = null;                   // {session,id} 正在选入库目标的草稿

    // 调用方一律传完整路径（API + '/xxx'），这里不再拼前缀——避免 /memory/api/memory/api 双前缀。
    function api(path, opts) {
      return fetch(path, opts).then(function (r) { return r.json(); });
    }
    function post(path, body) {
      return api(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body || {}) });
    }
    function toast(msg) {
      ensureRoot();
      if (!toastEl) {
        toastEl = document.createElement('div');
        toastEl.className = 'dshmb-toast';
        rootEl.appendChild(toastEl);
      }
      toastEl.textContent = msg;
      toastEl.style.display = 'block';
      clearTimeout(toastEl._t);
      toastEl._t = setTimeout(function () { toastEl.style.display = 'none'; }, 2200);
    }

    function esc(s) {
      return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
        return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
      });
    }

    function sessionById(id) {
      return sessions.find(function (s) { return s.id === id; }) || null;
    }
    function sessionTitle(id) {
      var s = sessionById(id);
      return s ? (s.title || s.id.slice(0, 8)) : id.slice(0, 8);
    }
    function isReviewing(sid) { return !!(reviewJob && reviewSessionId === sid); }
    // 「✨ 整理」按钮 HTML：整理中变成禁用的脉冲按钮
    function reviewBtnHtml(sid, cls) {
      if (isReviewing(sid)) {
        return '<button class="' + cls + '" type="button" disabled><span class="dshmb-busy">⏳</span> 整理中…</button>';
      }
      return '<button class="' + cls + '" type="button" data-op="review" data-sid="' + esc(sid) + '">✨ 整理</button>';
    }
    function domainBySlug(slug) {
      return domains.find(function (d) { return d.slug === slug; }) || null;
    }
    function domainName(slug) {
      var d = domainBySlug(slug);
      return d ? d.name : slug;
    }

    /* ------------------------------------------------------------ 工具栏 */

    function syncBar() {
      barEl.innerHTML = '';
      if (view.name === 'wall') {
        var inp = document.createElement('input');
        inp.className = 'dshmb-search';
        inp.placeholder = '搜索领域 / 会话…';
        inp.value = query;
        inp.addEventListener('input', function () { query = inp.value; if (!hasTransientUI()) renderBody(); });
        barEl.appendChild(inp);
        var cnt = document.createElement('span');
        cnt.className = 'dshmb-count';
        cnt.textContent = domains.length + ' 个领域 · ' + sessions.length + ' 个会话';
        barEl.appendChild(cnt);
        return;
      }
      var back = document.createElement('button');
      back.className = 'dshmb-act';
      back.type = 'button';
      back.textContent = '← 返回';
      back.addEventListener('click', function () { view = { name: 'wall' }; pickState = null; syncBar(); renderBody(); });
      barEl.appendChild(back);

      var ttl = document.createElement('span');
      ttl.className = 'dshmb-vtitle';
      if (view.name === 'domain') {
        var d = domainBySlug(view.slug);
        ttl.textContent = '📚 ' + (d ? d.name : view.slug);
        ttl.title = d ? d.desc : view.slug;
      } else if (view.name === 'global') {
        ttl.textContent = '🌐 全局记忆库';
      } else {
        ttl.textContent = sessionTitle(view.id);
        ttl.title = view.id;
      }
      barEl.appendChild(ttl);

      if (view.name === 'domain') {
        var bEdit = document.createElement('button');
        bEdit.className = 'dshmb-act';
        bEdit.type = 'button';
        bEdit.textContent = '✎ 领域';
        bEdit.title = '编辑领域名称/描述';
        bEdit.addEventListener('click', function () { showDomainEdit(view.slug); });
        barEl.appendChild(bEdit);
        var bDisc = document.createElement('button');
        bDisc.className = 'dshmb-act';
        bDisc.type = 'button';
        bDisc.textContent = '🔍 发现';
        bDisc.title = '按领域画像搜 GitHub 相关项目（AI 蒸馏检索词 → GitHub 搜索，约 10-30 秒）';
        bDisc.addEventListener('click', function () { runDiscover(view.slug); });
        barEl.appendChild(bDisc);
      }
      if (view.name === 'session') {
        var bRevWrap = document.createElement('span');
        bRevWrap.innerHTML = reviewBtnHtml(view.id, 'dshmb-act primary');
        var bRev = bRevWrap.firstChild;
        if (!isReviewing(view.id)) {
          bRev.title = 'AI 回顾这个会话的轨迹，起草记忆卡到待审区（人审后选领域入库）';
          bRev.addEventListener('click', function () { startReview(view.id); });
        }
        barEl.appendChild(bRevWrap);
      }
      if (view.name === 'domain' || view.name === 'global') {
        var bAdd = document.createElement('button');
        bAdd.className = 'dshmb-act';
        bAdd.type = 'button';
        bAdd.textContent = '＋ 添加';
        bAdd.addEventListener('click', function () { showCreateForm(); });
        barEl.appendChild(bAdd);
      }
    }

    /* ------------------------------------------------------------ 渲染 */

    function renderBody() {
      bodyEl.innerHTML = '';
      if (view.name === 'wall') { renderWall(); return; }
      if (view.name === 'global') { renderMemories({ scope: 'global' }); return; }
      if (view.name === 'domain') { renderMemories({ scope: 'domain', domain: view.slug }); return; }
      renderSessionView();
    }

    /* ---- 卡片墙 ---- */

    function renderWall() {
      var q = query.trim().toLowerCase();
      var dShown = domains.filter(function (d) {
        return !q || d.name.toLowerCase().indexOf(q) >= 0 || (d.desc || '').toLowerCase().indexOf(q) >= 0;
      });
      var sItems = sessions.filter(function (s) {
        return !q || (s.title || '').toLowerCase().indexOf(q) >= 0 || s.id.toLowerCase().indexOf(q) >= 0;
      });
      var CAP = 12;
      var sShown = showAllSessions ? sItems : sItems.slice(0, CAP);

      var html = '';
      html += '<div class="dshmb-sect">领域 · 知识库</div>';
      html += '<div class="dshmb-dcards">';
      html += '<div class="dshmb-dcard add" data-adddomain="1"><span style="font-size:15px">＋</span> 新建领域</div>';
      dShown.forEach(function (d) {
        html += '<div class="dshmb-dcard" data-domain="' + esc(d.slug) + '">' +
          '<div class="dshmb-dname">📚 ' + esc(d.name) + '</div>' +
          '<div class="dshmb-ddesc">' + esc(d.desc || '') + '</div>' +
          '<div class="dshmb-dfoot">' + (d.count || 0) + ' 条记忆</div></div>';
      });
      if (!domains.length) {
        html += '<div class="dshmb-tip" style="grid-column:1/-1;padding:6px 4px">还没有领域——点「＋ 新建领域」建第一个（名称+描述必填，描述是 AI 检索的路标）。</div>';
      } else if (!dShown.length) {
        html += '<div class="dshmb-tip" style="grid-column:1/-1;padding:6px 4px">没有匹配的领域。</div>';
      }
      html += '</div>';

      html += '<div class="dshmb-sect">🌐 全局记忆库 · 通用与精选</div>';
      html += '<div class="dshmb-scards">';
      html += '<div class="dshmb-scard gcard" data-g="1">' +
        '<div class="dshmb-scard-top"><span class="dshmb-sctitle">🌐 全局记忆库</span><span class="dshmb-badge g">GLOBAL</span></div>' +
        '<div class="dshmb-scmeta">跨领域通用的策展记忆——领域条目里点「升级全局」进入</div></div>';
      html += '</div>';

      html += '<div class="dshmb-sect">会话 · 整理入口（点卡片看来源与草稿，或直接整理）</div>';
      html += '<div class="dshmb-scards">';
      if (!sessions.length) {
        html += '<div class="dshmb-tip" style="padding:6px 4px">正在加载会话列表…</div>';
      } else if (!sItems.length) {
        html += '<div class="dshmb-tip" style="padding:6px 4px">没有匹配「' + esc(query) + '」的会话。</div>';
      }
      sShown.forEach(function (s) {
        var d = s.mtime ? new Date(s.mtime).toLocaleDateString() : '';
        var meta = [d, (s.msgs ? s.msgs + ' 条消息' : ''), s.cwd ? String(s.cwd).split(/[\\/]/).pop() : '']
          .filter(Boolean).join(' · ');
        html += '<div class="dshmb-scard" data-sid="' + esc(s.id) + '">' +
          '<div class="dshmb-scard-top"><span class="dshmb-sctitle">' + esc(s.title || s.id.slice(0, 8)) + '</span>' +
          reviewBtnHtml(s.id, 'dshmb-mini') + '</div>' +
          '<div class="dshmb-scmeta">' + esc(meta) + '</div></div>';
      });
      if (sItems.length > CAP) {
        html += '<div style="text-align:right;padding:2px 4px 6px"><button class="dshmb-mini" type="button" data-more="1">' +
          (showAllSessions ? '收起' : ('显示全部 ' + sItems.length + ' 个会话')) + '</button></div>';
      }
      html += '</div>';
      bodyEl.innerHTML = html;
    }

    /* ---- 领域 / 全局 / 会话来源 详情 ---- */

    // innerHTML 重写会杀掉表单/发现卡——先摘出瞬态节点，写完插回最前
    function setBodyHtml(html) {
      var transient = bodyEl.querySelector('.dshmb-form, .dshmb-disc');
      bodyEl.innerHTML = html;
      if (transient) bodyEl.insertBefore(transient, bodyEl.firstChild);
    }

    function renderMemories(loc) {
      var isGlobal = loc.scope === 'global';
      bodyEl.innerHTML = '<div class="dshmb-tip">加载中…</div>';
      var url = API + '/memories?scope=' + loc.scope + (loc.domain ? '&domain=' + encodeURIComponent(loc.domain) : '') + '&archived=1';
      api(url).then(function (j) {
        if (!j.ok) { setBodyHtml('<div class="dshmb-tip">加载失败：' + esc(j.error || '') + '</div>'); return; }
        var entries = j.entries || [];
        setBodyHtml(entries.length ? entries.map(function (e) { return memCardHtml(e, loc); }).join('')
          : '<div class="dshmb-tip">' + (isGlobal
            ? '全局记忆库是空的——领域记忆里跨领域通用的条目，点「升级全局」进来；或点「＋添加」手动记。'
            : '这个领域还没有记忆。点「＋添加」手动记，或从会话「整理」后入库到这里。') + '</div>');
      }).catch(function () { setBodyHtml('<div class="dshmb-tip">无法连接插件后端——确认 dsh-memory-domains 已启用。</div>'); });
    }

    function memCardHtml(e, loc) {
      var badge = '<span class="dshmb-badge' + (e.type === 'mistake' ? ' m' : '') + '">' + (TYPE_LABEL[e.type] || e.type) + '</span>';
      if (e.scope === 'global') badge += '<span class="dshmb-badge g">全局</span>';
      else if (e.domain) badge += '<span class="dshmb-badge d">' + esc(domainName(e.domain)) + '</span>';
      if (e.status === 'archived') badge += '<span class="dshmb-badge">已归档</span>';
      if (e.priority === 'high') badge += '<span class="dshmb-badge p">★高</span>';
      var ops = '';
      if (e.scope === 'domain' && e.status !== 'archived') {
        ops += '<button class="dshmb-mini" data-op="promote" data-id="' + esc(e.id) + '" data-domain="' + esc(e.domain) + '">升级全局</button>';
      }
      ops += '<button class="dshmb-mini" data-op="' + (e.status === 'archived' ? 'unarchive' : 'archive') + '" data-id="' + esc(e.id) +
        '" data-scope="' + esc(e.scope || loc.scope) + '" data-domain="' + esc(e.domain || loc.domain || '') + '">' +
        (e.status === 'archived' ? '恢复' : '归档') + '</button>';
      ops += '<button class="dshmb-mini" data-op="prio" data-id="' + esc(e.id) + '" data-priority="' + (e.priority === 'high' ? 'high' : 'normal') +
        '" data-scope="' + esc(e.scope || loc.scope) + '" data-domain="' + esc(e.domain || loc.domain || '') + '">' +
        (e.priority === 'high' ? '★高→普通' : '普通→★高') + '</button>';
      ops += '<button class="dshmb-mini" data-op="del" data-id="' + esc(e.id) +
        '" data-scope="' + esc(e.scope || loc.scope) + '" data-domain="' + esc(e.domain || loc.domain || '') + '">删除</button>';
      return '<div class="dshmb-card' + (e.status === 'archived' ? ' arch' : '') + '">' +
        '<div class="dshmb-card-top">' + badge + '<span class="dshmb-ctitle">' + esc(e.title) + '</span></div>' +
        '<div class="dshmb-content">' + esc(e.content) + '</div>' +
        (e.evidence ? '<div class="dshmb-meta">来源: ' + esc(e.evidence) + '</div>' : '') +
        '<div class="dshmb-meta">' + esc((e.created_at || '').slice(0, 19).replace('T', ' ')) +
        (e.source ? ' · ' + esc(e.source) : '') +
        (e.source_session ? ' · 会话 ' + esc(sessionTitle(e.source_session)) : '') +
        (e.promoted_from ? ' · 升自 ' + esc(e.promoted_from) : '') + '</div>' +
        '<div class="dshmb-ops">' + ops + '</div></div>';
    }

    function renderSessionView() {
      var tabs = '<div class="dshmb-tabs" style="margin:0 0 4px">' +
        '<span class="dshmb-tab' + (sessTab === 'mem' ? ' on' : '') + '" data-stab="mem">本会话记忆</span>' +
        '<span class="dshmb-tab' + (sessTab === 'cand' ? ' on' : '') + '" data-stab="cand">待审草稿</span></div>';
      if (sessTab === 'cand') {
        bodyEl.innerHTML = tabs;
        renderCandidatesInto(bodyEl);
        return;
      }
      bodyEl.innerHTML = tabs + '<div class="dshmb-tip">加载中…</div>';
      api(API + '/memories?scope=all&session=' + encodeURIComponent(view.id) + '&archived=1').then(function (j) {
        var tip = bodyEl.querySelector('.dshmb-tip');
        var box = document.createElement('div');
        if (!j.ok) { box.innerHTML = '<div class="dshmb-tip">加载失败：' + esc(j.error || '') + '</div>'; }
        else {
          var entries = j.entries || [];
          box.innerHTML = entries.length ? entries.map(function (e) { return memCardHtml(e, { scope: e.scope, domain: e.domain }); }).join('')
            : '<div class="dshmb-tip">这个会话还没有沉淀的记忆。点上方「整理记忆」让 AI 回顾起草，审过后进领域或全局。</div>';
        }
        if (tip) tip.replaceWith(box); else bodyEl.appendChild(box);
      }).catch(function () {
        var tip = bodyEl.querySelector('.dshmb-tip');
        if (tip) tip.textContent = '无法连接插件后端——确认 dsh-memory-domains 已启用。';
      });
    }

    function candCardHtml(e) {
      var sug = e.domain && domainBySlug(e.domain) ? domainBySlug(e.domain).name : '';
      var badge = '<span class="dshmb-badge' + (e.type === 'mistake' ? ' m' : '') + '">' + (TYPE_LABEL[e.type] || e.type) + '·草稿</span>';
      if (e.domain) badge += '<span class="dshmb-badge d">建议:' + esc(sug || e.domain) + '</span>';
      if (e.priority === 'high') badge += '<span class="dshmb-badge p">★高</span>';
      var picking = pickState && pickState.id === e.id;
      var ops = picking
        ? ''
        : '<button class="dshmb-mini" data-op="editcand" data-id="' + esc(e.id) + '">✎ 编辑</button>' +
          '<button class="dshmb-mini" data-op="pick" data-id="' + esc(e.id) + '">✓ 入库</button>' +
          '<button class="dshmb-mini" data-op="reject" data-id="' + esc(e.id) + '">✗ 丢弃</button>';
      var pickHtml = '';
      if (picking) {
        pickHtml = '<div class="dshmb-pick">入库到：' +
          domains.map(function (d) {
            return '<button class="dshmb-tchip' + (pickState.domain === d.slug ? ' on' : '') + '" type="button" data-pickdom="' + esc(d.slug) + '">' + esc(d.name) + '</button>';
          }).join('') +
          '<button class="dshmb-tchip' + (pickState.scope === 'global' ? ' on' : '') + '" type="button" data-pickdom="__global__">🌐 全局</button>' +
          '<span style="width:6px"></span>优先级：' +
          '<button class="dshmb-tchip' + (pickState.priority === 'high' ? ' on' : '') + '" type="button" data-pickpri="high">★高</button>' +
          '<button class="dshmb-tchip' + (pickState.priority !== 'high' ? ' on' : '') + '" type="button" data-pickpri="normal">普通</button>' +
          '<button class="dshmb-mini" type="button" data-op="acceptgo" data-id="' + esc(e.id) + '">确认</button>' +
          '<button class="dshmb-mini" type="button" data-op="pickcancel">取消</button></div>';
      }
      return '<div class="dshmb-card">' +
        '<div class="dshmb-card-top">' + badge + '<span class="dshmb-ctitle">' + esc(e.title) + '</span></div>' +
        '<div class="dshmb-content">' + esc(e.content) + '</div>' +
        (e.evidence ? '<div class="dshmb-meta">来源: ' + esc(e.evidence) + '</div>' : '') +
        pickHtml +
        '<div class="dshmb-ops">' + ops + '</div></div>';
    }

    function renderCandidatesInto(container) {
      candCache = {};
      container.innerHTML += '<div class="dshmb-tip">加载中…</div>';
      var tip = container.querySelector('.dshmb-tip');
      api(API + '/candidates?session=' + encodeURIComponent(view.id)).then(function (j) {
        var box = document.createElement('div');
        var entries = (j && j.entries) || [];
        entries.forEach(function (e) { candCache[e.id] = e; });
        box.innerHTML = entries.length ? entries.map(candCardHtml).join('')
          : '<div class="dshmb-tip">没有待审草稿。点「整理记忆」让 AI 回顾这个会话。</div>';
        if (tip) tip.replaceWith(box); else container.appendChild(box);
      }).catch(function () { if (tip) tip.textContent = '无法连接插件后端。'; });
    }

    /* ------------------------------------------------------------ 动作 */

    // 面板上有"瞬态 UI"（新建/编辑表单、发现结果卡）时，自动轮询不许重渲染——
    // renderBody 会清掉 bodyEl 把表单一起销毁（新建领域打字被打断的坑）。
    // 数据照常进内存，表单关闭后的下一次交互自然带上新数据。
    function hasTransientUI() {
      return !!(bodyEl && bodyEl.querySelector('.dshmb-form, .dshmb-disc'));
    }

    function refreshSessions() {
      api(API + '/sessions').then(function (j) {
        if (!j || !j.ok) {
          toast('会话列表加载失败：' + ((j && j.error) || ''));
          if (view.name === 'wall' && !hasTransientUI()) bodyEl.innerHTML = '<div class="dshmb-tip">会话列表加载失败：' + esc((j && j.error) || '接口无响应') + '</div>';
          return;
        }
        sessions = j.sessions || [];
        if (view.name === 'wall' && !hasTransientUI()) renderBody();
        // 后台还在预热标题时，隔几秒再拉一次让标题渐进出现（最多 8 次）
        if ((j.pending || 0) > 0 && warmTries < 8 && view.name === 'wall') {
          warmTries++;
          setTimeout(refreshSessions, 6000);
        } else {
          warmTries = 0;
        }
      }).catch(function () {
        toast('无法连接插件后端——确认 dsh-memory-domains 已启用。');
        if (view.name === 'wall' && !hasTransientUI()) bodyEl.innerHTML = '<div class="dshmb-tip">无法连接插件后端（/memory/api 无响应）。确认 dsh-memory-domains 已启用并重启 DSH。</div>';
      });
    }

    function refreshDomains() {
      api(API + '/domains').then(function (j) {
        if (j && j.ok) domains = j.domains || [];
        if (view.name === 'wall' && !hasTransientUI()) renderBody();
      }).catch(function () { /* 静默：领域列表失败不挡会话 */ });
    }

    function startReview(sid) {
      if (!sid) { toast('先选择会话'); return; }
      if (reviewJob) { toast('整理进行中…'); return; }
      post(API + '/review', { session: sid }).then(function (j) {
        if (!j.ok) { toast('启动失败：' + (j.error || '')); return; }
        pollReview.fails = 0;
        reviewJob = j.job;
        reviewSessionId = sid;
        toast('AI 正在回顾会话…（可能 1-2 分钟）');
        syncBar(); renderBody();   // 按钮立刻变「整理中…」
        pollReview(j.job);
      }).catch(function () { toast('请求失败'); });
    }

    function pollReview(job) {
      clearTimeout(reviewTimer);
      api(API + '/review/status?job=' + encodeURIComponent(job)).then(function (j) {
        if (!j || !j.ok) {
          // job 可能被 TTL 清掉/宿主重启/瞬时抖动——重试 5 次（~10s）再放弃，
          // 且放弃时必须 syncBar+renderBody，否则按钮永远卡「整理中」（0.2.1 修过的坑）
          pollReview.fails = (pollReview.fails || 0) + 1;
          if (pollReview.fails < 5) { reviewTimer = setTimeout(function () { pollReview(job); }, 2000); return; }
          pollReview.fails = 0;
          reviewJob = null; reviewSessionId = null;
          syncBar(); renderBody();
          toast('整理状态丢失（可能宿主重启过）——草稿若已生成请查看待审区');
          return;
        }
        pollReview.fails = 0;
        if (j.state === 'running') { reviewTimer = setTimeout(function () { pollReview(job); }, 2000); return; }
        var sid = reviewSessionId;
        reviewJob = null; reviewSessionId = null;
        if (j.state === 'done') {
          toast(j.drafts > 0 ? ('整理完成：' + j.drafts + ' 条草稿待审') : '这次没有值得记的内容');
          if (view.name === 'session' && view.id === sid) { sessTab = 'cand'; renderBody(); }
          else { syncBar(); renderBody(); }   // 卡片墙/其它视图也要恢复按钮
        } else {
          toast('整理失败：' + (j.error || ''));
          syncBar(); renderBody();
        }
      }).catch(function () {
        // fetch 抛错（断网/宿主卡）与 !ok 同权：走同一套重试，别一次抖动就放弃追踪
        pollReview.fails = (pollReview.fails || 0) + 1;
        if (pollReview.fails < 5) { reviewTimer = setTimeout(function () { pollReview(job); }, 2000); return; }
        pollReview.fails = 0;
        reviewJob = null; reviewSessionId = null;
        syncBar(); renderBody();
      });
    }

    function cardOp(op, id, el) {
      if (op === 'review') { startReview(el ? el.dataset.sid : ''); return; }
      if (op === 'pick') {
        var ce = candCache[id];
        if (!ce) return;
        // 默认选中 AI 建议的领域，否则全局
        var sug = ce.domain && domainBySlug(ce.domain) ? ce.domain : '__global__';
        pickState = { session: view.id, id: id, scope: sug === '__global__' ? 'global' : 'domain', domain: sug === '__global__' ? '' : sug, priority: ce.priority === 'high' ? 'high' : 'normal' };
        renderBody();
        return;
      }
      if (op === 'pickcancel') { pickState = null; renderBody(); return; }
      if (op === 'acceptgo') {
        if (!pickState) return;
        post(API + '/candidates/accept', { session: pickState.session, id: pickState.id, scope: pickState.scope, domain: pickState.domain, priority: pickState.priority })
          .then(function (j) {
            if (!j.ok) { toast('入库失败：' + (j.error || '')); return; }
            pickState = null;
            toast(j.entry && j.entry.scope === 'global' ? '已入全局库' : ('已入「' + domainName(j.entry.domain) + '」'));
            renderBody();
          }).catch(function () { toast('请求失败'); });
        return;
      }
      if (op === 'editcand') {
        var ce2 = candCache[id];
        if (ce2) showCandidateForm(ce2);
        return;
      }
      var scope = el && el.dataset.scope ? el.dataset.scope : (view.name === 'global' ? 'global' : 'domain');
      var dom = el && el.dataset.domain ? el.dataset.domain : (view.name === 'domain' ? view.slug : '');
      var calls = {
        promote: post(API + '/promote', { domain: dom, id: id }),
        prio: post(API + '/priority', { scope: scope, domain: dom, id: id, priority: el && el.dataset.priority === 'high' ? 'normal' : 'high' }),
        archive: post(API + '/archive', { scope: scope, domain: dom, id: id, archived: true }),
        unarchive: post(API + '/archive', { scope: scope, domain: dom, id: id, archived: false }),
        del: post(API + '/delete', { scope: scope, domain: dom, id: id }),
        accept: null,
        reject: post(API + '/candidates/reject', { session: view.id, id: id }),
      };
      var p = calls[op];
      if (!p) return;
      p.then(function (j) {
        if (!j.ok) { toast('操作失败：' + (j.error || '')); return; }
        renderBody();
      }).catch(function () { toast('请求失败'); });
    }

    /* ---- GitHub 项目发现 ----
     * 【取舍】结果卡片是"一次性"的：renderBody() 会清掉 bodyEl，切视图/刷新即消失，
     * 不做持久化——发现结果时效性强（star 数、repo 状态会变），存下来只会误导；
     * 想留的项目让用户自己 star/clone，插件不做"收藏"功能（那是另一个产品的事）。 */

    var discBusy = false;   // 防连点：一次发现 = 一次 LLM 调用 + 5 次 GitHub 搜索
    function runDiscover(slug) {
      if (!slug || discBusy) return;
      discBusy = true;
      var box = document.createElement('div');
      box.className = 'dshmb-card dshmb-disc';
      box.innerHTML = '<div class="dshmb-tip" style="padding:8px">🔍 AI 正在蒸馏检索词并搜索 GitHub…（约 10-30 秒）</div>';
      bodyEl.insertBefore(box, bodyEl.firstChild);
      post(API + '/discover', { domain: slug }).then(function (j) {
        discBusy = false;
        if (view.name !== 'domain' || view.slug !== slug) { box.remove(); return; }
        if (!j.ok) { box.innerHTML = '<div class="dshmb-tip" style="padding:8px">发现失败：' + esc(j.error || '') + '</div>'; return; }
        box.innerHTML = discoverHtml(j);
      }).catch(function () {
        discBusy = false;
        if (box.parentNode) box.innerHTML = '<div class="dshmb-tip" style="padding:8px">请求失败</div>';
      });
    }

    function discoverHtml(j) {
      var html = '<div class="dshmb-card-top"><span class="dshmb-ctitle">🔍 相关项目 · ' +
        esc((j.domain && j.domain.name) || '') + '</span>' +
        '<button class="dshmb-mini" type="button" data-disc-close="1">收起</button></div>';
      html += '<div class="dshmb-meta">检索词：' + esc((j.queries || []).join(' · ')) + '</div>';
      var repos = j.repos || [];
      if (!repos.length) html += '<div class="dshmb-tip" style="padding:8px">没有搜到相关项目。</div>';
      repos.forEach(function (r) {
        html += '<div class="dshmb-card" style="margin:6px 0">' +
          '<div class="dshmb-card-top"><a class="dshmb-ctitle" href="' + esc(r.url) + '" target="_blank" rel="noopener" style="color:inherit;text-decoration:none">' + esc(r.full_name) + '</a>' +
          '<span class="dshmb-badge">★' + (r.stars || 0) + '</span>' +
          (r.language ? '<span class="dshmb-badge">' + esc(r.language) + '</span>' : '') +
          (r.query ? '<span class="dshmb-badge">via ' + esc(r.query) + '</span>' : '') + '</div>' +
          (r.description ? '<div class="dshmb-content" style="display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden">' + esc(r.description) + '</div>' : '') +
          '</div>';
      });
      if (j.errors && j.errors.length) html += '<div class="dshmb-meta">部分检索词失败：' + esc(j.errors.join('；')) + '</div>';
      return html;
    }

    /* ---- 新建 / 编辑领域 ---- */

    function showDomainForm(existing) {
      var div = document.createElement('div');
      div.className = 'dshmb-form';
      div.innerHTML =
        '<input class="dshmb-f-name" placeholder="领域名称（必填，如 机器人控制 / STM32 / 写作）" value="' + esc(existing ? existing.name : '') + '">' +
        '<textarea class="dshmb-f-desc" placeholder="领域描述（必填）——AI 检索时靠它判断任务是否属于此领域：覆盖什么/典型关键词/不覆盖什么"></textarea>' +
        '<div style="display:flex;gap:8px;align-items:center">' +
        '<button class="dshmb-act dshmb-f-ai" type="button">✨ AI 起草描述</button>' +
        '<button class="dshmb-act primary dshmb-f-ok" type="button">' + (existing ? '保存' : '创建领域') + '</button>' +
        '<button class="dshmb-act dshmb-f-no" type="button">取消</button></div>';
      if (existing) div.querySelector('.dshmb-f-desc').value = existing.desc || '';
      bodyEl.insertBefore(div, bodyEl.firstChild);
      div.querySelector('.dshmb-f-no').onclick = function () { div.remove(); };
      div.querySelector('.dshmb-f-ai').onclick = function () {
        var name = div.querySelector('.dshmb-f-name').value.trim();
        if (!name) { toast('先填领域名称'); return; }
        var btn = div.querySelector('.dshmb-f-ai');
        btn.textContent = '起草中…'; btn.disabled = true;
        post(API + '/domains/draft', { name: name }).then(function (j) {
          btn.textContent = '✨ AI 起草描述'; btn.disabled = false;
          if (j.ok && j.desc) { div.querySelector('.dshmb-f-desc').value = j.desc; toast('已生成，可再修改'); }
          else toast('起草失败：' + (j.error || ''));
        }).catch(function () { btn.textContent = '✨ AI 起草描述'; btn.disabled = false; toast('请求失败'); });
      };
      div.querySelector('.dshmb-f-ok').onclick = function () {
        var name = div.querySelector('.dshmb-f-name').value.trim();
        var desc = div.querySelector('.dshmb-f-desc').value.trim();
        if (!name || !desc) { toast('名称和描述都要填'); return; }
        var p = existing
          ? post(API + '/domains/update', { slug: existing.slug, name: name, desc: desc })
          : post(API + '/domains', { name: name, desc: desc });
        p.then(function (j) {
          if (!j.ok) { toast('失败：' + (j.error || '')); return; }
          div.remove();
          refreshDomains();
          if (!existing && j.domain) { view = { name: 'domain', slug: j.domain.slug }; syncBar(); renderBody(); }
          else renderBody();
          toast(existing ? '领域已更新' : '领域已创建');
        }).catch(function () { toast('请求失败'); });
      };
    }

    function showDomainEdit(slug) {
      var d = domainBySlug(slug);
      if (d) showDomainForm(d);
    }

    /* ---- 手动添加记忆 ---- */

    function showCreateForm() {
      var loc = view.name === 'global' ? { scope: 'global' } : view.name === 'domain' ? { scope: 'domain', domain: view.slug } : null;
      if (!loc) { toast('先打开一个领域或全局库'); return; }
      var div = document.createElement('div');
      div.className = 'dshmb-form';
      var typeVal = 'mistake';
      var priVal = 'normal';
      div.innerHTML =
        '<div class="dshmb-types">' +
        ['mistake', 'fact', 'skill', 'pref'].map(function (t, i) {
          return '<span class="dshmb-tchip' + (i === 0 ? ' on' : '') + '" data-t="' + t + '">' + (TYPE_LABEL[t] || t) + '</span>';
        }).join('') + '</div>' +
        '<div class="dshmb-types" style="margin-top:0"><span style="font-size:11px;align-self:center">优先级</span>' +
        '<span class="dshmb-tchip' + (priVal === 'high' ? ' on' : '') + '" data-pri="high">★高</span>' +
        '<span class="dshmb-tchip on" data-pri="normal">普通</span></div>' +
        '<input class="dshmb-f-title" placeholder="标题（一句话）">' +
        '<textarea class="dshmb-f-content" placeholder="内容（自包含，脱离会话也能看懂）"></textarea>' +
        '<input class="dshmb-f-ev" placeholder="来源/证据（可选）">' +
        '<div style="display:flex;gap:8px"><button class="dshmb-act primary dshmb-f-ok">保存</button>' +
        '<button class="dshmb-act dshmb-f-no">取消</button></div>';
      div.querySelectorAll('.dshmb-tchip').forEach(function (chip) {
        chip.addEventListener('click', function () {
          if (chip.dataset.t) {
            typeVal = chip.dataset.t;
            div.querySelectorAll('[data-t]').forEach(function (c) { c.classList.toggle('on', c === chip); });
          } else if (chip.dataset.pri) {
            priVal = chip.dataset.pri;
            div.querySelectorAll('[data-pri]').forEach(function (c) { c.classList.toggle('on', c === chip); });
          }
        });
      });
      bodyEl.insertBefore(div, bodyEl.firstChild);
      div.querySelector('.dshmb-f-no').onclick = function () { div.remove(); };
      div.querySelector('.dshmb-f-ok').onclick = function () {
        var title = div.querySelector('.dshmb-f-title').value.trim();
        var content = div.querySelector('.dshmb-f-content').value.trim();
        var evidence = div.querySelector('.dshmb-f-ev').value.trim();
        if (!title || !content) { toast('标题和内容都要填'); return; }
        post(API + '/create', { scope: loc.scope, domain: loc.domain, type: typeVal, title: title, content: content, evidence: evidence, priority: priVal })
          .then(function (j) { if (j.ok) { div.remove(); renderBody(); toast('已记下'); } else toast('失败：' + (j.error || '')); })
          .catch(function () { toast('请求失败'); });
      };
    }

    function showCandidateForm(entry) {
      var card = null;
      bodyEl.querySelectorAll('.dshmb-card').forEach(function (c) {
        var b = c.querySelector('[data-op="editcand"][data-id="' + entry.id + '"]');
        if (b) card = c;
      });
      if (!card) return;
      var div = document.createElement('div');
      div.className = 'dshmb-form';
      var typeVal = entry.type || 'mistake';
      var priVal = entry.priority === 'high' ? 'high' : 'normal';
      div.innerHTML =
        '<div class="dshmb-types">' +
        ['mistake', 'fact', 'skill', 'pref'].map(function (t) {
          return '<span class="dshmb-tchip' + (t === typeVal ? ' on' : '') + '" data-t="' + t + '">' + (TYPE_LABEL[t] || t) + '</span>';
        }).join('') + '</div>' +
        '<div class="dshmb-types" style="margin-top:0"><span style="font-size:11px;align-self:center">优先级</span>' +
        '<span class="dshmb-tchip' + (priVal === 'high' ? ' on' : '') + '" data-pri="high">★高</span>' +
        '<span class="dshmb-tchip' + (priVal !== 'high' ? ' on' : '') + '" data-pri="normal">普通</span></div>' +
        '<input class="dshmb-f-title" placeholder="标题（一句话）" value="' + esc(entry.title || '') + '">' +
        '<div class="dshmb-meta" style="margin:0">建议领域（slug，可改；留空=入库时再选）</div>' +
        '<input class="dshmb-f-domain" placeholder="领域 slug（可选）" value="' + esc(entry.domain || '') + '">' +
        '<textarea class="dshmb-f-content" placeholder="内容（自包含，脱离会话也能看懂）">' + esc(entry.content || '') + '</textarea>' +
        '<input class="dshmb-f-ev" placeholder="来源/证据（可选，msg#N 或说明）" value="' + esc(entry.evidence || '') + '">' +
        '<div style="display:flex;gap:8px"><button class="dshmb-act primary dshmb-f-ok">保存修改</button>' +
        '<button class="dshmb-act dshmb-f-no">取消</button></div>';
      div.querySelectorAll('.dshmb-tchip').forEach(function (chip) {
        chip.addEventListener('click', function () {
          if (chip.dataset.t) {
            typeVal = chip.dataset.t;
            div.querySelectorAll('[data-t]').forEach(function (c) { c.classList.toggle('on', c === chip); });
          } else if (chip.dataset.pri) {
            priVal = chip.dataset.pri;
            div.querySelectorAll('[data-pri]').forEach(function (c) { c.classList.toggle('on', c === chip); });
          }
        });
      });
      card.appendChild(div);
      div.querySelector('.dshmb-f-no').onclick = function () { div.remove(); };
      div.querySelector('.dshmb-f-ok').onclick = function () {
        var title = div.querySelector('.dshmb-f-title').value.trim();
        var domain = div.querySelector('.dshmb-f-domain').value.trim();
        var content = div.querySelector('.dshmb-f-content').value.trim();
        var evidence = div.querySelector('.dshmb-f-ev').value.trim();
        if (!title || !content) { toast('标题和内容都要填'); return; }
        post(API + '/candidates/update', { session: view.id, id: entry.id, type: typeVal, title: title, content: content, evidence: evidence, domain: domain, priority: priVal })
          .then(function (j) { if (j.ok) { renderBody(); toast('已更新'); } else toast('失败：' + (j.error || '')); })
          .catch(function () { toast('请求失败'); });
      };
    }

    /* ------------------------------------------------------------ 面板 */

    function ensureRoot() {
      if (rootEl && rootEl.parentNode) return rootEl;
      rootEl = document.createElement('div');
      rootEl.id = 'dshmb-root';
      var mask = document.createElement('div');
      mask.className = 'dshmb-mask';
      mask.addEventListener('click', function () { setOpen(false); });
      rootEl.appendChild(mask);

      panelEl = document.createElement('div');
      panelEl.className = 'dshmb-panel';
      panelEl.addEventListener('click', function (e) { e.stopPropagation(); });

      var head = document.createElement('div');
      head.className = 'dshmb-head';
      head.innerHTML = '<span class="dshmb-title">🧠 记忆库</span>';
      var close = document.createElement('button');
      close.className = 'dshmb-close';
      close.type = 'button';
      close.textContent = '✕';
      close.addEventListener('click', function () { setOpen(false); });
      head.appendChild(close);

      barEl = document.createElement('div');
      barEl.className = 'dshmb-bar';

      bodyEl = document.createElement('div');
      bodyEl.className = 'dshmb-body';
      bodyEl.addEventListener('click', function (e) {
        var pickdom = e.target.closest ? e.target.closest('[data-pickdom]') : null;
        if (pickdom && pickState) {
          var v = pickdom.dataset.pickdom;
          if (v === '__global__') { pickState.scope = 'global'; pickState.domain = ''; }
          else { pickState.scope = 'domain'; pickState.domain = v; }
          bodyEl.querySelectorAll('[data-pickdom]').forEach(function (c) { c.classList.toggle('on', c === pickdom); });
          return;
        }
        var pickpri = e.target.closest ? e.target.closest('[data-pickpri]') : null;
        if (pickpri && pickState) {
          pickState.priority = pickpri.dataset.pickpri === 'high' ? 'high' : 'normal';
          bodyEl.querySelectorAll('[data-pickpri]').forEach(function (c) { c.classList.toggle('on', c === pickpri); });
          return;
        }
        var dclose = e.target.closest ? e.target.closest('[data-disc-close]') : null;
        if (dclose) { var db = dclose.closest('.dshmb-disc'); if (db) db.remove(); return; }
        var op = e.target.closest ? e.target.closest('[data-op]') : null;
        if (op) {
          cardOp(op.dataset.op, op.dataset.id, op);
          return;
        }
        var stab = e.target.closest ? e.target.closest('[data-stab]') : null;
        if (stab) { sessTab = stab.dataset.stab; renderBody(); return; }
        var more = e.target.closest ? e.target.closest('[data-more]') : null;
        if (more) { showAllSessions = !showAllSessions; renderBody(); return; }
        var addd = e.target.closest ? e.target.closest('[data-adddomain]') : null;
        if (addd) { showDomainForm(null); return; }
        var dcard = e.target.closest ? e.target.closest('.dshmb-dcard[data-domain]') : null;
        if (dcard) {
          view = { name: 'domain', slug: dcard.dataset.domain };
          pickState = null;
          syncBar(); renderBody();
          return;
        }
        var scard = e.target.closest ? e.target.closest('.dshmb-scard') : null;
        if (scard) {
          view = scard.dataset.g ? { name: 'global' } : { name: 'session', id: scard.dataset.sid };
          if (view.name === 'session') sessTab = 'mem';
          pickState = null;
          syncBar(); renderBody();
        }
      });

      panelEl.appendChild(head);
      panelEl.appendChild(barEl);
      panelEl.appendChild(bodyEl);
      rootEl.appendChild(panelEl);
      document.body.appendChild(rootEl);
      return rootEl;
    }

    function setOpen(v) {
      openFlag = !!v;
      ensureStyle();
      if (openFlag) {
        ensureRoot();
        rootEl.classList.add('dshmb-on');
        view = { name: 'wall' };
        sessTab = 'mem';
        query = '';
        showAllSessions = false;
        warmTries = 0;
        pickState = null;
        syncBar();
        refreshDomains();
        refreshSessions();
        if (reviewJob) pollReview(reviewJob);   // 关面板期间轮询被停，重开要恢复，否则按钮永远卡「整理中」
      } else if (rootEl) {
        rootEl.classList.remove('dshmb-on');
        clearTimeout(reviewTimer);
      }
    }

    var subs = new Set();
    function useOpen() {
      var st = React.useState(openFlag);
      React.useEffect(function () {
        subs.add(st[1]);
        st[1](openFlag);
        return function () { subs.delete(st[1]); };
      }, []);
      return st[0];
    }

    function Trigger() {
      var open = useOpen();
      return h('button', {
        className: 'dshmb-btn', type: 'button', title: '记忆库：领域知识库，人审策展',
        onClick: function (e) { e.preventDefault(); setOpen(!open); },
      }, '🧠 记忆库');
    }

    function apply(ctx) {
      ensureStyle();
      var mounts = [
        { name: 'conversation.composer.dock', id: 'dshmb-dock', order: 4 },
        { name: 'sidebar.footer.action', id: 'dshmb-foot', order: 4 },
      ];
      mounts.forEach(function (m) {
        try {
          ctx.slots.inject(m.name, function () {
            try { ctx.slots.register({ name: m.name, id: m.id, order: m.order }, function () { return h(Trigger, {}); }); }
            catch (e) { /* 插槽不存在就跳过 */ }
          });
        } catch (e) { /* 同上 */ }
      });
    }

    module.exports = { inject: inject, apply: apply };
    return module.exports;
  },
});
