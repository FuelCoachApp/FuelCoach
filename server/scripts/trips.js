// 주행 기록 관리 (server 폴더에서 실행) — 시험하느라 쌓인 기록을 지울 때 써요
//
//   node scripts/trips.js list                 아이디별 주행 기록 개수
//   node scripts/trips.js clear <아이디>        그 사람 주행 기록만 지우기
//   node scripts/trips.js clear --all           모든 사람 주행 기록 지우기
//
// 지우기 전에 한 번 더 물어봐요 (y 를 입력해야 지워요). 지운 기록은 되돌릴 수 없어요.
const readline = require('node:readline');
const mongoose = require('mongoose');
const config = require('../src/config');
const { connectDB } = require('../src/db');
const User = require('../src/models/User');
const Trip = require('../src/models/Trip');

const USAGE = `
사용법 (server 폴더에서)
  node scripts/trips.js list               아이디별 주행 기록 개수
  node scripts/trips.js clear <아이디>      그 사람 주행 기록만 지우기
  node scripts/trips.js clear --all         모든 사람 주행 기록 지우기
`;

function ask(question) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    rl.question(question, (answer) => {
      rl.close();
      resolve(answer.trim().toLowerCase());
    });
  });
}

async function listTrips() {
  const trips = await Trip.find({}, { userId: 1, startedAt: 1, destLabel: 1 }).sort({ startedAt: -1 }).lean();
  if (!trips.length) {
    console.log('주행 기록이 하나도 없어요.');
    return;
  }
  const users = await User.find({ _id: { $in: [...new Set(trips.map((t) => String(t.userId)))] } }, { loginId: 1 }).lean();
  const name = new Map(users.map((u) => [String(u._id), u.loginId]));
  const rows = new Map();
  for (const t of trips) {
    const id = name.get(String(t.userId)) || '(탈퇴한 계정)';
    const r = rows.get(id) || { 아이디: id, 기록: 0, 마지막주행: '' };
    r.기록 += 1;
    if (!r.마지막주행) r.마지막주행 = `${new Date(t.startedAt).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul' })} ${t.destLabel || ''}`;
    rows.set(id, r);
  }
  console.table([...rows.values()]);
}

async function clearTrips(target) {
  let filter;
  let label;
  if (target === '--all') {
    filter = {};
    label = '모든 사람';
  } else {
    const user = await User.findOne({ loginId: target }, { _id: 1 }).lean();
    if (!user) throw new Error(`없는 아이디예요: ${target}`);
    filter = { userId: user._id };
    label = target;
  }
  const count = await Trip.countDocuments(filter);
  if (!count) {
    console.log(`${label}의 주행 기록이 없어요.`);
    return;
  }
  const answer = await ask(`${label}의 주행 기록 ${count}개를 지울까요? 되돌릴 수 없어요. (y/n) `);
  if (answer !== 'y') {
    console.log('지우지 않았어요.');
    return;
  }
  const { deletedCount } = await Trip.deleteMany(filter);
  console.log(`[완료] ${label}의 주행 기록 ${deletedCount}개를 지웠어요.`);
}

async function main() {
  const [command, target] = process.argv.slice(2);
  if (command !== 'list' && !(command === 'clear' && target)) {
    console.log(USAGE);
    return;
  }
  if (!(await connectDB(config.mongoUri))) {
    process.exitCode = 1;
    return;
  }
  try {
    if (command === 'list') await listTrips();
    else await clearTrips(target);
  } catch (err) {
    console.error(`[오류] ${err.message}`);
    process.exitCode = 1;
  } finally {
    await mongoose.disconnect();
  }
}

main();
