// 화면을 처음 들어갈 때 그 화면 코드만 받아요 (React.lazy) — 앱을 처음 열 때 받는 양이 줄어서 빨리 떠요
//   preload(): 곧 갈 화면을 미리 받아 두기 (메인에 있으면 주행 화면 · 경로 추천 화면을 쉬는 틈에)
//   새로 배포해서 예전 화면 파일이 없어졌으면(옛 탭을 오래 켜 둔 경우) 한 번만 새로고침해서 새 파일을 받아요
import { lazy, type ComponentType } from 'react'

const RELOADED_KEY = 'soz.chunkReloadAt'

function retryOnce<T>(load: () => Promise<T>): Promise<T> {
  return load().catch((err) => {
    try {
      const last = Number(sessionStorage.getItem(RELOADED_KEY) || 0)
      if (Date.now() - last > 30_000) {
        sessionStorage.setItem(RELOADED_KEY, String(Date.now()))
        window.location.reload()
        return new Promise<T>(() => {}) // 새로고침될 때까지 기다려요
      }
    } catch {
      /* 저장소를 못 쓰면 그냥 오류 */
    }
    throw err
  })
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function screen<M extends Record<string, any>, K extends keyof M>(load: () => Promise<M>, name: K) {
  let p: Promise<M> | null = null
  const get = () =>
    (p ??= retryOnce(load).catch((e) => {
      p = null
      throw e
    }))
  const C = lazy(() => get().then((m) => ({ default: m[name] as ComponentType<unknown> })))
  return Object.assign(C as unknown as M[K], { preload: () => void get().catch(() => {}) })
}

/** 브라우저가 한가할 때 화면 코드를 미리 받아요 */
export function preloadWhenIdle(...screens: { preload: () => void }[]) {
  const run = () => screens.forEach((s) => s.preload())
  const w = window as Window & { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number }
  if (w.requestIdleCallback) w.requestIdleCallback(run, { timeout: 3000 })
  else setTimeout(run, 1200)
}

export const WithdrawScreen = screen(() => import('./36_Withdraw/WithdrawScreen'), 'WithdrawScreen')
export const ScreenListScreen = screen(() => import('./00_ScreenList/ScreenListScreen'), 'ScreenListScreen')
export const SignupScreen = screen(() => import('./01_Signup/SignupScreen'), 'SignupScreen')
export const FindIdScreen = screen(() => import('./02_FindId/FindIdScreen'), 'FindIdScreen')
export const FindPasswordScreen = screen(() => import('./03_FindPassword/FindPasswordScreen'), 'FindPasswordScreen')
export const CarPresetScreen = screen(() => import('./04_CarPreset/CarPresetScreen'), 'CarPresetScreen')
export const CarPresetHybridScreen = screen(() => import('./05_CarPresetHybrid/CarPresetHybridScreen'), 'CarPresetHybridScreen')
export const CarEditScreen = screen(() => import('./06_CarEdit/CarEditScreen'), 'CarEditScreen')
export const MainScreen = screen(() => import('./07_Main/MainScreen'), 'MainScreen')
export const FavoritesScreen = screen(() => import('./08_Favorites/FavoritesScreen'), 'FavoritesScreen')
export const PlaceRegisterScreen = screen(() => import('./09_PlaceRegister/PlaceRegisterScreen'), 'PlaceRegisterScreen')
export const DepartureTimeScreen = screen(() => import('./11_DepartureTime/DepartureTimeScreen'), 'DepartureTimeScreen')
export const DriveScreen = screen(() => import('./12_Drive/DriveScreen'), 'DriveScreen')
export const DriveCoachEmphasisScreen = screen(() => import('./13_DriveCoachEmphasis/DriveCoachEmphasisScreen'), 'DriveCoachEmphasisScreen')
export const DriveGuideEmphasisScreen = screen(() => import('./14_DriveGuideEmphasis/DriveGuideEmphasisScreen'), 'DriveGuideEmphasisScreen')
export const DriveRoutesSheetScreen = screen(() => import('./15_DriveRoutesSheet/DriveRoutesSheetScreen'), 'DriveRoutesSheetScreen')
export const DriveSoundSheetScreen = screen(() => import('./16_DriveSoundSheet/DriveSoundSheetScreen'), 'DriveSoundSheetScreen')
export const SafeDriveScreen = screen(() => import('./17_SafeDrive/SafeDriveScreen'), 'SafeDriveScreen')
export const ArriveScreen = screen(() => import('./18_Arrive/ArriveScreen'), 'ArriveScreen')
export const SettingsScreen = screen(() => import('./19_Settings/SettingsScreen'), 'SettingsScreen')
export const CoachingCatalogScreen = screen(() => import('./20_CoachingCatalog/CoachingCatalogScreen'), 'CoachingCatalogScreen')
export const OAuthCallbackScreen = screen(() => import('./22_Login/OAuthCallbackScreen'), 'OAuthCallbackScreen')
export const Guide1Screen = screen(() => import('./23_Guide1/Guide1Screen'), 'Guide1Screen')
export const Guide2Screen = screen(() => import('./24_Guide2/Guide2Screen'), 'Guide2Screen')
export const Guide3Screen = screen(() => import('./25_Guide3/Guide3Screen'), 'Guide3Screen')
export const Guide4Screen = screen(() => import('./26_Guide4/Guide4Screen'), 'Guide4Screen')
export const SearchScreen = screen(() => import('./27_Search/SearchScreen'), 'SearchScreen')
export const RouteRecommendScreen = screen(() => import('./28_RouteRecommend/RouteRecommendScreen'), 'RouteRecommendScreen')
export const RouteFavoriteSheetScreen = screen(() => import('./29_RouteFavoriteSheet/RouteFavoriteSheetScreen'), 'RouteFavoriteSheetScreen')
export const ReportScreen = screen(() => import('./30_Report/ReportScreen'), 'ReportScreen')
export const MyPageScreen = screen(() => import('./31_MyPage/MyPageScreen'), 'MyPageScreen')
export const CarManageScreen = screen(() => import('./32_CarManage/CarManageScreen'), 'CarManageScreen')
export const NoticesScreen = screen(() => import('./33_Notices/NoticesScreen'), 'NoticesScreen')
export const DrivingInfoLightsScreen = screen(() => import('./34_DrivingInfoLights/DrivingInfoLightsScreen'), 'DrivingInfoLightsScreen')
export const DrivingInfoLawsScreen = screen(() => import('./35_DrivingInfoLaws/DrivingInfoLawsScreen'), 'DrivingInfoLawsScreen')
export const PolicyScreen = screen(() => import('./37_Policy/PolicyScreen'), 'PolicyScreen')
export const ChangePasswordScreen = screen(() => import('./38_ChangePassword/ChangePasswordScreen'), 'ChangePasswordScreen')
export const FeedbackScreen = screen(() => import('./40_Feedback/FeedbackScreen'), 'FeedbackScreen')
export const AdminScreen = screen(() => import('./41_Admin/AdminScreen'), 'AdminScreen')
export const ThemePaletteScreen = screen(() => import('./39_ThemePalette/ThemePaletteScreen'), 'ThemePaletteScreen')
