// 로그인한 사람만 들어갈 수 있는 화면을 감싸요. 로그인 안 했으면 로그인 화면으로 보내고,
// 로그인하면 원래 가려던 화면으로 돌아와요.
import { Navigate, Outlet, useLocation } from 'react-router-dom'
import { isLoggedIn } from '../../lib/auth'

export function RequireAuth() {
  const location = useLocation()
  if (!isLoggedIn()) {
    return <Navigate to="/login" replace state={{ from: location.pathname + location.search }} />
  }
  return <Outlet />
}
