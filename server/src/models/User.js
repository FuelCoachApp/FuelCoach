// users: 회원
const { Schema, model } = require('mongoose');
const { COACH_TYPES } = require('./common');

const userSchema = new Schema(
  {
    loginId: {
      type: String,
      required: true,
      unique: true,
      trim: true,
      minlength: 8,
      maxlength: 20,
      match: [/^[A-Za-z0-9_]+$/, '아이디는 영문, 숫자, _만 쓸 수 있어요.'],
    },
    // 팀원 계정은 이메일 없이 만들 수 있어요. 있으면 겹치면 안 돼요 (sparse: 없는 사람끼리는 안 겹침).
    email: { type: String, unique: true, sparse: true, trim: true, lowercase: true },
    emailVerified: { type: Boolean, default: false },
    // 비밀번호 원문은 절대 저장하지 않고 bcrypt 해시만 저장해요. 조회할 때 기본으로 빠져요.
    passwordHash: { type: String, required: true, select: false },
    // 닉네임은 겹치면 안 돼요 (회원가입 '중복 확인')
    nickname: { type: String, trim: true, minlength: 2, maxlength: 20, unique: true, sparse: true },
    lastLoginAt: Date,
        // 절감 금액 계산에 쓰는 기준 유가(원/L). 비어 있으면 기본값(전국 평균 또는 1,700원)을 써요.
    fuelPriceWon: { type: Number, min: 500, max: 5000, default: null },
    settings: {
      voiceOn: { type: Boolean, default: true },
      volume: { type: Number, min: 0, max: 100, default: 80 },
      coachTypes: { type: [{ type: String, enum: COACH_TYPES }], default: () => [...COACH_TYPES] },
    },
    agreements: {
      terms: { type: Boolean, default: false }, // 서비스 이용약관
      privacy: { type: Boolean, default: false }, // 개인정보 수집·이용
      location: { type: Boolean, default: false }, // 위치정보 이용약관
      marketing: { type: Boolean, default: false },
      agreedAt: Date,
    },
  },
  { timestamps: true, collection: 'users' },
);

module.exports = model('User', userSchema);
