// Token Launch Radar entry 3 — model.
//
// Implied value is fitted at runtime from the snapshot's own tokened protocols (the comps):
// every protocol that already trades (mcap_usd > 0) is a comparable whose market cap the model
// must explain from snapshot fields only (TVL, 7d growth, age, chains, category family).
// The fitted curve is then applied to pre-token protocols: what a token would be worth if the
// protocol's record stayed as it is.
//
// Model family: ridge regression of log(mcap) on
//   ltc = log(tvl_usd + K) - 19          (shifted log size; K softens the small-TVL end)
//   ga  = asinh(change_7d / 10)          (7d growth, heavy-tail safe)
//   la  = log1p(age_days), am = age-missing flag
//   nc  = log1p(#chains), eth/sol/btc chain flags
//   family offsets (11 category families, ridge-shrunk)
// fitted with Huber IRLS so outlier market caps do not bend the curve.
//
// Procedure (deterministic, self-validating): a small grid of candidates (feature set x K x
// family-shrinkage) is scored by inner 3x5-fold cross-validation on the comps (folds are a
// hash of the slug, so every run picks the same folds). The eight best candidates form an
// ensemble whose prediction is their median. The program also measures itself honestly:
// an outer 5-fold run of the whole procedure (selection included) gives the held-out median
// log error, and an expanding-window run over listed_at order gives the walk-forward median
// log error. Both numbers ship in data.js and are stated on the dashboard.
//
// Prediction band: the comps' residual quantiles (10th/90th percentile of log residuals)
// give every board row a low-high band around its implied value.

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

export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

const DAY_MS = 86_400_000;

export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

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
  return { as_of: o.as_of, source: o.source, floor_usd: o.floor_usd, protocols, watchlist: o.watchlist as string[] };
}

// ---------------------------------------------------------------- families

const FAMILY_OF: Record<string, string> = {
  Lending: 'Lend', 'Uncollateralized Lending': 'Lend', CDP: 'Lend', 'Collateral Management': 'Lend',
  Dexs: 'Dex',
  Yield: 'Yield', 'Yield Aggregator': 'Yield', 'Leveraged Farming': 'Yield', 'Liquidity Manager': 'Yield',
  'Risk Curators': 'Yield', 'Onchain Capital Allocator': 'Yield',
  'Liquid Staking': 'Stake', 'Liquid Restaking': 'Stake', Restaking: 'Stake', 'Staking Pool': 'Stake', 'Restaked BTC': 'Stake',
  Bridge: 'Bridge', 'Canonical Bridge': 'Bridge', 'Cross Chain Bridge': 'Bridge',
  CEX: 'CEX', RWA: 'RWA',
  'Basis Trading': 'Deriv', Derivatives: 'Deriv', Options: 'Deriv', 'Prediction Market': 'Deriv',
  Indexes: 'Index',
  'Dual-Token Stablecoin': 'Stable', Stablecoin: 'Stable',
};
export const FAMILIES = ['Lend', 'Dex', 'Yield', 'Stake', 'Bridge', 'CEX', 'RWA', 'Deriv', 'Index', 'Stable', 'Other'];
export function familyOf(p: SnapshotProtocol): string {
  return FAMILY_OF[p.category ?? ''] ?? 'Other';
}

// ---------------------------------------------------------------- regression

interface Cand {
  spec: string; // subset of 'g' growth, 'a' age, 'n' chains, 'f' family offsets
  K: number;
  fpen: number;
}

const CANDIDATES: Cand[] = [];
for (const spec of ['f', 'gf', 'gnf', 'gfa']) {
  for (const K of [1.2e8, 2e8, 3e8, 5e8]) {
    for (const fpen of [1.5, 3, 5]) CANDIDATES.push({ spec, K, fpen });
  }
}
for (const spec of ['gfF', 'gfc']) {
  for (const K of [2e8, 3e8, 5e8]) {
    for (const fpen of [3, 5]) CANDIDATES.push({ spec, K, fpen });
  }
}
for (const spec of ['gf', 'f']) {
  for (const fpen of [3, 5]) CANDIDATES.push({ spec, K: 8e8, fpen });
}
const TOP_K = 8;
const HUBER_ITERS = 12;

interface Fitted {
  cand: Cand;
  beta: number[];
  cats: string[];
  innerScore: number;
}

function design(p: SnapshotProtocol, asOf: string, cand: Cand, cats: string[]): { x: number[]; pen: number[] } {
  const ltc = Math.log(p.tvl_usd + cand.K) - 19;
  const g = p.change_7d ?? 0;
  const ga = Math.asinh(g / 10);
  const age = ageDays(asOf, p.listed_at);
  const la = Math.log1p(age ?? 365);
  const x: number[] = [1, ltc];
  const pen: number[] = [0, 0.01];
  if (cand.spec.includes('g')) { x.push(ga); pen.push(0.3); }
  if (cand.spec.includes('a')) { x.push(la - 5.5, age === null ? 1 : 0); pen.push(2, 2); }
  if (cand.spec.includes('n')) {
    x.push(Math.log1p(p.chains.length), p.chains.includes('Ethereum') ? 1 : 0, p.chains.includes('Solana') ? 1 : 0, p.chains.includes('Bitcoin') ? 1 : 0);
    pen.push(0.5, 0.8, 0.8, 0.8);
  }
  if (cand.spec.includes('f')) {
    const fam = familyOf(p);
    for (let i = 1; i < FAMILIES.length; i++) { x.push(fam === FAMILIES[i] ? 1 : 0); pen.push(cand.fpen); }
  }
  if (cand.spec.includes('F')) {
    const fam = familyOf(p);
    for (let i = 1; i < FAMILIES.length; i++) { x.push(fam === FAMILIES[i] ? ltc : 0); pen.push(6); }
  }
  if (cand.spec.includes('c')) {
    for (const c of cats) { x.push((p.category ?? 'Other') === c ? 1 : 0); pen.push(8); }
  }
  return { x, pen };
}

/** Solve A beta = b for symmetric positive definite A (Gaussian elimination, partial pivot). */
function solve(A: number[][], b: number[]): number[] {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]!]);
  for (let col = 0; col < n; col++) {
    let piv = col;
    for (let r = col + 1; r < n; r++) if (Math.abs(M[r]![col]!) > Math.abs(M[piv]![col]!)) piv = r;
    if (piv !== col) { const t = M[col]!; M[col] = M[piv]!; M[piv] = t; }
    const d = M[col]![col]!;
    for (let r = col + 1; r < n; r++) {
      const f = M[r]![col]! / d;
      if (f === 0) continue;
      for (let c = col; c <= n; c++) M[r]![c]! -= f * M[col]![c]!;
    }
  }
  const beta = new Array<number>(n).fill(0);
  for (let r = n - 1; r >= 0; r--) {
    let s = M[r]![n]!;
    for (let c = r + 1; c < n; c++) s -= M[r]![c]! * beta[c]!;
    beta[r] = s / M[r]![r]!;
  }
  return beta;
}

function median(values: number[]): number {
  const s = [...values].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}

function fitCand(train: SnapshotProtocol[], asOf: string, cand: Cand): Fitted {
  const counts = new Map<string, number>();
  for (const p of train) counts.set(p.category ?? 'Other', (counts.get(p.category ?? 'Other') ?? 0) + 1);
  const cats = [...counts.entries()].filter(([, n]) => n >= 4).map(([c]) => c).sort();
  const X: number[][] = [];
  let pen: number[] = [];
  for (const p of train) {
    const d = design(p, asOf, cand, cats);
    X.push(d.x);
    pen = d.pen;
  }
  const y = train.map((p) => Math.log(p.mcap_usd!));
  const dim = pen.length;
  let w = new Array<number>(train.length).fill(1);
  let beta = new Array<number>(dim).fill(0);
  for (let iter = 0; iter < HUBER_ITERS; iter++) {
    const A: number[][] = Array.from({ length: dim }, () => new Array<number>(dim).fill(0));
    const b = new Array<number>(dim).fill(0);
    for (let i = 0; i < train.length; i++) {
      const xi = X[i]!;
      const wi = w[i]!;
      for (let r = 0; r < dim; r++) {
        b[r]! += wi * xi[r]! * y[i]!;
        for (let c = 0; c < dim; c++) A[r]![c]! += wi * xi[r]! * xi[c]!;
      }
    }
    for (let r = 0; r < dim; r++) A[r]![r]! += pen[r]!;
    beta = solve(A, b);
    const resid = y.map((yi, i) => yi - X[i]!.reduce((s, v, j) => s + v * beta[j]!, 0));
    const med = median(resid);
    const mad = median(resid.map((r) => Math.abs(r - med)));
    const s = 1.4826 * mad + 1e-9;
    const k = 1.345 * s;
    w = resid.map((r) => Math.min(1, k / Math.max(Math.abs(r), 1e-9)));
  }
  return { cand, beta, cats, innerScore: Number.NaN };
}

function predict(f: Fitted, p: SnapshotProtocol, asOf: string): number {
  const { x } = design(p, asOf, f.cand, f.cats);
  return x.reduce((s, v, j) => s + v * f.beta[j]!, 0);
}

/** FNV-1a hash of slug+tag, folded to 0..4: deterministic CV folds. */
function foldOf(slug: string, tag: string): number {
  let h = 0x811c9dc5;
  const s = slug + tag;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0) % 5;
}

function innerScore(train: SnapshotProtocol[], asOf: string, cand: Cand): number {
  const errs: number[] = [];
  for (const tag of ['a', 'b', 'c']) {
    for (let f = 0; f < 5; f++) {
      const itr = train.filter((p) => foldOf(p.slug, tag) !== f);
      const ite = train.filter((p) => foldOf(p.slug, tag) === f);
      const m = fitCand(itr, asOf, cand);
      for (const p of ite) errs.push(Math.abs(predict(m, p, asOf) - Math.log(p.mcap_usd!)));
    }
  }
  return median(errs);
}

export interface Model {
  members: Fitted[];
  predictLog: (p: SnapshotProtocol) => number;
  bandLo: number; // log-residual 10th percentile on comps
  bandHi: number; // log-residual 90th percentile on comps
  r2: number;
  heldOut: number;
  walkForward: number;
  comps: number;
  familyComps: Record<string, { n: number; medianRatio: number }>;
}

function procedure(train: SnapshotProtocol[], asOf: string): Fitted[] {
  const scored = CANDIDATES.map((cand) => ({ cand, score: innerScore(train, asOf, cand) }));
  scored.sort((a, b) => a.score - b.score || (a.cand.spec < b.cand.spec ? -1 : 1) || a.cand.K - b.cand.K || a.cand.fpen - b.cand.fpen);
  return scored.slice(0, TOP_K).map(({ cand, score }) => {
    const f = fitCand(train, asOf, cand);
    f.innerScore = score;
    return f;
  });
}

function ensemblePredict(members: Fitted[], p: SnapshotProtocol, asOf: string): number {
  return median(members.map((m) => predict(m, p, asOf)));
}

/** Fit the model on the snapshot's tokened comps and validate the whole procedure. */
export function fitModel(snapshot: Snapshot): Model {
  const asOf = snapshot.as_of;
  const comps = snapshot.protocols.filter((p) => p.mcap_usd !== null && p.mcap_usd > 0);
  const members = procedure(comps, asOf);
  const predictLog = (p: SnapshotProtocol) => ensemblePredict(members, p, asOf);

  // In-sample fit quality + residual band.
  const y = comps.map((p) => Math.log(p.mcap_usd!));
  const yHat = comps.map(predictLog);
  const yMean = y.reduce((s, v) => s + v, 0) / y.length;
  const ssRes = y.reduce((s, v, i) => s + (v - yHat[i]!) ** 2, 0);
  const ssTot = y.reduce((s, v) => s + (v - yMean) ** 2, 0);
  const r2 = 1 - ssRes / ssTot;
  const resid = y.map((v, i) => v - yHat[i]!).sort((a, b) => a - b);
  const q = (f: number) => resid[Math.min(resid.length - 1, Math.max(0, Math.floor(f * resid.length)))]!;

  // Held-out: outer 5-fold, whole procedure (selection included) inside each fold.
  const hoErrs: number[] = [];
  for (let f = 0; f < 5; f++) {
    const tr = comps.filter((p) => foldOf(p.slug, 'outer') !== f);
    const te = comps.filter((p) => foldOf(p.slug, 'outer') === f);
    const ms = procedure(tr, asOf);
    for (const p of te) hoErrs.push(Math.abs(ensemblePredict(ms, p, asOf) - Math.log(p.mcap_usd!)));
  }
  const heldOut = median(hoErrs);

  // Walk-forward: expanding window over listed_at order, procedure refit per window.
  const dated = comps.filter((p) => p.listed_at !== null).sort((a, b) => (a.listed_at! < b.listed_at! ? -1 : a.listed_at! > b.listed_at! ? 1 : a.slug < b.slug ? -1 : 1));
  const start = Math.floor(dated.length / 2);
  const chunk = Math.floor((dated.length - start) / 5);
  const wfErrs: number[] = [];
  for (let i = 0; i < 5; i++) {
    const tr = dated.slice(0, start + i * chunk);
    const te = i < 4 ? dated.slice(start + i * chunk, start + (i + 1) * chunk) : dated.slice(start + i * chunk);
    if (te.length === 0) continue;
    const ms = procedure(tr, asOf);
    for (const p of te) wfErrs.push(Math.abs(ensemblePredict(ms, p, asOf) - Math.log(p.mcap_usd!)));
  }
  const walkForward = median(wfErrs);

  const familyComps: Model['familyComps'] = {};
  for (const fam of FAMILIES) {
    const rows = comps.filter((p) => familyOf(p) === fam);
    familyComps[fam] = { n: rows.length, medianRatio: rows.length ? median(rows.map((p) => p.mcap_usd! / p.tvl_usd)) : 0 };
  }

  return { members, predictLog, bandLo: q(0.1), bandHi: q(0.9), r2, heldOut, walkForward, comps: comps.length, familyComps };
}

// ---------------------------------------------------------------- board

const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;

export function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

// A wrapped, staked or bridged product of a token that already trades is not a protocol
// waiting on a launch of its own (the snapshot's watchlist rule): such products are kept off
// the board at every size, not only above the floor.
const PRODUCT_CATEGORIES = new Set(['Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX']);
const PRODUCT_WORD = /\b(wrapped|staked|staking)\b/i;
const EXCHANGE_PREFIX = /^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/;

export function isNamedProduct(p: SnapshotProtocol): boolean {
  return PRODUCT_WORD.test(p.name) || EXCHANGE_PREFIX.test(p.name);
}

/**
 * Rankable for the board: pre-token, not a versioned pool, not a named wrapped/staked
 * product of a tokened parent. A bridge or liquid-staking protocol below the watchlist
 * floor is still an early protocol that may launch its own token, so product categories
 * are excluded only at or above the floor, where the big wrapped products live.
 */
export function isRankable(p: SnapshotProtocol, floorUsd: number): boolean {
  if (!isPreToken(p) || VERSIONED.test(p.name) || isNamedProduct(p)) return false;
  if (p.category !== null && PRODUCT_CATEGORIES.has(p.category) && p.tvl_usd >= floorUsd) return false;
  return true;
}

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
  age_days: number | null;
  implied_value_usd: number;
  watchlist: boolean;
  model: {
    family: string;
    value_low_usd: number;
    value_high_usd: number;
    ratio_to_tvl: number;
  };
  farm_steps: string[];
}

export interface RadarRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  family: string;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  age_days: number | null;
  implied_value_usd: number;
  value_low_usd: number;
  value_high_usd: number;
  watchlist: boolean;
  farm_steps: string[];
}

export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number | null;
  change_7d: number | null;
}

export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model_version: string;
  watchlist_size: number;
  board_size: number;
  early_size: number;
  live_size: number;
  validation: {
    comps: number;
    r2: number;
    held_out_median_log_err: number;
    walk_forward_median_log_err: number;
    band_lo: number;
    band_hi: number;
    equation: string;
    members: { spec: string; K: number; fpen: number; inner: number; beta: number[] }[];
    families: string[];
    family_comps: Record<string, { n: number; medianRatio: number }>;
  };
  rows: RadarRow[];
  live: LiveRow[];
}

export const MODEL_VERSION = 'radar-3';
export const BOARD_CAP = 320;
export const LIVE_ROWS = 24;

const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;

export function buildBoard(snapshot: Snapshot, model: Model): BoardRow[] {
  const index = new Map(snapshot.protocols.map((p) => [p.slug, p]));
  const watch = new Set(snapshot.watchlist);
  const scored = snapshot.protocols
    .filter((p) => watch.has(p.slug) || isRankable(p, snapshot.floor_usd))
    .map((p) => {
      const logV = model.predictLog(p);
      return { p, implied: Math.max(1, Math.round(Math.exp(logV))), logV };
    });
  scored.sort((a, b) => b.implied - a.implied || (a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0));
  // Keep every watchlist row plus the strongest rankable rows up to the cap.
  const chosen: typeof scored = [];
  const rest: typeof scored = [];
  for (const s of scored) (watch.has(s.p.slug) ? chosen : rest).push(s);
  const rows = [...chosen, ...rest.slice(0, Math.max(0, BOARD_CAP - chosen.length))];
  rows.sort((a, b) => b.implied - a.implied || (a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0));
  return rows.map((s, i) => {
    const age = ageDays(snapshot.as_of, s.p.listed_at);
    return {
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
      age_days: age,
      implied_value_usd: s.implied,
      watchlist: watch.has(s.p.slug),
      model: {
        family: familyOf(s.p),
        value_low_usd: Math.max(1, Math.round(Math.exp(s.logV + model.bandLo))),
        value_high_usd: Math.max(1, Math.round(Math.exp(s.logV + model.bandHi))),
        ratio_to_tvl: round4(s.implied / s.p.tvl_usd),
      },
      farm_steps: farmSteps(s.p, age, s.implied),
    };
  });
}

export function liveRows(snapshot: Snapshot): LiveRow[] {
  return snapshot.protocols
    .filter((p) => !isPreToken(p) && p.category !== 'CEX')
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0) || b.tvl_usd - a.tvl_usd)
    .slice(0, LIVE_ROWS)
    .map((p) => ({ slug: p.slug, name: p.name, category: p.category, chains: p.chains, tvl_usd: p.tvl_usd, mcap_usd: p.mcap_usd, change_7d: p.change_7d }));
}

export function buildRadar(snapshot: Snapshot, model: Model): { board: BoardRow[]; radar: RadarData } {
  const board = buildBoard(snapshot, model);
  const live = liveRows(snapshot);
  const best = model.members[0]!;
  const equation =
    `log(implied) = median over ${model.members.length} ridge comps curves of ` +
    `[b0 + b1*log(tvl + K) + b2*asinh(change_7d/10) + chain terms + family offsets], ` +
    `fitted by Huber ridge on ${model.comps} tokened protocols; strongest curve: spec '${best.cand.spec}', K=$${Math.round(best.cand.K / 1e6)}M, family penalty ${best.cand.fpen}.`;
  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model_version: MODEL_VERSION,
    watchlist_size: snapshot.watchlist.length,
    board_size: board.length,
    early_size: board.filter((r) => !r.watchlist).length,
    live_size: live.length,
    validation: {
      comps: model.comps,
      r2: round4(model.r2),
      held_out_median_log_err: round4(model.heldOut),
      walk_forward_median_log_err: round4(model.walkForward),
      band_lo: round4(model.bandLo),
      band_hi: round4(model.bandHi),
      equation,
      members: model.members.map((m) => ({ spec: m.cand.spec, K: m.cand.K, fpen: m.cand.fpen, inner: round4(m.innerScore), beta: m.beta.map(round4) })),
      families: FAMILIES,
      family_comps: model.familyComps,
    },
    rows: board.map((r) => ({
      rank: r.rank,
      slug: r.slug,
      name: r.name,
      category: r.category,
      family: r.model.family,
      chains: r.chains,
      tvl_usd: r.tvl_usd,
      change_7d: r.change_7d,
      age_days: r.age_days,
      implied_value_usd: r.implied_value_usd,
      value_low_usd: r.model.value_low_usd,
      value_high_usd: r.model.value_high_usd,
      watchlist: r.watchlist,
      farm_steps: r.farm_steps,
    })),
    live,
  };
  return { board, radar };
}

export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  const slugs = new Set(board.map((r) => r.slug));
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length > 0) return `the board misses ${missing.length} watchlist slugs: ${missing.slice(0, 5).join(', ')}`;
  if (board.length < 100 || board.length > 4000) return `board has ${board.length} rows`;
  const outside = board.filter((r) => !snapshot.watchlist.includes(r.slug)).length;
  if (outside < 60) return `only ${outside} rows outside the watchlist`;
  const ranks = board.map((r) => r.rank).sort((a, b) => a - b);
  for (let i = 0; i < ranks.length; i++) if (ranks[i] !== i + 1) return `rank ${i + 1} is ${ranks[i]}`;
  for (let i = 1; i < board.length; i++) if (board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) return `row ${i + 1} outranks row ${i} on implied value`;
  for (const r of board) {
    if (r.farm_steps.length < 3 || r.farm_steps.length > 12) return `${r.slug} has ${r.farm_steps.length} farm steps`;
    for (const s of r.farm_steps) if (s.length < 20 || s.length > 600) return `${r.slug} has a farm step of ${s.length} characters`;
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0) return `${r.slug} has implied value ${r.implied_value_usd}`;
  }
  return null;
}

export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}

// ---------------------------------------------------------------- farm plans

function capitalFor(p: SnapshotProtocol): number {
  if (p.tvl_usd >= 5e9) return 400;
  if (p.tvl_usd >= 1e9) return 250;
  if (p.tvl_usd >= 1e8) return 150;
  if (p.tvl_usd >= 2e7) return 100;
  return 50;
}

function holdDaysFor(age: number | null): number {
  if (age === null) return 45;
  if (age < 180) return 90;
  if (age < 365) return 60;
  if (age < 730) return 45;
  return 30;
}

function gasFor(chain: string): number {
  if (chain === 'Ethereum' || chain === 'Bitcoin') return 9;
  if (chain === 'Solana' || chain === 'Sui' || chain === 'Tron') return 1;
  return 3;
}

function actionFor(p: SnapshotProtocol, capital: number, chain: string): string {
  const fam = familyOf(p);
  const name = p.name;
  switch (fam) {
    case 'Lend': return `Supply $${capital} of USDC to ${name}'s largest lending market on ${chain}, then borrow back $25 against it so both sides of the book show activity`;
    case 'Dex': return `Add $${capital} of two-sided liquidity to ${name}'s deepest pool on ${chain} and leave the position in range; rebalance once if the price leaves the range`;
    case 'Yield': return `Deposit $${capital} into ${name}'s flagship vault on ${chain} and keep the vault shares in the same wallet; do not wrap or move them`;
    case 'Stake': return `Stake $${capital} worth of the chain asset through ${name} on ${chain} and hold the liquid receipt token without selling it`;
    case 'Bridge': return `Bridge $${capital} of USDC to ${chain} through ${name}, use it once in a ${chain} app, then bridge $25 back so both directions are on record`;
    case 'Deriv': return `Deposit $${capital} of USDC margin on ${name} and open one small hedged position (long spot, short perp) so volume accrues without directional risk`;
    case 'RWA': return `Mint $${capital} of ${name}'s yield-bearing asset on ${chain} and hold it; keep the mint transaction receipt with your farm log`;
    case 'Stable': return `Mint or swap into $${capital} of ${name}'s stable asset on ${chain} and hold it in the farming wallet; add one small swap back and forth monthly`;
    case 'Index': return `Buy $${capital} of ${name}'s index token on ${chain} and hold it through at least one rebalance so the holding spans two index snapshots`;
    default: return `Deposit $${capital} of USDC into ${name} on ${chain} through its main product and keep the position open in the same wallet`;
  }
}

function weeklyFor(p: SnapshotProtocol, chain: string): string {
  const fam = familyOf(p);
  if (fam === 'Dex') return `Once a week, swap $10 through ${p.name} on ${chain} and check the LP range; top up the thinner side by $5 if it drifts`;
  if (fam === 'Lend') return `Once a week, add or repay $10 on ${p.name} so the account stays active; keep the borrow below 40% of the supplied value`;
  if (fam === 'Deriv') return `Once a week, roll the hedge on ${p.name} with a $10 trade so weekly volume stays on the account without growing risk`;
  if (fam === 'Bridge') return `Once a week, bridge $10 each way through ${p.name} between ${chain} and one other chain it supports`;
  return `Once a week, make one small qualifying action on ${p.name} (a $10 deposit, swap, stake or vote) from the same wallet`;
}

/**
 * A protocol's farm plan: seven steps, each an action with a dollar cost and a duration.
 * Derived from the protocol's own record (family, chains, TVL, age, growth), never a name list.
 */
export function farmSteps(p: SnapshotProtocol, age: number | null, implied: number): string[] {
  const chain = p.chains[0] ?? 'its main chain';
  const chain2 = p.chains[1];
  const capital = capitalFor(p);
  const hold = holdDaysFor(age);
  const gas = gasFor(chain);
  const growthNote =
    p.change_7d !== null && p.change_7d < -5
      ? ` TVL fell ${Math.abs(p.change_7d).toFixed(1)}% in 7 days, so split the deposit into two halves a week apart.`
      : p.change_7d !== null && p.change_7d > 15
        ? ` TVL rose ${p.change_7d.toFixed(1)}% in 7 days; enter now rather than after the crowd.`
        : '';
  const steps: { text: string; cost: string; time: string }[] = [
    {
      text: `Open a fresh wallet for ${p.name} only, fund it with $${capital + gas * 3} on ${chain}, and keep the seed phrase offline`,
      cost: `about $${gas} of gas to fund`,
      time: '10 minutes',
    },
    {
      text: actionFor(p, capital, chain) + growthNote,
      cost: `$${capital} of capital plus about $${gas * 2} of gas`,
      time: '20 minutes to set up',
    },
    {
      text: weeklyFor(p, chain),
      cost: `about $${gas} of gas a week`,
      time: '10 minutes a week',
    },
    {
      text: `Hold the position for at least ${hold} days${age !== null ? ` (the protocol has run ${age} days with no token, so a longer hold spans more snapshots)` : ''} and do not move it to another wallet`,
      cost: `the $${capital} stays committed; budget $${gas * 4} of gas over the hold`,
      time: `${hold} days`,
    },
  ];
  if (chain2) {
    steps.push({
      text: `Repeat the core action once on ${chain2} with $25 so the wallet shows activity on two of ${p.name}'s chains`,
      cost: `$25 of capital plus about $${gasFor(chain2) * 2} of gas`,
      time: '15 minutes',
    });
  } else {
    steps.push({
      text: `Add one second product of ${p.name} (a second pool, market or vault) with $25 so the wallet is not a single-transaction account`,
      cost: `$25 of capital plus about $${gas * 2} of gas`,
      time: '15 minutes',
    });
  }
  steps.push(
    {
      text: `Log the wallet address, dates, amounts and transaction hashes for ${p.name} in a farm log; the radar values this protocol near $${implied.toLocaleString('en-US')}, so track your share of its TVL weekly`,
      cost: 'nothing but the log',
      time: '5 minutes a week',
    },
    {
      text: `Before withdrawing, check only the points or rewards page linked from ${p.name}'s own site and claim from that link; never pay a fee or sign a claim from a message or a search ad`,
      cost: 'no fee to check; a real claim never asks for payment',
      time: '10 minutes',
    },
  );
  return steps.map((s) => {
    const body = s.text.replace(/\.+$/, '');
    let t = `${body}. Cost: ${s.cost}. Time: ${s.time}.`;
    if (t.length > 600) t = `${t.slice(0, 596)}...`;
    return t;
  });
}
