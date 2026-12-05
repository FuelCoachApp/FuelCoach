// 길찾기: GET /api/directions?origin=경도,위도&destination=경도,위도
// 선택: waypoints=경도,위도|경도,위도  priority=RECOMMEND|TIME|DISTANCE
//       avoid=toll,schoolzone  fuel=GASOLINE  hipass=true  alternatives=true
//       heading=0~359 (재탐색 때 차가 달리는 방향 — 카카오가 그 방향 차로에서 출발하는 길을 찾아요)
//       carType=1~7 (카카오 차종 = 통행료 차종: 1 승용·16인승 이하 승합, 2 17~32인승 승합, 6 경차, 7 이륜차)
const router = require('express').Router();
const { getDirections } = require('../services/kakao');
const { findCoachingPoints } = require('../services/coaching');
const { PRIORITIES, AVOIDS, FUELS } = require('../models/common');

function badRequest(message) {
  const err = new Error(message);
  err.status = 400;
  err.code = 'BAD_REQUEST';
  err.expose = true;
  return err;
}

function parsePoint(text, label) {
  const [x, y] = String(text || '').split(',').map(Number);
  if (!Number.isFinite(x) || !Number.isFinite(y) || x < 124 || x > 132 || y < 33 || y > 39) {
    throw badRequest(`${label}는 "경도,위도" 순서로 보내 주세요. 예: 127.1464,36.8101`);
  }
  return { x, y };
}

function pick(value, allowed, fallback, label) {
  if (value === undefined || value === '') return fallback;
  if (!allowed.includes(value)) throw badRequest(`${label}는 ${allowed.join(', ')} 중 하나여야 해요.`);
  return value;
}

router.get('/', async (req, res) => {
  const q = req.query;

  const waypoints = q.waypoints ? String(q.waypoints).split('|').map((w) => parsePoint(w, 'waypoints')) : [];
  if (waypoints.length > 5) throw badRequest('경유지는 5개까지만 넣을 수 있어요.');

  const avoid = q.avoid ? String(q.avoid).split(',').map((s) => s.trim()).filter(Boolean) : [];
  for (const a of avoid) pick(a, AVOIDS, null, 'avoid');

  let carType = 1;
  if (q.carType !== undefined && q.carType !== '') {
    carType = Number(q.carType);
    if (!Number.isInteger(carType) || carType < 1 || carType > 7) throw badRequest('carType은 1~7 사이 숫자예요.');
  }

  let heading = null;
  if (q.heading !== undefined && q.heading !== '') {
    heading = Number(q.heading);
    if (!Number.isFinite(heading)) throw badRequest('heading은 0~359 사이 숫자예요.');
    heading = ((Math.round(heading) % 360) + 360) % 360;
  }

  const opts = {
    origin: parsePoint(q.origin, 'origin'),
    destination: parsePoint(q.destination, 'destination'),
    waypoints,
    priority: pick(q.priority, PRIORITIES, 'RECOMMEND', 'priority'),
    avoid,
    carFuel: pick(q.fuel, FUELS, 'GASOLINE', 'fuel'),
    carHipass: q.hipass === 'true',
    carType,
    alternatives: q.alternatives === 'true',
  };
  let routes;
  try {
    routes = await getDirections({ ...opts, originAngle: heading });
  } catch (err) {
    // 방향을 넣어서 못 찾으면(카카오가 거절 · 그 방향 도로 없음) 방향 없이 한 번 더
    if (heading === null || !['KAKAO_ERROR', 'NO_ROUTE'].includes(err.code)) throw err;
    routes = await getDirections(opts);
  }

  for (const route of routes) {
    route.coachingPoints = await findCoachingPoints(route.path);
  }

  // 카카오 응답은 여기서 앱으로 보내고 끝. DB에 저장하지 않아요.
  res.json({ routes });
});

module.exports = router;
