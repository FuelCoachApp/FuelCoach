// email_verifications: 이메일 인증번호 (회원가입·아이디 찾기·비밀번호 찾기, 잠깐만 보관)
// 인증번호 원문은 저장하지 않고 해시만 저장해요. 만료되면 MongoDB가 알아서 지워요 (TTL 인덱스).
const { Schema, model } = require('mongoose');

const emailVerificationSchema = new Schema(
  {
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    // 어디에 쓰려고 받은 인증번호인지: signup 회원가입, find-id 아이디 찾기, reset-pw 비밀번호 찾기
    purpose: { type: String, enum: ['signup', 'find-id', 'reset-pw'], default: 'signup' },
    codeHash: { type: String, required: true },
    sentAt: { type: Date, required: true },
    expiresAt: { type: Date, required: true },
    attempts: { type: Number, default: 0 }, // 틀린 횟수
    verifiedAt: { type: Date, default: null }, // '확인' 버튼으로 인증을 마친 시각 (이후 30분 안에 가입)
  },
  { collection: 'email_verifications' },
);

emailVerificationSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

module.exports = model('EmailVerification', emailVerificationSchema);
