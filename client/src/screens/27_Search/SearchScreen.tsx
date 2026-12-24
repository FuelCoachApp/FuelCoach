// [프레임] 목적지 검색  |  주소: /search
// - 처음엔 빈 칸. 입력하고 0.3초 쉬면 서버(/api/places/search)로 전국 장소 · 주소를 찾아요.
// - 장소를 고르면 '최근'에 바로 올라가고(실시간 반영), 경로 추천·장소 등록·경유지 추가 등 호출한 화면으로 넘겨요.
import { useLocation, useNavigate } from 'react-router-dom'
import { PlaceSearch } from '../../components/search/PlaceSearch'
import type { Place } from '../../lib/recentSearch'
import { getActiveRoute, setActiveRoute } from '../../lib/routeSelection'

type SearchModeState = {
  mode?: 'pick-place' | 'pick-via' | 'pick-origin' | 'pick-dest'
  presetKind?: 'home' | 'work' | 'school' | 'custom'
}

export function SearchScreen() {
  const navigate = useNavigate()
  const location = useLocation()
  const navState = (location.state as SearchModeState | null) ?? null
  const mode = navState?.mode

  const handlePick = (place: Place) => {
    if (mode === 'pick-place') {
      navigate('/places/new', {
        replace: true,
        state: { pickedPlace: place, presetKind: navState?.presetKind },
      })
      return
    }

    if (mode === 'pick-via') {
      const current = getActiveRoute()
      if (current) {
        const nextWaypoints = [
          ...(current.waypoints ?? []).filter((w) => w.name !== place.name),
          { name: place.name, address: place.address, x: place.x, y: place.y },
        ].slice(0, 3)
        setActiveRoute({ ...current, waypoints: nextWaypoints })
      }
      navigate(-1)
      return
    }

    if (mode === 'pick-origin') {
      const current = getActiveRoute()
      if (current) {
        setActiveRoute({
          ...current,
          origin: { id: place.id, name: place.name, address: place.address, x: place.x, y: place.y },
        })
      }
      navigate(-1)
      return
    }

    if (mode === 'pick-dest') {
      const current = getActiveRoute()
      setActiveRoute({
        origin: current?.origin ?? null,
        dest: { id: place.id, name: place.name, address: place.address, x: place.x, y: place.y },
        waypoints: current?.waypoints ?? [],
        option: current?.option ?? 'rec',
      })
      navigate(-1)
      return
    }

    setActiveRoute({
      origin: null,
      dest: { id: place.id, name: place.name, address: place.address, x: place.x, y: place.y },
      waypoints: [],
      option: 'rec',
    })
    navigate('/route')
  }

  const handleUseCurrentLocation = () => {
    const current = getActiveRoute()
    if (current) {
      setActiveRoute({ ...current, origin: null })
    }
    navigate(-1)
  }

  const homeSearch = mode === 'pick-place' && navState?.presetKind === 'home'
  const placeholder =
    homeSearch
      ? '집 주소 검색'
      : mode === 'pick-place'
        ? '즐겨찾기할 장소 검색'
        : mode === 'pick-via'
          ? '경유할 장소 검색'
          : mode === 'pick-origin'
            ? '출발지 검색'
            : mode === 'pick-dest'
              ? '도착지 검색'
              : '어디로 갈까요?'

  return (
    <PlaceSearch
      placeholder={placeholder}
      label={mode === 'pick-origin' ? '출발지 검색' : '목적지 검색'}
      onPick={handlePick}
      onBack={() => navigate(-1)}
      remember={!mode || mode === 'pick-dest'}
      onUseCurrentLocation={mode === 'pick-origin' ? handleUseCurrentLocation : undefined}
      pickLabel={mode === 'pick-origin' ? '출발' : mode === 'pick-via' ? '경유' : mode === 'pick-place' ? '선택' : '도착'}
    />
  )
}
