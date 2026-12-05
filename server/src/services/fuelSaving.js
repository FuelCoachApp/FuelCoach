// 주행 1번의 연료·절감 금액·에코 점수 계산 (추정값이에요)
//
// 생각하는 방식
//   1) 보통 운전했을 때 연료(baselineL) = 거리(km) ÷ (공인연비 × 실제 도로 보정 0.85)
//   2) 절감률 = 코칭을 따른 만큼 +, 급가속·급제동·공회전만큼 −  (0 ~ 15% 사이)
//   3) 절감 연료(savedL) = baselineL × 절감률,  실제 쓴 연료(estimatedL) = baselineL − savedL
//   4) 절감 금액(savedWon) = savedL × 기준 유가
//   5) 에코 점수 = 100점에서 급가속·급제동·따르지 않은 코칭·공회전만큼 빼요
//
// 숫자를 바꾸고 싶으면 아래 상수만 고치면 돼요. (팀에서 정해서 바꿔도 돼요)
const FuelPrice = require('../models/FuelPrice');

const MIN_TRIP_M = 300; // 이만큼(m)은 움직여야 주행으로 쳐요 (앱: client/src/lib/trips.ts 와 같은 값)
const REAL_WORLD_FACTOR = 0.85; // 실제 도로 연비 = 공인연비 × 0.85
const DEFAULT_KML = { GASOLINE: 12, DIESEL: 14, LPG: 9, HYBRID: 17 }; // 차 정보가 없을 때 쓰는 연비(km/L)
// 유가 정보(DB 오피넷 값)가 없을 때 쓰는 값(원/L) — 오피넷 전국 평균 2026-12-04 기준
//   (휘발유 1852.92 · 경유 1840.54 · LPG 1178.10). 화면 기본값(client/src/lib/fuelPrice.ts)도 같이 바꿔요
const DEFAULT_PRICE = { GASOLINE: 1853, DIESEL: 1841, LPG: 1178 };

const RATE_PER_FOLLOWED = 0.03; // 코칭을 1번 따르면 +3%
const RATE_PER_HARD = 0.02; // 급가속·급제동 1번 −2%
const RATE_PER_IDLE_MIN = 0.01; // 공회전 1분 −1%
const MAX_SAVE_RATE = 0.15; // 절감률은 최대 15%

const SCORE_PER_HARD = 5; // 급가속·급제동 1번 −5점
const SCORE_PER_MISSED = 2; // 따르지 않은 코칭 1번 −2점
const SCORE_PER_IDLE_MIN = 1; // 공회전 1분 −1점

const round = (n, digits) => Math.round(n * 10 ** digits) / 10 ** digits;
const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));

/** 하이브리드는 휘발유 값으로 계산해요 */
const priceFuel = (fuel) => (fuel === 'DIESEL' || fuel === 'LPG' ? fuel : 'GASOLINE');

/**
 * 기준 유가(원/L) 정하기
 *   1순위: 사용자가 '연비 계산'에서 직접 정한 값 (User.fuelPriceWon)
 *   2순위: DB에 저장된 최근 전국 평균 유가 (fuel_prices)
 *   3순위: 기본값 (휘발유 1,700원)
 */
async function pickPricePerL(user, fuel) {
  if (user && Number.isFinite(user.fuelPriceWon) && user.fuelPriceWon > 0) return user.fuelPriceWon;
  const f = priceFuel(fuel);
  try {
    const latest = await FuelPrice.findOne({ fuel: f, area: '전국' }).sort({ date: -1 }).lean();
    if (latest && latest.avgWon > 0) return latest.avgWon;
  } catch {
    /* 유가 표를 못 읽어도 기본값으로 계산해요 */
  }
  return DEFAULT_PRICE[f];
}

/**
 * 주행 1번 계산
 * @param {object} measured  { distanceM, durationS, idleS?, hardAccel?, hardBrake? }
 * @param {Array}  events    코칭 이벤트 [{ followed }]
 * @param {object} vehicle   { fuel, officialKmL } (없어도 돼요)
 * @param {number} pricePerL 기준 유가
 */
function calcTrip(measured, events, vehicle, pricePerL) {
  const fuel = vehicle?.fuel || 'GASOLINE';
  const officialKmL = vehicle?.officialKmL > 0 ? vehicle.officialKmL : DEFAULT_KML[fuel] || DEFAULT_KML.GASOLINE;
  const km = (measured.distanceM || 0) / 1000;

  const followed = events.filter((e) => e.followed === true).length;
  const missed = events.filter((e) => e.followed === false).length;
  const hard = (measured.hardAccel || 0) + (measured.hardBrake || 0);
  const idleMin = (measured.idleS || 0) / 60;

  const baselineL = km / (officialKmL * REAL_WORLD_FACTOR);
  const saveRate = clamp(
    followed * RATE_PER_FOLLOWED - hard * RATE_PER_HARD - idleMin * RATE_PER_IDLE_MIN,
    0,
    MAX_SAVE_RATE,
  );
  const savedL = baselineL * saveRate;
  const estimatedL = baselineL - savedL;
  const ecoScore = Math.round(
    clamp(100 - hard * SCORE_PER_HARD - missed * SCORE_PER_MISSED - idleMin * SCORE_PER_IDLE_MIN, 0, 100),
  );

  return {
    fuel: {
      baselineL: round(baselineL, 3),
      estimatedL: round(estimatedL, 3),
      savedL: round(savedL, 3),
      pricePerL,
      savedWon: Math.round(savedL * pricePerL),
    },
    ecoScore,
    saveRate: round(saveRate, 3),
    coachingFollowed: followed,
    coachingTotal: events.length,
  };
}

module.exports = { MIN_TRIP_M, REAL_WORLD_FACTOR, calcTrip, pickPricePerL, DEFAULT_KML, DEFAULT_PRICE };
