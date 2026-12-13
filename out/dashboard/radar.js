// The radar's one scorer and its farm-plan fork, shared by the board and the page.
//
// main.ts imports this file to write board.json, and dashboard/index.html loads it before app.js,
// so the page runs the same arithmetic it shows: one formula, no second copy to drift from.
// It is a UMD module: a browser global (FARM) or a Node module (module.exports), with no
// dependency on either and no network.
//
//   score(protocol, coef, asOf)  the multiple and the implied value of one pre-token protocol,
//                                with each term of the formula kept apart
//   verdict(protocol, terms)     ENTER | WAIT | SKIP, from three checks the record shows
//   exitRule(protocol, terms,age) a target, a stop and a clock, each from the row's own numbers
//   farmFork(protocol, ctx)      ten farm steps: five before the token, five after it
//   kindOf(protocol)             launch | derivative | exchange | trading
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.FARM = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var DAY_MS = 86400000;

  function clamp(n, lo, hi) {
    return Math.min(hi, Math.max(lo, n));
  }

  // ---------------------------------------------------------------- the record

  // DefiLlama's version-marker rule: a name ending in a release is a pool of another protocol.
  var VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
  var EXCHANGE = /^(binance|coinbase|bybit|kraken|bitget|okx|bitfinex|gemini)/i;
  var WRAPPED = /wrapped|staked|staking/i;
  var MIRROR_CATEGORY = { Bridge: 1, 'Canonical Bridge': 1, 'Liquid Staking': 1, 'Liquid Restaking': 1, 'Restaked BTC': 1, CEX: 1 };

  function hasToken(p) {
    return p.mcap_usd !== null || p.gecko_id !== null || p.symbol !== null;
  }

  // What a pre-token protocol is: a launch waiting to happen, a wrapped or staked mirror of a
  // token that trades, or an exchange that already has its own token elsewhere.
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

  // ---------------------------------------------------------------- the formula
  //
  //   size   = intercept + slope x (log10 tvl - median tvl)   the fitted size curve, log10 dollars
  //   peer   = shrunk median residual of the protocol's category
  //   growth = growth weight x clamp(change_7d / 100, -0.6, 1.2)
  //   age    = age floor + age span x min(age, age days) / age days   a prior, not a fit
  //   ghost  = the kind's factor: 1 for a launch, small for a mirror or an exchange
  //   mult   = clamp(10^(size+peer+growth) x age, min, max) x ghost
  //   implied = tvl x mult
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
    var base = clamp(Math.pow(10, size + peer + growth) * ageTerm, coef.mult_min, coef.mult_max);
    var mult = base * ghost;
    return {
      kind: kind,
      age: age,
      size: size,
      peer: peer,
      growth: growth,
      age_term: ageTerm,
      ghost: ghost,
      base: base,
      mult: mult,
      implied: Math.max(1, Math.round(p.tvl_usd * mult)),
    };
  }

  // ---------------------------------------------------------------- money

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

  // ---------------------------------------------------------------- the farm fork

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

  // ---------------------------------------------------------------- the call: enter, wait or skip
  //
  // Three checks, each read off the record, each pass, fail or unknown with its own number:
  //   growth  the seven-day change is not negative
  //   age     the protocol is at least 180 days old, so its TVL has a history
  //   odds    the peer odds of its category are not negative
  // A launch-kind record that passes all three is an ENTER, one that passes any is a WAIT, and one
  // that passes none, or is a mirror or an exchange, is a SKIP: only a launch has a claim to farm.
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

  // The exit: a target, a stop and a clock. The target is a multiple of the implied value, the stop
  // is TVL under 65% of today's for two snapshots, and the clock is the hold the age already sets.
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

  // The one action a category asks for, in the words a farmer can follow.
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

  // The ten steps: five before the token exists, five after it launches. Each says what it
  // costs and how long it takes, and each is derived from the protocol's own record.
  function farmFork(p, ctx) {
    var chain = chainOf(p);
    var capital = capitalFor(p.tvl_usd);
    var hold = holdDaysFor(ctx.age);
    var gas = capital >= 150 ? 8 : 4;
    var name = p.name;
    var kind = ctx.kind;
    var action = actionFor(p, capital, chain);
    var exit = ctx.exit;

    if (kind === 'exchange') {
      return [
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
      ];
    }

    if (kind === 'derivative') {
      return [
        'Use a fresh wallet for this position, with its seed offline, and never the wallet that holds your long-term funds. Cost: about $0, plus gas for the first transaction. Time: 5 minutes.',
        'Fund it with $' + capital + ' on ' + chain + ' and keep a $' + gas + ' gas buffer. Cost: $' + capital + ' plus $' + gas + ' of gas. Time: 15 minutes.',
        name + ' is a wrapped or staked product, so there is no launch to farm: ' + action + ' Cost: the deposit plus gas. Time: 15 minutes.',
        'Hold the receipt for ' + hold + ' days and check the redemption path once: how you unwind it matters more than the yield. Cost: $' + capital + ' stays in the position. Time: ' + hold + ' days.',
        'Read the issuer\'s terms: a wrapped or staked product rarely issues a token of its own, and a points campaign belongs to the issuer, not to ' + name + '. Cost: nothing. Time: 10 minutes.',
        'If the issuer announces a claim, use only the page it publishes and check the token address against its docs and the ' + chain + ' explorer. Cost: network fee only. Time: 10 minutes.',
        'Keep the position for ' + hold + ' days after any claim so it counts in the snapshot it is measured on. Cost: the deposit stays. Time: ' + hold + ' days.',
        'Do not chase a second token for the wrapper: the value of ' + name + ' is the underlying, and a speculative pool on top of it is a different risk. Cost: none to skip. Time: 0.',
        'Unwind on a weekday with the redemption queue short, and convert back to the underlying asset rather than a thin secondary market. Cost: withdrawal fee. Time: 20 minutes.',
        'Write the wallet, the dates and every transaction in a farm log so you can repeat or unwind the position. Cost: nothing but the log. Time: 5 minutes.',
      ];
    }

    var ladder = exit
      ? 'If the token trades, sell a third at ' + exit.target_mult + 'x the implied value (' + compact(exit.target_usd) + '), a third at ' + exit.target_mult * 2 + 'x, and keep the rest: write the ladder down before the price moves. Cost: trading fees only. Time: 5 minutes a sale.'
      : 'If the token trades, sell no more than a third at first: write your target multiple down before the price moves. Cost: trading fees only. Time: 5 minutes.';
    var out = exit
      ? 'Exit the rest if TVL falls under ' + compact(exit.stop_usd) + ' for two snapshots, or after ' + exit.days + ' days with no claim, and log the wallet, the dates and every transaction in a farm log so the position can be repeated or unwound. Cost: withdrawal fee. Time: 20 minutes.'
      : 'Log the wallet, the dates, every transaction and your exit targets in a farm log, and review it weekly so you can repeat or unwind the position. Cost: nothing but the log. Time: 5 minutes a week.';

    return [
      'Open a fresh wallet for this farm only, back up its seed offline, and never reuse a wallet that holds long-term funds. Cost: about $0, plus a few dollars of gas for the first transaction. Time: 5 minutes.',
      'Fund it with $' + capital + ' on ' + chain + ' and keep a $' + gas + ' gas buffer, because ' + name + ' charges fees in the chain\'s own token. Cost: $' + capital + ' of capital plus about $' + gas + ' of gas. Time: 15 minutes.',
      action + ' Cost: $' + capital + ' plus about $' + gas + ' of gas. Time: 15 minutes to set up.',
      'Repeat one qualifying action every week for ' + hold + ' days - a deposit, a borrow, a swap or a vote - so the activity lands in more than one snapshot. Cost: about $2 of gas a week. Time: 10 minutes a week, ' + hold + ' days in all.',
      'Before you withdraw, open ' + name + '\'s own points or rewards page, claim only from the link it publishes, and never pay to claim. Cost: nothing to check. Time: 10 minutes.',
      'At launch, claim only on ' + name + '\'s official claim page, and check the token address against its docs and the ' + chain + ' explorer before you sign. Cost: network fee only. Time: 10 minutes.',
      'Keep the farm position open for ' + hold + ' days after the claim so any multiplier or vesting window still counts it. Cost: $' + capital + ' stays deposited. Time: ' + hold + ' days.',
      ladder,
      'If ' + name + ' runs a gauge, a lock or a staking contract, stake the claimed token there and keep the receipt; otherwise hold it in this wallet. Cost: gas to stake. Time: 15 minutes.',
      out,
    ];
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
    chainOf: chainOf,
  };
});
