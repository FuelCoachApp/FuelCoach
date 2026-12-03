// 경로 즐겨찾기 API
//   GET    /api/saved-routes        내 저장된 경로 목록
//   POST   /api/saved-routes        경로 즐겨찾기 저장
//   PATCH  /api/saved-routes/:id    경로 즐겨찾기 수정 (이름·옵션·사용 기록)
//   DELETE /api/saved-routes/:id    경로 즐겨찾기 삭제
const router = require('express').Router();
const mongoose = require('mongoose');
const SavedRoute = require('../models/SavedRoute');
const { PRIORITIES, AVOIDS } = require('../models/common');
const { httpError } = require('../utils/httpError');

const MAX_ROUTES = 40; // 한 사람이 저장할 수 있는 경로 수 (화면: client/src/lib/favorites.ts MAX_FAVORITES)

function ensureDb() {
  if (mongoose.connection.readyState !== 1) {
    throw httpError(503, 'DB_UNAVAILABLE', '데이터베이스에 연결되지 않았어요.');
  }
}

function validCoords(x, y) {
  return Number.isFinite(x) && Number.isFinite(y) && x >= 124 && x <= 132 && y >= 33 && y <= 39;
}

function toClientRoute(doc) {
  const destCoords = doc.destLocation && doc.destLocation.coordinates;
  const waypoints = (doc.waypoints || []).map((w) => ({
    name: w.label,
    address: w.address || '',
    ...(w.location && w.location.coordinates ? { x: w.location.coordinates[0], y: w.location.coordinates[1] } : {}),
  }));
  return {
    id: String(doc._id),
    name: doc.name,
    dest: {
      name: doc.destLabel || '',
      address: doc.destAddress || '',
      ...(destCoords ? { x: destCoords[0], y: destCoords[1] } : {}),
    },
    waypoints,
    priority: (doc.options && doc.options.priority) || 'RECOMMEND',
    avoid: (doc.options && doc.options.avoid) || [],
    hipass: Boolean(doc.options && doc.options.hipass),
    useCount: doc.useCount || 0,
    lastUsedAt: doc.lastUsedAt || null,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  };
}

router.get('/', async (req, res) => {
  ensureDb();
  const docs = await SavedRoute.find({ userId: req.user.id }).sort({ updatedAt: -1 });
  res.json({ routes: docs.map(toClientRoute) });
});

router.post('/', async (req, res) => {
  ensureDb();
  const b = req.body || {};
  const name = String(b.name ?? '').trim();
  if (!name || name.length > 30) {
    throw httpError(400, 'BAD_REQUEST', '경로 이름은 1~30자로 입력해 주세요.', 'name');
  }

  const dest = b.dest || {};
  const destLabel = String(dest.name ?? b.destLabel ?? '').trim().slice(0, 40);
  if (!destLabel) {
    throw httpError(400, 'BAD_REQUEST', '도착지 정보가 필요해요.');
  }
  const destAddress = String(dest.address ?? b.destAddress ?? '').trim().slice(0, 100);
  const dx = Number(dest.x);
  const dy = Number(dest.y);
  const destLocation = validCoords(dx, dy) ? { type: 'Point', coordinates: [dx, dy] } : undefined;

  const rawWaypoints = Array.isArray(b.waypoints) ? b.waypoints.slice(0, 3) : [];
  const waypoints = rawWaypoints
    .map((w) => {
      const label = String(w?.name ?? w?.label ?? '').trim().slice(0, 40);
      if (!label) return null;
      const wx = Number(w?.x);
      const wy = Number(w?.y);
      return {
        label,
        address: String(w?.address ?? '').trim().slice(0, 100),
        ...(validCoords(wx, wy) ? { location: { type: 'Point', coordinates: [wx, wy] } } : {}),
      };
    })
    .filter(Boolean);

  const priority = PRIORITIES.includes(b.priority) ? b.priority : 'RECOMMEND';
  const avoid = Array.isArray(b.avoid) ? b.avoid.filter((a) => AVOIDS.includes(a)) : [];

  if ((await SavedRoute.countDocuments({ userId: req.user.id })) >= MAX_ROUTES) {
    throw httpError(409, 'FAVORITE_LIMIT', `경로는 ${MAX_ROUTES}개까지 등록할 수 있어요.`);
  }

  const doc = await SavedRoute.create({
    userId: req.user.id,
    name,
    destLabel,
    destAddress,
    ...(destLocation ? { destLocation } : {}),
    waypoints,
    options: {
      priority,
      avoid,
      hipass: Boolean(b.hipass),
    },
  });

  res.status(201).json({ route: toClientRoute(doc) });
});

router.patch('/:id', async (req, res) => {
  ensureDb();
  if (!mongoose.isValidObjectId(req.params.id)) {
    throw httpError(400, 'BAD_REQUEST', '잘못된 경로 ID예요.');
  }
  const doc = await SavedRoute.findOne({ _id: req.params.id, userId: req.user.id });
  if (!doc) throw httpError(404, 'NOT_FOUND', '저장된 경로를 찾을 수 없어요.');

  const b = req.body || {};
  if (b.name !== undefined) {
    const name = String(b.name).trim();
    if (!name || name.length > 30) {
      throw httpError(400, 'BAD_REQUEST', '경로 이름은 1~30자로 입력해 주세요.', 'name');
    }
    doc.name = name;
  }
  if (b.priority !== undefined && PRIORITIES.includes(b.priority)) {
    doc.options.priority = b.priority;
  }
  if (Array.isArray(b.avoid)) {
    doc.options.avoid = b.avoid.filter((a) => AVOIDS.includes(a));
  }
  if (b.hipass !== undefined) {
    doc.options.hipass = Boolean(b.hipass);
  }
  if (b.markUsed) {
    doc.useCount = (doc.useCount || 0) + 1;
    doc.lastUsedAt = new Date();
  }
  await doc.save();
  res.json({ route: toClientRoute(doc) });
});

router.delete('/:id', async (req, res) => {
  ensureDb();
  if (!mongoose.isValidObjectId(req.params.id)) {
    throw httpError(400, 'BAD_REQUEST', '잘못된 경로 ID예요.');
  }
  const deleted = await SavedRoute.findOneAndDelete({ _id: req.params.id, userId: req.user.id });
  if (!deleted) throw httpError(404, 'NOT_FOUND', '저장된 경로를 찾을 수 없어요.');
  res.json({ ok: true });
});

module.exports = router;
