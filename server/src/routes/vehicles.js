// 내 차 API (한 사람이 여러 대, 그중 한 대가 '본인 차량' isDefault)
//   GET    /api/vehicles              내 차 목록 (본인 차량이 맨 앞)
//   POST   /api/vehicles              차 추가 (처음 등록한 차는 자동으로 본인 차량)
//   PATCH  /api/vehicles/:id          차 정보 수정
//   POST   /api/vehicles/:id/default  본인 차량으로 바꾸기
//   DELETE /api/vehicles/:id          차 삭제 (본인 차량을 지우면 남은 차 중 하나가 본인 차량)
// carModelId(차종·공인연비 목록에서 고른 모델)를 보내면 제조사·모델 이름·공인연비는 서버가 그 데이터로 채워요.
const router = require('express').Router();
const mongoose = require('mongoose');
const Vehicle = require('../models/Vehicle');
const CarModel = require('../models/CarModel');
const { FUELS } = require('../models/common');
const { httpError } = require('../utils/httpError');

const TYPES = ['sedan', 'suv', 'compact', 'van'];
const HYBRID_FUELS = ['gasoline', 'diesel', 'lpg'];
// 카카오 car_type (= 고속도로 통행료 차종): 1 = 1종(승용차·16인승 이하 승합·2.5톤 이하 화물), 2 = 2종(17~32인승 승합),
//   6 = 경차(1종에서 50% 할인), 7 = 이륜차. 카니발·스타리아 같은 16인승 이하 승합차도 1종이에요.
const CAR_TYPE = { sedan: 1, suv: 1, compact: 6, van: 1 };
// 승합차 인승 · 경차(배기량)에 따라 통행료 차종이 달라요 — 화면이 저장한 통행료 이름으로 알아내요 ('2종(…)' → 2, '3종(…)' → 3, '…경차…' → 6)
function carTypeFor(vehicleType, tollClass) {
  // 차종 버튼이 승용이어도 배기량 1,000cc 미만이면 화면이 '1종(경차 50% 할인)'으로 저장해요
  if (String(tollClass || '').includes('경차')) return 6;
  if (vehicleType === 'van') {
    const t = String(tollClass || '');
    if (t.startsWith('2종')) return 2;
    if (t.startsWith('3종')) return 3;
  }
  return CAR_TYPE[vehicleType] || 1;
}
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
    carModelId: v.carModelId ? String(v.carModelId) : null,
    modelYear: v.modelYear ?? null,
    fuel: v.fuel,
    hybridFuel: v.hybridFuel || null,
    officialKmL: v.officialKmL ?? null,
    tollClass: v.tollClass || '',
    // 저장된 값 대신 차종에서 다시 계산해요 (예전에 승합 2·경차 7로 잘못 저장된 차도 바로 맞게)
    kakaoCarType: carTypeFor(v.vehicleType, v.tollClass),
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
  }
  for (const k of ['nickname', 'maker', 'model', 'modelLabel', 'tollClass']) {
    if (!partial || has(k)) out[k] = String(b[k] ?? '').trim().slice(0, k === 'model' || k === 'modelLabel' ? 100 : 60);
  }
  if (out.vehicleType) out.kakaoCarType = carTypeFor(out.vehicleType, out.tollClass);
  if (!partial || has('officialKmL')) {
    const n = Number(b.officialKmL);
    out.officialKmL = Number.isFinite(n) && n > 0 && n < 100 ? n : undefined;
  }
  if (!partial || has('hipass')) out.hipass = Boolean(b.hipass);
  return out;
}

/** carModelId를 보냈으면 car_models에서 찾아 이름·연식·공인연비를 덮어써요 (화면이 보낸 값보다 이 데이터가 우선)
 *  current: 고치는 중인 차 — 같은 모델 그대로면 다시 찾지 않아요 (데이터를 새로 넣어 옛 모델이 지워졌어도 저장돼요) */
async function applyCarModel(data, b = {}, partial = false, current = null) {
  const keepName = ['maker', 'model', 'modelLabel', 'officialKmL'];
  // 내 차 연식: 화면에서 고른 해 (신고 연도와 다를 수 있어요 — 2019년 신고 엔진을 2020년식 차가 그대로 써요)
  const year = Number(b.modelYear);
  const pickedYear = Number.isInteger(year) && year >= 1990 && year <= 2100 ? year : null;
  if (!Object.prototype.hasOwnProperty.call(b, 'carModelId')) {
    if (!partial) {
      data.carModelId = null;
      data.modelYear = pickedYear;
    }
    return data;
  }
  // 목록에 없는 차: 이름·공인연비는 사람이 적은 값(pick 에서 걸러요), 연식도 적었으면 저장
  if (!b.carModelId) {
    data.carModelId = null;
    data.modelYear = pickedYear;
    return data;
  }
  if (current?.carModelId && String(current.carModelId) === String(b.carModelId)) {
    for (const k of keepName) delete data[k];
    if (pickedYear) data.modelYear = pickedYear;
    return data;
  }
  const cm = mongoose.isValidObjectId(b.carModelId) ? await CarModel.findById(b.carModelId).lean() : null;
  if (!cm) throw httpError(400, 'BAD_REQUEST', '고른 차종을 찾을 수 없어요. 모델을 다시 골라 주세요.', 'carModelId');
  data.carModelId = cm._id;
  data.maker = cm.maker;
  data.model = cm.model.slice(0, 100);
  // 화면은 차종·연료·구동방식으로 묶어 고르게 해서 '쏘렌토 · 경유 · 2WD' 같은 이름을 보내요 → 그 이름을 써요
  const label = typeof b.modelLabel === 'string' ? b.modelLabel.trim() : '';
  data.modelLabel = (label || cm.label || cm.model).slice(0, 100);
  data.modelYear = pickedYear ?? cm.year ?? null;
  data.officialKmL = cm.combinedKmL;
  return data;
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
  const data = await applyCarModel(pick(req.body), req.body);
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
  const data = await applyCarModel(pick(req.body, true), req.body, true, v);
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
