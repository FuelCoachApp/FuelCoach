// 카카오모빌리티 자동차 길찾기 호출
// 중요: 카카오 응답은 화면에 보여 주는 데만 쓰고 DB에 저장하거나 캐싱하지 않아요 (카카오 정책).
const config = require('../config');

const DIRECTIONS_URL = 'https://apis-navi.kakaomobility.com/v1/directions';
// 미래 운행 정보 길찾기: 출발 시각(departure_time)을 넣으면 그 시각의 예상 교통으로 경로 · 시간을 계산해요 (출발 시간 비교)
const FUTURE_DIRECTIONS_URL = 'https://apis-navi.kakaomobility.com/v1/future/directions';

function httpError(status, code, message) {
  const err = new Error(message);
  err.status = status;
  err.code = code;
  err.expose = true;
  return err;
}

// 카카오 응답에서 앱에 필요한 값만 추려요.
function trimRoute(route) {
  const s = route.summary;
  const path = []; // [[경도, 위도], ...] 지도에 그릴 선
  const roads = [];
  const guides = [];

  for (const section of route.sections || []) {
    for (const road of section.roads || []) {
      const v = road.vertexes || [];
      const prev = path[path.length - 1];
      const from = prev && prev[0] === v[0] && prev[1] === v[1] ? path.length - 1 : path.length;
      for (let i = 0; i + 1 < v.length; i += 2) {
        const last = path[path.length - 1];
        if (!last || last[0] !== v[i] || last[1] !== v[i + 1]) path.push([v[i], v[i + 1]]);
      }
      roads.push({
        name: road.name,
        distance: road.distance,
        duration: road.duration,
        trafficState: road.traffic_state, // 0 정보없음, 1 정체, 2 지체, 3 서행, 4 원활, 6 사고 통제
        trafficSpeed: road.traffic_speed,
        from, // path에서 이 도로가 시작하는 위치
        to: path.length - 1,
      });
    }
    for (const g of section.guides || []) {
      guides.push({
        x: g.x,
        y: g.y,
        type: g.type, // 1 좌회전, 2 우회전, 300 톨게이트, 301 휴게소 ...
        name: g.name,
        guidance: g.guidance,
        distance: g.distance, // 이전 안내 지점부터 거리(m)
        duration: g.duration,
      });
    }
  }

  return {
    priority: s.priority,
    distance: s.distance, // m
    duration: s.duration, // 초
    toll: (s.fare && s.fare.toll) || 0, // 통행료(원)
    bound: s.bound,
    path,
    roads,
    guides,
  };
}

async function getDirections({
  origin,
  destination,
  waypoints = [],
  priority = 'RECOMMEND',
  avoid = [],
  carFuel = 'GASOLINE',
  carHipass = false,
  carType = 1,
  alternatives = false,
  originAngle = null, // 출발할 때 차가 향한 방향(0~359). 넣으면 그 방향으로 가는 차로에서 출발해요 (재탐색)
  departureTime = null, // 'yyyyMMddHHmm' (한국 시각). 넣으면 미래 운행 정보 길찾기 · 요약만 받아요
}) {
  const params = new URLSearchParams({
    origin: originAngle === null ? `${origin.x},${origin.y}` : `${origin.x},${origin.y},angle=${originAngle}`,
    destination: `${destination.x},${destination.y}`,
    priority,
    car_fuel: carFuel === 'HYBRID' ? 'GASOLINE' : carFuel,
    car_hipass: String(carHipass),
    car_type: String(carType),
    alternatives: String(alternatives),
    road_details: 'true',
    summary: departureTime ? 'true' : 'false',
  });
  if (departureTime) params.set('departure_time', departureTime);
  if (waypoints.length) params.set('waypoints', waypoints.map((w) => `${w.x},${w.y}`).join('|'));
  if (avoid.length) params.set('avoid', avoid.join('|'));

  let res;
  try {
    res = await fetch(`${departureTime ? FUTURE_DIRECTIONS_URL : DIRECTIONS_URL}?${params}`, {
      headers: { Authorization: `KakaoAK ${config.kakaoKey}` },
      signal: AbortSignal.timeout(8000),
    });
  } catch (err) {
    if (err.name === 'TimeoutError') throw httpError(504, 'KAKAO_TIMEOUT', '카카오 길찾기 응답이 8초 넘게 없어요.');
    throw httpError(502, 'KAKAO_UNREACHABLE', '카카오 서버에 연결하지 못했어요.');
  }

  const body = await res.json().catch(() => ({}));

  if (res.status === 401) throw httpError(502, 'KAKAO_AUTH', '카카오 REST API 키가 틀렸어요. server/.env를 확인해 주세요.');
  if (res.status === 429) throw httpError(503, 'KAKAO_QUOTA', '카카오 호출 한도를 넘었어요.');
  if (!res.ok) {
    throw httpError(502, 'KAKAO_ERROR', `카카오 오류 (HTTP ${res.status}) ${body.msg || body.message || ''}`.trim());
  }

  const ok = (body.routes || []).filter((r) => r.result_code === 0);
  if (!ok.length) {
    const first = (body.routes || [])[0] || {};
    // 예: 출발지와 도착지가 너무 가까움, 근처에 도로가 없음
    throw httpError(422, 'NO_ROUTE', first.result_msg || '경로를 찾지 못했어요.');
  }
  return ok.map(trimRoute);
}

module.exports = { getDirections, trimRoute };

/* ---------- 장소 검색 (카카오 로컬 키워드 검색 + 주소 검색) ---------- */
// 전국에서 찾아요. 카카오 결과는 저장하지 않아서 DB 크기와는 상관없어요.
//   - 키워드 검색: 가게 · 건물 · 역 · 학교 이름 등 (한 번에 15개라 2쪽까지 받아요)
//   - 주소 검색: '천안대로 123', '두정동 1234' 처럼 주소를 넣었을 때 (키워드 검색은 주소를 잘 못 찾아요)
//   - near(지금 위치)를 주면 같은 이름이 여러 곳일 때 가까운 곳이 앞에 오게 정확도 순 + 거리를 붙여요
const PLACE_URL = 'https://dapi.kakao.com/v2/local/search/keyword.json';
const ADDRESS_URL = 'https://dapi.kakao.com/v2/local/search/address.json';

async function kakaoLocal(url, params, label) {
  let res;
  try {
    res = await fetch(`${url}?${params}`, {
      headers: { Authorization: `KakaoAK ${config.kakaoKey}` },
      signal: AbortSignal.timeout(5000),
    });
  } catch (err) {
    if (err.name === 'TimeoutError') throw httpError(504, 'KAKAO_TIMEOUT', `카카오 ${label} 응답이 5초 넘게 없어요.`);
    throw httpError(502, 'KAKAO_UNREACHABLE', '카카오 서버에 연결하지 못했어요.');
  }
  const body = await res.json().catch(() => ({}));
  if (res.status === 401) throw httpError(502, 'KAKAO_AUTH', '카카오 REST API 키가 틀렸어요. server/.env를 확인해 주세요.');
  if (res.status === 403) throw httpError(502, 'KAKAO_FORBIDDEN', '카카오 콘솔에서 카카오맵(로컬) API 사용 설정을 켜 주세요.');
  if (res.status === 429) throw httpError(503, 'KAKAO_QUOTA', '카카오 호출 한도를 넘었어요.');
  if (!res.ok) throw httpError(502, 'KAKAO_ERROR', `카카오 오류 (HTTP ${res.status}) ${body.msg || body.message || ''}`.trim());
  return body;
}

const toRad = (d) => (d * Math.PI) / 180;
function distanceM(a, b) {
  const dLat = toRad(b.y - a.y);
  const dLng = toRad(b.x - a.x);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.y)) * Math.cos(toRad(b.y)) * Math.sin(dLng / 2) ** 2;
  return Math.round(2 * 6371000 * Math.asin(Math.sqrt(h)));
}

async function keywordSearch(query, near, page) {
  const params = new URLSearchParams({ query, size: '15', page: String(page) });
  if (near) {
    params.set('x', String(near.x));
    params.set('y', String(near.y));
    params.set('sort', 'accuracy');
  }
  const body = await kakaoLocal(PLACE_URL, params, '장소 검색');
  const places = (body.documents || []).map((d) => ({
    id: d.id,
    name: d.place_name,
    address: d.road_address_name || d.address_name,
    category: d.category_group_name || '',
    x: Number(d.x),
    y: Number(d.y),
    distance: d.distance ? Number(d.distance) : undefined, // m (near 를 보냈을 때만)
  }));
  return { places, end: !body.meta || body.meta.is_end !== false };
}

async function addressSearch(query, near) {
  const body = await kakaoLocal(ADDRESS_URL, new URLSearchParams({ query, size: '10' }), '주소 검색');
  return (body.documents || []).map((d) => {
    const road = d.road_address;
    const jibun = d.address;
    const address = (road && road.address_name) || (jibun && jibun.address_name) || d.address_name;
    const x = Number(d.x);
    const y = Number(d.y);
    return {
      id: `addr:${x.toFixed(6)},${y.toFixed(6)}`,
      name: (road && road.building_name) || d.address_name,
      address,
      category: '주소',
      x,
      y,
      distance: near ? distanceM(near, { x, y }) : undefined,
    };
  });
}

/** 주소처럼 생긴 검색어인지: '○○로 156' · '○○동 12-3' 처럼 번지로 끝나거나 '경기 의왕시 …' 처럼 시·군·구로 시작 */
function looksLikeAddress(query) {
  const q = String(query || '').trim();
  return /(로|길|동|리|가)\s*\d+(-\d+)?\s*$/.test(q) || /^\S+(시|도|군|구)\s/.test(q);
}

module.exports.looksLikeAddress = looksLikeAddress;

async function searchPlaces(query, near) {
  // 주소 검색은 실패해도 키워드 결과는 보여줘요 (반대도 마찬가지)
  const [first, addresses] = await Promise.allSettled([keywordSearch(query, near, 1), addressSearch(query, near)]);
  if (first.status === 'rejected' && addresses.status === 'rejected') throw first.reason;
  let keyword = first.status === 'fulfilled' ? first.value.places : [];
  if (first.status === 'fulfilled' && !first.value.end) {
    const second = await keywordSearch(query, near, 2).catch(() => null);
    if (second) keyword = keyword.concat(second.places);
  }
  const addr = addresses.status === 'fulfilled' ? addresses.value : [];
  // 주소처럼 생긴 검색어(숫자로 끝남 · 로/길/동/리)는 주소 결과를 먼저
  const merged = looksLikeAddress(query) ? [...addr, ...keyword] : [...keyword, ...addr];
  const seen = new Set();
  return merged.filter((p) => {
    if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) return false;
    const key = p.id;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

module.exports.searchPlaces = searchPlaces;

/* ---------- 좌표 → 주소 변환 (장소 등록 핀 미리보기용, DB에 저장하지 않아요) ---------- */
const REVERSE_URL = 'https://dapi.kakao.com/v2/local/geo/coord2address.json';

async function reverseGeocode(x, y) {
  const params = new URLSearchParams({ x: String(x), y: String(y) });
  let res;
  try {
    res = await fetch(`${REVERSE_URL}?${params}`, {
      headers: { Authorization: `KakaoAK ${config.kakaoKey}` },
      signal: AbortSignal.timeout(5000),
    });
  } catch (err) {
    if (err.name === 'TimeoutError') throw httpError(504, 'KAKAO_TIMEOUT', '주소 조회 응답이 5초 넘게 없어요.');
    throw httpError(502, 'KAKAO_UNREACHABLE', '카카오 서버에 연결하지 못했어요.');
  }
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw httpError(502, 'KAKAO_ERROR', `카카오 오류 (HTTP ${res.status}) ${body.msg || body.message || ''}`.trim());
  }
  const doc = (body.documents || [])[0];
  if (!doc) return { name: '', address: '', region: '', roadName: '' };
  const road = doc.road_address;
  const jibun = doc.address;
  const address = (road && road.address_name) || (jibun && jibun.address_name) || '';
  const name = (road && road.building_name) || (jibun && jibun.region_3depth_name) || address;
  // region: 동·읍·면 이름 (길안내 '○○동 방면'), roadName: 도로명
  const region = (jibun && jibun.region_3depth_name) || (road && road.region_3depth_name) || '';
  const roadName = (road && road.road_name) || '';
  return { name, address, region, roadName };
}

module.exports.reverseGeocode = reverseGeocode;

/* ---------- 주변 주유소 검색 (카카오 로컬 카테고리 검색 OL7, DB에 저장하지 않아요) ---------- */
const CATEGORY_URL = 'https://dapi.kakao.com/v2/local/search/category.json';

function parseStationBrand(name, categoryName) {
  const src = `${name || ''} ${categoryName || ''}`;
  if (/SK|에스케이/i.test(src)) return 'SK에너지';
  if (/GS|지에스/i.test(src)) return 'GS칼텍스';
  if (/S-?OIL|에쓰-?오일|에스오일/i.test(src)) return 'S-OIL';
  if (/현대|오일뱅크|HD현대/i.test(src)) return '현대오일뱅크';
  if (/알뜰|EX-?OIL|농협|NH/i.test(src)) return '알뜰주유소';
  if (/E1/i.test(src)) return 'E1';
  return '주유소';
}

async function searchGasStations(x, y, radius = 3000) {
  const clampedRadius = Math.max(500, Math.min(10000, Math.round(Number(radius) || 3000)));
  const params = new URLSearchParams({
    category_group_code: 'OL7',
    x: String(x),
    y: String(y),
    radius: String(clampedRadius),
    sort: 'distance',
    size: '15',
  });

  let res;
  try {
    res = await fetch(`${CATEGORY_URL}?${params}`, {
      headers: { Authorization: `KakaoAK ${config.kakaoKey}` },
      signal: AbortSignal.timeout(5000),
    });
  } catch (err) {
    if (err.name === 'TimeoutError') throw httpError(504, 'KAKAO_TIMEOUT', '주유소 검색 응답이 5초 넘게 없어요.');
    throw httpError(502, 'KAKAO_UNREACHABLE', '카카오 서버에 연결하지 못했어요.');
  }

  const body = await res.json().catch(() => ({}));
  if (res.status === 401) throw httpError(502, 'KAKAO_AUTH', '카카오 REST API 키가 틀렸어요. server/.env를 확인해 주세요.');
  if (res.status === 403) throw httpError(502, 'KAKAO_FORBIDDEN', '카카오 콘솔에서 카카오맵(로컬) API 사용 설정을 켜 주세요.');
  if (res.status === 429) throw httpError(503, 'KAKAO_QUOTA', '카카오 호출 한도를 넘었어요.');
  if (!res.ok) {
    throw httpError(502, 'KAKAO_ERROR', `카카오 오류 (HTTP ${res.status}) ${body.msg || body.message || ''}`.trim());
  }

  const docs = body.documents || [];
  // 전기차 충전소만 단독인 곳은 제외하고 주유소·LPG 충전소 위주로 추려요
  const filtered = docs.filter((d) => !/전기차충전소|전기충전/.test(`${d.place_name} ${d.category_name}`));
  const list = filtered.length ? filtered : docs;

  return list.slice(0, 10).map((d) => ({
    id: d.id,
    name: d.place_name,
    brand: parseStationBrand(d.place_name, d.category_name),
    isLpg: /LPG|가스충전|충전소/.test(`${d.place_name} ${d.category_name}`),
    address: d.road_address_name || d.address_name || '',
    phone: d.phone || '',
    x: Number(d.x),
    y: Number(d.y),
    distance: d.distance ? Number(d.distance) : 0, // m
    placeUrl: d.place_url || '',
  }));
}

module.exports.searchGasStations = searchGasStations;

/* ---------- 지도 탭 → 클릭한 좌표의 가게·건물 정보 조회 (DB에 저장하지 않아요) ---------- */
const FALLBACK_POI_CATS = ['FD6', 'CE7', 'CS2', 'OL7']; // 음식점 · 카페 · 편의점 · 주유소

function mapPoiDoc(d, clickX, clickY) {
  const px = Number(d.x);
  const py = Number(d.y);
  const parts = String(d.category_name || '')
    .split('>')
    .map((s) => s.trim())
    .filter(Boolean);
  const category = d.category_group_name || parts[parts.length - 1] || '장소';
  return {
    id: String(d.id),
    name: String(d.place_name || '').trim(),
    category,
    categoryDetail: parts.slice(-2).join(' · '),
    address: d.road_address_name || d.address_name || '',
    jibunAddress: d.address_name || '',
    phone: d.phone || '',
    placeUrl: d.place_url || '',
    x: px,
    y: py,
    distance: Number.isFinite(Number(d.distance)) && d.distance !== '' ? Number(d.distance) : distanceM({ x: clickX, y: clickY }, { x: px, y: py }),
  };
}

async function inspectPoint(x, y) {
  // 1) 좌표 → 도로명/지번 주소 + 건물명
  const rev = await reverseGeocode(x, y).catch(() => ({ name: '', address: '', region: '', roadName: '' }));
  const byId = new Map();
  const collect = (docs, maxDistM) => {
    for (const d of docs || []) {
      const item = mapPoiDoc(d, x, y);
      if (!item.name || !Number.isFinite(item.x) || !Number.isFinite(item.y)) continue;
      if (item.distance > maxDistM) continue;
      if (!byId.has(item.id) || item.distance < byId.get(item.id).distance) {
        byId.set(item.id, item);
      }
    }
  };

  // 2) 클릭한 건물의 도로명 주소 / 건물명으로 해당 건물 입점 가게·시설 검색
  const queries = [];
  if (rev.address) queries.push(rev.address);
  if (rev.name && rev.name !== rev.address && rev.name !== rev.region) queries.push(rev.name);

  if (queries.length) {
    const resList = await Promise.allSettled(
      queries.map((q) =>
        kakaoLocal(
          PLACE_URL,
          new URLSearchParams({ query: q, x: String(x), y: String(y), radius: '65', sort: 'distance', size: '10' }),
          '장소 정보',
        ),
      ),
    );
    for (const r of resList) {
      if (r.status === 'fulfilled') collect(r.value.documents, 65);
    }
  }

  // 3) 주소/건물명으로 찾은 가게가 없으면 반경 45m 내 주요 업종(음식점·카페·편의점·주유소) 조회
  if (byId.size === 0) {
    const catList = await Promise.allSettled(
      FALLBACK_POI_CATS.map((code) =>
        kakaoLocal(
          CATEGORY_URL,
          new URLSearchParams({ category_group_code: code, x: String(x), y: String(y), radius: '45', sort: 'distance', size: '3' }),
          '주변 장소',
        ),
      ),
    );
    for (const r of catList) {
      if (r.status === 'fulfilled') collect(r.value.documents, 45);
    }
  }

  const pois = [...byId.values()].sort((a, b) => a.distance - b.distance);
  const hasBuilding = Boolean(rev.name && rev.name !== rev.address && rev.name !== rev.region);

  if (pois.length > 0) {
    const [primary, ...rest] = pois;
    return {
      primary,
      others: rest.slice(0, 8),
      building: hasBuilding ? { name: rev.name, address: rev.address } : null,
    };
  }

  // 가게가 없으면 클릭한 건물/주소 정보라도 보여 줘요
  return {
    primary: {
      id: `spot:${x.toFixed(6)},${y.toFixed(6)}`,
      name: hasBuilding ? rev.name : rev.address || '선택한 위치',
      category: hasBuilding ? '건물' : '주소',
      categoryDetail: rev.region || '',
      address: rev.address || '',
      jibunAddress: '',
      phone: '',
      placeUrl: '',
      x,
      y,
      distance: 0,
    },
    others: [],
    building: hasBuilding ? { name: rev.name, address: rev.address } : null,
  };
}

module.exports.inspectPoint = inspectPoint;
