// PURPOSE: Two small conveniences shared by every page: a command palette on ⌘K / Ctrl+K, and copy buttons on code blocks.
/* Two small conveniences shared by every page: a command palette on ⌘K / Ctrl+K, and copy buttons on code blocks.
   No dependencies, no network, no tracking. */
(function () {
  'use strict';

  /* ── copy buttons ─────────────────────────────────────────────────────── */
  document.querySelectorAll('pre').forEach(function (pre) {
    const btn = document.createElement('button');
    btn.className = 'copy';
    btn.type = 'button';
    btn.textContent = 'Copy';
    btn.addEventListener('click', function () {
      const text = pre.querySelector('code') ? pre.querySelector('code').innerText : pre.innerText;
      const done = () => { btn.textContent = 'Copied'; setTimeout(() => { btn.textContent = 'Copy'; }, 1500); };
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(done, () => { btn.textContent = 'Press ⌘C'; });
      } else {
        btn.textContent = 'Press ⌘C';
      }
    });
    pre.appendChild(btn);
  });

  /* ── command palette ──────────────────────────────────────────────────── */
  const here = (location.pathname.split('/').pop() || 'index.html');
  const PAGES = [
    { label: 'Home', href: 'index.html', sub: 'overview' },
    { label: 'Walkthrough', href: 'walkthrough.html', sub: 'eight steps, saved progress' },
    { label: 'Control panel', href: 'admin.html', sub: 'status, keys, dashboards' },
    { label: 'Verification report', href: 'report.html', sub: 'what the gate proved' },
  ];
  const EXTRA = [
    { label: 'Where each key lives', href: 'admin.html#keys', sub: 'panel section' },
    { label: 'Place the mail key (SQL)', href: 'admin.html#keys', sub: 'panel section' },
    { label: 'What is public, what is private', href: 'admin.html#compliance', sub: 'panel section' },
    { label: 'Checks in this release', href: 'report.html#checks', sub: 'report section' },
    { label: 'Dependency changes', href: 'report.html#deps', sub: 'report section' },
    { label: 'Supabase dashboard', href: 'https://supabase.com/dashboard', sub: 'external' },
    { label: 'Resend delivery log', href: 'https://resend.com/emails', sub: 'external' },
    { label: 'Primary repository', href: 'https://github.com/vinnieboy707/chronos-console', sub: 'external' },
    { label: 'Releases', href: 'https://github.com/vinnieboy707/chronos-console/releases', sub: 'external' },
    { label: 'Drive folder (run book)', href: 'https://drive.google.com/drive/folders/1crrbxhPvljLoOM5BKzYgtBy2T-VEV1Uz', sub: 'external' },
  ];
  const ITEMS = PAGES.concat(EXTRA);

  const overlay = document.createElement('div');
  overlay.className = 'palette';
  overlay.setAttribute('data-open', 'false');
  overlay.innerHTML =
    '<div class="palette-box" role="dialog" aria-modal="true" aria-label="Command palette">' +
    '<input class="palette-input" type="text" placeholder="Go to…  pages, sections, dashboards" aria-label="Search destinations" autocomplete="off">' +
    '<ul class="palette-list" role="listbox"></ul>' +
    '<div class="palette-empty" hidden>Nothing matches that.</div>' +
    '</div>';
  document.body.appendChild(overlay);

  const input = overlay.querySelector('.palette-input');
  const list = overlay.querySelector('.palette-list');
  const empty = overlay.querySelector('.palette-empty');
  let active = 0;

  function results(q) {
    const needle = q.trim().toLowerCase();
    return ITEMS
      .filter((i) => i.href.split('#')[0] !== here || String(i.href).includes('#') || q.length > 0)
      .filter((i) => !needle || (i.label + ' ' + i.sub).toLowerCase().includes(needle));
  }

  function paint(q) {
    const found = results(q);
    active = 0;
    list.innerHTML = found.map((i, idx) =>
      '<li><a href="' + i.href + '" data-active="' + (idx === 0) + '" data-i="' + idx + '">' +
      i.label + '<span class="sub">' + i.sub + '</span></a></li>').join('');
    empty.hidden = found.length > 0;
  }

  function open() {
    overlay.setAttribute('data-open', 'true');
    input.value = '';
    paint('');
    input.focus();
  }
  function close() {
    overlay.setAttribute('data-open', 'false');
  }
  function move(step) {
    const links = Array.prototype.slice.call(list.querySelectorAll('a'));
    if (!links.length) return;
    links[active].removeAttribute('data-active');
    active = (active + step + links.length) % links.length;
    links[active].setAttribute('data-active', 'true');
    links[active].scrollIntoView({ block: 'nearest' });
  }

  document.addEventListener('keydown', function (e) {
    const isOpen = overlay.getAttribute('data-open') === 'true';
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); isOpen ? close() : open(); return; }
    if (!isOpen) return;
    if (e.key === 'Escape') { e.preventDefault(); close(); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); move(1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); move(-1); }
    else if (e.key === 'Enter') {
      const link = list.querySelector('a[data-active="true"]');
      if (link) { e.preventDefault(); location.href = link.getAttribute('href'); }
    }
  });

  input.addEventListener('input', function () { paint(input.value); });
  overlay.addEventListener('click', function (e) { if (e.target === overlay) close(); });
})();
