/**
 * dsh-memory-book 客户端半边：会话内「记忆库」面板。
 *
 * 挂载点：conversation.composer.dock（输入框上方）+ sidebar.footer.action。
 * 视图结构：
 *   sessions  会话卡片墙（顶部搜索框只过滤卡片；全局记忆库卡片置顶）
 *   session   点卡片进入的会话专属记忆库（记忆条目 / 待审草稿 两个子页签）
 *   global    全局记忆库
 * 纪律：fail-open；浮层挂 document.body；主题变量着色；AI 只在点「整理记忆」时运行。
 */
window.__ModuleLoader__.load({
  id: '@local/dsh-memory-book',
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
      "width:min(760px,94vw);max-height:82vh;display:flex;flex-direction:column;box-sizing:border-box;",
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
      ".dshmb-card-top{display:flex;align-items:center;gap:8px;margin-bottom:4px}",
      ".dshmb-badge{font-size:10px;border-radius:4px;padding:1px 6px;background:var(--dsw-alias-interactive-bg-hover,rgba(0,0,0,.06));color:var(--dsw-alias-label-secondary,#3d5470);white-space:nowrap}",
      ".dshmb-badge.g{background:rgba(47,111,237,.12);color:#2f6fed}",
      ".dshmb-badge.m{background:rgba(214,69,69,.12);color:#d64545}",
      ".dshmb-badge.d{background:rgba(20,140,90,.12);color:#1a8a5c}",
      ".dshmb-ctitle{font-weight:600;font-size:13px;flex:1;word-break:break-word}",
      ".dshmb-content{font-size:12px;line-height:1.65;white-space:pre-wrap;word-break:break-word;color:var(--dsw-alias-label-primary,#16283c)}",
      ".dshmb-meta{font-size:11px;color:var(--dsw-alias-label-tertiary,#5b7288);margin-top:5px;word-break:break-all}",
      ".dshmb-ops{display:flex;gap:6px;margin-top:6px;flex-wrap:wrap}",
      ".dshmb-mini{cursor:pointer;border:1px solid var(--dsw-alias-border-l2,rgba(0,0,0,.14));border-radius:5px;",
      "background:transparent;color:var(--dsw-alias-label-secondary,#3d5470);font-size:11px;padding:1px 8px}",
      ".dshmb-mini:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(0,0,0,.06))}",
      ".dshmb-form{display:flex;flex-direction:column;gap:6px;margin:10px 0;padding:10px;border:1px dashed var(--dsw-alias-border-l2,rgba(0,0,0,.18));border-radius:8px}",
      ".dshmb-form input,.dshmb-form textarea{border:1px solid var(--dsw-alias-border-l2,rgba(0,0,0,.14));border-radius:6px;",
      "background:transparent;color:inherit;font-size:12px;padding:5px 7px;font-family:inherit}",
      ".dshmb-form textarea{min-height:64px;resize:vertical}",
      ".dshmb-types{display:flex;gap:4px;margin-bottom:2px;flex-wrap:wrap}",
      ".dshmb-tchip{border:1px solid var(--dsw-alias-border-l2,rgba(0,0,0,.14));border-radius:999px;",
      "padding:1px 10px;font-size:12px;cursor:pointer;background:transparent;color:inherit}",
      ".dshmb-tchip.on{background:var(--dsw-alias-interactive-bg-hover,rgba(0,0,0,.1));font-weight:600}",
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
    var view = { name: 'sessions' };        // sessions | session{id} | global
    var sessTab = 'mem';                    // session 视图内：mem | cand
    var query = '';
    var sessions = [];
    var reviewJob = null, reviewTimer = null, reviewSessionId = null;
    var showAll = false, warmTries = 0;
    var candCache = {};   // 草稿 id → 条目（编辑表单取数用）

    function api(path, opts) {
      return fetch(API + path, opts).then(function (r) { return r.json(); });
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

    /* ------------------------------------------------------------ 工具栏（barEl） */

    function syncBar() {
      barEl.innerHTML = '';
      if (view.name === 'sessions') {
        var inp = document.createElement('input');
        inp.className = 'dshmb-search';
        inp.placeholder = '搜索会话…（按标题过滤下方卡片）';
        inp.value = query;
        inp.addEventListener('input', function () { query = inp.value; renderBody(); });
        barEl.appendChild(inp);
        var cnt = document.createElement('span');
        cnt.className = 'dshmb-count';
        cnt.textContent = sessions.length + ' 个会话';
        barEl.appendChild(cnt);
        return;
      }
      var back = document.createElement('button');
      back.className = 'dshmb-act';
      back.type = 'button';
      back.textContent = '← 会话列表';
      back.addEventListener('click', function () { view = { name: 'sessions' }; syncBar(); renderBody(); });
      barEl.appendChild(back);

      var ttl = document.createElement('span');
      ttl.className = 'dshmb-vtitle';
      ttl.textContent = view.name === 'global' ? '🌐 全局记忆库' : sessionTitle(view.id);
      if (view.name === 'session') ttl.title = view.id;
      barEl.appendChild(ttl);

      if (view.name === 'session') {
        var bRev = document.createElement('button');
        bRev.className = 'dshmb-act primary';
        bRev.type = 'button';
        bRev.textContent = '✨ 整理记忆';
        bRev.title = 'AI 回顾这个会话的轨迹，起草记忆卡到待审区（人审后才入库）';
        bRev.addEventListener('click', function () { startReview(view.id); });
        barEl.appendChild(bRev);
      }
      var bAdd = document.createElement('button');
      bAdd.className = 'dshmb-act';
      bAdd.type = 'button';
      bAdd.textContent = '＋ 添加';
      bAdd.addEventListener('click', showCreateForm);
      barEl.appendChild(bAdd);
    }

    /* ------------------------------------------------------------ 渲染 */

    function renderBody() {
      bodyEl.innerHTML = '';
      if (view.name === 'sessions') { renderSessions(); return; }
      if (view.name === 'global') { renderMemories('global', ''); return; }
      renderSessionView();
    }

    function renderSessions() {
      var q = query.trim().toLowerCase();
      var items = sessions.filter(function (s) {
        return !q || (s.title || '').toLowerCase().indexOf(q) >= 0 || s.id.toLowerCase().indexOf(q) >= 0;
      });
      var CAP = 15;
      var shown = showAll ? items : items.slice(0, CAP);
      var html = '<div class="dshmb-scards">';
      html += '<div class="dshmb-scard gcard" data-g="1">' +
        '<div class="dshmb-scard-top"><span class="dshmb-sctitle">🌐 全局记忆库</span><span class="dshmb-badge g">GLOBAL</span></div>' +
        '<div class="dshmb-scmeta">跨会话通用的策展记忆——会话条目里点「升级全局」进入</div></div>';
      if (!sessions.length) {
        html += '<div class="dshmb-tip" style="padding:6px 4px">正在加载会话列表…</div>';
      } else if (!items.length) {
        html += '<div class="dshmb-tip" style="padding:6px 4px">没有匹配「' + esc(query) + '」的会话。</div>';
      }
      shown.forEach(function (s) {
        var d = s.mtime ? new Date(s.mtime).toLocaleDateString() : '';
        var meta = [d, (s.msgs ? s.msgs + ' 条消息' : ''), s.cwd ? String(s.cwd).split(/[\\/]/).pop() : '']
          .filter(Boolean).join(' · ');
        html += '<div class="dshmb-scard" data-sid="' + esc(s.id) + '">' +
          '<div class="dshmb-scard-top"><span class="dshmb-sctitle">' + esc(s.title || s.id.slice(0, 8)) + '</span>' +
          '<button class="dshmb-mini" type="button" data-op="review" data-sid="' + esc(s.id) + '">✨ 整理</button></div>' +
          '<div class="dshmb-scmeta">' + esc(meta) + '</div></div>';
      });
      if (items.length > CAP) {
        html += '<div style="text-align:right;padding:2px 4px 6px"><button class="dshmb-mini" type="button" data-more="1">' +
          (showAll ? '收起' : ('显示全部 ' + items.length + ' 个会话')) + '</button></div>';
      }
      html += '</div>';
      bodyEl.innerHTML = html;
    }

    function renderSessionView() {
      var tabs = '<div class="dshmb-tabs" style="margin:0 0 4px">' +
        '<span class="dshmb-tab' + (sessTab === 'mem' ? ' on' : '') + '" data-stab="mem">记忆条目</span>' +
        '<span class="dshmb-tab' + (sessTab === 'cand' ? ' on' : '') + '" data-stab="cand">待审草稿</span></div>';
      if (sessTab === 'cand') {
        bodyEl.innerHTML = tabs;
        renderCandidatesInto(bodyEl);
        return;
      }
      bodyEl.innerHTML = tabs + '<div class="dshmb-tip">加载中…</div>';
      api(API + '/memories?scope=session&session=' + encodeURIComponent(view.id) + '&archived=1').then(function (j) {
        var tip = bodyEl.querySelector('.dshmb-tip');
        var box = document.createElement('div');
        if (!j.ok) { box.innerHTML = '<div class="dshmb-tip">加载失败：' + esc(j.error || '') + '</div>'; }
        else {
          var entries = j.entries || [];
          box.innerHTML = entries.length ? entries.map(function (e) { return cardHtml(e, 'session'); }).join('')
            : '<div class="dshmb-tip">这个会话还没有记忆。点上方「整理记忆」让 AI 回顾起草，或「＋添加」手动记。</div>';
        }
        if (tip) tip.replaceWith(box); else bodyEl.appendChild(box);
      }).catch(function () {
        var tip = bodyEl.querySelector('.dshmb-tip');
        if (tip) tip.textContent = '无法连接插件后端——确认 dsh-memory-book 已启用。';
      });
    }

    function renderCandidatesInto(container) {
      candCache = {};
      container.innerHTML += '<div class="dshmb-tip">加载中…</div>';
      var tip = container.querySelector('.dshmb-tip');
      api(API + '/candidates?session=' + encodeURIComponent(view.id)).then(function (j) {
        var box = document.createElement('div');
        var entries = (j && j.entries) || [];
        entries.forEach(function (e) { candCache[e.id] = e; });
        box.innerHTML = entries.length ? entries.map(function (e) {
          return '<div class="dshmb-card">' +
            '<div class="dshmb-card-top"><span class="dshmb-badge' + (e.type === 'mistake' ? ' m' : '') + '">' + (TYPE_LABEL[e.type] || e.type) + '·草稿</span>' +
            (e.domain ? '<span class="dshmb-badge d">' + esc(e.domain) + '</span>' : '') +
            '<span class="dshmb-ctitle">' + esc(e.title) + '</span></div>' +
            '<div class="dshmb-content">' + esc(e.content) + '</div>' +
            (e.evidence ? '<div class="dshmb-meta">来源: ' + esc(e.evidence) + '</div>' : '') +
            '<div class="dshmb-ops">' +
            '<button class="dshmb-mini" data-op="editcand" data-id="' + esc(e.id) + '">✎ 编辑</button>' +
            '<button class="dshmb-mini" data-op="accept" data-id="' + esc(e.id) + '">✓ 入库</button>' +
            '<button class="dshmb-mini" data-op="reject" data-id="' + esc(e.id) + '">✗ 丢弃</button></div></div>';
        }).join('') : '<div class="dshmb-tip">没有待审草稿。点「整理记忆」让 AI 回顾这个会话。</div>';
        if (tip) tip.replaceWith(box); else container.appendChild(box);
      }).catch(function () { if (tip) tip.textContent = '无法连接插件后端。'; });
    }

    function renderMemories(scope, sess) {
      bodyEl.innerHTML = '<div class="dshmb-tip">加载中…</div>';
      var url = API + '/memories?scope=' + scope + (sess ? '&session=' + encodeURIComponent(sess) : '') + '&archived=1';
      api(url).then(function (j) {
        if (!j.ok) { bodyEl.innerHTML = '<div class="dshmb-tip">加载失败：' + esc(j.error || '') + '</div>'; return; }
        var entries = j.entries || [];
        bodyEl.innerHTML = entries.length ? entries.map(function (e) { return cardHtml(e, scope); }).join('')
          : '<div class="dshmb-tip">' + (scope === 'global'
            ? '全局记忆库是空的——会话记忆里值得跨会话通用的条目，点「升级全局」进来。'
            : '还没有记忆。') + '</div>';
      }).catch(function () { bodyEl.innerHTML = '<div class="dshmb-tip">无法连接插件后端——确认 dsh-memory-book 已启用。</div>'; });
    }

    function cardHtml(e, scope) {
      var badge = '<span class="dshmb-badge' + (scope === 'global' ? ' g' : '') + '">' + (TYPE_LABEL[e.type] || e.type) + '</span>';
      if (e.domain) badge += '<span class="dshmb-badge d">' + esc(e.domain) + '</span>';
      if (scope === 'global') badge += '<span class="dshmb-badge g">全局</span>';
      if (e.status === 'archived') badge += '<span class="dshmb-badge">已归档</span>';
      var ops = '';
      if (scope === 'session' && e.status !== 'archived') {
        ops += '<button class="dshmb-mini" data-op="promote" data-id="' + esc(e.id) + '">升级全局</button>';
      }
      ops += '<button class="dshmb-mini" data-op="' + (e.status === 'archived' ? 'unarchive' : 'archive') + '" data-id="' + esc(e.id) + '">' + (e.status === 'archived' ? '恢复' : '归档') + '</button>';
      ops += '<button class="dshmb-mini" data-op="del" data-id="' + esc(e.id) + '">删除</button>';
      return '<div class="dshmb-card' + (e.status === 'archived' ? ' arch' : '') + '">' +
        '<div class="dshmb-card-top">' + badge + '<span class="dshmb-ctitle">' + esc(e.title) + '</span></div>' +
        '<div class="dshmb-content">' + esc(e.content) + '</div>' +
        (e.evidence ? '<div class="dshmb-meta">来源: ' + esc(e.evidence) + '</div>' : '') +
        '<div class="dshmb-meta">' + esc((e.created_at || '').slice(0, 19).replace('T', ' ')) +
        (e.source ? ' · ' + esc(e.source) : '') + (e.promoted_from ? ' · 升自 ' + esc(String(e.promoted_from).slice(0, 30)) : '') + '</div>' +
        '<div class="dshmb-ops">' + ops + '</div></div>';
    }

    /* ------------------------------------------------------------ 动作 */

    function refreshSessions() {
      api(API + '/sessions').then(function (j) {
        if (!j || !j.ok) {
          toast('会话列表加载失败：' + ((j && j.error) || ''));
          if (view.name === 'sessions') bodyEl.innerHTML = '<div class="dshmb-tip">会话列表加载失败：' + esc((j && j.error) || '接口无响应') + '</div>';
          return;
        }
        sessions = j.sessions || [];
        syncBar();
        renderBody();
        // 后台还在预热标题时，隔几秒再拉一次让标题渐进出现（最多 8 次）
        if ((j.pending || 0) > 0 && warmTries < 8 && view.name === 'sessions') {
          warmTries++;
          setTimeout(refreshSessions, 6000);
        } else {
          warmTries = 0;
        }
      }).catch(function () {
        toast('无法连接插件后端——确认 dsh-memory-book 已启用。');
        if (view.name === 'sessions') bodyEl.innerHTML = '<div class="dshmb-tip">无法连接插件后端（/memory/api 无响应）。确认 dsh-memory-book 已启用并重启 DSH。</div>';
      });
    }

    function startReview(sid) {
      if (!sid) { toast('先选择会话'); return; }
      if (reviewJob) { toast('整理进行中…'); return; }
      post(API + '/review', { session: sid }).then(function (j) {
        if (!j.ok) { toast('启动失败：' + (j.error || '')); return; }
        reviewJob = j.job;
        reviewSessionId = sid;
        toast('AI 正在回顾会话…（可能 1-2 分钟）');
        pollReview(j.job);
      }).catch(function () { toast('请求失败'); });
    }

    function pollReview(job) {
      clearTimeout(reviewTimer);
      api(API + '/review/status?job=' + encodeURIComponent(job)).then(function (j) {
        if (!j || !j.ok) { reviewJob = null; return; }
        if (j.state === 'running') { reviewTimer = setTimeout(function () { pollReview(job); }, 2000); return; }
        var sid = reviewSessionId;
        reviewJob = null; reviewSessionId = null;
        if (j.state === 'done') {
          toast(j.drafts > 0 ? ('整理完成：' + j.drafts + ' 条草稿待审') : '这次没有值得记的内容');
          if (view.name === 'session' && view.id === sid) { sessTab = 'cand'; renderBody(); }
        } else {
          toast('整理失败：' + (j.error || ''));
        }
      }).catch(function () { reviewJob = null; reviewSessionId = null; });
    }

    function cardOp(op, id) {
      var isGlobal = view.name === 'global';
      var sess = view.name === 'session' ? view.id : '';
      var calls = {
        promote: post(API + '/promote', { session: sess, id: id }),
        archive: post(API + '/archive', { scope: isGlobal ? 'global' : 'session', session: sess, id: id, archived: true }),
        unarchive: post(API + '/archive', { scope: isGlobal ? 'global' : 'session', session: sess, id: id, archived: false }),
        del: post(API + '/delete', { scope: isGlobal ? 'global' : 'session', session: sess, id: id }),
        accept: post(API + '/candidates/accept', { session: sess, id: id }),
        reject: post(API + '/candidates/reject', { session: sess, id: id }),
      };
      var p = calls[op];
      if (!p) return;
      p.then(function (j) {
        if (!j.ok) { toast('操作失败：' + (j.error || '')); return; }
        renderBody();
      }).catch(function () { toast('请求失败'); });
    }

    function showCreateForm() {
      var isGlobal = view.name === 'global';
      var sess = view.name === 'session' ? view.id : '';
      if (!isGlobal && !sess) { toast('先打开一个会话'); return; }
      var div = document.createElement('div');
      div.className = 'dshmb-form';
      var typeVal = 'mistake';
      div.innerHTML =
        '<div class="dshmb-types">' +
        ['mistake', 'fact', 'skill', 'pref'].map(function (t, i) {
          return '<span class="dshmb-tchip' + (i === 0 ? ' on' : '') + '" data-t="' + t + '">' + (TYPE_LABEL[t] || t) + '</span>';
        }).join('') + '</div>' +
        '<input class="dshmb-f-title" placeholder="标题（一句话）">' +
        '<input class="dshmb-f-domain" placeholder="领域标签（可选，如 robotics/stm32；留空=通用）">' +
        '<textarea class="dshmb-f-content" placeholder="内容（自包含，脱离会话也能看懂）"></textarea>' +
        '<div style="display:flex;gap:8px"><button class="dshmb-act primary dshmb-f-ok">保存</button>' +
        '<button class="dshmb-act dshmb-f-no">取消</button></div>';
      div.querySelectorAll('.dshmb-tchip').forEach(function (chip) {
        chip.addEventListener('click', function () {
          typeVal = chip.dataset.t;
          div.querySelectorAll('.dshmb-tchip').forEach(function (c) { c.classList.toggle('on', c === chip); });
        });
      });
      bodyEl.insertBefore(div, bodyEl.firstChild);
      div.querySelector('.dshmb-f-no').onclick = function () { div.remove(); };
      div.querySelector('.dshmb-f-ok').onclick = function () {
        var title = div.querySelector('.dshmb-f-title').value.trim();
        var domain = div.querySelector('.dshmb-f-domain').value.trim();
        var content = div.querySelector('.dshmb-f-content').value.trim();
        if (!title || !content) { toast('标题和内容都要填'); return; }
        post(API + '/create', { scope: isGlobal ? 'global' : 'session', session: sess, type: typeVal, title: title, content: content, domain: domain })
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
      div.innerHTML =
        '<div class="dshmb-types">' +
        ['mistake', 'fact', 'skill', 'pref'].map(function (t) {
          return '<span class="dshmb-tchip' + (t === typeVal ? ' on' : '') + '" data-t="' + t + '">' + (TYPE_LABEL[t] || t) + '</span>';
        }).join('') + '</div>' +
        '<input class="dshmb-f-title" placeholder="标题（一句话）" value="' + esc(entry.title || '') + '">' +
        '<input class="dshmb-f-domain" placeholder="领域标签（可选，留空=通用）" value="' + esc(entry.domain || '') + '">' +
        '<textarea class="dshmb-f-content" placeholder="内容（自包含，脱离会话也能看懂）">' + esc(entry.content || '') + '</textarea>' +
        '<input class="dshmb-f-ev" placeholder="来源/证据（可选，msg#N 或说明）" value="' + esc(entry.evidence || '') + '">' +
        '<div style="display:flex;gap:8px"><button class="dshmb-act primary dshmb-f-ok">保存修改</button>' +
        '<button class="dshmb-act dshmb-f-no">取消</button></div>';
      div.querySelectorAll('.dshmb-tchip').forEach(function (chip) {
        chip.addEventListener('click', function () {
          typeVal = chip.dataset.t;
          div.querySelectorAll('.dshmb-tchip').forEach(function (c) { c.classList.toggle('on', c === chip); });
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
        post(API + '/candidates/update', { session: view.id, id: entry.id, type: typeVal, title: title, content: content, evidence: evidence, domain: domain })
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
        var op = e.target.closest ? e.target.closest('[data-op]') : null;
        if (op) {
          if (op.dataset.op === 'review') { startReview(op.dataset.sid); return; }
          if (op.dataset.op === 'editcand') {
            var ce = candCache[op.dataset.id];
            if (ce) showCandidateForm(ce);
            return;
          }
          cardOp(op.dataset.op, op.dataset.id);
          return;
        }
        var stab = e.target.closest ? e.target.closest('[data-stab]') : null;
        if (stab) { sessTab = stab.dataset.stab; renderBody(); return; }
        var more = e.target.closest ? e.target.closest('[data-more]') : null;
        if (more) { showAll = !showAll; renderBody(); return; }
        var scard = e.target.closest ? e.target.closest('.dshmb-scard') : null;
        if (scard) {
          view = scard.dataset.g ? { name: 'global' } : { name: 'session', id: scard.dataset.sid };
          if (view.name === 'session') sessTab = 'mem';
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
        view = { name: 'sessions' };
        sessTab = 'mem';
        query = '';
        showAll = false;
        warmTries = 0;
        syncBar();
        refreshSessions();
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
        className: 'dshmb-btn', type: 'button', title: '记忆库：会话教训/事实/技能，人审策展',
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
