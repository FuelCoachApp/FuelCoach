// 장소 검색 & 즐겨찾기 장소 API
//   GET    /api/places/search?q=검색어          천안 지역 장소 검색 (카카오 응답은 저장하지 않아요)
//                                 &scope=all  전국에서 검색 (집 등록)
//   GET    /api/places/gas-stations?x=&y=&radius=&fuel=  주변 주유소 — 오피넷 실제 가격, 싼 순 (키가 없으면 카카오 목록 · 가격 없음)
//   GET    /api/places/reverse?x=경도&y=위도    지도 핀 좌표 → 주소 미리보기 (+ 동 이름 region, 도로명 roadName)
//   GET    /api/places                         내 즐겨찾기 장소 목록
//   POST   /api/places                         즐겨찾기 장소 저장 (HOME은 1개 유지)
//   PATCH  /api/places/:id                     즐겨찾기 장소 수정
//   DELETE /api/places/:id                     즐겨찾기 장소 삭제
const router = require('express').Router();
const mongoose = require('mongoose');
const Place = require('../models/Place');
const FuelPrice = require('../models/FuelPrice');
const { searchPlaces, reverseGeocode, searchGasStations } = require('../services/kakao');
const { cheapStationsAround } = require('../services/opinetStations');
const { httpError } = require('../utils/httpError');
const { DEFAULT_PRICE } = require('../services/fuelSaving');

const KINDS = ['HOME', 'WORK', 'CUSTOM'];
const MAX_PLACES = 40; // 한 사람이 저장할 수 있는 장소 수, 집 포함 (화면: client/src/lib/favorites.ts MAX_FAVORITES)
const COORD_SOURCES = ['pin', 'gps', 'juso', 'search']; // search: 카카오 검색 좌표 (임시, models/Place.js 참고)

function ensureDb() {
  if (mongoose.connection.readyState !== 1) {
    throw httpError(503, 'DB_UNAVAILABLE', '데이터베이스에 연결되지 않았어요.');
  }
}

function validCoords(x, y) {
  return Number.isFinite(x) && Number.isFinite(y) && x >= 124 && x <= 132 && y >= 33 && y <= 39;
}

function toClientPlace(doc) {
  const [x, y] = (doc.location && doc.location.coordinates) || [0, 0];
  return {
    id: String(doc._id),
    kind: doc.kind || 'CUSTOM',
    name: doc.label,
    address: doc.addressText || '',
    x,
    y,
    coordSource: doc.coordSource || 'pin',
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  };
}

router.get('/search', async (req, res) => {
  const q = String(req.query.q ?? '').trim();
  if (!q) return res.json({ places: [] });
  if (q.length > 50) throw httpError(400, 'BAD_REQUEST', '검색어는 50자까지 입력할 수 있어요.');

  let near;
  if (req.query.near) {
    const [x, y] = String(req.query.near).split(',').map(Number);
    if (Number.isFinite(x) && Number.isFinite(y)) near = { x, y };
  }
  res.json({ places: await searchPlaces(q, near, { nationwide: req.query.scope === 'all' }) });
});

router.get('/reverse', async (req, res) => {
  const x = Number(req.query.x);
  const y = Number(req.query.y);
  if (!validCoords(x, y)) throw httpError(400, 'BAD_REQUEST', '올바른 좌표(x, y)를 보내 주세요.');
  res.json(await reverseGeocode(x, y));
});

router.get('/gas-stations', async (req, res) => {
  const x = Number(req.query.x);
  const y = Number(req.query.y);
  if (!validCoords(x, y)) throw httpError(400, 'BAD_REQUEST', '올바른 좌표(x, y)를 보내 주세요.');
  const radius = req.query.radius ? Number(req.query.radius) : 3500;
  const fuel = ['GASOLINE', 'DIESEL', 'LPG'].includes(String(req.query.fuel || '').toUpperCase())
    ? String(req.query.fuel).toUpperCase()
    : 'GASOLINE';

  // 주유소별 실제 가격: 오피넷 (가격 낮은 순). 키가 없거나 오피넷이 안 되면 카카오 주변 주유소(가격 없음, 가까운 순)
  let stations;
  let priced = false;
  try {
    stations = await cheapStationsAround({ x, y, radius, fuel });
    priced = true;
  } catch (err) {
    if (err.code !== 'OPINET_OFF') console.warn(`[주유소] 오피넷 가격을 못 받아서 카카오 목록으로 보여요 — ${err.message}`);
    stations = await searchGasStations(x, y, radius);
  }

  // DB에 저장된 최근 평균 유가가 있으면 함께 전달해요 (없으면 기본 참고 유가)
  let avgFuelWon = DEFAULT_PRICE[fuel];
  let fuelDate = null;
  if (mongoose.connection.readyState === 1) {
    const latest = await FuelPrice.findOne({ fuel }).sort({ date: -1 }).lean().catch(() => null);
    if (latest && Number.isFinite(latest.avgWon)) {
      avgFuelWon = latest.avgWon;
      fuelDate = latest.date;
    }
  }

  res.json({
    stations,
    priced, // true: 주유소별 실제 가격(오피넷) · 가격 낮은 순
    fuel,
    avgFuelWon,
    fuelDate,
    fetchedAt: new Date().toISOString(),
  });
});

router.get('/', async (req, res) => {
  ensureDb();
  const docs = await Place.find({ userId: req.user.id }).sort({ createdAt: -1 });
  // 집(HOME)을 맨 앞에 두고 나머지는 최근 등록 순으로
  docs.sort((a, b) => (a.kind === 'HOME' ? -1 : b.kind === 'HOME' ? 1 : 0));
  res.json({ places: docs.map(toClientPlace) });
});

router.post('/', async (req, res) => {
  ensureDb();
  const b = req.body || {};
  const label = String(b.name ?? b.label ?? '').trim();
  if (!label || label.length > 20) {
    throw httpError(400, 'BAD_REQUEST', '장소 이름은 1~20자로 입력해 주세요.', 'name');
  }
  const kind = KINDS.includes(b.kind) ? b.kind : 'CUSTOM';
  const coordSource = COORD_SOURCES.includes(b.coordSource) ? b.coordSource : 'pin';
  const x = Number(b.x);
  const y = Number(b.y);
  if (!validCoords(x, y)) {
    throw httpError(400, 'BAD_REQUEST', '지도에서 국내 위치를 선택해 주세요.');
  }
  const addressText = String(b.address ?? b.addressText ?? '').trim().slice(0, 100);
  const payload = {
    kind,
    label,
    addressText,
    location: { type: 'Point', coordinates: [x, y] },
    coordSource,
  };

  // 이미 있는 집을 바꾸는 것은 개수가 늘지 않으니 막지 않아요
  const replacesHome = kind === 'HOME' && (await Place.exists({ userId: req.user.id, kind: 'HOME' }));
  if (!replacesHome && (await Place.countDocuments({ userId: req.user.id })) >= MAX_PLACES) {
    throw httpError(409, 'FAVORITE_LIMIT', `장소는 ${MAX_PLACES}개까지 등록할 수 있어요.`);
  }

  let doc;
  if (kind === 'HOME') {
    doc = await Place.findOneAndUpdate(
      { userId: req.user.id, kind: 'HOME' },
      { $set: payload, $setOnInsert: { userId: req.user.id } },
      { new: true, upsert: true, runValidators: true },
    );
  } else {
    doc = await Place.create({ userId: req.user.id, ...payload });
  }
  res.status(201).json({ place: toClientPlace(doc) });
});

router.patch('/:id', async (req, res) => {
  ensureDb();
  if (!mongoose.isValidObjectId(req.params.id)) {
    throw httpError(400, 'BAD_REQUEST', '잘못된 장소 ID예요.');
  }
  const doc = await Place.findOne({ _id: req.params.id, userId: req.user.id });
  if (!doc) throw httpError(404, 'NOT_FOUND', '장소를 찾을 수 없어요.');

  const b = req.body || {};
  if (b.name !== undefined || b.label !== undefined) {
    const label = String(b.name ?? b.label ?? '').trim();
    if (!label || label.length > 20) {
      throw httpError(400, 'BAD_REQUEST', '장소 이름은 1~20자로 입력해 주세요.', 'name');
    }
    doc.label = label;
  }
  if (b.kind !== undefined && KINDS.includes(b.kind)) {
    doc.kind = b.kind;
  }
  if (b.address !== undefined || b.addressText !== undefined) {
    doc.addressText = String(b.address ?? b.addressText ?? '').trim().slice(0, 100);
  }
  if (b.x !== undefined && b.y !== undefined) {
    const x = Number(b.x);
    const y = Number(b.y);
    if (!validCoords(x, y)) throw httpError(400, 'BAD_REQUEST', '올바른 좌표(x, y)를 보내 주세요.');
    doc.location = { type: 'Point', coordinates: [x, y] };
  }
  if (b.coordSource !== undefined && COORD_SOURCES.includes(b.coordSource)) {
    doc.coordSource = b.coordSource;
  }
  await doc.save();
  res.json({ place: toClientPlace(doc) });
});

router.delete('/:id', async (req, res) => {
  ensureDb();
  if (!mongoose.isValidObjectId(req.params.id)) {
    throw httpError(400, 'BAD_REQUEST', '잘못된 장소 ID예요.');
  }
  const deleted = await Place.findOneAndDelete({ _id: req.params.id, userId: req.user.id });
  if (!deleted) throw httpError(404, 'NOT_FOUND', '장소를 찾을 수 없어요.');
  res.json({ ok: true });
});

module.exports = router;
