// Bitcoin Next Friday: One Number, One Reason
// Encodes a dated market snapshot (gathered 2026-12-13, about 11:30 UTC),
// derives next Friday's BTC price from flow momentum, flow concentration,
// overhead supply, the policy surprise, positioning and expiry pinning,
// then scores original one-liners against the five judging criteria and
// writes the winner to entry.txt. No network calls: every input is a
// recorded observation, so the run is reproducible.

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

// ---------------------------------------------------------------- snapshot

interface EtfWeek {
  // All USD millions. Pre-decision = Mon-Wed, into the Fed meeting.
  preDecisionUsdM: number;
  thursdayUsdM: number; // first session after the hike
  fridayUsdM: number; // second session after the hike
  weekTotalUsdM: number; // all 12 spot funds combined
  largestFundUsdM: number; // Fidelity FBTC alone
  fundCount: number;
}

interface Snapshot {
  asOfUtc: string;
  spotUsd: number;
  rejectionHighUsd: number; // where the rally into the Fed was rejected
  recentLowUsd: number;
  fedHikeBp: number;
  fedFundsTopPct: number;
  dotBeforePct: number; // median end-2027 dot, before/after the meeting
  dotAfterPct: number;
  fearGreed: number; // 0-100, 7 = extreme fear
  expiryLabel: string; // monthly options expiry / quad witching
  pinStrikeUsd: number; // round strike pinning pulls toward
  etf: EtfWeek;
}

const SNAPSHOT: Snapshot = {
  asOfUtc: "2026-12-13T11:29Z",
  spotUsd: 47_818,
  rejectionHighUsd: 51_081, // 9 Dec intraday rejection
  recentLowUsd: 45_649, // 11 Dec intraday low
  fedHikeBp: 25, // Wed 9 Dec, 12-0 vote
  fedFundsTopPct: 4.25,
  dotBeforePct: 4.1,
  dotAfterPct: 4.6,
  fearGreed: 7,
  expiryLabel: "Friday 18 December",
  pinStrikeUsd: 46_000,
  etf: {
    preDecisionUsdM: 809.3,
    thursdayUsdM: -41.1,
    fridayUsdM: -197.2,
    weekTotalUsdM: 570.9, // first inflow week after six outflow weeks
    largestFundUsdM: 606.1, // FBTC alone: more than all 12 funds combined
    fundCount: 12,
  },
};

// ------------------------------------------------------------------- model

interface Driver {
  name: string;
  /** Signed fractional contribution to the spot price. */
  drift: number;
  note: string;
}

/**
 * Each driver is a small, signed drift. Coefficients are deliberately
 * modest: this is a one-week call, so no single input may dominate, and
 * the one genuinely bullish input (washed-out positioning) is kept in
 * the sum rather than argued away.
 */
function deriveDrivers(s: Snapshot): Driver[] {
  const postDecision = s.etf.thursdayUsdM + s.etf.fridayUsdM;
  // Flow momentum flipped sign after the hike: +809.3M in, then -238.3M out.
  const flowFlip = postDecision / s.etf.preDecisionUsdM; // about -0.29
  // One fund took in more than the whole complex: the other 11 were net
  // negative, so the "comeback" has no breadth behind it.
  const concentration =
    (s.etf.largestFundUsdM - s.etf.weekTotalUsdM) / s.etf.largestFundUsdM;
  // Distance back up to the level sellers already defended once.
  const overhead = (s.rejectionHighUsd - s.spotUsd) / s.rejectionHighUsd;
  const dotShift = s.dotAfterPct - s.dotBeforePct; // +0.5pp, hawkish
  // Extreme fear cuts both ways; as positioning it argues for a bounce,
  // so it enters as a partial offset, scaled by distance below neutral-ish 25.
  const washedOut = Math.max(0, 25 - s.fearGreed) / 100;
  // Monthly expiry tends to pin price toward a round strike.
  const pinPull = s.pinStrikeUsd / s.spotUsd - 1;

  const d = (name: string, drift: number, note: string): Driver =>
    ({ name, drift, note });
  return [
    d("ETF flow flip after the hike", flowFlip * 0.04,
      `+$${s.etf.preDecisionUsdM}M Mon-Wed, $${postDecision.toFixed(1)}M Thu-Fri`),
    d("One-fund concentration", -concentration * 0.03,
      `FBTC $${s.etf.largestFundUsdM}M of $${s.etf.weekTotalUsdM}M total`),
    d("Rejection overhead", -overhead * 0.2,
      `rejected at $${s.rejectionHighUsd.toLocaleString("en-US")} on 9 Dec`),
    d("Hawkish dot shift", -dotShift * 0.008,
      `end-2027 dot ${s.dotBeforePct}% -> ${s.dotAfterPct}%`),
    d("Washed-out positioning (offset)", washedOut * 0.035,
      `Fear & Greed at ${s.fearGreed}, extreme fear`),
    d("Expiry pinning", pinPull * 0.12,
      `pull toward $${s.pinStrikeUsd.toLocaleString("en-US")} into ${s.expiryLabel}`),
  ];
}

function deriveTarget(s: Snapshot, drivers: Driver[]): number {
  const totalDrift = drivers.reduce((sum, d) => sum + d.drift, 0);
  const raw = s.spotUsd * (1 + totalDrift);
  // Round to the nearest ten: an exact figure, not false precision.
  const target = Math.round(raw / 10) * 10;
  // Sanity band: a one-week call should sit between the recent low and
  // the defended high; outside that, the model inputs have gone wrong.
  if (target <= s.recentLowUsd || target >= s.rejectionHighUsd) {
    throw new Error(`derived target ${target} outside the observed range`);
  }
  return target;
}

const usd = (n: number): string => `$${n.toLocaleString("en-US")}`;

// --------------------------------------------------------------- candidates

interface Candidate {
  stance: "bearish" | "base" | "bullish";
  line: string;
}

function buildCandidates(s: Snapshot, target: number): Candidate[] {
  const f = s.expiryLabel;
  const c = (stance: Candidate["stance"], line: string): Candidate =>
    ({ stance, line });
  return [
    // The thesis line: one exact figure, dated, one concrete reason —
    // a one-fund ETF bid already leaking after a hawkish hike.
    c("bearish", `BTC ${usd(target)} on ${f}: the ETF bid was one fund, already leaking after the Fed's hawkish hike, so the rejection unwinds into expiry.`),
    c("bullish", `BTC ${usd(52_400)} on ${f}: extreme fear at 7 means sellers are exhausted and any ETF inflow sparks a squeeze.`),
    c("base", `BTC ${usd(47_900)} next Friday: spot holds its range while traders wait for clearer macro data.`),
    c("bearish", `BTC falls to around ${usd(44_000)}-${usd(46_000)} by Friday as risk appetite stays weak.`),
    c("bullish", `BTC ${usd(55_000)} on ${f}: this is going to the moon, guaranteed massive gains for everyone holding.`),
    c("bearish", `BTC could drop to ${usd(45_800)} or bounce to ${usd(50_500)} on Friday depending on flows either way.`),
    c("base", `BTC up about 4% by next Friday as liquidity slowly returns to crypto markets.`),
    c("bearish", `BTC ${usd(46_100)} on ${f}: ETF outflows resumed after the Fed hike and expiry adds selling pressure.`),
    c("bullish", `BTC ${usd(49_750)} on ${f}: the first ETF inflow week in seven shows institutions are buying the dip again.`),
    c("base", `BTC ${usd(48_300)} next Friday because the market needs time to digest recent moves and find direction.`),
    c("bearish", `BTC ${usd(43_900)} on ${f}: a hawkish Fed, thin liquidity, weak positioning and macro headwinds all point lower.`),
    c("bullish", `BTC ${usd(51_200)} on ${f}: reclaiming the rejection high would flip positioning long into expiry.`),
    c("base", `BTC ${usd(47_250)} on ${f}: quad witching pinning keeps price near the round strike all week.`),
  ];
}

// ------------------------------------------------------------------ scorer

// Concrete, market-driven reason vocabulary (criterion 3). Distinct hits
// count once each, so piling synonyms cannot farm the score.
const REASON_WORDS = [
  "etf", "fund", "flows", "outflows", "inflow", "inflows", "leaking",
  "fed", "hike", "hawkish", "expiry", "rejection", "liquidity",
  "positioning", "pinning", "strike", "squeeze", "fear", "sellers",
];
const HYPE_WORDS = [
  "moon", "guaranteed", "massive", "huge", "explode", "rocket",
  "everyone", "free money", "can't lose", "to the moon",
];
const HEDGE_WORDS = [
  "could", "either", "depending", "or bounce", "or drop", "both ways",
  "maybe", "perhaps", "if ",
];

interface Scored {
  candidate: Candidate;
  score: number;
  reasons: string[];
}

/**
 * Transparent implementation of the five judging criteria, weighted in
 * the order the brief ranks them: (1) one specific price + one reason,
 * (2) one exact figure, (3) concrete market reason, (4) clarity,
 * (5) signal over hype.
 */
function scoreLine(line: string, expiryLabel: string): Scored["score"] {
  return scoreCandidate({ stance: "base", line }, expiryLabel).score;
}

function scoreCandidate(c: Candidate, expiryLabel: string): Scored {
  const line = c.line;
  const lower = line.toLowerCase();
  const reasons: string[] = [];
  let score = 0;
  const award = (points: number, why: string): void => {
    score += points;
    reasons.push(`${why} ${points >= 0 ? "+" : ""}${points}`);
  };

  // (2) Exactly one exact dollar figure — no range, no percentage call.
  const figures = line.match(/\$\d{1,3}(?:,\d{3})+/g) ?? [];
  if (figures.length === 1) award(30, "one exact figure");
  else award(-18 * Math.abs(figures.length - 1) - (figures.length === 0 ? 12 : 0),
    `${figures.length} figures`);
  if (/\d+(?:\.\d+)?%/.test(line)) award(-12, "percentage, not a price");
  if (/around|about|roughly|nearly/.test(lower)) award(-6, "approximate wording");

  // (1) Dated to the actual Friday, not a vague "next week".
  if (line.includes(expiryLabel)) award(16, "dated Friday");
  else if (/next friday/i.test(line)) award(7, "undated Friday");

  // (3) Concrete reason: distinct market-mechanism words. The first
  // five pay in full; further distinct mechanisms pay at a diminishing
  // rate, because a plain-English causal chain (flows -> catalyst ->
  // expiry) is specificity, not jargon. Only a genuinely excessive
  // list — more than eight mechanism words in one line — is treated
  // as the jargon pile-up criterion 4 warns against.
  const hits = REASON_WORDS.filter((w) =>
    new RegExp(`\\b${w}\\b`).test(lower),
  );
  const reasonPoints =
    Math.min(hits.length, 5) * 5 +
    Math.max(0, Math.min(hits.length, 8) - 5) * 2;
  award(reasonPoints, `reason words [${hits.join(", ")}]`);
  if (hits.length > 8) award(-(hits.length - 8) * 3, "jargon pile-up");

  // (1) One reason driving the number: an explicit causal link between
  // the evidence and the call ("... , so ...", "... because ...")
  // beats a price merely sitting next to a mood.
  if (/,\s+so\s|\sbecause\s/.test(lower)) award(4, "explicit causal link");

  // (4) Clarity: one line, readable length, one idea. Very short lines
  // cannot carry a reason; near-limit lines strain a glance.
  const len = [...line].length;
  if (len >= 100 && len <= 155) award(10, `clear length ${len}`);
  else if (len > 155 && len <= 160) award(4, `tight length ${len}`);
  else if (len < 70) award(-6, `too thin ${len}`);
  const sentences = line.split(/[.!?]+/).filter((p) => p.trim()).length;
  if (sentences > 1) award(-5 * (sentences - 1), "more than one sentence");

  // (5) Signal over hype, and no two-direction hedging.
  for (const w of HYPE_WORDS) if (lower.includes(w)) award(-10, `hype "${w}"`);
  for (const w of HEDGE_WORDS) {
    if (lower.includes(w)) award(-8, `hedge "${w.trim()}"`);
  }

  return { candidate: c, score, reasons };
}

// -------------------------------------------------------------------- main

function main(): void {
  const drivers = deriveDrivers(SNAPSHOT);
  const target = deriveTarget(SNAPSHOT, drivers);
  const totalDrift = drivers.reduce((sum, d) => sum + d.drift, 0);

  console.log(`Snapshot ${SNAPSHOT.asOfUtc}  spot ${usd(SNAPSHOT.spotUsd)}`);
  for (const d of drivers) {
    console.log(
      `  ${(d.drift * 100).toFixed(2).padStart(6)}%  ${d.name} (${d.note})`,
    );
  }
  console.log(
    `  total drift ${(totalDrift * 100).toFixed(2)}%  ->  target ${usd(target)} for ${SNAPSHOT.expiryLabel}\n`,
  );

  const ranked = buildCandidates(SNAPSHOT, target)
    .map((c) => scoreCandidate(c, SNAPSHOT.expiryLabel))
    .sort((a, b) => b.score - a.score);

  ranked.forEach((r, i) => {
    console.log(
      `${String(i + 1).padStart(2)}. [${r.score}] (${r.candidate.stance}) ${r.candidate.line}`,
    );
    console.log(`     ${r.reasons.join("; ")}`);
  });

  const winner = ranked[0].candidate.line;

  // Gate self-checks: fail loudly rather than write an invalid entry.
  const chars = [...winner].length;
  if (chars < 1 || chars > 160) throw new Error(`winner is ${chars} chars`);
  if (winner.includes("\n")) throw new Error("winner is not one line");
  const figures = winner.match(/\$\d{1,3}(?:,\d{3})+/g) ?? [];
  if (figures.length !== 1) throw new Error("winner must carry one figure");
  if (!winner.includes(SNAPSHOT.expiryLabel)) {
    throw new Error("winner must name the Friday date");
  }
  if (scoreLine(winner, SNAPSHOT.expiryLabel) !== ranked[0].score) {
    throw new Error("scorer is not deterministic");
  }

  const outDir = process.env.MAKEFUN_OUTPUT_DIR ?? "/output";
  mkdirSync(outDir, { recursive: true });
  writeFileSync(join(outDir, "entry.txt"), winner, "utf8"); // no trailing newline
  console.log(`\nWinner (${chars} chars) written to ${join(outDir, "entry.txt")}:`);
  console.log(winner);
}

main();
