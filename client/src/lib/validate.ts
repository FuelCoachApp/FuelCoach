// 회원가입 입력값 규칙 — 서버 server/src/utils/validate.js 와 같게 맞춰요.
// 맞으면 null, 안 맞으면 안내 문구를 돌려줘요.
export const validate = {
  nickname: (v: string) => (v.length >= 2 && v.length <= 20 ? null : '닉네임은 2~20자로 입력해 주세요.'),
  loginId: (v: string) => (/^[A-Za-z0-9_]{8,20}$/.test(v) ? null : '아이디는 영문·숫자·_ 로 8~20자로 입력해 주세요.'),
  password: (v: string) =>
    /^(?=.*[A-Za-z])(?=.*\d)\S{8,64}$/.test(v) ? null : '비밀번호는 영문과 숫자를 포함해 8자 이상으로 입력해 주세요. (띄어쓰기 X)',
  email: (v: string) => (v.length <= 100 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v) ? null : '이메일 형식이 맞지 않아요.'),
}
