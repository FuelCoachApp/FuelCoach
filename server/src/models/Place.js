// places: 즐겨찾기 장소 (집, 회사 등)
// 카카오 장소 검색 결과의 좌표·주소를 그대로 저장하면 안 돼요 (카카오 정책).
// 좌표는 현재 위치(gps), 지도에서 찍은 핀(pin), 행안부 주소 데이터(juso)에서 받아요.
// ⚠ 'search' = 장소 등록 화면에서 카카오 검색으로 고른 좌표 (동아리 시연용으로 임시 허용).
//    정식 출시 전에 도로명주소(juso) 검색으로 바꾸고, { coordSource: 'search' } 장소는 다시 받게 해요.
const { Schema, model } = require('mongoose');
const { pointSchema } = require('./common');

const placeSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    kind: { type: String, enum: ['HOME', 'WORK', 'CUSTOM'], default: 'CUSTOM' },
    label: { type: String, required: true, trim: true, maxlength: 20 }, // 사용자가 직접 입력한 이름
    addressText: { type: String, trim: true },
    location: { type: pointSchema, required: true },
    coordSource: { type: String, enum: ['gps', 'pin', 'juso', 'search'], required: true },
  },
  { timestamps: true, collection: 'places' },
);

module.exports = model('Place', placeSchema);
