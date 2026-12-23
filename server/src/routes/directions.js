// 길찾기: GET /api/directions?origin=경도,위도&destination=경도,위도
// 선택: waypoints=경도,위도|경도,위도  priority=RECOMMEND|TIME|DISTANCE
//       avoid=toll,schoolzone  fuel=GASOLINE  hipass=true  alternatives=true
//       heading=0~359 (재탐색 때 차가 달리는 방향 — 카카오가 그 방향 차로에서 출발하는 길을 찾아요)
//       carType=1~7 (카카오 차종 = 통행료 차종: 1 승용·16인승 이하 승합, 2 17~32인승 승합, 6 경차, 7 이륜차)
const router = require('express').Router();
const { getDirections } = require('../services/kakao');
const { routeCoachingPoints } = require('../services/routeCoaching');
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

/** 길찾기 조건(쿼리)을 읽어요 — 길찾기 · 출발 시간 비교가 같이 써요 */
function parseOptions(q) {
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
  return { opts, heading };
}

router.get('/', async (req, res) => {
  const { opts, heading } = parseOptions(req.query);
  let routes;
  try {
    routes = await getDirections({ ...opts, originAngle: heading });
  } catch (err) {
    // 방향을 넣어서 못 찾으면(카카오가 거절 · 그 방향 도로 없음) 방향 없이 한 번 더
    if (heading === null || !['KAKAO_ERROR', 'NO_ROUTE'].includes(err.code)) throw err;
    routes = await getDirections(opts);
  }

  // trafficOnly=true: 주행 중 실시간 정체 색·소요시간만 갱신할 때는 무거운 코칭 지점/고도 계산을 건너뛰어요
  if (req.query.trafficOnly !== 'true') {
    // 코칭 지점: 공공데이터(DB) + 경로 모양으로 찾은 급커브 + 고도로 찾은 내리막 (경로 여러 개는 동시에)
    await Promise.all(
      routes.map(async (route) => {
        const { points, slopeSource, elevation } = await routeCoachingPoints(route);
        route.coachingPoints = points;
        route.slopeSource = slopeSource;
        route.elevation = elevation;
      }),
    );
  }

  // 카카오 응답은 여기서 앱으로 보내고 끝. DB에 저장하지 않아요.
  res.json({ routes });
});

// 출발 시간 비교: GET /api/directions/departures?origin=&destination=&...(길찾기와 같은 조건)&offsets=0,15,30,60
//   offsets: 지금부터 몇 분 뒤 출발인지 (0~1440, 최대 8개). 0(지금)은 실시간 교통, 나머지는 카카오 미래 운행 정보(예상 교통)로 계산해요
//   응답: { departures: [{ offsetMin, departAt, duration(초), distance(m), toll(원) } | { offsetMin, departAt, error }] }
const pad2 = (n) => String(n).padStart(2, '0');
/** 한국 시각 'yyyyMMddHHmm' (서버가 어느 나라에 있든) */
function kstStamp(date) {
  const k = new Date(date.getTime() + 9 * 3600 * 1000);
  return `${k.getUTCFullYear()}${pad2(k.getUTCMonth() + 1)}${pad2(k.getUTCDate())}${pad2(k.getUTCHours())}${pad2(k.getUTCMinutes())}`;
}

router.get('/departures', async (req, res) => {
  const { opts } = parseOptions(req.query);
  const raw = req.query.offsets ? String(req.query.offsets).split(',') : ['0', '15', '30', '60'];
  const offsets = [...new Set(raw.map(Number))].filter((n) => Number.isInteger(n) && n >= 0 && n <= 1440).sort((a, b) => a - b);
  if (!offsets.length || offsets.length > 8) throw badRequest('offsets는 0~1440 사이 분을 1~8개 보내 주세요. 예: 0,15,30,60');

  const now = Date.now();
  const base = { ...opts, alternatives: false };
  const departures = await Promise.all(
    offsets.map(async (offsetMin) => {
      const at = new Date(now + offsetMin * 60 * 1000);
      try {
        const [route] = await getDirections(offsetMin === 0 ? base : { ...base, departureTime: kstStamp(at) });
        return { offsetMin, departAt: at.toISOString(), duration: route.duration, distance: route.distance, toll: route.toll };
      } catch (err) {
        // 한 시각만 실패하면 그 칸만 비워요 (카카오 한도 · 일시 오류)
        if (err.code === 'KAKAO_AUTH') throw err;
        return { offsetMin, departAt: at.toISOString(), error: err.message };
      }
    }),
  );
  if (departures.every((d) => d.error)) throw Object.assign(new Error(departures[0].error), { status: 502, code: 'KAKAO_ERROR', expose: true });
  res.json({ departures });
});

module.exports = router;
