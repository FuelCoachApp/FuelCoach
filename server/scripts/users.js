// 팀원 계정 관리 (server 폴더에서 실행)
//
//   node scripts/users.js add <아이디> <닉네임>   계정 만들기 (비밀번호를 물어봐요. 엔터만 치면 자동으로 만들어 줘요)
//   node scripts/users.js list                    계정 목록
//   node scripts/users.js reset <아이디>          비밀번호 다시 정하기
//   node scripts/users.js admin <아이디>          관리자로 정하기 (관리자 화면 /admin — 건의 · 신고 답변, 회원 정지)
//   node scripts/users.js unadmin <아이디>        관리자에서 빼기
//
// 비밀번호는 bcrypt로 바꿔서(해시) 저장해요. DB에는 원래 비밀번호가 남지 않아요.
const crypto = require('node:crypto');
const readline = require('node:readline');
const bcrypt = require('bcryptjs');
const mongoose = require('mongoose');
const config = require('../src/config');
const { connectDB } = require('../src/db');
const User = require('../src/models/User');

const MIN_PASSWORD = 8;

const USAGE = `
사용법 (server 폴더에서)
  node scripts/users.js add <아이디> <닉네임>   계정 만들기
  node scripts/users.js list                    계정 목록
  node scripts/users.js reset <아이디>          비밀번호 다시 정하기
  node scripts/users.js admin <아이디>          관리자로 정하기 (이메일로도 돼요)
  node scripts/users.js unadmin <아이디>        관리자에서 빼기

아이디: 영문·숫자·_ 로 8~20자 (예: beomjun01)
`;

function generatePassword() {
  // 헷갈리는 글자(0 O 1 l I)를 뺀 12자리
  const chars = 'abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = crypto.randomBytes(12);
  return Array.from(bytes, (b) => chars[b % chars.length]).join('');
}

// 비밀번호를 칠 때 화면에 글자가 안 보이게 물어봐요.
function askHidden(question) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    let asked = false;
    rl._writeToOutput = (s) => {
      if (!asked) {
        process.stdout.write(s);
        asked = true;
      }
    };
    rl.question(question, (answer) => {
      rl.close();
      process.stdout.write('\n');
      resolve(answer);
    });
  });
}

async function askPassword() {
  const first = await askHidden(`비밀번호 (${MIN_PASSWORD}자 이상, 엔터만 치면 자동 생성): `);
  if (!first) {
    const generated = generatePassword();
    return { password: generated, generated: true };
  }
  if (first.length < MIN_PASSWORD) throw new Error(`비밀번호는 ${MIN_PASSWORD}자 이상이어야 해요.`);
  const second = await askHidden('비밀번호 한 번 더: ');
  if (first !== second) throw new Error('두 비밀번호가 달라요. 다시 실행해 주세요.');
  return { password: first, generated: false };
}

function printPassword({ password, generated }) {
  if (!generated) return;
  console.log('');
  console.log(`  자동으로 만든 비밀번호: ${password}`);
  console.log('  지금 한 번만 보여 줘요. 팀원에게 개인 메시지로 전달하세요. (단톡방 X)');
}

async function addUser(loginId, nickname) {
  if (!loginId || !nickname) throw new Error('아이디와 닉네임을 같이 적어 주세요.\n' + USAGE);
  if (await User.exists({ loginId })) throw new Error(`이미 있는 아이디예요: ${loginId} (비밀번호를 바꾸려면 reset)`);
  if (await User.exists({ nickname })) throw new Error(`이미 있는 닉네임이에요: ${nickname}`);

  // 비밀번호를 묻기 전에 아이디·닉네임 형식부터 확인해요.
  const draft = new User({ loginId, nickname, passwordHash: 'x' });
  await draft.validate();

  const pw = await askPassword();
  draft.passwordHash = await bcrypt.hash(pw.password, 10);
  await draft.save();
  console.log(`[완료] 계정을 만들었어요: ${loginId} (${nickname})`);
  printPassword(pw);
}

async function resetPassword(loginId) {
  if (!loginId) throw new Error('비밀번호를 바꿀 아이디를 적어 주세요.\n' + USAGE);
  const user = await User.findOne({ loginId });
  if (!user) throw new Error(`없는 아이디예요: ${loginId}`);
  const pw = await askPassword();
  await User.updateOne({ _id: user._id }, { $set: { passwordHash: await bcrypt.hash(pw.password, 10) } });
  console.log(`[완료] 비밀번호를 바꿨어요: ${loginId}`);
  printPassword(pw);
}

async function setAdmin(idOrEmail, on) {
  if (!idOrEmail) throw new Error('관리자로 정할 아이디(또는 이메일)를 적어 주세요.\n' + USAGE);
  const query = idOrEmail.includes('@') ? { email: idOrEmail.toLowerCase() } : { loginId: idOrEmail };
  const user = await User.findOne(query);
  if (!user) throw new Error(`없는 계정이에요: ${idOrEmail} (먼저 앱에서 가입하거나 add 로 만들어 주세요)`);
  await User.updateOne({ _id: user._id }, { $set: { role: on ? 'admin' : 'user' } });
  console.log(`[완료] ${user.loginId} (${user.nickname || '-'}) → ${on ? '관리자' : '일반 회원'}`);
  if (on) console.log('  앱에서 다시 로그인하거나 나의 정보 화면을 열면 \'관리자 화면\' 메뉴가 보여요.');
}

async function listUsers() {
  const users = await User.find({}, { loginId: 1, nickname: 1, createdAt: 1, lastLoginAt: 1, role: 1, suspended: 1 }).sort({ createdAt: 1 }).lean();
  if (!users.length) {
    console.log('아직 계정이 없어요. node scripts/users.js add <아이디> <닉네임> 으로 만들어 주세요.');
    return;
  }
  const fmt = (d) => (d ? new Date(d).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul' }) : '-');
  console.table(
    users.map((u) => ({
      아이디: u.loginId,
      닉네임: u.nickname || '-',
      권한: u.role === 'admin' ? '관리자' : '',
      정지: u.suspended ? '정지' : '',
      만든날: fmt(u.createdAt),
      마지막로그인: fmt(u.lastLoginAt),
    })),
  );
}

function explain(err) {
  if (err && err.name === 'ValidationError') {
    return Object.values(err.errors)
      .map((e) => {
        if (e.path === 'loginId' && e.kind === 'minlength') return '아이디는 8자 이상이어야 해요.';
        if (e.path === 'loginId' && e.kind === 'maxlength') return '아이디는 20자 이하여야 해요.';
        if (e.path === 'nickname' && e.kind === 'minlength') return '닉네임은 2자 이상이어야 해요.';
        if (e.path === 'nickname' && e.kind === 'maxlength') return '닉네임은 20자 이하여야 해요.';
        return e.message;
      })
      .join('\n');
  }
  if (err && err.code === 11000) return '이미 있는 아이디나 이메일이에요.';
  return (err && err.message) || String(err);
}

async function main() {
  const [command, ...args] = process.argv.slice(2);
  if (!['add', 'list', 'reset', 'admin', 'unadmin'].includes(command)) {
    console.log(USAGE);
    return;
  }
  if (!(await connectDB(config.mongoUri))) {
    process.exitCode = 1;
    return;
  }
  try {
    // 이메일 칸을 '선택'으로 바꾼 것을 DB 인덱스에도 반영해요. (users 컬렉션만 건드려요)
    await User.syncIndexes();
    if (command === 'add') await addUser(args[0], args.slice(1).join(' '));
    if (command === 'list') await listUsers();
    if (command === 'reset') await resetPassword(args[0]);
    if (command === 'admin') await setAdmin(args[0], true);
    if (command === 'unadmin') await setAdmin(args[0], false);
  } catch (err) {
    console.error(`[오류] ${explain(err)}`);
    process.exitCode = 1;
  } finally {
    await mongoose.disconnect();
  }
}

if (require.main === module) main();

module.exports = { generatePassword, explain, addUser, resetPassword };
