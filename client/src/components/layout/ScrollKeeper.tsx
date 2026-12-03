// 화면 스크롤은 브라우저 창이 아니라 #root 안에서 해요 (global.css 참고).
// 그래서 브라우저가 해 주던 일을 여기서 대신해요: 새 화면은 맨 위에서 시작, 뒤로 가면 보던 자리로.
import { useLayoutEffect, useRef } from 'react'
import { useLocation, useNavigationType } from 'react-router-dom'

export function ScrollKeeper() {
  const { key } = useLocation()
  const navType = useNavigationType()
  const saved = useRef(new Map<string, number>())

  useLayoutEffect(() => {
    const root = document.getElementById('root')
    if (!root) return
    root.scrollTop = navType === 'POP' ? (saved.current.get(key) ?? 0) : 0
    const onScroll = () => saved.current.set(key, root.scrollTop)
    root.addEventListener('scroll', onScroll, { passive: true })
    return () => root.removeEventListener('scroll', onScroll)
  }, [key, navType])

  return null
}
