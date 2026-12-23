// 간편 로그인 OAuth 2.0 (카카오 · 네이버 · 구글)
// 인가 URL 생성 + 인가 코드(code) → 액세스 토큰 → 사용자 프로필 조회를 제공자별로 통일해요.
const config = require('../config');
const { httpError } = require('../utils/httpError');

const PROVIDERS = ['kakao', 'naver', 'google'];
const PROVIDER_LABEL = { kakao: '카카오', naver: '네이버', google: 'Google' };

function assertProvider(provider) {
  if (!PROVIDERS.includes(provider)) {
    throw httpError(400, 'UNSUPPORTED_PROVIDER', '지원하지 않는 간편 로그인 방식이에요.');
  }
  return provider;
}

function getProviderConfig(provider) {
  assertProvider(provider);
  const cfg = config.oauth[provider] || {};
  const needsSecret = provider === 'naver' || provider === 'google';
  const configured = Boolean(cfg.clientId && (!needsSecret || cfg.clientSecret));
  return { ...cfg, configured, label: PROVIDER_LABEL[provider] };
}

function assertRedirectUri(provider, redirectUri) {
  let parsed;
  try {
    parsed = new URL(String(redirectUri || ''));
  } catch {
    throw httpError(400, 'INVALID_REDIRECT_URI', '올바른 리다이렉트 주소가 아니에요.');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw httpError(400, 'INVALID_REDIRECT_URI', '허용되지 않는 리다이렉트 프로토콜이에요.');
  }
  if (!parsed.pathname.endsWith(`/auth/callback/${provider}`)) {
    throw httpError(400, 'INVALID_REDIRECT_URI', '리다이렉트 경로가 일치하지 않아요.');
  }
  return parsed.toString();
}

function buildAuthorizeUrl(provider, redirectUri, state) {
  const cfg = getProviderConfig(provider);
  if (!cfg.configured) {
    throw httpError(503, 'OAUTH_NOT_CONFIGURED', `${cfg.label} 간편 로그인 설정이 아직 완료되지 않았어요.`);
  }
  const safeRedirect = assertRedirectUri(provider, redirectUri);
  const params = new URLSearchParams({
    response_type: 'code',
    client_id: cfg.clientId,
    redirect_uri: safeRedirect,
    state,
  });

  if (provider === 'kakao') {
    return `https://kauth.kakao.com/oauth/authorize?${params.toString()}`;
  }
  if (provider === 'naver') {
    return `https://nid.naver.com/oauth2.0/authorize?${params.toString()}`;
  }
  params.set('scope', 'openid email profile');
  params.set('prompt', 'select_account');
  return `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`;
}

async function fetchJson(url, init, failMsg) {
  let res;
  try {
    res = await fetch(url, { ...init, signal: AbortSignal.timeout(10_000) });
  } catch (err) {
    throw httpError(502, 'OAUTH_UPSTREAM_ERROR', `${failMsg} (${err.message})`);
  }
  const body = await res.json().catch(() => ({}));
  if (!res.ok || body.error) {
    // 인가 코드는 한 번만 · 몇 분 안에만 쓸 수 있어요. 새로고침 · 뒤로 가기 · 서버 재시작으로 같은 코드를 또 보내면
    //   카카오 KOE320(authorization code not found) · 구글 · 네이버 invalid_grant 가 와요 → 다시 로그인하면 돼요
    const codeGone =
      body.error === 'invalid_grant' || body.error_code === 'KOE320' || /authorization code not found|invalid.*code|code.*(expired|used)/i.test(String(body.error_description || ''));
    if (codeGone) {
      throw httpError(400, 'OAUTH_CODE_EXPIRED', '로그인 확인 정보가 만료됐거나 이미 쓰였어요. 간편 로그인 버튼을 다시 눌러 주세요.');
    }
    if (body.error === 'invalid_client' || body.error_code === 'KOE010') {
      throw httpError(502, 'OAUTH_BAD_CLIENT', `${failMsg}: 클라이언트 ID · 시크릿이 맞지 않아요 (서버 환경 변수 확인)`);
    }
    const detail = body.error_description || body.error || body.message || `HTTP ${res.status}`;
    throw httpError(502, 'OAUTH_UPSTREAM_ERROR', `${failMsg}: ${detail}`);
  }
  return body;
}

async function fetchOAuthProfile(provider, { code, state, redirectUri }) {
  const cfg = getProviderConfig(provider);
  if (!cfg.configured) {
    throw httpError(503, 'OAUTH_NOT_CONFIGURED', `${cfg.label} 간편 로그인 설정이 아직 완료되지 않았어요.`);
  }
  if (!code) {
    throw httpError(400, 'BAD_REQUEST', '인증 코드가 비어 있어요.');
  }
  const safeRedirect = assertRedirectUri(provider, redirectUri);

  if (provider === 'kakao') {
    const form = new URLSearchParams({
      grant_type: 'authorization_code',
      client_id: cfg.clientId,
      redirect_uri: safeRedirect,
      code,
    });
    if (cfg.clientSecret) form.set('client_secret', cfg.clientSecret);
    const token = await fetchJson(
      'https://kauth.kakao.com/oauth/token',
      { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: form },
      '카카오 토큰 발급에 실패했어요',
    );
    const me = await fetchJson(
      'https://kapi.kakao.com/v2/user/me',
      { headers: { Authorization: `Bearer ${token.access_token}` } },
      '카카오 사용자 정보를 불러오지 못했어요',
    );
    if (!me.id) throw httpError(502, 'OAUTH_UPSTREAM_ERROR', '카카오 사용자 식별자가 없어요.');
    return {
      provider: 'kakao',
      providerId: String(me.id),
      email: me.kakao_account?.email ? String(me.kakao_account.email).trim().toLowerCase() : '',
      // 카카오가 확인한 이메일인지 (확인된 이메일이 같은 계정만 자동으로 이어요)
      emailVerified: me.kakao_account?.is_email_verified === true && me.kakao_account?.is_email_valid !== false,
      nickname: String(me.kakao_account?.profile?.nickname || me.properties?.nickname || '').trim(),
    };
  }

  if (provider === 'naver') {
    const form = new URLSearchParams({
      grant_type: 'authorization_code',
      client_id: cfg.clientId,
      client_secret: cfg.clientSecret,
      code,
      state: String(state || ''),
    });
    const token = await fetchJson(
      'https://nid.naver.com/oauth2.0/token',
      { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: form },
      '네이버 토큰 발급에 실패했어요',
    );
    const me = await fetchJson(
      'https://openapi.naver.com/v1/nid/me',
      { headers: { Authorization: `Bearer ${token.access_token}` } },
      '네이버 사용자 정보를 불러오지 못했어요',
    );
    const info = me.response || {};
    if (!info.id) throw httpError(502, 'OAUTH_UPSTREAM_ERROR', '네이버 사용자 식별자가 없어요.');
    return {
      provider: 'naver',
      providerId: String(info.id),
      email: info.email ? String(info.email).trim().toLowerCase() : '',
      emailVerified: false, // 네이버는 확인 여부를 알려 주지 않아서 자동 연결은 안 해요 (비밀번호로 연결)
      nickname: String(info.nickname || info.name || '').trim(),
    };
  }

  // Google
  const form = new URLSearchParams({
    grant_type: 'authorization_code',
    client_id: cfg.clientId,
    client_secret: cfg.clientSecret,
    redirect_uri: safeRedirect,
    code,
  });
  const token = await fetchJson(
    'https://oauth2.googleapis.com/token',
    { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: form },
    'Google 토큰 발급에 실패했어요',
  );
  const me = await fetchJson(
    'https://openidconnect.googleapis.com/v1/userinfo',
    { headers: { Authorization: `Bearer ${token.access_token}` } },
    'Google 사용자 정보를 불러오지 못했어요',
  );
  if (!me.sub) throw httpError(502, 'OAUTH_UPSTREAM_ERROR', 'Google 사용자 식별자가 없어요.');
  return {
    provider: 'google',
    providerId: String(me.sub),
    email: me.email ? String(me.email).trim().toLowerCase() : '',
    emailVerified: me.email_verified === true,
    nickname: String(me.name || me.given_name || '').trim(),
  };
}

function listEnabledProviders() {
  return PROVIDERS.reduce((acc, p) => {
    acc[p] = getProviderConfig(p).configured;
    return acc;
  }, {});
}

module.exports = {
  PROVIDERS,
  PROVIDER_LABEL,
  assertProvider,
  buildAuthorizeUrl,
  fetchOAuthProfile,
  listEnabledProviders,
};
