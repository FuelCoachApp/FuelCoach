// 화면에 그대로 보여 줄 수 있는 오류 만들기
// field 를 주면 화면이 그 입력칸 아래에 안내를 띄워요 (예: 'loginId', 'email')
function httpError(status, code, message, field) {
  const err = new Error(message);
  err.status = status;
  err.code = code;
  err.expose = true;
  if (field) err.field = field;
  return err;
}

module.exports = { httpError };
