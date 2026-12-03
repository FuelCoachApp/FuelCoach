// vehicles: 차량 (한 사람이 여러 대 등록 가능)
const { Schema, model } = require('mongoose');
const { FUELS } = require('./common');

const vehicleSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    nickname: { type: String, trim: true, maxlength: 20 },
    // 화면에서 고른 값. car_models(공공데이터)에서 골랐으면 carModelId가 있고, maker·model은 그 이름을 복사해 둬요
    vehicleType: { type: String, enum: ['sedan', 'suv', 'compact', 'van'], default: 'sedan' },
    maker: { type: String, trim: true, maxlength: 40 },
    model: { type: String, trim: true, maxlength: 100 },
    modelLabel: { type: String, trim: true, maxlength: 100 },
    hybridFuel: { type: String, enum: ['gasoline', 'diesel', 'lpg', null], default: null },
    tollClass: { type: String, trim: true, maxlength: 30 },
    carModelId: { type: Schema.Types.ObjectId, ref: 'CarModel' },
    modelYear: { type: Number, min: 1990, max: 2100 }, // car_models에서 고른 모델의 출시년도
    fuel: { type: String, enum: FUELS, required: true },
    // 등록할 때 car_models의 공인연비를 복사해 둬요. 마스터가 바뀌어도 지난 기록 계산이 안 바뀌게.
    officialKmL: { type: Number, min: 0 },
    kakaoCarType: { type: Number, min: 1, max: 7, default: 1 }, // 카카오 car_type (1 승용·16인승 이하 승합, 6 경차) — 화면에는 차종에서 다시 계산해서 보내요
    hipass: { type: Boolean, default: false },
    isDefault: { type: Boolean, default: false },
  },
  { timestamps: true, collection: 'vehicles' },
);

module.exports = model('Vehicle', vehicleSchema);
