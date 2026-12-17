// 천안시 단속카메라 (위치 · 단속 종류 · 제한속도) — 앱 안에 넣은 공공데이터
// 데이터: 공공데이터포털 '충청남도_전국무인교통단속카메라 정보' (15118678, 데이터기준일 2026-09-14) 중 시군구명이 천안시인 713줄
//   불법주정차 카메라(단속구분 4)는 빼고, 같은 자리에 겹친 줄은 하나로 → 366곳 (과속 · 신호 · 구간단속 모두 제한속도가 들어 있어요)
//   단속구분 코드: 1 과속 · 2 신호(과속 겸용) · 99 구간단속(시점 S / 종점 E)
//   서버 DB 의 카메라(예전에 넣은 데이터)는 쓰지 않고 이걸 써요 — 데이터를 바꾸려면 이 파일만 다시 만들면 돼요
import raw from '../data/cheonanCameras.json'
import type { CoachPoint } from './coaching'
import { distanceM, type LngLat } from './geo'

type Row = [lat: number, lng: number, code: number, limit: number, se?: 'S' | 'E']

function kind(code: number, se?: string) {
  if (code === 99) return se === 'S' ? '구간단속 시점' : '구간단속 종점'
  if (code === 2) return '신호·과속'
  return '과속'
}

// 같은 자리(5m 안)에 과속 · 신호 카메라가 따로 적혀 있으면 하나로 (신호가 있으면 신호 쪽)
const CAMS: CoachPoint[] = []
for (const [i, r] of (raw as unknown as Row[]).entries()) {
  const [lat, lng, code, limit, se] = r
  const dup = CAMS.find((c) => distanceM([c.x, c.y], [lng, lat]) < 5)
  if (dup) {
    if (code === 2 && !dup.attrs?.enforcement?.includes('신호')) dup.attrs = { ...dup.attrs, enforcement: kind(code, se), limitKmh: limit }
    continue
  }
  CAMS.push({ id: `cam-ca-${i}`, type: 'CAMERA', x: lng, y: lat, attrs: { limitKmh: limit, enforcement: kind(code, se) } })
}

/** 앱에 넣은 천안 단속카메라 전부 */
export function cheonanCameras() {
  return CAMS
}

/** 이 자리에서 radiusM 안의 카메라 (안심주행용) */
export function camerasNear(at: LngLat, radiusM: number) {
  return CAMS.filter((c) => distanceM(at, [c.x, c.y]) <= radiusM)
}
