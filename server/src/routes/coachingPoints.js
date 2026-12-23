// 주변 코칭 지점: GET /api/coaching-points/near?x=경도&y=위도&radius=2000
// 안심주행(목적지 없이 달리기)에서 써요. 앱이 진행 방향 앞쪽에 있는 것만 골라서 알려 줘요.
const router = require('express').Router();
const mongoose = require('mongoose');
const CoachingPoint = require('../models/CoachingPoint');

const MAX_RADIUS_M = 5000;
const MAX_COUNT = 200;

function badRequest(message) {
  const err = new Error(message);
  err.status = 400;
  err.code = 'BAD_REQUEST';
  err.expose = true;
  return err;
}

router.get('/near', async (req, res) => {
  const x = Number(req.query.x);
  const y = Number(req.query.y);
  if (!Number.isFinite(x) || !Number.isFinite(y) || x < 124 || x > 132 || y < 33 || y > 39) {
    throw badRequest('x(경도), y(위도)를 국내 좌표로 보내 주세요. 예: x=127.1464&y=36.8101');
  }
  const radius = Math.min(MAX_RADIUS_M, Math.max(100, Number(req.query.radius) || 2000));

  // DB가 안 붙어 있으면 빈 목록 (길찾기와 같은 방식)
  if (mongoose.connection.readyState !== 1) return res.json({ points: [], radius });

  const docs = await CoachingPoint.find({
    // 오르막 · 내리막 표지는 한쪽 방향 차만 보고 서 있어서, 경로 없이는 내 방향에 맞는지 몰라요 → 안심주행에서는 빼요
    //   (안심주행의 내리막은 폰 센서로 재요)
    type: { $nin: ['UPHILL', 'DOWNHILL'] },
    location: {
      $nearSphere: {
        $geometry: { type: 'Point', coordinates: [x, y] },
        $maxDistance: radius,
      },
    },
  })
    .limit(MAX_COUNT)
    .lean();

  // 방지턱 자체 위치(전국과속방지턱표준데이터)가 60m 안에 있으면 방지턱 '표지'는 빼요 — 같은 방지턱을 두 번 알리지 않게
  //   (길찾기는 server/src/services/signPoints.js 에서 같은 일을 해요)
  const realBumps = docs.filter((d) => d.type === 'BUMP' && !d.attrs?.signName).map((d) => d.location.coordinates);
  const near60 = ([x, y]) =>
    realBumps.some(([bx, by]) => Math.hypot((bx - x) * 88000, (by - y) * 111000) <= 60);
  const kept = realBumps.length ? docs.filter((d) => !(d.type === 'BUMP' && d.attrs?.signName && near60(d.location.coordinates))) : docs;

  res.json({
    radius,
    points: kept.map((d) => ({
      id: d._id,
      type: d.type,
      x: d.location.coordinates[0],
      y: d.location.coordinates[1],
      attrs: d.attrs,
    })),
  });
});

module.exports = router;
