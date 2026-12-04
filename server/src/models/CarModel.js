// car_models: 에너지공단 자동차 표시연비 (마스터 데이터)
// 채우는 방법: data/load_car_models.py (수송통합운영시스템 엑셀 또는 공공데이터포털 CSV → 이 컬렉션). 서버는 읽기만 해요.
const { Schema, model } = require('mongoose');
const { FUELS } = require('./common');

const carModelSchema = new Schema(
  {
    maker: { type: String, required: true, trim: true }, // 화면에 보여 줄 짧은 이름 (예: '현대 · 제네시스')
    makerRaw: String, // CSV 원래 회사 이름 (예: '현대자동차㈜')
    model: { type: String, required: true, trim: true }, // 모델명 그대로 (예: '쏘렌토 2.2디젤 4WD 7인 20인치타이어')
    family: String, // 차 이름 (예: '쏘렌토', '3시리즈', 'E-클래스')
    trim: String, // 읽기 쉬운 세부 (예: '2.2 디젤 · 4WD · 7인승 · 20인치')
    label: String, // 짧은 이름 (예: '쏘렌토 2.2 디젤')
    year: Number, // 출시년도 (CSV는 모델명에 24MY 등이 있을 때만)
    displacementCc: Number,
    transmission: String,
    fuel: { type: String, enum: FUELS },
    hybridFuel: { type: String, enum: ['gasoline', 'diesel', 'lpg', null], default: null },
    fuelGuessed: Boolean, // 모델명에 연료 표시가 없어 휘발유로 본 것 → 화면에서 연료를 자동으로 고르지 않아요
    vehicleType: { type: String, enum: ['sedan', 'suv', 'compact', 'van', null], default: null },
    carClass: String, // CSV '차종' (승용차·승합차·화물차)
    bodyType: String, // CSV '유형' (일반형·다목적형 등)
    combinedKmL: { type: Number, required: true }, // 복합 연비
    cityKmL: Number,
    highwayKmL: Number,
    grade: { type: Number, min: 1, max: 5 }, // 연비 등급 (1~5등급일 때만)
    gradeLabel: String, // CSV '등급' 그대로 (예: '3등급', 'PHEV', '경형')
    // 공차중량 (kg) — 계산용으로만 저장해요. 앱 화면에는 보여 주지 않아요 (/api/car-models 응답에 넣지 않음)
    weightKg: Number, // 트림에 따라 다르면 가벼운 쪽
    weightMaxKg: Number, // 트림에 따라 다르면 무거운 쪽 (같으면 비워요)
    source: {
      dataset: String, // kea_min24 · 15083023 (에너지공단) / discontinued_official (단종 국산차, data/discontinued_cars.csv)
      sourceId: String,
      fetchedAt: Date,
      url: String, // 단종 모델만: 정부 신고 연비를 인용한 출처
      basis: String, // 단종 모델만: '신연비' 또는 '구연비'(2012년 이전 측정 방식)
      note: String, // 단종 모델만: 기준 휠 등 메모
      weightUrl: String, // 단종 모델만: 공차중량 출처
    },
  },
  { timestamps: true, collection: 'car_models' },
);

carModelSchema.index({ maker: 1, family: 1, year: 1 });

module.exports = model('CarModel', carModelSchema);
