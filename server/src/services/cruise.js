// 막힘 없는 길에서 '일정한 속도로 가세요' 코칭 지점 (CRUISE)
//   고속도로처럼 뚫린 길을 오래 달릴 때는 속도를 올렸다 내렸다 하지 않고 일정하게 가는 게 연비에 가장 좋아요.
//   카카오가 '원활'(교통 상태 4)이라고 한 도로가 2km 넘게 이어지고,
//   그 사이에 다른 코칭(회전 · 단속카메라 · 급커브 · 오르막/내리막 …)이나 회전 안내가 없는 구간의 시작에 지점을 놓아요.
//   ※ 교통 상태는 길을 찾은 순간의 값이에요 (주행 중에는 재탐색 · 새로고침 때 바뀌어요)
const { cumulative, pointAt, projectOnPath } = require('./pathGeo');
const { isManeuver } = require('./curves');

const OPEN = 4; // 원활
const MIN_LEN_M = 2000; // 이만큼 이어져야
const POINT_BEFORE_M = 400; // 다른 코칭 지점 앞 이만큼은 (그 코칭 구간이라) 빼요
const POINT_AFTER_M = 100;
const GUIDE_BEFORE_M = 300; // 회전 · 출구 안내 앞뒤
const GUIDE_AFTER_M = 150;
const START_SKIP_M = 200; // 구간이 시작되고 조금 지나서 알려요 (회전 · 합류 직후 바로 말고)

/** 구간들에서 막힌 곳(blocks)을 빼요 */
function subtract(spans, blocks) {
  let out = spans;
  for (const [b0, b1] of blocks) {
    const next = [];
    for (const [a0, a1] of out) {
      if (b1 <= a0 || b0 >= a1) next.push([a0, a1]);
      else {
        if (b0 > a0) next.push([a0, b0]);
        if (b1 < a1) next.push([b1, a1]);
      }
    }
    out = next;
  }
  return out;
}

/**
 * @param route  카카오 경로 { path, roads: [{ trafficState, from, to }], guides }
 * @param points 이미 찾은 코칭 지점들 (alongM 있음)
 */
function findCruise(route, points) {
  const { path, roads = [], guides = [] } = route;
  if (!path || path.length < 2 || !roads.length) return [];
  const cum = cumulative(path);
  const total = cum[cum.length - 1];

  // 원활한 도로가 이어진 구간 [시작 m, 끝 m]
  const spans = [];
  for (const r of roads) {
    if (r.trafficState !== OPEN) continue;
    const a = cum[r.from] ?? 0;
    const b = cum[r.to] ?? a;
    const last = spans[spans.length - 1];
    if (last && a - last[1] < 1) last[1] = b;
    else spans.push([a, b]);
  }
  if (!spans.length) return [];

  const blocks = [];
  for (const p of points) {
    const a = Number(p.alongM) || 0;
    const len = p.type === 'UPHILL' || p.type === 'DOWNHILL' ? Number(p.attrs?.lengthM) || 0 : 0; // 경사 구간은 끝날 때까지
    blocks.push([a - POINT_BEFORE_M, a + Math.max(POINT_AFTER_M, len)]);
  }
  for (const g of guides) {
    if (!isManeuver(g.type) || !Number.isFinite(g.x)) continue;
    const { alongM, offsetM } = projectOnPath(path, cum, [g.x, g.y]);
    if (offsetM < 40) blocks.push([alongM - GUIDE_BEFORE_M, alongM + GUIDE_AFTER_M]);
  }
  blocks.push([total - 500, total + 1]); // 목적지 바로 앞은 빼요

  return subtract(spans, blocks)
    .filter(([a, b]) => b - a >= MIN_LEN_M)
    .map(([a, b]) => {
      const at = Math.min(b, a + START_SKIP_M);
      const [x, y] = pointAt(path, cum, at);
      return {
        id: `cruise:${Math.round(at)}`,
        type: 'CRUISE',
        x,
        y,
        alongM: Math.round(at),
        offsetM: 0,
        attrs: { lengthM: Math.round(b - at), label: '막힘 없는 길', source: 'traffic' },
      };
    });
}

module.exports = { findCruise };
