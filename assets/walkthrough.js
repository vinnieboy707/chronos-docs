// PURPOSE: Walkthrough module or file in chronos-docs.
(function () {
  'use strict';
  var KEY = 'chronos.onboarding.v1';
  var steps = Array.prototype.slice.call(document.querySelectorAll('.step'));
  var total = steps.length;
  var countEl = document.getElementById('count');
  var fillEl = document.getElementById('barfill');
  var barEl = document.querySelector('.bar');

  function load() {
    try {
      var raw = localStorage.getItem(KEY);
      if (!raw) return { done: {}, savedAt: null };
      var parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object' || typeof parsed.done !== 'object' || !parsed.done) {
        return { done: {}, savedAt: null };
      }
      return { done: parsed.done, savedAt: parsed.savedAt || null };
    } catch (e) {
      return { done: {}, savedAt: null };
    }
  }

  function save() {
    state.savedAt = new Date().toISOString();
    try {
      localStorage.setItem(KEY, JSON.stringify(state));
      return true;
    } catch (e) {
      return false;
    }
  }

  var state = load();

  function render() {
    var done = 0;
    steps.forEach(function (el) {
      var id = el.getAttribute('data-step');
      var on = Object.prototype.hasOwnProperty.call(state.done, id);
      if (on) done++;
      el.setAttribute('data-done', on ? 'true' : 'false');
      var btn = el.querySelector('.step-toggle');
      btn.textContent = on ? 'Done' : 'Mark done';
      btn.setAttribute('aria-pressed', on ? 'true' : 'false');
      btn.setAttribute('aria-label', (on ? 'Undo step: ' : 'Mark this step done: ') +
        el.querySelector('h3').textContent);
    });
    var pct = total ? Math.round((done / total) * 100) : 0;
    countEl.textContent = done + ' of ' + total + ' complete' +
      (done === total ? ' — onboarding finished' : '');
    fillEl.style.width = pct + '%';
    barEl.setAttribute('aria-valuenow', String(done));
  }

  steps.forEach(function (el) {
    var id = el.getAttribute('data-step');
    el.querySelector('.step-toggle').addEventListener('click', function () {
      if (Object.prototype.hasOwnProperty.call(state.done, id)) delete state.done[id];
      else state.done[id] = new Date().toISOString();
      if (!save()) {
        this.textContent = 'Not saved';
        setTimeout(render, 1400);
        return;
      }
      render();
    });
  });

  document.getElementById('reset').addEventListener('click', function () {
    if (!Object.keys(state.done).length) return;
    if (!window.confirm('Clear all saved progress in this browser?')) return;
    state = { done: {}, savedAt: null };
    try { localStorage.removeItem(KEY); } catch (e) { /* strict: storage may be disabled; progress is cleared in memory */ }
    render();
  });

  document.getElementById('copy').addEventListener('click', function () {
    var btn = this;
    var text = JSON.stringify({
      walkthrough: 'chronos-onboarding',
      version: 1,
      complete: Object.keys(state.done).length,
      total: total,
      savedAt: state.savedAt,
      steps: state.done
    }, null, 2);
    function flash(msg) {
      var original = 'Copy progress';
      btn.textContent = msg;
      setTimeout(function () { btn.textContent = original; }, 1600);
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () { flash('Copied'); }, function () { flash('Copy failed'); });
    } else {
      flash('Copy not available');
    }
  });

  render();
})();
