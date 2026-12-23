// 경로 위에 있는 코칭 지점 찾기
// 1) 경로를 1.5km 토막으로 나눠 토막마다 감싸는 작은 사각형 안의 지점을 DB에서 가져오고
//    (경로 전체를 감싸는 큰 사각형 하나로 찾으면, 전국 표지가 들어간 뒤 서울→부산 같은 긴 경로에서 수만 개를 가져와요)
// 2) 그중 경로선에서 20m 안팎(종류마다 다름)에 있는 것만 남겨서
// 3) 출발지에서 가까운 순서로 정렬해요.
const mongoose = require('mongoose');
const { lineString, point } = require('@turf/helpers');
const { nearestPointOnLine } = require('@turf/nearest-point-on-line');
const CoachingPoint = require('../models/CoachingPoint');

const MAX_OFFSET_M = 20;
// 지점 종류별 허용 경로 이격 거리(m) — 옆 골목·이면도로 방지턱·신호등 오탐을 줄이기 위해 좁게 잡아요
const OFFSET_BY_TYPE = {
  BUMP: 14,
  SIGNAL: 14,
  SCHOOL_ZONE: 22,
  CURVE: 24,
  DROWSY_REST: 25,
};
const BOX_PAD_DEG = 0.0005; // 약 50m
const PART_M = 1500; // 경로 토막 길이

const EARTH_R = 6371008.8; // turf 와 같은 지구 반지름 (토막 시작 거리를 turf 거리와 맞추려고)
const rad = (d) => (d * Math.PI) / 180;
function distM([x1, y1], [x2, y2]) {
  const a = Math.sin(rad(y2 - y1) / 2) ** 2 + Math.cos(rad(y1)) * Math.cos(rad(y2)) * Math.sin(rad(x2 - x1) / 2) ** 2;
  return 2 * EARTH_R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function boxOf(coords) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const [x, y] of coords) {
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  }
  return { minX: minX - BOX_PAD_DEG, minY: minY - BOX_PAD_DEG, maxX: maxX + BOX_PAD_DEG, maxY: maxY + BOX_PAD_DEG };
}

function polygonOf({ minX, minY, maxX, maxY }) {
  return {
    type: 'Polygon',
    coordinates: [[[minX, minY], [maxX, minY], [maxX, maxY], [minX, maxY], [minX, minY]]],
  };
}

/** 경로 전체를 감싸는 사각형 (50m 여유) */
function boundingBox(path) {
  return polygonOf(boxOf(path));
}

/** 경로를 PART_M 토막으로: { line(turf), startM(출발지에서 토막 시작까지), box } */
function splitPath(path) {
  const parts = [];
  let i0 = 0;
  let startM = 0;
  let runM = 0;
  let cumM = 0;
  for (let i = 1; i < path.length; i++) {
    const d = distM(path[i - 1], path[i]);
    cumM += d;
    runM += d;
    if (runM >= PART_M || i === path.length - 1) {
      const coords = path.slice(i0, i + 1);
      parts.push({ line: lineString(coords), startM, box: boxOf(coords) });
      i0 = i;
      startM = cumM;
      runM = 0;
    }
  }
  return parts;
}

/** DB에서 가져온 후보 중 경로선 가까이에 있는 것만 (출발지에서 가까운 순) */
function matchToPath(parts, candidates, maxOffsetM = MAX_OFFSET_M) {
  const found = [];
  const seen = new Set();
  for (const c of candidates) {
    const key = String(c._id);
    if (seen.has(key)) continue;
    seen.add(key);
    const [x, y] = c.location.coordinates;
    // 이 지점이 들어가는 토막들 중 경로선에 가장 가까운 곳 (경로가 같은 곳을 두 번 지나도 전체에서 가장 가까운 곳이에요)
    let best = null;
    for (const p of parts) {
      const b = p.box;
      if (x < b.minX || x > b.maxX || y < b.minY || y > b.maxY) continue;
      const near = nearestPointOnLine(p.line, point([x, y]), { units: 'meters' });
      if (!best || near.properties.pointDistance < best.offsetM) {
        best = { offsetM: near.properties.pointDistance, alongM: p.startM + near.properties.totalDistance };
      }
    }
    if (!best) continue;
    const typeLimit = OFFSET_BY_TYPE[c.type] ?? maxOffsetM;
    if (best.offsetM <= Math.min(maxOffsetM, typeLimit)) {
      found.push({
        id: c._id,
        type: c.type,
        x,
        y,
        alongM: Math.round(best.alongM), // 출발지에서 경로를 따라간 거리
        offsetM: Math.round(best.offsetM * 10) / 10, // 경로선에서 떨어진 거리
        attrs: c.attrs,
      });
    }
  }
  return found.sort((a, b) => a.alongM - b.alongM);
}

async function findCoachingPoints(path, { maxOffsetM = MAX_OFFSET_M } = {}) {
  // DB가 안 붙어 있으면 코칭 지점 없이 길찾기만 돌려줘요.
  if (mongoose.connection.readyState !== 1 || !path || path.length < 2) return [];

  const parts = splitPath(path);
  const within = (p) => ({ location: { $geoWithin: { $geometry: polygonOf(p.box) } } });
  const candidates = await CoachingPoint.find(parts.length === 1 ? within(parts[0]) : { $or: parts.map(within) }).lean();
  return matchToPath(parts, candidates, maxOffsetM);
}

module.exports = { findCoachingPoints, boundingBox, splitPath, matchToPath };
