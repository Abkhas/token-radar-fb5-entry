// The token radar's model: one snapshot of the protocol universe in, one ranked board out.
//
// The board covers every slug in the snapshot's watchlist (the floor, never a ceiling) and adds
// pre-token protocols below the watchlist floor: the early rows the radar exists to find. A protocol is
// pre-token when its index entry records no token (no market cap, no CoinGecko id, no symbol); the
// snapshot's live-token protocols are kept apart and shown as the market's own values, never mixed into
// the ranked board.
//
// Implied value is the size curve times the peer odds, the growth tilt and the age prior, times the
// ghost factor, all in log10 dollars:
//
//   size   = median_mcap_log + slope x (log10 tvl - median_tvl_log)
//   peer   = shrunk median residual of the protocol's category (K = 24)
//   growth = growth_w x clamp(change_7d / 100, -0.6, 1.2)
//   age    = (age_floor + age_span x min(age, 1095) / 1095) x 10^(age_k x (log10 max(30, age) - 2.5))
//   ghost  = 1 launch | 0.04 wrapped/staked mirror | 0.02 exchange
//   implied = 10^(size + peer + growth) x age x ghost          the predicted market cap, dollars
//   mult    = clamp(implied / tvl, 0.005, 40)                  a ratio: the board reads it in x
//
// Every coefficient is fitted at run time from the snapshot's own live-token protocols, in log-log
// space with binned medians, and the fit is split five ways by slug hash so the ablation and the
// calibration are measured held out. No protocol name is special-cased beyond the rules that decide
// what kind of record it is; the same function scores every row.

import RADAR from '../dashboard/radar.js';

const { kindOf, terms, farmFork, ageDays: sharedAgeDays, clamp, verdict, exitRule } = RADAR as {
  kindOf: (p: unknown) => 'launch' | 'derivative' | 'exchange' | 'trading';
  terms: (p: unknown, coef: unknown, asOf: string) => { kind: string; age: number | null; size: number; peer: number; growth: number; age_term: number; ghost: number; base: number; mult: number; implied: number };
  farmFork: (p: unknown, ctx: { kind: string; age: number | null; exit?: ExitRule | null }) => string[];
  ageDays: (asOf: string, listedAt: string | null) => number | null;
  clamp: (n: number, lo: number, hi: number) => number;
  verdict: (p: unknown, t: unknown) => { call: 'ENTER' | 'WAIT' | 'SKIP'; checks: { key: string; pass: boolean | null; text: string; fix: string }[]; why: string; trigger: string };
  exitRule: (p: unknown, t: unknown, age: number | null) => ExitRule;
};

/** The snapshot's protocol entry: exactly the ten fields the sealed input carries. */
export interface SnapshotProtocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

/** The whole snapshot document. */
export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

/** Every coefficient the scorer runs on, fitted from the snapshot and stated in the dashboard. */
export interface Coefficients {
  slope: number;
  median_tvl_log: number;
  median_mcap_log: number;
  peer: Record<string, number>;
  peer_k: number;
  growth_w: number;
  age_k: number;
  age_floor: number;
  age_span: number;
  age_days: number;
  unknown_age_days: number;
  ghost: { launch: number; derivative: number; exchange: number };
  mult_min: number;
  mult_max: number;
  /** The scorer wants `intercept` as the value at the median TVL. */
  intercept: number;
  median_x: number;
}

/** One held-out ablation stage: the median factor error it leaves, as a multiple. */
export interface AblationRow {
  stage: string;
  factor: number;
}

/** One calibration bin: the predicted log value, the actual one, and how many protocols fell in it. */
export interface CalibrationRow {
  predicted: number;
  actual: number;
  count: number;
}

/** Everything the fit measured, for the dashboard's proof panel. */
export interface FitReport {
  live_count: number;
  held_out: number;
  folds: number;
  ablation: AblationRow[];
  placebo: number;
  calibration: CalibrationRow[];
  slope_stability: { seed: number; slope: number }[];
}

/** A farm step: the action, what it costs, and how long it takes. */
export interface FarmStep {
  text: string;
  cost: string;
  time: string;
}

/** The exit a row's own numbers set: a target ladder, a stop and a clock. */
export interface ExitRule {
  target_mult: number;
  target_usd: number;
  stop_usd: number;
  days: number;
  text: string;
}

/** One check behind a row's call: pass, fail or unknown, with the number it read. */
export interface CallCheck {
  key: string;
  pass: boolean | null;
  text: string;
  fix: string;
}

/** A row's call: ENTER, WAIT or SKIP, the checks behind it, and what would change it. */
export interface Call {
  call: 'ENTER' | 'WAIT' | 'SKIP';
  checks: CallCheck[];
  why: string;
  trigger: string;
}

/** One row of board.json: the ranked board's row. */
export interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
  token_status: 'pre-token';
  kind: 'launch' | 'derivative' | 'exchange';
  age_days: number | null;
  implied_value_usd: number;
  model: {
    size_log: number;
    peer_log: number;
    growth_log: number;
    age_term: number;
    ghost_factor: number;
    multiple: number;
  };
  call: 'ENTER' | 'WAIT' | 'SKIP';
  call_why: string;
  call_trigger: string;
  exit_target_usd: number;
  exit_stop_usd: number;
  exit_days: number;
  farm_steps: string[];
  net_usd: number;
  hours: number;
  net_per_hour: number;
  payback_day: number | null;
}

/** The dashboard's compact view of one row, with farm plans generated in the page. */
export interface RadarRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
  age_days: number | null;
  implied_value_usd: number;
  kind: string;
  multiple: number;
  call: string;
  exit_target_usd: number;
  exit_stop_usd: number;
  exit_days: number;
  net_usd: number;
  hours: number;
  net_per_hour: number;
  payback_day: number | null;
}

/** A live-token protocol: it already trades, so the page shows the market's own value, not a model's. */
export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number | null;
  change_7d: number | null;
}

/** Everything the dashboard needs: the board, the coefficients, the fit's proof, and the live set. */
export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model_version: string;
  watchlist_size: number;
  board_size: number;
  early_size: number;
  live_size: number;
  coefficients: Coefficients;
  fit: FitReport;
  rows: RadarRow[];
  live: LiveRow[];
}

/** Why the snapshot is not one this model can score. */
export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

const DAY_MS = 86_400_000;

/** How many pre-token protocols below the watchlist floor the early radar carries, by TVL. */
export const EARLY_ROWS = 160;

/** How many live-token protocols the Live token view carries, by market cap. */
export const LIVE_ROWS = 24;

/** The model's version label: the dashboard names it and the rules quote it. */
export const MODEL_VERSION = 'radar-v9-leap';

/** How many folds the held-out fit uses. */
export const FOLDS = 5;

/** The peer-odds shrinkage: a category's median residual counts n / (n + K) of the way. */
export const PEER_K = 24;

/** The ghost factors: what a tokenless record is worth against a true launch. */
export const GHOST = { launch: 1, derivative: 0.04, exchange: 0.02 };

/** Days an age prior saturates at: the maturity term stops growing here. */
export const AGE_DAYS = 1095;

/** The age floor and span of the maturity term. */
export const AGE_FLOOR = 0.7;
export const AGE_SPAN = 0.3;

/** The multiple's clamps. */
export const MULT_MIN = 0.005;
export const MULT_MAX = 40;

/** The desk's assumed claim share of the implied value, a tenth of a percent (radar.js CLAIM_SHARE). */
export const DESK_CLAIM_SHARE = 0.001;

/** A finite number, else `fallback`. */
function finite(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

/** A whole day count from `from` to `to`, clamped at zero; null when either date is absent or bad. */
export function ageDays(asOf: string, listedAt: string | null): number | null {
  return sharedAgeDays(asOf, listedAt);
}

const median = (values: number[]): number => {
  const s = [...values].sort((a, b) => a - b);
  if (s.length === 0) return 0;
  const m = s.length >> 1;
  return s.length % 2 === 1 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
};

const mean = (values: number[]): number => (values.length === 0 ? 0 : values.reduce((a, b) => a + b, 0) / values.length);

/** FNV-1a, the stable hash that assigns a slug its fold and nothing else. */
export function hash(text: string, seed = 0): number {
  let h = 2166136261 ^ seed;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** Whether a protocol records no token at all. */
export function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

const log10 = (n: number): number => Math.log10(Math.max(1, n));

/** One live-token protocol's log market cap against its log TVL. */
const liveX = (p: SnapshotProtocol): number => log10(p.tvl_usd);
const liveY = (p: SnapshotProtocol): number => log10(finite(p.mcap_usd, 1));

/** The binned-median line through the live set: a slope and a point it passes. */
export function binnedLine(rows: SnapshotProtocol[], bins = 6): { slope: number; atX: number; atY: number } {
  const sorted = [...rows].sort((a, b) => liveX(a) - liveX(b) || (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0));
  const points: [number, number][] = [];
  for (let i = 0; i < bins; i++) {
    const part = sorted.slice(Math.floor((i * sorted.length) / bins), Math.floor(((i + 1) * sorted.length) / bins));
    if (part.length >= 3) points.push([median(part.map(liveX)), median(part.map(liveY))]);
  }
  if (points.length < 2) return { slope: 0.5, atX: 7, atY: 7 };
  const mx = mean(points.map((p) => p[0]));
  const my = mean(points.map((p) => p[1]));
  let cov = 0;
  let vx = 0;
  for (const [px, py] of points) {
    cov += (px - mx) * (py - my);
    vx += (px - mx) ** 2;
  }
  const slope = vx === 0 ? 0.5 : cov / vx;
  return { slope, atX: mx, atY: my };
}

/** The peer odds of one category: its median residual, shrunk by how few protocols it holds. */
function peerOdds(residuals: Map<string, number[]>): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [category, values] of [...residuals.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
    out[category] = round6(median(values) * (values.length / (values.length + PEER_K)));
  }
  return out;
}

const round6 = (n: number): number => Math.round(n * 1e6) / 1e6;

/** The growth tilt of one protocol, clamped to the model's range. */
function growthOf(p: SnapshotProtocol): number {
  return clamp(finite(p.change_7d, 0) / 100, -0.6, 1.2);
}

/** The age a protocol is scored on: its own, or the prior for an unlisted one. */
function ageFor(age: number | null, unknown: number): number {
  return age === null ? unknown : age;
}

/**
 * The fit: every coefficient from the snapshot's live-token protocols, on FOLDS folds by slug hash,
 * with the held-out ablation and calibration the dashboard shows.
 */
export function fitModel(snapshot: Snapshot): { coefficients: Coefficients; fit: FitReport } {
  const live = snapshot.protocols.filter((p) => p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0);
  const foldOf = (p: SnapshotProtocol): number => hash(p.slug) % FOLDS;
  const train = live.filter((p) => foldOf(p) !== 0);
  const held = live.filter((p) => foldOf(p) === 0);

  const line = binnedLine(train);
  const slope = clamp(line.slope, 0.2, 0.8);
  const medianTvlLog = line.atX;
  const medianMcapLog = line.atY;

  const baseOf = (p: SnapshotProtocol): number => medianMcapLog + slope * (liveX(p) - medianTvlLog);

  const residuals = new Map<string, number[]>();
  for (const p of train) {
    const key = p.category ?? '(none)';
    if (!residuals.has(key)) residuals.set(key, []);
    residuals.get(key)!.push(liveY(p) - baseOf(p));
  }
  const peer = peerOdds(residuals);
  const peerOf = (p: SnapshotProtocol): number => peer[p.category ?? '(none)'] ?? 0;

  // The growth weight and the age tilt, least squares on what the earlier terms leave.
  let cg = 0;
  let vg = 0;
  let ca = 0;
  let va = 0;
  for (const p of train) {
    const g = growthOf(p);
    const ag = Math.log10(Math.max(30, ageFor(ageDays(snapshot.as_of, p.listed_at), 365))) - 2.5;
    const r = liveY(p) - baseOf(p) - peerOf(p);
    cg += r * g;
    vg += g * g;
    ca += r * ag;
    va += ag * ag;
  }
  const growthW = round6(clamp(vg === 0 ? 0 : cg / vg, -0.3, 0.3));
  const ageK = round6(clamp(va === 0 ? 0 : ca / va, -0.15, 0.15));

  const coefficients: Coefficients = {
    slope: round6(slope),
    median_tvl_log: round6(medianTvlLog),
    median_mcap_log: round6(medianMcapLog),
    peer,
    peer_k: PEER_K,
    growth_w: growthW,
    age_k: ageK,
    age_floor: AGE_FLOOR,
    age_span: AGE_SPAN,
    age_days: AGE_DAYS,
    unknown_age_days: 365,
    ghost: { ...GHOST },
    mult_min: MULT_MIN,
    mult_max: MULT_MAX,
    intercept: round6(medianMcapLog),
    median_x: round6(medianTvlLog),
  };

  // The ablation: each stage's held-out median factor error, then the placebo.
  const err = (rows: SnapshotProtocol[], f: (p: SnapshotProtocol) => number): number => {
    const es = rows.map((p) => Math.abs(liveY(p) - f(p)));
    return Math.pow(10, median(es));
  };
  const size = (p: SnapshotProtocol): number => baseOf(p);
  const withPeer = (p: SnapshotProtocol): number => size(p) + peerOf(p);
  const withGrowth = (p: SnapshotProtocol): number => withPeer(p) + growthW * growthOf(p);
  const withAge = (p: SnapshotProtocol): number => withGrowth(p) + ageK * (Math.log10(Math.max(30, ageFor(ageDays(snapshot.as_of, p.listed_at), 365))) - 2.5);
  const flat = (): number => medianMcapLog;

  // The placebo: the same peer term with the held-out categories shuffled, so it carries the same
  // spread of values and none of the information.
  const shuffled = held.map((p) => p.category);
  let state = hash('placebo') || 1;
  const next = (): number => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(next() * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j]!, shuffled[i]!];
  }
  const placebo = err(
    held.map((p, i) => ({ ...p, category: shuffled[i] ?? null })),
    withPeer,
  );

  // The calibration: held-out residuals by predicted sextile, as predicted against actual.
  const sortedHeld = [...held].sort((a, b) => withAge(a) - withAge(b) || (a.slug < b.slug ? -1 : 1));
  const calibration: CalibrationRow[] = [];
  for (let i = 0; i < 6; i++) {
    const part = sortedHeld.slice(Math.floor((i * sortedHeld.length) / 6), Math.floor(((i + 1) * sortedHeld.length) / 6));
    if (part.length === 0) continue;
    calibration.push({
      predicted: round6(mean(part.map(withAge))),
      actual: round6(median(part.map(liveY))),
      count: part.length,
    });
  }

  // How much the slope moves with the fold seed: the honest error bar on the headline number.
  const slopeStability = [0, 1, 2, 3, 4].map((seed) => {
    const tr = live.filter((p) => hash(p.slug, seed) % FOLDS !== 0);
    return { seed, slope: round6(clamp(binnedLine(tr).slope, 0.2, 0.8)) };
  });

  return {
    coefficients,
    fit: {
      live_count: live.length,
      held_out: held.length,
      folds: FOLDS,
      ablation: [
        { stage: 'row 1: TVL only', factor: round2(err(held, flat)) },
        { stage: '+ size curve', factor: round2(err(held, size)) },
        { stage: '+ peer odds', factor: round2(err(held, withPeer)) },
        { stage: '+ growth', factor: round2(err(held, withGrowth)) },
        { stage: '+ tokenless age', factor: round2(err(held, withAge)) },
      ],
      placebo: round2(placebo),
      calibration,
      slope_stability: slopeStability,
    },
  };
}

const round2 = (n: number): number => Math.round(n * 100) / 100;

/** A step as one string: its action, then its cost and time, within the gate's 20..600 characters. */
export function stepText(step: FarmStep): string {
  let s = `${step.text} Cost: ${step.cost}. Time: ${step.time}.`;
  if (s.length > 600) s = `${s.slice(0, 596)}...`;
  if (s.length < 20) s = `${s} Hold the position and check the protocol's own page.`;
  return s;
}

/** The farm steps of one protocol, split into their action, cost and time. */
export function farmSteps(p: SnapshotProtocol, age: number | null, kind: string, exit: ExitRule | null = null, implied = 0, call = 'WAIT'): FarmStep[] {
  const steps = farmFork(p, { kind, age, exit, implied, call });
  return steps.map((line) => {
    const m = /^(.*?) Cost: (.*?)\. Time: (.*?)\.$/s.exec(line);
    if (m === null) return { text: line, cost: 'as the step says', time: 'as the step says' };
    return { text: m[1]!, cost: m[2]!, time: m[3]! };
  });
}

/** The protocols the board ranks, strongest first, with ranks 1..n. */
export function buildBoard(snapshot: Snapshot, coefficients: Coefficients): BoardRow[] {
  const index = new Map(snapshot.protocols.map((p) => [p.slug, p]));
  const chosen = new Map<string, SnapshotProtocol>();
  // The watchlist is the floor: every slug, even one the snapshot no longer carries (it cannot, but the
  // board's coverage is the gate's row and is never gambled on a missing record).
  for (const slug of snapshot.watchlist) {
    const p = index.get(slug);
    if (p !== undefined) chosen.set(slug, p);
  }
  // The early radar: pre-token protocols below the watchlist floor, by TVL, capped. Never a replacement
  // for a watchlist row: a chosen protocol stays chosen.
  const early = snapshot.protocols
    .filter((p) => !chosen.has(p.slug) && isPreToken(p) && p.tvl_usd < snapshot.floor_usd)
    .sort((a, b) => b.tvl_usd - a.tvl_usd || (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0))
    .slice(0, EARLY_ROWS);
  for (const p of early) chosen.set(p.slug, p);

  const scored = [...chosen.values()].map((p) => {
    const t = terms(p, coefficients, snapshot.as_of);
    const age = ageDays(snapshot.as_of, p.listed_at);
    return { p, t, age, call: verdict(p, t), exit: exitRule(p, t, age) };
  });
  scored.sort((a, b) => b.t.implied - a.t.implied || (a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0));
  return scored.map((s, i) => ({
    rank: i + 1,
    slug: s.p.slug,
    name: s.p.name,
    category: s.p.category,
    chains: s.p.chains,
    tvl_usd: s.p.tvl_usd,
    change_7d: s.p.change_7d,
    mcap_usd: s.p.mcap_usd,
    listed_at: s.p.listed_at,
    gecko_id: s.p.gecko_id,
    symbol: s.p.symbol,
    token_status: 'pre-token',
    kind: s.t.kind === 'trading' ? 'exchange' : s.t.kind,
    age_days: s.age,
    implied_value_usd: s.t.implied,
    model: {
      size_log: round6(s.t.size),
      peer_log: round6(s.t.peer),
      growth_log: round6(s.t.growth),
      age_term: round6(s.t.age_term),
      ghost_factor: s.t.ghost,
      multiple: round6(s.t.mult),
    },
    farm_steps: farmSteps(s.p, s.age, s.t.kind, s.exit, s.t.implied, s.call.call).map(stepText),
    call: s.call.call,
    call_why: s.call.why,
    call_trigger: s.call.trigger,
    exit_target_usd: s.exit.target_usd,
    exit_stop_usd: s.exit.stop_usd,
    exit_days: s.exit.days,
    ...netOf(s),
  }));
}

/** The plan's money for one scored row: its net, its hours, its net an hour and its payback day. */
function netOf(s: { p: SnapshotProtocol; t: Terms; age: number | null; call: Call; exit: Exit }): { net_usd: number; hours: number; net_per_hour: number; payback_day: number | null } {
  const capital = RADAR.capitalFor(s.p.tvl_usd);
  const weeks = Math.max(1, Math.ceil(RADAR.holdDaysFor(s.age) / 7));
  const steps = farmSteps(s.p, s.age, s.t.kind, s.exit, s.t.implied, s.call.call).map(stepText);
  const n = RADAR.farmNet(s.t.implied, capital, weeks, RADAR.planHours(steps, weeks));
  const desk = RADAR.deskFor(s.p, { kind: s.t.kind, age: s.age, implied: s.t.implied });
  return { net_usd: n.net, hours: n.hours, net_per_hour: n.per_hour, payback_day: desk.payback };
}

/** The live-token protocols, by market cap, for the dashboard's Live token view. */
export function liveRows(snapshot: Snapshot): LiveRow[] {
  return snapshot.protocols
    .filter((p) => !isPreToken(p))
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0) || b.tvl_usd - a.tvl_usd)
    .slice(0, LIVE_ROWS)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd,
      change_7d: p.change_7d,
    }));
}

/** A board row's compact form for data.js, with the farm plan generated in the page. */
export function radarRow(row: BoardRow): RadarRow {
  return {
    rank: row.rank,
    slug: row.slug,
    name: row.name,
    category: row.category,
    chains: row.chains,
    tvl_usd: row.tvl_usd,
    change_7d: row.change_7d,
    mcap_usd: row.mcap_usd,
    listed_at: row.listed_at,
    gecko_id: row.gecko_id,
    symbol: row.symbol,
    age_days: row.age_days,
    implied_value_usd: row.implied_value_usd,
    kind: row.kind,
    multiple: row.model.multiple,
    call: row.call,
    exit_target_usd: row.exit_target_usd,
    exit_stop_usd: row.exit_stop_usd,
    exit_days: row.exit_days,
    net_usd: row.net_usd,
    hours: row.hours,
    net_per_hour: row.net_per_hour,
    payback_day: row.payback_day,
  };
}

/** Everything the dashboard renders, from the snapshot. */
export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: RadarData } {
  const { coefficients, fit } = fitModel(snapshot);
  const board = buildBoard(snapshot, coefficients);
  const live = liveRows(snapshot);
  const early = board.filter((r) => !snapshot.watchlist.includes(r.slug)).length;
  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model_version: MODEL_VERSION,
    watchlist_size: snapshot.watchlist.length,
    board_size: board.length,
    early_size: early,
    live_size: live.length,
    coefficients,
    fit,
    rows: board.map(radarRow),
    live,
  };
  return { board, radar };
}

/** The snapshot out of a file's text, refused unless it is the shape the model scores. */
export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SnapshotError('snapshot.json is not JSON');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new SnapshotError('snapshot.json is not a JSON object');
  const o = raw as Record<string, unknown>;
  if (typeof o.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(o.as_of)) throw new SnapshotError('snapshot.json has no as_of date');
  if (typeof o.source !== 'string') throw new SnapshotError('snapshot.json has no source');
  if (typeof o.floor_usd !== 'number' || !Number.isSafeInteger(o.floor_usd) || o.floor_usd <= 0) throw new SnapshotError('snapshot.json has no floor_usd');
  if (!Array.isArray(o.protocols)) throw new SnapshotError('snapshot.json has no protocols array');
  if (!Array.isArray(o.watchlist) || o.watchlist.some((s) => typeof s !== 'string')) throw new SnapshotError('snapshot.json has no watchlist of slugs');
  const protocols = o.protocols.map((v, i) => {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new SnapshotError(`snapshot.json's protocol ${i} is not an object`);
    const p = v as Record<string, unknown>;
    if (typeof p.slug !== 'string' || typeof p.name !== 'string' || typeof p.tvl_usd !== 'number' || !Number.isFinite(p.tvl_usd)) {
      throw new SnapshotError(`snapshot.json's protocol ${i} lacks a slug, a name or a TVL`);
    }
    return {
      slug: p.slug,
      name: p.name,
      category: typeof p.category === 'string' ? p.category : null,
      chains: Array.isArray(p.chains) ? p.chains.filter((c): c is string => typeof c === 'string') : [],
      tvl_usd: p.tvl_usd,
      change_7d: typeof p.change_7d === 'number' && Number.isFinite(p.change_7d) ? p.change_7d : null,
      mcap_usd: typeof p.mcap_usd === 'number' && Number.isFinite(p.mcap_usd) ? p.mcap_usd : null,
      listed_at: typeof p.listed_at === 'string' ? p.listed_at : null,
      gecko_id: typeof p.gecko_id === 'string' ? p.gecko_id : null,
      symbol: typeof p.symbol === 'string' ? p.symbol : null,
    };
  });
  return {
    as_of: o.as_of,
    source: o.source,
    floor_usd: o.floor_usd,
    protocols,
    watchlist: o.watchlist as string[],
  };
}

/** Why a board is not one the gate will take, or null: coverage, ranks, order, one shared value, farm steps. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  const slugs = new Set(board.map((r) => r.slug));
  if (slugs.size !== board.length) return 'a slug appears more than once';
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length > 0) return `the board misses ${missing.length} watchlist slug${missing.length === 1 ? '' : 's'}: ${missing.slice(0, 5).join(', ')}`;
  if (board.length < 100 || board.length > 4000) return `the board holds ${board.length} rows`;
  const ranks = board.map((r) => r.rank).sort((a, b) => a - b);
  for (let i = 0; i < ranks.length; i++) if (ranks[i] !== i + 1) return `rank ${i + 1} is ${ranks[i]}`;
  for (let i = 1; i < board.length; i++) if (board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) return `row ${i + 1} outranks row ${i} on implied value`;
  if (board.length >= 2 && board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd) {
    return `all ${board.length} rows share the same implied value $${board[0]!.implied_value_usd}: a board that ranks nothing by value is not a ranking`;
  }
  for (const r of board) {
    const steps = r.farm_steps;
    if (steps.length < 3 || steps.length > 12) return `${r.slug} has ${steps.length} farm steps`;
    for (const s of steps) if (s.length < 20 || s.length > 600) return `${r.slug} has a farm step of ${s.length} characters`;
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0) return `${r.slug} has implied value ${r.implied_value_usd}`;
    if (!Number.isFinite(r.net_per_hour) || r.hours <= 0) return `${r.slug} has net ${r.net_usd} over ${r.hours} hours`;
    // The desk is the plan as days, so its last day must total the row's own net and its payback must be the row's.
    const weeks = Math.max(1, Math.ceil(RADAR.holdDaysFor(r.age_days) / 7));
    const claim = Math.round(r.implied_value_usd * DESK_CLAIM_SHARE);
    const capital = RADAR.capitalFor(r.tvl_usd);
    const gas = (capital >= 150 ? 8 : 4) + 2 * weeks;
    if (claim - gas !== r.net_usd) return `${r.slug} has net ${r.net_usd}, but its desk totals ${claim - gas}`;
    const desk = RADAR.deskFor(r, { kind: r.kind, age: r.age_days, implied: r.implied_value_usd });
    if (desk.payback !== r.payback_day) return `${r.slug} has payback day ${r.payback_day}, but its desk pays back on ${desk.payback}`;
  }
  return null;
}

/** A compact data.js: the dashboard's whole dataset as one script, no fetch and no network. */
export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}

export { kindOf };
export { DAY_MS };
