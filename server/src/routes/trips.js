// 주행 기록 API (로그인 필요)
//   POST /api/trips        주행이 끝나면 기록 저장 → 서버가 연료·절감 금액·에코 점수를 계산해요 → 201 { trip }
//                          300m도 안 움직였으면 저장하지 않아요 → 200 { trip: null }
//   GET  /api/trips/:id    주행 1건 자세히 → { trip }
//
// POST 보낼 값 (거리·시간은 카카오 예상값이 아니라 앱이 GPS로 잰 값)
// {
//   "startedAt": "2026-12-03T09:10:00+09:00",   (필수)
//   "endedAt":   "2026-12-03T09:32:00+09:00",
//   "originLabel": "내 위치", "destLabel": "백석대학교",
//   "vehicleId": "내 차 id (없으면 기본 차량)",
//   "options": { "priority": "RECOMMEND", "avoid": [] },
//   "measured": { "distanceM": 8200, "durationS": 1320, "avgKmh": 37, "maxKmh": 72,   (distanceM·durationS 필수)
//                 "idleS": 140, "hardAccel": 1, "hardBrake": 0, "sharpTurn": 0 },
//   "coachingEvents": [{ "type": "CAMERA", "at": "...", "alertKmh": 62, "passKmh": 48, "limitKmh": 50, "followed": true, "maxDecelKmhS": 3.2, "braked": false }]
// }
const router = require('express').Router();
const mongoose = require('mongoose');
const Trip = require('../models/Trip');
const User = require('../models/User');
const Vehicle = require('../models/Vehicle');
const { COACH_TYPES, PRIORITIES, AVOIDS } = require('../models/common');
const { httpError } = require('../utils/httpError');
const { MIN_TRIP_M, calcTrip, ecoDelta, pickPricePerL } = require('../services/fuelSaving');

const MAX_DISTANCE_M = 2_000_000; // 2,000km
const MAX_DURATION_S = 2 * 24 * 60 * 60; // 이틀
const MAX_EVENTS = 300;

function ensureDb() {
  if (mongoose.connection.readyState !== 1) {
    throw httpError(503, 'DB_UNAVAILABLE', '데이터베이스에 연결되지 않았어요.');
  }
}

const text = (v, max = 60) => (typeof v === 'string' ? v.trim().slice(0, max) : undefined);

function toDate(v, field, required = false) {
  if (v === undefined || v === null || v === '') {
    if (required) throw httpError(400, 'BAD_REQUEST', `${field} 값이 필요해요.`, field);
    return undefined;
  }
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) throw httpError(400, 'BAD_REQUEST', `${field} 날짜 형식이 맞지 않아요.`, field);
  return d;
}

// 숫자 칸: 없으면 undefined, 있으면 min~max 안의 숫자여야 해요
function num(v, field, min, max, required = false) {
  if (v === undefined || v === null || v === '') {
    if (required) throw httpError(400, 'BAD_REQUEST', `${field} 값이 필요해요.`, field);
    return undefined;
  }
  const n = Number(v);
  if (!Number.isFinite(n) || n < min || n > max) {
    throw httpError(400, 'BAD_REQUEST', `${field} 값은 ${min}~${max} 사이 숫자여야 해요.`, field);
  }
  return n;
}

/** 앱으로 돌려주는 모양 (리포트 화면도 같은 모양을 써요) */
function tripView(t) {
  const events = t.coachingEvents || [];
  return {
    id: String(t._id),
    startedAt: t.startedAt,
    endedAt: t.endedAt ?? null,
    month: t.month,
    originLabel: t.originLabel ?? '',
    destLabel: t.destLabel ?? '',
    vehicleId: t.vehicleId ? String(t.vehicleId) : null,
    distanceM: t.measured?.distanceM ?? 0,
    durationS: t.measured?.durationS ?? 0,
    avgKmh: t.measured?.avgKmh ?? null,
    maxKmh: t.measured?.maxKmh ?? null,
    hardAccel: t.measured?.hardAccel ?? null, // 급가속 횟수 (재기 전의 옛 기록은 null)
    sharpTurn: t.measured?.sharpTurn ?? null, // 급회전 횟수 (폰 센서 · GPS 방향으로 잰 것, 재기 전의 옛 기록은 null)
    savedL: t.fuel?.savedL ?? 0,
    savedWon: t.fuel?.savedWon ?? 0,
    estimatedL: t.fuel?.estimatedL ?? 0,
    pricePerL: t.fuel?.pricePerL ?? null,
    ecoDelta: ecoDelta(t.measured, t.coachingEvents), // 이 주행으로 에코 점수(내 점수, 누적)가 바뀐 만큼 (−10 ~ +10)
    coachingFollowed: events.filter((e) => e.followed === true).length,
    coachingTotal: events.length,
  };
}

/* ---------- 주행 기록 저장 ---------- */
router.post('/', async (req, res) => {
  ensureDb();
  const b = req.body || {};
  const userId = req.user.id;

  // 1) 시간
  const startedAt = toDate(b.startedAt, 'startedAt', true);
  const endedAt = toDate(b.endedAt, 'endedAt');
  if (startedAt.getTime() > Date.now() + 5 * 60 * 1000) {
    throw httpError(400, 'BAD_REQUEST', '출발 시각이 미래예요. 기기 시간을 확인해 주세요.', 'startedAt');
  }
  if (endedAt && endedAt < startedAt) throw httpError(400, 'BAD_REQUEST', '도착 시각이 출발보다 빨라요.', 'endedAt');

  // 2) 앱이 잰 값 (거리·시간은 꼭 있어야 해요)
  const m = b.measured || {};
  const measured = {
    distanceM: num(m.distanceM, 'distanceM', 0, MAX_DISTANCE_M, true),
    durationS: num(m.durationS, 'durationS', 0, MAX_DURATION_S, true),
    avgKmh: num(m.avgKmh, 'avgKmh', 0, 300),
    maxKmh: num(m.maxKmh, 'maxKmh', 0, 300),
    idleS: num(m.idleS, 'idleS', 0, MAX_DURATION_S),
    hardAccel: num(m.hardAccel, 'hardAccel', 0, 1000),
    hardBrake: num(m.hardBrake, 'hardBrake', 0, 1000),
    sharpTurn: num(m.sharpTurn, 'sharpTurn', 0, 1000),
  };
  if (measured.avgKmh === undefined && measured.durationS > 0) {
    measured.avgKmh = Math.round((measured.distanceM / measured.durationS) * 3.6 * 10) / 10;
  }

  // 거의 안 움직였으면 저장하지 않아요 (안 그러면 감점할 것이 없어서 에코 점수가 100점이 돼요)
  if (measured.distanceM < MIN_TRIP_M) return res.json({ trip: null });

  // 3) 코칭 기록 (모르는 종류는 빼요)
  const rawEvents = Array.isArray(b.coachingEvents) ? b.coachingEvents.slice(0, MAX_EVENTS) : [];
  const coachingEvents = rawEvents
    .filter((e) => e && COACH_TYPES.includes(e.type))
    .map((e) => ({
      type: e.type,
      at: toDate(e.at, 'coachingEvents.at') || startedAt,
      alertKmh: num(e.alertKmh, 'alertKmh', 0, 300),
      passKmh: num(e.passKmh, 'passKmh', 0, 300),
      limitKmh: num(e.limitKmh, 'limitKmh', 0, 300),
      followed: typeof e.followed === 'boolean' ? e.followed : undefined,
      maxDecelKmhS: num(e.maxDecelKmhS, 'maxDecelKmhS', 0, 100),
      braked: typeof e.braked === 'boolean' ? e.braked : undefined,
      ...(mongoose.isValidObjectId(e.pointId) ? { pointId: e.pointId } : {}),
    }));

  // 4) 차: 보낸 차가 내 차인지 확인. 없으면 기본 차량
  let vehicle = null;
  if (b.vehicleId !== undefined && b.vehicleId !== null && b.vehicleId !== '') {
    if (!mongoose.isValidObjectId(b.vehicleId)) throw httpError(400, 'BAD_REQUEST', '차량 id 형식이 맞지 않아요.', 'vehicleId');
    vehicle = await Vehicle.findOne({ _id: b.vehicleId, userId }).lean();
    if (!vehicle) throw httpError(404, 'VEHICLE_NOT_FOUND', '내 차 목록에 없는 차량이에요.', 'vehicleId');
  } else {
    vehicle = await Vehicle.findOne({ userId, isDefault: true }).lean();
  }

  // 5) 옵션
  const o = b.options || {};
  const options = {
    ...(PRIORITIES.includes(o.priority) ? { priority: o.priority } : {}),
    avoid: Array.isArray(o.avoid) ? o.avoid.filter((a) => AVOIDS.includes(a)) : [],
  };

  // 6) 계산 → 저장
  const user = await User.findById(userId).lean();
  const pricePerL = await pickPricePerL(user, vehicle?.fuel);
  const calc = calcTrip(measured, coachingEvents, vehicle, pricePerL);
  const doc = {
    userId,
    vehicleId: vehicle?._id,
    startedAt,
    endedAt,
    originLabel: text(b.originLabel),
    destLabel: text(b.destLabel),
    options,
    measured,
    fuel: calc.fuel,
    coachingEvents,
  };

  // 같은 주행을 여러 번 보내도(앱을 닫을 때 · 다시 켰을 때 · 주행 종료) 기록은 하나 — 주행마다 앱이 만든 clientKey 로 묶어요
  //   이미 더 많이 달린 기록이 있으면(늦게 도착한 옛 값) 덮어쓰지 않아요
  const clientKey = typeof b.clientKey === 'string' && /^[\w-]{8,64}$/.test(b.clientKey) ? b.clientKey : null;
  if (clientKey) {
    const old = await Trip.findOne({ userId, clientKey }).lean();
    if (old && (old.measured?.distanceM || 0) > measured.distanceM) return res.json({ trip: tripView(old) });
    const trip = await Trip.findOneAndUpdate(
      { userId, clientKey },
      // month(달력 · 월별 합계용)는 저장 훅이 안 돌아서 직접 넣어요 — 예전엔 빠져서 달력에 안 나왔어요
      { $set: { ...doc, month: Trip.monthOf(startedAt) }, $setOnInsert: { clientKey } },
      { upsert: true, new: true, setDefaultsOnInsert: true },
    );
    return res.status(old ? 200 : 201).json({ trip: tripView(trip) });
  }

  const trip = await Trip.create(doc);
  res.status(201).json({ trip: tripView(trip) });
});

/* ---------- 주행 1건 ---------- */
router.get('/:id', async (req, res) => {
  ensureDb();
  if (!mongoose.isValidObjectId(req.params.id)) throw httpError(404, 'NOT_FOUND', '주행 기록을 찾을 수 없어요.');
  const trip = await Trip.findOne({ _id: req.params.id, userId: req.user.id }).lean();
  if (!trip) throw httpError(404, 'NOT_FOUND', '주행 기록을 찾을 수 없어요.');
  res.json({ trip: tripView(trip) });
});

module.exports = router;
module.exports.tripView = tripView;
