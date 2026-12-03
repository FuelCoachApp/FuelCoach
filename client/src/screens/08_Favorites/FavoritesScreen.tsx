// [프레임] 즐겨찾기 관리  |  주소: /favorites
// - 탭: 장소 / 경로 — 고른 탭의 목록만 보여 줘요
// - 편집 모드 없이, 줄마다 바로 [수정] [삭제]
//     수정: 경로·장소 이름은 그 자리에서 바꾸기, 집은 위치를 다시 고르는 화면으로
//     삭제: 한 번 더 눌러야 지워져요 (3초 안에 '정말 삭제'를 누르기)
// - 줄을 누르면 그곳으로 경로 추천
import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Badge, Card, Header, Icon, InfoNote, Screen, Segmented } from '../../components/ui'
import {
  formatRoutePath,
  MAX_FAVORITES,
  routeOptionLabel,
  routeParamsToOption,
  useFavorites,
  type FavoritePlace,
  type FavoriteRoute,
} from '../../lib/favorites'
import { addRecent, shortAddress } from '../../lib/recentSearch'
import { setActiveRoute } from '../../lib/routeSelection'
import './FavoritesScreen.css'

type FavTab = 'places' | 'routes'
type Renaming = { kind: 'route' | 'place'; id: string } | null

const CONFIRM_MS = 3000 // '정말 삭제'를 누를 수 있는 시간

export function FavoritesScreen() {
  const navigate = useNavigate()
  const [tab, setTab] = useState<FavTab>('places')
  const [renaming, setRenaming] = useState<Renaming>(null)
  const [renameText, setRenameText] = useState('')
  const [confirmId, setConfirmId] = useState<string | null>(null)
  const confirmTimer = useRef<number | undefined>(undefined)
  useEffect(() => () => window.clearTimeout(confirmTimer.current), [])

  const { home, places, allPlaces, routes: favoriteRoutes, updateRoute, updatePlace, removePlace, removeRoute } = useFavorites()
  const placesFull = allPlaces.length >= MAX_FAVORITES

  /* ---------- 이름 바꾸기 ---------- */
  const startRename = (kind: 'route' | 'place', id: string, name: string) => {
    setConfirmId(null)
    setRenaming({ kind, id })
    setRenameText(name)
  }
  const saveRename = async () => {
    if (!renaming) return
    const trimmed = renameText.trim()
    if (trimmed) {
      if (renaming.kind === 'route') await updateRoute(renaming.id, { name: trimmed })
      else await updatePlace(renaming.id, { name: trimmed })
    }
    setRenaming(null)
  }

  /* ---------- 삭제: 한 번 더 확인 ---------- */
  const askDelete = (id: string, remove: () => Promise<void>) => {
    if (confirmId === id) {
      window.clearTimeout(confirmTimer.current)
      setConfirmId(null)
      void remove()
      return
    }
    setRenaming(null)
    setConfirmId(id)
    window.clearTimeout(confirmTimer.current)
    confirmTimer.current = window.setTimeout(() => setConfirmId(null), CONFIRM_MS)
  }

  /* ---------- 줄 누르기 → 경로 추천 ---------- */
  const handleOpenRoute = (route: FavoriteRoute) => {
    if (Number.isFinite(route.dest.x) && Number.isFinite(route.dest.y)) {
      addRecent({ id: `route-${route.id}`, name: route.dest.name, address: route.dest.address || '', x: route.dest.x!, y: route.dest.y! })
      setActiveRoute({
        dest: { name: route.dest.name, address: route.dest.address, x: route.dest.x!, y: route.dest.y! },
        waypoints: route.waypoints,
        option: routeParamsToOption(route.priority, route.avoid),
      })
    }
    navigate('/route')
  }
  const handleOpenPlace = (place: FavoritePlace) => {
    addRecent({ id: place.id, name: place.name, address: place.address, x: place.x, y: place.y })
    setActiveRoute({ dest: { id: place.id, name: place.name, address: place.address, x: place.x, y: place.y }, waypoints: [], option: 'rec' })
    navigate('/route')
  }

  /* ---------- 줄마다 붙는 [수정] [삭제] ---------- */
  const actions = (name: string, id: string, onEdit: () => void, remove: () => Promise<void>) => (
    <div className="fav-actions">
      <button type="button" className="fav-action fav-action--mint" onClick={onEdit} aria-label={`${name} 수정`}>
        수정
      </button>
      <button
        type="button"
        className={`fav-action fav-action--danger ${confirmId === id ? 'fav-action--confirm' : ''}`}
        onClick={() => askDelete(id, remove)}
        aria-label={confirmId === id ? `${name} 정말 삭제` : `${name} 삭제`}
      >
        {confirmId === id ? '정말 삭제' : '삭제'}
      </button>
    </div>
  )

  // 이름 바꾸는 칸 (경로·장소 같이 써요)
  const renameBox = (label: string) => (
    <div className="fav-rename">
      <input
        className="fav-rename__input"
        value={renameText}
        onChange={(e) => setRenameText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') void saveRename()
          if (e.key === 'Escape') setRenaming(null)
        }}
        maxLength={20}
        autoFocus
        aria-label={label}
      />
      <button type="button" className="fav-action fav-action--mint" onClick={() => void saveRename()}>저장</button>
      <button type="button" className="fav-action" onClick={() => setRenaming(null)}>취소</button>
    </div>
  )

  const routesSection = (
    <section aria-label="경로">
      <Card style={{ padding: '2px 16px' }}>
        {favoriteRoutes.length === 0 ? (
          <p className="fav-empty">저장된 경로가 아직 없어요.</p>
        ) : (
          favoriteRoutes.map((r, i) => (
            <div key={r.id} className="fav-item" style={i ? { borderTop: '1px solid var(--line)' } : undefined}>
              <span className="star-tile" style={{ width: 44, height: 44 }}><Icon name="star" size={20} /></span>
              {renaming?.kind === 'route' && renaming.id === r.id ? (
                renameBox('경로 이름')
              ) : (
                <>
                  <button className="fav-item__body" onClick={() => handleOpenRoute(r)}>
                    <b>{r.name}</b>
                    <span>{formatRoutePath(r)}</span>
                    <Badge tone="dark" style={{ marginTop: 8 }}>{routeOptionLabel(r.priority, r.avoid)}</Badge>
                  </button>
                  {actions(r.name, r.id, () => startRename('route', r.id, r.name), () => removeRoute(r.id))}
                </>
              )}
            </div>
          ))
        )}
      </Card>
      <div style={{ marginTop: 16 }}>
        <InfoNote bare>경로 추천 화면에서 ☆를 누르면 경로가 여기에 저장돼요. 홈의 즐겨찾기 탭에서도 바로 보여요.</InfoNote>
      </div>
    </section>
  )

  const placesSection = (
    <section aria-label="장소">
      <Card style={{ padding: '0 16px' }}>
        {/* 집: 수정 = 위치 다시 고르기 */}
        <div className="fav-item fav-item--place">
          {home ? (
            <>
              <button className="fav-item__body" onClick={() => handleOpenPlace(home)}>
                <b className="fav-place__title"><Icon name="home" size={18} /><span className="fav-place__name">집</span></b>
                <span>{shortAddress(home.address) || '위치 등록됨'}</span>
              </button>
              {actions(
                '집',
                home.id,
                () =>
                  navigate('/places/new', {
                    state: { presetKind: 'home', currentPlace: { id: home.id, name: '집', address: home.address, x: home.x, y: home.y } },
                  }),
                () => removePlace(home.id),
              )}
            </>
          ) : (
            <>
              <div className="fav-item__body">
                <b className="fav-place__title"><Icon name="home" size={18} /><span className="fav-place__name">집</span></b>
                <span>아직 등록하지 않았어요</span>
              </div>
              <button type="button" className="fav-place__register" onClick={() => navigate('/places/new', { state: { presetKind: 'home' } })}>
                등록하기 ›
              </button>
            </>
          )}
        </div>

        {/* 내 장소: 수정 = 이름 바꾸기 */}
        {places.map((p) => (
          <div key={p.id} className="fav-item fav-item--place" style={{ borderTop: '1px solid var(--line)' }}>
            {renaming?.kind === 'place' && renaming.id === p.id ? (
              renameBox('장소 이름')
            ) : (
              <>
                <button className="fav-item__body" onClick={() => handleOpenPlace(p)}>
                  <b className="fav-place__title"><Icon name="star" size={18} className="fav-place__star" /><span className="fav-place__name">{p.name}</span></b>
                  <span>{shortAddress(p.address) || '천안'}</span>
                </button>
                {actions(p.name, p.id, () => startRename('place', p.id, p.name), () => removePlace(p.id))}
              </>
            )}
          </div>
        ))}

        <button
          type="button"
          className="fav-place__add"
          disabled={placesFull}
          onClick={() => navigate('/places/new', { state: { presetKind: home ? 'custom' : 'home' } })}
        >
          <span className="fav-place__add-icon"><Icon name="plus" size={16} /></span>
          {placesFull ? `장소는 ${MAX_FAVORITES}개까지 등록할 수 있어요` : '새 장소 등록'}
        </button>
      </Card>
    </section>
  )

  return (
    <Screen padded>
      <Header title="즐겨찾기 관리" />
      <Segmented
        ariaLabel="즐겨찾기 종류"
        value={tab}
        onChange={setTab}
        options={[
          { value: 'places', label: '장소' },
          { value: 'routes', label: '경로' },
        ]}
      />
      <div style={{ marginTop: 16, paddingBottom: 24 }}>{tab === 'routes' ? routesSection : placesSection}</div>
    </Screen>
  )
}
