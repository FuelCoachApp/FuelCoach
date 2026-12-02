// [화면] 테마 · 사용자 설정 팔레트  |  주소: /settings/theme
// 바탕(다크·라이트)과 강조색을 직접 골라요. 고르는 즉시 앱 전체에 반영돼요. 주행 화면은 항상 다크예요.
import { useEffect } from 'react'
import { Badge, Button, Card, Header, Screen, Segmented, Toggle } from '../../components/ui'
import { ACCENT_PRESETS, DEFAULT_ACCENT, themeStore, updateTheme } from '../../lib/theme'
import './ThemePaletteScreen.css'

export function ThemePaletteScreen() {
  const theme = themeStore.useValue()
  // 이 화면에 들어오면 사용자 설정 테마로 바꿔요
  useEffect(() => {
    if (themeStore.get().mode !== 'custom') updateTheme({ mode: 'custom' })
  }, [])
  const accent = theme.accent.toLowerCase()

  return (
    <Screen padded footer={<Button variant="secondary" onClick={() => updateTheme({ base: 'dark', accent: DEFAULT_ACCENT })}>기본 색으로 되돌리기</Button>}>
      <Header title="사용자 설정 테마" />
      <p className="page-desc" style={{ margin: '4px 0 18px' }}>바탕 밝기와 강조색을 골라 나만의 테마를 만들어요. 바로 적용돼요.</p>

      <p className="section-label" style={{ marginBottom: 8 }}>바탕</p>
      <Segmented
        tone="dark"
        ariaLabel="바탕 밝기"
        value={theme.base}
        onChange={(base) => updateTheme({ mode: 'custom', base })}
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
            onClick={() => updateTheme({ mode: 'custom', accent: c.value })}
          />
        ))}
        <label className={`palette__swatch palette__custom ${ACCENT_PRESETS.some((c) => c.value === accent) ? '' : 'palette__swatch--on'}`} title="직접 고르기">
          <input
            type="color"
            value={accent}
            aria-label="강조색 직접 고르기"
            onChange={(e) => updateTheme({ mode: 'custom', accent: e.target.value })}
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
