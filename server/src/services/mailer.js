// 메일 보내기 — server/.env 에 SMTP 설정이 있으면 진짜 메일을, 없으면 서버 터미널에 인증번호를 보여 줘요.
const nodemailer = require('nodemailer');
const config = require('../config');

const { host, port, user, pass, from } = config.smtp;
const transporter = host && user && pass
  ? nodemailer.createTransport({ host, port, secure: port === 465, auth: { user, pass } })
  : null;

async function sendVerificationCode(email, code) {
  if (!transporter) {
    console.log(`[메일·개발용] ${email} 의 인증번호: ${code}  (SMTP 설정이 없어서 메일 대신 여기에 보여 줘요)`);
    return { sent: false };
  }
  await transporter.sendMail({
    from: `SOZ <${from}>`,
    to: email,
    subject: '[SOZ] 이메일 인증번호',
    text: `SOZ 회원가입 인증번호는 ${code} 예요.\n3분 안에 입력해 주세요.\n\n본인이 요청하지 않았다면 이 메일은 무시해 주세요.`,
    html: `<p>SOZ 회원가입 인증번호</p><p style="font-size:28px;font-weight:700;letter-spacing:4px">${code}</p><p>3분 안에 입력해 주세요.</p><p style="color:#888">본인이 요청하지 않았다면 이 메일은 무시해 주세요.</p>`,
  });
  return { sent: true };
}

module.exports = { sendVerificationCode, mailEnabled: !!transporter };
