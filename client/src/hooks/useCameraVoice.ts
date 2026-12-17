// 단속카메라 위치 음성: 앞에 있는 단속카메라를 '길안내 음성'으로 한 번씩 알려요.
//   "300미터 앞, 과속 단속 카메라가 있습니다. 제한속도 50킬로미터입니다."
// 주행 화면(경로 위 카메라)과 안심주행 화면(진행 방향 앞 카메라)이 같이 써요.
// 코칭 음성을 꺼도 길안내 음성이 켜져 있으면 들려요.
import { useEffect, useRef } from 'react'
import { cameraAnnounceM, cameraVoice, type Upcoming } from '../lib/coaching'
import { speak } from '../lib/voice'

const AGAIN_MS = 10 * 60 * 1000 // 같은 카메라는 10분 안에 다시 알리지 않아요 (재탐색 · 신호 대기 등)
const RECENT_MS = 15_000 // 이 안에 알린 카메라는 코칭 음성이 위치를 다시 말하지 않게
const CAMERA_GAP_MS = 8_000 // 다른 카메라라도 이 간격 안에서는 연달아 읽지 않아요

/**
 * @returns said(id): 그 카메라를 방금(15초 안에) 길안내 음성으로 알렸는지
 */
export function useCameraVoice(upcoming: Upcoming[], speedKmh: number, on: boolean, volume: number) {
  const said = useRef(new Map<string, number>()) // 카메라 id → 알린 시각
  const lastSpokeAt = useRef(0)
  const reach = cameraAnnounceM(speedKmh)
  const now = Date.now()
  // 알릴 거리 안에 들어온 카메라 중 가장 가까운 것 (30m 안쪽은 너무 늦어서 건너뛰어요)
  const cam =
    upcoming
      .filter((u) => u.point.type === 'CAMERA' && u.distM > 30 && u.distM <= reach)
      .filter((u) => now - (said.current.get(u.point.id) ?? -Infinity) > AGAIN_MS)
      .sort((a, b) => a.distM - b.distM)[0] ?? null
  const camId = cam?.point.id ?? null

  useEffect(() => {
    if (!cam || !on || volume <= 0) return
    const ts = Date.now()
    if (ts - lastSpokeAt.current < CAMERA_GAP_MS) return
    lastSpokeAt.current = ts
    said.current.set(cam.point.id, ts)
    speak(cameraVoice(cam.point, cam.distM), volume)
    // 새 카메라가 알릴 거리에 들어올 때만
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [camId, on])

  return (id: string) => Date.now() - (said.current.get(id) ?? -Infinity) < RECENT_MS
}
