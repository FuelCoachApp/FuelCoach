// 경로 위 점들의 높이(해발 m)
//   1) 고도 격자 파일(server/src/data/dem/*.json + *.bin.gz)이 있으면 그 범위 안은 파일에서 바로 읽어요
//      → 국토지리정보원 DEM 으로 만든 천안 격자 (data/build_dem_grid.py). 땅 높이라 건물 · 나무 영향이 없어요
//   2) 그 밖은 Open-Meteo 고도 API (Copernicus DEM 90m, 무료 · 비상업용, 한 번에 100점, 키 없음)
//      출처 표시: "Elevation data: Copernicus DEM GLO-90 (ESA) via Open-Meteo"
// 둘 다 안 되면 그 점은 null — 경사 계산은 null 이 많으면 그 경로를 건너뛰어요 (길찾기는 그대로 돼요)
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

const DEM_DIR = process.env.ELEVATION_DEM_DIR || path.join(__dirname, '..', 'data', 'dem');
const API_URL = 'https://api.open-meteo.com/v1/elevation';
const API_BATCH = 100; // Open-Meteo 한 번에 받는 점 수
const API_TIMEOUT_MS = 3000;
const API_COOLDOWN_MS = 5 * 60 * 1000; // 한 번 실패하면 5분 동안은 안 불러요 (길찾기가 매번 기다리지 않게)
const API_PARALLEL = 4;
const CACHE_MAX = 40000; // 같은 길을 다시 찾으면(재탐색 · 경로 비교) API 를 다시 부르지 않게 (메모리에만, 서버를 끄면 사라져요)

/* ---------- 1) 고도 격자 파일 ---------- */
let grids = null;
function loadGrids() {
  if (grids) return grids;
  grids = [];
  let files = [];
  try {
    files = fs.readdirSync(DEM_DIR).filter((f) => f.endsWith('.json'));
  } catch {
    return grids; // 폴더가 없으면 API 만 써요
  }
  for (const f of files) {
    try {
      const head = JSON.parse(fs.readFileSync(path.join(DEM_DIR, f), 'utf8'));
      const buf = zlib.gunzipSync(fs.readFileSync(path.join(DEM_DIR, head.file)));
      const data = new Int16Array(buf.buffer, buf.byteOffset, buf.byteLength / 2);
      if (data.length !== head.cols * head.rows) throw new Error(`칸 수가 안 맞아요 (${data.length} ≠ ${head.cols}×${head.rows})`);
      grids.push({ ...head, data });
    } catch (err) {
      console.warn(`[고도] ${f} 를 읽지 못했어요 — ${err.message}`);
    }
  }
  return grids;
}

/** 격자에서 높이 (네 칸 사이를 이어서). 범위 밖이거나 빈 칸이면 null */
function fromGrid(g, x, y) {
  if (x < g.west || x > g.east || y < g.south || y > g.north) return null;
  const fx = ((x - g.west) / (g.east - g.west)) * (g.cols - 1);
  const fy = ((g.north - y) / (g.north - g.south)) * (g.rows - 1);
  const c0 = Math.min(g.cols - 2, Math.floor(fx));
  const r0 = Math.min(g.rows - 2, Math.floor(fy));
  const tx = fx - c0;
  const ty = fy - r0;
  const at = (r, c) => g.data[r * g.cols + c];
  const v = [at(r0, c0), at(r0, c0 + 1), at(r0 + 1, c0), at(r0 + 1, c0 + 1)];
  if (v.some((n) => n === g.nodata)) return null;
  const top = v[0] * (1 - tx) + v[1] * tx;
  const bottom = v[2] * (1 - tx) + v[3] * tx;
  return (top * (1 - ty) + bottom * ty) * g.scale;
}

function gridElevation(x, y) {
  for (const g of loadGrids()) {
    const e = fromGrid(g, x, y);
    if (e !== null) return e;
  }
  return null;
}

/* ---------- 2) Open-Meteo ---------- */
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
 * 점들의 높이 [m | null, ...] 와 어디서 받았는지
 * @param {[number, number][]} points [[경도, 위도], ...]
 */
async function elevationsAt(points) {
  const out = points.map(([x, y]) => gridElevation(x, y));
  const fromFile = out.filter((e) => e !== null).length;
  const missing = [];
  out.forEach((e, i) => {
    if (e === null) missing.push(i);
  });
  let fromApi = 0;
  if (missing.length && !apiOff && Date.now() >= pausedUntil) {
    const got = await apiElevations(missing.map((i) => keyOf(points[i][0], points[i][1])));
    missing.forEach((idx, j) => {
      if (got[j] !== null) {
        out[idx] = got[j];
        fromApi += 1;
      }
    });
  }
  const source = fromFile && fromApi ? 'dem+open-meteo' : fromFile ? 'dem' : fromApi ? 'open-meteo' : null;
  return { elevations: out, source };
}

/** 서버 켤 때 한 번: 고도를 어디서 받는지 알려 줘요 */
function describeElevation() {
  const g = loadGrids();
  const parts = g.map((x) => `${x.name || '격자'} ${x.resolutionM ? `${x.resolutionM}m` : ''}`.trim());
  if (!apiOff) parts.push('그 밖은 Open-Meteo(90m)');
  return parts.length ? parts.join(' + ') : '꺼짐 (ELEVATION_API=off, 고도 격자 없음)';
}

module.exports = {
  elevationsAt,
  describeElevation,
  // 테스트용
  _cache: cache,
  _resume: () => (pausedUntil = 0),
};
