// [프레임] 목적지 검색  |  주소: /search
// - 처음엔 빈 칸. 입력하고 0.3초 쉬면 서버(/api/places/search)로 천안 지역 장소만 찾아요.
//   (집 등록은 전국에서 찾아요 — 천안 밖에 사는 사람도 집을 등록할 수 있게)
// - 장소를 고르면 '최근'에 바로 올라가고(실시간 반영), 경로 추천·장소 등록·경유지 추가 등 호출한 화면으로 넘겨요.
import { useLocation, useNavigate } from 'react-router-dom'
import { PlaceSearch } from '../../components/search/PlaceSearch'
import type { Place } from '../../lib/recentSearch'
import { getActiveRoute, setActiveRoute } from '../../lib/routeSelection'

type SearchModeState = {
  mode?: 'pick-place' | 'pick-via'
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

    setActiveRoute({
      dest: { id: place.id, name: place.name, address: place.address, x: place.x, y: place.y },
      waypoints: [],
      option: 'rec',
    })
    navigate('/route')
  }

  const homeSearch = mode === 'pick-place' && navState?.presetKind === 'home'
  const placeholder =
    homeSearch
      ? '집 주소 검색 (전국)'
      : mode === 'pick-place'
      ? '즐겨찾기할 장소 검색'
      : mode === 'pick-via'
        ? '경유할 장소 검색'
        : '어디로 갈까요?'

  return <PlaceSearch placeholder={placeholder} onPick={handlePick} onBack={() => navigate(-1)} remember={!mode} nationwide={homeSearch} />
}
