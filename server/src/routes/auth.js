// 회원·로그인 API
//   GET  /api/auth/check-nickname?nickname=  닉네임 중복 확인         → { available }
//   GET  /api/auth/check-login-id?loginId=   아이디 중복 확인         → { available }
//   POST /api/auth/email/send   { email }        이메일 인증번호 보내기  → { ok, expiresIn, devMode }
//   POST /api/auth/email/verify { email, code }  인증번호 확인          → { ok, validFor }
//   POST /api/auth/signup       { nickname, loginId, password, email, agreements }  → { token, user }  (이메일 인증을 마쳐야 해요)
//   POST /api/auth/login        { loginId, password, remember }                           → { token, user, remember }
//                               remember(자동 로그인)가 true 면 30일, 아니면 1일짜리 토큰
//   POST /api/auth/find-id/send      { email }            아이디 찾기 인증번호 보내기 (가입된 이메일만) → { ok, expiresIn, devMode }
//   POST /api/auth/find-id/verify    { email, code }      인증번호 확인 → { loginId, joinedAt }
//   POST /api/auth/password/send     { email }            비밀번호 찾기 인증번호 보내기 → { ok, expiresIn, devMode }
//   POST /api/auth/password/verify   { email, code }      인증번호 확인 → { ok, validFor, loginId } (10분 안에 reset)
//   POST /api/auth/password/reset    { email, password }  새 비밀번호로 바꾸기 → { ok }
//   GET  /api/auth/me           (토큰 필요)                                               → { user }
//   DELETE /api/auth/me         { password } (토큰 필요)  회원 탈퇴 → 계정과 내 데이터 삭제   → { ok }
const crypto = require('node:crypto');
const router = require('express').Router();
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const config = require('../config');
const User = require('../models/User');
const Vehicle = require('../models/Vehicle');
const Place = require('../models/Place');
const SavedRoute = require('../models/SavedRoute');
const Trip = require('../models/Trip');
const EmailVerification = require('../models/EmailVerification');
const { requireAuth, isAdminUser } = require('../middleware/auth');
const { httpError } = require('../utils/httpError');
const { check } = require('../utils/validate');
const { sendVerificationCode, mailEnabled } = require('../services/mailer');
const { PROVIDER_LABEL, assertProvider, buildAuthorizeUrl, fetchOAuthProfile, listEnabledProviders } = require('../services/oauth');

const CODE_TTL_MS = 3 * 60 * 1000; // 인증번호 유효 시간 3분 (화면 타이머와 같게)
const RESEND_WAIT_MS = 30 * 1000; // 다시 보내기까지 기다리는 시간
const MAX_CODE_ATTEMPTS = 5;
const VERIFIED_VALID_MS = 30 * 60 * 1000; // 인증을 마친 뒤 가입까지 기다려 주는 시간
const RESET_VALID_MS = 10 * 60 * 1000; // 인증을 마친 뒤 새 비밀번호를 정할 때까지 기다려 주는 시간

// 없는 아이디여도 비밀번호 비교를 한 번 해서, 응답 시간으로 아이디 존재 여부를 알 수 없게 해요.
const DUMMY_HASH = bcrypt.hashSync('dummy-password-for-timing', 10);

// 같은 아이디로 5번 틀리면 1분 동안 막아요. (서버를 껐다 켜면 초기화)
const MAX_FAILS = 5;
const LOCK_MS = 60 * 1000;
const fails = new Map();

const str = (v) => String(v ?? '').trim();
const hashCode = (email, code) => crypto.createHash('sha256').update(`${email}:${code}`).digest('hex');
const sameHash = (a, b) => a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));

/** 이 때부터 가입한 사람에게 사용 가이드를 띄워요 */
const GUIDE_SINCE = new Date('2026-12-28T00:00:00+09:00');

function publicUser(user) {
  return {
    id: String(user._id),
    loginId: user.loginId,
    nickname: user.nickname || user.loginId,
    email: user.email || '',
    provider: user.provider || 'local',
    hasPassword: user.hasPassword !== false,
    fuelPriceWon: user.fuelPriceWon ?? null, // 절감 금액 계산 기준 유가 (없으면 기본값)
    role: isAdminUser(user) ? 'admin' : 'user', // 관리자면 나의 정보에 '관리자 화면'이 보여요
    // 사용 가이드를 봤는지 — false 면 앱이 가입 · 차 등록 뒤(또는 다음에 켤 때) 가이드를 띄워요
    //   이 기능 전에 가입한 사람은 본 걸로 쳐요 (기존 회원에게 갑자기 뜨지 않게)
    guideSeen: Boolean(user.guideSeenAt) || (user.createdAt ? user.createdAt < GUIDE_SINCE : true),
  };
}

/** 정지된 계정은 로그인 못 해요 (관리자 화면에서 정지) */
function assertNotSuspended(user) {
  if (user?.suspended) {
    throw httpError(403, 'ACCOUNT_SUSPENDED', `이용이 정지된 계정이에요.${user.suspendReason ? ` (사유: ${user.suspendReason})` : ''} 문의는 운영자에게 해 주세요.`);
  }
}

const PROVIDER_NAME = { local: '일반 아이디', ...PROVIDER_LABEL };

async function makeUniqueLoginId(provider) {
  const prefix = provider.slice(0, 2);
  for (let i = 0; i < 8; i += 1) {
    const candidate = `${prefix}_${crypto.randomBytes(6).toString('hex')}`; // 15자 (8~20자 규칙 충족)
    if (!(await User.exists({ loginId: candidate }))) return candidate;
  }
  return `${prefix}_${Date.now().toString(36).slice(-10)}`;
}

async function makeUniqueNickname(rawName, provider) {
  const cleaned = String(rawName || '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 16);
  const base = cleaned.length >= 2 ? cleaned : `${PROVIDER_LABEL[provider] || '소셜'}회원`;
  if (!(await User.exists({ nickname: base }))) return base;
  for (let i = 0; i < 10; i += 1) {
    const suffix = String(crypto.randomInt(100, 9999));
    const candidate = `${base.slice(0, 20 - suffix.length)}${suffix}`;
    if (!(await User.exists({ nickname: candidate }))) return candidate;
  }
  return `${base.slice(0, 12)}${Date.now().toString(36).slice(-6)}`;
}

function issueToken(user, remember = false) {
  return jwt.sign({ sub: String(user._id), loginId: user.loginId }, config.jwtSecret, {
    expiresIn: remember ? config.jwtRememberExpiresIn : config.jwtExpiresIn,
  });
}

function fail(field, value) {
  const message = check(field, value);
  if (message) throw httpError(400, 'BAD_REQUEST', message, field);
}

/* ---------- 닉네임 중복 확인 ---------- */
router.get('/check-nickname', async (req, res) => {
  const nickname = str(req.query.nickname);
  fail('nickname', nickname);
  const taken = await User.exists({ nickname });
  res.json({ available: !taken });
});

/* ---------- 아이디 중복 확인 ---------- */
router.get('/check-login-id', async (req, res) => {
  const loginId = str(req.query.loginId);
  fail('loginId', loginId);
  const taken = await User.exists({ loginId });
  res.json({ available: !taken });
});

/* ---------- 이메일 인증번호 (회원가입·아이디 찾기·비밀번호 찾기가 함께 써요) ---------- */
// 인증번호를 만들어 저장하고 메일로 보내요.
async function issueCode(email, purpose) {
  const prev = await EmailVerification.findOne({ email });
  if (prev && Date.now() - prev.sentAt.getTime() < RESEND_WAIT_MS) {
    const sec = Math.ceil((RESEND_WAIT_MS - (Date.now() - prev.sentAt.getTime())) / 1000);
    throw httpError(429, 'TOO_SOON', `${sec}초 뒤에 다시 받을 수 있어요.`, 'email');
  }

  const code = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
  const now = new Date();
  await EmailVerification.findOneAndUpdate(
    { email },
    { email, purpose, codeHash: hashCode(email, code), sentAt: now, expiresAt: new Date(now.getTime() + CODE_TTL_MS), attempts: 0, verifiedAt: null },
    { upsert: true },
  );
  try {
    await sendVerificationCode(email, code, purpose);
  } catch (err) {
    console.error(`[메일] 보내기 실패: ${err.message}`);
    await EmailVerification.deleteOne({ email });
    throw httpError(502, 'MAIL_FAILED', '인증 메일을 보내지 못했어요. 잠시 뒤 다시 시도해 주세요.', 'email');
  }
  return { ok: true, expiresIn: CODE_TTL_MS / 1000, devMode: !mailEnabled };
}

// 인증번호가 맞는지 확인해요. 맞으면 validMs 동안 '인증 완료' 상태로 둬요.
async function confirmCode(email, code, purpose, validMs) {
  if (!/^\d{6}$/.test(code)) throw httpError(400, 'BAD_REQUEST', '인증번호 6자리를 입력해 주세요.', 'code');

  const v = await EmailVerification.findOne({ email });
  if (!v || (v.purpose || 'signup') !== purpose || v.expiresAt.getTime() < Date.now()) {
    throw httpError(400, 'CODE_EXPIRED', '인증번호가 없거나 만료됐어요. 인증번호를 다시 받아 주세요.', 'code');
  }
  if (v.verifiedAt) return Math.round((v.expiresAt.getTime() - Date.now()) / 1000);
  if (v.attempts >= MAX_CODE_ATTEMPTS) {
    throw httpError(429, 'CODE_LOCKED', '인증번호를 여러 번 틀렸어요. 인증번호를 다시 받아 주세요.', 'code');
  }
  if (!sameHash(v.codeHash, hashCode(email, code))) {
    await EmailVerification.updateOne({ _id: v._id }, { $inc: { attempts: 1 } });
    const left = MAX_CODE_ATTEMPTS - v.attempts - 1;
    throw httpError(400, 'CODE_MISMATCH', left > 0 ? `인증번호가 맞지 않아요. (${left}번 남음)` : '인증번호가 맞지 않아요. 인증번호를 다시 받아 주세요.', 'code');
  }
  const now = Date.now();
  await EmailVerification.updateOne({ _id: v._id }, { $set: { verifiedAt: new Date(now), expiresAt: new Date(now + validMs) } });
  return validMs / 1000;
}

// 인증을 마친(확인 버튼까지 누른) 상태인지
async function isConfirmed(email, purpose) {
  const v = await EmailVerification.findOne({ email });
  return !!v && (v.purpose || 'signup') === purpose && !!v.verifiedAt && v.expiresAt.getTime() >= Date.now();
}

// 가입된 이메일인지 확인 (아이디·비밀번호 찾기용)
async function findUserByEmail(email) {
  fail('email', email);
  const user = await User.findOne({ email });
  if (!user) throw httpError(404, 'EMAIL_NOT_FOUND', '가입된 이메일이 아니에요. 이메일을 다시 확인해 주세요.', 'email');
  return user;
}

const ymd = (d) => {
  const t = new Date(d);
  return `${t.getFullYear()}.${String(t.getMonth() + 1).padStart(2, '0')}.${String(t.getDate()).padStart(2, '0')}`;
};

/* ---------- 회원가입: 이메일 인증번호 보내기 ---------- */
router.post('/email/send', async (req, res) => {
  const email = str(req.body?.email).toLowerCase();
  fail('email', email);
  if (await User.exists({ email })) throw httpError(409, 'EMAIL_TAKEN', '이미 가입된 이메일이에요.', 'email');
  res.json(await issueCode(email, 'signup'));
});

/* ---------- 회원가입: 인증번호 확인 ('확인' 버튼) ---------- */
router.post('/email/verify', async (req, res) => {
  const email = str(req.body?.email).toLowerCase();
  fail('email', email);
  // 인증 완료: 이 이메일로 30분 안에 가입할 수 있어요.
  const validFor = await confirmCode(email, str(req.body?.code), 'signup', VERIFIED_VALID_MS);
  res.json({ ok: true, validFor });
});

/* ---------- 아이디 찾기: 가입한 이메일로 인증번호 보내기 ---------- */
router.post('/find-id/send', async (req, res) => {
  const email = str(req.body?.email).toLowerCase();
  await findUserByEmail(email);
  res.json(await issueCode(email, 'find-id'));
});

/* ---------- 아이디 찾기: 인증번호 확인 → 아이디 알려 주기 ---------- */
router.post('/find-id/verify', async (req, res) => {
  const email = str(req.body?.email).toLowerCase();
  const user = await findUserByEmail(email);
  await confirmCode(email, str(req.body?.code), 'find-id', 60 * 1000);
  await EmailVerification.deleteOne({ email }); // 한 번 쓰면 끝
  res.json({ loginId: user.loginId, joinedAt: ymd(user.createdAt) });
});

/* ---------- 비밀번호 찾기: 가입한 이메일로 인증번호 보내기 ---------- */
router.post('/password/send', async (req, res) => {
  const email = str(req.body?.email).toLowerCase();
  const user = await findUserByEmail(email);
  if (user.hasPassword === false) {
    const how = PROVIDER_NAME[user.provider] || '간편 로그인';
    throw httpError(400, 'SOCIAL_ACCOUNT', `${how} 간편 로그인 계정은 비밀번호를 쓰지 않아요. 로그인 화면에서 ${how} 버튼을 눌러 주세요.`, 'email');
  }
  res.json(await issueCode(email, 'reset-pw'));
});

/* ---------- 비밀번호 찾기: 인증번호 확인 → 10분 안에 새 비밀번호를 정할 수 있어요 ---------- */
router.post('/password/verify', async (req, res) => {
  const email = str(req.body?.email).toLowerCase();
  const user = await findUserByEmail(email);
  const validFor = await confirmCode(email, str(req.body?.code), 'reset-pw', RESET_VALID_MS);
  res.json({ ok: true, validFor, loginId: user.loginId });
});

/* ---------- 비밀번호 찾기: 새 비밀번호로 바꾸기 ---------- */
router.post('/password/reset', async (req, res) => {
  const email = str(req.body?.email).toLowerCase();
  const password = String(req.body?.password ?? '');
  const user = await findUserByEmail(email);
  fail('password', password);
  if (!(await isConfirmed(email, 'reset-pw'))) {
    throw httpError(400, 'EMAIL_NOT_VERIFIED', '이메일 인증을 먼저 마쳐 주세요. (인증번호 입력 후 확인)', 'code');
  }
  await User.updateOne({ _id: user._id }, { $set: { passwordHash: await bcrypt.hash(password, 10), hasPassword: true } });
  await EmailVerification.deleteOne({ email }); // 한 번 쓰면 끝
  console.log(`[회원] 비밀번호 재설정: ${user.loginId}`);
  res.json({ ok: true });
});

/* ---------- 회원가입 ---------- */
router.post('/signup', async (req, res) => {
  const b = req.body || {};
  const nickname = str(b.nickname);
  const loginId = str(b.loginId);
  const password = String(b.password ?? '');
  const email = str(b.email).toLowerCase();
  const agreements = b.agreements || {};

  // 1) 입력값 규칙
  fail('nickname', nickname);
  fail('loginId', loginId);
  fail('password', password);
  fail('email', email);
  if (!agreements.service || !agreements.privacy || !agreements.location) {
    throw httpError(400, 'BAD_REQUEST', '필수 약관에 모두 동의해 주세요.', 'terms');
  }

  // 2) 이미 있는지
  if (await User.exists({ loginId })) throw httpError(409, 'LOGIN_ID_TAKEN', '이미 사용 중인 아이디예요.', 'loginId');
  if (await User.exists({ nickname })) throw httpError(409, 'NICKNAME_TAKEN', '이미 사용 중인 닉네임이에요.', 'nickname');
  if (await User.exists({ email })) throw httpError(409, 'EMAIL_TAKEN', '이미 가입된 이메일이에요.', 'email');

  // 3) 이메일 인증을 '확인'까지 마쳤는지
  if (!(await isConfirmed(email, 'signup'))) {
    throw httpError(400, 'EMAIL_NOT_VERIFIED', '이메일 인증을 먼저 마쳐 주세요. (인증번호 입력 후 확인)', 'code');
  }

  // 4) 저장 (비밀번호는 bcrypt 해시로만)
  let user;
  try {
    user = await User.create({
      loginId,
      nickname,
      email,
      emailVerified: true,
      provider: 'local',
      hasPassword: true,
      passwordHash: await bcrypt.hash(password, 10),
      agreements: {
        terms: true,
        privacy: true,
        location: true,
        marketing: !!agreements.marketing,
        agreedAt: new Date(),
      },
    });
  } catch (err) {
    // 거의 동시에 같은 값으로 가입한 경우
    if (err && err.code === 11000) {
      const key = Object.keys(err.keyPattern || err.keyValue || {})[0];
      const field = ['loginId', 'nickname', 'email'].includes(key) ? key : undefined;
      throw httpError(409, 'DUPLICATE', '이미 사용 중인 아이디·닉네임·이메일이 있어요. 다시 확인해 주세요.', field);
    }
    throw err;
  }
  await EmailVerification.deleteOne({ email });

  // 5) 가입하면 바로 로그인 상태로
  res.status(201).json({ token: issueToken(user), user: publicUser(user) });
});

/* ---------- 로그인 ---------- */
router.post('/login', async (req, res) => {
  const loginId = str(req.body?.loginId);
  const password = String(req.body?.password ?? '');
  const remember = req.body?.remember === true; // 자동 로그인
  if (!loginId || !password) throw httpError(400, 'BAD_REQUEST', '아이디와 비밀번호를 입력해 주세요.');

  const key = `${req.ip}|${loginId.toLowerCase()}`;
  const record = fails.get(key);
  if (record && record.until > Date.now()) {
    const sec = Math.ceil((record.until - Date.now()) / 1000);
    throw httpError(429, 'TOO_MANY_ATTEMPTS', `로그인을 여러 번 틀렸어요. ${sec}초 뒤에 다시 시도해 주세요.`);
  }

  // 로그인 화면이 '아이디 또는 이메일'이라, @가 있으면 이메일로 찾아요.
  const query = loginId.includes('@') ? { email: loginId.toLowerCase() } : { loginId };
  const user = await User.findOne(query).select('+passwordHash');
  if (user && !user.passwordHash) {
    const how = PROVIDER_NAME[user.provider] || '간편 로그인';
    throw httpError(400, 'SOCIAL_ACCOUNT', `${how} 간편 로그인으로 가입된 계정이에요. 아래 ${how} 버튼으로 로그인해 주세요.`);
  }
  const ok = await bcrypt.compare(password, user ? user.passwordHash : DUMMY_HASH);

  if (!user || !ok) {
    const count = (record ? record.count : 0) + 1;
    fails.set(key, count >= MAX_FAILS ? { count: 0, until: Date.now() + LOCK_MS } : { count, until: 0 });
    throw httpError(401, 'INVALID_CREDENTIALS', '아이디 또는 비밀번호가 맞지 않아요.');
  }

  fails.delete(key);
  assertNotSuspended(user);
  await User.updateOne({ _id: user._id }, { $set: { lastLoginAt: new Date() } });
  res.json({ token: issueToken(user, remember), user: publicUser(user), remember });
});

/* ---------- 간편 로그인 (카카오 · 네이버 · 구글 OAuth 2.0) ---------- */
router.get('/oauth/providers', (_req, res) => {
  res.json({ providers: listEnabledProviders() });
});

router.get('/oauth/url/:provider', (req, res) => {
  const provider = assertProvider(str(req.params.provider).toLowerCase());
  const redirectUri = str(req.query.redirectUri);
  const state = str(req.query.state) || crypto.randomBytes(16).toString('hex');
  const url = buildAuthorizeUrl(provider, redirectUri, state);
  res.json({ url, state });
});

/*
 * 간편 로그인 → 회원 찾기
 *   1) 이 간편 로그인이 이미 어떤 회원에 연결돼 있으면 → 그 회원으로 바로 로그인
 *   2) 같은 이메일로 가입한 회원이 있고 두 쪽 다 '확인된 이메일'이면 → 그 회원에 자동으로 연결하고 로그인
 *   3) 아니면 바로 가입시키지 않고 고르게 해요 (needsLink):
 *        이미 앱 아이디로 가입했으면 → 아이디 · 비밀번호로 한 번 연결 (POST /oauth/link) — 다음부터는 바로 로그인
 *        처음이면 → 새로 가입 (POST /oauth/signup)
 *   간편 로그인으로 막 만들어 놓고 아무것도 안 한 계정(차 · 주행 기록 없음, 7일 안)은 아직 가입 중으로 봐서 3) 처럼 다시 고르게 해요
 *   (예전엔 앱 아이디 회원이 카카오로 로그인하면 빈 새 계정이 생겨서 처음 가입 절차로 넘어갔어요)
 */
const LINK_TOKEN_MIN = 10;
const findSocialUser = (provider, providerId) =>
  User.findOne({ $or: [{ provider, providerId }, { socialLinks: { $elemMatch: { provider, providerId } } }] });

function maskMail(email) {
  const [id, domain] = String(email).split('@');
  if (!domain) return '';
  return `${id.slice(0, 2)}${'*'.repeat(Math.max(1, id.length - 2))}@${domain}`;
}

/** 간편 로그인으로 만들고 아직 아무것도 안 한 계정 (가입하다 만 것) */
async function isUnfinishedSocialAccount(user, provider) {
  if (!user || user.hasPassword !== false || user.provider !== provider) return false;
  if (Date.now() - new Date(user.createdAt).getTime() > 7 * 24 * 60 * 60 * 1000) return false;
  const [cars, trips, routes] = await Promise.all([
    Vehicle.exists({ userId: user._id }),
    Trip.exists({ userId: user._id }),
    SavedRoute.exists({ userId: user._id }),
  ]);
  return !cars && !trips && !routes;
}

function signLinkToken(profile, pendingUserId) {
  return jwt.sign(
    {
      purpose: 'social-link',
      provider: profile.provider,
      providerId: profile.providerId,
      email: profile.email || '',
      emailVerified: !!profile.emailVerified,
      nickname: profile.nickname || '',
      ...(pendingUserId ? { pendingUserId: String(pendingUserId) } : {}),
    },
    config.jwtSecret,
    { expiresIn: `${LINK_TOKEN_MIN}m` },
  );
}
function readLinkToken(token) {
  try {
    const p = jwt.verify(String(token || ''), config.jwtSecret);
    if (p.purpose !== 'social-link') throw new Error('purpose');
    return p;
  } catch {
    throw httpError(400, 'LINK_EXPIRED', `간편 로그인 확인 시간(${LINK_TOKEN_MIN}분)이 지났어요. 다시 로그인해 주세요.`);
  }
}

/** user 에 이 간편 로그인을 이어요 (이미 있으면 그대로) */
async function linkSocial(user, provider, providerId) {
  if (user.provider === provider && user.providerId === providerId) return;
  if ((user.socialLinks || []).some((l) => l.provider === provider && l.providerId === providerId)) return;
  await User.updateOne({ _id: user._id }, { $push: { socialLinks: { provider, providerId, linkedAt: new Date() } } });
  console.log(`[회원] 간편 로그인 연결(${provider}): ${user.loginId}`);
}

async function createSocialUser(profile) {
  // 같은 이메일로 가입한 다른 회원이 있으면 새 계정엔 이메일을 안 넣어요 (이메일은 한 회원만)
  const emailFree = profile.email && !(await User.exists({ email: profile.email }));
  const loginId = await makeUniqueLoginId(profile.provider);
  const nickname = await makeUniqueNickname(profile.nickname, profile.provider);
  const user = await User.create({
    loginId,
    nickname,
    ...(emailFree ? { email: profile.email, emailVerified: !!profile.emailVerified } : {}),
    provider: profile.provider,
    providerId: profile.providerId,
    hasPassword: false,
    lastLoginAt: new Date(),
    agreements: {
      terms: true,
      privacy: true,
      location: true,
      marketing: false,
      agreedAt: new Date(),
    },
  });
  console.log(`[회원] 간편 로그인 가입(${profile.provider}): ${user.loginId}`);
  return user;
}

async function loginResponse(res, user, remember, extra = {}) {
  assertNotSuspended(user);
  await User.updateOne({ _id: user._id }, { $set: { lastLoginAt: new Date() } });
  res.json({ token: issueToken(user, remember), user: publicUser(user), remember, isNew: false, ...extra });
}

router.post('/oauth/link', async (req, res) => {
  const link = readLinkToken(req.body?.linkToken);
  const loginId = str(req.body?.loginId);
  const password = String(req.body?.password ?? '');
  const remember = req.body?.remember === true;
  if (!loginId || !password) throw httpError(400, 'BAD_REQUEST', '아이디와 비밀번호를 입력해 주세요.');

  const key = `${req.ip}|${loginId.toLowerCase()}`;
  const record = fails.get(key);
  if (record && record.until > Date.now()) {
    const sec = Math.ceil((record.until - Date.now()) / 1000);
    throw httpError(429, 'TOO_MANY_ATTEMPTS', `로그인을 여러 번 틀렸어요. ${sec}초 뒤에 다시 시도해 주세요.`);
  }
  const query = loginId.includes('@') ? { email: loginId.toLowerCase() } : { loginId };
  const user = await User.findOne(query).select('+passwordHash');
  if (user && !user.passwordHash) {
    const how = PROVIDER_NAME[user.provider] || '간편 로그인';
    throw httpError(400, 'SOCIAL_ACCOUNT', `${how} 간편 로그인으로 가입된 계정이라 비밀번호가 없어요. ${how}(으)로 로그인해 주세요.`);
  }
  const ok = await bcrypt.compare(password, user ? user.passwordHash : DUMMY_HASH);
  if (!user || !ok) {
    const count = (record ? record.count : 0) + 1;
    fails.set(key, count >= MAX_FAILS ? { count: 0, until: Date.now() + LOCK_MS } : { count, until: 0 });
    throw httpError(401, 'INVALID_CREDENTIALS', '아이디 또는 비밀번호가 맞지 않아요.');
  }
  fails.delete(key);
  assertNotSuspended(user);

  // 이 간편 로그인이 이미 다른 회원에 붙어 있으면: 가입하다 만 빈 계정이면 지우고 옮겨요, 아니면 안 돼요
  const owner = await findSocialUser(link.provider, link.providerId);
  if (owner && String(owner._id) !== String(user._id)) {
    const unfinished = String(owner._id) === String(link.pendingUserId || '') && (await isUnfinishedSocialAccount(owner, link.provider));
    if (!unfinished) {
      throw httpError(409, 'ALREADY_LINKED', `이 ${PROVIDER_LABEL[link.provider]} 계정은 이미 다른 SOZ 계정에 연결돼 있어요.`);
    }
    await User.deleteOne({ _id: owner._id });
    console.log(`[회원] 가입하다 만 간편 로그인 계정 정리: ${owner.loginId} → ${user.loginId} 에 연결`);
  }
  await linkSocial(user, link.provider, link.providerId);
  await loginResponse(res, user, remember, { linked: link.provider });
});

router.post('/oauth/signup', async (req, res) => {
  const link = readLinkToken(req.body?.linkToken);
  const remember = req.body?.remember === true;
  let user = await findSocialUser(link.provider, link.providerId);
  if (user) {
    // 가입하다 만 계정이면 그대로 이어서 (차 등록부터)
    const unfinished = await isUnfinishedSocialAccount(user, link.provider);
    assertNotSuspended(user);
    await User.updateOne({ _id: user._id }, { $set: { lastLoginAt: new Date() } });
    return res.json({ token: issueToken(user, remember), user: publicUser(user), remember, isNew: unfinished });
  }
  user = await createSocialUser(link);
  res.json({ token: issueToken(user, remember), user: publicUser(user), remember, isNew: true });
});

router.post('/oauth/:provider', async (req, res) => {
  const provider = assertProvider(str(req.params.provider).toLowerCase());
  const code = str(req.body?.code);
  const state = str(req.body?.state);
  const redirectUri = str(req.body?.redirectUri);
  const remember = req.body?.remember === true;

  const profile = await fetchOAuthProfile(provider, { code, state, redirectUri });

  // 1) 이미 연결된 회원
  const user = await findSocialUser(provider, profile.providerId);
  const unfinished = user ? await isUnfinishedSocialAccount(user, provider) : false;
  if (user && !unfinished) return loginResponse(res, user, remember);

  // 2) 같은 이메일 · 두 쪽 다 확인된 이메일이면 자동 연결
  const sameEmail = profile.email ? await User.findOne({ email: profile.email, _id: { $ne: user?._id } }) : null;
  if (sameEmail && profile.emailVerified && sameEmail.emailVerified && !sameEmail.suspended) {
    if (user) await User.deleteOne({ _id: user._id }); // 가입하다 만 빈 계정은 정리
    await linkSocial(sameEmail, provider, profile.providerId);
    return loginResponse(res, sameEmail, remember, { linked: provider });
  }

  // 3) 기존 계정 연결 · 새로 가입 고르기
  res.json({
    needsLink: true,
    linkToken: signLinkToken(profile, user?._id),
    provider,
    nickname: profile.nickname || '',
    // 같은 이메일 회원이 있으면 알려 줘요 (그 계정으로 연결하라고) — 이메일은 가려서
    emailHint: sameEmail ? { email: maskMail(sameEmail.email), hasPassword: sameEmail.hasPassword !== false, via: sameEmail.provider || 'local' } : null,
    remember,
  });
});

/* ---------- 내 정보 ---------- */
router.get('/me', requireAuth, async (req, res) => {
  const user = await User.findById(req.user.id);
  if (!user) throw httpError(401, 'UNAUTHORIZED', '계정을 찾을 수 없어요. 다시 로그인해 주세요.');
  assertNotSuspended(user);
  res.json({ user: publicUser(user) });
});
/* ---------- 프로필 수정 (닉네임 · 기준 유가) ---------- */
// 바꿀 것만 보내요. 예) { nickname: '연비왕' } 또는 { fuelPriceWon: 1650 } 또는 { guideSeen: true }
// fuelPriceWon 에 null 을 보내면 직접 정한 값을 지우고 기본값으로 돌아가요.
router.patch('/me', requireAuth, async (req, res) => {
  const b = req.body || {};
  const set = {};

  if (b.nickname !== undefined) {
    const nickname = str(b.nickname);
    fail('nickname', nickname);
    if (await User.exists({ nickname, _id: { $ne: req.user.id } })) {
      throw httpError(409, 'NICKNAME_TAKEN', '이미 사용 중인 닉네임이에요.', 'nickname');
    }
    set.nickname = nickname;
  }

  if (b.fuelPriceWon !== undefined) {
    if (b.fuelPriceWon === null) {
      set.fuelPriceWon = null;
    } else {
      const won = Number(b.fuelPriceWon);
      if (!Number.isInteger(won) || won < 500 || won > 5000) {
        throw httpError(400, 'BAD_REQUEST', '기준 유가는 500~5,000원 사이 숫자로 입력해 주세요.', 'fuelPriceWon');
      }
      set.fuelPriceWon = won;
    }
  }

  // 사용 가이드를 끝까지 봤거나 건너뛰었어요
  if (b.guideSeen === true) set.guideSeenAt = new Date();

  if (Object.keys(set).length === 0) throw httpError(400, 'BAD_REQUEST', '바꿀 내용을 보내 주세요.');

  try {
    await User.updateOne({ _id: req.user.id }, { $set: set }, { runValidators: true });
  } catch (err) {
    // 거의 동시에 같은 닉네임으로 바꾼 경우
    if (err && err.code === 11000) throw httpError(409, 'NICKNAME_TAKEN', '이미 사용 중인 닉네임이에요.', 'nickname');
    throw err;
  }
  const user = await User.findById(req.user.id);
  if (!user) throw httpError(401, 'UNAUTHORIZED', '계정을 찾을 수 없어요. 다시 로그인해 주세요.');
  res.json({ user: publicUser(user) });
});

/* ---------- 비밀번호 변경 (로그인한 상태에서 지금 비밀번호를 확인하고 바꿔요) ---------- */
// 비밀번호를 잊었을 때는 위의 '비밀번호 찾기'(이메일 인증)를 써요.
router.patch('/password', requireAuth, async (req, res) => {
  const currentPassword = String(req.body?.currentPassword ?? '');
  const newPassword = String(req.body?.newPassword ?? '');
  if (!currentPassword) throw httpError(400, 'BAD_REQUEST', '지금 비밀번호를 입력해 주세요.', 'currentPassword');

  // 새 비밀번호 규칙 (회원가입과 같아요: 영문+숫자 8자 이상)
  const rule = check('password', newPassword);
  if (rule) throw httpError(400, 'BAD_REQUEST', rule, 'newPassword');

  // 지금 비밀번호를 5번 틀리면 1분 동안 막아요 (탈퇴와 같은 방식)
  const key = `change-pw|${req.user.id}`;
  const record = fails.get(key);
  if (record && record.until > Date.now()) {
    const sec = Math.ceil((record.until - Date.now()) / 1000);
    throw httpError(429, 'TOO_MANY_ATTEMPTS', `비밀번호를 여러 번 틀렸어요. ${sec}초 뒤에 다시 시도해 주세요.`, 'currentPassword');
  }

  const user = await User.findById(req.user.id).select('+passwordHash');
  if (!user) throw httpError(401, 'UNAUTHORIZED', '계정을 찾을 수 없어요. 다시 로그인해 주세요.');
  if (!user.passwordHash) {
    throw httpError(400, 'SOCIAL_ACCOUNT', '간편 로그인 계정은 비밀번호를 사용하지 않아 변경할 수 없어요.');
  }
  if (!(await bcrypt.compare(currentPassword, user.passwordHash))) {
    const count = (record ? record.count : 0) + 1;
    fails.set(key, count >= MAX_FAILS ? { count: 0, until: Date.now() + LOCK_MS } : { count, until: 0 });
    throw httpError(400, 'WRONG_PASSWORD', '지금 비밀번호가 맞지 않아요.', 'currentPassword');
  }
  fails.delete(key);

  if (await bcrypt.compare(newPassword, user.passwordHash)) {
    throw httpError(400, 'SAME_PASSWORD', '지금 비밀번호와 다른 비밀번호로 정해 주세요.', 'newPassword');
  }

  await User.updateOne({ _id: user._id }, { $set: { passwordHash: await bcrypt.hash(newPassword, 10) } });
  console.log(`[회원] 비밀번호 변경: ${user.loginId}`);
  res.json({ ok: true });
});
/* ---------- 회원 탈퇴 ---------- */
// 일반 계정은 비밀번호를 한 번 더 확인하고, 비밀번호 없는 간편 로그인 계정은 confirm: true 로 확인해요.
router.delete('/me', requireAuth, async (req, res) => {
  const user = await User.findById(req.user.id).select('+passwordHash');
  if (!user) throw httpError(401, 'UNAUTHORIZED', '계정을 찾을 수 없어요. 다시 로그인해 주세요.');

  if (user.passwordHash) {
    const password = String(req.body?.password ?? '');
    if (!password) throw httpError(400, 'BAD_REQUEST', '비밀번호를 입력해 주세요.', 'password');

    const key = `withdraw|${req.user.id}`;
    const record = fails.get(key);
    if (record && record.until > Date.now()) {
      const sec = Math.ceil((record.until - Date.now()) / 1000);
      throw httpError(429, 'TOO_MANY_ATTEMPTS', `비밀번호를 여러 번 틀렸어요. ${sec}초 뒤에 다시 시도해 주세요.`, 'password');
    }

    if (!(await bcrypt.compare(password, user.passwordHash))) {
      const count = (record ? record.count : 0) + 1;
      fails.set(key, count >= MAX_FAILS ? { count: 0, until: Date.now() + LOCK_MS } : { count, until: 0 });
      throw httpError(400, 'WRONG_PASSWORD', '비밀번호가 맞지 않아요.', 'password');
    }
    fails.delete(key);
  } else if (req.body?.confirm !== true) {
    throw httpError(400, 'BAD_REQUEST', '탈퇴 확인에 동의해 주세요.');
  }

  const userId = user._id;
  await Promise.all([
    Vehicle.deleteMany({ userId }),
    Place.deleteMany({ userId }),
    SavedRoute.deleteMany({ userId }),
    Trip.deleteMany({ userId }),
    user.email ? EmailVerification.deleteOne({ email: user.email }) : null,
  ]);
  await User.deleteOne({ _id: userId });
  console.log(`[회원] 탈퇴: ${user.loginId}`);
  res.json({ ok: true });
});

module.exports = router;
