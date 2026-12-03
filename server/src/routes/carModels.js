// 차종·공인연비 목록 (에너지공단 표시연비 공공데이터 → car_models)
//   GET /api/car-models/makers               제조사 목록 (모델이 많은 순)
//   GET /api/car-models?maker=기아&q=쏘렌토   모델 검색 (q는 띄어쓰기로 여러 단어, 모두 들어간 것만)
//   GET /api/car-models/:id                  모델 하나
// 데이터가 아직 없으면 makers가 빈 배열이에요 → 화면은 예시 목록으로 대신 보여 줘요.
const router = require('express').Router();
const mongoose = require('mongoose');
const CarModel = require('../models/CarModel');
const { httpError } = require('../utils/httpError');

const MAX_LIMIT = 50;

function ensureDb() {
  if (mongoose.connection.readyState !== 1) {
    throw httpError(503, 'DB_UNAVAILABLE', '데이터베이스에 연결되지 않았어요.');
  }
}

function escapeRegex(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function toClient(m) {
  return {
    id: String(m._id),
    maker: m.maker,
    model: m.model,
    year: m.year ?? null,
    fuel: m.fuel,
    hybridFuel: m.hybridFuel ?? null,
    fuelGuessed: Boolean(m.fuelGuessed),
    vehicleType: m.vehicleType ?? null,
    combinedKmL: m.combinedKmL,
    cityKmL: m.cityKmL ?? null,
    highwayKmL: m.highwayKmL ?? null,
    grade: m.grade ?? null,
    gradeLabel: m.gradeLabel ?? null,
  };
}

router.get('/makers', async (req, res) => {
  ensureDb();
  const rows = await CarModel.aggregate([
    { $group: { _id: '$maker', count: { $sum: 1 } } },
    { $sort: { count: -1, _id: 1 } },
  ]);
  res.json({ makers: rows.map((r) => ({ maker: r._id, count: r.count })) });
});

router.get('/', async (req, res) => {
  ensureDb();
  const maker = String(req.query.maker || '').trim();
  const q = String(req.query.q || '').trim().slice(0, 40);
  const limit = Math.min(MAX_LIMIT, Math.max(1, Number(req.query.limit) || 30));
  if (!maker && !q) throw httpError(400, 'BAD_REQUEST', '제조사(maker)나 검색어(q)를 보내 주세요.');

  const filter = {};
  if (maker) filter.maker = maker;
  const words = q.split(/\s+/).filter(Boolean).slice(0, 5);
  if (words.length) filter.$and = words.map((w) => ({ model: { $regex: escapeRegex(w), $options: 'i' } }));

  const [docs, total] = await Promise.all([
    // 최신 연식 먼저, 같으면 이름순
    CarModel.find(filter).sort({ year: -1, model: 1 }).limit(limit).lean(),
    CarModel.countDocuments(filter),
  ]);
  res.json({ models: docs.map(toClient), total });
});

router.get('/:id', async (req, res) => {
  ensureDb();
  if (!mongoose.isValidObjectId(req.params.id)) throw httpError(404, 'NOT_FOUND', '차종을 찾을 수 없어요.');
  const m = await CarModel.findById(req.params.id).lean();
  if (!m) throw httpError(404, 'NOT_FOUND', '차종을 찾을 수 없어요.');
  res.json({ model: toClient(m) });
});

module.exports = { router, toClient };
