// 주소(경로) ↔ 화면 연결표 — 와이어프레임 1개 = 폴더 1개 = 주소 1개
import { Suspense } from 'react'
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'
import { ScrollKeeper } from './components/layout/ScrollKeeper'
import { RequireAuth } from './components/auth/RequireAuth'
import { ServerWake } from './components/layout/ServerWake'
import { useTripRecovery } from './lib/activeTrip'
import { ComingSoonScreen } from './screens/99_ComingSoon/ComingSoonScreen'

import { SplashScreen } from './screens/21_Splash/SplashScreen'
import { LoginScreen } from './screens/22_Login/LoginScreen'
// 시작 화면(로딩 · 로그인 · 준비 중)만 바로 넣고, 나머지 화면은 들어갈 때 받아요 (screens/lazyScreens.ts)
import {
  WithdrawScreen,
  ScreenListScreen,
  SignupScreen,
  FindIdScreen,
  FindPasswordScreen,
  CarPresetScreen,
  CarPresetHybridScreen,
  CarEditScreen,
  MainScreen,
  FavoritesScreen,
  PlaceRegisterScreen,
  DepartureTimeScreen,
  DriveScreen,
  DriveCoachEmphasisScreen,
  DriveGuideEmphasisScreen,
  DriveRoutesSheetScreen,
  DriveSoundSheetScreen,
  SafeDriveScreen,
  ArriveScreen,
  SettingsScreen,
  CoachingCatalogScreen,
  OAuthCallbackScreen,
  Guide1Screen,
  Guide2Screen,
  Guide3Screen,
  Guide4Screen,
  SearchScreen,
  RouteRecommendScreen,
  RouteFavoriteSheetScreen,
  ReportScreen,
  MyPageScreen,
  CarManageScreen,
  NoticesScreen,
  DrivingInfoLightsScreen,
  DrivingInfoLawsScreen,
  PolicyScreen,
  ChangePasswordScreen,
  FeedbackScreen,
  AdminScreen,
  ThemePaletteScreen,
} from './screens/lazyScreens'

export default function App() {
  // '주행 종료'를 안 누르고 끝난 주행(앱 닫힘 등)이 폰에 남아 있으면 서버로 보내요
  useTripRecovery()
  return (
    <BrowserRouter>
      <ScrollKeeper />
      <ServerWake />
      <Suspense fallback={<div className="screen" aria-busy="true" />}>
      <Routes>
        {/* 앱 시작: 로딩 화면 → 로그인 → 메인 */}
        <Route path="/" element={<Navigate to="/splash" replace />} />
        {/* 개발용 화면 목록 */}
        <Route path="/dev" element={<ScreenListScreen />} />

        {/* 시작 · 계정 */}
        <Route path="/splash" element={<SplashScreen />} />
        <Route path="/login" element={<LoginScreen />} />
        <Route path="/auth/callback/:provider" element={<OAuthCallbackScreen />} />
        <Route path="/signup" element={<SignupScreen />} />
        <Route path="/find-id" element={<FindIdScreen />} />
        <Route path="/find-password" element={<FindPasswordScreen />} />

        {/* 사용 가이드 (로그인 전에도 볼 수 있어요) */}
        <Route path="/guide/1" element={<Guide1Screen />} />
        <Route path="/guide/2" element={<Guide2Screen />} />
        <Route path="/guide/3" element={<Guide3Screen />} />
        <Route path="/guide/4" element={<Guide4Screen />} />

        {/* ▼ 여기부터는 로그인한 사람만 (안 했으면 로그인 화면으로) */}
        <Route element={<RequireAuth />}>
        {/* 내 차 */}
        <Route path="/car/new" element={<CarPresetScreen />} />
        <Route path="/car/new/hybrid" element={<CarPresetHybridScreen />} />
        <Route path="/car/edit" element={<CarEditScreen />} />
        <Route path="/car/edit/:id" element={<CarEditScreen />} />
        <Route path="/car/add" element={<CarEditScreen mode="add" />} />
        <Route path="/car/manage" element={<CarManageScreen />} />

        {/* 홈 · 장소 */}
        <Route path="/main" element={<MainScreen />} />
        <Route path="/favorites" element={<FavoritesScreen />} />
        <Route path="/places/new" element={<PlaceRegisterScreen />} />
        <Route path="/search" element={<SearchScreen />} />
        <Route path="/route" element={<RouteRecommendScreen />} />
        <Route path="/route/favorite" element={<RouteFavoriteSheetScreen />} />

        {/* 주행 */}
        <Route path="/drive/departure" element={<DepartureTimeScreen />} />
        <Route path="/drive" element={<DriveScreen />} />
        <Route path="/drive/coach" element={<DriveCoachEmphasisScreen />} />
        <Route path="/drive/guide" element={<DriveGuideEmphasisScreen />} />
        <Route path="/drive/routes" element={<DriveRoutesSheetScreen />} />
        <Route path="/drive/sound" element={<DriveSoundSheetScreen />} />
        <Route path="/drive/safe" element={<SafeDriveScreen />} />
        <Route path="/drive/arrive" element={<ArriveScreen />} />

        {/* 기타 */}
        <Route path="/report" element={<ReportScreen />} />
        <Route path="/my" element={<MyPageScreen />} />
        <Route path="/my/feedback" element={<FeedbackScreen />} />
        <Route path="/admin" element={<AdminScreen />} />
        <Route path="/settings" element={<SettingsScreen />} />
        <Route path="/notices" element={<NoticesScreen />} />
        <Route path="/driving-info" element={<DrivingInfoLightsScreen />} />
        <Route path="/driving-info/laws" element={<DrivingInfoLawsScreen />} />
        <Route path="/settings/withdraw" element={<WithdrawScreen />} />
        <Route path="/settings/password" element={<ChangePasswordScreen />} />
        <Route path="/settings/theme" element={<ThemePaletteScreen />} />
        </Route>
        {/* ▲ 로그인 필요 끝 */}

        <Route path="/dev/coaching" element={<CoachingCatalogScreen />} />
        {/* 약관 본문 — 회원가입 중에도 볼 수 있게 로그인 없이 */}
        <Route path="/settings/policy/:id" element={<PolicyScreen />} />

        {/* 없는 주소 → '준비 중' 화면 */}
        <Route path="*" element={<ComingSoonScreen />} />
      </Routes>
      </Suspense>
    </BrowserRouter>
  )
}
