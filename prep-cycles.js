/* Preparation cycles. Load right after supabase-js. No data is moved or deleted:
   each preparation is a time window over the existing tables. */
(function () {
  if (/[?&]demo=1/.test(location.search)) return;
  var proto = Storage.prototype, get = proto.getItem, set = proto.setItem, del = proto.removeItem;
  var read = function (k) { try { return JSON.parse(get.call(localStorage, k)); } catch (e) { return null; } };
  var list = read('sc_prep_list') || [], viewId = read('sc_prep_view');
  var current = list.filter(function (c) { return !c.ended_at; })[0] || null;
  var ctx = list.filter(function (c) { return c.id === viewId; })[0] || current;
  var archived = !!(ctx && ctx.ended_at);

  // table -> [timestamp column, type]
  var SCOPE = { sessions: ['created_at', 'ms'], sectional_attempts: ['logged_at'], error_analyses: ['created_at'],
    mock_scores: ['test_date', 'day'], quant_attempts: ['logged_at'], rc_attempts: ['logged_at'],
    cr_attempts: ['logged_at'], di_attempts: ['logged_at'] };
  var KEYS = /^(gmat_(exam_date|target_score|completed_topics|mock_scores)|sc_(shields_v1|celebrated_milestones|cr_milestones|today3_v1|timer_logdate|wins_v1|err_srs_v1|wrapped_seen)|perfos_timer)$/;
  function key(k) { return ctx && ctx.started_at && KEYS.test(k) ? k + '::' + ctx.id : k; }
  proto.getItem = function (k) { return get.call(this, key(k)); };
  proto.setItem = function (k, v) { return set.call(this, key(k), v); };
  proto.removeItem = function (k) { return del.call(this, key(k)); };
  if (archived) {
    if (ctx.exam_date) localStorage.setItem('gmat_exam_date', ctx.exam_date);
    if (ctx.target_score) localStorage.setItem('gmat_target_score', ctx.target_score);
  }

  function midnight(v) { var d = v ? new Date(v) : new Date(); d.setHours(0, 0, 0, 0); return d; }
  function bound(iso, type) {
    var d = new Date(iso);
    if (type === 'ms') return d.getTime();
    if (type === 'day') return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
    return d.toISOString();
  }
  function fake(result) {
    var q = { then: function (a, b) { return Promise.resolve(result).then(a, b); }, catch: function () { return q; } };
    ['select', 'eq', 'in', 'order', 'limit', 'single', 'maybeSingle'].forEach(function (m) { q[m] = function () { return q; }; });
    return q;
  }

  var db, rawFrom, create = window.supabase.createClient;
  window.supabase.createClient = function () {
    db = create.apply(this, arguments);
    rawFrom = db.from.bind(db);
    db.from = function (table) {
      var qb = rawFrom(table), s = SCOPE[table];
      if (table === 'user_settings' && archived) {
        qb.select = function () { return fake({ data: { exam_date: ctx.exam_date, target_score: ctx.target_score }, error: null }); };
        qb.upsert = function () { return fake({ data: null, error: null }); };
      }
      if (!s || !ctx) return qb;
      var select = qb.select.bind(qb);
      qb.select = function () {
        var f = select.apply(null, arguments);
        if (ctx.started_at) f = f.gte(s[0], bound(ctx.started_at, s[1]));
        if (ctx.ended_at) f = f.lt(s[0], bound(ctx.ended_at, s[1]));
        return f;
      };
      if (archived) ['insert', 'update', 'upsert', 'delete'].forEach(function (m) {
        qb[m] = function () { return fake({ data: null, error: { message: 'This preparation is archived and read-only.' } }); };
      });
      return qb;
    };
    var rpc = db.rpc.bind(db);
    db.rpc = function (n) { return archived && /^upsert_/.test(n) ? fake({ data: null, error: null }) : rpc.apply(null, arguments); };
    sync();
    return db;
  };

  function sync() {
    db.auth.getSession().then(function (r) {
      if (!r.data.session) return;
      rawFrom('prep_cycles').select('id,name,started_at,ended_at,exam_date,target_score').order('ended_at', { ascending: false }).then(function (res) {
        if (res.error) return console.warn('prep_cycles:', res.error.message);
        var fresh = JSON.stringify(res.data);
        if (fresh === JSON.stringify(list)) return;
        set.call(localStorage, 'sc_prep_list', fresh);
        location.reload();
      });
    });
  }
  function view(id) { set.call(localStorage, 'sc_prep_view', JSON.stringify(id)); location.reload(); }

  function startNew(name) {
    var exam = localStorage.getItem('gmat_exam_date') || null;
    var target = parseInt(localStorage.getItem('gmat_target_score'), 10) || null;
    return db.rpc('start_new_prep', { p_name: name, p_exam: exam, p_target: target }).then(function (r) {
      if (r.error) return alert('Could not start a new preparation: ' + r.error.message);
      view(null);
    });
  }

  function el(tag, css, text) { var e = document.createElement(tag); e.style.cssText = css || ''; if (text) e.textContent = text; return e; }
  var BTN = 'font:600 12.5px inherit;padding:8px 13px;border-radius:9px;border:1px solid rgba(255,255,255,.14);background:#1a2030;color:#f5f7fa;cursor:pointer';

  function open() {
    var d = el('dialog', 'margin:auto;width:min(440px,92vw);padding:22px;border-radius:16px;border:1px solid rgba(135,141,255,.3);background:#151a26;color:#f5f7fa;font-family:"Hanken Grotesk",sans-serif');
    d.appendChild(el('h2', 'font:600 20px Fraunces,serif;margin-bottom:12px', 'Your preparations'));
    var rows = list.length ? list : [{ id: null, name: 'Preparation 1' }];
    rows.forEach(function (c) {
      var row = el('div', 'display:flex;justify-content:space-between;align-items:center;gap:10px;padding:10px 0;border-top:1px solid rgba(255,255,255,.07)');
      var day = function (v) { return new Date(v).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }); };
      row.appendChild(el('div', 'font-size:13px', c.name + (c.ended_at ? ', ended ' + day(c.ended_at) : ' (current)')));
      var on = ctx ? ctx.id === c.id : true;
      var b = el('button', BTN, on ? 'Viewing' : 'Open');
      b.disabled = on;
      b.onclick = function () { view(c.ended_at ? c.id : null); };
      row.appendChild(b); d.appendChild(row);
    });
    var foot = el('div', 'display:flex;gap:8px;justify-content:flex-end;margin-top:16px;flex-wrap:wrap');
    var close = el('button', BTN, 'Close'); close.onclick = function () { d.close(); d.remove(); };
    foot.appendChild(close);
    if (!archived) {
      var go = el('button', BTN + ';background:#878dff;color:#0f1118', 'Start new preparation');
      go.onclick = function () {
        var name = prompt('Name it. Your current dashboard is archived and the new one starts from zero. Stop any running timer first.', 'Preparation ' + (rows.length + 1));
        if (name && name.trim()) { go.disabled = true; startNew(name.trim()).then(function () { go.disabled = false; }); }
      };
      foot.appendChild(go);
    }
    d.appendChild(foot); document.body.appendChild(d); d.showModal();
  }

  document.addEventListener('DOMContentLoaded', function () {
    [['.sidebar .sb-section', ''], ['#mob-drawer .sb-section', 'mob']].forEach(function (s) {
      var nav = document.querySelector(s[0]); if (!nav) return;
      var item = el('div', '', ' Preparations'); item.className = 'sb-item';
      item.prepend(el('i')); item.firstChild.className = 'ti ti-archive';
      item.onclick = function () { if (s[1] && window.closeMobDrawer) closeMobDrawer(); open(); };
      nav.appendChild(item);
    });
    if (archived) {
      var bar = el('div', 'position:fixed;left:50%;bottom:14px;transform:translateX(-50%);z-index:9000;display:flex;gap:12px;align-items:center;padding:8px 8px 8px 16px;border-radius:14px;background:#151a26;border:1px solid #f0bd6a;color:#f0bd6a;font-size:12.5px;white-space:nowrap', 'Archived: ' + ctx.name + ' (read-only)');
      var back = el('button', BTN, 'Back to current'); back.onclick = function () { view(null); };
      bar.appendChild(back); document.body.appendChild(bar);
    }
    var label = document.getElementById('prep-start-label');
    if (label) label.textContent = SC_PREP.startDate().toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
  });

  window.SC_PREP = {
    open: open,
    today: function () { return midnight(archived ? ctx.ended_at : null); },
    startDate: function () { return ctx && ctx.started_at ? midnight(ctx.started_at) : new Date(2026, 3, 25); }
  };
})();
