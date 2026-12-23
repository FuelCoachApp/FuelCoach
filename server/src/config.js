// 설정 값(키 · 비밀번호)을 읽어서 다른 파일에서 쓰기 좋게 모아 두는 곳
// - 내 컴퓨터: server/.env 파일에서 읽어요 (Node 20.12 이상의 process.loadEnvFile, 별도 패키지 없음)
// - 배포(Render): .env 파일 없이 Render 대시보드에 넣은 환경 변수를 그대로 써요
const path = require('node:path');

let fromFile = true;
try {
  process.loadEnvFile(path.join(__dirname, '..', '.env'));
} catch (err) {
  if (err.code !== 'ENOENT') throw err;
  fromFile = false;
}
const WHERE = fromFile ? 'server/.env' : '환경 변수(배포 대시보드)';

function need(name, hint) {
  const value = process.env[name];
  if (!value) {
    console.error(`[설정] ${WHERE}에 ${name} 값이 비어 있어요.`);
    if (!fromFile) console.error('[설정] 내 컴퓨터라면 server/.env.example 을 복사해서 server/.env 를 만들고 값을 채워 주세요.');
    if (hint) console.error(hint);
    process.exit(1);
  }
  return value;
}

const JWT_HINT = [
  '[설정] 로그인 토큰을 만들 때 쓰는 비밀 문자열이에요. 아래 명령으로 만들어서 server/.env 에 넣어 주세요.',
  '       node -e "console.log(require(\'crypto\').randomBytes(32).toString(\'hex\'))"',
  '       JWT_SECRET=위에서 나온 값',
].join('\n');

const jwtSecret = need('JWT_SECRET', JWT_HINT);
if (jwtSecret.length < 32) {
  console.error('[설정] JWT_SECRET이 너무 짧아요. 32자 이상으로 만들어 주세요.');
  console.error(JWT_HINT);
  process.exit(1);
}

module.exports = {
  port: Number(process.env.PORT) || 4000,
  mongoUri: need('MONGODB_URI'),
  kakaoKey: need('KAKAO_REST_API_KEY'),
  jwtSecret,
  jwtExpiresIn: process.env.JWT_EXPIRES_IN || '1d', // 로그인 유지 기간 (자동 로그인 안 했을 때)
  jwtRememberExpiresIn: process.env.JWT_REMEMBER_EXPIRES_IN || '30d', // 자동 로그인 했을 때
  // 이메일 인증번호 메일 보내기 (Brevo HTTPS API 우선 → 없으면 SMTP → 둘 다 없으면 서버 터미널 출력)
  // Render 무료 서버는 SMTP 포트(25·465·587)를 막으므로 배포에서는 BREVO_API_KEY + MAIL_FROM 을 써요.
  brevo: {
    apiKey: process.env.BREVO_API_KEY || '',
    from: process.env.MAIL_FROM || process.env.SMTP_USER || '',
    senderName: process.env.MAIL_SENDER_NAME || 'SOZ',
  },
  smtp: {
    host: process.env.SMTP_HOST || '',
    port: Number(process.env.SMTP_PORT) || 465,
    user: process.env.SMTP_USER || '',
    pass: process.env.SMTP_PASS || '',
    from: process.env.MAIL_FROM || process.env.SMTP_USER || '',
  },
  // 오피넷 전국 평균 유가 자동 갱신 (비워 두면 꺼지고 기본 유가를 써요)
  opinetKey: process.env.OPINET_KEY || '',
  // 음성 안내 (Azure 음성, 무료 등급 F0). 비워 두면 서버 음성은 꺼지고 앱이 기기 목소리로 읽어요.
  tts: {
    key: process.env.AZURE_SPEECH_KEY || '',
    region: process.env.AZURE_SPEECH_REGION || 'koreacentral',
    voice: process.env.AZURE_SPEECH_VOICE || 'ko-KR-SunHiNeural', // 젊은 여성 목소리
    rate: process.env.AZURE_SPEECH_RATE || '+5%', // 읽는 빠르기
  },
  // 관리자 (쉼표로 여러 개): 앱 로그인 아이디 또는 가입 이메일. DB 에 role: admin 이 없어도 관리자예요 — Render 환경 변수로 넣어요
  adminLoginIds: (process.env.ADMIN_LOGIN_IDS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean),
  // 간편 로그인 (카카오 · 네이버 · 구글). Client Secret 은 서버 .env / Render 환경변수에만 넣어요.
  oauth: {
    kakao: {
      // 카카오 REST API 키를 그대로 쓰거나, 별도 KAKAO_OAUTH_CLIENT_ID 를 지정할 수 있어요.
      clientId: process.env.KAKAO_OAUTH_CLIENT_ID || process.env.KAKAO_REST_API_KEY || '',
      clientSecret: process.env.KAKAO_OAUTH_CLIENT_SECRET || '',
    },
    naver: {
      clientId: process.env.NAVER_CLIENT_ID || '',
      clientSecret: process.env.NAVER_CLIENT_SECRET || '',
    },
    google: {
      clientId: process.env.GOOGLE_CLIENT_ID || '',
      clientSecret: process.env.GOOGLE_CLIENT_SECRET || '',
    },
  },
};
