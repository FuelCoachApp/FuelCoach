// 앱 설정 — 설정 화면에서 바꾸면 주행 · 도착 화면에 바로 반영돼요 (기기에 저장)
import { createStore } from './store'

export const appSettings = createStore('soz.appSettings', {
  /** 주행 중 화면 켜두기 (Screen Wake Lock) */
  keepScreenOn: true,
  /** 도착하면 10초 뒤 리포트로 자동 이동 */
  autoReport: true,
})

export function updateAppSettings(patch: Partial<ReturnType<typeof appSettings.get>>) {
  appSettings.set((s) => ({ ...s, ...patch }))
}
