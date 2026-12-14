// The radar's one scorer and farm fork, shared by main.ts and the page (UMD).
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else { root.FARM = api; }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var DAY_MS = 86400000;

  function clamp(n, lo, hi) {
    return Math.min(hi, Math.max(lo, n));
  }

  // ---- the record
  var VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
  var EXCHANGE = /^(binance|coinbase|bybit|kraken|bitget|okx|bitfinex|gemini)/i;
  var WRAPPED = /wrapped|staked|staking/i;
  var MIRROR_CATEGORY = { Bridge: 1, 'Canonical Bridge': 1, 'Liquid Staking': 1, 'Liquid Restaking': 1, 'Restaked BTC': 1, CEX: 1 };

  function hasToken(p) {
    return p.mcap_usd !== null || p.gecko_id !== null || p.symbol !== null;
  }

  function kindOf(p) {
    if (hasToken(p)) return 'trading';
    if (p.category === 'CEX' || EXCHANGE.test(p.name)) return 'exchange';
    if (WRAPPED.test(p.name) || VERSIONED.test(p.name) || MIRROR_CATEGORY[p.category] === 1) return 'derivative';
    return 'launch';
  }

  function ageDays(asOf, listedAt) {
    if (listedAt === null || listedAt === undefined) return null;
    var a = Date.parse(asOf + 'T00:00:00Z');
    var b = Date.parse(listedAt + 'T00:00:00Z');
    if (!isFinite(a) || !isFinite(b)) return null;
    return Math.max(0, Math.floor((a - b) / DAY_MS));
  }

  // ---- the formula
  function terms(p, coef, asOf) {
    var kind = kindOf(p);
    var age = ageDays(asOf, p.listed_at);
    var x = Math.log10(Math.max(1, p.tvl_usd));
    var size = coef.intercept + coef.slope * (x - coef.median_x);
    var peer = (coef.peer && coef.peer[p.category]) || 0;
    var growth = coef.growth_w * clamp((p.change_7d === null ? 0 : p.change_7d) / 100, -0.6, 1.2);
    var ageFor = age === null ? coef.unknown_age_days : age;
    var ageTerm = coef.age_floor + coef.age_span * (Math.min(ageFor, coef.age_days) / coef.age_days);
    var ghost = kind === 'launch' ? coef.ghost.launch : kind === 'derivative' ? coef.ghost.derivative : coef.ghost.exchange;
    var predicted = Math.pow(10, size + peer + growth) * ageTerm * ghost;
    var mult = clamp(predicted / Math.max(1, p.tvl_usd), coef.mult_min, coef.mult_max);
    var implied = Math.max(1, Math.round(p.tvl_usd * mult));
    return {
      kind: kind,
      age: age,
      size: size,
      peer: peer,
      growth: growth,
      age_term: ageTerm,
      ghost: ghost,
      mult: mult,
      implied: implied,
    };
  }

  // ---- money

  function exact(n) {
    var s = String(Math.round(n));
    var out = '';
    while (s.length > 3) {
      out = ',' + s.slice(-3) + out;
      s = s.slice(0, -3);
    }
    return '$' + s + out;
  }

  function compact(n) {
    var units = [
      [1e12, 'T'],
      [1e9, 'B'],
      [1e6, 'M'],
      [1e3, 'K'],
    ];
    for (var i = 0; i < units.length; i++) {
      if (Math.abs(n) >= units[i][0]) {
        var v = n / units[i][0];
        return '$' + (v >= 100 ? v.toFixed(0) : v >= 10 ? v.toFixed(1) : v.toFixed(2)) + units[i][1];
      }
    }
    return '$' + Math.round(n);
  }

  function pct(n) {
    return (n >= 0 ? '+' : '') + n.toFixed(1) + '%';
  }

  // The row's own record in one clause: size, drift and how long it has run without a token.
  function recordOf(p, age) {
    return compact(p.tvl_usd) + ' of TVL, ' + (p.change_7d === null ? 'no seven-day change on record' : pct(p.change_7d) + ' over seven days') + ', ' + (age === null ? 'no listing date on record' : age + ' days without a token');
  }

  // ---- the farm fork

  function capitalFor(tvl) {
    if (tvl >= 5e9) return 250;
    if (tvl >= 1e9) return 150;
    if (tvl >= 1e8) return 100;
    return 50;
  }

  function holdDaysFor(age) {
    if (age === null) return 30;
    if (age < 180) return 60;
    if (age < 365) return 45;
    return 30;
  }

  function farmEconomics(capital, gas, weeks) {
    var gasCost = gas + 2 * weeks;
    return {
      capital: capital,
      gas: gas,
      weeks: weeks,
      weekly_gas: 2,
      gas_cost: gasCost,
      position: capital + gasCost,
    };
  }

  // A tenth of a percent of the implied value: assumed, not a hardcoded name.
  var CLAIM_SHARE = 0.001;
  var WAGE = 10;

  function signed(n) {
    return (n < 0 ? '-' : '') + exact(Math.abs(n));
  }

  function money(n) {
    var a = Math.abs(n);
    var s = a >= 1000 ? Math.round(a).toLocaleString('en-US') : String(Math.round(a));
    return (n < 0 ? '-$' : '$') + s;
  }

  function planHours(steps, weeks) {
    var total = 0;
    steps.forEach(function (s) {
      var t = /Time: ([^]*?)\.$/.exec(s);
      var m = /(\d+(?:\.\d+)?) minutes?/.exec(t ? t[1] : '');
      if (!m) return;
      var n = parseFloat(m[1]);
      if (/minutes? a week/i.test(t[1])) n *= weeks;
      total += n;
    });
    return Math.round((total / 60) * 100) / 100;
  }

  function farmNet(implied, capital, weeks, hours) {
    var econ = farmEconomics(capital, capital >= 150 ? 8 : 4, weeks);
    var claim = Math.round(implied * CLAIM_SHARE);
    var net = claim - econ.gas_cost;
    var h = hours > 0 ? hours : 1;
    return {
      share: CLAIM_SHARE,
      claim: claim,
      gas_cost: econ.gas_cost,
      net: net,
      hours: h,
      per_hour: Math.round(net / h),
      break_even: Math.round(econ.gas_cost + WAGE * h),
    };
  }

  // ---- the farm desk
  // The plan as days: what each day does, costs and earns, from the numbers the steps carry.
  var DAY_PLAN = [
    [1, 'wallet', 'Open the farm wallet and fund it'],
    [1, 'position', 'Take the position'],
    [7, 'work', 'One qualifying action a week'],
    [14, 'check', 'Check the rewards page and the claim link'],
    [0, 'claim', 'Claim, only on the official page'],
    [0, 'hold', 'Hold the claim in the position'],
    [0, 'ladder', 'Sell a third at the first rung'],
    [0, 'exit', 'Review the stop and the clock'],
  ];

  function deskFor(p, ctx) {
    var capital = capitalFor(p.tvl_usd);
    var weeks = Math.max(1, Math.ceil(holdDaysFor(ctx.age) / 7));
    var gas = capital >= 150 ? 8 : 4;
    var implied = ctx.implied || 0;
    var claim = Math.round(implied * CLAIM_SHARE);
    var end = weeks * 7;
    var start = Math.min(7, end - 1);
    var gasAt = function (day) { return gas + 2 * Math.min(weeks, Math.ceil(day / 7)); };
    // The claim vests from the first weekly epoch to the last day, so a day shows the part earned by then.
    var earnAt = function (day) { return day <= start ? 0 : Math.round(claim * (day - start) / (end - start)); };
    var noteAt = function (d) {
      var due = [];
      for (var i = 0; i < DAY_PLAN.length; i++) {
        var row = DAY_PLAN[i];
        var slot = row[1];
        var on = slot === 'work' ? d % 7 === 0 : slot === 'check' ? d % 14 === 0 : slot === 'claim' ? d === end - 1 : slot === 'hold' || slot === 'ladder' || slot === 'exit' ? d === end : d === row[0];
        if (on) due.push(row[2]);
      }
      if (due.length > 0) return due.join('; ');
      return d > start ? 'The claim accrues; no action due.' : 'Hold the position; no action due.';
    };
    var days = [];
    for (var d = 1; d <= end; d++) days.push({ day: d, note: noteAt(d), gas: gasAt(d), earn: earnAt(d), net: earnAt(d) - gasAt(d) });
    var payback = null;
    for (var i = 0; i < days.length; i++) if (days[i].net >= 0) { payback = days[i].day; break; }
    return {
      slug: p.slug,
      capital: capital,
      weeks: weeks,
      claim: claim,
      gas: gas,
      payback: payback,
      days: days,
      at: function (day) {
        return days[clamp(Math.round(day), 1, days.length) - 1];
      },
      csv: function () {
        var lines = ['slug,day,note,gas_usd,accrued_usd,net_usd'];
        days.forEach(function (r) {
          lines.push([p.slug, r.day, '"' + r.note.replace(/"/g, '""') + '"', r.gas, r.earn, r.net].join(','));
        });
        return lines.join('\n') + '\n';
      },
    };
  }

  // ---- the record
  // Recompute every row and compare it to the row's own numbers: the page proves the board.
  function verifyBoard(rows, coef, asOf) {
    var bad = [];
    var count = 0;
    var fields = ['implied_value_usd', 'kind', 'multiple', 'net_usd', 'hours', 'net_per_hour', 'payback_day'];
    rows.forEach(function (r) {
      var t = terms(r, coef, asOf);
      var weeks = Math.max(1, Math.ceil(holdDaysFor(r.age_days) / 7));
      var n = farmNet(t.implied, capitalFor(r.tvl_usd), weeks, r.hours);
      var desk = deskFor(r, { kind: r.kind, age: r.age_days, implied: t.implied });
      var mine = { implied_value_usd: t.implied, kind: t.kind === 'trading' ? 'exchange' : t.kind, multiple: Math.round(t.mult * 1e6) / 1e6, net_usd: n.net, hours: n.hours, net_per_hour: n.per_hour, payback_day: desk.payback };
      fields.forEach(function (f) {
        if (r[f] !== mine[f]) { count++; if (bad.length < 5) bad.push({ slug: r.slug, field: f, board: r[f], recomputed: mine[f] }); }
      });
    });
    return { rows: rows.length, fields: fields, checks: rows.length * fields.length, mismatched: count, first: bad };
  }

  // ---- the call
  var AGE_READY = 180;

  function checks(p, t) {
    return [
      { key: 'growth', pass: p.change_7d === null ? null : p.change_7d >= 0,
        text: p.change_7d === null ? 'no seven-day change on record' : pct(p.change_7d) + ' over seven days',
        fix: 'the seven-day change turns positive' },
      { key: 'age', pass: t.age === null ? null : t.age >= AGE_READY,
        text: t.age === null ? 'no listing date on record' : Math.round(t.age) + ' days without a token',
        fix: 'the protocol turns ' + AGE_READY + ' days old' },
      { key: 'odds', pass: t.peer >= 0,
        text: (t.peer >= 0 ? '+' : '') + t.peer.toFixed(3) + ' log odds for ' + (p.category || 'its category'),
        fix: 'its category odds turn positive' },
    ];
  }

  function verdict(p, t) {
    var rows = checks(p, t);
    var yes = rows.filter(function (c) { return c.pass === true; }).length;
    var misses = rows.filter(function (c) { return c.pass !== true; });
    var call = t.kind !== 'launch' ? 'SKIP' : yes === 3 ? 'ENTER' : yes >= 1 ? 'WAIT' : 'SKIP';
    var why;
    if (t.kind !== 'launch') why = 'a ' + t.kind + ' record: its value is the token that already trades, and the ghost factor x' + t.ghost + ' says so';
    else if (call === 'ENTER') why = 'all three checks pass: ' + rows.map(function (c) { return c.text; }).join(', ');
    else why = misses.map(function (c) { return c.text; }).join(', ') + (yes === 0 ? ': no check passes' : ': ' + yes + ' of 3 pass');
    var trigger = call === 'WAIT'
      ? 'Enter on the first snapshot where ' + misses.map(function (c) { return c.fix; }).join(', or ') + '.'
      : call === 'ENTER' ? 'Enter now: every check is met in this snapshot.'
      : 'Do not enter: farm the underlying or the venue instead, if either has a programme.';
    return { call: call, checks: rows, why: why, trigger: trigger };
  }

  function exitRule(p, t, age) {
    var days = holdDaysFor(age);
    var mult = t.growth >= 0 ? 3 : 2.5;
    var target = Math.round(t.implied * mult);
    var stop = Math.round(p.tvl_usd * 0.65);
    return {
      target_mult: mult,
      target_usd: target,
      stop_usd: stop,
      days: days,
      text: 'Sell a third at ' + mult + 'x the implied value (' + compact(target) + '), a third at ' + mult * 2 + 'x, and keep the rest; exit the rest if TVL falls under ' + compact(stop) + ' for two snapshots, or after ' + days + ' days with no claim, whichever comes first.',
    };
  }

  function chainOf(p) {
    return p.chains && p.chains.length > 0 ? p.chains[0] : 'its main chain';
  }

  function actionFor(p, capital, chain) {
    var c = (p.category || '').toLowerCase();
    var name = p.name;
    var usd = '$' + capital;
    if (c.indexOf('lend') >= 0 || c.indexOf('cdp') >= 0 || c.indexOf('collateral') >= 0) return 'Supply ' + usd + ' of USDC to ' + name + ' on ' + chain + ' and keep the receipt token in this wallet.';
    if (c.indexOf('dex') >= 0 || c.indexOf('yield') >= 0 || c.indexOf('leveraged farm') >= 0) return 'Provide ' + usd + ' of liquidity to the main pool of ' + name + ' on ' + chain + ' and keep the LP position open.';
    if (c.indexOf('curator') >= 0 || c.indexOf('allocator') >= 0) return 'Deposit ' + usd + ' into a ' + name + ' curated vault on ' + chain + ' and keep the vault shares.';
    if (c.indexOf('bridge') >= 0) return 'Bridge ' + usd + ' of USDC to ' + chain + ' through ' + name + ' and use the bridged funds in its app.';
    if (c.indexOf('staking') >= 0 || c.indexOf('restak') >= 0) return 'Stake ' + usd + " of the chain's staking asset through " + name + ' and keep the receipt.';
    if (c.indexOf('perpetual') >= 0 || c.indexOf('derivative') >= 0) return 'Deposit ' + usd + ' of USDC as margin on ' + name + ' and open one small hedge, not a directional bet.';
    if (c.indexOf('prediction') >= 0) return 'Fund ' + usd + ' on ' + name + ' and place one market position, then keep the rest for the next one.';
    if (c.indexOf('stable') >= 0) return 'Mint or deposit ' + usd + ' of the stable asset through ' + name + ' on ' + chain + ' and keep the position.';
    if (c.indexOf('rwa') >= 0) return "Mint or buy " + usd + " of the protocol's yield asset on " + chain + ' and hold it.';
    if (c.indexOf('insurance') >= 0) return 'Buy ' + usd + ' of cover from ' + name + ' on ' + chain + ' and keep the policy.';
    if (c.indexOf('risk curators') >= 0) return 'Deposit ' + usd + ' into one vault curated by ' + name + ' on ' + chain + ' and keep the shares.';
    if (c.indexOf('chain') >= 0) return 'Bridge ' + usd + ' onto ' + name + ' and use one app on it so the wallet has real activity.';
    return 'Deposit ' + usd + ' of USDC into ' + name + ' on ' + chain + ' and keep the position open.';
  }

  // Five steps before the token, five after, then the money.
  function farmFork(p, ctx) {
    var chain = chainOf(p);
    var capital = capitalFor(p.tvl_usd);
    var hold = holdDaysFor(ctx.age);
    var weeks = Math.max(1, Math.ceil(hold / 7));
    var gas = capital >= 150 ? 8 : 4;
    var name = p.name;
    var kind = ctx.kind;
    var action = actionFor(p, capital, chain);
    var exit = ctx.exit;

    if (kind === 'exchange') {
      return settle([
        'Open an account on ' + name + ' only if you already trade there, and keep the funds you farm in a wallet you hold the keys to. Cost: nothing to open. Time: 10 minutes.',
        'Move $' + capital + ' of USDC to ' + chain + ' and keep it in your own wallet, not on the exchange, so the position survives a withdrawal freeze. Cost: $' + gas + ' of gas. Time: 15 minutes.',
        'Use the exchange only for what it is: a venue. ' + name + ' is an exchange, so the thing to farm is its fee or points programme, and the terms are on its own page. Cost: trading fees. Time: 20 minutes to read them.',
        'If it runs a points or tier programme, do one qualifying trade or deposit a week for ' + hold + ' days and export the statement each month. Cost: fees on each trade. Time: 10 minutes a week.',
        'An exchange is not a launch: if it ever lists its own token, the claim is announced on its site, and you never pay a third party to claim it. Cost: nothing. Time: 5 minutes to check.',
        'When the token is announced, claim only inside the exchange\'s own app or site, signed in as yourself. Cost: network fee only. Time: 10 minutes.',
        'Keep trading on the venue for ' + hold + ' days after any claim so a tier window counts the activity. Cost: $' + capital + ' stays with you. Time: ' + hold + ' days.',
        'Sell at most a third of anything you receive at first: write the target multiple down before the price moves. Cost: trading fees. Time: 5 minutes.',
        'Move the rest off the exchange to your own wallet as soon as withdrawals open. Cost: a withdrawal fee. Time: 10 minutes.',
        'Log the account, the dates and every statement in a farm log, and review it weekly. Cost: nothing but the log. Time: 5 minutes a week.',
      ]);
    }

    if (kind === 'derivative') {
      return settle([
        'Use a fresh wallet for this position, seed offline, never the one holding long-term funds. Cost: about $0, plus gas for the first transaction. Time: 5 minutes.',
        'Fund it with $' + capital + ' on ' + chain + ' and keep a $' + gas + ' gas buffer. Cost: $' + capital + ' plus $' + gas + ' of gas. Time: 15 minutes.',
        name + ' is a wrapped or staked product, so there is no launch to farm: ' + action + ' The record: ' + recordOf(p, ctx.age) + '. Cost: the deposit plus gas. Time: 15 minutes.',
        'Hold the receipt for ' + hold + ' days and check the redemption path once: how you unwind it matters more than the yield. Cost: $' + capital + ' stays in the position. Time: ' + hold + ' days.',
        'Read the issuer\'s terms: a wrapped or staked product rarely issues a token of its own, and a points campaign belongs to the issuer, not to ' + name + '. Cost: nothing. Time: 10 minutes.',
        'If the issuer announces a claim, use only the page it publishes and check the token address against its docs and the ' + chain + ' explorer. Cost: network fee only. Time: 10 minutes.',
        'Keep the position for ' + hold + ' days after any claim so it counts in the snapshot it is measured on. Cost: the deposit stays. Time: ' + hold + ' days.',
        'Do not chase a second token for the wrapper: the value of ' + name + ' is the underlying, and a speculative pool on top of it is a different risk. Cost: none to skip. Time: 0.',
        'Unwind on a weekday with the redemption queue short, into the underlying asset, not a thin secondary market. Cost: withdrawal fee. Time: 20 minutes.',
        'Write the wallet, the dates and every transaction in a farm log so you can repeat or unwind the position. Cost: nothing but the log. Time: 5 minutes.',
      ]);
    }

    function settle(steps) {
      var n = farmNet(ctx.implied || 0, capital, weeks, planHours(steps, weeks));
      steps.push('The money: verdict ' + (ctx.call || 'WAIT') + '. A ' + (n.share * 100) + '% claim of the ' + compact(ctx.implied || 0) + ' implied value is ' + money(n.claim) + ', less ' + money(n.gas_cost) + ' of gas over ' + n.hours + ' hours: net ' + signed(n.net) + ', ' + signed(n.per_hour) + ' an hour. Clearing $' + WAGE + ' an hour takes a ' + money(n.break_even) + ' claim. Cost: the gas above. Time: the hours above.');
      return steps;
    }

    var ladder = exit
      ? 'If the token trades, sell a third at ' + exit.target_mult + 'x the implied value (' + compact(exit.target_usd) + '), a third at ' + exit.target_mult * 2 + 'x, and keep the rest: write the ladder down before the price moves. Cost: trading fees only. Time: 5 minutes a sale.'
      : 'If the token trades, sell no more than a third at first: write your target multiple down before the price moves. Cost: trading fees only. Time: 5 minutes.';
    var out = exit
      ? 'Exit the rest if TVL falls under ' + compact(exit.stop_usd) + ' for two snapshots, or after ' + exit.days + ' days with no claim, and log the wallet, the dates and every transaction in a farm log so the position can be repeated or unwound. Cost: withdrawal fee. Time: 20 minutes.'
      : 'Log the wallet, the dates, every transaction and your exit targets, and review it weekly so you can repeat or unwind. Cost: nothing but the log. Time: 5 minutes a week.';

    return settle([
      'Open a fresh wallet for this farm only, its seed backed up offline, and never reuse one that holds long-term funds. Cost: about $0, plus a few dollars of gas. Time: 5 minutes.',
      'Fund it with $' + capital + ' on ' + chain + ' and keep a $' + gas + ' gas buffer, because ' + name + ' charges fees in the chain\'s own token. Cost: $' + capital + ' of capital plus about $' + gas + ' of gas. Time: 15 minutes.',
      action + ' The record: ' + recordOf(p, ctx.age) + '. Cost: $' + capital + ' plus about $' + gas + ' of gas. Time: 15 minutes to set up.',
      'Repeat one qualifying action every week for ' + hold + ' days - a deposit, a borrow, a swap or a vote - so the activity lands in more than one snapshot. Cost: about $2 of gas a week. Time: 10 minutes a week, ' + hold + ' days in all.',
      'Before you withdraw, open ' + name + '\'s own points or rewards page, claim only from the link it publishes, and never pay to claim. Cost: nothing to check. Time: 10 minutes.',
      'At launch, claim only on ' + name + '\'s official claim page, and check the token address against its docs and the ' + chain + ' explorer before you sign. Cost: network fee only. Time: 10 minutes.',
      'Keep the farm position open for ' + hold + ' days after the claim so any multiplier or vesting window still counts it. Cost: $' + capital + ' stays deposited. Time: ' + hold + ' days.',
      ladder,
      'If ' + name + ' runs a gauge, a lock or a staking contract, stake the claimed token there and keep the receipt; otherwise hold it in this wallet. Cost: gas to stake. Time: 15 minutes.',
      out,
    ]);
  }

  return {
    DAY_MS: DAY_MS,
    clamp: clamp,
    hasToken: hasToken,
    kindOf: kindOf,
    ageDays: ageDays,
    terms: terms,
    checks: checks,
    verdict: verdict,
    exitRule: exitRule,
    exact: exact,
    compact: compact,
    pct: pct,
    farmFork: farmFork,
    capitalFor: capitalFor,
    holdDaysFor: holdDaysFor,
    claimShare: CLAIM_SHARE,
    farmEconomics: farmEconomics,
    farmNet: farmNet,
    planHours: planHours,
    deskFor: deskFor,
    verifyBoard: verifyBoard,
    chainOf: chainOf,
  };
});
