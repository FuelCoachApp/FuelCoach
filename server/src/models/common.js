// 여러 모델에서 같이 쓰는 값과 스키마
const { Schema } = require('mongoose');

// 코칭 지점 종류
// CAMERA ~ SCHOOL_ZONE: 공공데이터 지점 (CURVE 는 서버가 경로 모양으로도 찾아요)
// TURN ~ CONGESTION: 앱이 경로(길안내 · 교통 정보)에서 만든 감속 지점 (주행 기록의 코칭 결과에 남아요)
// UPHILL · DOWNHILL: 오르막 · 내리막 — 서버가 경로 고도로 찾고, 도로안전표지(오르막 · 내리막 표지)도 넣을 수 있어요
// LIMIT: 제한속도가 낮아지는 곳 — 앱이 차로 타일(표준노드링크 제한속도)로 찾아요 (주행 기록의 코칭 결과에 남아요)
// CRUISE: 막힘 없는 길 시작 — '일정한 속도로 가세요' (서버가 카카오 교통 정보로 찾아요)
const COACH_TYPES = ['CAMERA', 'BUMP', 'DROWSY_REST', 'CURVE', 'SIGNAL', 'SCHOOL_ZONE', 'TURN', 'UTURN', 'ROTARY', 'RAMP', 'TOLL', 'ARRIVE', 'CONGESTION', 'UPHILL', 'DOWNHILL', 'CRUISE', 'LIMIT'];

// 차량 연료 (HYBRID는 카카오 길찾기에 GASOLINE으로 보내요)
const FUELS = ['GASOLINE', 'DIESEL', 'LPG', 'HYBRID'];

// 카카오 길찾기 옵션
const PRIORITIES = ['RECOMMEND', 'TIME', 'DISTANCE'];
const AVOIDS = ['ferries', 'toll', 'motorway', 'schoolzone', 'uturn'];

// GeoJSON 점: coordinates는 [경도, 위도] 순서예요. (위도·경도 순서 아님!)
const pointSchema = new Schema(
  {
    type: { type: String, enum: ['Point'], default: 'Point', required: true },
    coordinates: {
      type: [Number],
      required: true,
      validate: {
        validator: (v) => v.length === 2 && v[0] >= 124 && v[0] <= 132 && v[1] >= 33 && v[1] <= 39,
        message: '좌표는 [경도, 위도] 순서의 국내 좌표여야 해요.',
      },
    },
  },
  { _id: false },
);

module.exports = { COACH_TYPES, FUELS, PRIORITIES, AVOIDS, pointSchema };
