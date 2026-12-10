// 주행 화면 가장자리에서 스며드는 강조 (카카오 지도 · 새 주행 지도가 같이 써요)
//   coach 초록 한 번(코칭 시작) · coach-hold 초록 계속(코칭 카드가 떠 있는 동안) · guide 초록(회전 직전)
//   camera 빨강(단속카메라 과속 — 이것만 빨강)
import { useEffect, useState } from 'react'

export type Emphasis = 'none' | 'coach' | 'coach-hold' | 'camera' | 'guide'

/** emphasisKey 가 바뀌면 같은 색 강조라도 처음부터 다시 퍼지게 해요 (알림이 새로 뜰 때마다) */
export function MapEmphasis({ emphasis, emphasisKey = 0 }: { emphasis: Emphasis; emphasisKey?: number }) {
  // 강조는 꺼질 때도 가장자리로 스르륵 빠지게, 잠깐 남겨 두고 사라지는 애니메이션을 줘요
  const [shown, setShown] = useState<Emphasis>(emphasis)
  const [leaving, setLeaving] = useState(false)
  useEffect(() => {
    if (emphasis !== 'none') {
      setShown(emphasis)
      setLeaving(false)
      return
    }
    setLeaving(true)
    const t = setTimeout(() => {
      setShown('none')
      setLeaving(false)
    }, 700)
    return () => clearTimeout(t)
  }, [emphasis, emphasisKey])

  if (shown === 'none') return null
  return <div key={`${shown}-${emphasisKey}`} className={`map__emphasis map__emphasis--${shown} ${leaving ? 'map__emphasis--out' : ''}`} />
}
