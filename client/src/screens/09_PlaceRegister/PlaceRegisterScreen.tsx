// [프레임] 장소 등록  |  주소: /places/new — 검색으로 위치를 정하고 이름 붙여 저장
// 핀은 검색으로 고른 자리에 꽂혀 있어요. 지도를 움직여도 핀·주소는 그대로이고,
// 위치를 바꾸려면 위 검색창에서 다시 검색해요. (지도를 끌어서 바꾸는 방식은 쓰지 않아요)
//
// ⚠ 검색 결과(카카오) 좌표를 그대로 저장해요 → coordSource: 'search' 로 표시해 둬요.
//    정식 출시 전에는 행안부 도로명주소(juso) 검색으로 바꾸는 게 좋아요. (server/src/models/Place.js 참고)
import { useEffect, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { BottomSheet, Button, ChoiceChips, Icon, IconTile, TextField } from '../../components/ui'
import { getLastKnownLocation, MapView, type LngLat } from '../../components/map/MapView'
import { addFavoritePlace, FavoriteLimitError, type FavoritePlaceKind } from '../../lib/favorites'
import type { Place } from '../../lib/recentSearch'
import './PlaceRegisterScreen.css'

type PlaceName = 'home' | 'work' | 'school' | 'custom'
const PLACE_NAMES: { value: PlaceName; label: string }[] = [
  { value: 'home', label: '집' },
  { value: 'work', label: '회사' },
  { value: 'school', label: '학교' },
  { value: 'custom', label: '직접 입력' },
]

const DEFAULT_CENTER: LngLat = [127.1464, 36.8101] // 천안역 근처

type RegisterLocationState = {
  presetKind?: PlaceName
  /** 검색 화면에서 고른 장소 */
  pickedPlace?: Place
  /** 이미 등록된 장소를 고칠 때 (예: 즐겨찾기 관리 > 집 > 수정) — 지금 위치를 먼저 보여 줘요 */
  currentPlace?: Place
}

/** '집으로', '회사로'처럼 받침에 맞춰 조사를 붙여요 */
function withRo(word: string) {
  const code = word.charCodeAt(word.length - 1) - 0xac00
  const jong = code >= 0 && code <= 11171 ? code % 28 : 0
  return jong === 0 || jong === 8 ? `${word}로` : `${word}으로`
}

export function PlaceRegisterScreen() {
  const navigate = useNavigate()
  const location = useLocation()
  const navState = (location.state as RegisterLocationState | null) ?? null
  const picked = navState?.pickedPlace ?? null

  const [name, setName] = useState<PlaceName>(navState?.presetKind ?? 'home')
  const [customName, setCustomName] = useState(picked?.name ?? '')
  const [nameError, setNameError] = useState('')
  const [limitError, setLimitError] = useState('')
  const [saving, setSaving] = useState(false)

  // 핀이 꽂힐 장소: 검색에서 고른 곳 > 고치려는 원래 장소 > 없음(검색 전)
  const [chosen, setChosen] = useState<Place | null>(picked ?? navState?.currentPlace ?? null)
  useEffect(() => {
    if (!picked) return
    setChosen(picked)
    if (name === 'custom') setCustomName(picked.name)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [picked?.id, picked?.x, picked?.y])

  const pin: LngLat | null = chosen ? [chosen.x, chosen.y] : null
  const mapCenter: LngLat = pin ?? getLastKnownLocation() ?? DEFAULT_CENTER
  const nameLabel = PLACE_NAMES.find((n) => n.value === name)!.label

  const handleSearch = () => {
    navigate('/search', { state: { mode: 'pick-place', presetKind: name } })
  }

  const handleSave = async () => {
    if (saving) return
    if (!chosen) return handleSearch()
    const finalLabel = name === 'custom' ? customName.trim() : nameLabel
    if (!finalLabel) {
      setNameError('장소 이름을 입력해 주세요.')
      return
    }
    setNameError('')
    setLimitError('')
    setSaving(true)
    const kind: FavoritePlaceKind = name === 'home' ? 'HOME' : name === 'work' ? 'WORK' : 'CUSTOM'
    try {
      await addFavoritePlace({
        kind,
        name: finalLabel,
        address: chosen.address || finalLabel,
        x: chosen.x,
        y: chosen.y,
        coordSource: picked ? 'search' : 'pin', // 검색으로 고른 좌표인지 표시 (원래 장소 그대로면 원래대로)
      })
      navigate('/favorites', { replace: true })
    } catch (err) {
      if (!(err instanceof FavoriteLimitError)) throw err
      setLimitError(err.message)
    } finally {
      setSaving(false)
    }
  }

  return (
    <main className="screen screen--map">
      <MapView parks level={3} center={mapCenter} pin={pin} myLocation={!chosen} />
      <div className="map-top">
        <button className="square-btn" onClick={() => navigate(-1)} aria-label="뒤로 가기">
          <Icon name="back" size={22} strokeWidth={2.4} />
        </button>
        <button className="map-search map-search--active" onClick={handleSearch}>
          <Icon name="search" size={18} />
          {chosen ? chosen.name : '장소 이름이나 주소로 검색'}
        </button>
      </div>
      <BottomSheet flat label="장소 정보">
        <div className="place-head">
          <IconTile name={name === 'home' ? 'home' : 'pin'} size={44} bg="var(--green-card)" />
          <div>
            <b>{chosen ? chosen.name : '위치를 검색해 주세요'}</b>
            <p>{chosen ? chosen.address : '위 검색창에서 장소 이름이나 주소를 찾아 주세요'}</p>
          </div>
        </div>
        <p className="field-label" style={{ marginTop: 18 }}>이름</p>
        <ChoiceChips
          fit
          options={PLACE_NAMES}
          value={name}
          onChange={(v) => {
            setName(v)
            setNameError('')
            if (v === 'custom' && !customName && chosen?.name) setCustomName(chosen.name)
          }}
        />
        {name === 'custom' && (
          <div style={{ marginTop: 12 }}>
            <TextField
              placeholder="예: 헬스장, 본가, 자주 가는 카페"
              value={customName}
              onChange={(v) => {
                setCustomName(v)
                if (nameError) setNameError('')
              }}
              status={nameError ? 'error' : 'default'}
              help={nameError || undefined}
            />
          </div>
        )}
        <p className="hint" style={{ marginTop: 14 }}>
          {chosen ? '위치를 바꾸려면 위 검색창에서 다시 검색해 주세요. 지도를 움직여도 핀은 그 자리에 있어요.' : '검색해서 고른 곳에 핀이 꽂혀요.'}
        </p>
        {limitError && (
          <p className="hint" role="alert" style={{ marginTop: 8, color: 'var(--danger)' }}>{limitError}</p>
        )}
        <Button style={{ marginTop: 20 }} loading={saving} onClick={() => void handleSave()}>
          {!chosen ? '장소 검색하기' : name === 'custom' ? '저장' : `${withRo(nameLabel)} 저장`}
        </Button>
      </BottomSheet>
    </main>
  )
}
