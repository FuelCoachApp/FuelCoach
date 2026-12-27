// 단속카메라를 지난 뒤 5초 동안 '이 알림 틀렸어요' 버튼을 띄워요
//   반대편 차로 카메라인데 울렸거나, 카메라가 없는데 울렸을 때 한 번 눌러서 알려 주는 용도
//   누르면 건의사항 '정보 수정'(DATA)으로 카메라 번호 · 좌표 · 방향을 보내요 → 관리자 화면에서 사람이 보고 데이터를 고쳐요
//   운전 중이라 버튼은 한 번 누르면 끝 (확인 창 없음). 모의 주행에서는 보내지 않고 알림만 띄워요
import { useEffect, useRef, useState } from 'react'
import type { CoachPoint } from '../lib/coaching'
import { sendFeedback } from '../lib/feedback'
import type { LngLat } from '../lib/geo'

/** 지난 뒤 버튼을 보여 주는 시간 */
const SHOW_MS = 5000
/** 이만큼 앞(m)까지 다가간 카메라만 '지났다'로 봐요 (멀리서 경로가 바뀌어 사라진 건 빼요) */
const PASSED_NEAR_M = 60

type Ahead = { point: CoachPoint; distM: number } | null

export function useCameraReport(ahead: Ahead, heading: number | null, pos: LngLat | null, sim: boolean, toast: (t: string) => void) {
  const [target, setTarget] = useState<{ point: CoachPoint; heading: number | null; pos: LngLat | null } | null>(null)
  const [sending, setSending] = useState(false)
  const last = useRef<{ point: CoachPoint; distM: number } | null>(null)
  const reported = useRef(new Set<string>())
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)

  const aheadId = ahead?.point.id ?? null
  useEffect(() => {
    const prev = last.current
    last.current = ahead ? { point: ahead.point, distM: ahead.distM } : null
    if (!prev || prev.point.id === aheadId) return
    // 바로 앞 카메라가 바뀌었는데 그 전 카메라에 거의 다 왔었으면 → 지나간 것
    if (prev.distM > PASSED_NEAR_M || reported.current.has(prev.point.id)) return
    setTarget({ point: prev.point, heading, pos })
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(() => setTarget(null), SHOW_MS)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [aheadId, ahead?.distM])

  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current)
  }, [])

  const send = async () => {
    if (!target || sending) return
    const { point, heading: h, pos: p } = target
    reported.current.add(point.id)
    setTarget(null)
    if (sim) {
      toast('모의 주행이라 보내지 않았어요')
      return
    }
    const a = point.attrs ?? {}
    const content = [
      '[단속카메라 알림 틀림]',
      `카메라 ${point.id}`,
      `카메라 자리 ${point.y.toFixed(6)}, ${point.x.toFixed(6)}`,
      `종류 ${a.enforcement ?? '-'} · 제한 ${a.limitKmh ?? '-'}km/h · 도로 ${a.road || '-'}`,
      `카메라 방향 ${a.heading ?? '모름(양방향)'}${a.heading !== undefined ? '°' : ''}`,
      `내 진행 방향 ${h !== null ? Math.round(h) + '°' : '-'}${p ? ` · 누른 자리 ${p[1].toFixed(6)}, ${p[0].toFixed(6)}` : ''}`,
    ].join('\n')
    setSending(true)
    try {
      await sendFeedback('DATA', content)
      toast('알려 주셔서 고마워요. 확인 후 고칠게요')
    } catch {
      reported.current.delete(point.id)
      toast('보내지 못했어요. 잠시 후 다시 해 주세요')
    } finally {
      setSending(false)
    }
  }

  return { target, send, sending }
}
