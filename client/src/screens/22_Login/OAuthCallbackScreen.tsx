// [프레임] 간편 로그인 콜백  |  주소: /auth/callback/:provider (kakao · naver · google)
// 소셜 로그인 화면에서 돌아온 인가 코드(code)를 서버에 보내 JWT 를 발급받고 앱으로 이동해요.
import { useEffect, useRef, useState } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { Button, InfoNote, Screen } from '../../components/ui'
import { completeSocialLogin, getRememberPref, SOCIAL_LABEL, type SocialProvider } from '../../lib/auth'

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
    const from = pending?.from
    const redirectUri = `${window.location.origin}/auth/callback/${provider}`

    completeSocialLogin(provider, { code, state, redirectUri, remember })
      .then(({ isNew }) => {
        if (isNew) {
          navigate('/car/new', { replace: true })
          return
        }
        navigate(from && from !== '/login' ? from : '/main', { replace: true })
      })
      .catch((err: Error) => {
        setError(err.message || `${SOCIAL_LABEL[provider]} 로그인에 실패했어요.`)
      })
  }, [provider, params, navigate])

  const label = isProvider(provider) ? SOCIAL_LABEL[provider] : '간편'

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
