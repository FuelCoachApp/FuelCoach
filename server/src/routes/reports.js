// 리포트 API (로그인 필요) — 내 주행 기록만 모아서 보여 줘요
//   GET /api/reports/monthly?month=2026-12   레포트 화면 달력·이번 달 합계·그 달 주행 목록
//        (month 를 빼면 이번 달, 한국 시간 기준)
//        → { month, prevMonth, nextMonth, hasNext, today, totals, prevMonthSavedWon, days, trips }
//          days: { "3": { savedWon, trips } } — 달력 칸 아래 숫자 (키는 날짜)
//   GET /api/reports/summary                 지금까지 누적 (나의 정보 화면, 레포트 위쪽 카드)
//        → { totals: { trips, distanceM, savedWon, savedL, avgKmL }, byVehicle: { 차id: { distanceM, savedWon } }, latestTrip, prevEcoScore }
const router = require('express').Router();
const mongoose = require('mongoose');
const Trip = require('../models/Trip');
const { httpError } = require('../utils/httpError');
const { MIN_TRIP_M } = require('../services/fuelSaving');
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

function sumTrips(trips) {
  const t = { trips: trips.length, distanceM: 0, savedWon: 0, savedL: 0, estimatedL: 0 };
  for (const trip of trips) {
    t.distanceM += trip.measured?.distanceM || 0;
    t.savedWon += trip.fuel?.savedWon || 0;
    t.savedL += trip.fuel?.savedL || 0;
    t.estimatedL += trip.fuel?.estimatedL || 0;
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
  const [trips, prevTrips] = await Promise.all([
    Trip.find({ userId, month, ...MOVED }).sort({ startedAt: -1 }).lean(),
    Trip.find({ userId, month: prevMonth, ...MOVED }).lean(),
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
    },
    latestTrip: trips[0] ? tripView(trips[0]) : null, // 레포트 위쪽 에코 점수 카드
    prevEcoScore: trips[1]?.ecoScore ?? null, // "지난 주행보다 ▲ ○점"
  });
});

module.exports = router;
