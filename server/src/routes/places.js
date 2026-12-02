// 장소 검색: GET /api/places/search?q=검색어  (선택: near=경도,위도 → 가까운 거리 표시)
// 천안 지역 장소만 돌려줘요. 카카오 응답은 화면에 보여 주기만 하고 저장하지 않아요.
const router = require('express').Router();
const { searchPlaces } = require('../services/kakao');
const { httpError } = require('../utils/httpError');

router.get('/search', async (req, res) => {
  const q = String(req.query.q ?? '').trim();
  if (!q) return res.json({ places: [] });
  if (q.length > 50) throw httpError(400, 'BAD_REQUEST', '검색어는 50자까지 입력할 수 있어요.');

  let near;
  if (req.query.near) {
    const [x, y] = String(req.query.near).split(',').map(Number);
    if (Number.isFinite(x) && Number.isFinite(y)) near = { x, y };
  }
  res.json({ places: await searchPlaces(q, near) });
});

module.exports = router;
