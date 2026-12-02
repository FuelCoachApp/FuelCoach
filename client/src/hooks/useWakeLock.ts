// 주행 중 화면 켜두기 — 설정 '주행 중 화면 켜두기'가 켜져 있으면 화면이 꺼지지 않게 해요 (Screen Wake Lock API).
// 다른 앱에 갔다 오면 브라우저가 풀어 버려서, 화면으로 돌아올 때 다시 요청해요.
import { useEffect } from 'react'

type WakeLockSentinelLike = { release: () => Promise<void>; released?: boolean }

export function useWakeLock(enabled: boolean) {
  useEffect(() => {
    const wl = (navigator as Navigator & { wakeLock?: { request: (t: 'screen') => Promise<WakeLockSentinelLike> } }).wakeLock
    if (!enabled || !wl) return
    let lock: WakeLockSentinelLike | null = null
    let cancelled = false
    const acquire = async () => {
      try {
        const l = await wl.request('screen')
        if (cancelled) l.release().catch(() => {})
        else lock = l
      } catch {
        /* 배터리 절약 모드 등으로 거절되면 그냥 넘어가요 */
      }
    }
    const onVisible = () => {
      if (document.visibilityState === 'visible' && (!lock || lock.released)) acquire()
    }
    acquire()
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      cancelled = true
      document.removeEventListener('visibilitychange', onVisible)
      lock?.release().catch(() => {})
    }
  }, [enabled])
}
