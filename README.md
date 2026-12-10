# FuelCoach — 연비 코칭 앱

주행 중 교차로·내리막·제한속도 감소 구간 앞에서 **"지금 가속 페달에서 발을 떼세요"** 처럼
탄력주행 시점을 음성으로 알려주는 PWA(웹앱)입니다.

> 같은 길도 어떻게 달리느냐에 따라 연비가 달라집니다.

---

## 주요 기능 (MVP)

- 목적지 입력 → 경로 분석
- 코칭 3종: **회전 지점 · 내리막 · 제한속도 감소**
  - 급커브: 경로 모양으로 커브 반지름을 재서 편하게 도는 속도에 맞춰 코칭 (+ 도로안전표지의 굽은도로 표지)
  - 내리막 · 오르막: 경로 위 고도(Open-Meteo, Copernicus DEM 90m)로 찾아서 코칭, 경로 없는 안심주행은 폰 센서로
- 급회전 기록: 폰 자이로(없으면 GPS 방향)로 커브 · 교차로를 너무 빠르게 돈 횟수를 주행 기록에 남겨요
- 주행 중 음성 코칭 (화면을 켜둔 상태, 거치대 사용 전제)
- 나의 주행 기록: 연비 운전 점수, 추정 연비, 탄소 절감량, 주유 기록
- 대상 지역: 천안

## 기술 스택

| 구분 | 사용 기술 |
|---|---|
| 프론트 | React + Vite (TypeScript) + 카카오 지도 JavaScript API · 주행 화면 지도는 티맵 벡터 지도(Tmapv3) |
| 서버 | Node.js + Express 5 |
| DB | MongoDB Atlas |
| 데이터 처리 | Python (rasterio, geopandas, pymongo) |
| 외부 API | 카카오모빌리티 길찾기 API, Open-Meteo 고도 API (Copernicus DEM 90m) |
| 공공 데이터 | 도로안전표지, 국가 표준노드링크, 무인교통단속카메라 데이터 (국토지리정보원 DEM 은 국외 반출 제한 때문에 안 써요) |
| 개발 도구 | VS Code, Git, GitHub |

## 폴더 구조

```
FuelCoach/
├─ client/    PWA 프론트 (지도, GPS, 음성 코칭, 화면)
├─ server/    Node.js 서버 (길찾기 API 호출, 코칭 지점 API, 기록 저장)
├─ data/      Python 데이터 전처리 (경사 계산, 도로 데이터 정리)
└─ .vscode/   팀 공용 VS Code 추천 확장 목록
```

## 개발 환경 설치

아래 프로그램은 **VS Code 확장이 아니라 컴퓨터에 따로 설치**해야 합니다.

| 프로그램 | 설치 | 확인 명령어 |
|---|---|---|
| Node.js (LTS) | https://nodejs.org | `node -v`, `npm -v` |
| Python | https://www.python.org (윈도우: 설치 시 **Add python.exe to PATH 체크**) | `python --version` |
| Git | https://git-scm.com | `git --version` |
| VS Code | https://code.visualstudio.com | |

VS Code에서 이 폴더를 열면 **추천 확장 설치 알림**이 뜹니다. 전부 설치해 주세요.
(ESLint, Prettier, MongoDB for VS Code, Python)

## 처음 시작하기

```bash
# 1. 저장소 받기
git clone https://github.com/FuelCoachApp/FuelCoach.git
cd FuelCoach

# 2. 환경 변수 파일 만들기 (.env.example을 복사해서 .env로 이름 변경)
#    실제 값은 팀장에게 개인 메시지로 받기
#    - server/.env
#    - client/.env
#    - data/.env

# 3. 데이터 처리용 Python 환경 만들기
cd data
python -m venv .venv
.venv\Scripts\activate          # 맥: source .venv/bin/activate
pip install -r requirements.txt
```

### 실행하기 (터미널 2개)

```bash
# 서버 (http://localhost:4000)
cd server
npm install      # 처음 한 번, 그리고 package.json 이 바뀌었을 때
npm run dev

# 화면 (http://localhost:5173)
cd client
npm install
npm run dev
```

`.env` 를 바꿨으면 `Ctrl + C` 로 끄고 `npm run dev` 를 다시 켜야 반영돼요.

앱에서 **회원가입한 계정으로만 로그인**할 수 있어요. 회원가입·로그인 모두 **서버가 켜져 있어야** 해요.
이메일 인증번호는 메일 설정(SMTP)이 없으면 **서버 터미널**에 나와요. 자세한 건 `server/README.md` 의 "회원가입 · 이메일 인증".

## 환경 변수

| 파일 | 변수 | 설명 |
|---|---|---|
| `server/.env` | `MONGODB_URI` | MongoDB Atlas 연결 문자열 |
| `server/.env` | `KAKAO_REST_API_KEY` | 카카오 REST API 키 (길찾기용, **서버에서만 사용**) |
| `server/.env` | `JWT_SECRET` | 로그인 토큰용 비밀 문자열 (32자 이상, **각자 만들기** — 방법은 `server/.env.example`) |
| `server/.env` | `JWT_EXPIRES_IN` | 로그인 유지 기간 — 자동 로그인 안 했을 때 (기본 `1d`) |
| `server/.env` | `JWT_REMEMBER_EXPIRES_IN` | 로그인 유지 기간 — '자동 로그인' 체크했을 때 (기본 `30d`) |
| `server/.env` | `SMTP_HOST` 등 | 인증번호 메일 보내기 (선택. 비우면 서버 터미널에 표시) |
| `client/.env` | `VITE_KAKAO_JS_KEY` | 카카오 JavaScript 키 (지도 표시용). Vite는 `VITE_` 로 시작하는 이름만 읽어요 |
| `client/.env` | `VITE_TMAP_APP_KEY` | 티맵 App Key (주행 · 안심주행 지도). SK open API 에서 무료 요금제로 팀에 하나만 발급. 비우면 주행 지도도 카카오 |
| `client/.env` | `VITE_API_BASE_URL` | 서버 주소 (`http://localhost:4000`) |
| `data/.env` | `MONGODB_URI` | 전처리 결과를 DB에 저장할 때 사용 |

## 배포 (휴대폰으로 테스트)

화면은 **Vercel**, 서버는 **Render** 에 올려요 (둘 다 무료, main 에 push 하면 자동 재배포).
처음 연결하는 순서와 넣을 키는 [`DEPLOY.md`](DEPLOY.md) 에 있어요.

## 협업 규칙

- **main 브랜치에 바로 push** 해요. (Pull Request·승인 절차 없음)
- 처음 한 번만 설정 (pull 할 때 방식 정하기)
  ```bash
  git config --global pull.rebase false
  ```
- 작업 순서
  ```bash
  git pull                          # 1. 작업 시작 전에 항상 최신 받기
  # 2. 작업
  git add .
  git status                        # 3. 목록에 .env, node_modules 가 없는지 꼭 확인!
  git commit -m "feat: 작업 내용"
  git push
  ```
- push 가 `rejected ... fetch first` 로 거절되면 → `git pull` 한 번 하고 다시 `git push`
- `git pull` 에서 `CONFLICT`(충돌)가 나면 혼자 고치지 말고 단톡방에 알리기
- 커밋 메시지 앞머리
  - `feat:` 새 기능
  - `fix:` 버그 수정
  - `docs:` 문서 수정
  - `refactor:` 동작은 같고 코드만 정리
  - `chore:` 설정, 패키지 등 기타
- 지도 파일(`client/src/components/map/`)은 지도 담당만 수정하기 — 화면에서는 `<MapView path={...} markers={...}>` 처럼 값만 넘기기

## 보안 주의

- **키·비밀번호는 절대 커밋하지 않기.** `.env` 파일은 `.gitignore`로 자동 제외됩니다.
- 키·DB 비밀번호를 **단톡방에 올리지 않기.** 개인 메시지로만 주고받기.
- 카카오 **REST API 키는 서버 코드에서만** 사용하기. 프론트 코드에 넣으면 누구나 볼 수 있습니다.
- 실수로 키를 올렸다면 바로 팀장에게 알리고 키를 재발급하기.

## 참고 링크

- 카카오 디벨로퍼스: https://developers.kakao.com
- 카카오모빌리티 개발자 센터: https://developers.kakaomobility.com
- MongoDB Atlas: https://www.mongodb.com/atlas
