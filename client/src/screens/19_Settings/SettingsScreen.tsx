// [프레임] 설정  |  주소: /settings
// 모든 설정은 바로 저장 · 반영돼요 (음성 · 화면 켜두기 · 자동 이동 → 주행/도착 화면, 테마 → 앱 전체).
import { useNavigate } from 'react-router-dom'
import { Card, Header, ListRow, Screen, Segmented, Slider, Toggle } from '../../components/ui'
import './SettingsScreen.css'
import { getUser, logout } from '../../lib/auth'
import { ding, speak, stopSpeaking, updateVoice, voiceSettings } from '../../lib/voice'
import { appSettings, updateAppSettings } from '../../lib/appSettings'
import { themeStore, updateTheme, type ThemeMode } from '../../lib/theme'
import type { PolicyId } from '../../lib/policies'
import { cameraReports, reportsAsUserCameras } from '../../lib/cameras'

function SettingRow({ title, sub, checked, onChange }: { title: string; sub?: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <div className="setting-row">
      <div>
        <div className="setting-row__title">{title}</div>
        {sub && <div className="setting-row__sub">{sub}</div>}
      </div>
      <Toggle checked={checked} onChange={onChange} label={title} />
    </div>
  )
}

export function SettingsScreen() {
  const navigate = useNavigate()
  const me = getUser()
  const v = voiceSettings.useValue()
  const s = appSettings.useValue()
  const theme = themeStore.useValue()
  const reports = cameraReports.useValue()
  const setReport = (id: string, patch: Partial<(typeof reports)[number]>) =>
    cameraReports.set((l) => l.map((r) => (r.id === id ? { ...r, ...patch } : r)))
  // 기록한 카메라를 팀 데이터(data/userCameras.json) 형식으로 복사 — 그 파일에 붙여 넣어 올리면 모두에게 반영돼요
  const copyReports = async () => {
    const text = JSON.stringify(reportsAsUserCameras(), null, 2)
    try {
      await navigator.clipboard.writeText(text)
      window.alert(`${reports.length}곳을 복사했어요. data/userCameras.json 목록에 붙여 넣어 올리면 모두에게 반영돼요.`)
    } catch {
      window.prompt('아래 글을 복사해 주세요', text)
    }
  }

  // 볼륨을 놓으면 그 크기로 바로 들려줘요
  const previewGuide = (vol: number) => {
    stopSpeaking()
    speak('길안내 음성 크기예요', vol)
  }
  const previewCoach = (vol: number) => {
    stopSpeaking()
    ding(vol)
    speak('코칭 음성 크기예요', vol)
  }

  const handleTheme = (mode: ThemeMode) => {
    if (mode === 'custom') {
      // 사용자 설정 → 팔레트에서 고르고 [저장하기]를 눌러야 바뀌어요 (뒤로 가면 지금 테마 그대로)
      navigate('/settings/theme')
      return
    }
    updateTheme({ mode })
  }
  const handleOpenPolicy = (id: PolicyId) => navigate(`/settings/policy/${id}`)
  // 토큰 삭제 → 로그인 화면
  const handleLogout = () => {
    logout()
    navigate('/login', { replace: true })
  }
  // 회원 탈퇴: 안내 확인 + 비밀번호 확인 화면으로
  const handleWithdraw = () => navigate('/settings/withdraw')

  return (
    <Screen padded>
      <Header title="설정" />

      <p className="section-label" style={{ margin: '4px 0 8px' }}>주행</p>
      <Card className="settings-card">
        <SettingRow title="음성 안내" sub="길안내와 코칭을 소리로 들려줘요" checked={v.coachOn || v.guideOn} onChange={(on) => updateVoice({ coachOn: on, guideOn: on })} />
        <div className="setting-row setting-row--slider">
          <Slider label="길안내 볼륨" value={v.guideVol} onChange={(n) => updateVoice({ guideVol: n })} onCommit={previewGuide} />
        </div>
        <div className="setting-row setting-row--slider">
          <Slider label="코칭 음성 볼륨" value={v.coachVol} onChange={(n) => updateVoice({ coachVol: n })} onCommit={previewCoach} />
        </div>
        <SettingRow title="주행 중 화면 켜두기" sub="꺼지면 위치를 받을 수 없어요" checked={s.keepScreenOn} onChange={(on) => updateAppSettings({ keepScreenOn: on })} />
        <SettingRow title="주행 지도를 카카오 지도로" sub="기본은 티맵 지도 · 카카오는 지도를 돌리면 글자가 같이 기울어요" checked={s.driveMapKakao} onChange={(on) => updateAppSettings({ driveMapKakao: on })} />
        <div className="setting-row setting-row--slider" style={{ display: 'block' }}>
          <div className="setting-row__title">주행 지도 기울기</div>
          <div className="setting-row__sub" style={{ marginBottom: 10 }}>주행 중 지도를 얼마나 눕혀서 앞쪽을 멀리 보여 줄지 (티맵 지도)</div>
          <Segmented
            tone="dark"
            ariaLabel="주행 지도 기울기"
            value={String(s.drivePitch ?? 30)}
            onChange={(v) => updateAppSettings({ drivePitch: Number(v) })}
            options={[
              { value: '0', label: '평면' },
              { value: '30', label: '살짝' },
              { value: '45', label: '많이' },
            ]}
          />
        </div>
        <div className="setting-row setting-row--slider" style={{ display: 'block' }}>
          <div className="setting-row__title">속도 표시</div>
          <div className="setting-row__sub" style={{ marginBottom: 10 }}>GPS 속도는 실제 속도라 계기판보다 몇 km/h 낮아요. 계기판에 맞춰 올려서 보여 줘요</div>
          <Segmented
            tone="dark"
            ariaLabel="속도 표시 보정"
            value={String(s.speedoPct)}
            onChange={(v) => updateAppSettings({ speedoPct: Number(v) })}
            options={[
              { value: '0', label: 'GPS 그대로' },
              { value: '3', label: '+3%' },
              { value: '5', label: '+5%' },
              { value: '7', label: '+7%' },
            ]}
          />
        </div>
        <SettingRow title="도착하면 리포트로 자동 이동" sub="10초 뒤 넘어가요" checked={s.autoReport} onChange={(on) => updateAppSettings({ autoReport: on })} />
      </Card>

      <p className="section-label" style={{ margin: '24px 0 8px' }}>기록한 단속카메라</p>
      <Card className="settings-card">
        {reports.length === 0 ? (
          <p className="hint" style={{ margin: 0, borderTop: 'none' }}>
            주행 · 안심주행 화면 오른쪽 아래 빨간 [기록] 버튼을 단속카메라 밑을 지날 때 누르면, 그 자리와 달리던 방향이 여기에 쌓여요.
          </p>
        ) : (
          <>
            {reports.map((r, i) => (
              <div key={r.id} className="setting-row" style={{ display: 'block' }}>
                <div className="setting-row__title">
                  {i + 1}. {r.at.slice(5, 16).replace('T', ' ')} 기록 {r.heading !== null ? `· 방향 ${r.heading}°` : '· 방향 모름'}
                </div>
                <div className="setting-row__sub">
                  {r.lat.toFixed(5)}, {r.lng.toFixed(5)}
                </div>
                <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 8, flexWrap: 'wrap' }}>
                  <select
                    aria-label="제한속도"
                    value={r.limitKmh ?? ''}
                    onChange={(e) => setReport(r.id, { limitKmh: e.target.value ? Number(e.target.value) : null })}
                  >
                    <option value="">제한속도 모름</option>
                    {[30, 40, 50, 60, 70, 80, 90, 100, 110].map((n) => (
                      <option key={n} value={n}>
                        {n}km/h
                      </option>
                    ))}
                  </select>
                  <label style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
                    <input type="checkbox" checked={r.signal} onChange={(e) => setReport(r.id, { signal: e.target.checked })} /> 신호 단속도
                  </label>
                  <button type="button" className="settings-palette-link" style={{ marginLeft: 'auto' }} onClick={() => cameraReports.set((l) => l.filter((x) => x.id !== r.id))}>
                    지우기
                  </button>
                </div>
              </div>
            ))}
            <button type="button" className="settings-palette-link" onClick={copyReports}>
              팀 데이터로 복사 ({reports.length}곳) ›
            </button>
          </>
        )}
      </Card>

      <p className="section-label" style={{ margin: '24px 0 8px' }}>화면</p>
      <Card className="settings-card" style={{ paddingTop: 12, paddingBottom: 14 }}>
        <div className="setting-row__title" style={{ marginBottom: 10 }}>테마</div>
        <Segmented
          tone="dark"
          ariaLabel="테마"
          value={theme.mode}
          onChange={handleTheme}
          options={[
            { value: 'custom', label: '사용자 설정' },
            { value: 'dark', label: '다크' },
            { value: 'light', label: '라이트' },
          ]}
        />
        {theme.mode === 'custom' && (
          <button className="settings-palette-link" onClick={() => navigate('/settings/theme')}>
            <span className="settings-palette-dot" style={{ background: theme.accent }} />
            {theme.base === 'light' ? '라이트' : '다크'} 바탕 · 강조색 바꾸기 ›
          </button>
        )}
        <p className="hint" style={{ marginTop: 10, borderTop: 'none' }}>주행 · 안심주행 화면에도 같이 적용돼요</p>
      </Card>

      <p className="section-label" style={{ margin: '24px 0 8px' }}>약관 및 정책</p>
      <Card className="settings-list" style={{ padding: '0 16px' }}>
        <ListRow title="서비스 이용약관" chevron onClick={() => handleOpenPolicy('service')} />
        <ListRow title="개인정보 처리방침" chevron onClick={() => handleOpenPolicy('privacy')} />
        <ListRow title="위치정보 이용약관" chevron onClick={() => handleOpenPolicy('location')} />
        <ListRow title="오픈소스 라이선스" chevron onClick={() => handleOpenPolicy('oss')} />
      </Card>

      <p className="section-label" style={{ margin: '24px 0 8px' }}>계정</p>
      <Card className="settings-list" style={{ padding: '0 16px' }}>
        {me?.hasPassword !== false && (
          <ListRow title="비밀번호 변경" chevron onClick={() => navigate('/settings/password')} />
        )}
        <ListRow title="로그아웃" chevron onClick={handleLogout} />
        <ListRow title="회원 탈퇴" danger onClick={handleWithdraw} />
      </Card>

      <p className="hint" style={{ textAlign: 'center', margin: '24px 0 32px' }}>앱 버전 0.2.0</p>
    </Screen>
  )
}
