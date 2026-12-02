// [프레임] 즐겨찾기 관리  |  주소: /favorites
import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Badge, Card, Header, Icon, InfoNote, ListRow, Screen, Segmented } from '../../components/ui'
import {
  formatRoutePath,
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

export function FavoritesScreen() {
  const navigate = useNavigate()
  const [tab, setTab] = useState<FavTab>('routes')
  const [editing, setEditing] = useState(false)
  const [renamingId, setRenamingId] = useState<string | null>(null)
  const [renameText, setRenameText] = useState('')

  const { home, places, routes: favoriteRoutes, updateRoute, removePlace, removeRoute } = useFavorites()

  const handleToggleEdit = () => {
    setEditing((e) => !e)
    setRenamingId(null)
  }

  const handleStartRenameRoute = (route: FavoriteRoute) => {
    setRenamingId(route.id)
    setRenameText(route.name)
  }

  const handleSaveRenameRoute = async (id: string) => {
    const trimmed = renameText.trim()
    if (trimmed) {
      await updateRoute(id, { name: trimmed })
    }
    setRenamingId(null)
  }

  const handleOpenRoute = (route: FavoriteRoute) => {
    if (editing) return
    if (Number.isFinite(route.dest.x) && Number.isFinite(route.dest.y)) {
      addRecent({
        id: `route-${route.id}`,
        name: route.dest.name,
        address: route.dest.address || '',
        x: route.dest.x!,
        y: route.dest.y!,
      })
      setActiveRoute({
        dest: {
          name: route.dest.name,
          address: route.dest.address,
          x: route.dest.x!,
          y: route.dest.y!,
        },
        waypoints: route.waypoints,
        option: routeParamsToOption(route.priority, route.avoid),
      })
    }
    navigate('/route')
  }

  const handleOpenPlace = (place: FavoritePlace) => {
    if (editing) return
    addRecent({ id: place.id, name: place.name, address: place.address, x: place.x, y: place.y })
    setActiveRoute({
      dest: { id: place.id, name: place.name, address: place.address, x: place.x, y: place.y },
      waypoints: [],
      option: 'rec',
    })
    navigate('/route')
  }

  // 디자인대로 두 묶음을 모두 보여주고, 탭은 고른 묶음을 위로 올려요
  const routesSection = (
    <section key="routes" aria-label="경로">
      {tab === 'places' && <p className="section-label" style={{ margin: '24px 0 10px' }}>경로</p>}
      <Card style={{ padding: '2px 16px' }}>
        {favoriteRoutes.length === 0 ? (
          <p className="fav-empty">저장된 경로가 아직 없어요.</p>
        ) : (
          favoriteRoutes.map((r, i) => (
            <div key={r.id} className="fav-route" style={i ? { borderTop: '1px solid var(--line)' } : undefined}>
              <span className="star-tile" style={{ width: 44, height: 44 }}><Icon name="star" size={20} /></span>
              {renamingId === r.id ? (
                <div className="fav-route__rename">
                  <input
                    className="fav-route__input"
                    value={renameText}
                    onChange={(e) => setRenameText(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') void handleSaveRenameRoute(r.id)
                      if (e.key === 'Escape') setRenamingId(null)
                    }}
                    maxLength={30}
                    autoFocus
                    aria-label="경로 이름"
                  />
                  <button type="button" className="fav-action fav-action--mint" onClick={() => void handleSaveRenameRoute(r.id)}>
                    저장
                  </button>
                </div>
              ) : (
                <>
                  <button className="fav-route__body" onClick={() => handleOpenRoute(r)}>
                    <b>{r.name}</b>
                    <span>{formatRoutePath(r)}</span>
                    <Badge tone="dark" style={{ marginTop: 8 }}>{routeOptionLabel(r.priority, r.avoid)}</Badge>
                  </button>
                  {editing ? (
                    <button
                      type="button"
                      className="fav-action fav-action--danger"
                      onClick={() => void removeRoute(r.id)}
                      aria-label={`${r.name} 삭제`}
                    >
                      삭제
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="fav-route__edit"
                      onClick={() => handleStartRenameRoute(r)}
                      aria-label={`${r.name} 수정`}
                    >
                      <Icon name="pencil" size={18} />
                    </button>
                  )}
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
    <section key="places" aria-label="장소">
      <p className="section-label" style={{ margin: tab === 'places' ? '8px 0 10px' : '24px 0 10px' }}>장소</p>
      <Card style={{ padding: '0 16px' }}>
        <ListRow
          title={<span className="fav-place__title"><Icon name="home" size={18} />집</span>}
          sub={home ? (shortAddress(home.address) || '위치 등록됨') : '아직 등록하지 않았어요'}
          chevron={Boolean(home) && !editing}
          onClick={home && !editing ? () => handleOpenPlace(home) : undefined}
          trailing={
            !home ? (
              <button
                type="button"
                className="fav-place__register"
                onClick={() => navigate('/places/new', { state: { presetKind: 'home' } })}
              >
                등록하기 ›
              </button>
            ) : editing ? (
              <div className="fav-place__actions">
                <button
                  type="button"
                  className="fav-action fav-action--mint"
                  onClick={() => navigate('/places/new', { state: { presetKind: 'home' } })}
                >
                  변경
                </button>
                <button
                  type="button"
                  className="fav-action fav-action--danger"
                  onClick={() => void removePlace(home.id)}
                >
                  삭제
                </button>
              </div>
            ) : undefined
          }
        />
        {places.map((p) => (
          <ListRow
            key={p.id}
            title={<span className="fav-place__title"><Icon name="star" size={18} className="fav-place__star" />{p.name}</span>}
            sub={shortAddress(p.address) || '천안'}
            chevron={!editing}
            onClick={!editing ? () => handleOpenPlace(p) : undefined}
            trailing={
              editing ? (
                <button
                  type="button"
                  className="fav-action fav-action--danger"
                  onClick={() => void removePlace(p.id)}
                  aria-label={`${p.name} 삭제`}
                >
                  삭제
                </button>
              ) : undefined
            }
          />
        ))}
        <button
          type="button"
          className="fav-place__add"
          onClick={() => navigate('/places/new', { state: { presetKind: home ? 'custom' : 'home' } })}
        >
          <span className="fav-place__add-icon"><Icon name="plus" size={16} /></span>
          새 장소 등록
        </button>
      </Card>
    </section>
  )

  const placeCount = places.length + (home ? 1 : 0)

  return (
    <Screen padded>
      <Header
        title="즐겨찾기 관리"
        right={<button className="header__action" onClick={handleToggleEdit}>{editing ? '완료' : '편집'}</button>}
      />
      <Segmented
        ariaLabel="즐겨찾기 종류"
        value={tab}
        onChange={setTab}
        options={[
          { value: 'places', label: `장소 ${placeCount}` },
          { value: 'routes', label: `경로 ${favoriteRoutes.length}` },
        ]}
      />
      <div style={{ marginTop: 16, paddingBottom: 24 }}>{tab === 'routes' ? [routesSection, placesSection] : [placesSection, routesSection]}</div>
    </Screen>
  )
}

