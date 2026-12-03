// [화면] 테마 · 사용자 설정 팔레트  |  주소: /settings/theme
// 바탕(다크·라이트)과 강조색을 골라요. 고르는 동안은 앱 전체에 '미리 보기'로만 바뀌고,
// [저장하기]를 눌러야 저장돼요. 저장하지 않고 뒤로 가면 들어오기 전 테마로 돌아가요. 주행 · 안심주행 화면에도 적용돼요.
import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Badge, Button, Card, Header, Screen, Segmented, Toggle } from '../../components/ui'
import { ACCENT_PRESETS, applyTheme, DEFAULT_ACCENT, themeStore, updateTheme, type Theme } from '../../lib/theme'
import './ThemePaletteScreen.css'

export function ThemePaletteScreen() {
  const navigate = useNavigate()
  // 들어올 때 저장돼 있던 테마에서 시작 (다크·라이트였으면 그 바탕으로)
  const [draft, setDraft] = useState<Theme>(() => {
    const saved = themeStore.get()
    return { mode: 'custom', base: saved.mode === 'custom' ? saved.base : saved.mode, accent: saved.accent }
  })
  const update = (patch: Partial<Theme>) => setDraft((d) => ({ ...d, ...patch }))

  // 고르는 동안 미리 보기 (저장은 안 해요)
  useEffect(() => {
    applyTheme(draft)
  }, [draft])
  // 화면을 떠날 때: 저장된 테마로 다시 칠해요 → 저장 안 했으면 원래 테마로 돌아가요
  useEffect(() => () => applyTheme(themeStore.get()), [])

  const saved = themeStore.useValue()
  const dirty = saved.mode !== 'custom' || saved.base !== draft.base || saved.accent.toLowerCase() !== draft.accent.toLowerCase()

  const handleSave = () => {
    updateTheme(draft)
    // 설정 화면에서 들어왔으면 뒤로, 주소로 바로 열었으면 설정 화면으로
    if ((window.history.state as { idx?: number } | null)?.idx) navigate(-1)
    else navigate('/settings', { replace: true })
  }

  const theme = draft
  const accent = theme.accent.toLowerCase()

  return (
    <Screen
      padded
      footer={
        <div style={{ display: 'flex', gap: 10 }}>
          <Button variant="secondary" onClick={() => update({ base: 'dark', accent: DEFAULT_ACCENT })} style={{ flex: 1 }}>
            기본 색
          </Button>
          <Button onClick={handleSave} disabled={!dirty} style={{ flex: 2 }}>
            저장하기
          </Button>
        </div>
      }
    >
      <Header title="사용자 설정 테마" />
      <p className="page-desc" style={{ margin: '4px 0 18px' }}>
        바탕 밝기와 강조색을 골라 나만의 테마를 만들어요. [저장하기]를 눌러야 적용돼요.
      </p>

      <p className="section-label" style={{ marginBottom: 8 }}>바탕</p>
      <Segmented
        tone="dark"
        ariaLabel="바탕 밝기"
        value={theme.base}
        onChange={(base) => update({ base })}
        options={[
          { value: 'dark', label: '어둡게' },
          { value: 'light', label: '밝게' },
        ]}
      />

      <p className="section-label" style={{ margin: '22px 0 8px' }}>강조색</p>
      <div className="palette" role="radiogroup" aria-label="강조색">
        {ACCENT_PRESETS.map((c) => (
          <button
            key={c.value}
            role="radio"
            aria-checked={accent === c.value}
            aria-label={c.name}
            className={`palette__swatch ${accent === c.value ? 'palette__swatch--on' : ''}`}
            style={{ background: c.value }}
            onClick={() => update({ accent: c.value })}
          />
        ))}
        <label className={`palette__swatch palette__custom ${ACCENT_PRESETS.some((c) => c.value === accent) ? '' : 'palette__swatch--on'}`} title="직접 고르기">
          <input
            type="color"
            value={accent}
            aria-label="강조색 직접 고르기"
            onChange={(e) => update({ accent: e.target.value })}
          />
          <span aria-hidden>+</span>
        </label>
      </div>
      <p className="hint" style={{ marginTop: 8 }}>마지막 칸(+)을 누르면 원하는 색을 직접 고를 수 있어요 · 지금 {accent.toUpperCase()}</p>

      <p className="section-label" style={{ margin: '22px 0 8px' }}>미리 보기</p>
      <Card className="palette-preview">
        <div className="palette-preview__row">
          <b>탄력주행 코칭</b>
          <Badge tone="mint">추천</Badge>
        </div>
        <p>이번 달 절감 금액 <span className="palette-preview__mint">약 3,200원</span></p>
        <div className="palette-preview__row" style={{ marginTop: 12 }}>
          <span>음성 안내</span>
          <Toggle checked onChange={() => {}} label="미리 보기 토글" />
        </div>
        <Button style={{ marginTop: 14 }}>버튼</Button>
      </Card>
    </Screen>
  )
}
