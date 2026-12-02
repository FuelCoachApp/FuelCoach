import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
// 스타일은 App보다 먼저 불러와요 (화면별 CSS가 공통 CSS를 덮어쓸 수 있도록)
import './styles/global.css'
import './components/ui/ui.css'
import './styles/screens-shared.css'
import './lib/theme' // 저장된 테마(다크·라이트·사용자 설정) 먼저 적용
import App from './App'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
