// [프레임] 이 경로 즐겨찾기 시트  |  주소: /route/favorite
// 경로 추천 화면 위에 즐겨찾기 저장 시트가 올라온 상태예요.
import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { BottomSheet, Button, ChoiceChips, InfoNote, TextField } from '../../components/ui'
import { mockRoutePoints, mockTrip } from '../../mocks/data'
import { addFavoriteRoute, FavoriteLimitError, optionToRouteParams, type FavoriteRouteOption } from '../../lib/favorites'
import { getActiveRoute } from '../../lib/routeSelection'
import { RouteRecommendScreen } from '../28_RouteRecommend/RouteRecommendScreen'
import './RouteFavoriteSheetScreen.css'

const OPTIONS: { value: FavoriteRouteOption; label: string }[] = [
  { value: 'rec', label: '추천' },
  { value: 'fast', label: '최소 시간' },
  { value: 'short', label: '최단 거리' },
  { value: 'free', label: '무료 도로' },
]

export function RouteFavoriteSheetScreen() {
  const navigate = useNavigate()
  const active = getActiveRoute()
  const dest = active?.dest ?? {
    name: mockRoutePoints.end,
    address: '충남 천안시 동남구',
    x: mockTrip.destination[0],
    y: mockTrip.destination[1],
  }
  const waypoints = active?.waypoints ?? []
  const defaultName = waypoints.length
    ? `${dest.name} (${waypoints.map((w) => w.name).join(', ')} 경유)`.slice(0, 30)
    : `${dest.name} 가는 길`.slice(0, 30)

  const [name, setName] = useState(defaultName)
  const [nameError, setNameError] = useState('')
  const [option, setOption] = useState<FavoriteRouteOption>(active?.option ?? 'rec')
  const [saving, setSaving] = useState(false)

  const handleClose = () => navigate('/route', { replace: true })

  const handleSave = async () => {
    if (saving) return
    const trimmed = name.trim()
    if (!trimmed) {
      setNameError('경로 이름을 입력해 주세요.')
      return
    }
    setNameError('')
    setSaving(true)
    try {
      const params = optionToRouteParams(option)
      await addFavoriteRoute({
        name: trimmed,
        dest: { name: dest.name, address: dest.address, x: dest.x, y: dest.y },
        waypoints,
        priority: params.priority,
        avoid: params.avoid,
      })
      handleClose()
    } catch (err) {
      if (!(err instanceof FavoriteLimitError)) throw err
      setNameError(err.message)
    } finally {
      setSaving(false)
    }
  }

  return (
    <RouteRecommendScreen>
      <BottomSheet backdrop onClose={handleClose} label="이 경로 즐겨찾기">
        <h2 className="sheet__title">이 경로 즐겨찾기</h2>
        <p className="sheet__desc">자주 가는 길을 저장하면 홈에서 바로 안내를 시작해요.</p>

        <div className="fav-sheet__name">
          <TextField
            label="이름"
            value={name}
            onChange={(v) => {
              setName(v)
              if (nameError) setNameError('')
            }}
            placeholder="경로 이름"
            status={nameError ? 'error' : 'default'}
            help={nameError || undefined}
          />
        </div>

        <p className="field-label" style={{ marginTop: 22 }}>경로</p>
        <div className="fav-sheet__points">
          <div><span className="route__dot route__dot--start" />출발 · 그때의 내 위치</div>
          {waypoints.map((w, i) => (
            <div key={`${w.name}-${i}`}><span className="route__dot route__dot--via" />경유 · {w.name}</div>
          ))}
          <div><span className="route__dot route__dot--end" />도착 · {dest.name}</div>
        </div>

        <p className="field-label" style={{ marginTop: 22 }}>경로 옵션</p>
        <div className="fav-sheet__options">
          <ChoiceChips fit nowrap options={OPTIONS} value={option} onChange={setOption} />
        </div>

        <div style={{ marginTop: 56 }}>
          <InfoNote>
            경로 모양이 아니라 조건(경유지 · 옵션)을 저장해요.
            <br />
            누를 때마다 그때 교통 상황으로 다시 찾아요.
          </InfoNote>
        </div>
        <Button loading={saving} onClick={() => void handleSave()} style={{ marginTop: 16 }}>저장</Button>
      </BottomSheet>
    </RouteRecommendScreen>
  )
}
