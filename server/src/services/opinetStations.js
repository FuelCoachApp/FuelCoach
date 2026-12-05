// 오피넷 주변 주유소 실제 가격 — 경로 추천 화면 '주변 주유소'
//   1) aroundAll.do : 좌표 반경 안 주유소 + 연료별 판매가격 (가격 낮은 순)
//   2) detailById.do : 주유소 주소 · 전화 · 가격 갱신 시각 (가격 낮은 몇 곳만)
// 오피넷 좌표는 KATEC(카텍) 이라서 GPS 좌표(WGS84)와 proj4 로 서로 바꿔요.
// 하루 호출 수가 정해져 있어서, 주변 목록은 10분 · 주유소 상세는 12시간 동안 기억해 두고 다시 쓰지 않아요 (DB에는 저장하지 않아요).
// 출처 표시: 유가 정보는 한국석유공사 오피넷 자료예요.
const proj4 = require('proj4');
const config = require('../config');
const { httpError } = require('../utils/httpError');

const AROUND_URL = 'https://www.opinet.co.kr/api/aroundAll.do';
const DETAIL_URL = 'https://www.opinet.co.kr/api/detailById.do';
const KATEC =
  '+proj=tmerc +lat_0=38 +lon_0=128 +k=0.9999 +x_0=400000 +y_0=600000 +ellps=bessel +units=m +no_defs ' +
  '+towgs84=-115.80,474.99,674.11,1.16,-2.31,-1.63,6.43';

/** 우리 연료 → 오피넷 제품 코드 */
const PRODCD = { GASOLINE: 'B027', DIESEL: 'D047', LPG: 'K015' };

/** 오피넷 상표 코드 → 이름 */
const BRAND = {
  SKE: 'SK에너지',
  GSC: 'GS칼텍스',
  HDO: '현대오일뱅크',
  SOL: 'S-OIL',
  RTE: '자영알뜰',
  RTO: '자영알뜰',
  RTX: '고속도로알뜰',
  NHO: '농협알뜰',
  ETC: '자가상표',
  E1G: 'E1',
  SKG: 'SK가스',
};

const AROUND_TTL_MS = 10 * 60 * 1000;
const DETAIL_TTL_MS = 12 * 60 * 60 * 1000;
const MAX_CACHE = 500;
const aroundCache = new Map(); // key → { at, list }
const detailCache = new Map(); // UNI_ID → { at, detail }

function remember(cache, key, value) {
  cache.set(key, { at: Date.now(), ...value });
  if (cache.size > MAX_CACHE) cache.delete(cache.keys().next().value);
}
function recall(cache, key, ttl) {
  const hit = cache.get(key);
  if (!hit) return null;
  if (Date.now() - hit.at > ttl) {
    cache.delete(key);
    return null;
  }
  return hit;
}

async function opinetGet(url, params) {
  const key = config.opinetKey;
  // 오피넷 API는 문서마다 키 이름이 달라서(code · certkey) 둘 다 보내요
  const qs = new URLSearchParams({ out: 'json', code: key, certkey: key, ...params });
  let res;
  try {
    res = await fetch(`${url}?${qs}`, { signal: AbortSignal.timeout(6000) });
  } catch (err) {
    if (err.name === 'TimeoutError') throw httpError(504, 'OPINET_TIMEOUT', '오피넷 응답이 6초 넘게 없어요.');
    throw httpError(502, 'OPINET_UNREACHABLE', '오피넷 서버에 연결하지 못했어요.');
  }
  if (!res.ok) throw httpError(502, 'OPINET_ERROR', `오피넷 오류 (HTTP ${res.status})`);
  const body = await res.json().catch(() => null);
  const oil = body && body.RESULT && body.RESULT.OIL;
  if (!oil) throw httpError(502, 'OPINET_ERROR', '오피넷 응답을 읽지 못했어요 (키를 확인해 주세요).');
  return Array.isArray(oil) ? oil : [oil];
}

/** 반경 안 주유소 + 가격 (가격 낮은 순). 10분 동안 기억해요 */
async function around(x, y, radius, prodcd) {
  // 200m 격자로 묶어서 조금 움직여도 같은 결과를 다시 써요
  const key = `${prodcd}:${radius}:${x.toFixed(3)},${y.toFixed(3)}`;
  const hit = recall(aroundCache, key, AROUND_TTL_MS);
  if (hit) return hit.list;
  const [kx, ky] = proj4('WGS84', KATEC, [x, y]);
  const rows = await opinetGet(AROUND_URL, {
    x: String(Math.round(kx)),
    y: String(Math.round(ky)),
    radius: String(radius),
    prodcd,
    sort: '1', // 1 가격순 · 2 거리순
  });
  const list = rows
    .map((r) => {
      const price = Number(r.PRICE);
      const kxs = Number(r.GIS_X_COOR);
      const kys = Number(r.GIS_Y_COOR);
      if (!r.UNI_ID || !Number.isFinite(price) || price <= 0 || !Number.isFinite(kxs) || !Number.isFinite(kys)) return null;
      const [lng, lat] = proj4(KATEC, 'WGS84', [kxs, kys]);
      return {
        id: String(r.UNI_ID),
        name: String(r.OS_NM || '주유소').trim(),
        brandCode: String(r.POLL_DIV_CD || r.POLL_DIV_CO || '').trim(),
        price: Math.round(price),
        distance: Math.round(Number(r.DISTANCE) || 0),
        x: Number(lng.toFixed(7)),
        y: Number(lat.toFixed(7)),
      };
    })
    .filter(Boolean);
  remember(aroundCache, key, { list });
  return list;
}

/** 주유소 상세 (주소 · 전화 · 가격 갱신 시각). 실패하면 null — 목록은 그대로 보여 줘요 */
async function detail(id) {
  const hit = recall(detailCache, id, DETAIL_TTL_MS);
  if (hit) return hit.detail;
  try {
    const [d] = await opinetGet(DETAIL_URL, { id });
    const value = d
      ? {
          address: String(d.NEW_ADR || d.VAN_ADR || '').replace(/\s+/g, ' ').trim(),
          phone: String(d.TEL || '').trim(),
          carWash: d.CAR_WASH_YN === 'Y',
          prices: (Array.isArray(d.OIL_PRICE) ? d.OIL_PRICE : []).map((p) => ({
            prodcd: p.PRODCD,
            at: p.TRADE_DT && p.TRADE_TM ? `${p.TRADE_DT}${String(p.TRADE_TM).padStart(6, '0')}` : null,
          })),
        }
      : null;
    remember(detailCache, id, { detail: value });
    return value;
  } catch {
    return null;
  }
}

/** '20261205175120' → '2026-12-05T17:51:20+09:00' */
function toIso(at) {
  if (!at || !/^\d{14}$/.test(at)) return null;
  return `${at.slice(0, 4)}-${at.slice(4, 6)}-${at.slice(6, 8)}T${at.slice(8, 10)}:${at.slice(10, 12)}:${at.slice(12, 14)}+09:00`;
}

/**
 * 주변 주유소를 가격 낮은 순으로 (같은 값이면 가까운 순) limit 곳
 * fuel: GASOLINE · DIESEL · LPG (하이브리드는 부르는 쪽에서 쓰는 연료로 바꿔 보내요)
 */
async function cheapStationsAround({ x, y, radius = 3500, fuel = 'GASOLINE', limit = 10 }) {
  if (!config.opinetKey) throw httpError(503, 'OPINET_OFF', 'OPINET_KEY 가 없어요.');
  const prodcd = PRODCD[fuel] || PRODCD.GASOLINE;
  const r = Math.max(500, Math.min(5000, Math.round(Number(radius) || 3500))); // 오피넷 반경은 5km까지
  const list = (await around(x, y, r, prodcd))
    .slice()
    .sort((a, b) => a.price - b.price || a.distance - b.distance)
    .slice(0, limit);
  const details = await Promise.all(list.map((s) => detail(s.id)));
  return list.map((s, i) => {
    const d = details[i];
    const priceAt = d && d.prices.find((p) => p.prodcd === prodcd);
    return {
      id: s.id,
      name: s.name,
      brand: BRAND[s.brandCode] || '주유소',
      isLpg: fuel === 'LPG',
      address: (d && d.address) || '',
      phone: (d && d.phone) || '',
      x: s.x,
      y: s.y,
      distance: s.distance, // m (검색 중심에서)
      price: s.price, // 원/L
      priceAt: toIso(priceAt && priceAt.at), // 이 주유소가 가격을 알린 시각
      carWash: !!(d && d.carWash),
    };
  });
}

module.exports = { cheapStationsAround, BRAND, PRODCD };
