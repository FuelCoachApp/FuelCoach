// 배포한 서버(Render 무료)는 15분 동안 아무도 안 쓰면 잠들고, 깨어나는 데 1분쯤 걸려요.
// 앱을 열 때 서버를 미리 깨우고, 늦으면 위에 '서버를 깨우는 중'이라고 알려 줘요. (내 컴퓨터 서버면 바로 끝나서 안 보여요)
import { useEffect, useState } from 'react'
import { API_BASE } from '../../lib/auth'
import './serverWake.css'

const SHOW_AFTER_MS = 2500 // 이보다 늦으면 안내를 띄워요
const GIVE_UP_MS = 90_000

export function ServerWake() {
  const [state, setState] = useState<'idle' | 'waking' | 'fail'>('idle')
  useEffect(() => {
    let done = false
    const slow = setTimeout(() => !done && setState('waking'), SHOW_AFTER_MS)
    fetch(`${API_BASE}/api/health`, { signal: AbortSignal.timeout(GIVE_UP_MS) })
      .then((res) => {
        done = true
        setState(res.ok ? 'idle' : 'fail')
      })
      .catch(() => {
        done = true
        setState('fail')
      })
    return () => {
      done = true
      clearTimeout(slow)
    }
  }, [])
  useEffect(() => {
    if (state !== 'fail') return
    const t = setTimeout(() => setState('idle'), 6000)
    return () => clearTimeout(t)
  }, [state])

  if (state === 'idle') return null
  return (
    <div className={`server-wake ${state === 'fail' ? 'server-wake--fail' : ''}`} role="status" aria-live="polite">
      {state === 'waking' ? (
        <>
          <span className="server-wake__dot" aria-hidden="true" />
          서버를 깨우는 중이에요 · 처음 한 번은 1분쯤 걸려요
        </>
      ) : (
        '서버에 연결하지 못했어요 · 인터넷 연결을 확인해 주세요'
      )}
    </div>
  )
}
