// 경로 위 점들의 높이(해발 m) — Open-Meteo 고도 API (Copernicus DEM 90m, 무료 · 비상업용, 한 번에 100점, 키 없음)
//   출처 표시: "Elevation data: Copernicus DEM GLO-90 (ESA) via Open-Meteo" (설정 > 오픈소스 라이선스)
// 못 받으면 그 점은 null — 경사 계산은 null 이 많으면 그 경로를 건너뛰어요 (길찾기는 그대로 돼요)
//
// 국토지리정보원 DEM 은 쓰지 않아요: 측량성과를 허가 없이 국외로 반출하면 처벌받을 수 있는데(공간정보관리법),
//   우리 저장소(GitHub)와 배포 서버(Render 싱가포르)가 모두 해외라서요. data/README.md 참고
const API_URL = 'https://api.open-meteo.com/v1/elevation';
const API_BATCH = 100; // Open-Meteo 한 번에 받는 점 수
const API_TIMEOUT_MS = 3000;
const API_COOLDOWN_MS = 5 * 60 * 1000; // 한 번 실패하면 5분 동안은 안 불러요 (길찾기가 매번 기다리지 않게)
const API_PARALLEL = 4;
const CACHE_MAX = 40000; // 같은 길을 다시 찾으면(재탐색 · 경로 비교) API 를 다시 부르지 않게 (메모리에만, 서버를 끄면 사라져요)

const cache = new Map();
const keyOf = (x, y) => `${x.toFixed(4)},${y.toFixed(4)}`; // 약 10m 단위로 묶어요

function remember(key, value) {
  if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value);
  cache.set(key, value);
}

let apiOff = process.env.ELEVATION_API === 'off';
let lastFailLog = 0;
let pausedUntil = 0;

async function fetchBatch(keys) {
  const pts = keys.map((k) => k.split(',').map(Number));
  const params = new URLSearchParams({
    latitude: pts.map((p) => p[1]).join(','),
    longitude: pts.map((p) => p[0]).join(','),
  });
  const res = await fetch(`${API_URL}?${params}`, { signal: AbortSignal.timeout(API_TIMEOUT_MS) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const body = await res.json();
  if (!Array.isArray(body.elevation) || body.elevation.length !== keys.length) throw new Error('응답 형식이 달라요');
  keys.forEach((k, i) => {
    const e = Number(body.elevation[i]);
    if (Number.isFinite(e)) remember(k, e);
  });
}

async function apiElevations(keys) {
  const need = [...new Set(keys.filter((k) => !cache.has(k)))];
  const batches = [];
  for (let i = 0; i < need.length; i += API_BATCH) batches.push(need.slice(i, i + API_BATCH));
  for (let i = 0; i < batches.length; i += API_PARALLEL) {
    const results = await Promise.allSettled(batches.slice(i, i + API_PARALLEL).map(fetchBatch));
    const failed = results.find((r) => r.status === 'rejected');
    if (failed) {
      pausedUntil = Date.now() + API_COOLDOWN_MS;
      // 서버 로그가 넘치지 않게 1분에 한 번만
      if (Date.now() - lastFailLog > 60_000) {
        lastFailLog = Date.now();
        console.warn(`[고도] Open-Meteo 고도를 받지 못했어요 — ${failed.reason?.message || failed.reason} (5분 동안 경사 코칭 없이 안내해요)`);
      }
      break;
    }
  }
  return keys.map((k) => (cache.has(k) ? cache.get(k) : null));
}

/**
 * 점들의 높이 [m | null, ...] 와 어디서 받았는지 ('open-meteo' | null)
 * @param {[number, number][]} points [[경도, 위도], ...]
 */
async function elevationsAt(points) {
  if (apiOff || Date.now() < pausedUntil) return { elevations: points.map(() => null), source: null };
  const elevations = await apiElevations(points.map(([x, y]) => keyOf(x, y)));
  return { elevations, source: elevations.some((e) => e !== null) ? 'open-meteo' : null };
}

/** 서버 켤 때 한 번: 고도를 어디서 받는지 알려 줘요 */
function describeElevation() {
  return apiOff ? '꺼짐 (ELEVATION_API=off → 경사 코칭 없음, 앱이 폰 센서로 내리막을 재요)' : 'Open-Meteo 고도 API (Copernicus DEM 90m)';
}

module.exports = {
  elevationsAt,
  describeElevation,
  // 테스트용
  _cache: cache,
  _resume: () => (pausedUntil = 0),
};
