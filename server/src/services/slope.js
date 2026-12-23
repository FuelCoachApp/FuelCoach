// 경로 고도 → 내리막 · 오르막 구간 → 코칭 지점 (DOWNHILL · UPHILL)
//   1) 경로를 40m 간격 점으로 나눠 높이를 받고 (elevation.js)
//   2) 120m 범위로 고르게 만든 뒤 (고도 자료 흔들림 줄이기)
//   3) 경사 2.5% 넘게 이어지는 곳을 찾아, 평균 3% 이상 · 400m 이상 · 높이 차 15m 이상인 구간만 남겨요
//   4) 구간이 시작되는 곳(내리막이면 고개 마루)에 지점을 놓아요 → 앱이 그 몇 초 전에 '발을 떼세요'
// 다리 · 터널은 땅 높이와 도로 높이가 달라서 경사가 엉뚱하게(16% 넘게) 나와요 → 그런 곳은 구간을 끊어요
const { cumulative, resample } = require('./pathGeo');
const { elevationsAt } = require('./elevation');

const STEP_M = 40;
const MAX_SAMPLES = 700; // 긴 경로는 간격을 넓혀요 (고도 API 호출 수를 줄이려고)
const SMOOTH_M = 120;
const ENTER = 0.025;
const ARTIFACT = 0.16;
const MERGE_GAP_M = 120; // 같은 방향 구간 사이가 이만큼 짧게 평평하면 한 구간으로
const START_SKIP_M = 80; // 출발하자마자 시작하는 구간은 알릴 필요 없어요
const END_SKIP_M = 100; // 목적지 바로 앞도

// 코칭할 구간 (지도에 지점으로 나와요)
//   2026-12 점검(scripts/checkSlope.js — SRTM 30m 와 비교): 방향은 다 맞았지만, 300m 남짓한 짧은 내리막은
//   다른 자료로는 -1% 안팎(거의 평지)인 곳이 절반이었어요. Copernicus 90m 는 나무 · 건물 높이까지 들어간 표면 높이라
//   짧은 구간에 가짜 경사가 생겨요 → 400m 이상 · 높이 차 15m 이상만 (뚜렷한 내리막만 코칭)
const STRICT = { minGrade: 0.03, minLen: 400, minDiff: 15 };
// 도로안전표지(오르막 · 내리막 표지)가 맞는 방향인지 볼 때 — 조금 짧고 완만해도 인정
const LOOSE = { minGrade: 0.025, minLen: 120, minDiff: 4 };

const round1 = (n) => Math.round(n * 10) / 10;

function fillGaps(values) {
  const out = values.slice();
  const known = out.map((v, i) => (v === null ? -1 : i)).filter((i) => i >= 0);
  if (!known.length) return null;
  for (let i = 0; i < out.length; i += 1) {
    if (out[i] !== null) continue;
    const prev = [...known].reverse().find((k) => k < i);
    const next = known.find((k) => k > i);
    if (prev === undefined) out[i] = out[next];
    else if (next === undefined) out[i] = out[prev];
    else out[i] = out[prev] + ((out[next] - out[prev]) * (i - prev)) / (next - prev);
  }
  return out;
}

/** 튀는 한 점은 가운데 값으로 (median 3) */
function median3(values) {
  return values.map((v, i) => {
    if (i === 0 || i === values.length - 1) return v;
    return [values[i - 1], v, values[i + 1]].sort((a, b) => a - b)[1];
  });
}

function smooth(values, step) {
  // 튀는 한 점은 가운데 값으로 (median 3) → 이동 평균
  const med = median3(values);
  const h = Math.max(1, Math.round(SMOOTH_M / 2 / step));
  return med.map((_, i) => {
    let sum = 0;
    let n = 0;
    for (let k = Math.max(0, i - h); k <= Math.min(med.length - 1, i + h); k += 1) {
      sum += med[k];
      n += 1;
    }
    return sum / n;
  });
}

/** 고도 프로필에서 기울어진 구간 찾기 → [{ dir: -1|1, a, b, lengthM, diffM, grade }] (a · b 는 점 번호) */
function findRuns(profile, { minGrade, minLen, minDiff }) {
  const { s, e } = profile;
  const cls = [];
  for (let i = 0; i + 1 < s.length; i += 1) {
    const g = (e[i + 1] - e[i]) / Math.max(1, s[i + 1] - s[i]);
    cls.push(Math.abs(g) > ARTIFACT ? 'x' : g <= -ENTER ? -1 : g >= ENTER ? 1 : 0);
  }
  // 같은 방향으로 이어진 곳
  const raw = [];
  for (let i = 0; i < cls.length; i += 1) {
    if (cls[i] !== -1 && cls[i] !== 1) continue;
    const last = raw[raw.length - 1];
    if (last && last.dir === cls[i] && last.b === i) last.b = i + 1;
    else raw.push({ dir: cls[i], a: i, b: i + 1 });
  }
  // 사이가 짧게 평평하면 합치기 (반대 방향 · 다리 터널이 끼어 있으면 안 합쳐요)
  const merged = [];
  for (const r of raw) {
    const last = merged[merged.length - 1];
    const gapFlat = last && last.dir === r.dir && cls.slice(last.b, r.a).every((c) => c === 0);
    if (gapFlat && s[r.a] - s[last.b] <= MERGE_GAP_M) last.b = r.b;
    else merged.push({ ...r });
  }
  return merged
    .map((r) => {
      const lengthM = s[r.b] - s[r.a];
      const diffM = e[r.b] - e[r.a];
      return { ...r, lengthM, diffM, grade: diffM / Math.max(1, lengthM) };
    })
    .filter((r) => r.lengthM >= minLen && Math.abs(r.grade) >= minGrade && Math.abs(r.diffM) >= minDiff && Math.sign(r.grade) === r.dir);
}

/**
 * 구간이 실제로 시작되는 점: 내리막은 고개 마루(가장 높은 곳), 오르막은 골짜기(가장 낮은 곳)
 *   고르게 만든 높이로 찾은 시작점은 120m 범위 평균 때문에 조금 앞(아직 오르막인 곳)에 잡혀요.
 *   그 자리에서 '발을 떼세요'가 나와서 오르막에서 발을 떼라고 하는 것처럼 들렸어요 → 앞 200m · 뒤 80m 안에서 진짜 마루를 찾아요
 */
function crestIndex(run, profile) {
  // 마루는 평균 내기 전 높이(r)로 찾아요 — 평균을 내면 마루가 앞뒤로 80m쯤 번져요
  const { s, r: e } = profile;
  const sign = run.dir < 0 ? 1 : -1; // 내리막: 가장 높은 곳 · 오르막: 가장 낮은 곳
  let from = run.a;
  let to = run.a;
  while (from > 0 && s[run.a] - s[from - 1] <= 200) from -= 1;
  while (to < s.length - 1 && s[to + 1] - s[run.a] <= 80) to += 1;
  let peak = -Infinity;
  for (let i = from; i <= to; i += 1) peak = Math.max(peak, sign * e[i]);
  // 평평한 마루가 길면 그중 내리막에 가장 가까운(뒤쪽) 점 — 높이 차 1m 안은 같은 마루로 봐요 (고도 자료의 흔들림)
  let best = run.a;
  for (let i = from; i <= to; i += 1) if (sign * e[i] >= peak - 1) best = i;
  return best;
}

function toPoint(run, profile, source, extra = {}) {
  const down = run.dir < 0;
  const i = crestIndex(run, profile);
  const at = profile.p[i];
  return {
    id: `slope:${down ? 'down' : 'up'}:${Math.round(profile.s[i])}`,
    type: down ? 'DOWNHILL' : 'UPHILL',
    x: at[0],
    y: at[1],
    alongM: Math.round(profile.s[i]),
    offsetM: 0,
    attrs: {
      gradePct: round1(run.grade * 100), // 내리막은 음수 (예: -5.2)
      lengthM: Math.round(run.lengthM),
      [down ? 'dropM' : 'riseM']: Math.round(Math.abs(run.diffM)),
      source, // 'open-meteo' | 'sign'
      ...extra,
    },
  };
}

/**
 * 경로의 내리막 · 오르막
 * @returns {{ source: string|null, points: object[], profile: object|null, loose: object[] }}
 *   source 가 null 이면 고도를 못 받은 것 (경사 코칭 없이 안내)
 */
async function analyzeSlopes(path) {
  const none = { source: null, points: [], profile: null, loose: [] };
  if (!path || path.length < 2) return none;
  const cum = cumulative(path);
  const total = cum[cum.length - 1];
  if (total < STRICT.minLen) return none;

  const step = Math.max(STEP_M, total / MAX_SAMPLES);
  const samples = resample(path, cum, step);
  const { elevations, source } = await elevationsAt(samples.map((x) => x.p));
  const known = elevations.filter((v) => v !== null).length;
  if (!source || known < samples.length * 0.8) return none;

  const filled = fillGaps(elevations);
  const profile = { s: samples.map((x) => x.s), p: samples.map((x) => x.p), e: smooth(filled, step), r: median3(filled), step };
  const points = findRuns(profile, STRICT)
    .filter((r) => r.dir < 0 && profile.s[r.a] >= START_SKIP_M && total - profile.s[r.a] >= END_SKIP_M)
    .map((r) => toPoint(r, profile, source));
  return { source, points, profile, loose: findRuns(profile, LOOSE) };
}

/**
 * 도로안전표지(오르막 · 내리막)가 이 경로 방향에 맞는지 — 표지는 한쪽 방향 차를 보고 서 있어서
 *   반대로 지나가면 내리막 표지가 오르막이에요. 고도로 확인해서 맞는 것만 남겨요
 * @returns 표지 앞 400m 안에서 같은 방향으로 기울어진 구간 (없으면 null)
 */
function slopeNear(analysis, alongM, type) {
  if (!analysis.profile) return null;
  const dir = type === 'DOWNHILL' ? -1 : 1;
  const { s } = analysis.profile;
  return analysis.loose.find((r) => r.dir === dir && s[r.b] >= alongM - 60 && s[r.a] <= alongM + 400) ?? null;
}

/**
 * 앱에 보낼 고도 프로필 (작게): 경로 위 거리(m) · 높이(m, 0.1 단위)
 *   앱이 코칭 지점마다 '다가가는 길이 오르막인지'를 재서 발 떼는 거리를 맞춰요 (오르막이면 더 빨리 느려져요)
 */
function profileForApp(analysis) {
  if (!analysis.profile) return null;
  return { s: analysis.profile.s.map((v) => Math.round(v)), e: analysis.profile.e.map((v) => Math.round(v * 10) / 10) };
}

module.exports = { analyzeSlopes, slopeNear, findRuns, toPoint, profileForApp, STRICT, LOOSE };
