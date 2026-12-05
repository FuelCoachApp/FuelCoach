// 카카오모빌리티 자동차 길찾기 호출
// 중요: 카카오 응답은 화면에 보여 주는 데만 쓰고 DB에 저장하거나 캐싱하지 않아요 (카카오 정책).
const config = require('../config');

const DIRECTIONS_URL = 'https://apis-navi.kakaomobility.com/v1/directions';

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
}) {
  const params = new URLSearchParams({
    origin: originAngle === null ? `${origin.x},${origin.y}` : `${origin.x},${origin.y},angle=${originAngle}`,
    destination: `${destination.x},${destination.y}`,
    priority,
    car_fuel: carFuel === 'HYBRID' ? 'GASOLINE' : carFuel,
    car_hipass: String(carHipass),
    car_type: String(carType),
    alternatives: String(alternatives),
    road_details: 'false',
    summary: 'false',
  });
  if (waypoints.length) params.set('waypoints', waypoints.map((w) => `${w.x},${w.y}`).join('|'));
  if (avoid.length) params.set('avoid', avoid.join('|'));

  let res;
  try {
    res = await fetch(`${DIRECTIONS_URL}?${params}`, {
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

/* ---------- 장소 검색 (카카오 로컬 키워드 검색) ---------- */
// 기본은 천안시 범위(대략적인 사각형)로 찾고, 주소가 '천안'인 곳만 남겨요.
// nationwide: 전국에서 찾아요 (집 등록 — 천안 밖에 사는 사람도 집을 등록할 수 있게). 카카오 결과는 저장하지 않아서 DB 크기와는 상관없어요.
const PLACE_URL = 'https://dapi.kakao.com/v2/local/search/keyword.json';
const CHEONAN_RECT = '126.98,36.66,127.38,36.98'; // 서쪽 경도, 남쪽 위도, 동쪽 경도, 북쪽 위도

async function searchPlaces(query, near, { nationwide = false } = {}) {
  const params = new URLSearchParams({ query, size: '15' });
  if (!nationwide) params.set('rect', CHEONAN_RECT);
  if (near) {
    params.set('x', String(near.x));
    params.set('y', String(near.y));
    params.set('sort', 'accuracy');
  }
  let res;
  try {
    res = await fetch(`${PLACE_URL}?${params}`, {
      headers: { Authorization: `KakaoAK ${config.kakaoKey}` },
      signal: AbortSignal.timeout(5000),
    });
  } catch (err) {
    if (err.name === 'TimeoutError') throw httpError(504, 'KAKAO_TIMEOUT', '카카오 장소 검색 응답이 5초 넘게 없어요.');
    throw httpError(502, 'KAKAO_UNREACHABLE', '카카오 서버에 연결하지 못했어요.');
  }
  const body = await res.json().catch(() => ({}));
  if (res.status === 401) throw httpError(502, 'KAKAO_AUTH', '카카오 REST API 키가 틀렸어요. server/.env를 확인해 주세요.');
  if (res.status === 403) throw httpError(502, 'KAKAO_FORBIDDEN', '카카오 콘솔에서 카카오맵(로컬) API 사용 설정을 켜 주세요.');
  if (res.status === 429) throw httpError(503, 'KAKAO_QUOTA', '카카오 호출 한도를 넘었어요.');
  if (!res.ok) throw httpError(502, 'KAKAO_ERROR', `카카오 오류 (HTTP ${res.status}) ${body.msg || body.message || ''}`.trim());

  return (body.documents || [])
    // 주소가 천안이거나, 이름에 '천안'이 들어간 곳 (예: 천안아산역은 주소가 아산시예요)
    .filter((d) => nationwide || /천안/.test(`${d.place_name} ${d.address_name} ${d.road_address_name}`))
    .map((d) => ({
      id: d.id,
      name: d.place_name,
      address: d.road_address_name || d.address_name,
      category: d.category_group_name || '',
      x: Number(d.x),
      y: Number(d.y),
      distance: d.distance ? Number(d.distance) : undefined, // m (near 를 보냈을 때만)
    }));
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
