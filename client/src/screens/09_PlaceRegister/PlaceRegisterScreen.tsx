// [프레임] 장소 등록  |  주소: /places/new — 지도에서 위치를 정하고 이름 붙여 저장
import { useEffect, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { BottomSheet, Button, ChoiceChips, Icon, IconTile, TextField } from '../../components/ui'
import { LocateButton } from '../../components/drive/DriveParts'
import { getLastKnownLocation, MapView, type LngLat, type LocateState } from '../../components/map/MapView'
import { apiFetch } from '../../lib/auth'
import { addFavoritePlace, type FavoritePlaceKind } from '../../lib/favorites'
import type { Place } from '../../lib/recentSearch'
import './PlaceRegisterScreen.css'

type PlaceName = 'home' | 'work' | 'school' | 'custom'
const PLACE_NAMES: { value: PlaceName; label: string }[] = [
  { value: 'home', label: '집' },
  { value: 'work', label: '회사' },
  { value: 'school', label: '학교' },
  { value: 'custom', label: '직접 입력' },
]

const DEFAULT_PIN: LngLat = [127.1464, 36.8101] // 천안역 근처

type RegisterLocationState = {
  presetKind?: PlaceName
  pickedPlace?: Place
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
  const picked = navState?.pickedPlace

  const [name, setName] = useState<PlaceName>(navState?.presetKind ?? 'home')
  const [customName, setCustomName] = useState(picked?.name ?? '')
  const [nameError, setNameError] = useState('')
  const [saving, setSaving] = useState(false)
  const [locateTrigger, setLocateTrigger] = useState(0)
  const [locateState, setLocateState] = useState<LocateState>('idle')

  const initialCoords: LngLat = picked ? [picked.x, picked.y] : (getLastKnownLocation() ?? DEFAULT_PIN)
  const [mapCenter, setMapCenter] = useState<LngLat>(initialCoords)
  const [pinCenter, setPinCenter] = useState<LngLat>(initialCoords)
  const [placeInfo, setPlaceInfo] = useState<{ name: string; address: string }>({
    name: picked?.name || '지도를 움직여 위치를 맞춰 주세요',
    address: picked?.address || '핀이 가리키는 위치가 저장돼요',
  })

  // 검색에서 고른 장소로 돌아왔을 때 핀·정보를 바로 반영해요
  const skipFirstReverseRef = useRef(Boolean(picked))
  useEffect(() => {
    if (!picked) return
    const coords: LngLat = [picked.x, picked.y]
    skipFirstReverseRef.current = true
    setMapCenter(coords)
    setPinCenter(coords)
    setPlaceInfo({ name: picked.name, address: picked.address })
    if (name === 'custom') setCustomName(picked.name)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [picked?.id, picked?.x, picked?.y])

  // 지도 핀이 멈추면 현재 핀 위치의 주소를 미리보기로 보여 줘요
  const pinKey = `${pinCenter[0].toFixed(5)},${pinCenter[1].toFixed(5)}`
  useEffect(() => {
    if (skipFirstReverseRef.current) {
      skipFirstReverseRef.current = false
      return
    }
    const ctrl = new AbortController()
    const t = window.setTimeout(() => {
      apiFetch(`/api/places/reverse?x=${pinCenter[0]}&y=${pinCenter[1]}`, { signal: ctrl.signal })
        .then(async (res) => {
          if (!res.ok) return
          const data = (await res.json()) as { name?: string; address?: string }
          if (data.address || data.name) {
            setPlaceInfo({
              name: data.name || data.address || '선택한 위치',
              address: data.address || data.name || '',
            })
          }
        })
        .catch(() => {
          /* 역지오코딩 실패해도 핀 좌표로 저장 가능 */
        })
    }, 250)
    return () => {
      window.clearTimeout(t)
      ctrl.abort()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pinKey])

  const nameLabel = PLACE_NAMES.find((n) => n.value === name)!.label

  const handleSearch = () => {
    navigate('/search', { state: { mode: 'pick-place', presetKind: name } })
  }

  const handleLocate = () => setLocateTrigger((n) => n + 1)

  const handleSave = async () => {
    if (saving) return
    const finalLabel = name === 'custom' ? customName.trim() : nameLabel
    if (!finalLabel) {
      setNameError('장소 이름을 입력해 주세요.')
      return
    }
    setNameError('')
    setSaving(true)
    const kind: FavoritePlaceKind = name === 'home' ? 'HOME' : name === 'work' ? 'WORK' : 'CUSTOM'
    try {
      await addFavoritePlace({
        kind,
        name: finalLabel,
        address: placeInfo.address || finalLabel,
        x: pinCenter[0],
        y: pinCenter[1],
        coordSource: 'pin',
      })
      navigate('/favorites', { replace: true })
    } finally {
      setSaving(false)
    }
  }

  return (
    <main className="screen screen--map">
      <MapView
        parks
        centerPin
        center={mapCenter}
        myLocation={!picked}
        locateTrigger={locateTrigger}
        onLocateStateChange={setLocateState}
        onCenterChange={setPinCenter}
      >
        <span className="map-pin" style={{ left: '50%', top: '40%' }}>
          <Icon name="pin" size={40} strokeWidth={2.2} className="map-pin__icon" />
        </span>
      </MapView>
      <div className="map-top">
        <button className="square-btn" onClick={() => navigate(-1)} aria-label="뒤로 가기">
          <Icon name="back" size={22} strokeWidth={2.4} />
        </button>
        <button className="map-search map-search--active" onClick={handleSearch}>
          <Icon name="search" size={18} />
          {picked ? picked.name : '장소 이름으로 검색'}
        </button>
      </div>
      <LocateButton
        onClick={handleLocate}
        state={locateState}
        style={{ right: 16, top: 'calc(env(safe-area-inset-top) + 74px)' }}
      />
      <BottomSheet flat label="장소 정보">
        <div className="place-head">
          <IconTile name={name === 'home' ? 'home' : 'pin'} size={44} bg="var(--green-card)" />
          <div>
            <b>{placeInfo.name}</b>
            <p>{placeInfo.address}</p>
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
            if (v === 'custom' && !customName && picked?.name) setCustomName(picked.name)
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
        <p className="hint" style={{ marginTop: 14 }}>지도를 움직여서 위치를 정확히 맞출 수 있어요.</p>
        <Button style={{ marginTop: 20 }} loading={saving} onClick={() => void handleSave()}>
          {name === 'custom' ? '저장' : `${withRo(nameLabel)} 저장`}
        </Button>
      </BottomSheet>
    </main>
  )
}
