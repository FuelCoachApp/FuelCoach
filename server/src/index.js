// 서버 시작점: npm run dev 하면 이 파일이 실행돼요.
const config = require('./config');
const { connectDB } = require('./db');
const { createApp } = require('./app');
const { User } = require('./models'); // 모델 등록 (DB에 연결되면 인덱스도 자동으로 만들어져요)

async function main() {
  if (await connectDB(config.mongoUri)) {
    // 회원 인덱스(아이디·이메일·닉네임 중복 막기)를 지금 스키마에 맞춰요.
    await User.syncIndexes().catch((err) => console.warn(`[DB] 회원 인덱스 정리 실패: ${err.message}`));
  }
  createApp().listen(config.port, () => {
    console.log(`[서버] 실행 중: http://localhost:${config.port}/api/health`);
  });
}

main();
