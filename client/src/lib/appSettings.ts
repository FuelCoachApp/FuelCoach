// 앱 설정 — 설정 화면에서 바꾸면 주행 · 도착 화면에 바로 반영돼요 (기기에 저장)
import { createStore } from './store'

export const appSettings = createStore('soz.appSettings', {
  /** 주행 중 화면 켜두기 (Screen Wake Lock) */
  keepScreenOn: true,
  /** 도착하면 10초 뒤 리포트로 자동 이동 */
  autoReport: true,
  /**
   * 주행 지도 방향: true 면 북쪽이 위(지도 글자가 똑바로), false 면 진행 방향이 위(티맵처럼 지도가 돌아요).
   * 카카오 지도는 글자가 지도 그림에 박혀 있어서, 지도를 돌리면 글자도 같이 돌아가요.
   */
  mapNorthUp: false,
})

export function updateAppSettings(patch: Partial<ReturnType<typeof appSettings.get>>) {
  appSettings.set((s) => ({ ...s, ...patch }))
}
