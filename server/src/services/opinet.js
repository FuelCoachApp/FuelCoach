// 오피넷 전국 평균 유가를 받아서 DB(fuel_prices)에 저장해요.
//   서버가 켜질 때 한 번, 그 뒤로 6시간마다 받아요 (오피넷은 하루에도 몇 번 값을 바꿔요).
//   같은 날짜 값은 덮어써서 하루에 연료마다 한 줄만 남아요.
//   OPINET_KEY 가 없으면 아무것도 안 하고, 화면 · 절감 계산은 기본값(fuelSaving.js DEFAULT_PRICE)을 써요.
//
// API: https://www.opinet.co.kr/api/avgAllPrice.do?out=json&certkey=키  (전국 주유소 평균가격, 현재)
//   응답 RESULT.OIL[] = { TRADE_DT: '20261204', PRODCD: 'B027', PRODNM, PRICE: '1852.92', DIFF }
// 출처 표시: 유가 정보는 한국석유공사 오피넷 자료예요.
const mongoose = require('mongoose');
const config = require('../config');
const FuelPrice = require('../models/FuelPrice');

const URL = 'https://www.opinet.co.kr/api/avgAllPrice.do';
const EVERY_MS = 6 * 60 * 60 * 1000;
// 오피넷 제품 코드 → 우리 연료 이름 (B034 고급휘발유 · C004 실내등유는 안 써요)
const PRODUCT = { B027: 'GASOLINE', D047: 'DIESEL', K015: 'LPG' };

/** 오피넷에서 전국 평균을 받아요 → [{ date: '2026-12-04', fuel, avgWon }] */
async function fetchNationalAverage(key = config.opinetKey) {
  const params = new URLSearchParams({ out: 'json', certkey: key });
  const res = await fetch(`${URL}?${params}`, { signal: AbortSignal.timeout(10_000) });
  if (!res.ok) throw new Error(`오피넷 응답 오류 (HTTP ${res.status})`);
  const body = await res.json().catch(() => null);
  const oil = body?.RESULT?.OIL;
  const list = Array.isArray(oil) ? oil : oil ? [oil] : [];
  const out = [];
  for (const o of list) {
    const fuel = PRODUCT[o.PRODCD];
    const won = Number(o.PRICE);
    const d = String(o.TRADE_DT || '');
    if (!fuel || !Number.isFinite(won) || won <= 0 || !/^\d{8}$/.test(d)) continue;
    out.push({ date: `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}`, fuel, avgWon: Math.round(won) });
  }
  if (!out.length) throw new Error('오피넷 응답에 휘발유 · 경유 · LPG 값이 없어요 (키가 맞는지 확인해 주세요)');
  return out;
}

/** 받아서 DB에 저장 (같은 날짜 · 연료면 덮어써요) */
async function syncFuelPrices() {
  const rows = await fetchNationalAverage();
  await Promise.all(
    rows.map((r) =>
      FuelPrice.updateOne({ date: r.date, area: '전국', fuel: r.fuel }, { $set: { avgWon: r.avgWon } }, { upsert: true }),
    ),
  );
  return rows;
}

/** 서버 시작 때 부르면 지금 한 번 + 6시간마다 받아요 */
function startFuelPriceSync() {
  if (!config.opinetKey) {
    console.log('[유가] OPINET_KEY 가 없어서 오피넷 자동 갱신은 꺼져 있어요 (기본 유가를 써요)');
    return;
  }
  const run = () => {
    if (mongoose.connection.readyState !== 1) return console.warn('[유가] DB 연결이 없어서 오피넷 유가를 저장하지 못했어요');
    syncFuelPrices()
      .then((rows) => console.log(`[유가] 오피넷 전국 평균 ${rows[0].date}: ${rows.map((r) => `${r.fuel} ${r.avgWon}원`).join(' · ')}`))
      .catch((err) => console.warn(`[유가] 오피넷 유가 받기 실패 — ${err.message}`));
  };
  run();
  setInterval(run, EVERY_MS).unref();
}

module.exports = { fetchNationalAverage, syncFuelPrices, startFuelPriceSync };
