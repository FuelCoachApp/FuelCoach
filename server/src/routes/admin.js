// 관리자 API (로그인 + 관리자만 — app.js 에서 requireAdmin)
//   GET   /api/admin/summary                  새 신고 · 건의 수, 회원 수
//   GET   /api/admin/feedback?kind=&status=&page=   신고(오류 신고 · 정보 수정) · 건의(기능 제안 · 기타) 목록, 새것부터
//         kind: report(BUG · DATA) | suggestion(IDEA · ETC) | all,  status: NEW | READ | DONE | all
//   PATCH /api/admin/feedback/:id  { status?, reply? }   확인함 표시 · 답변 (답변을 쓰면 '답변 완료')
//   GET   /api/admin/users?q=&status=&page=   회원 목록 (아이디 · 닉네임 · 이메일로 찾기), status: active | suspended | all
//   PATCH /api/admin/users/:id  { suspended, reason? }   정지 · 해제 (관리자 계정 · 나 자신은 안 돼요)
// 관리자 지정은 화면에서 하지 않아요: node scripts/users.js admin <아이디> 또는 Render 환경 변수 ADMIN_LOGIN_IDS (아이디 · 이메일)
const router = require('express').Router();
const mongoose = require('mongoose');
const Feedback = require('../models/Feedback');
const { FEEDBACK_STATUSES } = require('../models/Feedback');
const User = require('../models/User');
const { httpError } = require('../utils/httpError');
const { isAdminUser, forgetAccount } = require('../middleware/auth');

const PAGE_SIZE = 20;
const REPORT_CATEGORIES = ['BUG', 'DATA'];
const SUGGESTION_CATEGORIES = ['IDEA', 'ETC'];

function ensureDb() {
  if (mongoose.connection.readyState !== 1) {
    throw httpError(503, 'DB_UNAVAILABLE', '데이터베이스에 연결되지 않았어요.');
  }
}

const pageOf = (q) => Math.max(1, Math.min(1000, parseInt(String(q ?? '1'), 10) || 1));
const isId = (v) => mongoose.isValidObjectId(v);
/** 검색어를 정규식 글자로 (점 · 괄호 같은 글자가 그대로 찾아지게) */
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function feedbackView(doc, user) {
  return {
    id: String(doc._id),
    category: doc.category,
    content: doc.content,
    status: doc.status,
    reply: doc.adminReply || null,
    repliedAt: doc.repliedAt || null,
    userAgent: doc.userAgent || '',
    createdAt: doc.createdAt,
    user: user ? { id: String(user._id), loginId: user.loginId, nickname: user.nickname || user.loginId, suspended: !!user.suspended } : null,
  };
}

function userView(u) {
  return {
    id: String(u._id),
    loginId: u.loginId,
    nickname: u.nickname || u.loginId,
    email: u.email || '',
    provider: u.provider || 'local',
    role: isAdminUser(u) ? 'admin' : 'user',
    suspended: !!u.suspended,
    suspendedAt: u.suspendedAt || null,
    suspendReason: u.suspendReason || '',
    createdAt: u.createdAt,
    lastLoginAt: u.lastLoginAt || null,
  };
}

/* ---------- 요약 (관리자 화면 위 숫자) ---------- */
router.get('/summary', async (_req, res) => {
  ensureDb();
  const [newReports, newSuggestions, users, suspended] = await Promise.all([
    Feedback.countDocuments({ status: 'NEW', category: { $in: REPORT_CATEGORIES } }),
    Feedback.countDocuments({ status: 'NEW', category: { $in: SUGGESTION_CATEGORIES } }),
    User.countDocuments({}),
    User.countDocuments({ suspended: true }),
  ]);
  res.json({ newReports, newSuggestions, users, suspended });
});

/* ---------- 신고 · 건의 ---------- */
router.get('/feedback', async (req, res) => {
  ensureDb();
  const kind = String(req.query.kind || 'all');
  const status = String(req.query.status || 'all');
  const filter = {};
  if (kind === 'report') filter.category = { $in: REPORT_CATEGORIES };
  else if (kind === 'suggestion') filter.category = { $in: SUGGESTION_CATEGORIES };
  if (FEEDBACK_STATUSES.includes(status)) filter.status = status;
  const page = pageOf(req.query.page);
  const [docs, total] = await Promise.all([
    Feedback.find(filter)
      .sort({ createdAt: -1 })
      .skip((page - 1) * PAGE_SIZE)
      .limit(PAGE_SIZE)
      .lean(),
    Feedback.countDocuments(filter),
  ]);
  const users = await User.find({ _id: { $in: [...new Set(docs.map((d) => String(d.userId)))] } })
    .select('loginId nickname suspended')
    .lean();
  const byId = new Map(users.map((u) => [String(u._id), u]));
  res.json({ items: docs.map((d) => feedbackView(d, byId.get(String(d.userId)))), total, page, pageSize: PAGE_SIZE });
});

router.patch('/feedback/:id', async (req, res) => {
  ensureDb();
  if (!isId(req.params.id)) throw httpError(404, 'NOT_FOUND', '없는 건의예요.');
  const b = req.body || {};
  const $set = {};
  const $unset = {};
  if (b.reply !== undefined) {
    const reply = String(b.reply ?? '').trim();
    if (reply.length > 1000) throw httpError(400, 'TOO_LONG', '답변은 1000자까지 쓸 수 있어요.', 'reply');
    if (reply) {
      $set.adminReply = reply;
      $set.repliedAt = new Date();
      $set.status = 'DONE';
    } else {
      // 답변 지우기
      $unset.adminReply = 1;
      $unset.repliedAt = 1;
    }
  }
  if (b.status !== undefined) {
    if (!FEEDBACK_STATUSES.includes(String(b.status))) throw httpError(400, 'BAD_STATUS', '상태는 NEW · READ · DONE 중 하나예요.', 'status');
    $set.status = String(b.status);
  }
  if (!Object.keys($set).length && !Object.keys($unset).length) throw httpError(400, 'BAD_REQUEST', '바꿀 내용이 없어요.');
  const doc = await Feedback.findByIdAndUpdate(
    req.params.id,
    { ...(Object.keys($set).length ? { $set } : {}), ...(Object.keys($unset).length ? { $unset } : {}) },
    { new: true },
  ).lean();
  if (!doc) throw httpError(404, 'NOT_FOUND', '없는 건의예요.');
  const user = await User.findById(doc.userId).select('loginId nickname suspended').lean();
  res.json({ item: feedbackView(doc, user) });
});

/* ---------- 회원 ---------- */
router.get('/users', async (req, res) => {
  ensureDb();
  const q = String(req.query.q || '').trim().slice(0, 50);
  const status = String(req.query.status || 'all');
  const filter = {};
  if (q) {
    const re = new RegExp(escapeRe(q), 'i');
    filter.$or = [{ loginId: re }, { nickname: re }, { email: re }];
  }
  if (status === 'suspended') filter.suspended = true;
  else if (status === 'active') filter.suspended = { $ne: true };
  const page = pageOf(req.query.page);
  const [docs, total] = await Promise.all([
    User.find(filter)
      .select('loginId nickname email provider role suspended suspendedAt suspendReason createdAt lastLoginAt')
      .sort({ createdAt: -1 })
      .skip((page - 1) * PAGE_SIZE)
      .limit(PAGE_SIZE)
      .lean(),
    User.countDocuments(filter),
  ]);
  res.json({ items: docs.map(userView), total, page, pageSize: PAGE_SIZE });
});

router.patch('/users/:id', async (req, res) => {
  ensureDb();
  if (!isId(req.params.id)) throw httpError(404, 'NOT_FOUND', '없는 회원이에요.');
  if (typeof req.body?.suspended !== 'boolean') throw httpError(400, 'BAD_REQUEST', 'suspended 를 true · false 로 보내 주세요.', 'suspended');
  if (String(req.params.id) === String(req.user.id)) throw httpError(400, 'SELF', '내 계정은 정지할 수 없어요.');
  const user = await User.findById(req.params.id);
  if (!user) throw httpError(404, 'NOT_FOUND', '없는 회원이에요.');
  if (isAdminUser(user)) throw httpError(400, 'ADMIN', '관리자 계정은 정지할 수 없어요.');
  const suspended = req.body.suspended;
  const reason = String(req.body?.reason ?? '').trim().slice(0, 200);
  if (suspended) {
    user.suspended = true;
    user.suspendedAt = new Date();
    user.suspendReason = reason || undefined;
  } else {
    user.suspended = false;
    user.suspendedAt = undefined;
    user.suspendReason = undefined;
  }
  await user.save({ validateModifiedOnly: true });
  forgetAccount(user._id); // 정지 · 해제가 바로 적용되게
  console.log(`[관리자] ${req.user.loginId} → ${user.loginId} ${suspended ? '정지' : '정지 해제'}${reason ? ` (${reason})` : ''}`);
  res.json({ item: userView(user.toObject()) });
});

module.exports = router;
