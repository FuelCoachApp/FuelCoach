// 건의사항 API (로그인 필요)
//   POST /api/feedback       건의 보내기
//   GET  /api/feedback/mine  내가 보낸 건의 목록 (내 것만)
// 다른 사람 건의를 보는 API 는 일부러 없어요. 관리자 화면을 만들 때 관리자 확인과 함께 따로 추가해요.
const router = require('express').Router();
const mongoose = require('mongoose');
const Feedback = require('../models/Feedback');
const { FEEDBACK_CATEGORIES } = require('../models/Feedback');
const { httpError } = require('../utils/httpError');

const MIN_LEN = 5;
const MAX_LEN = 1000;
const DAILY_LIMIT = 10; // 한 사람이 하루(24시간)에 보낼 수 있는 건의 수

function ensureDb() {
  if (mongoose.connection.readyState !== 1) {
    throw httpError(503, 'DB_UNAVAILABLE', '데이터베이스에 연결되지 않았어요.');
  }
}

function toClient(doc) {
  return {
    id: String(doc._id),
    category: doc.category,
    content: doc.content,
    status: doc.status,
    reply: doc.adminReply || null,
    repliedAt: doc.repliedAt || null,
    createdAt: doc.createdAt,
  };
}

router.post('/', async (req, res) => {
  ensureDb();
  const b = req.body || {};
  const category = String(b.category ?? '');
  if (!FEEDBACK_CATEGORIES.includes(category)) {
    throw httpError(400, 'BAD_CATEGORY', '건의 종류를 골라 주세요.', 'category');
  }
  const content = String(b.content ?? '').trim();
  if (content.length < MIN_LEN) throw httpError(400, 'TOO_SHORT', `내용을 ${MIN_LEN}자 이상 적어 주세요.`, 'content');
  if (content.length > MAX_LEN) throw httpError(400, 'TOO_LONG', `내용은 ${MAX_LEN}자까지 쓸 수 있어요.`, 'content');

  const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
  const recent = await Feedback.countDocuments({ userId: req.user.id, createdAt: { $gte: since } });
  if (recent >= DAILY_LIMIT) {
    throw httpError(429, 'TOO_MANY', '오늘은 건의를 많이 보내셨어요. 내일 다시 보내 주세요.');
  }

  const doc = await Feedback.create({
    userId: req.user.id,
    category,
    content,
    userAgent: String(req.get('user-agent') || '').slice(0, 300),
  });
  res.status(201).json({ feedback: toClient(doc) });
});

router.get('/mine', async (req, res) => {
  ensureDb();
  const docs = await Feedback.find({ userId: req.user.id }).sort({ createdAt: -1 }).limit(50);
  res.json({ feedbacks: docs.map(toClient) });
});

module.exports = router;
