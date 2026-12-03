// 티맵 벡터 지도 SDK(Tmapv3)를 한 번만 불러오는 함수 — 주행 · 안심주행 지도(TmapDriveMap)에서만 써요
// - 키는 client/.env 의 VITE_TMAP_APP_KEY (SK open API → TMAP 프로젝트의 App Key)
// - 무료 요금제로 두면 하루 한도(지도보기 10만 건)를 넘어도 그날 호출만 막히고 돈은 나가지 않아요.
//   팀에 키는 하나만 (같은 서비스로 프로젝트를 여러 개 만들면 약관 위반)
//
// 티맵 안내대로 <script src="https://apis.openapi.sk.com/tmap/vectorjs?version=1&appKey=..."> 를 넣으면
// 이 인증 스크립트가 document.write 로 지도 본체 스크립트를 덧붙여요.
// 그런데 우리 앱은 화면이 다 뜬 뒤에 스크립트를 넣어서 document.write 가 막혀요.
// → 인증 스크립트가 쓰려던 내용을 가로채서 그 안의 본체 스크립트 · CSS 를 직접 넣어요.
//   (가로챈 게 없으면 알려진 주소로 직접 넣어요)

/* eslint-disable @typescript-eslint/no-explicit-any */
declare global {
  interface Window {
    Tmapv3?: any
    Tmapvector?: any
  }
}

const AUTH_URL = 'https://apis.openapi.sk.com/tmap/vectorjs?version=1&appKey='
// 가로채기에 실패했을 때 쓰는 본체 주소 — 인증 스크립트처럼 topopentile1~3 중 하나 (2023-12 판)
const FALLBACK_BASE = `https://topopentile${1 + Math.floor(Math.random() * 3)}.tmap.co.kr/scriptSDKV3/`
const FALLBACK_CORE = `${FALLBACK_BASE}tmapjs3.min.js?version=20231206`
const READY_TIMEOUT_MS = 10000

let loading: Promise<any> | null = null

export function hasTmapKey() {
  return Boolean(import.meta.env.VITE_TMAP_APP_KEY)
}

export function loadTmapVector(): Promise<any> {
  if (window.Tmapv3?.Map) return Promise.resolve(window.Tmapv3)
  if (loading) return loading
  const key = import.meta.env.VITE_TMAP_APP_KEY
  if (!key) return Promise.reject(new Error('NO_KEY'))

  const p = (async () => {
    // 1) 인증 스크립트 — 그동안 document.write 를 가로채요
    const written: string[] = []
    const originalWrite = document.write
    document.write = ((...html: string[]) => {
      written.push(html.join(''))
    }) as typeof document.write
    try {
      await addScript(AUTH_URL + encodeURIComponent(key))
    } finally {
      document.write = originalWrite
    }

    // 2) 본체 스크립트
    if (!window.Tmapv3?.Map) {
      const html = written.join('\n')
      const scripts = [...html.matchAll(/<script[^>]*\ssrc=["']([^"']+)["']/gi)].map((m) => m[1])
      const styles = [...html.matchAll(/<link[^>]*\shref=["']([^"']+)["']/gi)].map((m) => m[1]).filter((h) => /\.css/i.test(h))
      if (scripts.length) {
        styles.forEach(addStyle)
        for (const src of scripts) await addScript(src)
      } else if (document.querySelector('script[src*="tmapjs3"]')) {
        // 인증 스크립트가 본체를 직접 붙였으면 다 받을 때까지 기다리기만 해요 (아래 3)
      } else {
        // 알려진 방식: 본체가 자기 파일 위치를 Tmapvector._getScriptLocation() 으로 찾아요
        window.Tmapvector ??= { _getScriptLocation: () => FALLBACK_BASE, VERSION_NUMBER: 1.0 }
        addStyle(`${FALLBACK_BASE}vsm.css`)
        await addScript(FALLBACK_CORE)
      }
    }

    // 3) Tmapv3.Map 이 생길 때까지 기다려요
    await waitFor(() => Boolean(window.Tmapv3?.Map), READY_TIMEOUT_MS)
    return window.Tmapv3
  })()
  loading = p
  p.catch(() => {
    if (loading === p) loading = null
  })
  return p
}

function addScript(src: string) {
  return new Promise<void>((resolve, reject) => {
    const s = document.createElement('script')
    s.src = src
    s.async = false // 넣은 순서대로 실행
    s.onload = () => resolve()
    // 키가 틀리거나, 무료 한도를 넘었거나, 인터넷이 끊기면 여기로 와요
    s.onerror = () => {
      s.remove()
      reject(new Error('LOAD_FAIL'))
    }
    document.head.appendChild(s)
  })
}

function addStyle(href: string) {
  if (document.querySelector(`link[href="${href}"]`)) return
  const l = document.createElement('link')
  l.rel = 'stylesheet'
  l.href = href
  document.head.appendChild(l)
}

function waitFor(ok: () => boolean, timeoutMs: number) {
  return new Promise<void>((resolve, reject) => {
    const started = Date.now()
    const tick = () => {
      if (ok()) return resolve()
      if (Date.now() - started > timeoutMs) return reject(new Error('TIMEOUT'))
      setTimeout(tick, 100)
    }
    tick()
  })
}

/* ---------- Tmapv3 값 꺼내기 (버전마다 lat() · getLat() · _lat 등 모양이 달라서) ---------- */
export function latOf(p: any): number {
  if (!p) return 0
  if (typeof p.lat === 'function') return p.lat()
  if (typeof p.getLat === 'function') return p.getLat()
  return p._lat ?? p.lat ?? p.latitude
}
export function lngOf(p: any): number {
  if (!p) return 0
  if (typeof p.lng === 'function') return p.lng()
  if (typeof p.getLng === 'function') return p.getLng()
  return p._lng ?? p.lng ?? p.longitude
}
export function xOf(p: any): number {
  return typeof p?.getX === 'function' ? p.getX() : (p?.x ?? p?._x ?? 0)
}
export function yOf(p: any): number {
  return typeof p?.getY === 'function' ? p.getY() : (p?.y ?? p?._y ?? 0)
}
