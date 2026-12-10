// [프레임] 주행 리포트 (리포트 탭)  |  주소: /report
// 서버 주행 기록으로 채워요.
//   위쪽(에코 점수·절감 금액·절감 연료·지금까지) ← GET /api/reports/summary  (가장 최근 주행 1건 + 누적)
//   아래(달력·이번 달 절감 금액·날짜별 주행)       ← GET /api/reports/monthly?month=YYYY-MM  (◀ ▶ 로 달 바꾸기)
import { useEffect, useMemo, useState } from 'react'
import { Icon, TabBar } from '../../components/ui'
import { dateLabel, km, liters, minutes, timeLabel, useMonthlyReport, useReportSummary, won } from '../../lib/reports'
import './ReportScreen.css'

const WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토']

/** '급가속 1번 · 급회전 2번' / '급가속 · 급회전이 없었어요' (급회전을 재기 전 옛 기록은 급가속만) */
function habitText(hardAccel: number, sharpTurn?: number | null) {
  if (sharpTurn == null) return hardAccel > 0 ? `급가속 ${hardAccel}번` : '급가속이 없었어요'
  if (hardAccel === 0 && sharpTurn === 0) return '급가속 · 급회전이 없었어요'
  return `급가속 ${hardAccel}번 · 급회전 ${sharpTurn}번`
}

export function ReportScreen() {
  // month 가 비어 있으면 서버가 이번 달(한국 시간)로 보내 줘요
  const [month, setMonth] = useState<string | undefined>(undefined)
  const monthly = useMonthlyReport(month)
  const summary = useReportSummary()
  const m = monthly.data
  const s = summary.data
  const latest = s?.latestTrip ?? null

  // 처음엔 '오늘', 오늘 주행이 없으면 그 달 가장 최근 주행한 날을 골라 둬요
  const [selectedDay, setSelectedDay] = useState<number | null>(null)
  useEffect(() => {
    if (!m) return
    const driven = Object.keys(m.days).map(Number).sort((a, b) => b - a)
    setSelectedDay(m.today && m.days[m.today] ? m.today : driven[0] ?? null)
  }, [m])

  const [year, mon] = (m?.month ?? '').split('-').map(Number)
  const daysInMonth = m ? new Date(year, mon, 0).getDate() : 0
  const firstWeekday = m ? new Date(year, mon - 1, 1).getDay() : 0
  const dayTrips = useMemo(() => (m && selectedDay ? m.trips.filter((t) => t.day === selectedDay) : []), [m, selectedDay])

  const handlePrevMonth = () => m && setMonth(m.prevMonth)
  const handleNextMonth = () => m?.hasNext && setMonth(m.nextMonth)

  // 에코 점수 = 내 점수(누적): 처음 50점 → 주행마다 오르내려요. 이번 주행으로 몇 점 바뀌었는지
  const ecoScore = s ? s.ecoScore ?? s.ecoStart ?? 50 : null
  const scoreDiff = latest?.ecoDelta ?? null
  // 지난달보다 얼마나 더 아꼈는지
  const monthDiff = m ? m.totals.savedWon - m.prevMonthSavedWon : 0

  return (
    <main className="screen screen--padded screen--with-tabbar report">
      <div className="screen__body">
        <h1 className="page-title" style={{ marginTop: 18 }}>주행 리포트</h1>
        <p className="page-desc" style={{ marginTop: 2 }}>
          {latest ? `${dateLabel(latest.startedAt)} · ${latest.destLabel || '주행'}` : summary.loading ? '불러오는 중…' : '아직 주행 기록이 없어요'}
        </p>
        {summary.error && <p className="page-desc" style={{ color: 'var(--red)' }}>{summary.error}</p>}

        <section className="rp-eco">
          <div className="rp-eco__head">
            <span>에코 점수</span>
            {scoreDiff !== null && (
              <span className="rp-pill">
                {scoreDiff > 0 ? `▲ 이번 주행 +${scoreDiff}점` : scoreDiff < 0 ? `▼ 이번 주행 ${scoreDiff}점` : '이번 주행은 그대로'}
              </span>
            )}
          </div>
          <div className="rp-eco__score">
            {ecoScore ?? '-'}<small>/ 100점</small>
          </div>
          <p className="rp-eco__events">
            {latest
              ? latest.coachingTotal > 0
                ? `코칭 ${latest.coachingTotal}번 중 ${latest.coachingFollowed}번 따름`
                : '이번 주행에는 코칭 지점이 없었어요'
              : '50점에서 시작해요 · 코칭을 잘 지키면 점점 올라가요'}
          </p>
          {latest?.hardAccel != null && (
            <p className="rp-eco__events">{habitText(latest.hardAccel, latest.sharpTurn)}</p>
          )}
        </section>

        <div className="rp-tiles">
          <div className="rp-tile">
            <span>절감 금액</span>
            <b className="rp-mint">약 {won(latest?.savedWon ?? 0)}<small>원</small></b>
            <p>평균 운전 대비 추정</p>
          </div>
          <div className="rp-tile">
            <span>절감 연료</span>
            <b className="rp-mint">{liters(latest?.savedL ?? 0)}<small>L</small></b>
            <p>{latest?.pricePerL ? `${won(latest.pricePerL)}원/L 기준` : '기준 유가로 계산'}</p>
          </div>
        </div>

        {/* 지금까지 누적 — 상세 화면이 없어서 버튼이 아니라 정보로만 보여 줘요 */}
        <div className="rp-total">
          <div>
            <span>지금까지</span>
            <b>
              연료 <em>{liters(s?.totals.savedL ?? 0)}L</em> 절감
              {s?.totals.avgKmL ? <> · 추정 연비 <em>{s.totals.avgKmL}km/L</em></> : null}
            </b>
            {/* 계기판 연비와 달라서 헷갈리지 않게, 어떻게 나온 숫자인지 같이 보여 줘요 */}
            {s?.totals.avgKmL ? (
                            <p className="rp-total__basis">
                <span>
                  {s.totals.officialKmL
                    ? `공인연비 ${s.totals.officialKmL}km/L × ${s.totals.realWorldFactor ?? 0.85} + 코칭 절감 기준이에요`
                    : '공인연비 × 0.85 + 코칭 절감 기준이에요'}
                </span>
                <span>차 계기판 연비와는 다를 수 있어요</span>
              </p>
            ) : null}
          </div>
        </div>

        <div className="rp-month-nav">
          <button onClick={handlePrevMonth} aria-label="이전 달" disabled={!m}><Icon name="back" size={20} /></button>
          <b>{m ? `${year}년 ${mon}월` : '　'}</b>
          <button onClick={handleNextMonth} aria-label="다음 달" disabled={!m?.hasNext}><Icon name="chevron" size={20} /></button>
        </div>

        <section className="rp-month">
          <span>{m && m.today ? '이번 달 절감 금액' : `${mon || ''}월 절감 금액`}</span>
          <b>약 {won(m?.totals.savedWon ?? 0)}<small>원</small></b>
          <div className="rp-month__foot">
            <p>주행 {m?.totals.trips ?? 0}회 · 절감 연료 {liters(m?.totals.savedL ?? 0)}L</p>
            {m && (m.prevMonthSavedWon > 0 || m.totals.savedWon > 0) && (
              <span className="rp-pill">지난달보다 {monthDiff >= 0 ? '+' : '-'}{won(Math.abs(monthDiff))}원</span>
            )}
          </div>
        </section>
        {monthly.error && <p className="page-desc" style={{ color: 'var(--red)', marginTop: 8 }}>{monthly.error}</p>}

        <section className="rp-cal" aria-label={`${mon}월 달력`} aria-busy={monthly.loading}>
          <div className="rp-cal__grid">
            {WEEKDAYS.map((w, i) => (
              <span key={w} className={`rp-cal__wd ${i === 0 ? 'rp-cal__wd--sun' : ''}`}>{w}</span>
            ))}
            {Array.from({ length: firstWeekday }, (_, i) => <span key={`e${i}`} />)}
            {Array.from({ length: daysInMonth }, (_, i) => {
              const d = i + 1
              const info = m?.days[d]
              const saving = info?.savedWon
              const future = m?.today != null && d > m.today
              const cls = ['rp-day', info && 'rp-day--drive', d === selectedDay && 'rp-day--on', future && 'rp-day--future'].filter(Boolean).join(' ')
              return (
                <button
                  key={d}
                  className={cls}
                  disabled={!info}
                  onClick={() => setSelectedDay(d)}
                  aria-pressed={d === selectedDay}
                  aria-label={`${d}일${info ? `, 주행 ${info.trips}번, 약 ${won(saving ?? 0)}원 절감` : ''}${d === m?.today ? ', 오늘' : ''}`}
                >
                  {d}
                  {info ? <small>{won(saving ?? 0)}</small> : d === m?.today ? <small className="rp-day__today">오늘</small> : null}
                </button>
              )
            })}
          </div>
        </section>

        {dayTrips.length > 0 && (
          <section className="rp-trips" aria-label={`${mon}월 ${selectedDay}일 주행`}>
            {dayTrips.map((tr) => (
              <div key={tr.id} className="rp-trip">
                <div>
                  <b>{tr.destLabel || '주행'}</b>
                  <span>
                    {timeLabel(tr.startedAt)} · {minutes(tr.durationS)} · {km(tr.distanceM)}
                  </span>
                  <span>
                    {[tr.ecoDelta != null && `에코 ${tr.ecoDelta > 0 ? '+' : ''}${tr.ecoDelta}점`, tr.hardAccel != null && `급가속 ${tr.hardAccel}번`, tr.sharpTurn != null && `급회전 ${tr.sharpTurn}번`].filter(Boolean).join(' · ')}
                  </span>
                </div>
                <em>약 {won(tr.savedWon)}원</em>
              </div>
            ))}
          </section>
        )}
        {m && m.totals.trips === 0 && !monthly.loading && (
          <p className="page-desc" style={{ marginTop: 12, textAlign: 'center' }}>이 달에는 주행 기록이 없어요.</p>
        )}
      </div>
      <TabBar />
    </main>
  )
}
