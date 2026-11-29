// 회원가입 입력값 규칙 (화면 client/src/lib/validate.ts 와 같게 맞춰요)
const RULES = {
  nickname: { test: (v) => v.length >= 2 && v.length <= 20, message: '닉네임은 2~20자로 입력해 주세요.' },
  loginId: { test: (v) => /^[A-Za-z0-9_]{8,20}$/.test(v), message: '아이디는 영문·숫자·_ 로 8~20자로 입력해 주세요.' },
  password: {
    test: (v) => /^(?=.*[A-Za-z])(?=.*\d)\S{8,64}$/.test(v),
    message: '비밀번호는 영문과 숫자를 포함해 8자 이상으로 입력해 주세요. (띄어쓰기 X)',
  },
  email: { test: (v) => v.length <= 100 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v), message: '이메일 형식이 맞지 않아요.' },
};

/** 규칙에 안 맞으면 안내 문구, 맞으면 null */
function check(field, value) {
  const rule = RULES[field];
  return rule.test(String(value || '')) ? null : rule.message;
}

module.exports = { check };
