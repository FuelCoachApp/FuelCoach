import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
// 차로 타일(전국 OSM)을 빌드할 때 받아서 public/data/lanes 에 펼쳐요 (scripts/laneData.mjs)
import { laneDataPlugin } from './scripts/laneData.mjs'

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), 'VITE_')
  // Vercel 에서 서버 주소를 안 넣고 배포하면 폰이 localhost 로 요청해서 로그인부터 안 돼요 → 빌드를 멈추고 알려 줘요
  if (process.env.VERCEL && !env.VITE_API_BASE_URL) {
    throw new Error('[배포] Vercel 환경 변수에 VITE_API_BASE_URL (Render 서버 주소, 예: https://fuelcoach-server.onrender.com)을 넣고 다시 배포해 주세요.')
  }
  return {
    plugins: [react(), laneDataPlugin()],
    // 어느 커밋으로 만든 화면인지 (모의 주행 화면 아래에 작게 — 열어 둔 탭이 예전 버전인지 바로 알 수 있게)
    define: { __BUILD_ID__: JSON.stringify((process.env.VERCEL_GIT_COMMIT_SHA ?? 'dev').slice(0, 7)) },
    server: { port: 5173 },
  }
})
