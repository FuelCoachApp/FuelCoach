// feedbacks: 건의사항 (나의 정보 → 건의하기)
// 사용자는 자기가 보낸 것만 볼 수 있어요. 전체 목록 · 답변은 나중에 관리자 화면에서만 다룰 예정이에요.
//   status · adminReply · repliedAt 은 관리자 기능용으로 미리 만들어 둔 칸이에요 (지금은 서버가 기본값만 넣어요).
const { Schema, model } = require('mongoose');

const FEEDBACK_CATEGORIES = ['BUG', 'IDEA', 'DATA', 'ETC'];
const FEEDBACK_STATUSES = ['NEW', 'READ', 'DONE'];

const feedbackSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    category: { type: String, enum: FEEDBACK_CATEGORIES, required: true },
    content: { type: String, required: true, trim: true, maxlength: 1000 },
    // 오류 신고를 볼 때 도움이 되게 어떤 기기 · 브라우저에서 보냈는지 같이 저장해요
    userAgent: { type: String, trim: true, maxlength: 300 },
    status: { type: String, enum: FEEDBACK_STATUSES, default: 'NEW' },
    adminReply: { type: String, trim: true, maxlength: 1000 },
    repliedAt: Date,
  },
  { timestamps: true, collection: 'feedbacks' },
);

feedbackSchema.index({ userId: 1, createdAt: -1 });
feedbackSchema.index({ status: 1, createdAt: -1 }); // 관리자 화면: 새 건의부터

module.exports = model('Feedback', feedbackSchema);
module.exports.FEEDBACK_CATEGORIES = FEEDBACK_CATEGORIES;
module.exports.FEEDBACK_STATUSES = FEEDBACK_STATUSES;
