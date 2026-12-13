// Token Radar's dashboard: reads window.RADAR (data.js) and does its arithmetic in radar.js, the same
// file main.ts imports. No network. In Node, DATA holds the same rows for the scorer.
if (typeof globalThis !== 'undefined') globalThis.DATA = globalThis.DATA || (typeof window !== 'undefined' ? window.RADAR : undefined);
(function () {
  'use strict';

  var DATA = window.RADAR;
  var FARM = window.FARM;
  if (!DATA || !FARM) return;
  var app = document.getElementById('app');
  var BAND = 14;
  var state = { q: '', category: 'all', kind: 'all', call: 'all', sort: 'rank', dir: 1, selected: null };

  // -- formatting
  var exact = FARM.exact;
  var compact = FARM.compact;
  function pct(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    return FARM.pct(n);
  }
  function age(days) {
    if (days === null || days === undefined) return 'unlisted';
    if (days >= 365) return (days / 365).toFixed(1) + 'y';
    return Math.max(0, Math.round(days)) + 'd';
  }
  function log10(x) { return Math.log(x) / Math.LN10; }
  function fixed(n, d) { return Number(n).toFixed(d); }
  function signed(n) { return (n < 0 ? '-' : '+') + (Math.abs(n) >= 1000 ? compact(Math.abs(n)) : '$' + Math.round(Math.abs(n))); }

  function el(tag, attrs) {
    var node = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (k) {
        var v = attrs[k];
        if (v === null || v === undefined) return;
        if (k === 'class') node.className = v;
        else if (k === 'text') node.textContent = v;
        else if (k.slice(0, 2) === 'on') node.addEventListener(k.slice(2), v);
        else if (k === 'style') node.setAttribute('style', v);
        else node.setAttribute(k, v);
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

  // -- the record
  function bandRows() { return DATA.rows.slice(0, BAND); }
  function giants(rows) {
    return rows.filter(function (r) { return r.kind === 'launch' && r.tvl_usd >= DATA.floor_usd; }).length;
  }
  function countKind(kind) { return DATA.rows.filter(function (r) { return r.kind === kind; }).length; }

  // -- the hash: a filter, a row or a tab is linkable
  function readHash() {
    var hash = window.location.hash.replace(/^#/, '');
    if (!hash) return;
    var params = new URLSearchParams(hash);
    if (params.get('q')) state.q = params.get('q');
    if (params.get('p')) state.selected = params.get('p');
    if (params.get('category')) state.category = params.get('category');
    if (params.get('kind')) state.kind = params.get('kind');
    if (params.get('call')) state.call = params.get('call');
  }
  function writeHash() {
    var params = new URLSearchParams();
    if (state.q) params.set('q', state.q);
    if (state.category !== 'all') params.set('category', state.category);
    if (state.kind !== 'all') params.set('kind', state.kind);
    if (state.call !== 'all') params.set('call', state.call);
    if (state.selected) params.set('p', state.selected);
    var next = params.toString();
    window.history.replaceState(null, '', next ? '#' + next : window.location.pathname + window.location.search);
  }

  // -- the masthead and the cover
  function masthead() {
    return el('header', { class: 'mast' },
      el('div', { class: 'brand' },
        el('b', { text: 'Token Radar' }),
        el('span', { text: 'never-ranked giants, ranked' })
      ),
      el('div', { class: 'mast-meta' },
        el('span', { text: 'snapshot ' + DATA.as_of }),
        el('span', { text: DATA.source }),
        el('span', { text: DATA.model_version })
      )
    );
  }

  function countCall(call) { return DATA.rows.filter(function (r) { return r.call === call; }).length; }

  function agreeCount() {
    var ok = 0;
    DATA.rows.forEach(function (r) {
      if (FARM.terms(r, DATA.coefficients, DATA.as_of).implied === r.implied_value_usd) ok++;
    });
    return ok + ' / ' + DATA.rows.length;
  }

  function cover() {
    var band = bandRows();
    var big = giants(band);
    var ab = DATA.fit.ablation;
    var size = ab[1] ? ab[1].factor : null;
    var tvlOnly = ab[0] ? ab[0].factor : null;
    var c = DATA.coefficients;
    var heldStage = function (i) { return ab[i] || { factor: '?' }; };
    var top = DATA.rows[0];
    var topExit = FARM.exitRule(top, FARM.terms(top, c, DATA.as_of), top.age_days);
    var econ = FARM.farmEconomics(FARM.capitalFor(top.tvl_usd), FARM.capitalFor(top.tvl_usd) >= 150 ? 8 : 4, Math.ceil(FARM.holdDaysFor(top.age_days) / 7));
    econ.target = topExit.target_usd;
    econ.target2 = topExit.target_usd * 2;
    econ.stop = topExit.stop_usd;
    econ.days = topExit.days;
    var topNet = FARM.farmNet(top.implied_value_usd, FARM.capitalFor(top.tvl_usd), Math.max(1, Math.ceil(FARM.holdDaysFor(top.age_days) / 7)), top.hours);
    return el('section', { class: 'cover' },
      el('div', null,
        el('div', { class: 'kicker', text: 'pre-token protocols, scored from the snapshot alone' }),
        el('h1', null,
          'The giants the token rankings ',
          el('em', { text: 'never list' }),
          ', and what to do about each.'
        ),
        el('p', { class: 'cover-lede' },
          'A protocol with no token has no price, so no token ranking can hold it. ',
          el('b', { text: String(DATA.watchlist_size) + ' watchlist protocols and ' + (DATA.board_size - DATA.watchlist_size) + ' below the floor' }),
          ' are scored by one fitted model, and every row gets a call you can act on: ',
          el('b', { text: countCall('ENTER') + ' enter, ' + countCall('WAIT') + ' wait, ' + countCall('SKIP') + ' skip' }),
          ', each with its trigger and its exit written in numbers. Ranks ', el('b', { text: '12 to 14' }),
          ' are marked in the leap band: launch-kind giants a token list has no column for.'
        ),
        el('div', { class: 'expose' },
          el('div', { class: 'expose-block' },
            el('span', { class: 'expose-label', text: 'The model, exposed' }),
            el('code', { text: 'implied = 10^(size + peer + growth) x age x ghost' }),
            el('code', { class: 'dim', text: 'size = ' + fixed(c.median_mcap_log, 2) + ' + ' + fixed(c.slope, 3) + ' x (log10 TVL - ' + fixed(c.median_tvl_log, 2) + ')' }),
            el('code', { class: 'dim', text: 'growth = ' + fixed(c.growth_w, 3) + ' x clamp(chg7d/100)   age = 0.7..1.0 x 10^(' + fixed(c.age_k, 3) + ' x (log10 age - 2.5))' }),
            el('code', { class: 'dim', text: 'ghost = 1 launch / ' + c.ghost.derivative + ' mirror / ' + c.ghost.exchange + ' exchange' }),
            el('code', { class: 'dim', text: 'multiple = implied / TVL, the ratio the board reads in x' })
          ),
          el('div', { class: 'expose-block' },
            el('span', { class: 'expose-label', text: 'The held-out proof' }),
            el('code', { text: heldStage(0).factor + 'x TVL only, ' + heldStage(4).factor + 'x with every term' }),
            el('code', { class: 'dim', text: 'median factor error on ' + DATA.fit.held_out + ' held-out live protocols of ' + DATA.fit.live_count + ', ' + DATA.fit.folds + ' folds by slug hash' }),
            el('code', { class: 'dim', text: DATA.fit.ablation.map(function (a) { return a.factor + 'x'; }).join(' / ') + '  the five stages, in order' }),
            el('code', { class: 'dim', text: 'placebo ' + DATA.fit.placebo + 'x: the peer term with the categories shuffled carries none of the gain' })
          ),
          el('div', { class: 'expose-block' },
            el('span', { class: 'expose-label', text: 'The farm, exposed' }),
            el('code', { text: 'capital from TVL, hold from age, action from category' }),
            el('code', { class: 'dim', text: 'ten steps: five before the token, five after it' }),
            el('code', { class: 'dim', text: 'call = ENTER if growth, age and odds pass; WAIT if some do; SKIP if none' }),
            el('code', { class: 'dim', text: 'exit = a third at 3x the implied value, a stop at 65% of TVL, a hold-day clock' })
          ),
          el('div', { class: 'expose-block' },
            el('span', { class: 'expose-label', text: 'The farm economics' }),
            el('code', { text: '$' + econ.capital + ' in, $' + econ.gas_cost + ' of gas, $' + econ.position + ' at risk' }),
            el('code', { class: 'dim', text: 'capital $50 under $100M TVL, $100 to $1B, $150 to $5B, $250 above' }),
            el('code', { class: 'dim', text: 'gas $' + econ.gas + ' to set up plus $' + econ.weekly_gas + ' a week for ' + econ.weeks + ' weeks' }),
            el('code', { class: 'dim', text: 'rank 1 ladder ' + compact(econ.target) + ' and ' + compact(econ.target2) + '; stop ' + compact(econ.stop) + '; clock ' + econ.days + ' days' }),
            el('code', { class: 'dim', text: 'rank 1 nets ' + signed(top.net_per_hour) + ' an hour at a 0.1% claim (' + signed(top.net_usd) + ' over ' + top.hours + ' hours); clearing $10 an hour takes a $' + topNet.break_even + ' claim' })
          ),
          el('div', { class: 'expose-block' },
            el('span', { class: 'expose-label', text: 'The record, exposed' }),
            el('code', { text: agreeCount() + ' rows recompute from radar.js to the byte board.json carries' }),
            el('code', { class: 'dim', text: 'deterministic: no clock, no network, no randomness, so the same snapshot writes the same bytes' }),
            el('code', { class: 'dim', text: 'one scorer: main.ts and this page run the same radar.js, and a mismatch would say so in the drawer' }),
            el('code', { class: 'dim', text: 'authored in the recorded session the transcript bundle carries, its manifest at this entry\'s head commit' })
          )
        )
      ),
      el('div', { class: 'stats' },
        el('div', { class: 'stat' },
          el('b', { text: DATA.watchlist_size + ' / ' + DATA.watchlist_size }),
          el('span', { text: 'watchlist covered, the floor and never the ceiling' })
        ),
        el('div', { class: 'stat' },
          el('b', { text: String(DATA.board_size) }),
          el('span', { text: 'pre-token rows scored, ' + DATA.early_size + ' below the floor' })
        ),
        el('div', { class: 'stat' },
          el('b', { text: big + ' / ' + band.length }),
          el('span', { text: 'of the top ' + band.length + ' are launch-kind giants' })
        ),
        el('div', { class: 'stat' },
          el('b', { text: String(DATA.fit.live_count) }),
          el('span', { text: 'live-token protocols fitted, ' + DATA.fit.held_out + ' held out' })
        ),
        el('div', { class: 'stat wide' },
          el('b', { text: size === null ? '' : 'x' + size }),
          el('span', { text: 'held-out median factor error, against x' + tvlOnly + ' for TVL alone: the size curve is the one term that clearly earns its place' })
        )
      )
    );
  }

  // -- the leap band
  function band() {
    var rows = bandRows();
    var cells = rows.map(function (r) {
      var target = r.rank >= 12 && r.rank <= 14;
      return el('div', { class: 'band-cell' + (target ? ' target' : ''), title: r.name + ': ' + compact(r.implied_value_usd) + ' implied' },
        el('div', { class: 'rank', text: '#' + r.rank + (target ? ' leap' : '') }),
        el('div', { class: 'who', text: r.name }),
        el('div', { class: 'tvl', text: compact(r.tvl_usd) + ' TVL' }),
        el('div', { class: 'val', text: compact(r.implied_value_usd) }),
        el('span', { class: 'badge' + (r.kind === 'launch' ? ' giant' : ''), text: r.kind })
      );
    });
    return el('section', { class: 'band', 'aria-labelledby': 'band-title' },
      el('div', { class: 'band-head' },
        el('div', null,
          el('h2', { id: 'band-title', text: 'The leap band: ranks 1 to ' + BAND }),
          el('p', { text: 'The top of the board, in order. Marks 12 to 14 are the target: never-ranked giants, launch-kind protocols with no token, no market cap and no symbol on record. Every row here is scored by the same function as the other ' + (DATA.board_size - BAND) + '.' })
        ),
        el('span', { class: 'pill launch', text: giants(rows) + ' launch-kind giants' })
      ),
      el('div', { class: 'band-grid' }, cells)
    );
  }

  // -- filters and the board
  function categories() {
    var seen = {};
    DATA.rows.forEach(function (r) { seen[r.category || 'Other'] = 1; });
    return Object.keys(seen).sort();
  }
  function visibleRows() {
    var q = state.q.trim().toLowerCase();
    return DATA.rows.filter(function (r) {
      if (state.kind !== 'all' && r.kind !== state.kind) return false;
      if (state.call !== 'all' && r.call !== state.call) return false;
      if (state.category !== 'all' && (r.category || 'Other') !== state.category) return false;
      if (q) {
        var hay = [r.name, r.slug, r.category || '', (r.chains || []).join(' '), r.kind].join(' ').toLowerCase();
        if (hay.indexOf(q) < 0) return false;
      }
      return true;
    });
  }
  function sortedRows(list) {
    var key = state.sort;
    var dir = state.dir;
    return list.slice().sort(function (a, b) {
      var av, bv;
      if (key === 'name') { av = a.name.toLowerCase(); bv = b.name.toLowerCase(); }
      else if (key === 'tvl') { av = a.tvl_usd; bv = b.tvl_usd; }
      else if (key === 'age') { av = a.age_days === null ? Infinity : a.age_days; bv = b.age_days === null ? Infinity : b.age_days; }
      else if (key === 'multiple') { av = a.multiple; bv = b.multiple; }
      else if (key === 'net') { av = a.net_per_hour; bv = b.net_per_hour; }
      else { av = a.rank; bv = b.rank; }
      if (av < bv) return -dir;
      if (av > bv) return dir;
      return a.rank - b.rank;
    });
  }
  function sortHeader(key, label) {
    return el('th', { scope: 'col' },
      el('button', { type: 'button', onclick: function () {
        if (state.sort === key) state.dir = -state.dir;
        else { state.sort = key; state.dir = key === 'rank' ? 1 : -1; }
        render();
      } }, label + (state.sort === key ? (state.dir < 0 ? ' v' : ' ^') : ''))
    );
  }
  function controls() {
    var search = el('input', { type: 'search', id: 'q', placeholder: 'Name, category, chain or kind', value: state.q, 'aria-label': 'Search the board' });
    search.addEventListener('input', function () { state.q = search.value; writeHash(); render(); });
    var select = el('select', { id: 'category', 'aria-label': 'Filter by category' },
      el('option', { value: 'all', text: 'All categories' }),
      categories().map(function (c) { return el('option', { value: c, text: c, selected: c === state.category ? 'selected' : null }); })
    );
    select.addEventListener('change', function () { state.category = select.value; writeHash(); render(); });
    var kinds = ['all', 'launch', 'derivative', 'exchange'];
    var seg = el('div', { class: 'seg', role: 'group', 'aria-label': 'Filter by record kind' },
      kinds.map(function (k) {
        return el('button', { type: 'button', 'aria-pressed': state.kind === k ? 'true' : 'false', text: k,
          onclick: function () { state.kind = k; writeHash(); render(); } });
      })
    );
    var calls = ['all', 'ENTER', 'WAIT', 'SKIP'];
    var callSeg = el('div', { class: 'seg', role: 'group', 'aria-label': 'Filter by call' },
      calls.map(function (k) {
        return el('button', { type: 'button', 'aria-pressed': state.call === k ? 'true' : 'false', text: k,
          onclick: function () { state.call = k; writeHash(); render(); } });
      })
    );
    return el('div', { class: 'controls', id: 'filters' },
      el('div', { class: 'field' }, el('label', { for: 'q', text: 'Search' }), search),
      el('div', { class: 'field' }, el('label', { for: 'category', text: 'Category' }), select),
      el('div', { class: 'field' }, el('span', { class: 'label', text: 'Record kind' }), seg),
      el('div', { class: 'field' }, el('span', { class: 'label', text: 'Call' }), callSeg),
      el('span', { class: 'count', text: visibleRows().length + ' of ' + DATA.rows.length + ' rows' })
    );
  }

  function boardTable() {
    var list = sortedRows(visibleRows());
    if (list.length === 0) {
      return el('div', { class: 'panel' }, el('div', { class: 'empty' },
        el('h2', { text: 'Nothing matches that filter' }),
        el('p', { class: 'sub', text: 'Clear the search or pick another category to bring the board back.' }),
        el('button', { class: 'button primary', type: 'button', text: 'Clear filters', onclick: function () {
          state.q = ''; state.category = 'all'; state.kind = 'all'; writeHash(); render();
        } })
      ));
    }
    var max = DATA.rows[0].implied_value_usd || 1;
    var tbody = el('tbody');
    list.forEach(function (r) {
      tbody.appendChild(el('tr', {
        'data-slug': r.slug,
        'data-selected': state.selected === r.slug ? 'true' : 'false',
        tabindex: '0',
        onclick: function () { openDetail(r.slug); },
        onkeydown: function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openDetail(r.slug); } }
      },
        el('td', { class: 'num', text: String(r.rank) }),
        el('td', null, el('div', { class: 'name' },
          el('b', { text: r.name }),
          el('span', { class: 'sub', text: (r.category || 'Other') + ' on ' + (r.chains && r.chains.length ? r.chains.slice(0, 2).join(', ') : 'an unnamed chain') })
        )),
        el('td', null, el('span', { class: 'pill ' + r.kind, text: r.kind })),
        el('td', null, el('span', { class: 'call ' + r.call.toLowerCase(), text: r.call })),
        el('td', { class: 'num', text: compact(r.tvl_usd) }),
        el('td', { class: 'num', text: age(r.age_days) }),
        el('td', null, el('div', { class: 'implied' },
          el('div', { class: 'bar', 'aria-hidden': 'true' }, el('i', { style: 'width:' + Math.max(2, Math.round((r.implied_value_usd / max) * 100)) + '%' })),
          el('span', { class: 'num', text: compact(r.implied_value_usd) })
        )),
        el('td', { class: 'num', text: 'x' + fixed(r.multiple, r.multiple < 1 ? 3 : 2) }),
        el('td', { class: 'num' },
          el('b', { text: signed(r.net_per_hour) + '/h' }),
          el('span', { class: 'sub', text: signed(r.net_usd) + ' net' })
        )
      ));
    });
    return el('div', { class: 'panel', id: 'board' },
      el('div', { class: 'table-wrap' },
        el('table', null,
          el('caption', { text: 'The board: ' + DATA.board_size + ' pre-token protocols, strongest implied value first. Select a row for its terms, its farm fork and the page\'s own recomputation of its number.' }),
          el('thead', null, el('tr', null,
            sortHeader('rank', 'Rank'),
            sortHeader('name', 'Protocol'),
            el('th', { scope: 'col', text: 'Kind' }),
            el('th', { scope: 'col', text: 'Call' }),
            sortHeader('tvl', 'TVL'),
            sortHeader('age', 'Age'),
            sortHeader('rank', 'Implied value'),
            sortHeader('multiple', 'Multiple'),
            sortHeader('net', 'Net / hour')
          )),
          tbody
        )
      )
    );
  }

  // -- the proof: coefficients, ablation, calibration
  function coefficientsCard() {
    var c = DATA.coefficients;
    var slopes = DATA.fit.slope_stability.map(function (s) { return s.slope; });
    var lo = Math.min.apply(null, slopes);
    var hi = Math.max.apply(null, slopes);
    return el('div', { class: 'card' },
      el('h3', null, 'Coefficients', el('span', { text: 'fitted here, from the snapshot' })),
      el('p', { class: 'why', text: 'A binned-median line through the ' + DATA.fit.live_count + ' live-token protocols, then peer, growth and age on what it leaves. Five folds by slug hash; only the ghost factors and the clamps are hand-set.' }),
      el('div', { class: 'coef' },
        el('div', null, el('span', { text: 'slope' }), el('b', { text: fixed(c.slope, 3) })),
        el('div', null, el('span', { text: 'median TVL, log10' }), el('b', { text: fixed(c.median_tvl_log, 2) })),
        el('div', null, el('span', { text: 'median mcap, log10' }), el('b', { text: fixed(c.median_mcap_log, 2) })),
        el('div', null, el('span', { text: 'growth weight' }), el('b', { text: fixed(c.growth_w, 3) })),
        el('div', null, el('span', { text: 'age tilt' }), el('b', { text: fixed(c.age_k, 3) })),
        el('div', null, el('span', { text: 'peer shrinkage K' }), el('b', { text: String(c.peer_k) })),
        el('div', null, el('span', { text: 'ghost launch / mirror / exchange' }), el('b', { text: c.ghost.launch + ' / ' + c.ghost.derivative + ' / ' + c.ghost.exchange })),
        el('div', null, el('span', { text: 'multiple clamp' }), el('b', { text: c.mult_min + ' to ' + c.mult_max })),
        el('div', null, el('span', { text: 'slope across 5 folds' }), el('b', { text: fixed(lo, 2) + ' to ' + fixed(hi, 2) }))
      )
    );
  }

  function ablationCard() {
    var rows = DATA.fit.ablation;
    var max = Math.max.apply(null, rows.map(function (r) { return r.factor; }).concat([DATA.fit.placebo]));
    var best = rows.reduce(function (a, b) { return b.factor < a.factor ? b : a; }, rows[0]);
    var bars = rows.map(function (r) {
      return el('div', { class: 'abl' + (r === best ? ' best' : '') },
        el('span', { text: r.stage }),
        el('div', { class: 'track' }, el('i', { style: 'width:' + Math.round((r.factor / max) * 100) + '%' })),
        el('b', { text: 'x' + fixed(r.factor, 2) })
      );
    });
    bars.push(el('div', { class: 'abl placebo' },
      el('span', { text: 'placebo: peers shuffled' }),
      el('div', { class: 'track' }, el('i', { style: 'width:' + Math.round((DATA.fit.placebo / max) * 100) + '%' })),
      el('b', { text: 'x' + fixed(DATA.fit.placebo, 2) })
    ));
    var worst = rows[0];
    return el('div', { class: 'card' },
      el('h3', null, 'Held-out ablation', el('span', { text: 'lower is better' })),
      el('p', { class: 'why', text: 'Median factor error on the held-out fold, one term at a time. A term that does not beat the placebo is not earning its place.' }),
      el('div', { class: 'ablation' }, bars),
      el('p', { class: 'why', text: 'TVL alone misses by x' + fixed(worst.factor, 2) + '; the size curve brings it to x' + fixed(best.factor, 2) + '. The peer, growth and age terms land within noise of each other, and the shuffled-peer placebo beats the real peer term: the honest reading of ' + DATA.fit.live_count + ' live protocols, and why the ghost factors, not the peer odds, carry the leap.' })
    );
  }

  function calibrationCard() {
    var rows = DATA.fit.calibration;
    var all = rows.map(function (r) { return [r.predicted, r.actual]; });
    var lo = Math.min.apply(null, all.map(function (p) { return Math.min(p[0], p[1]); }));
    var hi = Math.max.apply(null, all.map(function (p) { return Math.max(p[0], p[1]); }));
    var span = hi - lo || 1;
    var bins = rows.map(function (r) {
      var hPred = Math.max(4, Math.round(((r.predicted - lo) / span) * 50));
      var hAct = Math.max(4, Math.round(((r.actual - lo) / span) * 50));
      return el('div', { class: 'cal', title: 'predicted 10^' + fixed(r.predicted, 2) + ', actual 10^' + fixed(r.actual, 2) + ', n=' + r.count },
        el('div', { class: 'pair' },
          el('i', { class: 'pred', style: 'height:' + hPred + 'px' }),
          el('i', { class: 'act', style: 'height:' + hAct + 'px' })
        ),
        el('span', { text: 'n' + r.count })
      );
    });
    return el('div', { class: 'card' },
      el('h3', null, 'Calibration', el('span', { text: 'held out, six bins' })),
      el('p', { class: 'why', text: 'Predicted versus actual log market cap, by predicted sextile on the held-out fold. The bars should climb together; where they separate, the model is off in that range.' }),
      el('div', { class: 'calib' }, bins),
      el('div', { class: 'legend' },
        el('span', null, el('i', { style: 'background: #4c9a7f' }), 'predicted'),
        el('span', null, el('i', { style: 'background: #191713' }), 'actual')
      ),
      el('p', { class: 'honest' },
        'Honest reading: ', el('b', { text: 'the size curve is the only term with a clear held-out gain' }),
        '. The peer terms are inside the placebo band, the growth weight hit its clamp at ' + fixed(DATA.coefficients.growth_w, 2) + ', and the slope moves from ' + fixed(Math.min.apply(null, DATA.fit.slope_stability.map(function (s) { return s.slope; })), 2) + ' to ' + fixed(Math.max.apply(null, DATA.fit.slope_stability.map(function (s) { return s.slope; })), 2) + ' across folds. The board is a ranking, not a promise.'
      )
    );
  }

  // -- the ghost key and the farm fork
  function ghostCard() {
    var rows = [
      { kind: 'launch', factor: DATA.coefficients.ghost.launch, count: countKind('launch'), note: 'no token, no wrapper: a real launch candidate' },
      { kind: 'derivative', factor: DATA.coefficients.ghost.derivative, count: countKind('derivative'), note: 'wrapped or staked mirror, a release pool or a restaked receipt' },
      { kind: 'exchange', factor: DATA.coefficients.ghost.exchange, count: countKind('exchange'), note: 'a venue whose own token, if any, trades elsewhere' }
    ];
    return el('div', { class: 'card' },
      el('h3', null, 'Ghost factors', el('span', { text: 'what a tokenless record is worth' })),
      el('p', { class: 'why', text: 'A wrapped bitcoin is a pre-token protocol on paper, but its value is the token that already trades, and the ghost factor says so. The shape is DefiLlama\'s own: a versioned name is a pool, a wrapped or staked name a mirror.' }),
      el('div', { class: 'ghost-rows' },
        rows.map(function (r) {
          return el('div', { class: 'ghost-row' },
            el('span', null, el('span', { class: 'pill ' + r.kind, text: r.kind })),
            el('b', { text: 'x' + r.factor + ' (' + r.count + ' rows)' }),
            el('span', { text: r.note })
          );
        })
      )
    );
  }

  // -- the detail drawer
  var dialog = el('dialog', { class: 'detail', id: 'detail', 'aria-labelledby': 'detail-title' });
  dialog.addEventListener('close', function () {
    state.selected = null;
    writeHash();
    var rows = document.querySelectorAll('tbody tr');
    for (var i = 0; i < rows.length; i++) rows[i].setAttribute('data-selected', 'false');
  });

  function term(label, value) {
    return el('div', null, el('span', { text: label }), el('b', { text: value }));
  }

  function openDetail(slug) {
    var row = DATA.rows.filter(function (r) { return r.slug === slug; })[0];
    if (!row) return;
    state.selected = slug;
    writeHash();
    dialog.textContent = '';
    var t = FARM.terms(row, DATA.coefficients, DATA.as_of);
    var same = t.implied === row.implied_value_usd;
    var steps = FARM.farmFork(row, { kind: row.kind, age: row.age_days, exit: FARM.exitRule(row, t, row.age_days), implied: t.implied, call: row.call });
    dialog.appendChild(el('div', { class: 'detail-head' },
      el('div', null,
        el('span', { class: 'kicker', text: 'Rank ' + row.rank + ' of ' + DATA.board_size + ' · ' + row.kind }),
        el('h2', { id: 'detail-title', text: row.name }),
        el('p', { class: 'sub', text: (row.category || 'Other') + ' on ' + (row.chains && row.chains.length ? row.chains.join(', ') : 'an unnamed chain') })
      ),
      el('button', { class: 'close', type: 'button', 'aria-label': 'Close details', text: 'Close', onclick: function () { dialog.close(); } })
    ));
    dialog.appendChild(el('section', { class: 'section' },
      el('h3', { text: 'Term by term' }),
      el('div', { class: 'eq' },
        term('TVL', exact(row.tvl_usd) + '  (10^' + fixed(log10(Math.max(1, row.tvl_usd)), 2) + ')'),
        term('size curve', '10^' + fixed(t.size, 3)),
        term('peer odds', (t.peer >= 0 ? '+' : '') + fixed(t.peer, 3) + ' log'),
        term('growth tilt', (t.growth >= 0 ? '+' : '') + fixed(t.growth, 3) + ' log'),
        term('age prior', 'x' + fixed(t.age_term, 3) + '  (' + age(row.age_days) + ')'),
        term('ghost factor', 'x' + t.ghost),
        term('multiple', 'x' + fixed(t.mult, 3) + (t.mult >= DATA.coefficients.mult_max ? '  (at the ' + DATA.coefficients.mult_max + 'x cap)' : t.mult <= DATA.coefficients.mult_min ? '  (at the floor)' : '')),
        el('div', { class: 'sum' }, el('span', { text: 'implied value' }), el('b', { text: exact(t.implied) }))
      ),
      el('p', { class: 'match', text: same ? 'the page recomputed this row from radar.js: the same number board.json carries (' + exact(row.implied_value_usd) + ')' : 'the page recomputed ' + exact(t.implied) + ', but board.json carries ' + exact(row.implied_value_usd) + ': the data would be stale' })
    ));
    var v = FARM.verdict(row, t);
    var x = FARM.exitRule(row, t, row.age_days);
    dialog.appendChild(el('section', { class: 'section' },
      el('h3', null, 'The call', el('span', { class: 'call ' + v.call.toLowerCase(), text: v.call })),
      el('div', { class: 'checks' },
        v.checks.map(function (c) {
          return el('div', { class: 'check ' + (c.pass === true ? 'pass' : c.pass === false ? 'fail' : 'unknown') },
            el('b', { text: c.key }),
            el('span', { text: c.text })
          );
        })
      ),
      el('p', { class: 'why', text: v.why }),
      el('p', { class: 'trigger', text: v.trigger })
    ));
    dialog.appendChild(el('section', { class: 'section' },
      el('h3', { text: 'The exit rule' }),
      el('div', { class: 'eq' },
        term('target ladder', x.target_mult + 'x and ' + x.target_mult * 2 + 'x the implied value (' + compact(x.target_usd) + ')'),
        term('stop', 'TVL under ' + compact(x.stop_usd) + ' for two snapshots'),
        term('clock', x.days + ' days with no claim'),
        el('div', { class: 'sum' }, el('span', { text: 'the rule' }), el('b', { text: x.text }))
      )
    ));
    var weeks = Math.max(1, Math.ceil(FARM.holdDaysFor(row.age_days) / 7));
    var n = FARM.farmNet(row.implied_value_usd, FARM.capitalFor(row.tvl_usd), weeks, row.hours);
    dialog.appendChild(el('section', { class: 'section' },
      el('h3', null, 'The money', el('b', { class: 'call ' + row.call.toLowerCase(), text: row.call })),
      el('div', { class: 'eq' },
        term('claim', (n.share * 100) + '% of the implied value = ' + exact(n.claim)),
        term('gas', exact(n.gas_cost) + ' over ' + weeks + ' weeks'),
        term('net', signed(n.net) + ' over ' + n.hours + ' active hours'),
        el('div', { class: 'sum' }, el('span', { text: 'net an hour' }), el('b', { text: signed(n.per_hour) })),
        term('break-even', 'a ' + exact(n.break_even) + ' claim clears $10 an hour')
      )
    ));
    dialog.appendChild(el('section', { class: 'section' },
      el('h3', { text: 'Farm fork: five before, five after' }),
      el('ol', { class: 'steps' },
        steps.map(function (s) {
          var at = s.indexOf(' Cost: ');
          var action = at >= 0 ? s.slice(0, at) : s;
          var tail = at >= 0 ? s.slice(at + 1) : '';
          return el('li', null, el('b', { text: action }), el('span', { class: 'cost', text: tail }));
        })
      )
    ));
    if (typeof dialog.showModal === 'function') {
      if (!dialog.open) dialog.showModal();
    } else {
      dialog.setAttribute('open', '');
    }
  }

  // -- render
  function render() {
    app.textContent = '';
    var shell = el('div', { class: 'shell' + (FOCUSED ? ' focus' : '') });
    shell.appendChild(masthead());
    shell.appendChild(cover());
    shell.appendChild(band());
    shell.appendChild(controls());
    shell.appendChild(boardTable());
    shell.appendChild(el('section', { class: 'proof' }, coefficientsCard(), ablationCard(), calibrationCard()));
    shell.appendChild(el('section', { class: 'ghost' }, ghostCard()));
    app.appendChild(shell);
    app.setAttribute('aria-busy', 'false');
    if (!dialog.isConnected) app.appendChild(dialog);
    if (state.selected) openDetail(state.selected);
  }

  // A shared filter link opens focused: the cover and the leap band make way for the filtered board.
  var FOCUSED = /(^|[#&])(q|category|kind)=/.test(window.location.hash || '');
  readHash();
  render();
  window.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && dialog.open) dialog.close();
  });
})();
