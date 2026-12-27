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
    // 간편 로그인 출처 (local: 일반 아이디/비밀번호, kakao · naver · google: 소셜 로그인)
    provider: { type: String, enum: ['local', 'kakao', 'naver', 'google'], default: 'local' },
    providerId: { type: String, trim: true, default: undefined },
    // 나중에 연결한 간편 로그인 (앱 아이디로 가입한 계정에 카카오 · 네이버 · 구글을 이어 둔 것) — 그 계정으로 바로 로그인돼요
    socialLinks: {
      type: [
        {
          _id: false,
          provider: { type: String, enum: ['kakao', 'naver', 'google'], required: true },
          providerId: { type: String, trim: true, required: true },
          linkedAt: { type: Date, default: Date.now },
        },
      ],
      default: undefined,
    },
    // 비밀번호 원문은 절대 저장하지 않고 bcrypt 해시만 저장해요. 조회할 때 기본으로 빠져요.
    // 간편 로그인으로 만든 계정은 비밀번호가 없어요 (hasPassword: false).
    passwordHash: {
      type: String,
      required() {
        return !this.provider || this.provider === 'local';
      },
      select: false,
    },
    hasPassword: { type: Boolean, default: true },
    // 닉네임은 겹치면 안 돼요 (회원가입 '중복 확인')
    nickname: { type: String, trim: true, minlength: 2, maxlength: 20, unique: true, sparse: true },
    lastLoginAt: Date,
    // 사용 가이드(처음 가입 후 4장)를 본 때 — 끝까지 보거나 건너뛰면 저장해서 어느 기기에서든 다시 안 띄워요
    guideSeenAt: Date,
    // 관리자: 건의 · 신고 답변, 회원 목록 · 정지 (관리자 화면 /admin). node scripts/users.js admin <아이디> 로 정해요
    role: { type: String, enum: ['user', 'admin'], default: 'user' },
    // 정지된 계정은 로그인 · 앱 사용이 막혀요 (관리자 화면에서 정지 · 해제)
    suspended: { type: Boolean, default: false },
    suspendedAt: Date,
    suspendReason: { type: String, trim: true, maxlength: 200 },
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

// 같은 소셜 제공자 안에서 providerId 중복 방지 (일반 계정은 providerId 가 없어서 제외)
userSchema.index(
  { provider: 1, providerId: 1 },
  { unique: true, partialFilterExpression: { providerId: { $type: 'string' } } },
);

// 같은 간편 로그인 계정이 두 회원에 연결되지 않게
userSchema.index(
  { 'socialLinks.provider': 1, 'socialLinks.providerId': 1 },
  { unique: true, partialFilterExpression: { 'socialLinks.providerId': { $type: 'string' } } },
);

module.exports = model('User', userSchema);
