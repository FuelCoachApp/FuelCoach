// 차종·공인연비 목록 (에너지공단 표시연비 → car_models, data/load_car_models.py 로 채워요)
// 화면은 제조사 → 차 이름 → 연식 → 엔진 순서로 골라요.
//   GET /api/car-models/makers                       제조사 목록 (모델이 많은 순)
//   GET /api/car-models/families?maker=기아&type=suv  차 이름 목록 + 연식들 (예: 카니발 2018~2024, noYear = 연식 표시 없는 개수)
//                                                    type(선택): sedan·suv·compact·van — 그 차종 모델이 있는 차 이름만
//   GET /api/car-models?maker=기아&family=카니발&year=2020&type=van   그 차·그 연식의 엔진(세부 모델) 목록 (year=none: 연식 표시 없는 것)
//   GET /api/car-models?maker=기아&q=카니발 디젤        이름 검색 (q는 띄어쓰기로 여러 단어, 모두 들어간 것만 · maker 없으면 전체)
//   GET /api/car-models/:id                          모델 하나
// 데이터가 아직 없으면 makers가 빈 배열이에요 → 화면은 예시 목록으로 대신 보여 줘요.
const router = require('express').Router();
const mongoose = require('mongoose');
const CarModel = require('../models/CarModel');
const { httpError } = require('../utils/httpError');

const MAX_LIMIT = 80;
const TYPES = ['sedan', 'suv', 'compact', 'van'];
const typeOf = (q) => (TYPES.includes(String(q.type)) ? String(q.type) : null);

function ensureDb() {
  if (mongoose.connection.readyState !== 1) {
    throw httpError(503, 'DB_UNAVAILABLE', '데이터베이스에 연결되지 않았어요.');
  }
}

function escapeRegex(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// 공차중량(weightKg · weightMaxKg)은 일부러 내보내지 않아요 — 앱에 차 무게를 표시하지 않기로 했어요
function toClient(m) {
  return {
    id: String(m._id),
    maker: m.maker,
    model: m.model,
    family: m.family || m.model,
    trim: m.trim || null,
    label: m.label || m.model,
    year: m.year ?? null,
    fuel: m.fuel,
    hybridFuel: m.hybridFuel ?? null,
    fuelGuessed: Boolean(m.fuelGuessed),
    vehicleType: m.vehicleType ?? null,
    displacementCc: m.displacementCc ?? null,
    transmission: m.transmission ?? null,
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

// 차 이름별로 묶어서 (몇 개인지, 어떤 연식이 있는지) — 한 제조사는 많아야 수천 개라 여기서 묶어요
router.get('/families', async (req, res) => {
  ensureDb();
  const maker = String(req.query.maker || '').trim();
  if (!maker) throw httpError(400, 'BAD_REQUEST', '제조사(maker)를 보내 주세요.');
  const type = typeOf(req.query);
  const docs = await CarModel.find(type ? { maker, vehicleType: type } : { maker }, { family: 1, model: 1, year: 1 }).lean();
  const map = new Map();
  for (const d of docs) {
    const name = d.family || d.model;
    const f = map.get(name) ?? { family: name, count: 0, noYear: 0, years: new Set() };
    f.count += 1;
    if (d.year) f.years.add(d.year);
    else f.noYear += 1;
    map.set(name, f);
  }
  const families = [...map.values()]
    .map((f) => ({ family: f.family, count: f.count, noYear: f.noYear, years: [...f.years].sort((a, b) => b - a) }))
    .sort((a, b) => a.family.localeCompare(b.family, 'ko'));
  res.json({ maker, type, families });
});

router.get('/', async (req, res) => {
  ensureDb();
  const maker = String(req.query.maker || '').trim();
  const family = String(req.query.family || '').trim();
  const year = Number(req.query.year);
  const q = String(req.query.q || '').trim().slice(0, 40);
  const limit = Math.min(MAX_LIMIT, Math.max(1, Number(req.query.limit) || 40));
  if (!maker && !q) throw httpError(400, 'BAD_REQUEST', '제조사(maker)나 검색어(q)를 보내 주세요.');

  const filter = {};
  if (maker) filter.maker = maker;
  if (family) filter.family = family;
  const type = typeOf(req.query);
  if (type) filter.vehicleType = type;
  if (Number.isInteger(year) && year > 1990) filter.year = year;
  else if (req.query.year === 'none') filter.year = null;
  const words = q.split(/\s+/).filter(Boolean).slice(0, 5);
  if (words.length) {
    filter.$and = words.map((w) => {
      const re = { $regex: escapeRegex(w), $options: 'i' };
      return { $or: [{ model: re }, { family: re }, { trim: re }] };
    });
  }

  const [docs, total] = await Promise.all([
    // 최신 연식 먼저, 같은 연식은 엔진(배기량·연료)끼리 모아서
    CarModel.find(filter).sort({ year: -1, family: 1, trim: 1, combinedKmL: -1 }).limit(limit).lean(),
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
