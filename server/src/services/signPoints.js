// 도로안전표지(굽은도로 · 과속방지턱) 지점을 경로에 맞게 다듬기
//   표지는 위험 지점 '앞'에, 한쪽 방향 차만 보고 서 있어요. 그대로 쓰면
//     - 안내가 실제 방지턱 · 커브보다 일찍 나오고 (설명에 '전방 30m' 같은 거리가 많아요)
//     - 반대 차로 표지 때문에 지나간 뒤에 또 안내하거나, 내 경로에 없는 커브를 안내해요
//   그래서
//   1) 과속방지턱: 설명의 거리('전방30m' · '30m앞' · '거리50m')만큼 앞으로 옮기고,
//      도로 양쪽 표지 한 쌍(내 방향 표지는 방지턱 앞, 반대 방향 표지는 방지턱 뒤)은 하나로 합쳐 가운데에 둬요
//   2) 굽은도로: 표지 뒤 300m 안에서 내 경로가 실제로 휘는지 봐요
//      - 안 휘면 빼요 (반대 방향 표지 · 내가 안 가는 길의 표지)
//      - 휘면 휘기 시작하는 곳으로 옮기고, 목표 속도도 휜 정도(반지름)로 정해요 (고정 40km 대신)
//   3) 방지턱 자체 위치 데이터(attrs.signName 없는 BUMP)가 60m 안에 있으면 표지로 짐작한 방지턱은 빼요
//   좌표도 경로 위 새 자리로 바꿔요 — 앱은 좌표를 경로에 다시 올려서 거리를 재요 (DriveScreen)
const { cumulative, pointAt, resample, projectOnPath } = require('./pathGeo');
const { targetKmh, isManeuver } = require('./curves');

const STEP_M = 5;
const LOOK_M = 300; // 굽은도로 표지 뒤 이만큼 안에서 커브를 찾아요
const WIN_M = 60; // 이 길이 동안 도는 각도로 휜 정도를 재요
const MIN_TURN_DEG = 15; // 60m 동안 15도(반지름 약 230m)도 안 돌면 '안 휜다'
const CLEAR_TURN_DEG = 25; // 이만큼 도는 첫 곳을 표지가 말하는 커브로 봐요 (더 뒤의 큰 커브로 건너뛰지 않게)
const GUIDE_CLEAR_M = 40; // 교차로 회전 · 출구 근처는 커브로 안 봐요 (길안내가 따로 해요)
const BUMP_DEFAULT_AHEAD_M = 0; // 거리가 안 적힌 방지턱 표지는 그 자리
const BUMP_PAIR_M = 120; // 한 쌍으로 볼 최대 간격
const BUMP_REAL_M = 60; // 방지턱 자체 위치 데이터가 이 거리 안에 있으면 표지 쪽은 빼요
const DEG = 180 / Math.PI;

const wrap = (a) => {
  let x = a;
  while (x > Math.PI) x -= 2 * Math.PI;
  while (x < -Math.PI) x += 2 * Math.PI;
  return x;
};

/** 표지 설명에서 '앞 몇 m' 읽기: '과속방지턱+전방30M' → 30, '30m앞' → 30, '거리50m' → 50. 구간 길이('구간내65m')는 빼요 */
function aheadMOf(name) {
  const s = String(name || '');
  if (/구간/.test(s)) return null;
  const m = s.match(/(\d{1,3})\s*[mM미]/);
  if (!m) return null;
  const v = Number(m[1]);
  return v >= 5 && v <= 150 ? v : null;
}

function headings(samples) {
  const h = [];
  for (let i = 0; i + 1 < samples.length; i++) {
    const [x0, y0] = samples[i].p;
    const [x1, y1] = samples[i + 1].p;
    const k = Math.cos((y0 * Math.PI) / 180);
    h.push(Math.atan2(y1 - y0, (x1 - x0) * k));
  }
  return h;
}

/** 경로 기하: 5m 간격 방향 + 회전 안내 위치 (한 번만 만들어 둬요) */
function routeGeo(path, guides = []) {
  const cum = cumulative(path);
  const samples = resample(path, cum, STEP_M);
  const head = headings(samples);
  const turnAt = guides
    .filter((g) => isManeuver(g.type))
    .map((g) => projectOnPath(path, cum, [g.x, g.y]))
    .filter((p) => p && p.offsetM <= 50)
    .map((p) => p.alongM);
  return { path, cum, head, turnAt, total: cum[cum.length - 1] };
}

/** alongM 뒤 LOOK_M 안에서 60m 동안 가장 많이 도는 곳: { startM, deg } (회전 안내 근처는 빼요) */
function bendAfter(geo, alongM) {
  const win = Math.round(WIN_M / STEP_M);
  const i0 = Math.max(0, Math.floor(alongM / STEP_M));
  const i1 = Math.min(geo.head.length - win, Math.floor((alongM + LOOK_M) / STEP_M));
  let best = null;
  for (let i = i0; i <= i1; i++) {
    const a = i * STEP_M;
    const b = a + WIN_M;
    if (geo.turnAt.some((t) => t >= a - GUIDE_CLEAR_M && t <= b + GUIDE_CLEAR_M)) continue;
    let sum = 0;
    for (let j = i; j < i + win; j++) sum += wrap(geo.head[j + 1] - geo.head[j]);
    const deg = Math.abs(sum) * DEG;
    if (!best || deg > best.deg) best = { i, deg };
    // 뚜렷이 휘는 첫 커브를 찾으면 그 커브가 가장 많이 도는 칸까지만 더 보고 멈춰요
    if (best.deg >= CLEAR_TURN_DEG && deg < best.deg) break;
  }
  if (!best) return null;
  // 휘기 시작하는 곳: 그 60m 안에서 처음으로 방향이 바뀌기 시작한 칸
  let start = best.i;
  for (let j = best.i; j < best.i + win; j++) {
    if (Math.abs(wrap(geo.head[j + 1] - geo.head[j])) * DEG >= 1) {
      start = j;
      break;
    }
  }
  return { startM: start * STEP_M, deg: best.deg };
}

function moveTo(geo, p, alongM, attrs) {
  const s = Math.max(0, Math.min(geo.total, alongM));
  const [x, y] = pointAt(geo.path, geo.cum, s);
  return { ...p, x, y, alongM: Math.round(s), attrs: { ...p.attrs, ...attrs } };
}

/** 굽은도로 표지: 뒤에 내 경로가 실제로 휘면 커브 자리로, 아니면 null */
function refineCurveSign(geo, p) {
  const bend = bendAfter(geo, p.alongM);
  if (!bend || bend.deg < MIN_TURN_DEG) return null;
  const radius = WIN_M / (bend.deg / DEG);
  return moveTo(geo, p, bend.startM, {
    targetKmh: targetKmh(radius),
    radiusM: Math.round(radius),
    signAlongM: p.alongM,
    source: 'sign',
  });
}

/** 과속방지턱 표지들 → 방지턱 자리 (한 쌍은 하나로) */
function refineBumpSigns(geo, bumps) {
  const sorted = [...bumps].sort((a, b) => a.alongM - b.alongM);
  const out = [];
  let i = 0;
  while (i < sorted.length) {
    const a = sorted[i];
    const b = sorted[i + 1];
    const aA = aheadMOf(a.attrs?.signName);
    const aB = b ? aheadMOf(b.attrs?.signName) : null;
    // 한 쌍: 다음 표지가 가깝고, 두 표지의 '앞 거리'를 더한 만큼(± 25m) 떨어져 있거나 거리 정보가 없으면 60m 안
    const gap = b ? b.alongM - a.alongM : Infinity;
    const pair =
      b &&
      gap <= BUMP_PAIR_M &&
      (aA != null && aB != null ? Math.abs(gap - (aA + aB)) <= 25 : gap <= 60);
    if (pair) {
      out.push(moveTo(geo, a, (a.alongM + b.alongM) / 2, { signs: 2, signAlongM: a.alongM, source: 'sign' }));
      i += 2;
    } else {
      out.push(moveTo(geo, a, a.alongM + (aA ?? BUMP_DEFAULT_AHEAD_M), { signs: 1, signAlongM: a.alongM, source: 'sign' }));
      i += 1;
    }
  }
  return out;
}

const isSign = (p) => p.attrs && (p.attrs.signName || p.attrs.sign);

/**
 * DB 지점 중 도로안전표지(굽은도로 · 과속방지턱)를 경로에 맞게 다듬어요. 다른 지점은 그대로
 * @param {object[]} dbPoints findCoachingPoints 결과 (alongM 포함)
 * @param {[number, number][]} path
 * @param {object[]} guides 카카오 길안내
 */
function refineSignPoints(dbPoints, path, guides = []) {
  if (!dbPoints.some(isSign) || !path || path.length < 2) return dbPoints;
  const geo = routeGeo(path, guides);
  const rest = [];
  const bumps = [];
  const out = [];
  for (const p of dbPoints) {
    if (!isSign(p)) rest.push(p);
    else if (p.type === 'BUMP') bumps.push(p);
    else if (p.type === 'CURVE') {
      const q = refineCurveSign(geo, p);
      if (q) out.push(q);
    } else rest.push(p);
  }
  // 같은 커브를 가리키는 표지 여럿(S자 앞 두 장 등)은 하나로 — 더 낮은 목표 속도를 남겨요
  out.sort((a, b) => a.alongM - b.alongM);
  const curves = [];
  for (const q of out) {
    const last = curves[curves.length - 1];
    if (last && q.alongM - last.alongM <= WIN_M) {
      if (q.attrs.targetKmh < last.attrs.targetKmh) last.attrs = { ...last.attrs, targetKmh: q.attrs.targetKmh, radiusM: q.attrs.radiusM };
    } else curves.push(q);
  }
  // 방지턱 자체 위치 데이터(전국과속방지턱표준데이터)가 가까이 있으면 표지로 짐작한 방지턱은 빼요 (실제 자리가 더 정확해요)
  const realBumps = rest.filter((p) => p.type === 'BUMP').map((p) => p.alongM);
  const signBumps = refineBumpSigns(geo, bumps).filter((p) => !realBumps.some((a) => Math.abs(a - p.alongM) <= BUMP_REAL_M));
  return [...rest, ...curves, ...signBumps].sort((a, b) => a.alongM - b.alongM);
}

module.exports = { refineSignPoints, aheadMOf, bendAfter, routeGeo };
