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

module.exports = { requireAuth };
