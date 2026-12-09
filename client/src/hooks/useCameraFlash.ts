// 단속카메라 빨간 깜빡임 (티맵처럼)
//   1) 카메라에 다가갈 때 단계마다 한 번 짧게 빨갛게 깜빡: 600m · 300m 앞 (시속 80km 이상이면 1km 앞도)
//      → 속도를 지키고 있어도 '앞에 카메라'를 눈으로 알 수 있어요
//   2) 카메라 600m 앞부터 지나칠 때까지 제한속도를 넘으면, 속도를 줄일 때까지 계속 깜빡
//      (같으면 괜찮고 1이라도 넘으면 깜빡. 예전엔 코칭 카드가 떠 있을 때만 봐서 놓치는 일이 있었어요)
import { useEffect, useRef } from 'react'
import type { Upcoming } from '../lib/coaching'

const OVERSPEED_M = 600
const PASSED_M = -15 // 카메라를 이만큼 지나면 끝

export function cameraFlashStages(speedKmh: number) {
  return speedKmh >= 80 ? [1000, 600, 300] : [600, 300]
}

/** 깜빡일 단계에 들어오면 flash() 를 한 번 부르고, 과속 중이면 true */
export function useCameraFlash(upcoming: Upcoming[], speedKmh: number, displayKmh: number, flash: () => void) {
  const cams = upcoming.filter((u) => u.point.type === 'CAMERA' && u.distM > PASSED_M).sort((a, b) => a.distM - b.distM)
  const near = cams[0] ?? null

  // 1) 단계 깜빡임: 들어온 가장 안쪽 단계만 (한꺼번에 여러 단계를 지나도 한 번)
  const stage = near && near.distM > 0 ? cameraFlashStages(speedKmh).filter((m) => near.distM <= m).pop() ?? null : null
  const key = near && stage ? `${near.point.id}:${stage}` : null
  const done = useRef(new Set<string>())
  const flashRef = useRef(flash)
  flashRef.current = flash
  useEffect(() => {
    if (!key || done.current.has(key)) return
    done.current.add(key)
    flashRef.current()
  }, [key])

  // 2) 과속 깜빡임
  const limit = near && near.distM <= OVERSPEED_M ? Number(near.point.attrs?.limitKmh) || null : null
  return !!limit && displayKmh > limit
}
