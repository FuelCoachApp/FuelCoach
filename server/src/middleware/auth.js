// 로그인 확인: 요청 헤더의 토큰(Authorization: Bearer ...)이 맞는지 봐요.
const jwt = require('jsonwebtoken');
const config = require('../config');
const { httpError } = require('../utils/httpError');

function requireAuth(req, res, next) {
  const match = (req.get('authorization') || '').match(/^Bearer\s+(.+)$/i);
  if (!match) return next(httpError(401, 'UNAUTHORIZED', '로그인이 필요해요.'));
  try {
    const payload = jwt.verify(match[1], config.jwtSecret);
    req.user = { id: payload.sub, loginId: payload.loginId };
    return next();
  } catch (err) {
    if (err.name === 'TokenExpiredError') {
      return next(httpError(401, 'TOKEN_EXPIRED', '로그인이 만료됐어요. 다시 로그인해 주세요.'));
    }
    return next(httpError(401, 'UNAUTHORIZED', '로그인이 필요해요.'));
  }
}

/* ---------- 관리자 · 정지 확인 (DB 를 봐요 — 1분 동안은 기억해 둔 값으로) ---------- */
const CACHE_MS = 60 * 1000;
const accountCache = new Map(); // userId → { at, suspended, admin }

// ADMIN_LOGIN_IDS 에는 앱 로그인 아이디나 이메일을 넣어요 (간편 로그인 계정은 아이디가 자동으로 만들어져서 이메일이 편해요)
function isAdminUser(user) {
  if (!user) return false;
  if (user.role === 'admin') return true;
  const ids = config.adminLoginIds.map((v) => v.toLowerCase());
  return ids.includes(String(user.loginId || '').toLowerCase()) || (!!user.email && ids.includes(String(user.email).toLowerCase()));
}

async function accountOf(userId) {
  const hit = accountCache.get(userId);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit;
  // require 를 여기서: 모델 → 이 파일 순서로 불러올 때 순환 참조가 안 생기게
  const User = require('../models/User');
  const user = await User.findById(userId).select('loginId email role suspended').lean();
  const v = { at: Date.now(), exists: !!user, suspended: !!user?.suspended, admin: isAdminUser(user) };
  accountCache.set(userId, v);
  if (accountCache.size > 5000) accountCache.delete(accountCache.keys().next().value);
  return v;
}

/** 관리자 화면에서 정지 · 해제 · 관리자 지정을 바꾸면 바로 반영되게 */
function forgetAccount(userId) {
  accountCache.delete(String(userId));
}

/** 정지된 계정은 막아요 (requireAuth 다음에) — DB 연결이 없으면 그냥 통과 (앱이 멈추지 않게) */
async function requireActive(req, res, next) {
  try {
    const mongoose = require('mongoose');
    if (mongoose.connection.readyState !== 1) return next();
    const acc = await accountOf(req.user.id);
    if (acc.suspended) return next(httpError(403, 'ACCOUNT_SUSPENDED', '이용이 정지된 계정이에요. 문의는 운영자에게 해 주세요.'));
    req.user.admin = acc.admin;
    return next();
  } catch (err) {
    return next(err);
  }
}

/** 관리자만 (requireAuth 다음에) */
async function requireAdmin(req, res, next) {
  try {
    const acc = await accountOf(req.user.id);
    if (!acc.exists || acc.suspended || !acc.admin) return next(httpError(403, 'FORBIDDEN', '관리자만 쓸 수 있어요.'));
    return next();
  } catch (err) {
    return next(err);
  }
}

module.exports = { requireAuth, requireActive, requireAdmin, isAdminUser, forgetAccount };
