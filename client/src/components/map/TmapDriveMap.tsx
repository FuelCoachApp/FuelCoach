// 티맵 벡터 지도 (Tmapv3) — 주행 · 안심주행 화면 전용이에요. DriveMap.tsx 가 불러요.
//   - 티맵 앱처럼 지도를 진짜로 돌려서(bearing) 진행 방향이 위로 와도 글자가 똑바로 서 있어요.
//     (카카오 지도 JS는 글자까지 그려진 그림 조각이라, CSS로 돌리면 글자가 같이 기울었어요)
//   - 받는 값은 카카오 지도(MapView)와 같아요. 카카오 '레벨'은 화면 1px 당 거리로 바꿔서 확대 수준을 맞춰요.
//   - 다크 테마는 티맵 야간 지도(NIGHT), 라이트는 일반 지도(ROAD)
//   - 장소 검색 · 길찾기는 그대로 카카오예요. 이 파일은 바탕 지도만 바꿔요.
//
// Tmapv3 는 공식 타입이 없어서 any 로 다뤄요. 쓰는 기능만 골라 썼어요:
//   Map(setCenter · getCenter · setZoom · getZoom · setBearing · getBearing · setMapType · screenToReal · on · off · destroy)
//   LatLng · Point · Marker(iconHTML) · Polyline
import { darken, runCoachWave } from '../../lib/coachWave'
import { CoachWaveCanvas } from './CoachWaveCanvas'
import { MapLaneChip } from './MapLaneChip'
import { MapTurnSign } from './MapTurnSign'
import { MapCarOverlay } from './MapCarOverlay'
import { MapHtmlOverlay, coachMarkerItems, type MapHtmlItem } from './MapMarkersOverlay'
import { useEffect, useMemo, useRef, useState } from 'react'
import { themeStore } from '../../lib/theme'
import { continuousDeg, cumulative, distanceM, pointAlong, projectOnPath } from '../../lib/geo'
import { latOf, lngOf, loadTmapVector } from '../../lib/tmapVector'
import { DEFAULT_CENTER, ROUTE_PADDING, markerHTML, priceTagHtml, getLastKnownLocation, routeColor, routeEndOf, routePointHtml, trafficColor, type LngLat } from './MapView'
import { MapEmphasis } from './MapEmphasis'
import { appSettings } from '../../lib/appSettings'
import type { DriveMapProps } from './DriveMap'

/* eslint-disable @typescript-eslint/no-explicit-any */

type Props = DriveMapProps & {
  /** 티맵 지도를 못 띄웠을 때 (키 오류 · 무료 한도 초과 · 인터넷 · 시간 초과) → 카카오 지도로 바꿔요 */
  onFail: (reason: string) => void
}

/** 이 시간 안에 지도가 안 뜨면 카카오 지도로 바꿔요 */
const LOAD_TIMEOUT_MS = 12000
/** 주행 중 지도를 뒤로 눕히는 각도(도). 티맵 · 카카오내비처럼 차 뒤에서 비스듬히 내려다보는 모습.
 *  티맵은 각도를 공개하지 않아서, 내비 앱들이 흔히 쓰는 45도로 잡았어요 (0 = 위에서 똑바로 내려다보기) */
export const DRIVE_PITCH_DEG = 45
/** 따라가기를 처음 시작할 때 지도 가운데가 내 차에서 이보다 멀면 미끄러지지 않고 바로 옮겨요 */
const JUMP_IF_FARTHER_M = 300
/** 카카오 레벨 → 화면 1px 당 m (레벨 3 ≈ 1m, 한 단계마다 두 배) */
const levelMpp = (level: number) => 2 ** (level - 3)
const M_PER_DEG_LAT = 110540
const mPerDegLng = (lat: number) => Math.cos((lat * Math.PI) / 180) * 111320
/** Web Mercator Y (도 단위, X 경도와 같은 등방 축척 — 기울어진 지도 원근 변환이 전 줌에서 정확해요) */
const mercY = (lat: number) => Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360)) * (180 / Math.PI)
const MERC_SCALE = 111320

let seq = 0

/** 네 점 짝(from → to)으로 평면 원근 변환(호모그래피) 3×3 을 구해요 (마지막 칸 1). 못 풀면 null */
function homography(from: [number, number][], to: [number, number][]): number[] | null {
  const A: number[][] = []
  for (let i = 0; i < 4; i++) {
    const [x, y] = from[i]
    const [u, v] = to[i]
    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y, u])
    A.push([0, 0, 0, x, y, 1, -v * x, -v * y, v])
  }
  // 가우스 소거 (8×8)
  for (let c = 0; c < 8; c++) {
    let piv = c
    for (let r = c + 1; r < 8; r++) if (Math.abs(A[r][c]) > Math.abs(A[piv][c])) piv = r
    if (Math.abs(A[piv][c]) < 1e-12) return null
    ;[A[c], A[piv]] = [A[piv], A[c]]
    for (let r = 0; r < 8; r++) {
      if (r === c) continue
      const f = A[r][c] / A[c][c]
      for (let k = c; k < 9; k++) A[r][k] -= f * A[c][k]
    }
  }
  return A.map((row, i) => row[8] / A[i][i])
}

/** 구간 색 배열 → 같은 색이 이어지는 묶음 (점 번호 from ~ to) */
function runsOf(colors: string[]) {
  const runs: { from: number; to: number; color: string }[] = []
  colors.forEach((c, i) => {
    const last = runs[runs.length - 1]
    if (last && last.color === c) last.to = i + 1
    else runs.push({ from: i, to: i + 1, color: c })
  })
  return runs
}

/** [경도, 위도] 에서 bearing(도) 방향으로 m 만큼 간 곳 */
function moveBy([x, y]: LngLat, bearingDeg: number, m: number): LngLat {
  const r = (bearingDeg * Math.PI) / 180
  return [x + (Math.sin(r) * m) / mPerDegLng(y), y + (Math.cos(r) * m) / M_PER_DEG_LAT]
}

const shortest = (d: number) => ((((d % 360) + 540) % 360) - 180)

/** 티맵 안쪽 카메라 — 위치 · 방향 · 확대를 한 번에 '바로' 옮겨요. zoom 은 티맵 공개 함수(getZoom)와 같은 기준 숫자 */
type Engine = { jump: (o: { center?: LngLat; bearing?: number; zoom?: number; pitch?: number }) => void; zoom: boolean }

/**
 * 티맵 지도 안쪽 카메라를 찾아요. (티맵 공개 함수는 setCenter 만 바로 옮기고 setBearing · setZoom 은 천천히 움직이는
 * 애니메이션이라, 프레임마다 부르면 서로 끊겨서 지도가 안 돌거나 뚝뚝 끊겨요)
 *   map.vsmMap().getCamera() 의 jumpTo — 티맵 웹 내비를 만든 다른 프로젝트도 이 카메라(easeTo)로 움직여요.
 *   판마다 이름이 다를 수 있어서 지도 객체 안 다른 곳도 찾아봐요.
 * 찾은 카메라로 10° 돌려 보고 · 위치를 살짝 옮겨 보고 · 확대를 0.5 바꿔 봐서, 티맵 지도(getBearing · getCenter · getZoom)가
 * 정말 그만큼 바뀌는지 확인한 뒤에만 써요. (없으면 null → 공개 함수로)
 */
function findEngine(map: any): Engine | null {
  const safe = <R,>(f: () => R): R | undefined => {
    try {
      return f()
    } catch {
      return undefined
    }
  }
  const candidates: any[] = []
  const seen = new Set<any>()
  const add = (v: any) => {
    if (v && typeof v === 'object' && !(v instanceof Node) && !seen.has(v)) {
      seen.add(v)
      candidates.push(v)
    }
  }
  const vm = safe(() => (typeof map.vsmMap === 'function' ? map.vsmMap() : (map.vsmMap ?? map._data?.vsmMap)))
  add(safe(() => vm?.getCamera?.()))
  add(vm)
  // 그 밖의 속성 두 단계까지 (DOM · 배열은 빼고, 너무 많이는 안 봐요)
  const level1 = safe(() => Object.values(map)) ?? []
  level1.forEach(add)
  for (const v of level1.slice(0, 60)) {
    if (v && typeof v === 'object' && !(v instanceof Node) && !Array.isArray(v)) {
      add(safe(() => (v as any).getCamera?.()))
      ;(safe(() => Object.values(v)) ?? []).slice(0, 60).forEach(add)
    }
  }

  // 찾은 것 중 getCamera() 가 있으면 그 카메라도 후보로 (vsmMap 이 깊이 숨어 있어도)
  for (const v of [...candidates]) add(safe(() => (typeof v.getCamera === 'function' ? v.getCamera() : undefined)))

  const ev = { moveByProgram: true } // 손으로 움직인 게 아니라고 알려요
  const bearing = () => Number(safe(() => map.getBearing())) || 0
  const center = () => {
    const c = safe(() => map.getCenter())
    return [lngOf(c), latOf(c)] as LngLat
  }
  const zoom = () => Number(safe(() => map.getZoom()))
  for (const cam of candidates) {
    if (typeof cam.jumpTo !== 'function') continue
    const found = safe(() => {
      const b0 = bearing()
      const c0 = center()
      cam.jumpTo({ bearing: b0 + 10 }, ev)
      const okB = Math.abs(shortest(bearing() - (b0 + 10))) < 0.5
      cam.jumpTo({ bearing: b0 }, ev)
      if (!okB) return null
      cam.jumpTo({ center: [c0[0] + 0.001, c0[1]] }, ev)
      const okC = Math.abs(center()[0] - (c0[0] + 0.001)) < 0.0002 && Math.abs(center()[1] - c0[1]) < 0.0002
      cam.jumpTo({ center: c0 }, ev)
      if (!okC) return null
      // 확대: 카메라 숫자가 티맵 숫자와 기준이 달라도 '차이'는 같아요 → 차이(offset)를 재 둬요
      //   티맵은 확대를 정수 단위로만 맞추는 것 같아서(0.5 는 안 먹어요) 1 만큼 바꿔 보고 확인해요
      const tr = safe(() => vm?.getTransform?.())
      const z0 = zoom()
      const ez0 = Number(safe(() => tr?.getZoom?.()))
      const offset = Number.isFinite(ez0) ? ez0 - z0 : 0
      cam.jumpTo({ zoom: z0 + offset + 1 }, ev)
      const z1 = zoom()
      const okZ = Math.abs(z1 - (z0 + 1)) < 0.05
      cam.jumpTo({ zoom: z0 + offset }, ev)
      if (import.meta.env.DEV && !okZ) console.info(`[주행 지도] 카메라 확대 확인: ${z0} → ${z1} (기대 ${z0 + 1}) · 확대는 티맵 함수로 해요`)
      const engine: Engine = {
        zoom: okZ,
        jump: (o) => {
          const opt: Record<string, unknown> = {}
          if (o.center) opt.center = o.center
          if (o.bearing !== undefined) opt.bearing = o.bearing
          if (o.zoom !== undefined && okZ) opt.zoom = o.zoom + offset
          if (o.pitch !== undefined) opt.pitch = o.pitch
          cam.jumpTo(opt, ev)
        },
      }
      return engine
    })
    if (found) return found
  }
  return null
}

/** 개발 중: 엔진을 못 찾았을 때 지도 객체 생김새를 콘솔에 남겨요 (다음에 정확히 맞추려고) */
function describeMap(map: any) {
  const keys = (o: any) => {
    try {
      return o && typeof o === 'object' ? Object.keys(o).slice(0, 40) : []
    } catch {
      return []
    }
  }
  const proto = (() => {
    try {
      return Object.getOwnPropertyNames(Object.getPrototypeOf(map)).slice(0, 80)
    } catch {
      return []
    }
  })()
  return { keys: keys(map), data: keys(map?._data), proto }
}

/** 지도에서 떼기 — 지도 종류를 바꾸며 이미 지워졌어도 오류 없이 */
function detach(o: any) {
  try {
    o?.setMap?.(null)
  } catch {
    /* 이미 지워졌어요 */
  }
}

const isDark = () => document.documentElement.dataset.theme !== 'light'

export default function TmapDriveMap({
  emphasis = 'none', emphasisKey = 0, dimmed, path, routePoints, markers, fitRoute = true, fitPadding = ROUTE_PADDING,
  follow, vehicle, onUserDrag, onUserMove, driveView, children, onFail, coachSections, mapLane, roads, traffic, traveledM, mapTurn, priceTags,
}: Props) {
  const rootRef = useRef<HTMLDivElement>(null)
  const boxRef = useRef<HTMLDivElement>(null)
  const mapRef = useRef<any>(null)
  const [ready, setReady] = useState(false)
  const [styleRev, setStyleRev] = useState(0) // 지도 종류를 바꾸면 선이 지워져서, 다시 그릴 때마다 올려요
  const theme = themeStore.useValue()
  const themeKey = `${theme.mode}|${theme.base}|${theme.accent}`

  const cb = useRef({ onUserDrag, onUserMove, onFail })
  cb.current = { onUserDrag, onUserMove, onFail }

  /** 주행 보기로 내 차를 따라가는 중: 내 차는 화면에 고정(위를 향해요), 지도가 움직이고 진행 방향으로 돌아요 */
  const following = !!follow && !!driveView
  const followingRef = useRef(following)
  followingRef.current = following

  /** 확대 수준 ↔ 화면 1px 당 m 를 처음에 한 번 재 둬요 (티맵 zoom 숫자 기준이 카카오 레벨과 달라서) */
  const scaleRef = useRef<{ zoom: number; mpp: number } | null>(null)
  // 확대 수준은 정수로 써요 (소수를 못 받는 판이면 반올림돼서 내 차 위치 계산이 어긋나요). fit: 넘치지 않게 내림
  const zoomForMpp = (mpp: number, fit = false) => {
    const s = scaleRef.current
    const z = s ? s.zoom + Math.log2(s.mpp / mpp) : 17 + Math.log2(0.48 / mpp) // 못 쟀으면 MapLibre 기준으로 짐작
    return fit ? Math.floor(z) : Math.round(z)
  }
  const mppAtZoom = (zoom: number) => {
    const s = scaleRef.current
    return s ? s.mpp * 2 ** (s.zoom - zoom) : 0.48 * 2 ** (17 - zoom)
  }

  // 처음 지도 위치: 따라갈 곳 → 내 차 → 마지막으로 알던 내 위치 → 천안역
  //   티맵 지도는 스크립트를 받은 '뒤에' 만들어져요. 그사이 내 위치가 들어올 수 있어서, 화면을 처음 그릴 때가 아니라
  //   지도를 만드는 순간의 값을 써요 (예전엔 처음 값에 묶여서 다른 곳에서 열린 뒤 내 차 쪽으로 미끄러졌어요)
  const initial = useRef({ center: DEFAULT_CENTER as LngLat, level: 4 })
  initial.current = {
    center: follow?.center ?? vehicle?.pos ?? getLastKnownLocation() ?? DEFAULT_CENTER,
    level: follow?.level ?? 4,
  }

  /* 1) 지도 만들기 */
  useEffect(() => {
    let cancelled = false
    let loaded = false
    let map: any = null
    const listeners: [string, (...a: any[]) => void][] = []
    const timer = window.setTimeout(() => {
      if (!loaded && !cancelled) cb.current.onFail('티맵 지도를 제때 못 불러왔어요')
    }, LOAD_TIMEOUT_MS)

    loadTmapVector()
      .then((T) => {
        const box = boxRef.current
        if (cancelled || !box) return
        box.id ||= `tmap-drive-${++seq}`
        const [x, y] = initial.current.center
        try {
          map = new T.Map(box.id, {
            center: new T.LatLng(y, x),
            zoom: 16,
            width: '100%',
            height: '100%',
            mapType: isDark() ? 'NIGHT' : 'ROAD',
            naviControl: false,
            scaleBar: false,
          })
        } catch (err) {
          cb.current.onFail(err instanceof Error ? err.message : '티맵 지도를 만들지 못했어요')
          return
        }
        const on = (name: string, fn: (...a: any[]) => void) => {
          map.on?.(name, fn)
          listeners.push([name, fn])
        }
        const onReady = () => {
          if (loaded || cancelled) return
          loaded = true
          window.clearTimeout(timer)
          // 지금 확대 수준에서 화면 1px 이 몇 m 인지 재요 (화면 가운데 위아래 100px)
          try {
            const h = box.clientHeight
            const w = box.clientWidth
            const a = map.screenToReal(new T.Point(w / 2, h / 2 - 50))
            const b = map.screenToReal(new T.Point(w / 2, h / 2 + 50))
            const mpp = distanceM([lngOf(a), latOf(a)], [lngOf(b), latOf(b)]) / 100
            if (mpp > 0 && Number.isFinite(mpp)) scaleRef.current = { zoom: map.getZoom(), mpp }
          } catch {
            /* 못 재면 짐작값으로 (zoomForMpp) */
          }
          map.setZoom(zoomForMpp(levelMpp(initial.current.level)))
          engineRef.current = findEngine(map)
          if (import.meta.env.DEV) {
            console.info(`[주행 지도] 티맵 지도 · 움직이는 방식: ${engineRef.current ? `안쪽 카메라(jumpTo)${engineRef.current.zoom ? '' : ' · 확대는 티맵 함수'} — 부드럽게` : '티맵 함수 — 직진은 부드럽게, 꺾을 때는 티맵이 돌려요'}`)
            if (!engineRef.current) console.info('[주행 지도] 엔진을 못 찾았어요. 지도 생김새:', JSON.stringify(describeMap(map)))
            ;(window as unknown as { __tmapDriveMap?: unknown }).__tmapDriveMap = map // 콘솔에서 확인용
          }
          mapRef.current = map
          setReady(true)
        }
        on('ConfigLoad', onReady)
        on('load', onReady) // 판에 따라 이름이 다를 수 있어서
        // 지도 종류(낮·야간)를 바꾸면 그려 둔 선이 지워져요 → 다시 그리게
        on('StyleLoad', () => setStyleRev((n) => n + 1))
        on('DragStart', () => {
          cb.current.onUserDrag?.()
          cb.current.onUserMove?.()
        })
        on('Drag', () => cb.current.onUserMove?.())
        on('Rotate', () => updateCarRotation())
        // 손으로 확대·축소했으면 따라가는 동안 그 수준을 계속 써요
        on('ZoomEnd', () => {
          if (followingRef.current && Date.now() - userGestureAt.current < 1500) userZoomRef.current = map.getZoom()
        })
      })
      .catch((err: Error) => {
        if (!cancelled) cb.current.onFail(err.message === 'NO_KEY' ? '티맵 키가 없어요' : `티맵 지도를 못 불러왔어요 (${err.message})`)
      })

    return () => {
      cancelled = true
      window.clearTimeout(timer)
      mapRef.current = null
      if (map) {
        for (const [name, fn] of listeners) map.off?.(name, fn)
        try {
          map.destroy?.()
        } catch {
          /* 이미 정리됐어요 */
        }
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  /* 1-1) 손으로 확대·축소(휠 · 두 손가락)도 '지도 움직임'으로 알려요 — 티맵 확대 이벤트는 코드로 바꿀 때도 나와서 직접 봐요 */
  const userGestureAt = useRef(0)
  const userZoomRef = useRef<number | null>(null)
  useEffect(() => {
    const box = boxRef.current
    if (!ready || !box) return
    const onWheel = () => {
      userGestureAt.current = Date.now()
      cb.current.onUserMove?.()
    }
    const onTouch = (e: TouchEvent) => {
      if (e.touches.length < 2) return
      userGestureAt.current = Date.now()
      cb.current.onUserMove?.()
    }
    const opts = { capture: true, passive: true }
    box.addEventListener('wheel', onWheel, opts)
    box.addEventListener('touchmove', onTouch, opts)
    return () => {
      box.removeEventListener('wheel', onWheel, opts)
      box.removeEventListener('touchmove', onTouch, opts)
    }
  }, [ready])

  /* 2) 테마: 다크 = 야간 지도, 라이트 = 일반 지도 */
  const themeReady = useRef(false)
  useEffect(() => {
    const map = mapRef.current
    if (!ready || !map) return
    if (!themeReady.current) {
      themeReady.current = true
      return
    }
    // 테마 CSS(data-theme)가 바뀐 다음에 읽도록 한 박자 뒤에
    const raf = requestAnimationFrame(() => map.setMapType?.(isDark() ? 'NIGHT' : 'ROAD'))
    return () => cancelAnimationFrame(raf)
  }, [ready, themeKey])

  /* 경로선 구간별 색 (path 점 i → i+1 구간) — 정체 색, 없으면 빈 배열 */
  const segColors = useMemo(() => {
    if (!traffic || !roads?.length || !path || path.length < 2) return [] as string[]
    const out: string[] = new Array(path.length - 1).fill(routeColor())
    for (const r of roads) for (let i = r.from; i < Math.min(r.to, out.length); i++) out[i] = trafficColor(r.trafficState)
    return out
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [traffic, roads, path, themeKey])
  const segKey = segColors.join(',').length + ':' + segColors.filter((c, i) => c !== segColors[i - 1]).length + ':' + segColors.slice(0, 50).join('')

  /* 3) 경로선 (폴백 전용)
   *    화면 투영(canProject)이 가능할 때는 CoachWaveCanvas 에서 바깥 외곽선(12px) · 정체 색 안쪽 선(8px) ·
   *    코칭 물결 · 지나온 회색 선 · 화살표를 한 캔버스에서 고해상도(최대 3x)로 한 번에 그려요.
   *    (티맵 WebGL Polyline 과 캔버스를 나눠 그리면 꺾임·기울임에서 외곽선이 깨지거나 어긋나던 문제 방지) */
  const canProject = ready && (typeof mapRef.current?.realToScreen === 'function' || typeof mapRef.current?.screenToReal === 'function')
  useEffect(() => {
    const map = mapRef.current
    const T = window.Tmapv3
    if (!ready || !map || !T || !path || path.length < 2 || canProject) return
    const cleanPath: LngLat[] = [path[0]]
    for (let i = 1; i < path.length; i++) {
      const prev = cleanPath[cleanPath.length - 1]
      if (Math.abs(path[i][0] - prev[0]) > 1e-6 || Math.abs(path[i][1] - prev[1]) > 1e-6) cleanPath.push(path[i])
    }
    if (cleanPath[cleanPath.length - 1] !== path[path.length - 1]) cleanPath.push(path[path.length - 1])
    const pts = path.map(([x, y]) => new T.LatLng(y, x))
    const cleanPts = cleanPath.map(([x, y]) => new T.LatLng(y, x))
    const pieces = segColors.length
      ? runsOf(segColors).map((r) => ({ pts: pts.slice(r.from, r.to + 1), color: r.color }))
      : [{ pts: cleanPts, color: routeColor() }]
    const lines: any[] = []
    lines.push(new T.Polyline({ path: cleanPts, strokeColor: darken(routeColor(), 0.38), strokeWeight: 12, strokeOpacity: 1, zIndex: 1, map }))
    for (const p of pieces) {
      if (p.pts.length < 2) continue
      lines.push(new T.Polyline({ path: p.pts, strokeColor: p.color, strokeWeight: 8, strokeOpacity: 1, zIndex: 2, map }))
    }
    return () => lines.forEach(detach)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, styleRev, path, themeKey, segKey, canProject])

  /* 3-0) 경로선 · 코칭 구간 물결: 지도 위 캔버스에 그려요 (CoachWaveCanvas — 진짜 그라데이션, 초당 60번)
   *      티맵에 좌표 → 화면 위치 함수(realToScreen)가 없으면 예전처럼 지도 선으로 그려요 */
  // 좌표 → 화면 위치: 이미 쓰고 있는 화면 → 좌표 함수(screenToReal)로 화면 네 점을 재서 Web Mercator 호모그래피를 구해요
  // (회전 · 확대 · 눕힌 지도 · 전체 보기까지 전 줌에서 정확해요, 매 프레임 새로 재요). 그게 안 되면 티맵의 realToScreen 으로
  const calib = useRef<{ at: number; oLng: number; oMercY: number; H: number[] } | null>(null)
  const getCalib = () => {
    const map = mapRef.current
    const T = window.Tmapv3
    if (!map || !T || typeof map.screenToReal !== 'function') return null
    const now = performance.now()
    const c = calib.current
    if (c && now - c.at <= 3) return c
    try {
      const box = boxRef.current
      const w = box?.clientWidth ?? 0
      const h = box?.clientHeight ?? 0
      if (w <= 0 || h <= 0) return null
      // 화면 네 점(가로 20 · 80%, 세로 40 · 90%)이 땅에서 어디인지 재서, Web Mercator → 화면 변환(호모그래피)을 구해요.
      const scr: [number, number][] = [[0.2 * w, 0.4 * h], [0.8 * w, 0.4 * h], [0.8 * w, 0.9 * h], [0.2 * w, 0.9 * h]]
      const ll = (x: number, y: number): LngLat => {
        const r = map.screenToReal(new T.Point(x, y))
        return [lngOf(r), latOf(r)]
      }
      const o = ll(w / 2, 0.65 * h)
      const oLng = o[0]
      const oMercY = mercY(o[1])
      const ground = scr.map(([x, y]) => {
        const q = ll(x, y)
        return [(q[0] - oLng) * MERC_SCALE, (mercY(q[1]) - oMercY) * MERC_SCALE] as [number, number]
      })
      const H = homography(ground, scr)
      if (!H) return null
      const next = { at: now, oLng, oMercY, H }
      calib.current = next
      return next
    } catch {
      return null
    }
  }
  const projectWaveH = (p: LngLat) => {
    const c = getCalib()
    if (!c) return null
    const X = (p[0] - c.oLng) * MERC_SCALE
    const Y = (mercY(p[1]) - c.oMercY) * MERC_SCALE
    const H = c.H
    return {
      u: H[0] * X + H[1] * Y + H[2],
      v: H[3] * X + H[4] * Y + H[5],
      w: H[6] * X + H[7] * Y + 1,
    }
  }
  const projectWave = (p: LngLat) => {
    const map = mapRef.current
    const T = window.Tmapv3
    if (!map || !T) return null
    const hpt = projectWaveH(p)
    if (hpt) {
      if (!(hpt.w > 1e-4)) return null // 화면 뒤(지평선 너머)
      return { x: hpt.u / hpt.w, y: hpt.v / hpt.w }
    }
    if (typeof map.realToScreen === 'function') {
      try {
        const r = map.realToScreen(new T.LatLng(p[1], p[0]))
        const x = Number(r?.x ?? r?._x ?? r?.getX?.())
        const y = Number(r?.y ?? r?._y ?? r?.getY?.())
        if (Number.isFinite(x) && Number.isFinite(y)) return { x, y }
      } catch {
        return null
      }
    }
    return null
  }
  const coachKey = (coachSections ?? []).map((p) => `${p[0]?.join(',')}>${p[p.length - 1]?.join(',')}`).join('|')
  useEffect(() => {
    const map = mapRef.current
    const T = window.Tmapv3
    if (!ready || !map || !T || !coachSections?.length || canProject) return
    const toLL = (pts: LngLat[]) => pts.map(([x, y]) => new T.LatLng(y, x))
    return runCoachWave<any>(
      coachSections,
      routeColor(),
      (pts, color, opacity, zIndex) => new T.Polyline({ path: toLL(pts), strokeColor: color, strokeWeight: 7, strokeOpacity: opacity, zIndex, map }),
      (line, pts) => {
        if (typeof line.setPath !== 'function') return false
        line.setPath(toLL(pts))
        return true
      },
      detach,
    )
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, styleRev, coachKey, themeKey, canProject])

  /* 3-1) 출발 · 경유 · 도착 (아이콘 + 글자, 카카오 지도와 같은 모양) */
  const rpKey = (routePoints ?? []).map((p) => `${p.kind}:${p.x},${p.y}:${p.label ?? ''}`).join('|')
  useEffect(() => {
    const map = mapRef.current
    const T = window.Tmapv3
    // 경로선을 캔버스에 그릴 때는 캔버스 위 HTML(MapHtmlOverlay)로 그려요 — 지도 안 표시는 경로선 · 지나간 회색 경로 밑에 가려져요
    if (!ready || !map || !T || !routePoints?.length || canProject) return
    const list = routePoints.map(
      (rp) =>
        new T.Marker({
          position: new T.LatLng(routeEndOf(rp, path)[1], routeEndOf(rp, path)[0]),
          iconHTML: `<div class="map-rpoint map-rpoint--${rp.kind} map-rpoint--tmap">${routePointHtml(rp)}</div>`,
          anchor: rp.kind === 'start' ? 'center' : 'bottom',
          zIndex: rp.kind === 'end' ? 56 : 55,
          map,
        }),
    )
    return () => list.forEach(detach)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, styleRev, rpKey, path, canProject])

  /* 3-2) 경로 앞 주유소 가격표 ('휘 1,597') */
  const priceKey = (priceTags ?? []).map((t) => `${t.id}:${t.label}`).join('|')
  useEffect(() => {
    const map = mapRef.current
    const T = window.Tmapv3
    if (!ready || !map || !T || !priceTags?.length || canProject) return
    const list = priceTags.map(
      (t) =>
        new T.Marker({
          position: new T.LatLng(t.y, t.x),
          iconHTML: priceTagHtml(t),
          anchor: 'bottom',
          zIndex: 45,
          map,
        }),
    )
    return () => list.forEach(detach)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, styleRev, priceKey, canProject])

  /* 4) 코칭 지점 (단속 · 방지턱 등) */
  useEffect(() => {
    const map = mapRef.current
    const T = window.Tmapv3
    // 경로선을 캔버스에 그릴 때는 캔버스 위 HTML(MapMarkersOverlay)로 그려요 — 지도 안 표시는 경로선 밑에 가려져요
    if (!ready || !map || !T || !markers?.length || canProject) return
    const list = markers
      .filter((m) => m.type !== 'UPHILL')
      .map(
        (m) =>
          new T.Marker({
            position: new T.LatLng(m.y, m.x),
            iconHTML: markerHTML(m),
            ...(m.type === 'CAMERA' ? { iconSize: new T.Size(34, 34) } : {}),
            anchor: 'center',
            zIndex: 50,
            map,
          }),
      )
    return () => list.forEach(detach)
  }, [ready, styleRev, markers, canProject])

  /* 5) 카메라 — 경로 전체 보기 또는 내 차 따라가기 */
  const engineRef = useRef<Engine | null>(null) // findEngine 결과 (없으면 티맵 공개 함수로)
  const animRef = useRef<number | null>(null)
  const stopAnim = () => {
    if (animRef.current !== null) cancelAnimationFrame(animRef.current)
    animRef.current = null
  }
  useEffect(() => stopAnim, [])
  const currentBearing = () => Number(mapRef.current?.getBearing?.() ?? 0) || 0
  const currentCenter = (): LngLat => {
    const c = mapRef.current?.getCenter?.()
    return [lngOf(c), latOf(c)]
  }
  /** 프레임마다 t(0→1)를 넘겨줘요. linear 면 같은 속도, 아니면 끝에서 천천히 */
  const animate = (duration: number, linear: boolean, frame: (t: number) => void) => {
    stopAnim()
    const start = performance.now()
    const step = (now: number) => {
      const raw = duration > 0 ? Math.min(1, (now - start) / duration) : 1
      frame(linear ? raw : 1 - (1 - raw) ** 3)
      updateCarRotation()
      animRef.current = raw < 1 ? requestAnimationFrame(step) : null
    }
    animRef.current = requestAnimationFrame(step)
  }
  const setCenterNow = (c: LngLat) => {
    const T = window.Tmapv3
    if (T) mapRef.current?.setCenter(new T.LatLng(c[1], c[0]))
  }

  // 5-0) 경로 전체 보기 같은 '그 자리로 옮기기'
  const moveTo = (to: { center: LngLat; bearing: number; zoom: number }, duration: number) => {
    const map = mapRef.current
    if (!map) return
    shownCarRef.current = null
    const engine = engineRef.current
    if (!engine) {
      // 공개 함수: 위치는 바로, 방향 · 확대는 한 번만 명령해서 티맵이 스스로 움직이게
      stopAnim()
      setCenterNow(to.center)
      if (Math.abs(shortest(to.bearing - currentBearing())) > 0.5) map.setBearing?.(to.bearing)
      if (Math.abs(map.getZoom() - to.zoom) > 0.01) map.setZoom(to.zoom)
      updateCarRotation()
      return
    }
    const from = currentCenter()
    const fromB = currentBearing()
    const dB = shortest(to.bearing - fromB)
    // 확대는 목표 정수로 한 번에 (중간값은 티맵이 정수로 잘라서 계단처럼 보여요)
    if (Math.abs(Number(map.getZoom()) - to.zoom) > 0.01) {
      if (engine.zoom) engine.jump({ zoom: to.zoom })
      else map.setZoom(to.zoom)
    }
    animate(duration, false, (t) =>
      engine.jump({
        center: [from[0] + (to.center[0] - from[0]) * t, from[1] + (to.center[1] - from[1]) * t],
        bearing: fromB + dB * t,
      }),
    )
  }

  // 5-1) 경로 전체 보기 (북쪽 위) — 위·아래 카드에 가리지 않는 영역(fitPadding)에 경로를 맞춰요
  const padKey = fitPadding.join(',')
  useEffect(() => {
    const box = boxRef.current
    if (!ready || !box || !fitRoute || !path || path.length < 2) return
    const xs = path.map((p) => p[0])
    const ys = path.map((p) => p[1])
    const [minX, maxX, minY, maxY] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)]
    const midY = (minY + maxY) / 2
    const [top, right, bottom, left] = fitPadding
    const w = Math.max(80, box.clientWidth - left - right)
    const h = Math.max(80, box.clientHeight - top - bottom)
    const mpp = Math.max(((maxX - minX) * mPerDegLng(midY)) / w, ((maxY - minY) * M_PER_DEG_LAT) / h, levelMpp(1))
    // 보이는 영역의 가운데가 화면 가운데보다 아래·옆에 있는 만큼 지도 가운데를 옮겨요
    const dx = (left - right) / 2
    const dy = (top - bottom) / 2
    const center: LngLat = [(minX + maxX) / 2 - (dx * mpp) / mPerDegLng(midY), (minY + maxY) / 2 + (dy * mpp) / M_PER_DEG_LAT]
    moveTo({ center, bearing: 0, zoom: zoomForMpp(mpp, true) }, 500)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, path, fitRoute, padKey])

  // 5-2) 따라가기 — 내 차가 화면 anchorY 높이 · 가운데 세로선에 오도록, 진행 방향(bearing)으로 지도를 돌려요
  //   지도 가운데 = 내 차에서 '지금 화면에 쓰는 각도' 방향으로 앞쪽 (안 그러면 회전 중에 내 차가 옆으로 밀려요)
  //   움직이는 건 지도 가운데가 아니라 '내 차 위치' 자체 — 이전 위치에서 새 위치로 이어서 미끄러져요 (순간이동 없이)
  const fx = follow?.center[0]
  const fy = follow?.center[1]
  const fLevel = follow?.level
  const anchorY = driveView?.anchorY ?? 0.5
  // driveView 가 없으면 북쪽 위. bearing 이 null 이면 지금 각도 그대로 (손으로 둘러보는 중)
  const targetBearing = driveView ? driveView.bearing : 0
  const carAlongRef = useRef<{ path: LngLat[]; alongM: number } | null>(null)
  const shownCarRef = useRef<LngLat | null>(null) // 따라가는 동안 화면에 보이는 내 차 위치 (애니메이션 중간값)
  const pathCum = useMemo(() => (path && path.length >= 2 ? cumulative(path) : null), [path])
  useEffect(() => {
    userZoomRef.current = null
  }, [fLevel])
  // 주행 중(따라가기)에만 지도를 눕혀요. 경로 전체 보기 · 둘러보기는 위에서 똑바로
  const pitchRef = useRef(0)
  const drivePitch = appSettings.useValue().drivePitch ?? DRIVE_PITCH_DEG
  const followPitch = follow?.pitch
  const aheadCache = useRef<{ zoom: number; pitch: number; m: number; base: number } | null>(null)
  const pitchAnim = useRef<number | null>(null)
  useEffect(() => {
    const map = mapRef.current
    if (!ready || !map) return
    // 따라가는 중엔 화면이 정한 기울기(자동 기울기: 회전 앞에선 덜 · 고속엔 더), 없으면 설정값
    const want = following && fx !== undefined ? (followPitch ?? drivePitch) : 0
    if (pitchRef.current === want) return
    const from = pitchRef.current
    const engine = engineRef.current
    const set = (p: number) => {
      pitchRef.current = p
      aheadCache.current = null
      if (engine) engine.jump({ pitch: p })
      else if (typeof map.setPitch === 'function') map.setPitch(p)
    }
    if (pitchAnim.current) cancelAnimationFrame(pitchAnim.current)
    try {
      // 처음 눕힐 때 · 평평하게 할 때는 바로, 주행 중 바뀔 때는 0.8초 동안 천천히 (휙 바뀌면 어지러워요)
      if (!engine || from === 0 || want === 0) set(want)
      else {
        const start = performance.now()
        const step = (now: number) => {
          const t = Math.min(1, (now - start) / 800)
          const e = t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2
          try {
            set(from + (want - from) * e)
          } catch {
            /* 눕히기를 못 하면 그대로 */
          }
          pitchAnim.current = t < 1 ? requestAnimationFrame(step) : null
        }
        pitchAnim.current = requestAnimationFrame(step)
      }
    } catch {
      /* 눕히기를 못 하는 지도면 평평하게 */
      pitchRef.current = 0
    }
    return () => {
      if (pitchAnim.current) {
        cancelAnimationFrame(pitchAnim.current)
        pitchAnim.current = null
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, following, fx !== undefined, drivePitch, followPitch])
  const lastFollowAt = useRef(0)
  useEffect(() => {
    const map = mapRef.current
    const box = boxRef.current
    if (!ready || !map || !box) return
    if (fx === undefined || fy === undefined) {
      shownCarRef.current = null // 따라가기를 멈췄어요 (경로 전체 · 둘러보기)
      return
    }
    const now = performance.now()
    const gap = now - lastFollowAt.current
    lastFollowAt.current = now
    // 위치가 연달아 들어오면 다음 위치가 올 때까지 같은 속도로 미끄러지게 (뚝뚝 끊기지 않게)
    const streaming = gap < 2000 && shownCarRef.current !== null
    const toCar: LngLat = [fx, fy]
    const toZ = userZoomRef.current ?? (fLevel ? zoomForMpp(levelMpp(fLevel)) : Number(map.getZoom()))
    const toB = targetBearing ?? currentBearing()
    const h = box.clientHeight
    // 지도 가운데를 내 차보다 얼마나 앞(m)에 둘지: 눕힌 지도는 멀수록 작게 보여서 계산 대신 화면에서 직접 재요
    const ahead = (zoom: number) => {
      const flat = (anchorY - 0.5) * h * mppAtZoom(zoom)
      if (!pitchRef.current) return flat
      const c = aheadCache.current
      if (c && c.pitch === pitchRef.current && Math.abs(c.zoom - zoom) < 0.01) return c.m
      if (Math.abs(Number(map.getZoom()) - zoom) > 0.01) return flat
      try {
        const g = map.screenToReal(new window.Tmapv3.Point(box.clientWidth / 2, anchorY * h))
        const m = distanceM(currentCenter(), [lngOf(g), latOf(g)])
        if (Number.isFinite(m) && m > 0) {
          aheadCache.current = { zoom, pitch: pitchRef.current, m, base: m }
          return m
        }
      } catch {
        /* 못 재면 평평한 지도 기준으로 */
      }
      return flat
    }
    const fromB = currentBearing()
    const fromZ = Number(map.getZoom())
    // 처음 따라가기 시작할 때는 지금 화면 가운데에서 거꾸로 '내 차 자리'를 짐작해서 거기서 출발해요
    const guessed = shownCarRef.current ?? moveBy(currentCenter(), fromB, -ahead(fromZ))
    // 짐작한 자리가 실제 내 차와 멀면(지도를 다른 곳에서 열었을 때 · 첫 GPS) 미끄러지지 말고 바로 내 차로 가요
    const far = !shownCarRef.current && distanceM(guessed, toCar) > JUMP_IF_FARTHER_M
    const fromCar = far ? toCar : guessed
    // 두 위치가 다 경로선 위면 '경로선을 따라' 미끄러져요 — 직선으로 이으면 모퉁이에서 내 차가 경로 밖(안쪽)을 가로질렀어요
    // U턴 경로처럼 가는 줄 · 오는 줄이 겹치면 직전 자리 근처에서 찾아요 (반대편 줄로 튀어 내 차가 뒤로 미끄러지지 않게)
    const hint = carAlongRef.current && carAlongRef.current.path === path ? carAlongRef.current.alongM : null
    const alongOf = (p: LngLat, near: number | null) => {
      if (!path || !pathCum) return null
      const pr = projectOnPath(path, pathCum, p, near === null ? undefined : { alongM: near, maxOffsetM: 3 })
      return pr && pr.offsetM < 3 ? pr.alongM : null
    }
    const a0 = far ? null : alongOf(fromCar, hint)
    const a1 = far ? null : alongOf(toCar, a0 ?? hint)
    if (path && a1 !== null) carAlongRef.current = { path, alongM: a1 }
    const onPath = a0 !== null && a1 !== null && a1 >= a0 && a1 - a0 < 400
    const lerpCar = (t: number): LngLat =>
      onPath && path && pathCum
        ? pointAlong(path, pathCum, a0! + (a1! - a0!) * t).point
        : [fromCar[0] + (toCar[0] - fromCar[0]) * t, fromCar[1] + (toCar[1] - fromCar[1]) * t]
    // 지도 가운데를 내 차 앞 ahead(m)에 두면 내 차가 화면 anchorY 높이에 와야 하는데, 눕힌 지도에서 잰 ahead 가 어긋나면
    //   내 차 그림(화면 고정)이 실제 위치보다 앞 · 뒤로 밀려 보였어요 — 직진 중엔 경로선 위라 티가 안 나다가
    //   모퉁이를 돌면 경로 밖(뒤쪽 길 위)에 서 있는 것처럼 보였어요. 매 프레임 '지난 프레임의 내 차가 실제로 화면 어디에 보이는지' 재서 고쳐요
    const correctAhead = () => {
      const c = aheadCache.current
      const prev = shownCarRef.current
      if (!c || !prev || !canProject) return
      const p = projectWave(prev)
      if (!p) return
      const want = (anchorY - 0.5) * h
      const got = p.y - h / 2
      if (want < 20 || got < 5 || Math.abs(p.x - box.clientWidth / 2) > 60) return // 크게 도는 중이면 건드리지 않아요
      const r = Math.min(1.15, Math.max(0.87, Math.sqrt(want / got)))
      c.m = Math.min(c.base * 1.8, Math.max(c.base * 0.55, c.m * r))
    }
    const dB = shortest(toB - fromB)
    const engine = engineRef.current
    const duration = far ? 0 : streaming ? Math.min(1200, Math.max(250, gap)) : 800

    if (engine) {
      // 확대는 목표 정수로 한 번에 (중간값은 티맵이 정수로 잘라서 계단처럼 보여요)
      if (Math.abs(fromZ - toZ) > 0.01) {
        if (engine.zoom) engine.jump({ zoom: toZ })
        else map.setZoom(toZ)
      }
      animate(duration, streaming, (t) => {
        correctAhead()
        const car = lerpCar(t)
        const b = fromB + dB * t
        // 앞쪽 거리는 실제 확대 수준으로 (티맵 함수로 확대 중이면 아직 덜 바뀌었을 수 있어서)
        const z = engine.zoom ? toZ : Number(map.getZoom())
        engine.jump({ center: moveBy(car, b, ahead(z)), bearing: b })
        shownCarRef.current = car
      })
      return
    }

    // 공개 함수만 있을 때 (setCenter 는 바로 옮기지만, 진행 중인 회전 · 확대 애니메이션을 끊어요)
    //  - 꺾을 때 · 확대를 바꿀 때: 위치를 한 번에 옮긴 뒤 방향 · 확대를 마지막에 명령해서 티맵이 끝까지 돌게 둬요
    //  - 직진할 때: 위치만 프레임마다 — 앞쪽 거리는 '지금 실제로 돌아가 있는 각도'로 계산해서 내 차가 가운데에 있어요
    if (far || Math.abs(dB) > 1.5 || Math.abs(fromZ - toZ) > 0.01) {
      stopAnim()
      setCenterNow(moveBy(toCar, toB, ahead(toZ)))
      if (Math.abs(fromZ - toZ) > 0.01) map.setZoom(toZ)
      if (Math.abs(dB) > 1.5) map.setBearing?.(toB)
      shownCarRef.current = toCar
      updateCarRotation()
      return
    }
    animate(duration, streaming, (t) => {
      const car = lerpCar(t)
      setCenterNow(moveBy(car, currentBearing(), ahead(Number(map.getZoom()))))
      shownCarRef.current = car
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, fx, fy, fLevel, anchorY, targetBearing])

  /* 6) 내 차 화살표 — 따라가는 중이면 화면에 고정(아래 JSX), 아니면 지도 위 그 자리에 */
  const vx = vehicle?.pos[0]
  const vy = vehicle?.pos[1]
  const vHeading = vehicle?.heading ?? 0
  const vTone = vehicle?.tone ?? 'lavender'
  const headingRef = useRef(vHeading)
  headingRef.current = vHeading
  // 지도 위 화살표는 지도가 돌아간 만큼 빼서 진짜 진행 방향을 가리키게 (CSS 변수 --heading 으로 넘겨요)
  const rootDeg = useRef<number | null>(null)
  function updateCarRotation() {
    const root = rootRef.current
    const map = mapRef.current
    if (!root || !map) return
    const deg = continuousDeg(rootDeg.current, headingRef.current - currentBearing())
    if (deg === rootDeg.current) return
    rootDeg.current = deg
    root.style.setProperty('--heading', `${deg}deg`)
  }
  const carRef = useRef<{ marker: any; tone: string } | null>(null)
  useEffect(() => {
    const map = mapRef.current
    const T = window.Tmapv3
    const remove = () => {
      detach(carRef.current?.marker)
      carRef.current = null
    }
    // 캔버스로 화면 위치를 잴 수 있으면 지도 마커 대신 캔버스 위 그림(MapCarOverlay)을 써요 — 회색 줄에 안 가려지게
    if (!ready || !map || !T || vx === undefined || vy === undefined || following || canProject) return remove()
    if (carRef.current && carRef.current.tone !== vTone) remove()
    if (!carRef.current) {
      const marker = new T.Marker({
        position: new T.LatLng(vy, vx),
        iconHTML: `<div class="map-car map-car--${vTone}" aria-label="내 차 위치"></div>`,
        iconSize: new T.Size(44, 44),
        anchor: 'center',
        zIndex: 60,
        map,
      })
      carRef.current = { marker, tone: vTone }
    } else {
      carRef.current.marker.setPosition?.(new T.LatLng(vy, vx))
    }
    updateCarRotation()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, vx, vy, vHeading, vTone, following, canProject])
  useEffect(
    () => () => {
      detach(carRef.current?.marker)
      carRef.current = null
    },
    [],
  )

  // 화면 크기가 바뀌면 (시트 · 주소창 등) 지도에 알려요
  useEffect(() => {
    const box = boxRef.current
    if (!ready || !box) return
    const ro = new ResizeObserver(() => mapRef.current?.resize?.())
    ro.observe(box)
    return () => ro.disconnect()
  }, [ready])

  // 캔버스 위에 그릴 표시: 주유소 가격표 → 코칭 지점 → 출발 · 경유 · 도착 (뒤일수록 위)
  const overlayItems: MapHtmlItem[] = canProject
    ? [
        ...(priceTags ?? []).map((t): MapHtmlItem => ({ key: `p:${t.id}`, at: [t.x, t.y], html: priceTagHtml(t), anchor: 'bottom' })),
        ...coachMarkerItems(markers ?? []),
        ...[...(routePoints ?? [])]
          .sort((a, b) => (a.kind === 'end' ? 1 : 0) - (b.kind === 'end' ? 1 : 0))
          .map((rp): MapHtmlItem => ({
            key: `r:${rp.kind}:${rp.x},${rp.y}`,
            at: routeEndOf(rp, path),
            html: `<div class="map-rpoint map-rpoint--${rp.kind} map-rpoint--tmap">${routePointHtml(rp)}</div>`,
            anchor: rp.kind === 'start' ? 'center' : 'bottom',
          })),
      ]
    : []

  return (
    <div ref={rootRef} className="map map--real map--tmap" aria-label="지도">
      <div ref={boxRef} className="map__tmap" />
      {canProject && (coachSections?.length || path) ? (
        <CoachWaveCanvas
          sections={coachSections}
          routePath={path}
          drawRoute
          segColors={segColors}
          casingColor={darken(routeColor(), 0.38)}
          project={projectWave}
          projectH={projectWaveH}
          color={routeColor()}
          traveledM={traveledM}
          carAt={following && vehicle ? { fx: 0.5, fy: anchorY } : null}
          carPos={following && vehicle ? () => shownCarRef.current : null}
          avoidPoints={[
            ...(markers ?? []).filter((m) => m.type !== 'UPHILL').map((m): LngLat => [m.x, m.y]),
            ...(routePoints ?? []).map((rp) => routeEndOf(rp, path)),
            ...(priceTags ?? []).map((t): LngLat => [t.x, t.y]),
          ]}
        />
      ) : null}
      {canProject && overlayItems.length ? <MapHtmlOverlay items={overlayItems} project={projectWave} /> : null}
      {canProject && mapLane ? <MapLaneChip lane={mapLane} project={projectWave} /> : null}
      {canProject && mapTurn ? <MapTurnSign turn={mapTurn} project={projectWave} /> : null}
      {canProject && vehicle ? (
        // 지도 위 실제 위치에 그려요 (따라가기 중엔 지도가 미끄러지는 동안의 위치 · 각도를 프레임마다) — 화면 고정 자리에 두면
        //   지도 계산이 조금만 어긋나도 경로 밖에 서 있는 것처럼 보였어요
        <MapCarOverlay
          at={vehicle.pos}
          heading={vHeading - currentBearing()}
          tone={vTone}
          project={projectWave}
          getAt={following ? () => shownCarRef.current ?? vehicle.pos : undefined}
          getHeading={following ? () => 0 : undefined}
        />
      ) : null}
      {following && !canProject && vehicle && <span className={`map-car map-car--fixed map-car--${vTone}`} style={{ top: `${anchorY * 100}%` }} aria-label="내 차 위치" />}
      {children}
      <MapEmphasis emphasis={emphasis} emphasisKey={emphasisKey} />
      {dimmed && <div className="map__dim" />}
    </div>
  )
}
