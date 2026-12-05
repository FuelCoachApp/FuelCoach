// 경로선 계산 도우미 — 좌표는 [경도, 위도]
//   경로 위 몇 km 지점의 좌표, 점이 경로선에서 얼마나 떨어져 있는지 · 출발에서 몇 m 지점인지
const R = 6371008.8;
const rad = (d) => (d * Math.PI) / 180;

function distanceM(a, b) {
  const dLat = rad(b[1] - a[1]);
  const dLng = rad(b[0] - a[0]);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a[1])) * Math.cos(rad(b[1])) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** 경로 각 점까지 출발에서 따라온 거리(m) */
function cumulative(path) {
  const cum = [0];
  for (let i = 1; i < path.length; i++) cum.push(cum[i - 1] + distanceM(path[i - 1], path[i]));
  return cum;
}

/** 출발에서 alongM 만큼 간 곳의 좌표 */
function pointAlong(path, cum, alongM) {
  const total = cum[cum.length - 1] || 0;
  const a = Math.max(0, Math.min(total, alongM));
  let i = 0;
  while (i + 1 < cum.length - 1 && cum[i + 1] < a) i++;
  const seg = cum[i + 1] - cum[i] || 1;
  const t = (a - cum[i]) / seg;
  const p0 = path[i];
  const p1 = path[i + 1] || p0;
  return [p0[0] + (p1[0] - p0[0]) * t, p0[1] + (p1[1] - p0[1]) * t];
}

/** 점 p 를 경로선에 비춰 봤을 때 { offsetM: 경로선까지 거리, alongM: 출발에서 몇 m 지점, side: 진행 방향 왼쪽 · 오른쪽 } */
function projectOnPath(path, cum, p) {
  const kx = Math.cos(rad(p[1])) * rad(1) * R;
  const ky = rad(1) * R;
  let best = null;
  for (let i = 0; i + 1 < path.length; i++) {
    const ax = (path[i][0] - p[0]) * kx;
    const ay = (path[i][1] - p[1]) * ky;
    const dx = (path[i + 1][0] - p[0]) * kx - ax;
    const dy = (path[i + 1][1] - p[1]) * ky - ay;
    const len2 = dx * dx + dy * dy;
    const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len2));
    const qx = ax + t * dx; // 경로선 위 가장 가까운 곳 (p 기준)
    const qy = ay + t * dy;
    const d = Math.hypot(qx, qy);
    if (!best || d < best.offsetM) {
      // 진행 방향 기준 왼쪽 · 오른쪽: 진행 방향(dx, dy) × (경로선 → p) 의 부호
      const cross = dx * -qy - dy * -qx;
      best = { offsetM: d, alongM: cum[i] + t * (cum[i + 1] - cum[i]), side: cross > 0 ? 'left' : 'right' };
    }
  }
  return best;
}

module.exports = { distanceM, cumulative, pointAlong, projectOnPath };
