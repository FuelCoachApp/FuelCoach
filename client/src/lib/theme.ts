// 테마 — 다크 / 라이트 / 사용자 설정(바탕 밝기 + 강조색을 직접 고르기)
// <html data-theme> 와 CSS 변수(--mint 등)를 바꿔서 앱 전체에 바로 반영해요. 주행 화면은 항상 다크예요.
import { createStore } from './store'

export type ThemeMode = 'dark' | 'light' | 'custom'
export type Theme = { mode: ThemeMode; base: 'dark' | 'light'; accent: string }

export const DEFAULT_ACCENT = '#2cc7b4'
export const ACCENT_PRESETS = [
  { name: '민트', value: '#2cc7b4' },
  { name: '그린', value: '#4cc46a' },
  { name: '스카이', value: '#4aa8f0' },
  { name: '라벤더', value: '#8b7cf6' },
  { name: '핑크', value: '#f06ba8' },
  { name: '코랄', value: '#f27b5b' },
  { name: '옐로', value: '#f2c14e' },
  { name: '실버', value: '#a9b7c3' },
]

export const themeStore = createStore<Theme>('soz.theme', { mode: 'dark', base: 'dark', accent: DEFAULT_ACCENT })

const hex = (v: string) => /^#[0-9a-f]{6}$/i.test(v)
function rgb(v: string): [number, number, number] {
  const n = parseInt(v.slice(1), 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}
/** 강조색 위 글자색: 밝은 색이면 진한 글자, 어두운 색이면 흰 글자 */
function onColor(v: string) {
  const [r, g, b] = rgb(v).map((c) => {
    const s = c / 255
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  })
  const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b
  return lum > 0.35 ? '#15212c' : '#ffffff'
}

export function applyTheme(t: Theme = themeStore.get()) {
  const root = document.documentElement
  const base = t.mode === 'custom' ? t.base : t.mode
  root.dataset.theme = base
  const accentVars = ['--mint', '--on-mint', '--mint-tint']
  if (t.mode === 'custom' && hex(t.accent)) {
    const [r, g, b] = rgb(t.accent)
    root.style.setProperty('--mint', t.accent)
    root.style.setProperty('--on-mint', onColor(t.accent))
    root.style.setProperty('--mint-tint', `rgba(${r}, ${g}, ${b}, ${base === 'light' ? 0.12 : 0.14})`)
  } else {
    accentVars.forEach((v) => root.style.removeProperty(v))
  }
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', base === 'light' ? '#f3f5f7' : '#15212c')
}

export function updateTheme(patch: Partial<Theme>) {
  themeStore.set((t) => ({ ...t, ...patch }))
  applyTheme()
}

// 앱을 켤 때 저장된 테마를 바로 적용 (main.tsx 에서 import)
if (typeof document !== 'undefined') applyTheme()
