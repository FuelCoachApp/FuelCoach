// [프레임] 간편 로그인 콜백  |  주소: /auth/callback/:provider (kakao · naver · google)
// 소셜 로그인 화면에서 돌아온 인가 코드(code)를 서버에 보내 JWT 를 발급받고 앱으로 이동해요.
// 이 간편 로그인이 아직 어느 회원에도 연결 안 됐으면 고르게 해요:
//   이미 앱 아이디로 가입했어요 → 아이디 · 비밀번호로 한 번 연결 (다음부터는 간편 로그인으로 바로 로그인, 처음 가입 절차 없이)
//   처음이에요 → 새로 가입 (내 차 설정부터)
import { useEffect, useRef, useState } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { Button, InfoNote, Screen, TextField } from '../../components/ui'
import {
  completeSocialLogin, getRememberPref, linkSocialAccount, socialSignup, SOCIAL_LABEL, type SocialLinkNeeded, type SocialProvider,
} from '../../lib/auth'

const PENDING_KEY = 'soz.oauthPending'

function isProvider(v?: string): v is SocialProvider {
  return v === 'kakao' || v === 'naver' || v === 'google'
}

export function OAuthCallbackScreen() {
  const { provider } = useParams()
  const [params] = useSearchParams()
  const navigate = useNavigate()
  const started = useRef(false)
  const [error, setError] = useState('')
  const [link, setLink] = useState<SocialLinkNeeded | null>(null)
  const [from, setFrom] = useState<string | undefined>(undefined)

  useEffect(() => {
    if (started.current) return
    started.current = true

    if (!isProvider(provider)) {
      setError('지원하지 않는 간편 로그인 주소예요.')
      return
    }

    const oauthError = params.get('error')
    if (oauthError) {
      const desc = params.get('error_description')
      navigate('/login', {
        replace: true,
        state: {
          notice:
            oauthError === 'access_denied'
              ? `${SOCIAL_LABEL[provider]} 로그인이 취소됐어요.`
              : desc || `${SOCIAL_LABEL[provider]} 로그인에 실패했어요.`,
        },
      })
      return
    }

    const code = params.get('code') || ''
    const state = params.get('state') || ''
    // 인가 코드는 한 번만 쓸 수 있어요 — 주소창에서 지워서 새로고침 · 뒤로 가기로 같은 코드를 또 보내지 않게
    //   (또 보내면 카카오가 'authorization code not found' 로 거절해요)
    if (code) window.history.replaceState(window.history.state, '', `/auth/callback/${provider}`)
    const usedKey = 'soz.oauthUsedCode'
    if (code && sessionStorage.getItem(usedKey) === code) {
      setError('이미 처리한 로그인이에요. 간편 로그인 버튼을 다시 눌러 주세요.')
      return
    }
    if (code) sessionStorage.setItem(usedKey, code)

    let pending: { state?: string; provider?: string; remember?: boolean; from?: string } | null = null
    try {
      pending = JSON.parse(sessionStorage.getItem(PENDING_KEY) || 'null')
      sessionStorage.removeItem(PENDING_KEY)
    } catch {
      pending = null
    }

    if (!code) {
      setError('인증 코드가 전달되지 않았어요. 다시 로그인해 주세요.')
      return
    }
    if (pending?.state && state && pending.state !== state) {
      setError('로그인 요청 정보가 일치하지 않아요. 보안을 위해 다시 시도해 주세요.')
      return
    }

    const remember = typeof pending?.remember === 'boolean' ? pending.remember : getRememberPref()
    const back = pending?.from
    setFrom(back)
    const redirectUri = `${window.location.origin}/auth/callback/${provider}`

    completeSocialLogin(provider, { code, state, redirectUri, remember })
      .then((r) => {
        if (r.link) {
          setLink(r.link)
          return
        }
        if (r.isNew) {
          navigate('/car/new', { replace: true })
          return
        }
        navigate(back && back !== '/login' ? back : '/main', { replace: true })
      })
      .catch((err: Error) => {
        setError(err.message || `${SOCIAL_LABEL[provider]} 로그인에 실패했어요.`)
      })
  }, [provider, params, navigate])

  const label = isProvider(provider) ? SOCIAL_LABEL[provider] : '간편'

  if (link) {
    return (
      <SocialLinkChoice
        link={link}
        label={label}
        onDone={(isNew) => navigate(isNew ? '/car/new' : from && from !== '/login' ? from : '/main', { replace: true })}
        onCancel={() => navigate('/login', { replace: true })}
      />
    )
  }

  return (
    <Screen padded>
      <div style={{ flex: 1, display: 'flex', flexDirection: 'column', justifyContent: 'center', gap: 16 }}>
        {error ? (
          <>
            <InfoNote warn>{error}</InfoNote>
            <Button variant="outline-mint" onClick={() => navigate('/login', { replace: true })}>
              로그인 화면으로 돌아가기
            </Button>
          </>
        ) : (
          <p className="page-desc" style={{ textAlign: 'center' }}>
            {label} 계정으로 로그인하는 중이에요…
          </p>
        )}
      </div>
    </Screen>
  )
}

/* ---------------- 기존 계정 연결 · 새로 가입 고르기 ---------------- */
function SocialLinkChoice({
  link, label, onDone, onCancel,
}: { link: SocialLinkNeeded; label: string; onDone: (isNew: boolean) => void; onCancel: () => void }) {
  // 같은 이메일로 비밀번호 있는 계정이 있으면 연결 칸을 먼저 열어 둬요
  const [mode, setMode] = useState<'choose' | 'link'>(link.emailHint?.hasPassword ? 'link' : 'choose')
  const [loginId, setLoginId] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState<'link' | 'signup' | null>(null)
  const [error, setError] = useState('')
  const hint = link.emailHint

  const handleLink = async () => {
    if (!loginId.trim() || !password) return setError('아이디와 비밀번호를 입력해 주세요.')
    setBusy('link')
    setError('')
    try {
      await linkSocialAccount(link, loginId.trim(), password)
      onDone(false)
    } catch (err) {
      setError((err as Error).message || '연결하지 못했어요.')
    } finally {
      setBusy(null)
    }
  }
  const handleSignup = async () => {
    setBusy('signup')
    setError('')
    try {
      const r = await socialSignup(link)
      onDone(r.isNew)
    } catch (err) {
      setError((err as Error).message || '가입하지 못했어요.')
    } finally {
      setBusy(null)
    }
  }

  return (
    <Screen padded>
      <div style={{ flex: 1, display: 'flex', flexDirection: 'column', justifyContent: 'center', gap: 14 }}>
        <h1 className="page-title" style={{ margin: 0 }}>이미 FuelCoach 계정이 있나요?</h1>
        <p className="page-desc" style={{ margin: 0 }}>
          {label} 계정으로 처음 로그인했어요. 앱 아이디로 가입한 계정이 있으면 한 번만 연결해 주세요. 다음부터는 {label}로 바로 로그인돼요.
        </p>
        {hint && (
          <InfoNote>
            {hint.email} 로 가입한 계정이 있어요.
            {hint.hasPassword ? ' 그 계정의 아이디(또는 이메일) · 비밀번호로 연결해 주세요.' : ` 그 계정은 ${SOCIAL_LABEL[hint.via as SocialProvider] ?? '다른 간편 로그인'}으로 가입했어요 — 그쪽으로 로그인해 주세요.`}
          </InfoNote>
        )}

        {mode === 'link' ? (
          <>
            <TextField label="아이디 또는 이메일" value={loginId} onChange={setLoginId} autoComplete="username" />
            <TextField label="비밀번호" type="password" value={password} onChange={setPassword} autoComplete="current-password" />
            {error && <InfoNote warn>{error}</InfoNote>}
            <Button variant="primary" loading={busy === 'link'} onClick={handleLink}>
              연결하고 로그인
            </Button>
            <Button variant="secondary" disabled={!!busy} onClick={() => setMode('choose')}>
              뒤로
            </Button>
          </>
        ) : (
          <>
            {error && <InfoNote warn>{error}</InfoNote>}
            <Button variant="primary" onClick={() => setMode('link')}>
              네, 있어요 · 기존 계정에 연결
            </Button>
            <Button variant="outline-mint" loading={busy === 'signup'} onClick={handleSignup}>
              처음이에요 · {label}로 새로 가입
            </Button>
            <Button variant="secondary" disabled={!!busy} onClick={onCancel}>
              취소
            </Button>
          </>
        )}
      </div>
    </Screen>
  )
}
