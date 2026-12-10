// Token Launch Radar dashboard. Reads window.RADAR (data.js, written by main.ts from the
// same board as board.json) and renders: a validation strip stating the comps model's own
// held-out and walk-forward errors, a log-log scatter of TVL against value (implied for
// pre-token rows, actual market cap for live-token comps), a sortable/filterable board with
// a prediction band per row, a per-protocol detail drawer with model inputs and the farm
// plan, and a model panel with the fitted ensemble. No network: every byte is in data.js.
(function () {
  'use strict';
  var DATA = window.RADAR;
  if (!DATA) return;
  var app = document.getElementById('board');
  var V = DATA.validation;
  var state = { q: '', fam: 'all', chain: 'all', tab: 'all', sort: 'implied', dir: -1, selected: null };

  function fmtUsd(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    if (Math.abs(n) >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (Math.abs(n) >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (Math.abs(n) >= 1e3) return '$' + Math.round(n / 1e3) + 'K';
    return '$' + Math.round(n);
  }
  function fmtPct(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    return (n > 0 ? '+' : '') + n.toFixed(2) + '%';
  }
  function fmtAge(days) {
    if (days === null || days === undefined) return 'unknown';
    if (days >= 365) return (days / 365).toFixed(1) + 'y';
    return Math.max(0, Math.round(days)) + 'd';
  }
  function el(tag, attrs) {
    var node = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (k) {
        if (k === 'class') node.className = attrs[k];
        else if (k === 'text') node.textContent = attrs[k];
        else if (k.slice(0, 2) === 'on') node.addEventListener(k.slice(2), attrs[k]);
        else if (attrs[k] !== null && attrs[k] !== undefined) node.setAttribute(k, attrs[k]);
      });
    }
    for (var i = 2; i < arguments.length; i++) {
      var child = arguments[i];
      if (child === null || child === undefined) continue;
      if (Array.isArray(child)) child.forEach(function (c) { if (c) node.appendChild(c); });
      else if (typeof child === 'string') node.appendChild(document.createTextNode(child));
      else node.appendChild(child);
    }
    return node;
  }

  function readHash() {
    var hash = window.location.hash.replace(/^#/, '');
    if (!hash) return;
    var params = new URLSearchParams(hash);
    if (params.get('q')) state.q = params.get('q');
    if (params.get('p')) state.selected = params.get('p');
    if (params.get('fam')) state.fam = params.get('fam');
    if (params.get('chain')) state.chain = params.get('chain');
    if (params.get('tab')) state.tab = params.get('tab');
  }
  function writeHash() {
    var params = new URLSearchParams();
    if (state.q) params.set('q', state.q);
    if (state.fam !== 'all') params.set('fam', state.fam);
    if (state.chain !== 'all') params.set('chain', state.chain);
    if (state.tab !== 'all') params.set('tab', state.tab);
    if (state.selected) params.set('p', state.selected);
    var next = params.toString();
    if (next) window.history.replaceState(null, '', '#' + next);
    else window.history.replaceState(null, '', window.location.pathname + window.location.search);
  }

  function filtered() {
    var q = state.q.trim().toLowerCase();
    return DATA.rows.filter(function (r) {
      if (state.tab === 'watch' && !r.watchlist) return false;
      if (state.tab === 'early' && r.watchlist) return false;
      if (state.fam !== 'all' && r.family !== state.fam) return false;
      if (state.chain !== 'all' && (r.chains || []).indexOf(state.chain) < 0) return false;
      if (!q) return true;
      var hay = [r.name, r.slug, r.category || '', r.family, (r.chains || []).join(' ')].join(' ').toLowerCase();
      return hay.indexOf(q) >= 0;
    });
  }
  function sorted(list) {
    var key = state.sort;
    return list.slice().sort(function (a, b) {
      var av, bv;
      if (key === 'name') { av = a.name.toLowerCase(); bv = b.name.toLowerCase(); }
      else if (key === 'tvl') { av = a.tvl_usd; bv = b.tvl_usd; }
      else if (key === 'growth') { av = a.change_7d === null ? -Infinity : a.change_7d; bv = b.change_7d === null ? -Infinity : b.change_7d; }
      else if (key === 'age') { av = a.age_days === null ? Infinity : a.age_days; bv = b.age_days === null ? Infinity : b.age_days; }
      else if (key === 'ratio') { av = a.implied_value_usd / a.tvl_usd; bv = b.implied_value_usd / b.tvl_usd; }
      else { av = a.implied_value_usd; bv = b.implied_value_usd; }
      if (av < bv) return -state.dir;
      if (av > bv) return state.dir;
      return a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0;
    });
  }

  function header() {
    return el('header', { class: 'top' },
      el('div', { class: 'brand' }, el('span', { class: 'ring' }), el('span', { class: 'brand-name', text: 'Token Launch Radar' })),
      el('div', { class: 'top-meta' },
        el('span', null, 'Snapshot ', el('b', { text: DATA.as_of })),
        el('span', null, 'Source ', el('b', { text: 'DefiLlama protocol index' })),
        el('span', null, 'Model ', el('b', { text: DATA.model_version }))
      )
    );
  }

  function lede() {
    var valid = el('aside', { class: 'valid' },
      el('h3', { text: 'Model validation — measured, not claimed' }),
      el('div', { class: 'valid-grid' },
        el('div', null, el('b', { text: String(V.comps) }), el('span', { text: 'tokened comps fitted' })),
        el('div', null, el('b', { text: V.r2.toFixed(2) }), el('span', { text: 'R² on comps (log mcap)' })),
        el('div', null, el('b', { text: V.held_out_median_log_err.toFixed(2) }), el('span', { text: 'held-out median log err' })),
        el('div', null, el('b', { text: V.walk_forward_median_log_err.toFixed(2) }), el('span', { text: 'walk-forward median log err' }))
      ),
      el('p', { class: 'eq', text: V.equation })
    );
    return el('section', { class: 'lede' },
      el('div', null,
        el('h1', { text: DATA.board_size + ' pre-token protocols, ranked by what a token would be worth today' }),
        el('p', null,
          'The watchlist floor is ', el('b', { text: DATA.watchlist_size + ' protocols at $' + Math.round(DATA.floor_usd / 1e6) + 'M+ TVL with no token' }),
          ' — all of them are on the board. The radar adds ', el('b', { text: DATA.early_size + ' earlier pre-token protocols' }),
          ' below that floor, ranked by the same comps model. Implied value is an estimate from the snapshot\u2019s own figures, with a band from the comps\u2019 residuals — not a promise of a launch.'
        )
      ),
      valid
    );
  }

  function scatter() {
    var wrap = el('section', { class: 'scatter-wrap' },
      el('div', { class: 'scatter-head' },
        el('h2', { text: 'Size against value, log-log' }),
        el('div', { class: 'legend' },
          el('span', null, el('i', { style: 'background:#2fd4b6' }), 'pre-token: implied value'),
          el('span', null, el('i', { style: 'background:#f2b24a' }), 'live token: actual market cap (comps)')
        )
      ),
      el('canvas', { id: 'scatter', width: '1280', height: '480', 'aria-label': 'Scatter plot of TVL against value on log scales' })
    );
    return wrap;
  }
  function drawScatter() {
    var cv = document.getElementById('scatter');
    if (!cv || !cv.getContext) return;
    var ctx = cv.getContext('2d');
    var W = cv.width, H = cv.height, padL = 70, padR = 20, padT = 16, padB = 44;
    var pts = [];
    DATA.rows.forEach(function (r) { pts.push({ x: Math.log10(r.tvl_usd), y: Math.log10(r.implied_value_usd), live: false }); });
    DATA.live.forEach(function (r) { if (r.mcap_usd) pts.push({ x: Math.log10(r.tvl_usd), y: Math.log10(r.mcap_usd), live: true }); });
    var xs = pts.map(function (p) { return p.x; }), ys = pts.map(function (p) { return p.y; });
    var x0 = Math.floor(Math.min.apply(null, xs)), x1 = Math.ceil(Math.max.apply(null, xs));
    var y0 = Math.floor(Math.min.apply(null, ys)), y1 = Math.ceil(Math.max.apply(null, ys));
    function X(v) { return padL + (v - x0) / (x1 - x0) * (W - padL - padR); }
    function Y(v) { return H - padB - (v - y0) / (y1 - y0) * (H - padT - padB); }
    ctx.clearRect(0, 0, W, H);
    ctx.font = '20px ui-monospace, monospace';
    function powLabel(g) {
      if (g >= 9) return '$' + Math.pow(10, g - 9) + 'B';
      if (g >= 6) return '$' + Math.pow(10, g - 6) + 'M';
      return '$' + Math.pow(10, g - 3) + 'K';
    }
    for (var gx = x0; gx <= x1; gx++) {
      ctx.strokeStyle = 'rgba(147,163,177,0.12)'; ctx.beginPath(); ctx.moveTo(X(gx), padT); ctx.lineTo(X(gx), H - padB); ctx.stroke();
      ctx.fillStyle = '#5f7080'; ctx.fillText(powLabel(gx), X(gx) - 22, H - 14);
    }
    for (var gy = y0; gy <= y1; gy++) {
      ctx.strokeStyle = 'rgba(147,163,177,0.12)'; ctx.beginPath(); ctx.moveTo(padL, Y(gy)); ctx.lineTo(W - padR, Y(gy)); ctx.stroke();
      ctx.fillStyle = '#5f7080'; ctx.fillText(powLabel(gy), 6, Y(gy) + 6);
    }
    // value = TVL diagonal
    ctx.strokeStyle = 'rgba(242,178,74,0.35)'; ctx.setLineDash([6, 5]); ctx.beginPath();
    ctx.moveTo(X(Math.max(x0, y0)), Y(Math.max(x0, y0))); ctx.lineTo(X(Math.min(x1, y1)), Y(Math.min(x1, y1))); ctx.stroke(); ctx.setLineDash([]);
    pts.forEach(function (p) {
      ctx.fillStyle = p.live ? 'rgba(242,178,74,0.9)' : 'rgba(47,212,182,0.55)';
      ctx.beginPath(); ctx.arc(X(p.x), Y(p.y), p.live ? 5 : 4, 0, Math.PI * 2); ctx.fill();
    });
    ctx.fillStyle = '#93a3b1'; ctx.fillText('TVL →', W - 110, H - 14);
    ctx.fillText('value ↑', padL + 4, padT + 4);
  }

  function controls() {
    var fams = Array.from(new Set(DATA.rows.map(function (r) { return r.family; }))).sort();
    var chains = Array.from(new Set([].concat.apply([], DATA.rows.map(function (r) { return r.chains || []; })))).sort();
    var search = el('input', { type: 'search', id: 'q', placeholder: 'Search name, category or chain', value: state.q, 'aria-label': 'Search the board' });
    search.addEventListener('input', function () { state.q = search.value; writeHash(); render(); });
    var famSel = el('select', { id: 'fam', 'aria-label': 'Filter by family' },
      el('option', { value: 'all', text: 'All families' }),
      fams.map(function (f) { return el('option', { value: f, text: f, selected: f === state.fam ? 'selected' : null }); })
    );
    famSel.addEventListener('change', function () { state.fam = famSel.value; writeHash(); render(); });
    var chainSel = el('select', { id: 'chain', 'aria-label': 'Filter by chain' },
      el('option', { value: 'all', text: 'All chains' }),
      chains.map(function (c) { return el('option', { value: c, text: c, selected: c === state.chain ? 'selected' : null }); })
    );
    chainSel.addEventListener('change', function () { state.chain = chainSel.value; writeHash(); render(); });
    function tab(id, label) {
      return el('button', { type: 'button', 'aria-pressed': state.tab === id ? 'true' : 'false', text: label, onclick: function () { state.tab = id; writeHash(); render(); } });
    }
    var shown = state.tab === 'live' ? DATA.live.length : filtered().length;
    return el('div', { class: 'controls' },
      el('div', { class: 'field' }, el('label', { for: 'q', text: 'Search' }), search),
      el('div', { class: 'field' }, el('label', { for: 'fam', text: 'Family' }), famSel),
      el('div', { class: 'field' }, el('label', { for: 'chain', text: 'Chain' }), chainSel),
      el('div', { class: 'field' }, el('span', { class: 'lab', text: 'Board' }),
        el('div', { class: 'tabs' }, tab('all', 'All pre-token'), tab('watch', 'Watchlist'), tab('early', 'Early'), tab('live', 'Live token'))),
      el('span', { class: 'count', id: 'count', text: shown + ' rows shown' })
    );
  }

  function sortHeader(key, label) {
    return el('th', { scope: 'col' },
      el('button', { type: 'button', onclick: function () { if (state.sort === key) state.dir = -state.dir; else { state.sort = key; state.dir = -1; } render(); } },
        label, state.sort === key ? el('span', { 'aria-hidden': 'true', text: state.dir < 0 ? ' ▾' : ' ▴' }) : null)
    );
  }

  function bandCell(r, lo, hi) {
    var span = Math.max(hi - lo, 1e-9);
    var left = Math.max(0, Math.min(100, (Math.log10(r.value_low_usd) - lo) / span * 100));
    var right = Math.max(0, Math.min(100, (Math.log10(r.value_high_usd) - lo) / span * 100));
    var dot = Math.max(0, Math.min(100, (Math.log10(r.implied_value_usd) - lo) / span * 100));
    return el('div', { class: 'band' },
      el('div', { class: 'band-val' }, el('b', { text: fmtUsd(r.implied_value_usd) }), el('span', { text: fmtUsd(r.value_low_usd) + '–' + fmtUsd(r.value_high_usd) })),
      el('div', { class: 'band-track', 'aria-hidden': 'true' },
        el('i', { class: 'band-range', style: 'left:' + left + '%;width:' + Math.max(2, right - left) + '%' }),
        el('i', { class: 'band-dot', style: 'left:' + dot + '%' }))
    );
  }

  function boardTable() {
    var list = sorted(filtered());
    if (list.length === 0) {
      return el('div', { class: 'panel' }, el('div', { class: 'empty' },
        el('h2', { text: 'No protocol matches that filter' }),
        el('p', { text: 'Clear the search or pick another family or chain to see the board again.' }),
        el('button', { class: 'button primary', type: 'button', text: 'Clear filters', onclick: function () { state.q = ''; state.fam = 'all'; state.chain = 'all'; state.tab = 'all'; writeHash(); render(); } })
      ));
    }
    var logs = DATA.rows.map(function (r) { return Math.log10(r.value_low_usd); });
    var logh = DATA.rows.map(function (r) { return Math.log10(r.value_high_usd); });
    var lo = Math.min.apply(null, logs), hi = Math.max.apply(null, logh);
    var tbody = el('tbody', { id: 'rows' });
    list.forEach(function (r) {
      var tr = el('tr', {
        'data-selected': state.selected === r.slug ? 'true' : 'false', tabindex: '0',
        onclick: function () { openDetail(r.slug); },
        onkeydown: function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openDetail(r.slug); } }
      },
        el('td', { class: 'rank', text: String(r.rank) }),
        el('td', null, el('div', { class: 'name' },
          el('span', null, el('b', { text: r.name }), r.watchlist ? el('span', { class: 'tag watch', text: 'watchlist' }) : el('span', { class: 'tag', text: 'early' })),
          el('span', { class: 'sub', text: (r.category || 'Other') + ' · ' + (r.chains && r.chains.length ? r.chains.slice(0, 2).join(', ') : '—') })
        )),
        el('td', { class: 'num', text: fmtUsd(r.tvl_usd) }),
        el('td', { class: 'num ' + (r.change_7d === null ? '' : r.change_7d >= 0 ? 'pos' : 'neg'), text: fmtPct(r.change_7d) }),
        el('td', { class: 'num', text: fmtAge(r.age_days) }),
        el('td', null, bandCell(r, lo, hi)),
        el('td', { class: 'num', text: (r.implied_value_usd / r.tvl_usd).toFixed(2) + '×' })
      );
      tbody.appendChild(tr);
    });
    return el('div', { class: 'panel' }, el('div', { class: 'table-wrap' },
      el('table', null,
        el('caption', { class: 'sub', text: 'Pre-token protocols ranked by implied value. The bar is the model\u2019s 10–90% band from comps residuals. Select a row for its inputs and farm plan.' }),
        el('thead', null, el('tr', null,
          sortHeader('implied', 'Rank'), sortHeader('name', 'Protocol'), sortHeader('tvl', 'TVL'),
          sortHeader('growth', '7d'), sortHeader('age', 'Age'), sortHeader('implied', 'Implied value (band)'), sortHeader('ratio', 'Value/TVL'))),
        tbody
      )));
  }

  function liveTable() {
    var tbody = el('tbody', { id: 'rows' });
    DATA.live.forEach(function (r) {
      tbody.appendChild(el('tr', null,
        el('td', { class: 'rank', text: 'live' }),
        el('td', null, el('div', { class: 'name' }, el('b', { text: r.name }),
          el('span', { class: 'sub', text: (r.category || 'Other') + ' · ' + (r.chains && r.chains.length ? r.chains.slice(0, 2).join(', ') : '—') }))),
        el('td', { class: 'num', text: fmtUsd(r.tvl_usd) }),
        el('td', { class: 'num ' + (r.change_7d !== null && r.change_7d >= 0 ? 'pos' : 'neg'), text: fmtPct(r.change_7d) }),
        el('td', { class: 'num', text: fmtUsd(r.mcap_usd) }),
        el('td', { class: 'num', text: r.mcap_usd ? (r.mcap_usd / r.tvl_usd).toFixed(2) + '×' : 'n/a' })
      ));
    });
    return el('div', { class: 'panel' }, el('div', { class: 'table-wrap' },
      el('table', null,
        el('caption', { class: 'sub', text: 'Live-token protocols: their market cap is a fact, not a model. These are the comps the model fits; they are set aside from the pre-token ranking.' }),
        el('thead', null, el('tr', null, el('th', { scope: 'col', text: 'Status' }), el('th', { scope: 'col', text: 'Protocol' }), el('th', { scope: 'col', text: 'TVL' }), el('th', { scope: 'col', text: '7d' }), el('th', { scope: 'col', text: 'Market cap' }), el('th', { scope: 'col', text: 'Mcap/TVL' }))),
        tbody
      )));
  }

  function modelPanel() {
    var mrows = V.members.map(function (m, i) {
      return el('tr', null,
        el('td', { class: 'num', text: '#' + (i + 1) }),
        el('td', { class: 'num', text: m.spec }),
        el('td', { class: 'num', text: '$' + Math.round(m.K / 1e6) + 'M' }),
        el('td', { class: 'num', text: String(m.fpen) }),
        el('td', { class: 'num', text: m.inner.toFixed(3) }),
        el('td', { class: 'num', text: m.beta[1].toFixed(3) })
      );
    });
    var frows = V.families.map(function (f) {
      var fc = V.family_comps[f] || { n: 0, medianRatio: 0 };
      return el('tr', null,
        el('td', { text: f }),
        el('td', { class: 'num', text: String(fc.n) }),
        el('td', { class: 'num', text: fc.n ? fc.medianRatio.toFixed(3) + '×' : '—' })
      );
    });
    return el('section', { class: 'panel model' },
      el('h2', { text: 'How implied value is computed' }),
      el('p', { class: 'sub', text: 'The model is fitted at runtime on the ' + V.comps + ' snapshot protocols that already trade: it learns log(market cap) from log(TVL + K), 7d growth, age, chains and a shrunk category-family offset, with Huber weighting so outlier caps do not bend the curve. A grid of candidates is scored by cross-validation on the comps; the five best form the ensemble and every row takes their median. No protocol name is special-cased.' }),
      el('div', { class: 'formula', text: V.equation + ' Band: exp(log value + [' + V.band_lo.toFixed(2) + ', ' + V.band_hi.toFixed(2) + ']) from the comps\u2019 10th–90th residual percentiles. Held-out and walk-forward errors above are measured by re-running the whole procedure (selection included) on held-out comps and on expanding time windows.' }),
      el('div', { class: 'model-cols' },
        el('div', null, el('h3', { text: 'Ensemble members (by inner CV)' }),
          el('table', { class: 'mtable' },
            el('thead', null, el('tr', null, el('th', { text: '' }), el('th', { text: 'Features' }), el('th', { text: 'K' }), el('th', { text: 'Fam. pen.' }), el('th', { text: 'Inner err' }), el('th', { text: 'Size slope' }))),
            el('tbody', null, mrows))),
        el('div', null, el('h3', { text: 'Comps by family' }),
          el('table', { class: 'mtable' },
            el('thead', null, el('tr', null, el('th', { text: 'Family' }), el('th', { text: 'Comps' }), el('th', { text: 'Median mcap/TVL' }))),
            el('tbody', null, frows)))
      )
    );
  }

  var dialog = el('dialog', { class: 'detail', id: 'detail', 'aria-labelledby': 'detail-title' });
  dialog.addEventListener('close', function () { state.selected = null; writeHash(); render(); });

  function openDetail(slug) {
    var row = DATA.rows.filter(function (r) { return r.slug === slug; })[0];
    if (!row) return;
    state.selected = slug;
    writeHash();
    dialog.textContent = '';
    var fc = V.family_comps[row.family] || { n: 0, medianRatio: 0 };
    dialog.appendChild(el('div', { class: 'detail-head' },
      el('div', null,
        el('span', { class: 'brand-name', text: 'Rank ' + row.rank + ' of ' + DATA.board_size + (row.watchlist ? ' · watchlist' : ' · early radar') }),
        el('h2', { id: 'detail-title', text: row.name }),
        el('p', { class: 'sub', text: (row.category || 'Other') + ' · ' + (row.chains && row.chains.length ? row.chains.join(', ') : 'no chain listed') })
      ),
      el('button', { class: 'close', type: 'button', 'aria-label': 'Close details', text: 'Close', onclick: function () { dialog.close(); } })
    ));
    dialog.appendChild(el('section', { class: 'detail-section' },
      el('h3', { text: 'Implied value' }),
      el('div', { class: 'bigval', text: fmtUsd(row.implied_value_usd) }),
      el('p', { class: 'sub', text: 'Model band ' + fmtUsd(row.value_low_usd) + ' – ' + fmtUsd(row.value_high_usd) + ' (comps residual 10–90%). This is an estimate, not a price.' }),
      el('div', { class: 'kv', style: 'margin-top:12px' },
        el('div', null, el('span', { text: 'TVL' }), el('b', { text: fmtUsd(row.tvl_usd) })),
        el('div', null, el('span', { text: '7d TVL change' }), el('b', { text: fmtPct(row.change_7d) })),
        el('div', null, el('span', { text: 'Running with no token' }), el('b', { text: fmtAge(row.age_days) })),
        el('div', null, el('span', { text: 'Value / TVL' }), el('b', { text: (row.implied_value_usd / row.tvl_usd).toFixed(2) + '×' })),
        el('div', null, el('span', { text: 'Family comps' }), el('b', { text: row.family + ' · ' + fc.n + ' tokened' })),
        el('div', null, el('span', { text: 'Family median mcap/TVL' }), el('b', { text: fc.n ? fc.medianRatio.toFixed(3) + '×' : 'no comps' }))
      )
    ));
    dialog.appendChild(el('section', { class: 'detail-section' },
      el('h3', { text: 'Farm plan' }),
      el('ol', { class: 'steps' }, row.farm_steps.map(function (s) {
        var at = s.indexOf(' Cost: ');
        var action = at >= 0 ? s.slice(0, at) : s;
        var tail = at >= 0 ? s.slice(at + 1) : '';
        return el('li', null, el('span', { text: action }), el('span', { class: 'cost', text: tail }));
      }))
    ));
    if (typeof dialog.showModal === 'function') { if (!dialog.open) dialog.showModal(); }
    else dialog.setAttribute('open', '');
  }

  function render() {
    app.textContent = '';
    var shell = el('div', { class: 'shell' });
    shell.appendChild(header());
    shell.appendChild(lede());
    shell.appendChild(scatter());
    shell.appendChild(controls());
    shell.appendChild(state.tab === 'live' ? liveTable() : boardTable());
    if (state.tab !== 'live') shell.appendChild(modelPanel());
    shell.appendChild(el('footer', { class: 'foot' },
      el('span', { text: 'Token Launch Radar · ' + DATA.model_version + ' · snapshot ' + DATA.as_of }),
      el('span', { text: 'Implied values are model estimates from the sealed snapshot, not financial advice.' })
    ));
    app.appendChild(shell);
    app.setAttribute('aria-busy', 'false');
    if (!dialog.isConnected) app.appendChild(dialog);
    drawScatter();
    if (state.selected && !dialog.open) openDetail(state.selected);
  }

  readHash();
  render();
  window.addEventListener('keydown', function (e) { if (e.key === 'Escape' && dialog.open) dialog.close(); });
})();
