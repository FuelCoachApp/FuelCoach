// 내 차 API (한 사람이 여러 대, 그중 한 대가 '본인 차량' isDefault)
//   GET    /api/vehicles              내 차 목록 (본인 차량이 맨 앞)
//   POST   /api/vehicles              차 추가 (처음 등록한 차는 자동으로 본인 차량)
//   PATCH  /api/vehicles/:id          차 정보 수정
//   POST   /api/vehicles/:id/default  본인 차량으로 바꾸기
//   DELETE /api/vehicles/:id          차 삭제 (본인 차량을 지우면 남은 차 중 하나가 본인 차량)
const router = require('express').Router();
const mongoose = require('mongoose');
const Vehicle = require('../models/Vehicle');
const { FUELS } = require('../models/common');
const { httpError } = require('../utils/httpError');

const TYPES = ['sedan', 'suv', 'compact', 'van'];
const HYBRID_FUELS = ['gasoline', 'diesel', 'lpg'];
// 카카오 car_type: 1 승용·SUV(1종), 2 승합(2종), 7 경차
const CAR_TYPE = { sedan: 1, suv: 1, compact: 7, van: 2 };
const MAX_VEHICLES = 10;

function ensureDb() {
  if (mongoose.connection.readyState !== 1) {
    throw httpError(503, 'DB_UNAVAILABLE', '데이터베이스에 연결되지 않았어요.');
  }
}

function toClient(v) {
  return {
    id: String(v._id),
    nickname: v.nickname || '',
    vehicleType: v.vehicleType || 'sedan',
    maker: v.maker || '',
    model: v.model || '',
    modelLabel: v.modelLabel || '',
    fuel: v.fuel,
    hybridFuel: v.hybridFuel || null,
    officialKmL: v.officialKmL ?? null,
    tollClass: v.tollClass || '',
    kakaoCarType: v.kakaoCarType || 1,
    hipass: Boolean(v.hipass),
    isDefault: Boolean(v.isDefault),
    createdAt: v.createdAt,
    updatedAt: v.updatedAt,
  };
}

/** 요청 본문에서 저장할 값만 골라요. partial=true 면 보낸 값만 */
function pick(b = {}, partial = false) {
  const out = {};
  const has = (k) => Object.prototype.hasOwnProperty.call(b, k);
  if (!partial || has('fuel')) {
    const fuel = String(b.fuel || '').toUpperCase();
    if (!FUELS.includes(fuel)) throw httpError(400, 'BAD_REQUEST', '연료를 골라 주세요.', 'fuel');
    out.fuel = fuel;
  }
  if (!partial || has('hybridFuel')) {
    const h = b.hybridFuel ? String(b.hybridFuel).toLowerCase() : null;
    if ((out.fuel || '') === 'HYBRID' && !HYBRID_FUELS.includes(h)) {
      throw httpError(400, 'BAD_REQUEST', '하이브리드 유종을 골라 주세요.', 'hybridFuel');
    }
    out.hybridFuel = HYBRID_FUELS.includes(h) ? h : null;
  }
  if (!partial || has('vehicleType')) {
    const t = String(b.vehicleType || 'sedan');
    if (!TYPES.includes(t)) throw httpError(400, 'BAD_REQUEST', '차종이 올바르지 않아요.', 'vehicleType');
    out.vehicleType = t;
    out.kakaoCarType = CAR_TYPE[t];
  }
  for (const k of ['nickname', 'maker', 'model', 'modelLabel', 'tollClass']) {
    if (!partial || has(k)) out[k] = String(b[k] ?? '').trim().slice(0, 60);
  }
  if (!partial || has('officialKmL')) {
    const n = Number(b.officialKmL);
    out.officialKmL = Number.isFinite(n) && n > 0 && n < 100 ? n : undefined;
  }
  if (!partial || has('hipass')) out.hipass = Boolean(b.hipass);
  return out;
}

async function list(userId) {
  const docs = await Vehicle.find({ userId }).sort({ isDefault: -1, createdAt: 1 }).lean();
  return docs.map(toClient);
}

async function findMine(req) {
  if (!mongoose.isValidObjectId(req.params.id)) throw httpError(404, 'NOT_FOUND', '차량을 찾을 수 없어요.');
  const v = await Vehicle.findOne({ _id: req.params.id, userId: req.user.id });
  if (!v) throw httpError(404, 'NOT_FOUND', '차량을 찾을 수 없어요.');
  return v;
}

router.get('/', async (req, res) => {
  ensureDb();
  res.json({ vehicles: await list(req.user.id) });
});

router.post('/', async (req, res) => {
  ensureDb();
  const data = pick(req.body);
  const count = await Vehicle.countDocuments({ userId: req.user.id });
  if (count >= MAX_VEHICLES) throw httpError(400, 'TOO_MANY', `차량은 ${MAX_VEHICLES}대까지 등록할 수 있어요.`);
  const makeDefault = count === 0 || Boolean(req.body?.isDefault);
  if (makeDefault) await Vehicle.updateMany({ userId: req.user.id }, { $set: { isDefault: false } });
  const v = await Vehicle.create({ ...data, userId: req.user.id, isDefault: makeDefault });
  res.status(201).json({ vehicle: toClient(v), vehicles: await list(req.user.id) });
});

router.patch('/:id', async (req, res) => {
  ensureDb();
  const v = await findMine(req);
  const data = pick(req.body, true);
  if (data.fuel && data.fuel !== 'HYBRID') data.hybridFuel = null;
  v.set(data);
  await v.save();
  res.json({ vehicle: toClient(v), vehicles: await list(req.user.id) });
});

router.post('/:id/default', async (req, res) => {
  ensureDb();
  const v = await findMine(req);
  await Vehicle.updateMany({ userId: req.user.id, _id: { $ne: v._id } }, { $set: { isDefault: false } });
  v.isDefault = true;
  await v.save();
  res.json({ vehicles: await list(req.user.id) });
});

router.delete('/:id', async (req, res) => {
  ensureDb();
  const v = await findMine(req);
  await Vehicle.deleteOne({ _id: v._id });
  if (v.isDefault) {
    const next = await Vehicle.findOne({ userId: req.user.id }).sort({ createdAt: 1 });
    if (next) {
      next.isDefault = true;
      await next.save();
    }
  }
  res.json({ vehicles: await list(req.user.id) });
});

module.exports = router;
