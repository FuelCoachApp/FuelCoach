// 리포트 API (로그인 필요) — 내 주행 기록만 모아서 보여 줘요
//   GET /api/reports/monthly?month=2026-12   레포트 화면 달력·이번 달 합계·그 달 주행 목록
//        (month 를 빼면 이번 달, 한국 시간 기준)
//        → { month, prevMonth, nextMonth, hasNext, today, totals, prevMonthSavedWon, days, trips }
//          days: { "3": { savedWon, trips } } — 달력 칸 아래 숫자 (키는 날짜)
//   GET /api/reports/summary                 지금까지 누적 (나의 정보 화면, 레포트 위쪽 카드)
//        → { totals: { trips, distanceM, savedWon, savedL, avgKmL, officialKmL, realWorldFactor }, byVehicle: { 차id: { distanceM, savedWon } }, latestTrip, ecoScore, ecoChange, ecoStart }
//          avgKmL 은 계기판처럼 잰 값이 아니라 '공인연비 × 실제 도로 보정 + 코칭 절감'으로 계산한 추정 연비예요
const router = require('express').Router();
const mongoose = require('mongoose');
const Trip = require('../models/Trip');
const { httpError } = require('../utils/httpError');
const { MIN_TRIP_M, REAL_WORLD_FACTOR, ECO_START, ecoScoreOf } = require('../services/fuelSaving');
const { tripView } = require('./trips');

// 거의 안 움직인 기록(예전에 잘못 저장된 것)은 점수·합계·목록에서 빼요
const MOVED = { 'measured.distanceM': { $gte: MIN_TRIP_M } };

const KST_MS = 9 * 60 * 60 * 1000;
const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

function ensureDb() {
  if (mongoose.connection.readyState !== 1) {
    throw httpError(503, 'DB_UNAVAILABLE', '데이터베이스에 연결되지 않았어요.');
  }
}

const kst = (d) => new Date(new Date(d).getTime() + KST_MS);
const currentMonth = () => kst(Date.now()).toISOString().slice(0, 7);
const kstDay = (d) => kst(d).getUTCDate();
function shiftMonth(month, delta) {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1 + delta, 1)).toISOString().slice(0, 7);
}
const round = (n, digits) => Math.round(n * 10 ** digits) / 10 ** digits;
/** 한국 시간으로 그 달 1일 0시 ~ 다음 달 1일 0시 */
function monthRange(month) {
  const start = (m) => new Date(Date.parse(`${m}-01T00:00:00Z`) - KST_MS);
  return { $gte: start(month), $lt: start(shiftMonth(month, 1)) };
}

function sumTrips(trips) {
  const t = { trips: trips.length, distanceM: 0, savedWon: 0, savedL: 0, estimatedL: 0, baselineL: 0 };
  for (const trip of trips) {
    t.distanceM += trip.measured?.distanceM || 0;
    t.savedWon += trip.fuel?.savedWon || 0;
    t.savedL += trip.fuel?.savedL || 0;
    t.estimatedL += trip.fuel?.estimatedL || 0;
    t.baselineL += trip.fuel?.baselineL || 0;
  }
  return t;
}

/* ---------- 월별 (레포트 달력) ---------- */
router.get('/monthly', async (req, res) => {
  ensureDb();
  const month = req.query.month === undefined || req.query.month === '' ? currentMonth() : String(req.query.month);
  if (!MONTH_RE.test(month)) throw httpError(400, 'BAD_REQUEST', '달은 2026-12 처럼 "연도-월" 형식으로 보내 주세요.', 'month');

  const userId = req.user.id;
  const prevMonth = shiftMonth(month, -1);
  // 달은 시작 시각(한국 시간)으로 골라요 — month 칸이 비어 있는 기록(12월 10일 ~ 이번 수정 전 저장분)도 빠지지 않게
  const [trips, prevTrips] = await Promise.all([
    Trip.find({ userId, startedAt: monthRange(month), ...MOVED }).sort({ startedAt: -1 }).lean(),
    Trip.find({ userId, startedAt: monthRange(prevMonth), ...MOVED }).lean(),
  ]);

  const sum = sumTrips(trips);
  const days = {};
  for (const trip of trips) {
    const d = kstDay(trip.startedAt);
    if (!days[d]) days[d] = { savedWon: 0, trips: 0 };
    days[d].savedWon += trip.fuel?.savedWon || 0;
    days[d].trips += 1;
  }

  const now = currentMonth();
  res.json({
    month,
    prevMonth,
    nextMonth: shiftMonth(month, 1),
    hasNext: month < now, // 이번 달이면 ▶(다음 달) 버튼을 막아요
    today: month === now ? kstDay(Date.now()) : null, // 달력에 '오늘' 표시
    totals: { trips: sum.trips, distanceM: sum.distanceM, savedWon: sum.savedWon, savedL: round(sum.savedL, 3) },
    prevMonthSavedWon: sumTrips(prevTrips).savedWon, // "지난달보다 ○원"
    days,
    trips: trips.map((t) => ({ ...tripView(t), day: kstDay(t.startedAt) })),
  });
});

/** 내 에코 점수와 이번 주행으로 실제로 바뀐 점수 (100점 · 0점에 닿으면 ecoDelta 보다 적게 바뀌어요: 98점에서 +4 → 100점 = +2) */
function ecoView(trips) {
  const { score, after } = ecoScoreOf(trips);
  const [latest, prev] = trips; // 최근 것부터
  const ecoChange = latest ? after.get(String(latest._id)) - (prev ? after.get(String(prev._id)) : ECO_START) : null;
  return { ecoScore: score, ecoChange };
}

/* ---------- 누적 (나의 정보, 레포트 위쪽) ---------- */
router.get('/summary', async (req, res) => {
  ensureDb();
  const trips = await Trip.find({ userId: req.user.id, ...MOVED }).sort({ startedAt: -1 }).lean();
  const sum = sumTrips(trips);
  const km = sum.distanceM / 1000;

  // 차별 합계 (내 차 관리 카드의 '이 차로 ○km · ○원 절약')
  const byVehicle = {};
  for (const trip of trips) {
    if (!trip.vehicleId) continue;
    const id = String(trip.vehicleId);
    if (!byVehicle[id]) byVehicle[id] = { distanceM: 0, savedWon: 0 };
    byVehicle[id].distanceM += trip.measured?.distanceM || 0;
    byVehicle[id].savedWon += trip.fuel?.savedWon || 0;
  }

  res.json({
    byVehicle,
    totals: {
      trips: sum.trips,
      distanceM: sum.distanceM,
      savedWon: sum.savedWon,
      savedL: round(sum.savedL, 3),
      avgKmL: sum.estimatedL > 0 ? round(km / sum.estimatedL, 1) : null, // 지금까지 평균 연비 (추정)
      // 추정의 기준: 주행에 쓴 차들의 공인연비(거리로 가중 평균)와 실제 도로 보정값 → 화면에 '공인 ○km/L × 0.85' 로 보여 줘요
      officialKmL: sum.baselineL > 0 ? round(km / sum.baselineL / REAL_WORLD_FACTOR, 1) : null,
      realWorldFactor: REAL_WORLD_FACTOR,
    },
    latestTrip: trips[0] ? tripView(trips[0]) : null, // 레포트 위쪽 에코 점수 카드 (latestTrip.ecoDelta = 이번 주행으로 바뀐 점수)
    // 에코 점수 = 내 점수(누적): 처음 50점 → 주행마다 코칭을 잘 지키면 오르고 안 지키면 내려가요 (0 ~ 100)
    ...ecoView(trips),
    ecoStart: ECO_START,
  });
});

module.exports = router;
