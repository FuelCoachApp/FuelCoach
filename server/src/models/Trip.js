// trips: 주행 기록
// 거리·시간은 카카오 예상값이 아니라 앱이 GPS로 직접 잰 값을 저장해요.
// GPS 전체 궤적은 저장하지 않고 요약값만 남겨요.
const { Schema, model } = require('mongoose');
const { COACH_TYPES, PRIORITIES, AVOIDS } = require('./common');

const coachingEventSchema = new Schema(
  {
    pointId: { type: Schema.Types.ObjectId, ref: 'CoachingPoint' },
    type: { type: String, enum: COACH_TYPES, required: true },
    at: { type: Date, required: true },
    alertKmh: Number, // 안내할 때 속도
    passKmh: Number, // 지점을 지날 때 속도
    limitKmh: Number, // 제한속도
    followed: Boolean, // 코칭대로 감속했는지
    maxDecelKmhS: Number, // 알림부터 지날 때까지 가장 세게 줄인 정도 (초당 km/h, 2초 넘게 잰 값)
    braked: Boolean, // 초당 8km/h 넘게 줄였으면 브레이크로 줄인 것 (탄력주행이 아니라서 followed 는 false)
  },
  { _id: false },
);

const tripSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    vehicleId: { type: Schema.Types.ObjectId, ref: 'Vehicle' },
    startedAt: { type: Date, required: true },
    endedAt: Date,
    month: { type: String, match: /^\d{4}-\d{2}$/ }, // "2026-11" 월별·달력 집계용 (한국 시간 기준)
    originLabel: String,
    destLabel: String,
    options: {
      priority: { type: String, enum: PRIORITIES },
      avoid: [{ type: String, enum: AVOIDS }],
    },
    measured: {
      distanceM: { type: Number, min: 0 },
      durationS: { type: Number, min: 0 },
      avgKmh: Number,
      maxKmh: Number,
      idleS: Number,
      hardAccel: Number,
      hardBrake: Number,
      sharpTurn: Number, // 급회전 횟수 (커브 · 교차로를 너무 빠르게 돈 횟수 — 기록만, 절감 계산에는 안 넣어요)
    },
    fuel: {
      baselineL: Number, // 코칭 없이 달렸다고 가정한 연료량
      estimatedL: Number, // 실제 운전으로 추정한 연료량
      savedL: Number,
      pricePerL: Number, // 그날 유가 (fuel_prices)
      savedWon: Number,
    },
    coachingEvents: [coachingEventSchema],
    // 옛 기록의 주행별 점수 (지금은 안 써요 — 에코 점수는 '내 점수'로 기록들에서 계산해요: services/fuelSaving.js ecoScoreOf)
    ecoScore: { type: Number, min: 0, max: 100 },
    // 앱이 주행마다 만든 고유값 — 같은 주행을 여러 번 보내도(앱 닫을 때 · 다시 켤 때 · 주행 종료) 기록이 하나만 생겨요
    clientKey: String,
  },
  { timestamps: true, collection: 'trips' },
);

/** 한국 시간 기준 달 "2026-12" */
function monthOf(startedAt) {
  return new Date(new Date(startedAt).getTime() + 9 * 60 * 60 * 1000).toISOString().slice(0, 7);
}

// month를 비워 두면 startedAt으로 자동 계산 (UTC가 아니라 한국 시간 기준)
//   ※ findOneAndUpdate 는 이 훅을 안 거쳐요 → 그때는 routes/trips.js 에서 monthOf 로 직접 넣어요
tripSchema.pre('validate', function setMonth() {
  if (!this.month && this.startedAt) this.month = monthOf(this.startedAt);
});

tripSchema.index({ userId: 1, startedAt: -1 });
tripSchema.index({ userId: 1, month: 1 });
tripSchema.index({ userId: 1, clientKey: 1 }, { unique: true, partialFilterExpression: { clientKey: { $type: 'string' } } });

module.exports = model('Trip', tripSchema);
module.exports.monthOf = monthOf;
