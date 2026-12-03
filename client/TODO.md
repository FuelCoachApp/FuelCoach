# 버튼별로 붙일 기능 (TODO)

지금은 화면이 넘어가는 것까지만 연결돼 있어요.
화면 파일은 `src/screens/번호_이름/` 폴더 안에 있어요 (예: 회원가입 → `01_Signup/SignupScreen.tsx`).
코드에서 `TODO` 로 검색하면 아래 항목 위치가 모두 나와요. (VS Code: `Cmd + Shift + F` → `TODO`)

- **(기능)**: 버튼을 누르면 실행될 동작
- **(데이터)**: 가짜 값을 실제 값으로 바꿀 곳
- **(확인 필요)**: 디자인에서 정해지지 않아 제가 가정한 부분

함수 이름은 `handle` + 동작 이름으로 되어 있어요. 기능을 넣을 때는 이 함수 안만 채우면 돼요.

---

## 공통

| 위치 | 할 일 |
|---|---|
| `components/map/MapView.tsx` | **(지도)** 카카오 지도 SDK 연결. 이 파일만 바꾸면 모든 화면에 적용돼요 |
| `mocks/data.ts` | **(데이터)** 서버·API를 붙이면 이 파일의 가짜 값을 실제 응답으로 교체 |
| `components/drive/DriveParts.tsx` → `useCoachVoice` | 코칭 음성(TTS) 실제로 켜고 끄기 |
| `components/drive/DriveParts.tsx` → `DriveBottomBar` | 목적지 ↔ 현재 도로명 몇 초마다 번갈아 보여주기 |

## 계정

### 회원가입 `SignupScreen.tsx`
| 버튼 | 함수 | 할 일 |
|---|---|---|
| 중복 확인 | `handleCheckNickname` | 2~20자 검사 → 닉네임 중복 확인 API |
| 인증 확인 | `handleSendEmailCode` | 이메일로 인증번호 보내기 API (3:00 타이머는 이미 동작) |
| 보기 › | `handleOpenTerm` | 약관 상세 화면 또는 웹페이지 열기 |
| 가입하고 내 차 설정하기 | `handleSubmit` | 입력값 검사 → 회원가입 API → `/car/new` |

> ⚠ 원래 프레임에 제출 버튼이 없어서 **'가입하고 내 차 설정하기' 버튼을 추가**했어요.

### 아이디 찾기 `FindIdScreen.tsx` · 비밀번호 찾기 `FindPasswordScreen.tsx`
| 버튼 | 함수 | 할 일 |
|---|---|---|
| (이메일 입력 후) | `EmailVerifyFields` (`components/account/AccountParts.tsx`) | 인증번호 보내기 버튼 또는 자동 발송 연결 |
| 결과 카드 | `FindIdScreen` 의 `result` | 인증 성공 시 서버에서 받은 아이디 표시 (지금은 항상 보임) |
| 로그인하기 | `handleGoLogin` | 로그인 화면으로 (로그인 화면 디자인 나오면 연결) |
| 비밀번호 변경 | `handleChangePassword` | 새 비밀번호 검사 → 변경 API → 로그인 화면 |

## 내 차

### 내 차 설정 `CarPresetScreen.tsx` · 하이브리드 유종 선택 `CarPresetHybridScreen.tsx` · 내 차 수정 `CarEditScreen.tsx`
세 화면 모두 `components/car/CarForm.tsx` 를 같이 써요.
> 차종 데이터는 `data/load_car_models.py`로 DB(`car_models`)에 넣어요. 아직 안 넣었으면 예전 예시 목록(`mocks/data.ts`)으로 보여 줘요.

| 버튼 | 함수 | 할 일 |
|---|---|---|
| 제조사 선택 | `handleMakerChange` | ✅ 에너지공단 표시연비 공공데이터 제조사 (`GET /api/car-models/makers`, `lib/carModels.ts`) |
| 모델 칸 | `CarModelSheet` | ✅ 차 이름(`/api/car-models/families`) → 연식 → 엔진(`?family=&year=`) 순서로 고르기 → 공인연비·연료 자동 채움 · 차 이름에 없는 말은 세부 모델·다른 제조사에서 찾아 줌 · '목록에 내 차가 없어요'면 차 이름·공인연비·연식 직접 입력 (연비 비우면 연료별 평균) |
| 하이브리드 ▾ | `handleOpenHybrid` | (동작함) 하이브리드 유종 선택 프레임으로 이동 |
| 선택 완료 | `handleDone` | (동작함) 고른 유종을 폼에 넣고 돌아가기 |
| 다음 | `handleNext` | ✅ 모델·연료 미선택 안내(`carFormProblem`) → 내 차 저장(`POST /api/vehicles`, 본인 차량) → `/main` |
| 저장 · 추가 | `handleSave` | ✅ `/car/edit/:id` 수정, `/car/add` 추가 → 나의 정보 · 내 차 관리에 바로 반영 (`lib/vehicles.ts`) |
| 이 차 삭제 | `handleDelete` | ✅ 두 번 눌러 삭제 (차가 2대 이상일 때만) |

## 홈 · 장소

### 메인 `MainScreen.tsx`
| 버튼 | 함수 | 할 일 |
|---|---|---|
| 어디로 갈까요? | `handleSearch` | (바로 이동) `/search` |
| 화살표 버튼 (테두리) | `handleSafeDrive` | GPS 권한 확인 → 안심주행 시작 |
| 민트 사각 버튼 | `handleToggleCoachVoice` | **(확인 필요)** 빈 버튼이라 '코칭 음성 켜기/끄기'로 가정 |
| 내 위치 | `handleLocate` | 지도를 내 위치로 이동 |
| 즐겨찾기·최근 목적지 줄 | `handleOpenPlace` | 고른 장소를 목적지로 넘기기 → `/route` |
| + 즐겨찾기 추가 | (바로 이동) | `/favorites` |

> ✅ 즐겨찾기(장소·경로)는 `lib/favorites.ts` 가 서버(`/api/places`, `/api/saved-routes`)와 동기화하고, 저장하면 홈 · 즐겨찾기 관리에 바로 반영돼요.

### 즐겨찾기 관리 `FavoritesScreen.tsx`
| 버튼 | 함수 | 할 일 |
|---|---|---|
| 편집 | `handleToggleEdit` | 순서 바꾸기(드래그), 삭제 버튼 보이기 |
| ✏ 연필 | `handleEditRoute` | 경로 이름·경유지 수정 |
| 경로 카드 | `handleOpenRoute` | ✅ 저장된 경로로 경로 추천 화면 열기 |
| 장소 줄 | `handleOpenPlace` | 장소를 목적지로 안내 |
| 등록하기 › | (바로 이동) | `/places/new` |

> 디자인에 장소·경로 두 묶음이 함께 보여서, 위쪽 탭은 **고른 묶음을 위로 올리는** 방식으로 만들었어요.

### 장소 등록 `PlaceRegisterScreen.tsx`
| 버튼 | 함수 | 할 일 |
|---|---|---|
| 검색창 | `handleSearch` | 카카오 장소 검색 |
| 직접 입력 | — | 이름 입력창 띄우기 |
| ○○로 저장 | `handleSave` | 지도 중심 좌표 + 이름 저장 → `/favorites` |

## 주행

> 주행 전 '차량 선택' 단계와 임시 차량 모드는 없앴어요. 안내 시작하면 **본인 차량**(내 차 관리에서 고른 차)으로 바로 주행해요.

### 출발 시간 추천 시트 `DepartureTimeScreen.tsx`
| 버튼 | 함수 | 할 일 |
|---|---|---|
| 지금 안내 시작 | `handleStart` | '지금'이면 바로 주행, 아니면 출발 알림 예약 |

> ⚠ 디자인의 '확인 필요' 그대로: 카카오 출발 시간 예측 API를 쓸 수 있을 때만 사용.

### 주행 `DriveScreen.tsx` (+ 코칭 강조 · 길안내 강조 · 다른 경로 시트 · 세부설정 시트 프레임은 모두 이 화면을 다시 써요)

✅ 실제로 움직여요. 컴퓨터에서는 **`/drive?sim=1`** (모의 주행: 경로를 따라 40km/h로 달림)로 확인하세요.

| 동작 | 어디 | 내용 |
|---|---|---|
| 화면 전환 | `camera` | 시작하면 경로 전체 2.5초 → 내 차를 따라가는 확대 화면으로 자동 전환. 지도를 끌면 멈추고, ◎ 내 위치 누르면 다시 따라가기 |
| 현재 위치 | `hooks/useLivePosition.ts` | GPS `watchPosition` (모의 주행이면 경로를 따라 이동). 속도·진행 방향 계산 |
| 코칭 알림 | `lib/coaching.ts` `pickAlerts` | 경로 위 코칭 지점에 **가까워져야** 떠요 (속도에 따라 150~300m 전). 지나가면 사라짐 |
| 길안내 카드 | `lib/guidance.ts` | 카카오 길찾기 `guides` 로 다음 회전 · 남은 거리. 300m · 60m 전에 음성 |
| ↻ 새로고침 | `handleRefresh` | 현재 위치 다시 받기 → 경로를 벗어났으면 재탐색 |
| ☰ 세부설정 | `DriveMenuSheet` | 코칭 음성 · 길안내 음성 (켜기/볼륨), 경로 변경, 주행 종료(두 번 눌러 확인) |
| 경로 변경 | `RouteChangeSheet` | 현재 위치에서 무료 도로 · 시간 우선 경로를 새로 찾아 비교 |
| 경로 이탈 | (자동) | 50m 넘게 벗어난 상태가 이어지면 재탐색 (실제 GPS일 때만) |
| 도착 | `finish(true)` | 목적지 30m 이내 → `/drive/arrive` (주행 시간·거리를 도착 화면에 넘김) |

남은 일
- **(지도)** 카카오 지도 JS는 지도 회전을 지원하지 않아요 → 지도는 북쪽 위 고정, 차 화살표가 진행 방향으로 돌아요
- **(데이터)** 차로(lane) 정보가 길찾기 응답에 없어서 차로 표시는 숨겼어요
- **(데이터)** 지금 DB에는 단속카메라만 들어 있어요. 어린이보호구역 · 급커브 · 신호 · 과속방지턱 데이터가 들어오면 `lib/coaching.ts` 의 규칙대로 바로 떠요
- **(서버)** 주행 종료 시 주행 기록 저장 API

### 안심주행 `SafeDriveScreen.tsx`

✅ 주행 화면과 같은 방식으로 움직여요. 컴퓨터에서는 **`/drive/safe?sim=1`**.

| 버튼 | 함수 | 할 일 |
|---|---|---|
| (자동) 화면 전환 | `camera` | 넓게 1.5초 → 내 차 따라가기. 지도를 끌면 멈춤 |
| (자동) 코칭 알림 | `hooks/useNearbyCoaching.ts` | 서버 `GET /api/coaching-points/near` 로 주변 2km 지점을 받아, **진행 방향 앞쪽**에 가까워지면 주행 화면과 **같은 코칭 카드** 표시 |
| 내 위치 | `handleLocate` | ✅ 위치 새로 받기 + 따라가기 |
| 목적지 설정 | `handleSetDestination` | 목적지 검색 → 경로 안내로 전환 |
| 주행 종료 | `handleEnd` | 기록 저장 → 리포트 |

### 도착 `ArriveScreen.tsx`
| 버튼 | 함수 | 할 일 |
|---|---|---|
| 주행 종료 (원형 타이머) | `handleEnd` | ✅ 리포트로. 주행 기록은 주행 화면이 도착할 때 이미 저장(`POST /api/trips`) |
| (표시) 주행 시간 · 거리 · 절감 금액 | `driveSession.summary` | ✅ 방금 끝난 주행 값. 절감 금액은 서버 계산 결과 |
| 계속 주행하기 | `handleContinue` | 안심주행으로 이어가기 |
| (자동 이동) | `useCountdown` | ✅ 설정 '도착하면 리포트로 자동 이동'이 꺼져 있으면 타이머 없음 |

## 기타

### 설정 `SettingsScreen.tsx`
| 버튼 | 함수 | 할 일 |
|---|---|---|
| 음성 · 볼륨 | `voiceSettings` | ✅ 주행 화면 ☰ 과 같은 값. 볼륨 슬라이더를 놓으면 그 크기로 미리 들려줘요 |
| 주행 중 화면 켜두기 | `appSettings.keepScreenOn` | ✅ `hooks/useWakeLock.ts` (주행 · 안심주행) |
| 도착하면 리포트로 자동 이동 | `appSettings.autoReport` | ✅ 도착 화면 타이머 켜기/끄기 |
| 테마 | `lib/theme.ts` | ✅ 다크 / 라이트 / 사용자 설정(팔레트 `/settings/theme`: 바탕 + 강조색). 주행 화면은 항상 다크 |
| 약관 4개 | `handleOpenPolicy` | ✅ `/settings/policy/:id` (본문: `lib/policies.ts` — **출시 전 팀·법률 검토 필요한 초안**) |
| 비밀번호 변경 | (바로 이동) | ✅ `/settings/password` 현재 비밀번호 확인 → 변경 |
| 로그아웃 | `handleLogout` | 확인 팝업 → 토큰 삭제 → 로그인 |
| 회원 탈퇴 | `handleWithdraw` | (동작함) 비밀번호 확인 → 탈퇴 API |
| (데이터) | — | 설정은 기기(localStorage)에 저장돼요. 다른 기기와 맞추려면 서버(users.settings) 동기화 |

### 코칭 알림 종류 `CoachingCatalogScreen.tsx`
개발·디자인 확인용 화면이에요. 실제 주행 화면에는 `CoachingAlert`, `BumpChip`, `MutedBar` 부품을 가져다 써요.

## 아직 디자인이 없는 화면
없는 주소로 가면 `99_ComingSoon` '준비 중' 화면이 보여요.
새 프레임이 나오면 `src/screens/` 에 `36_이름/` 폴더를 만들고 `App.tsx` 에 주소 한 줄을 추가하면 돼요.

---

# 21~35번 프레임

### 로딩 화면 `21_Splash/SplashScreen.tsx`
| 버튼 | 함수 | 할 일 |
|---|---|---|
| (자동 2.5초) | `useEffect` | 로그인 토큰 확인 → 있으면 `/main`, 처음이면 `/guide/1`, 없으면 `/login` (지금은 항상 `/login`) |
| 로고 칸 | — | **(디자인)** 로고 · 워드마크가 나오면 넣기 |

### 로그인 `22_Login/LoginScreen.tsx`
| 버튼 | 함수 | 할 일 |
|---|---|---|
| 로그인 | `handleLogin` | 로그인 API → 토큰 저장 → `/main`. 실패하면 입력창 `status="error"` |
| Google · 카카오 · 네이버 | `handleSocialLogin` | 각 회사 로그인(OAuth) 연결 + 공식 로고로 교체 |
| 아이디 찾기 · 비밀번호 찾기 · 회원가입 | (바로 이동) | `/find-id` · `/find-password` · `/signup` |
| 워드마크 칸 | — | **(디자인)** 워드마크가 나오면 넣기 |

### 사용 가이드 `23_Guide1` ~ `26_Guide4` (틀: `components/guide/GuideLayout.tsx`)
| 버튼 | 함수 | 할 일 |
|---|---|---|
| 다음 · 건너뛰기 · 시작하기 | `handleNext` · `handleSkip` | (동작함) 마지막 장 · 건너뛰기 → `/main`. 나의 정보에서 '다시 보기'로 열면 → `/my` |
| ← 뒤로 (다시 보기일 때만) | `handleBack` | ✅ 이전 장, 1장에서는 `/my` |
| (공통) | `finishGuide` | 가이드를 본 적 있다고 기기에 저장 → 다음 실행부터 바로 메인 |

### 목적지 검색 `27_Search/SearchScreen.tsx`
| 버튼 | 함수 | 할 일 |
|---|---|---|
| 검색창 | `query` | 카카오 장소 검색 API로 바꾸기 (지금은 목업에서 글자 포함 여부로 걸러요) |
| 결과 줄 | `handlePick` | 고른 장소를 목적지로 `/route` |

### 경로 추천 `28_RouteRecommend/RouteRecommendScreen.tsx`
| 버튼 | 함수 | 할 일 |
|---|---|---|
| + 경유지 추가 | `handleAddVia` | 경유지 검색 화면 |
| 경유지 ✕ | `handleRemoveVia` | (화면에서 빠짐) → 경로 다시 찾기 |
| 주변 주유소 ON | `handleToggleGas` | (켜고 끄기 동작함) → 오피넷 API로 가격 불러오기 |
| ★ 저장 | (바로 이동) | `/route/favorite` |
| 출발 시간 비교 | (바로 이동) | `/drive/departure` |
| 경로 카드 3개 | `setSelected` | (선택 동작함) |
| 안내 시작 | `handleStart` | ✅ 동작함 — 목적지 · 경유지 · 경로 옵션을 주행 세션(`lib/driveSession.ts`)에 넣고 본인 차량으로 바로 `/drive` |
| 지도 선 색 | — | **(지도)** 길찾기 결과의 구간별 정체 정보로 칠하기 |

### 이 경로 즐겨찾기 `29_RouteFavoriteSheet/RouteFavoriteSheetScreen.tsx`
| 버튼 | 함수 | 할 일 |
|---|---|---|
| 저장 | `handleSave` | ✅ 동작함 — 이름 · 경유지 · 옵션을 경로 즐겨찾기로 저장 (서버 동기화) → 홈 · 즐겨찾기 관리에 바로 표시 |

### 주행 리포트 `30_Report/ReportScreen.tsx`
| 버튼 | 함수 | 할 일 |
|---|---|---|
| 지금까지 › | `handleOpenTotal` | 누적 기록 화면 (디자인 없음) |
| ‹ › 달 이동 | `handlePrevMonth` · `handleNextMonth` | 이전 · 다음 달 기록 불러오기 |
| 달력 날짜 | `setSelectedDay` | (동작함) 그날 주행 목록 표시. 이번 달 합계도 날짜별 금액으로 계산해요 |
| 주행 줄 | `handleOpenTrip` | 위쪽 에코 점수 카드를 그 주행으로 바꾸기 |

> 디자인 프레임에는 하단 탭바가 없지만, 리포트는 탭 화면이라 홈 · 나의 정보로 갈 수 있게 **탭바를 넣었어요.**

### 나의 정보 `31_MyPage/MyPageScreen.tsx`
| 버튼 | 함수 | 할 일 |
|---|---|---|
| ✎ 수정 | `ProfileSheet` | ✅ 닉네임 수정 (중복 확인 → `PATCH /api/auth/me`) |
| 누적 주행 · 절감 금액 · 절감 연료 | `useTripSummary` | ✅ `GET /api/trips/summary`. 주행이 끝나면 바로 바뀌어요 |
| 내 차 | `useVehicles` | ✅ 본인 차량. 없으면 '내 차 등록하기' |
| 연비 계산 · 유가 기준 › | `FuelPriceSheet` | ✅ 전국 평균 자동(`GET /api/fuel-prices/latest`, 오피넷 값 없으면 참고값) / 직접 입력 |

### 내 차 관리 `32_CarManage/CarManageScreen.tsx`
| 버튼 | 함수 | 할 일 |
|---|---|---|
| 카드 누르기 | `handleSetPrimary` | ✅ 본인 차량으로 바꾸기 (`POST /api/vehicles/:id/default`) |
| 수정 | `handleEdit` | ✅ `/car/edit/:id` |
| + 차량 추가 | `handleAdd` | ✅ `/car/add` |
| 이 차로 ○km · ○원 절약 | `summary.byVehicle` | ✅ 차별 주행 합계 |

### 공지사항 `33_Notices/NoticesScreen.tsx`
| 버튼 | 함수 | 할 일 |
|---|---|---|
| — | — | 아직 공지가 없어서 빈 화면. **(서버)** 공지 API가 생기면 목록 표시 (펼침/접힘 카드는 git 이전 버전 참고) |

### 운전 정보 `34_DrivingInfoLights` · `35_DrivingInfoLaws`
| 버튼 | 함수 | 할 일 |
|---|---|---|
| 계기판 경고등 · 교통법규 탭 | `DrivingInfoHead` | (동작함) 두 프레임 사이 이동 |
| 내용 | `mocks/data.ts` | **(데이터)** 출시 전 차량 설명서 · 경찰청 · 도로교통공단 자료로 확인 |
| (들어가는 곳) | — | **(확인 필요)** 이 화면으로 가는 버튼이 디자인에 없어요. 지금은 화면 목록에서만 들어가요 |
