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
  CAMS.push({ id: `cam-ca-${i}`, type: 'CAMERA', x: lng, y: lat, attrs: { limitKmh: limit, enforcement: kind(code, se), road, heading, headingTol: 90 } })
}

// 공공데이터에 없는 카메라: 사용자가 직접 알려 준 것 (data/userCameras.json)
//   heading 이 있으면 그 방향(±60°)으로 달리는 차만 찍는 카메라예요
type UserCam = { lat: number; lng: number; road?: string; enforcement?: string; limitKmh?: number; heading?: number; note?: string }
for (const [i, u] of (userCams as UserCam[]).entries()) {
  CAMS.push({
    id: `cam-user-${i}`,
    type: 'CAMERA',
    x: u.lng,
    y: u.lat,
    attrs: { limitKmh: u.limitKmh, enforcement: u.enforcement ?? '과속', road: u.road ?? '', heading: u.heading, headingTol: 60 },
  })
}

/** 앱에 넣은 천안 단속카메라 전부 (공공데이터 + 직접 추가) */
export function cheonanCameras() {
  return CAMS
}

/** 이 자리에서 radiusM 안의 카메라 (안심주행용) */
export function camerasNear(at: LngLat, radiusM: number) {
  return CAMS.filter((c) => distanceM(at, [c.x, c.y]) <= radiusM)
}

/** 도로 이름 비교용: 띄어쓰기 빼고. '1번 국도' · '지방도' · '시도' 같은 번호 · 종류 이름은 길안내 이름과 맞출 수 없어서 '' */
export function roadKey(name: string | null | undefined) {
  const n = (name ?? '').replace(/\s/g, '')
  return /(로|길)$/.test(n) || /고속도로$/.test(n) ? n : ''
}
