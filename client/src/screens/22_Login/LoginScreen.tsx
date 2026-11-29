// [프레임] 로그인  |  주소: /login
import { useState } from 'react'
import type { FormEvent } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { Button, Checkbox, InfoNote, TextField } from '../../components/ui'
import { getRememberPref, login } from '../../lib/auth'
import './LoginScreen.css'

type Provider = 'google' | 'kakao' | 'naver'
const SOCIAL: { id: Provider; label: string }[] = [
  { id: 'google', label: 'Google' },
  { id: 'kakao', label: '카카오' },
  { id: 'naver', label: '네이버' },
]

export function LoginScreen() {
  const navigate = useNavigate()
  const location = useLocation()
  const [id, setId] = useState('')
  const [pw, setPw] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  // 자동 로그인: 체크하면 앱을 껐다 켜도 30일 동안 로그인 유지. 지난번 선택을 기억해요.
  const [remember, setRemember] = useState(getRememberPref)
  // 다른 화면에서 넘겨준 안내 (예: 회원 탈퇴 완료)
  const notice = (location.state as { notice?: string } | null)?.notice

  // 로그인 API 호출 → 토큰 저장 → 원래 가려던 화면(없으면 메인). 실패하면 비밀번호 칸 아래 빨간 안내
  const handleLogin = async (e?: FormEvent) => {
    e?.preventDefault()
    if (loading) return
    if (!id.trim() || !pw) {
      setError('아이디와 비밀번호를 입력해 주세요.')
      return
    }
    setLoading(true)
    setError('')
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
  // TODO(기능): 각 회사 로그인(OAuth) 연결. 로고는 각 회사 가이드라인 버튼 이미지로 바꾸기
  const handleSocialLogin = (_provider: Provider) => {}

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
        <div className="login__social">
          {SOCIAL.map((s) => (
            <button key={s.id} className={`social-btn social-btn--${s.id}`} onClick={() => handleSocialLogin(s.id)}>
              {/* TODO(디자인): 로고 자리 */}
              <span className="social-btn__logo" aria-hidden />
              {s.label}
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
