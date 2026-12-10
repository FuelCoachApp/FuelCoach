// 경로 모양으로 급커브 찾기 → 코칭 지점 (CURVE)
//   1) 카카오 경로선을 5m 간격 점으로 나눠 진행 방향(각도)을 재고
//   2) 앞뒤 15m(30m 범위) 동안 방향이 얼마나 바뀌는지로 커브 반지름을 구해요 (반지름 = 거리 ÷ 돈 각도)
//   3) 반지름 200m 아래로 35도 넘게 도는 곳을 커브로 보고,
//      편하게 돌 수 있는 속도 √(옆 가속도 2.0m/s² × 반지름) 를 그 커브의 목표 속도로 정해요
//        예) 반지름 30m → 시속 25km / 60m → 35km / 100m → 50km / 200m → 70km
//   4) 이 속도보다 빠르게 다가가면 앱이 '발을 떼면 커브 앞에서 이 속도가 되는 거리'부터 코칭해요 (lib/coaching.ts)
// 빼는 곳
//   - 교차로 회전 · 출구 · 회전교차로 같은 길안내 근처 (이미 TURN · RAMP · ROTARY 로 코칭해요)
//   - 경로선 꼭짓점 하나에서 확 꺾인 곳 (도로가 휘는 게 아니라 교차로 모퉁이예요)
//   - 출발 · 도착 바로 근처
const { cumulative, resample, localFrame, projectOnPath } = require('./pathGeo');

const STEP_M = 5;
const HALF_W = 3; // 앞뒤 3칸(15m)씩
const MAX_RADIUS_M = 200;
const MIN_ANGLE_DEG = 35;
const MIN_VERTICES = 2;
const KINK_SHARE = 0.75; // 꼭짓점 하나가 전체 회전의 75% 넘게 차지하면 교차로 모퉁이
const GUIDE_CLEAR_M = 60;
const END_CLEAR_M = 120;
const LAT_ACC = 2.0;
const MIN_KMH = 25;
const MAX_KMH = 70;
const MERGE_M = 60; // 이어지는 커브(S자)는 하나로
const GAP_SAMPLES = 10; // 같은 방향 곡률이 이만큼(50m) 끊겨도 한 커브

const DEG = 180 / Math.PI;
const wrap = (a) => {
  let x = a;
  while (x > Math.PI) x -= 2 * Math.PI;
  while (x < -Math.PI) x += 2 * Math.PI;
  return x;
};

/** 카카오 안내 종류 중 '차가 방향을 트는 곳' (lib/guidance.ts 와 같은 번호) */
function isManeuver(t) {
  return (
    [1, 2, 3, 5, 6, 16, 17, 82, 83, 84, 85, 300, 1000].includes(t) ||
    (t >= 7 && t <= 12) ||
    (t >= 18 && t <= 49) ||
    (t >= 70 && t <= 81)
  );
}

function targetKmh(radiusM) {
  const kmh = Math.sqrt(LAT_ACC * radiusM) * 3.6;
  return Math.max(MIN_KMH, Math.min(MAX_KMH, Math.round(kmh / 5) * 5));
}

/**
 * @param {[number, number][]} path 카카오 경로선
 * @param {{x:number,y:number,type:number}[]} guides 카카오 길안내
 */
function findCurves(path, guides = []) {
  if (!path || path.length < 3) return [];
  const cum = cumulative(path);
  const total = cum[cum.length - 1];
  if (total < END_CLEAR_M * 2 + 50) return [];

  const frame = localFrame(path[0]);
  const xy = path.map(frame.toXY);

  // 원래 경로선 꼭짓점마다 꺾인 각도 (교차로 모퉁이 가려내기용)
  const vertexTurn = [];
  for (let i = 1; i + 1 < xy.length; i += 1) {
    const h1 = Math.atan2(xy[i][1] - xy[i - 1][1], xy[i][0] - xy[i - 1][0]);
    const h2 = Math.atan2(xy[i + 1][1] - xy[i][1], xy[i + 1][0] - xy[i][0]);
    const len1 = cum[i] - cum[i - 1];
    const len2 = cum[i + 1] - cum[i];
    if (len1 > 0.5 && len2 > 0.5) vertexTurn.push({ s: cum[i], turn: wrap(h2 - h1) });
  }

  // 5m 간격 점 → 진행 방향 → 점마다 꺾인 각도 t[j]
  const samples = resample(path, cum, STEP_M);
  const q = samples.map((x) => frame.toXY(x.p));
  const s = samples.map((x) => x.s);
  const heading = [];
  for (let k = 0; k + 1 < q.length; k += 1) heading.push(Math.atan2(q[k + 1][1] - q[k][1], q[k + 1][0] - q[k][0]));
  const t = new Array(q.length).fill(0);
  for (let j = 1; j < heading.length; j += 1) t[j] = wrap(heading[j] - heading[j - 1]);

  // 30m 범위 곡률 (rad/m, 왼쪽으로 돌면 +)
  const kappa = new Array(q.length).fill(0);
  for (let j = HALF_W; j + HALF_W < t.length; j += 1) {
    let sum = 0;
    for (let i = j - HALF_W; i <= j + HALF_W; i += 1) sum += t[i];
    kappa[j] = sum / ((2 * HALF_W + 1) * STEP_M);
  }

  // 곡률이 큰 곳이 이어진 구간
  const runs = [];
  for (let j = 0; j < kappa.length; j += 1) {
    if (Math.abs(kappa[j]) < 1 / MAX_RADIUS_M) continue;
    const sign = Math.sign(kappa[j]);
    const last = runs[runs.length - 1];
    // 같은 방향이면 50m 안 끊김은 한 커브 (꼭짓점이 듬성듬성 그려진 커브는 꼭짓점 사이 곡률이 0으로 나와요)
    if (last && last.sign === sign && j - last.b <= GAP_SAMPLES) last.b = j;
    else runs.push({ sign, a: j, b: j });
  }

  const guideAlong = guides
    .filter((g) => isManeuver(g.type) && Number.isFinite(g.x) && Number.isFinite(g.y))
    .map((g) => projectOnPath(path, cum, [g.x, g.y]))
    .filter((p) => p.offsetM < 40)
    .map((p) => p.alongM);

  const curves = [];
  for (const r of runs) {
    const from = Math.max(1, r.a - HALF_W);
    const to = Math.min(t.length - 1, r.b + HALF_W);
    let angle = 0;
    for (let i = from; i <= to; i += 1) angle += t[i];
    if (Math.abs(angle) * DEG < MIN_ANGLE_DEG) continue;

    let maxK = 0;
    for (let j = r.a; j <= r.b; j += 1) maxK = Math.max(maxK, Math.abs(kappa[j]));

    const startS = s[r.a];
    const endS = s[r.b];
    if (startS < END_CLEAR_M || total - endS < END_CLEAR_M) continue;
    if (guideAlong.some((g) => g >= startS - GUIDE_CLEAR_M && g <= endS + GUIDE_CLEAR_M)) continue;

    // 꼭짓점 하나에서 확 꺾였으면 교차로 모퉁이
    const inSpan = vertexTurn.filter((v) => v.s >= s[from] && v.s <= s[to] && Math.abs(v.turn) * DEG > 2);
    const biggest = Math.max(0, ...inSpan.map((v) => Math.abs(v.turn)));
    if (inSpan.length < MIN_VERTICES || biggest > KINK_SHARE * Math.abs(angle)) continue;

    // 반지름: 보통은 30m 범위 곡률 중 가장 급한 곳
    //   꼭짓점이 20m보다 듬성듬성 그려진 커브는 꼭짓점 근처만 확 꺾여 보여서 30m 곡률이 실제보다 급하게 나와요
    //   → 그때는 '꼭짓점 사이 거리 합 ÷ 꺾인 각도 합'(평균 반지름)과 비교해 큰 쪽
    const spanLen = inSpan[inSpan.length - 1].s - inSpan[0].s;
    const turnSum = inSpan.reduce((sum, v) => sum + Math.abs(v.turn), 0);
    const sparse = spanLen / (inSpan.length - 1) > 20;
    const radiusM = sparse ? Math.max(1 / maxK, spanLen / turnSum) : 1 / maxK;

    curves.push({ startS, endS, angle, turned: Math.abs(angle), radiusM, at: samples[r.a].p, sCurve: false });
  }

  // 이어지는 커브는 하나로 (가장 느린 속도에 맞춰요)
  const merged = [];
  for (const c of curves) {
    const last = merged[merged.length - 1];
    if (last && c.startS - last.endS <= MERGE_M) {
      last.endS = c.endS;
      last.radiusM = Math.min(last.radiusM, c.radiusM);
      if (Math.sign(c.angle) !== Math.sign(last.angle)) last.sCurve = true;
      last.turned += c.turned;
    } else merged.push({ ...c });
  }

  return merged.map((c) => {
    const direction = c.sCurve ? 's' : c.angle > 0 ? 'left' : 'right';
    return {
      id: `curve:${Math.round(c.startS)}`,
      type: 'CURVE',
      x: c.at[0],
      y: c.at[1],
      alongM: Math.round(c.startS),
      offsetM: 0,
      attrs: {
        targetKmh: targetKmh(c.radiusM),
        radiusM: Math.round(c.radiusM),
        angleDeg: Math.round(c.turned * DEG),
        direction,
        label: direction === 's' ? '앞 S자 커브' : direction === 'left' ? '앞 왼쪽 급커브' : '앞 오른쪽 급커브',
        source: 'route',
      },
    };
  });
}

module.exports = { findCurves, targetKmh, isManeuver };
