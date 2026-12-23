// 길찾기 경로 하나의 코칭 지점 모으기
//   - 공공데이터 지점 (DB coaching_points: 단속카메라 · 방지턱 · 도로안전표지의 굽은도로 · 오르막 · 내리막 …)
//   - 경로 모양으로 찾은 급커브 (curves.js)
//   - 고도로 찾은 내리막 · 오르막 (slope.js)
// 겹치는 것 정리
//   - 굽은도로 표지 뒤 250m 안에 경로로 찾은 커브가 있으면 표지는 빼요 (경로로 찾은 쪽이 위치 · 목표 속도가 정확해요)
//   - 오르막 · 내리막 표지는 고도로 방향을 확인해서 맞는 것만 남겨요 (표지는 한쪽 방향 차만 보고 서 있어요)
//     고도로 이미 찾은 같은 구간이면 표지는 빼요
//   - 굽은도로 · 과속방지턱 표지는 위치 · 방향을 경로에 맞게 다듬어요 (signPoints.js)
const { findCoachingPoints } = require('./coaching');
const { refineSignPoints } = require('./signPoints');
const { findCurves } = require('./curves');
const { analyzeSlopes, slopeNear, profileForApp } = require('./slope');
const { findCruise } = require('./cruise');

const NO_SLOPES = { source: null, points: [], profile: null, loose: [] };
const round1 = (n) => Math.round(n * 10) / 10;

async function routeCoachingPoints(route) {
  const [dbPoints, slopes] = await Promise.all([
    findCoachingPoints(route.path),
    analyzeSlopes(route.path).catch((err) => {
      console.warn(`[경사] 계산 실패 — ${err.message}`);
      return NO_SLOPES;
    }),
  ]);
  let curves = [];
  try {
    curves = findCurves(route.path, route.guides);
  } catch (err) {
    console.warn(`[커브] 계산 실패 — ${err.message}`);
  }

  const kept = [];
  for (const p of dbPoints) {
    if (p.type === 'CURVE') {
      if (curves.some((c) => c.alongM >= p.alongM - 50 && c.alongM <= p.alongM + 250)) continue;
    } else if (p.type === 'UPHILL' || p.type === 'DOWNHILL') {
      // 오르막 코칭은 보내지 않아요. 도로안전표지는 방향 정보가 없어 반대 방향(실제 내리막)에 서 있을 수도 있어서
      // 현재 주행 방향의 고도가 내리막인 경우에만 'DOWNHILL' 로 확인해 남겨요.
      const run = slopeNear(slopes, p.alongM, 'DOWNHILL');
      if (!run) continue;
      const { s } = slopes.profile;
      const dup = slopes.points.some((q) => q.type === 'DOWNHILL' && q.alongM <= s[run.b] && q.alongM + (q.attrs.lengthM || 0) >= s[run.a]);
      if (dup) continue;
      kept.push({ ...p, type: 'DOWNHILL', attrs: { ...p.attrs, gradePct: round1(run.grade * 100), lengthM: Math.round(run.lengthM), source: 'sign' } });
      continue;
    }
    kept.push(p);
  }

  let signed = kept;
  try {
    // 옮긴 굽은도로 표지가 경로로 찾은 커브와 같은 곳이면 빼요 (경로로 찾은 쪽이 더 정확해요)
    signed = refineSignPoints(kept, route.path, route.guides).filter(
      (p) => !(p.type === 'CURVE' && p.attrs?.source === 'sign' && curves.some((c) => Math.abs(c.alongM - p.alongM) <= 80)),
    );
  } catch (err) {
    console.warn(`[표지] 다듬기 실패 — ${err.message}`);
  }

  const points = [...signed, ...curves, ...slopes.points];
  // 막힘 없이 2km 넘게 이어지는 길: '일정한 속도로 가세요' (다른 코칭 · 회전 안내가 없는 곳만)
  let cruise = [];
  try {
    cruise = findCruise(route, points);
  } catch (err) {
    console.warn(`[정속] 계산 실패 — ${err.message}`);
  }

  return {
    points: [...points, ...cruise].sort((a, b) => a.alongM - b.alongM),
    slopeSource: slopes.source, // 고도를 어디서 받았는지 (null 이면 경사 코칭 없음 → 앱이 폰 센서로 내리막을 재요)
    elevation: profileForApp(slopes), // { s: [경로 위 m], e: [높이 m] } — 앱이 코칭 지점 앞길의 경사를 재요 (없으면 null)
  };
}

module.exports = { routeCoachingPoints };
