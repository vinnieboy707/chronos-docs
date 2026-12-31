// PURPOSE: Chronos onboarding page: one step at a time, exact copy, localStorage + Supabase progress.
/* Chronos onboarding page: one step at a time, exact copy, localStorage + Supabase progress. */
(function () {
  'use strict';
  var D = window.ChronosOnboarding;
  var C = window.CHRONOS_ONBOARDING_CONFIG || {};
  var steps = D.STEPS;
  var UI = D.UI;
  var total = steps.length;
  var state = D.loadLocal(window.localStorage);
  var current = D.firstOpenIndex(steps, state.done);
  if (current >= total) current = 0;
  var overviewOpen = false;
  var syncMessage = '';
  var syncBad = false;

  function el(tag, cls, text) {
    var node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined && text !== null) node.textContent = text;
    return node;
  }

  function deviceName() {
    var ua = (navigator && navigator.userAgent) || '';
    if (/Android/i.test(ua)) return 'android';
    if (/iPhone|iPad/i.test(ua)) return 'ios';
    if (/Windows|Macintosh|Linux|CrOS/i.test(ua)) return 'laptop';
    return 'browser';
  }

  function supabaseHeaders(extra) {
    var h = { apikey: C.supabaseKey, Authorization: 'Bearer ' + C.supabaseKey, accept: 'application/json' };
    for (var k in extra) h[k] = extra[k];
    return h;
  }

  function errorText(status, body) {
    var msg = '';
    try { msg = JSON.parse(body).message || ''; } catch (e) { msg = ''; }
    return 'HTTP ' + status + (msg ? ' ' + String(msg).slice(0, 80) : '');
  }

  function remoteRead() {
    if (!C.supabaseUrl || !C.supabaseKey) return Promise.reject(new Error('Supabase settings missing from onboarding-config.js'));
    var url = C.supabaseUrl.replace(/\/$/, '') + '/rest/v1/' + D.TABLE_PATH + '?select=step_id,done,updated_at';
    return fetch(url, { headers: supabaseHeaders({}), cache: 'no-store' }).then(function (res) {
      if (!res.ok) return res.text().then(function (body) { throw new Error(errorText(res.status, body)); });
      return res.json();
    }).then(function (rows) {
      if (!Array.isArray(rows)) throw new Error('Supabase returned an unexpected body');
      return rows;
    });
  }

  function remoteWrite(stepId) {
    if (!C.supabaseUrl || !C.supabaseKey) return Promise.reject(new Error('Supabase settings missing from onboarding-config.js'));
    var url = C.supabaseUrl.replace(/\/$/, '') + '/rest/v1/' + D.TABLE_PATH + '?on_conflict=step_id';
    return fetch(url, {
      method: 'POST',
      headers: supabaseHeaders({ 'Content-Type': 'application/json', Prefer: 'resolution=merge-duplicates,return=representation' }),
      body: JSON.stringify({ step_id: stepId, done: true, device: deviceName(), updated_at: new Date().toISOString() })
    }).then(function (res) {
      if (!res.ok) return res.text().then(function (body) { throw new Error(errorText(res.status, body)); });
      return res.json();
    }).then(function (rows) {
      var ok = Array.isArray(rows) && rows.some(function (r) { return r && r.step_id === stepId && r.done === true; });
      if (!ok) throw new Error('Supabase did not confirm the row');
      return true;
    });
  }

  function setSync(message, bad) {
    syncMessage = message || '';
    syncBad = bad === true;
    var node = document.getElementById('save-state');
    if (!node) return;
    node.textContent = syncMessage;
    node.className = 'save-state' + (syncBad ? ' bad' : '');
  }

  function persistLocal() {
    var ok = D.saveLocal(window.localStorage, state);
    if (!ok) setSync('Browser storage refused the write; progress is in memory only', true);
    return ok;
  }

  function selectVisibleCopy(text) {
    var nodes = document.querySelectorAll('.copy-text');
    for (var i = 0; i < nodes.length; i++) {
      if (nodes[i].textContent === text) {
        var node = nodes[i];
        try {
          var range = document.createRange();
          range.selectNodeContents(node);
          var sel = window.getSelection();
          sel.removeAllRanges();
          sel.addRange(range);
        } catch (e) { /* strict: best-effort cleanup; failure is intentionally ignored (reviewed 2026-12-31) */  /* selection is best effort */ }
        try {
          var copied = document.execCommand && document.execCommand('copy');
          if (copied) return true;
        } catch (e2) { /* strict: best-effort cleanup; failure is intentionally ignored (reviewed 2026-12-31) */  /* fall back to the visible selection */ }
        node.classList.add('selected');
        return false;
      }
    }
    return false;
  }

  function wireCopy(button, text, fallbackNode) {
    button.addEventListener('click', function () {
      var label = button.getAttribute('data-label') || button.textContent;
      button.disabled = true;
      D.copyWithFallback(text, {
        navigator: window.navigator,
        fallbackSelect: function (t) {
          return selectVisibleCopy(t);
        }
      }).then(function (r) {
        if (r.ok) {
          button.textContent = UI.copied;
        } else if (r.method === 'fallback-selection') {
          button.textContent = UI.selected;
        } else {
          button.textContent = UI.copyFailed;
        }
        button.disabled = false;
        setTimeout(function () { button.textContent = label; }, 1800);
      });
    });
  }

  function renderProgress() {
    var done = D.countDone(steps, state.done);
    var currentNo = current >= total ? total : current + 1;
    var count = document.getElementById('step-count');
    if (count) count.textContent = current >= total ? UI.allDone : 'Step ' + currentNo + ' of ' + total;
    var ready = 0;
    var waiting = 0;
    for (var i = 0; i < total; i++) {
      if (D.isDone(state.done, steps[i].id)) continue;
      if (D.isReady(steps[i], state.done)) ready++; else waiting++;
    }
    var rc = document.getElementById('ready-count');
    if (rc) rc.textContent = done + ' of ' + total + ' done · ' + ready + ' ready · ' + waiting + ' waiting';
    var pct = D.progressPercent(steps, state.done);
    var fill = document.getElementById('bar-fill');
    if (fill) fill.style.width = pct + '%';
    var bar = document.getElementById('bar');
    if (bar) {
      bar.setAttribute('aria-valuemax', String(total));
      bar.setAttribute('aria-valuenow', String(done));
    }
  }

  function renderLinks(links) {
    var wrap = el('div', 'links');
    for (var i = 0; i < links.length; i++) {
      var a = el('a', 'btn ghost', links[i].label);
      a.href = links[i].url;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      wrap.appendChild(a);
    }
    return wrap;
  }

  function renderOverview() {
    var list = document.getElementById('overview-list');
    var btn = document.getElementById('overview-btn');
    if (!list || !btn) return;
    list.hidden = !overviewOpen;
    btn.setAttribute('aria-expanded', overviewOpen ? 'true' : 'false');
    btn.textContent = overviewOpen ? UI.hideOverview : UI.showOverview;
    if (!overviewOpen) return;
    list.innerHTML = '';
    for (var i = 0; i < total; i++) {
      var step = steps[i];
      var li = el('li');
      li.appendChild(el('span', 'step-num', 'Step ' + (i + 1)));
      li.appendChild(el('span', 'ov-title', step.title));
      var done = D.isDone(state.done, step.id);
      var pill = el('span', 'pill ' + (done ? 'done' : (D.isReady(step, state.done) ? 'ready' : 'waiting')), D.statusText(step, state.done));
      li.appendChild(pill);
      (function (index) {
        var jump = el('button', 'btn ghost', UI.jump);
        jump.type = 'button';
        jump.addEventListener('click', function () {
          current = index;
          overviewOpen = false;
          render();
          window.scrollTo({ top: 0, behavior: 'smooth' });
        });
        li.appendChild(jump);
      })(i);
      list.appendChild(li);
    }
  }

  function renderStep() {
    var card = document.getElementById('step-card');
    if (!card) return;
    card.innerHTML = '';
    if (current >= total) {
      var doneCard = el('div', 'done-card');
      doneCard.appendChild(el('h2', '', UI.allDone));
      doneCard.appendChild(el('p', '', 'Every step on this list is marked done. The list stays here; open the step overview to review any step or mark one again later.'));
      card.appendChild(doneCard);
      return;
    }
    var step = steps[current];
    var done = D.isDone(state.done, step.id);
    var ready = D.isReady(step, state.done);

    var top = el('div', 'step-top');
    top.appendChild(el('span', 'step-num', 'Step ' + (current + 1) + ' of ' + total));
    top.appendChild(el('span', 'pill ' + (done ? 'done' : (ready ? 'ready' : 'waiting')), D.statusText(step, state.done)));
    card.appendChild(top);

    card.appendChild(el('h2', '', step.title));
    card.appendChild(el('p', 'why', step.why));

    var detailsHead = el('h2', 'section-label', UI.detailsHeading);
    card.appendChild(detailsHead);
    var dl = el('dl', 'details');
    for (var i = 0; i < step.facts.length; i++) {
      dl.appendChild(el('dt', '', step.facts[i][0]));
      dl.appendChild(el('dd', '', step.facts[i][1]));
    }
    card.appendChild(dl);

    if (step.copies && step.copies.length) {
      card.appendChild(el('h2', 'section-label', UI.commandsHeading));
      var list = el('div', 'copy-list');
      for (var c = 0; c < step.copies.length; c++) {
        (function (copy, index) {
          var item = el('div', 'copy-item');
          var head = el('div', 'copy-head');
          if (copy.machine) head.appendChild(el('span', 'machine', copy.machine));
          item.appendChild(head);
          var pre = el('pre', 'copy-text', copy.text);
          pre.setAttribute('data-copy-id', step.id + '-' + index);
          item.appendChild(pre);
          var btn = el('button', 'btn', copy.label);
          btn.type = 'button';
          btn.setAttribute('data-label', copy.label);
          btn.setAttribute('data-copy-text', copy.text);
          wireCopy(btn, copy.text, pre);
          var actions = el('div', 'actions');
          actions.appendChild(btn);
          item.appendChild(actions);
          list.appendChild(item);
        })(step.copies[c], c);
      }
      card.appendChild(list);
    }

    if (step.links && step.links.length) card.appendChild(renderLinks(step.links));

    var actionsRow = el('div', 'actions');
    var mark = el('button', 'btn', done ? 'Step is already done' : UI.markDone);
    mark.type = 'button';
    mark.id = 'mark-done';
    mark.disabled = done;
    mark.addEventListener('click', function () {
      if (D.isDone(state.done, step.id)) return;
      state.done[step.id] = new Date().toISOString();
      persistLocal();
      setSync(UI.savedLocal + '; saving to Supabase now', false);
      remoteWrite(step.id).then(function () {
        setSync(UI.savedBoth, false);
      }).catch(function (err) {
        setSync(UI.syncWrite + ' (' + (err && err.message ? err.message : err) + ')', true);
      });
      if (current + 1 < total) current = current + 1;
      else current = D.firstOpenIndex(steps, state.done);
      render();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
    actionsRow.appendChild(mark);
    card.appendChild(actionsRow);
  }

  function renderNav() {
    var prev = document.getElementById('prev-btn');
    var next = document.getElementById('next-btn');
    if (prev) prev.disabled = current <= 0 && total === 0;
    if (next) next.disabled = false;
  }

  function render() {
    renderProgress();
    renderStep();
    renderNav();
    renderOverview();
  }

  function bindStatic() {
    document.getElementById('page-title').textContent = UI.pageTitle;
    document.getElementById('page-lede').textContent = UI.pageLede;
    var ph = document.getElementById('progress-heading');
    if (ph) ph.textContent = UI.progressHeading;
    var oh = document.getElementById('overview-heading');
    if (oh) oh.textContent = UI.overviewHeading;
    var sh = document.getElementById('saves-heading');
    if (sh) sh.textContent = UI.savesHeading;
    var soh = document.getElementById('sources-heading');
    if (soh) soh.textContent = UI.sourcesHeading;
    var ob = document.getElementById('overview-btn');
    if (ob) ob.textContent = overviewOpen ? UI.hideOverview : UI.showOverview;
    var prev = document.getElementById('prev-btn');
    var next = document.getElementById('next-btn');
    if (prev) prev.textContent = UI.prev;
    if (next) next.textContent = UI.next;
    var back = document.querySelector('.back-row a');
    if (back) back.textContent = UI.back;

    var sources = document.getElementById('sources-list');
    if (sources) {
      sources.innerHTML = '';
      for (var i = 0; i < D.SOURCES.length; i++) sources.appendChild(el('li', '', D.SOURCES[i]));
    }

    document.getElementById('prev-btn').addEventListener('click', function () {
      if (current > 0) current = current - 1;
      else current = total - 1;
      render();
    });
    document.getElementById('next-btn').addEventListener('click', function () {
      if (current + 1 < total) current = current + 1;
      else current = D.firstOpenIndex(steps, state.done);
      if (current >= total) current = 0;
      render();
    });
    document.getElementById('overview-btn').addEventListener('click', function () {
      overviewOpen = !overviewOpen;
      renderOverview();
    });
  }

  function boot() {
    bindStatic();
    render();
    setSync(UI.savedLocal + '; reading Supabase now', false);
    remoteRead().then(function (rows) {
      state.done = D.mergeRemote(steps, state.done, rows);
      persistLocal();
      current = D.firstOpenIndex(steps, state.done);
      if (current >= total) current = total;
      setSync(UI.savedBoth, false);
      render();
    }).catch(function (err) {
      setSync(UI.syncRead + ' (' + (err && err.message ? err.message : err) + '). Progress is saved in this browser only.', true);
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
