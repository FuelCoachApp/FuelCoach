// 로그인 상태 관리: 토큰 저장·꺼내기, 로그인·로그아웃, 토큰을 붙여서 서버 부르기
// 토큰 저장 위치
//   - '자동 로그인' 체크 O → localStorage  : 앱·브라우저를 껐다 켜도 남아요 (서버 토큰 30일)
//   - '자동 로그인' 체크 X → sessionStorage: 앱·브라우저 창을 닫으면 사라져요 (서버 토큰 1일)

// 서버 주소: 내 컴퓨터는 localhost:4000, 배포(Vercel)는 환경 변수 VITE_API_BASE_URL (끝의 / 는 떼요)
export const API_BASE = (import.meta.env.VITE_API_BASE_URL || 'http://localhost:4000').replace(/\/+$/, '')

const TOKEN_KEY = 'soz.token'
const USER_KEY = 'soz.user'
const REMEMBER_KEY = 'soz.remember' // 자동 로그인 체크 상태 (다음에 로그인 화면을 열 때 그대로)

export type SocialProvider = 'kakao' | 'naver' | 'google'
export type AuthProvider = 'local' | SocialProvider
export type AuthUser = {
  id: string
  loginId: string
  nickname: string
  email?: string
  provider?: AuthProvider
  hasPassword?: boolean
  fuelPriceWon?: number | null
  /** 관리자면 'admin' — 나의 정보에 '관리자 화면'이 보여요 (서버가 정해요) */
  role?: 'user' | 'admin'
  /** 사용 가이드를 봤는지 (서버가 계정에 저장) — false 일 때만 가이드를 띄워요. 없으면(예전 기록) 본 걸로 쳐요 */
  guideSeen?: boolean
}
export const SOCIAL_LABEL: Record<SocialProvider, string> = {
  kakao: '카카오',
  naver: '네이버',
  google: 'Google',
}

type Store = 'local' | 'session'
const storeOf = (s: Store) => (s === 'local' ? localStorage : sessionStorage)

// 시크릿 창 등에서 저장소를 못 쓸 때도 앱이 멈추지 않게 감싸요.
function read(key: string) {
  for (const s of ['session', 'local'] as const) {
    try {
      const v = storeOf(s).getItem(key)
      if (v !== null) return v
    } catch {
      /* 이 저장소는 못 씀 */
    }
  }
  return null
}
function write(s: Store, key: string, value: string | null) {
  try {
    if (value === null) storeOf(s).removeItem(key)
    else storeOf(s).setItem(key, value)
  } catch {
    /* 저장 못 해도 이번 화면에서는 계속 써요 */
  }
}

/** 지난번에 '자동 로그인'을 체크했는지 */
export function getRememberPref() {
  try {
    return localStorage.getItem(REMEMBER_KEY) === '1'
  } catch {
    return false
  }
}
function setRememberPref(on: boolean) {
  write('local', REMEMBER_KEY, on ? '1' : null)
}

// 토큰 안의 만료 시각(exp)만 읽어요. 진짜 확인은 서버가 해요.
function isExpired(token: string) {
  try {
    const part = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')
    const payload = JSON.parse(atob(part)) as { exp?: number }
    return typeof payload.exp === 'number' && payload.exp * 1000 <= Date.now()
  } catch {
    return true
  }
}

export function getToken(): string | null {
  const token = read(TOKEN_KEY)
  if (!token) return null
  if (isExpired(token)) {
    clearAuth()
    return null
  }
  return token
}

export function isLoggedIn() {
  return getToken() !== null
}

export function getUser(): AuthUser | null {
  if (!isLoggedIn()) return null
  try {
    return JSON.parse(read(USER_KEY) || 'null') as AuthUser | null
  } catch {
    return null
  }
}

export function clearAuth() {
  for (const s of ['local', 'session'] as const) {
    write(s, TOKEN_KEY, null)
    write(s, USER_KEY, null)
  }
}

/** 서버가 보낸 오류. field 가 있으면 그 입력칸 아래에 보여 주면 돼요 (예: 'loginId', 'email') */
export class ApiError extends Error {
  field?: string
  code?: string
  status?: number
  constructor(message: string, field?: string, code?: string, status?: number) {
    super(message)
    this.field = field
    this.code = code
    this.status = status
  }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  let res: Response
  try {
    res = await fetch(`${API_BASE}${path}`, {
      ...init,
      headers: { 'Content-Type': 'application/json', ...(init.headers || {}) },
    })
  } catch {
    throw new ApiError('서버에 연결하지 못했어요. server 폴더에서 npm run dev 를 켜 주세요.')
  }
  const body = await res.json().catch(() => ({}))
  if (!res.ok) throw new ApiError(body.message || `요청에 실패했어요. (HTTP ${res.status})`, body.field, body.error, res.status)
  return body as T
}

function saveSession(body: { token: string; user: AuthUser }, remember: boolean) {
  clearAuth()
  const s: Store = remember ? 'local' : 'session'
  write(s, TOKEN_KEY, body.token)
  write(s, USER_KEY, JSON.stringify(body.user))
  return body.user
}

/** 로그인: 가입된 아이디(또는 이메일)와 비밀번호가 맞아야 해요. remember 는 '자동 로그인' 체크 여부 */
export async function login(loginId: string, password: string, remember = false): Promise<AuthUser> {
  const body = await request<{ token: string; user: AuthUser }>('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ loginId, password, remember }),
  })
  setRememberPref(remember)
  return saveSession(body, remember)
}

/** 간편 로그인(카카오 · 네이버 · 구글) 인가 URL 요청 */
export async function getSocialLoginUrl(provider: SocialProvider, redirectUri: string, state: string): Promise<string> {
  const qs = new URLSearchParams({ redirectUri, state })
  const body = await request<{ url: string }>(`/api/auth/oauth/url/${provider}?${qs.toString()}`)
  return body.url
}

/** 간편 로그인 콜백: 인가 코드를 서버에 넘겨 JWT 로그인 완료 */
/** 간편 로그인이 아직 어느 회원에도 연결 안 됐을 때 (기존 계정 연결 · 새로 가입 고르기) */
export type SocialLinkNeeded = {
  linkToken: string
  provider: SocialProvider
  nickname: string
  /** 같은 이메일로 가입한 회원이 있으면 (가린 이메일 · 비밀번호가 있는 계정인지 · 어떤 방식으로 가입했는지) */
  emailHint: { email: string; hasPassword: boolean; via: AuthProvider } | null
  remember: boolean
}
type SocialLoginBody = { token: string; user: AuthUser; isNew?: boolean } | ({ needsLink: true } & SocialLinkNeeded)

/**
 * 간편 로그인 마무리 — 이미 연결된 회원이면 바로 로그인,
 * 아니면 { link } (앱 아이디로 가입한 계정이 있으면 연결, 처음이면 새로 가입 — OAuthCallbackScreen 에서 골라요)
 */
export async function completeSocialLogin(
  provider: SocialProvider,
  input: { code: string; state: string; redirectUri: string; remember: boolean },
): Promise<{ user: AuthUser; isNew: boolean; link?: undefined } | { link: SocialLinkNeeded; user?: undefined; isNew?: undefined }> {
  const body = await request<SocialLoginBody>(`/api/auth/oauth/${provider}`, {
    method: 'POST',
    body: JSON.stringify(input),
  })
  setRememberPref(input.remember)
  if ('needsLink' in body) return { link: { ...body, remember: input.remember } }
  const user = saveSession(body, input.remember)
  return { user, isNew: Boolean(body.isNew) }
}

/** 앱 아이디(또는 이메일) · 비밀번호로 이 간편 로그인을 기존 계정에 연결하고 로그인 — 다음부터는 간편 로그인으로 바로 */
export async function linkSocialAccount(link: SocialLinkNeeded, loginId: string, password: string): Promise<AuthUser> {
  const body = await request<{ token: string; user: AuthUser }>('/api/auth/oauth/link', {
    method: 'POST',
    body: JSON.stringify({ linkToken: link.linkToken, loginId, password, remember: link.remember }),
  })
  return saveSession(body, link.remember)
}

/** 처음이에요: 간편 로그인으로 새로 가입 (가입하다 만 계정이 있으면 그대로 이어서) */
export async function socialSignup(link: SocialLinkNeeded): Promise<{ user: AuthUser; isNew: boolean }> {
  const body = await request<{ token: string; user: AuthUser; isNew?: boolean }>('/api/auth/oauth/signup', {
    method: 'POST',
    body: JSON.stringify({ linkToken: link.linkToken, remember: link.remember }),
  })
  return { user: saveSession(body, link.remember), isNew: Boolean(body.isNew) }
}

export type SignupInput = {
  nickname: string
  loginId: string
  password: string
  email: string // '확인' 버튼으로 인증을 마친 이메일
  agreements: { service: boolean; privacy: boolean; location: boolean; marketing: boolean }
}

/** 회원가입: DB에 저장되고, 성공하면 바로 로그인 상태가 돼요. */
export async function signup(input: SignupInput): Promise<AuthUser> {
  const body = await request<{ token: string; user: AuthUser }>('/api/auth/signup', {
    method: 'POST',
    body: JSON.stringify(input),
  })
  // 가입 직후 로그인은 자동 로그인 없이 (앱을 닫으면 로그아웃). 자동 로그인은 로그인 화면에서 고를 수 있어요.
  return saveSession(body, false)
}

/** 닉네임 중복 확인 → 쓸 수 있으면 true */
export async function checkNickname(nickname: string): Promise<boolean> {
  const body = await request<{ available: boolean }>(`/api/auth/check-nickname?nickname=${encodeURIComponent(nickname)}`)
  return body.available
}

/** 아이디 중복 확인 → 쓸 수 있으면 true */
export async function checkLoginId(loginId: string): Promise<boolean> {
  const body = await request<{ available: boolean }>(`/api/auth/check-login-id?loginId=${encodeURIComponent(loginId)}`)
  return body.available
}

/** 인증번호 확인 ('확인' 버튼). 맞으면 30분 안에 가입할 수 있어요. */
export async function verifyEmailCode(email: string, code: string) {
  return request<{ ok: boolean; validFor: number }>('/api/auth/email/verify', {
    method: 'POST',
    body: JSON.stringify({ email, code }),
  })
}

/** 이메일 인증번호 보내기. devMode 면 메일 대신 서버 터미널에 인증번호가 나와요. */
export async function sendEmailCode(email: string) {
  return request<{ ok: boolean; expiresIn: number; devMode: boolean }>('/api/auth/email/send', {
    method: 'POST',
    body: JSON.stringify({ email }),
  })
}

export function logout() {
  clearAuth()
}

/** 서버에서 내 정보를 다시 받아 저장해요 (나의 정보 화면 등). */
export async function refreshMe(): Promise<AuthUser | null> {
  const res = await apiFetch('/api/auth/me')
  if (!res.ok) return null
  const { user } = (await res.json()) as { user: AuthUser }
  let s: Store = 'local'
  try {
    if (sessionStorage.getItem(TOKEN_KEY)) s = 'session'
  } catch {
    /* 기본은 local */
  }
  write(s, USER_KEY, JSON.stringify(user))
  return user
}

/** 회원 탈퇴: 일반 계정은 비밀번호 확인, 비밀번호 없는 간편 로그인 계정은 confirm: true 로 탈퇴해요. */
export async function withdraw(password?: string) {
  const token = getToken()
  await request<{ ok: boolean }>('/api/auth/me', {
    method: 'DELETE',
    headers: token ? { Authorization: `Bearer ${token}` } : {},
    body: JSON.stringify(password ? { password } : { confirm: true }),
  })
  clearAuth()
}

/** 이메일 가운데를 가려요: fuelcoach@gmail.com → fuel*****@gmail.com */
export function maskEmail(email?: string) {
  if (!email || !email.includes('@')) return ''
  const [local, domain] = email.split('@')
  const keep = local.length <= 2 ? 1 : Math.min(4, Math.ceil(local.length / 2))
  return `${local.slice(0, keep)}${'*'.repeat(Math.max(local.length - keep, 1))}@${domain}`
}

/** 토큰을 붙여서 서버를 불러요. 토큰이 없거나 만료되면(401) 로그인 화면으로 보내요. */
export async function apiFetch(path: string, init: RequestInit = {}) {
  const token = getToken()
  const headers = new Headers(init.headers)
  if (token) headers.set('Authorization', `Bearer ${token}`)
  const res = await fetch(`${API_BASE}${path}`, { ...init, headers })
  if (res.status === 401) {
    clearAuth()
    window.location.replace('/login')
  }
  return res
}

/* ---------- 아이디 찾기 · 비밀번호 찾기 ---------- */
export type RecoverPurpose = 'find-id' | 'reset-pw'
const RECOVER_PATH: Record<RecoverPurpose, string> = { 'find-id': '/api/auth/find-id', 'reset-pw': '/api/auth/password' }

/** 가입한 이메일로 인증번호 보내기 (가입 안 된 이메일이면 오류) */
export async function sendRecoverCode(purpose: RecoverPurpose, email: string) {
  return request<{ ok: boolean; expiresIn: number; devMode: boolean }>(`${RECOVER_PATH[purpose]}/send`, {
    method: 'POST',
    body: JSON.stringify({ email }),
  })
}

/** 인증번호 확인. 아이디 찾기면 아이디·가입일을, 비밀번호 찾기면 아이디를 돌려줘요. */
export async function verifyRecoverCode(purpose: RecoverPurpose, email: string, code: string) {
  return request<{ loginId: string; joinedAt?: string }>(`${RECOVER_PATH[purpose]}/verify`, {
    method: 'POST',
    body: JSON.stringify({ email, code }),
  })
}

/** 새 비밀번호로 바꾸기 (비밀번호 찾기에서 인증을 마친 뒤 10분 안에) */
export async function resetPassword(email: string, password: string) {
  return request<{ ok: boolean }>('/api/auth/password/reset', {
    method: 'POST',
    body: JSON.stringify({ email, password }),
  })
}

/* ---------- 프로필 · 비밀번호 변경 (로그인한 상태) ---------- */
function authHeaders(): Record<string, string> {
  const token = getToken()
  return token ? { Authorization: `Bearer ${token}` } : {}
}

/** 프로필 바꾸기 (닉네임 · 기준 유가) → 저장된 내 정보도 바로 바꿔요. fuelPriceWon: null 이면 자동(전국 평균) */
export async function updateProfile(patch: { nickname?: string; fuelPriceWon?: number | null; guideSeen?: true }): Promise<AuthUser> {
  const { user } = await request<{ user: AuthUser }>('/api/auth/me', {
    method: 'PATCH',
    headers: authHeaders(),
    body: JSON.stringify(patch),
  })
  let s: Store = 'local'
  try {
    if (sessionStorage.getItem(TOKEN_KEY)) s = 'session'
  } catch {
    /* 기본은 local */
  }
  write(s, USER_KEY, JSON.stringify(user))
  return user
}

/** 현재 비밀번호를 확인하고 새 비밀번호로 바꿔요 */
export async function changePassword(currentPassword: string, newPassword: string) {
  await request<{ ok: boolean }>('/api/auth/password', {
    method: 'PATCH',
    headers: authHeaders(),
    body: JSON.stringify({ currentPassword, newPassword }),
  })
}

/** 처음 가입한 사람에게 사용 가이드를 띄울지 (계정에 '봤음'이 저장돼 있으면 안 띄워요) */
export function needsGuide() {
  return getUser()?.guideSeen === false
}

/** 사용 가이드를 끝까지 봤거나 건너뛰었어요 → 계정에 저장 (실패해도 앱은 그대로 — 이 기기에선 바로 '봤음'으로) */
export function markGuideSeen() {
  const u = getUser()
  if (!u || u.guideSeen !== false) return
  let s: Store = 'local'
  try {
    if (sessionStorage.getItem(TOKEN_KEY)) s = 'session'
  } catch {
    /* 기본은 local */
  }
  write(s, USER_KEY, JSON.stringify({ ...u, guideSeen: true }))
  updateProfile({ guideSeen: true }).catch(() => {
    /* 서버에 못 남기면 다음에 다른 기기에서 한 번 더 뜰 수 있어요 */
  })
}
