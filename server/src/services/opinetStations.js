// 오피넷 주변 주유소 실제 가격 — 경로 추천 화면 '주변 주유소' (경로 전체를 따라 찾아요)
//   1) aroundAll.do : 좌표 반경 안 주유소 + 연료별 판매가격 (가격 낮은 순)
//   2) detailById.do : 주유소 주소 · 전화 · 가격 갱신 시각 (화면이 카드에 띄우는 한 곳만, stationDetail)
// 오피넷 좌표는 KATEC(카텍) 이라서 GPS 좌표(WGS84)와 proj4 로 서로 바꿔요.
// 하루 호출 수가 정해져 있어서, 주변 목록은 30분 · 주유소 상세는 12시간 동안 기억해 두고 다시 쓰지 않아요 (DB에는 저장하지 않아요).
// 출처 표시: 유가 정보는 한국석유공사 오피넷 자료예요.
const proj4 = require('proj4');
const config = require('../config');
const { httpError } = require('../utils/httpError');
const { cumulative, pointAlong, projectOnPath } = require('../utils/pathGeo');
const { searchGasStations } = require('./kakao');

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

const AROUND_TTL_MS = 30 * 60 * 1000; // 주유소 가격은 하루에 몇 번만 바뀌어요 — 오래 기억해서 호출 수를 아껴요
const DETAIL_TTL_MS = 12 * 60 * 60 * 1000;
const COORD_TTL_MS = 24 * 60 * 60 * 1000; // 카카오로 보정한 주유소 실제 좌표 캐시 (주유소 위치는 안 바뀌어요)
const MAX_CACHE = 500;
const aroundCache = new Map(); // key → { at, list }
const detailCache = new Map(); // UNI_ID → { at, detail }
const coordCache = new Map(); // UNI_ID → { at, x, y }

/** 주유소 이름 비교용 정규화 (상표·괄호·'주유소'·공백 제거) */
function normStationName(name) {
  return String(name || '')
    .replace(/\(주\)|주식회사|㈜/g, '')
    .replace(/(SK에너지|SK|GS칼텍스|GS|HD현대오일뱅크|현대오일뱅크|S-?OIL|에쓰오일|알뜰|자영알뜰|고속도로알뜰|농협|NH|E1|SK가스)/gi, '')
    .replace(/(셀프|주유소|충전소|가스|직영|점)/g, '')
    .replace(/[^0-9A-Za-z가-힣]/g, '')
    .toLowerCase();
}

function approxDistM(ax, ay, bx, by) {
  const dx = (bx - ax) * Math.cos((((ay + by) / 2) * Math.PI) / 180) * 111320;
  const dy = (by - ay) * 110540;
  return Math.hypot(dx, dy);
}

/**
 * 오피넷 KATEC 좌표는 실제 도로/건물 위치와 20~300m 어긋나는 주유소가 많아요.
 * 카카오 로컬 주유소(OL7) 실제 좌표와 이름·상표·거리를 대조해 정확한 지도 좌표로 보정해요 (24시간 캐시).
 */
async function snapStationCoord(station) {
  const cached = recall(coordCache, station.id, COORD_TTL_MS);
  if (cached) return { ...station, x: cached.x, y: cached.y };
  try {
    const kakaoList = await searchGasStations(station.x, station.y, 400);
    if (!kakaoList.length) return station;
    const targetName = normStationName(station.name);
    const targetBrand = BRAND[station.brandCode] || '';

    let best = null;
    let bestScore = -Infinity;
    for (const k of kakaoList) {
      const d = approxDistM(station.x, station.y, k.x, k.y);
      if (d > 380) continue;
      const kName = normStationName(k.name);
      const nameExact = targetName.length >= 2 && kName && (kName === targetName || kName.includes(targetName) || targetName.includes(kName));
      const sameBrand = targetBrand && k.brand === targetBrand;
      if (!nameExact && !(sameBrand && d <= 180) && d > 70) continue;
      const score = (nameExact ? 500 : 0) + (sameBrand ? 150 : 0) - d;
      if (score > bestScore) {
        bestScore = score;
        best = k;
      }
    }
    if (best) {
      remember(coordCache, station.id, { x: best.x, y: best.y });
      return { ...station, x: best.x, y: best.y };
    }
  } catch {
    /* 카카오 보정 실패 시 오피넷 좌표 그대로 사용 */
  }
  return station;
}

async function snapStationCoords(list) {
  return Promise.all(list.map(snapStationCoord));
}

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

/** 반경 안 주유소 + 가격 (가격 낮은 순). 30분 동안 기억해요 */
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
  // 빈 결과는 기억하지 않아요 (오피넷이 하루 한도를 넘으면 오류 대신 빈 목록을 줘요 — 한도가 풀리면 바로 다시 받게)
  if (list.length) remember(aroundCache, key, { list });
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
    // 빈 응답(하루 한도 초과 등)은 기억하지 않아요 — 12시간 동안 주소 없이 굳지 않게
    if (value) remember(detailCache, id, { detail: value });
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

/** 주소 · 전화 · 가격 시각을 붙여서 화면에 보낼 모양으로
    상세는 이미 기억해 둔 것만 붙여요 (오피넷을 새로 부르지 않아요).
    없으면 화면이 카드에 그 주유소를 띄울 때 stationDetail 로 한 곳만 받아요 — 목록마다 10번씩 부르던 걸 줄였어요 */
async function decorate(list, prodcd, fuel) {
  return list.map((s) => {
    const hit = recall(detailCache, s.id, DETAIL_TTL_MS);
    const d = hit ? hit.detail : null;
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
      distance: s.distance, // m (검색 중심에서 · 경로를 따라 찾았으면 경로선에서)
      ...(s.alongM != null ? { alongM: s.alongM, onWay: !!s.onWay } : {}), // 출발에서 경로를 따라 몇 m 지점 · 가는 길에 바로 있는지
      price: s.price, // 원/L
      priceAt: toIso(priceAt && priceAt.at), // 이 주유소가 가격을 알린 시각
      carWash: !!(d && d.carWash),
      detailed: !!d, // false 면 화면이 상세(주소 · 전화)를 따로 받아요
    };
  });
}

/** 주유소 한 곳의 상세 (주소 · 전화 · 세차 · 가격 시각) — 화면에서 카드에 띄울 때 한 곳씩 불러요. 12시간 기억 */
async function stationDetail(id, fuel = 'GASOLINE') {
  checkKey();
  const d = await detail(id);
  if (!d) throw httpError(502, 'OPINET_EMPTY', '오피넷에서 주유소 정보를 받지 못했어요 (하루 호출 한도를 넘었을 수 있어요).');
  const prodcd = PRODCD[fuel] || PRODCD.GASOLINE;
  const priceAt = d.prices.find((p) => p.prodcd === prodcd);
  return { id, address: d.address, phone: d.phone, carWash: d.carWash, priceAt: toIso(priceAt && priceAt.at), detailed: true };
}

function checkKey() {
  if (!config.opinetKey) throw httpError(503, 'OPINET_OFF', 'OPINET_KEY 가 없어요.');
}

/**
 * 주변 주유소를 가격 낮은 순으로 (같은 값이면 가까운 순) limit 곳
 * fuel: GASOLINE · DIESEL · LPG (하이브리드는 부르는 쪽에서 쓰는 연료로 바꿔 보내요)
 */
async function cheapStationsAround({ x, y, radius = 3500, fuel = 'GASOLINE', limit = 10 }) {
  checkKey();
  const prodcd = PRODCD[fuel] || PRODCD.GASOLINE;
  const r = Math.max(500, Math.min(5000, Math.round(Number(radius) || 3500))); // 오피넷 반경은 5km까지
  const found = await around(x, y, r, prodcd);
  // 오피넷은 하루 호출 한도를 넘으면 오류 대신 빈 목록을 줘요 → 카카오 목록으로 넘어가게 오류로 알려요
  if (!found.length) throw httpError(502, 'OPINET_EMPTY', '오피넷에서 주유소를 받지 못했어요 (하루 호출 한도를 넘었을 수 있어요).');
  const list = found
    .slice()
    .sort((a, b) => a.price - b.price || a.distance - b.distance)
    .slice(0, limit);
  const snapped = await snapStationCoords(list);
  return decorate(snapped, prodcd, fuel);
}

/* ---------- 경로 전체를 따라 찾기 ----------
   경로 위에 찾을 지점을 고르게 놓고(출발지 포함, 8km 간격 · 최대 8곳) 지점마다 반경 안 주유소를 받아 합쳐요.
   그중 경로선에서 MAX_OFF_ROUTE_M 안쪽(크게 돌아가지 않는 곳)만 남기고 가격 낮은 순으로 limit 곳.
   경로가 아주 길면(약 60km 넘게) 지점 사이에 빈 구간이 생길 수 있어요 — 하루 호출 수 때문에 지점 수를 묶어 둬요 */
const SAMPLE_SPACING_M = 8000;
const MAX_SAMPLES = 8;
const MAX_OFF_ROUTE_M = 1000;

/** 경로 위에서 찾을 지점들과 반경 */
function routeSamples(path, cum) {
  const total = cum[cum.length - 1] || 0;
  const n = Math.min(MAX_SAMPLES, Math.max(1, Math.ceil(total / SAMPLE_SPACING_M) + 1));
  if (n === 1 || total < 1500) return { points: [pointAlong(path, cum, total / 2)], radius: 3000 };
  const gap = total / (n - 1);
  const points = Array.from({ length: n }, (_, i) => pointAlong(path, cum, i * gap));
  // 이웃 지점의 반경이 겹치도록 (반경은 오피넷 한도 5km까지)
  const radius = Math.round(Math.max(2500, Math.min(5000, gap / 2 + 1500)));
  return { points, radius };
}

/** 고속도로 휴게소 주유소인지 (이름의 '(서울방향)' · 고속도로알뜰 · 휴게소) */
function isHighwayStation(s) {
  return /방향\)|고속|휴게소/.test(s.name) || s.brandCode === 'RTX';
}
/** 양쪽 방향에서 다 들어갈 수 있는 휴게소 (이름에 '양방향' · '(상하행)' 등) */
function isBothWaysStation(s) {
  return /양방향|상하행|상･하행|상·하행|상\/하행/.test(s.name);
}
/** 반대 방향 고속도로 주유소: 우리나라는 오른쪽으로 달려서, 진행 방향 왼쪽 휴게소에는 못 들어가요 (예: 서울 쪽으로 가는데 '(부산방향)')
    양방향 휴게소는 어느 쪽으로 가든 들어갈 수 있어서 빼지 않아요 */
function isOppositeHighwayStation(s, proj) {
  return isHighwayStation(s) && !isBothWaysStation(s) && proj.side === 'left' && proj.offsetM < 400;
}

async function cheapStationsAlongRoute({ path, fuel = 'GASOLINE', limit = 10, maxOffRouteM = MAX_OFF_ROUTE_M }) {
  checkKey();
  const prodcd = PRODCD[fuel] || PRODCD.GASOLINE;
  const cum = cumulative(path);
  const { points, radius } = routeSamples(path, cum);
  const lists = await Promise.allSettled(points.map(([x, y]) => around(x, y, radius, prodcd)));
  const ok = lists.filter((r) => r.status === 'fulfilled');
  if (!ok.length) throw lists[0].reason;
  // 모든 지점이 비었으면 오피넷 한도 초과일 가능성이 커요 → 카카오 목록으로 넘어가게
  if (ok.every((r) => !r.value.length)) {
    throw httpError(502, 'OPINET_EMPTY', '오피넷에서 주유소를 받지 못했어요 (하루 호출 한도를 넘었을 수 있어요).');
  }
  // 같은 주유소는 한 번만, 경로선에서 가까운 곳만
  const byId = new Map();
  for (const r of ok) {
    for (const s of r.value) {
      if (byId.has(s.id)) continue;
      const proj = projectOnPath(path, cum, [s.x, s.y]);
      if (!proj || proj.offsetM > maxOffRouteM) continue;
      if (isOppositeHighwayStation(s, proj)) continue;
      byId.set(s.id, { ...s, distance: Math.round(proj.offsetM), alongM: Math.round(proj.alongM) });
    }
  }
  const picked = mixOnWay([...byId.values()], limit, (a, b) => a.price - b.price || a.alongM - b.alongM);
  // 오피넷 KATEC 좌표를 카카오 실제 주유소 좌표로 보정한 뒤 경로선 위치(alongM · distance)도 다시 맞춰요
  const snapped = (await snapStationCoords(picked))
    .map((s) => {
      const proj = projectOnPath(path, cum, [s.x, s.y]);
      if (!proj) return s;
      if (isOppositeHighwayStation(s, proj)) return null;
      const dist = Math.round(proj.offsetM);
      return { ...s, distance: dist, alongM: Math.round(proj.alongM), onWay: dist <= ON_WAY_M };
    })
    .filter(Boolean);
  return decorate(snapped, prodcd, fuel);
}

/* ---------- '가장 싼 곳' + '가는 길에 바로 있는 곳' 섞기 ----------
   싼 곳만 고르면 1km 옆으로 빠져야 하는 곳이 몇 원 싸다는 이유로, 경로 바로 위 주유소(고속도로 휴게소 등)를 밀어내요.
   그래서 limit 곳 중 ON_WAY_SLOTS 곳은 경로선 ON_WAY_M 안쪽(돌아가지 않아도 되는 곳) 중 싼 곳으로 채워요.
   가는 길에 있는 곳이 모자라면 나머지는 그냥 싼 곳으로 채워요. 보여 줄 때는 다시 가격 낮은 순이에요. */
const ON_WAY_M = 150; // 고속도로 휴게소 주유소는 경로선(도로 가운데)에서 50~100m 쯤 떨어져 있어요
const ON_WAY_SLOTS = 4;

/** 경로선에서 이만큼 안쪽이면 '가는 길에 바로 있는 곳' */
function isOnWay(s) {
  return s.distance <= ON_WAY_M;
}

/** byPrice 순서로 정렬해서 [싼 곳 (limit - 4)] + [가는 길 4] + [나머지 싼 곳] 을 골라요. 결과도 byPrice 순 */
function mixOnWay(all, limit, byPrice) {
  const sorted = all.slice().sort(byPrice);
  const picked = new Set(sorted.slice(0, Math.max(0, limit - ON_WAY_SLOTS)));
  for (const s of sorted) {
    if ([...picked].filter(isOnWay).length >= ON_WAY_SLOTS || picked.size >= limit) break;
    if (isOnWay(s)) picked.add(s);
  }
  for (const s of sorted) {
    if (picked.size >= limit) break;
    picked.add(s);
  }
  return sorted.filter((s) => picked.has(s)).map((s) => ({ ...s, onWay: isOnWay(s) }));
}

module.exports = { stationDetail, cheapStationsAround, cheapStationsAlongRoute, routeSamples, isOppositeHighwayStation, mixOnWay, BRAND, PRODCD };
