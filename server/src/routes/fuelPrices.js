// 유가 API
//   GET /api/fuel-prices/latest   연료별 최근 전국 평균 (DB에 오피넷 값이 없으면 기본값)
//   나의 정보 > 연비 계산에서 '전국 평균(자동)' 값을 보여줄 때 써요. 직접 정한 값은 PATCH /api/auth/me { fuelPriceWon }
const router = require('express').Router();
const mongoose = require('mongoose');
const FuelPrice = require('../models/FuelPrice');
// 절감 금액 계산(services/fuelSaving.js)과 같은 기본값을 써요
const { DEFAULT_PRICE: DEFAULT } = require('../services/fuelSaving');

router.get('/latest', async (req, res) => {
  const out = {};
  for (const fuel of Object.keys(DEFAULT)) {
    let row = null;
    if (mongoose.connection.readyState === 1) {
      row = await FuelPrice.findOne({ fuel, area: '전국' }).sort({ date: -1 }).lean().catch(() => null);
    }
    out[fuel] = row ? { won: row.avgWon, date: row.date, source: 'opinet' } : { won: DEFAULT[fuel], date: null, source: 'default' };
  }
  res.json({ prices: out });
});

module.exports = router;
