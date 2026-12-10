// 단속카메라 빨간 깜빡임
//   카메라 600m 앞부터 지나칠 때까지 제한속도를 넘으면, 속도를 줄일 때까지 계속 빨갛게 깜빡
//   (같으면 괜찮고 1이라도 넘으면 깜빡. 제한속도를 지키고 있으면 깜빡이지 않아요 — 카메라 위치는 음성으로 알려요)
import type { Upcoming } from '../lib/coaching'

const OVERSPEED_M = 600
const PASSED_M = -15 // 카메라를 이만큼 지나면 끝

/** 카메라 600m 안에서 과속 중이면 true */
export function useCameraFlash(upcoming: Upcoming[], displayKmh: number) {
  const cams = upcoming.filter((u) => u.point.type === 'CAMERA' && u.distM > PASSED_M).sort((a, b) => a.distM - b.distM)
  const near = cams[0] ?? null

  const limit = near && near.distM <= OVERSPEED_M ? Number(near.point.attrs?.limitKmh) || null : null
  return !!limit && displayKmh > limit
}
