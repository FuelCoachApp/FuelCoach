// 주행 지도 — 주행 · 안심주행 화면 전용 (다른 화면은 그대로 카카오 지도 MapView 예요)
//
// 기본은 티맵 벡터 지도(Tmapv3, TmapDriveMap.tsx): 지도를 진행 방향으로 돌려도 글자가 똑바로 서 있어요.
// 이럴 때는 카카오 지도로 대신 보여 줘요
//   - client/.env 에 VITE_TMAP_APP_KEY 가 없을 때
//   - 설정에서 '주행 지도를 카카오 지도로'를 켰을 때
//   - 티맵 지도를 못 불러올 때 (키 오류 · 무료 한도 초과 · 인터넷) · 12초 안에 안 뜰 때
import { useState } from 'react'
import { appSettings } from '../../lib/appSettings'
import { hasTmapKey } from '../../lib/tmapVector'
import { MapView, type MapViewProps } from './MapView'
import TmapDriveMap from './TmapDriveMap'

export type DriveMapProps = Pick<
  MapViewProps,
  'emphasis' | 'emphasisKey' | 'dimmed' | 'path' | 'routePoints' | 'markers' | 'fitRoute' | 'fitPadding' | 'follow' | 'vehicle' | 'onUserDrag' | 'onUserMove' | 'driveView' | 'coachSections' | 'mapLane' | 'roads' | 'traffic' | 'traveledM' | 'mapTurn' | 'priceTags' | 'children'
>

let warnedNoKey = false

export function DriveMap(props: DriveMapProps) {
  const { driveMapKakao } = appSettings.useValue()
  const [failed, setFailed] = useState(false)
  if (!hasTmapKey() && import.meta.env.DEV && !warnedNoKey) {
    warnedNoKey = true
    console.info('[주행 지도] client/.env 에 VITE_TMAP_APP_KEY 가 없어서 카카오 지도로 보여요')
  }
  if (driveMapKakao || failed || !hasTmapKey()) return <MapView {...props} />
  return (
    <TmapDriveMap
      {...props}
      onFail={(reason) => {
        console.warn('[주행 지도] 카카오 지도로 바꿔요:', reason)
        setFailed(true)
      }}
    />
  )
}
