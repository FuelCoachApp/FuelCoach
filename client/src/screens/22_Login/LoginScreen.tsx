// [프레임] 로그인  |  주소: /login
import { useState } from 'react'
import type { FormEvent } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { Button, Checkbox, InfoNote, TextField } from '../../components/ui'
import { getRememberPref, getSocialLoginUrl, login, type SocialProvider } from '../../lib/auth'
import './LoginScreen.css'

const PENDING_KEY = 'soz.oauthPending'

const SOCIAL: { id: SocialProvider; label: string }[] = [
  { id: 'google', label: 'Google로 계속하기' },
  { id: 'kakao', label: '카카오로 계속하기' },
  { id: 'naver', label: '네이버로 계속하기' },
]

function SocialLogo({ id }: { id: SocialProvider }) {
  if (id === 'google') {
    return (
      <svg className="social-btn__logo" viewBox="0 0 24 24" aria-hidden="true">
        <path fill="#4285F4" d="M23.49 12.27c0-.79-.07-1.54-.2-2.27H12v4.3h6.45a5.52 5.52 0 0 1-2.39 3.62v3h3.87c2.26-2.08 3.56-5.15 3.56-8.65z" />
        <path fill="#34A853" d="M12 24c3.24 0 5.95-1.07 7.93-2.9l-3.87-3a7.17 7.17 0 0 1-10.67-3.77H1.4v3.09A12 12 0 0 0 12 24z" />
        <path fill="#FBBC05" d="M5.39 14.33a7.2 7.2 0 0 1 0-4.66V6.58H1.4a12 12 0 0 0 0 10.84l3.99-3.09z" />
        <path fill="#EA4335" d="M12 4.75c1.76 0 3.34.61 4.58 1.8l3.43-3.43C17.95 1.19 15.24 0 12 0A12 12 0 0 0 1.4 6.58l3.99 3.09A7.17 7.17 0 0 1 12 4.75z" />
      </svg>
    )
  }
  if (id === 'kakao') {
    return (
      <svg className="social-btn__logo" viewBox="0 0 24 24" aria-hidden="true">
        <path fill="#191919" d="M12 3C6.48 3 2 6.58 2 11c0 2.83 1.84 5.31 4.62 6.72l-1.18 4.35a.35.35 0 0 0 .53.39l5.05-3.36c.32.03.65.05.98.05 5.52 0 10-3.58 10-8.15C22 6.58 17.52 3 12 3z" />
      </svg>
    )
  }
  return (
    <svg className="social-btn__logo" viewBox="0 0 24 24" aria-hidden="true">
      <path fill="#fff" d="M15.6 12.6 8.1 3H3v18h5.4v-9.6L15.9 21H21V3h-5.4z" />
    </svg>
  )
}

export function LoginScreen() {
  const navigate = useNavigate()
  const location = useLocation()
  const [id, setId] = useState('')
  const [pw, setPw] = useState('')
  const [loading, setLoading] = useState(false)
  const [socialBusy, setSocialBusy] = useState<SocialProvider | null>(null)
  const [error, setError] = useState('')
  const [socialError, setSocialError] = useState('')
  // 자동 로그인: 체크하면 앱을 껐다 켜도 30일 동안 로그인 유지. 지난번 선택을 기억해요.
  const [remember, setRemember] = useState(getRememberPref)
  // 다른 화면에서 넘겨준 안내 (예: 회원 탈퇴 완료, 간편 로그인 취소)
  const notice = (location.state as { notice?: string } | null)?.notice

  // 로그인 API 호출 → 토큰 저장 → 원래 가려던 화면(없으면 메인). 실패하면 비밀번호 칸 아래 빨간 안내
  const handleLogin = async (e?: FormEvent) => {
    e?.preventDefault()
    if (loading || socialBusy) return
    if (!id.trim() || !pw) {
      setError('아이디와 비밀번호를 입력해 주세요.')
      return
    }
    setLoading(true)
    setError('')
    setSocialError('')
    try {
      await login(id.trim(), pw, remember)
      const from = (location.state as { from?: string } | null)?.from
      navigate(from && from !== '/login' ? from : '/main', { replace: true })
    } catch (err) {
      setError((err as Error).message)
      setPw('')
      setLoading(false)
    }
  }

  // 간편 로그인(카카오 · 네이버 · 구글) OAuth 시작
  const handleSocialLogin = async (provider: SocialProvider) => {
    if (loading || socialBusy) return
    setSocialBusy(provider)
    setSocialError('')
    try {
      const state =
        typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? crypto.randomUUID().replace(/-/g, '')
          : `${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`
      const from = (location.state as { from?: string } | null)?.from
      try {
        sessionStorage.setItem(PENDING_KEY, JSON.stringify({ state, provider, remember, from }))
      } catch {
        /* 시크릿 창 등에서 저장 불가 시에도 진행 */
      }
      const redirectUri = `${window.location.origin}/auth/callback/${provider}`
      const url = await getSocialLoginUrl(provider, redirectUri, state)
      window.location.href = url
    } catch (err) {
      setSocialError((err as Error).message)
      setSocialBusy(null)
    }
  }

  return (
    <main className="screen screen--padded login">
      <div className="screen__body">
        {/* TODO(디자인): 워드마크가 나오면 이 칸에 넣기 (지금은 빈 자리) */}
        <div className="login__wordmark" aria-hidden />

        {notice && (
          <div style={{ marginBottom: 14 }}>
            <InfoNote>{notice}</InfoNote>
          </div>
        )}
        <form className="login__form" onSubmit={handleLogin} noValidate>
          <TextField label="아이디" placeholder="아이디 또는 이메일" value={id} onChange={(v) => { setId(v); setError('') }} autoComplete="username" status={error ? 'error' : 'default'} />
          <TextField label="비밀번호" type="password" placeholder="비밀번호 입력" value={pw} onChange={(v) => { setPw(v); setError('') }} autoComplete="current-password" status={error ? 'error' : 'default'} help={error || undefined} />
          <div className="login__remember">
            <Checkbox checked={remember} onChange={setRemember} label="자동 로그인" />
            <span onClick={() => setRemember((v) => !v)} aria-hidden>자동 로그인</span>
          </div>
          <Button type="submit" variant="outline-mint" loading={loading} style={{ marginTop: 18 }}>로그인</Button>
        </form>

        <div className="login__find">
          <button onClick={() => navigate('/find-id')}>아이디 찾기</button>
          <span aria-hidden />
          <button onClick={() => navigate('/find-password')}>비밀번호 찾기</button>
        </div>

        <div className="login__divider"><span>간편 로그인</span></div>
        {socialError && (
          <p className="field__help field__help--error" style={{ textAlign: 'center', marginTop: 10 }} role="alert">
            {socialError}
          </p>
        )}
        <div className="login__social">
          {SOCIAL.map((s) => (
            <button
              key={s.id}
              type="button"
              className={`social-btn social-btn--${s.id}`}
              disabled={loading || socialBusy !== null}
              onClick={() => void handleSocialLogin(s.id)}
            >
              <SocialLogo id={s.id} />
              <span>{socialBusy === s.id ? '연결 중…' : s.label}</span>
            </button>
          ))}
        </div>

        <p className="login__join">
          아직 회원이 아니신가요? <button onClick={() => navigate('/signup')}>회원가입</button>
        </p>
      </div>
    </main>
  )
}
