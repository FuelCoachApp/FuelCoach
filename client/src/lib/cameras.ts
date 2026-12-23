// 천안시 단속카메라 (위치 · 단속 종류 · 제한속도) — 앱 안에 넣은 공공데이터
// 데이터: 공공데이터포털 '충청남도_전국무인교통단속카메라 정보' (15118678, 데이터기준일 2026-09-14) 중 시군구명이 천안시인 713줄
//   불법주정차 카메라(단속구분 4)는 빼고, 같은 자리에 겹친 줄은 하나로 → 366곳 (과속 · 신호 · 구간단속 모두 제한속도가 들어 있어요)
//   단속구분 코드: 1 과속 · 2 신호(과속 겸용) · 99 구간단속(시점 S / 종점 E)
//   카메라마다 데이터의 '도로노선명'(망향로 · 천안대로 …)도 넣어서, 길안내 도로 이름과 맞춰 내 경로 카메라인지 봐요
//   찍는 방향: 설치장소 글의 '(A→B)' 지명을 지도(OSM)에서 찾아 계산한 방향(dirs, 도, 북=0)
//     → B 쪽으로 가는 차를 찍어요. 못 찾았거나 앞 · 건너편처럼 양방향이면 null (양방향으로 안내)
//     고속도로 구간단속은 '서울방향' · '부산방향' 글로 정해요
//   서버 DB 의 카메라(예전에 넣은 데이터)는 쓰지 않고 이걸 써요 — 데이터를 바꾸려면 이 파일만 다시 만들면 돼요
import raw from '../data/cheonanCameras.json'
import userCams from '../data/userCameras.json'
import type { CoachPoint } from './coaching'
import { distanceM, type LngLat } from './geo'

type Row = [lat: number, lng: number, code: number, limit: number, road: number, se?: 'S' | 'E']
const DATA = raw as unknown as { roads: string[]; cams: Row[]; dirs?: (number | null)[] }

function kind(code: number, se?: string) {
  if (code === 99) return se === 'S' ? '구간단속 시점' : '구간단속 종점'
  if (code === 2) return '신호·과속'
  return '과속'
}

// 같은 자리(5m 안)에 과속 · 신호 카메라가 따로 적혀 있으면 하나로 (신호가 있으면 신호 쪽)
const CAMS: CoachPoint[] = []
for (const [i, r] of DATA.cams.entries()) {
  const [lat, lng, code, limit, ri, se] = r
  const road = DATA.roads[ri] ?? ''
  const heading = DATA.dirs?.[i] ?? undefined
  const dup = CAMS.find((c) => distanceM([c.x, c.y], [lng, lat]) < 5)
  if (dup) {
    if (code === 2 && !dup.attrs?.enforcement?.includes('신호')) dup.attrs = { ...dup.attrs, enforcement: kind(code, se), limitKmh: limit }
    // 같은 자리에 방향이 다른(또는 모르는) 카메라가 또 있으면 양방향
    if (dup.attrs?.heading !== undefined && (heading === undefined || Math.abs(((dup.attrs.heading - heading + 540) % 360) - 180) > 45)) dup.attrs = { ...dup.attrs, heading: undefined }
    continue
  }
  CAMS.push({ id: `cam-ca-${i}`, type: 'CAMERA', x: lng, y: lat, attrs: { limitKmh: limit, enforcement: kind(code, se), road, heading, headingTol: 55 } })
}

// 공공데이터에 없는 카메라: 사용자가 직접 알려 준 것 (data/userCameras.json)
//   heading 이 있으면 그 방향(±60°)으로 달리는 차만 찍는 카메라예요
type UserCam = { lat: number; lng: number; road?: string; enforcement?: string; limitKmh?: number; heading?: number; note?: string; source?: string }
for (const [i, u] of (userCams as UserCam[]).entries()) {
  CAMS.push({
    id: `cam-user-${i}`,
    type: 'CAMERA',
    x: u.lng,
    y: u.lat,
    attrs: { limitKmh: u.limitKmh, enforcement: u.enforcement ?? '과속', road: u.road ?? '', heading: u.heading, headingTol: 60 },
  })
}

/* ---------- 전국 카메라 (있으면) ----------
   public/data/cameras.json — 공공데이터포털 '전국무인교통단속카메라표준데이터'를 data/build_cameras.py 로 만든 파일.
   주행을 시작할 때 한 번 받아서 천안 카메라에 더해요. 같은 자리(5m 안)는 천안 것(찍는 방향까지 계산해 둔 것)을 그대로 써요.
     dirs: 찍는 방향 — 설치장소 '(A→B)' 지명을 표준노드링크에서 찾아 계산 (data/camera_dirs.py). 모르면 null = 양방향
     pairs: 구간단속 [시점, 종점] 짝 — 반대쪽 차로의 시점 · 종점과 섞이지 않게
     좌표: 신호 카메라는 교차로 정지선(방향 모르면 교차로 가운데)으로, 길에서 먼 카메라는 같은 이름 길 위로 옮겨 둔 것
     매달 2일 · 16일 Actions '단속카메라 데이터 갱신'이 새 데이터로 다시 만들어요 (.github/workflows/camera-data.yml)
   파일이 없으면(아직 안 만들었으면) 천안 카메라만 써요 */
let extra: CoachPoint[] = []
let loadJob: Promise<void> | null = null
let version = 0
const listeners = new Set<() => void>()
export function subscribeCameras(fn: () => void) {
  listeners.add(fn)
  return () => void listeners.delete(fn)
}
export const camerasVersion = () => version

const cellOf = (lat: number, lng: number) => `${Math.round(lat * 1000)}:${Math.round(lng * 1000)}`
export function loadNationwideCameras(): Promise<void> {
  loadJob ??= (async () => {
    try {
      const res = await fetch('/data/cameras.json')
      if (!res.ok) return
      // 없으면 Vercel 이 index.html 을 줘서 여기서 실패해요
      const data = (await res.json()) as { roads: string[]; cams: Row[]; dirs?: (number | null)[]; pairs?: [number, number][] }
      const endOf = new Map((data.pairs ?? []).map(([s, e]) => [s, e]))
      const grid = new Map<string, CoachPoint[]>()
      for (const c of CAMS) {
        const k = cellOf(c.y, c.x)
        grid.set(k, [...(grid.get(k) ?? []), c])
      }
      const near = (lat: number, lng: number) => {
        const [a, b] = [Math.round(lat * 1000), Math.round(lng * 1000)]
        for (let i = -1; i <= 1; i++)
          for (let j = -1; j <= 1; j++) for (const c of grid.get(`${a + i}:${b + j}`) ?? []) if (distanceM([c.x, c.y], [lng, lat]) < 5) return true
        return false
      }
      const out: CoachPoint[] = []
      const mine = new Map<string, CoachPoint[]>() // 이 파일 안에서 같은 자리(5m) 찾기
      for (const [i, [lat, lng, code, limit, ri, se]] of data.cams.entries()) {
        if (near(lat, lng)) continue
        const heading = data.dirs?.[i] ?? undefined
        const k = cellOf(lat, lng)
        // 같은 자리에 과속 · 신호가 따로 있으면 하나로 (신호 쪽), 방향이 다르면 양방향 — 천안 데이터와 같게
        //   구간단속 시점 · 종점은 합치지 않아요 (pairs 의 짝 id 가 사라지지 않게)
        const dup = se ? undefined : (mine.get(k) ?? []).find((c) => !c.attrs?.enforcement?.startsWith('구간') && distanceM([c.x, c.y], [lng, lat]) < 5)
        if (dup) {
          if (code === 2 && !dup.attrs?.enforcement?.includes('신호')) dup.attrs = { ...dup.attrs, enforcement: kind(code, se), limitKmh: limit || undefined }
          if (dup.attrs?.heading !== undefined && (heading === undefined || Math.abs(((dup.attrs.heading - heading + 540) % 360) - 180) > 45)) dup.attrs = { ...dup.attrs, heading: undefined }
          continue
        }
        const cam: CoachPoint = {
          id: `cam-kr-${i}`,
          type: 'CAMERA',
          x: lng,
          y: lat,
          attrs: {
            limitKmh: limit || undefined,
            enforcement: kind(code, se),
            road: data.roads[ri] ?? '',
            heading,
            headingTol: 55,
            sectionEnd: endOf.has(i) ? `cam-kr-${endOf.get(i)}` : undefined,
          },
        }
        out.push(cam)
        mine.set(k, [...(mine.get(k) ?? []), cam])
      }
      extra = out
      version++
      listeners.forEach((fn) => fn())
    } catch {
      // 파일이 없으면 천안 카메라만
    }
  })()
  return loadJob
}

// 예전 [카메라 기록] 버튼으로 이 기기에 저장해 둔 것은 기능을 없애면서 지워요
try {
  localStorage.removeItem('soz.cameraReports')
} catch {
  /* 저장소를 못 쓰면 그대로 */
}

/** 앱에 넣은 단속카메라 전부 — 천안(공공데이터 + 직접 추가) + 전국 파일이 있으면 그것까지 */
export function cheonanCameras() {
  return extra.length ? [...CAMS, ...extra] : CAMS
}

/** 이 자리에서 radiusM 안의 카메라 (안심주행용) */
export function camerasNear(at: LngLat, radiusM: number) {
  return cheonanCameras().filter((c) => distanceM(at, [c.x, c.y]) <= radiusM)
}

/** 도로 이름 비교용: 띄어쓰기 빼고. '1번 국도' · '지방도' · '시도' 같은 번호 · 종류 이름은 길안내 이름과 맞출 수 없어서 '' */
export function roadKey(name: string | null | undefined) {
  const n = (name ?? '').replace(/\s/g, '')
  return /(로|길)$/.test(n) || /고속도로$/.test(n) ? n : ''
}
