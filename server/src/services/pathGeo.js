// 경로선 계산 도우미 (경사 · 급커브 계산이 같이 써요)
//   path: [[경도, 위도], ...] — 카카오 길찾기 경로선
const R = 6371000;
const toRad = (d) => (d * Math.PI) / 180;

/** 두 점 사이 거리(m) */
function distanceM(a, b) {
  const dLat = toRad(b[1] - a[1]);
  const dLng = toRad(b[0] - a[0]);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a[1])) * Math.cos(toRad(b[1])) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** 출발점에서 각 점까지 경로를 따라간 거리(m) */
function cumulative(path) {
  const cum = [0];
  for (let i = 1; i < path.length; i += 1) cum.push(cum[i - 1] + distanceM(path[i - 1], path[i]));
  return cum;
}

/** 출발점에서 s m 간 곳의 좌표 */
function pointAt(path, cum, s) {
  if (s <= 0) return path[0];
  const total = cum[cum.length - 1];
  if (s >= total) return path[path.length - 1];
  let lo = 0;
  let hi = cum.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (cum[mid] <= s) lo = mid;
    else hi = mid;
  }
  const seg = cum[hi] - cum[lo] || 1;
  const t = (s - cum[lo]) / seg;
  return [path[lo][0] + (path[hi][0] - path[lo][0]) * t, path[lo][1] + (path[hi][1] - path[lo][1]) * t];
}

/** 경로를 step m 간격 점들로 (마지막 점 포함) */
function resample(path, cum, step) {
  const total = cum[cum.length - 1];
  const out = [];
  for (let s = 0; s < total; s += step) out.push({ s, p: pointAt(path, cum, s) });
  out.push({ s: total, p: path[path.length - 1] });
  return out;
}

/** 이 근처를 평면(m)으로 펴는 변환 — 좁은 범위의 각도 · 곡률 계산용 */
function localFrame(origin) {
  const kx = Math.cos(toRad(origin[1])) * (Math.PI / 180) * R;
  const ky = (Math.PI / 180) * R;
  return {
    toXY: (p) => [(p[0] - origin[0]) * kx, (p[1] - origin[1]) * ky],
    toLngLat: (q) => [origin[0] + q[0] / kx, origin[1] + q[1] / ky],
  };
}

/** 점 p 를 경로선에 내렸을 때 출발점에서 거리(m)와 떨어진 거리(m) — 가장 가까운 선분 기준 */
function projectOnPath(path, cum, p) {
  const f = localFrame(p);
  let best = { alongM: 0, offsetM: Infinity };
  for (let i = 0; i + 1 < path.length; i += 1) {
    const a = f.toXY(path[i]);
    const b = f.toXY(path[i + 1]);
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const len2 = dx * dx + dy * dy;
    const t = len2 ? Math.max(0, Math.min(1, (-a[0] * dx - a[1] * dy) / len2)) : 0;
    const qx = a[0] + dx * t;
    const qy = a[1] + dy * t;
    const off = Math.hypot(qx, qy);
    if (off < best.offsetM) best = { alongM: cum[i] + (cum[i + 1] - cum[i]) * t, offsetM: off };
  }
  return best;
}

module.exports = { distanceM, cumulative, pointAt, resample, localFrame, projectOnPath };
