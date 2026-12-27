// 앱 설정 — 설정 화면에서 바꾸면 주행 · 도착 화면에 바로 반영돼요 (기기에 저장)
import { createStore } from './store'

export const appSettings = createStore('soz.appSettings', {
  /** 주행 중 화면 켜두기 (Screen Wake Lock) */
  keepScreenOn: true,
  /** 도착하면 10초 뒤 리포트로 자동 이동 */
  autoReport: true,
  /** 주행 · 안심주행 지도를 카카오 지도로 보기 (기본: 티맵 벡터 지도. 카카오는 지도를 돌리면 글자가 같이 기울어요) */
  driveMapKakao: false,
  /** 화면 속도를 계기판에 맞춰 올리는 비율(%). GPS 속도는 실제 속도라 계기판보다 3~6% 낮아요. 0 = GPS 그대로 */
  speedoPct: 5,
  /** 주행 화면 지도 기울기(도): 0 = 위에서 똑바로, 30 = 살짝, 45 = 많이 */
  drivePitch: 30,
  /** 주행 중 자동 확대 · 기울기 (빠르면 멀리 · 회전 앞에선 가까이 · 멈추면 가까이 — hooks/useAutoCamera) */
  autoCamera: true,
  /** 직진으로 지나는 신호 교차로를 시속 50km 이상일 때 '앞 신호 교차로'라고 짧게 알려 줘요 */
  signalVoice: true,
})

export function updateAppSettings(patch: Partial<ReturnType<typeof appSettings.get>>) {
  appSettings.set((s) => ({ ...s, ...patch }))
}
