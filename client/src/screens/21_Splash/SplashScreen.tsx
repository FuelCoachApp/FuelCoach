// [프레임] 로딩 화면  |  주소: /splash
// 앱을 켜면 처음 보이는 화면. 로고 아래 '알고 계셨나요?' 팁을 보여줘요.
import { useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import { mockTips } from '../../mocks/data'
import { isLoggedIn, needsGuide } from '../../lib/auth'
import './SplashScreen.css'
import { MainScreen, preloadWhenIdle } from '../lazyScreens'

const SPLASH_MS = 2500

export function SplashScreen() {
  const navigate = useNavigate()

  // 로딩 화면이 떠 있는 동안 다음 화면(메인) 코드를 미리 받아요
  useEffect(() => {
    if (isLoggedIn()) preloadWhenIdle(MainScreen)
  }, [])

  useEffect(() => {
    // 로그인 토큰이 있으면 메인, 없으면 로그인
    //   가입하고 사용 가이드를 아직 안 본 사람(가이드 도중 앱을 닫은 경우 등)은 가이드부터
    const t = setTimeout(() => navigate(!isLoggedIn() ? '/login' : needsGuide() ? '/guide/1' : '/main', { replace: true }), SPLASH_MS)
    return () => clearTimeout(t)
  }, [navigate])

  return (
    <main className="screen splash">
      <div className="splash__center">
        {/* 앱 로고 (client/public/logo.png — 둥근 흰 판 + 잎 모양, 모서리는 투명) */}
        <img className="splash__logo" src="/logo.png" alt="연비 코칭" width={112} height={112} />
      </div>
      <section className="splash__tips" aria-label="알고 계셨나요?">
        <p className="splash__tips-title">알고 계셨나요?</p>
        {mockTips.map((t) => (
          <div key={t.tag} className="splash__tip">
            <span className="splash__tag">{t.tag}</span>
            <p>{t.text}</p>
          </div>
        ))}
      </section>
    </main>
  )
}
