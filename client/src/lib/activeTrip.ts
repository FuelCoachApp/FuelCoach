// '주행 종료'를 안 누르고 끝내도 주행 기록이 남게 해요
//   - 달리는 중 15초마다 지금까지의 기록을 폰(localStorage)에 적어 둬요
//   - 앱이 가려질 때(다른 앱으로 · 화면 끄기 · 앱 닫기) 폰에 적고 서버로도 보내요 (닫히는 중에도 끝까지 가게 keepalive)
//   - 화면을 나갈 때(뒤로 가기 · 다른 화면) '주행 종료'를 안 눌렀으면 여기까지를 저장해요
//   - 다음에 앱을 켜거나 다시 볼 때, 폰에 못 보낸 기록이 남아 있으면 보내요
// 같은 주행은 clientKey 로 묶여서 여러 번 보내도 서버에 기록이 하나예요 (server/src/routes/trips.js)
import { useEffect, useRef } from 'react'
import { getToken } from './auth'
import { MIN_TRIP_M, saveTrip, type NewTrip } from './trips'

const KEY = 'soz.activeTrip'
const STASH_MS = 15000

type Stashed = NewTrip & { clientKey: string }

function newTripKey() {
  const rnd = typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2, 12)}`
  return `trip-${rnd}`
}

function readStash(): Stashed | null {
  try {
    const raw = localStorage.getItem(KEY)
    return raw ? (JSON.parse(raw) as Stashed) : null
  } catch {
    return null
  }
}

function stashTrip(t: Stashed) {
  try {
    localStorage.setItem(KEY, JSON.stringify(t))
  } catch {
    /* 저장 공간이 없으면 서버로 보내는 것만 해요 */
  }
}

function clearStash(clientKey: string) {
  try {
    if (readStash()?.clientKey === clientKey) localStorage.removeItem(KEY)
  } catch {
    /* 무시 */
  }
}

/** 폰에 남은(못 보낸) 주행 기록이 있으면 서버로 보내요 — 앱을 켤 때 · 다시 볼 때 */
let flushing = false
export async function flushStashedTrip() {
  if (flushing || !getToken()) return
  const t = readStash()
  if (!t) return
  flushing = true
  try {
    if (t.distanceM < MIN_TRIP_M) return clearStash(t.clientKey)
    if (await saveTrip(t)) clearStash(t.clientKey)
  } finally {
    flushing = false
  }
}

/** App 에 한 번: 켤 때 · 앱으로 돌아올 때 남은 기록 보내기 */
export function useTripRecovery() {
  useEffect(() => {
    void flushStashedTrip()
    const onVisible = () => {
      if (document.visibilityState === 'visible') void flushStashedTrip()
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [])
}

/**
 * 주행 화면 · 안심주행에서: 지금까지의 기록을 계속 남겨요
 * @param enabled  모의 주행이면 false (기록에 안 남겨요)
 * @param snapshot 지금까지 기록 (거리 · 시간 · 코칭 …) 을 만드는 함수
 * @returns finalSave: 주행 종료 · 도착 때 마지막 저장 (이 주행 기록 하나로 묶여요)
 */
export function useTripRecorder(enabled: boolean, snapshot: () => NewTrip) {
  const clientKey = useRef(newTripKey()).current
  const snap = useRef(snapshot)
  snap.current = snapshot
  const done = useRef(false)

  const take = (): Stashed | null => {
    const t = snap.current()
    return t.distanceM >= MIN_TRIP_M ? { ...t, clientKey } : null
  }

  useEffect(() => {
    if (!enabled) return
    const stash = () => {
      if (done.current) return
      const t = take()
      if (t) stashTrip(t)
    }
    const send = () => {
      if (done.current) return
      const t = take()
      if (!t) return
      stashTrip(t)
      void saveTrip(t, { keepalive: true }).then((saved) => saved && clearStash(clientKey))
    }
    const onHidden = () => {
      if (document.visibilityState === 'hidden') send()
    }
    const timer = window.setInterval(stash, STASH_MS)
    document.addEventListener('visibilitychange', onHidden)
    window.addEventListener('pagehide', send)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', onHidden)
      window.removeEventListener('pagehide', send)
      // 화면을 나가요 (뒤로 가기 · 다른 화면) — '주행 종료'를 안 눌렀으면 여기까지 저장
      if (!done.current) {
        const t = take()
        if (t) {
          stashTrip(t)
          void saveTrip(t).then((saved) => saved && clearStash(clientKey))
        }
      }
    }
    // 주행 하나에 한 번만 (snapshot 은 ref 로 늘 최신)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, clientKey])

  /** 주행 종료 · 도착: 마지막 저장. 실패해도 폰에 남아서 다음에 앱을 켤 때 보내요 */
  const finalSave = (t: NewTrip) => {
    done.current = true
    const full = { ...t, clientKey }
    stashTrip(full)
    return saveTrip(full).then((saved) => {
      if (saved) clearStash(clientKey)
      return saved
    })
  }

  return { clientKey, finalSave }
}
