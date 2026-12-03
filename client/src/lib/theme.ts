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

/* ---------- 색 계산 (HSL) ---------- */
function toHsl(v: string): [number, number, number] {
  const [r, g, b] = rgb(v).map((c) => c / 255)
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  const l = (max + min) / 2
  if (max === min) return [0, 0, l * 100]
  const d = max - min
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min)
  const h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4
  return [h * 60, s * 100, l * 100]
}
function fromHsl(h: number, s: number, l: number) {
  const S = s / 100
  const L = l / 100
  const k = (n: number) => (n + h / 30) % 12
  const a = S * Math.min(L, 1 - L)
  const f = (n: number) => Math.round(255 * (L - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)))))
  return `#${[f(0), f(8), f(4)].map((x) => x.toString(16).padStart(2, '0')).join('')}`
}
/**
 * 강조색으로 카드 배경색을 만들어요 — 기본 테마의 초록 카드와 같은 명도·채도 느낌으로 색상(H)만 바꿔요.
 *   --green-card: 누적 기록 · 결과 · 선택된 카드 (다크 #1f3a30 / 라이트 #e2f4ee 와 비슷한 밝기)
 *   --teal-card : 평균 연비 강조 카드 (다크 #1f6b63 / 라이트 #c9ece6 와 비슷한 밝기)
 * 회색처럼 채도가 낮은 강조색이면 카드도 그만큼 차분하게 (채도를 강조색보다 높이지 않아요)
 */
function cardColors(accent: string, base: 'dark' | 'light') {
  const [h, s] = toHsl(accent)
  const sat = (target: number) => Math.min(target, s)
  return base === 'light'
    ? { green: fromHsl(h, sat(45), 92), teal: fromHsl(h, sat(45), 85) }
    : { green: fromHsl(h, sat(30), 17), teal: fromHsl(h, sat(55), 27) }
}

export function applyTheme(t: Theme = themeStore.get()) {
  const root = document.documentElement
  const base = t.mode === 'custom' ? t.base : t.mode
  root.dataset.theme = base
  const accentVars = ['--mint', '--on-mint', '--mint-tint', '--green-card', '--teal-card']
  if (t.mode === 'custom' && hex(t.accent)) {
    const [r, g, b] = rgb(t.accent)
    const cards = cardColors(t.accent, base)
    root.style.setProperty('--mint', t.accent)
    root.style.setProperty('--on-mint', onColor(t.accent))
    root.style.setProperty('--mint-tint', `rgba(${r}, ${g}, ${b}, ${base === 'light' ? 0.12 : 0.14})`)
    root.style.setProperty('--green-card', cards.green)
    root.style.setProperty('--teal-card', cards.teal)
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
