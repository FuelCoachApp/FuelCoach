// 메일 보내기
//   1) BREVO_API_KEY + MAIL_FROM 이 있으면 Brevo HTTPS API (Render 무료 서버에서도 포트 차단 없이 전송)
//   2) 없고 SMTP 설정이 있으면 nodemailer SMTP (로컬 Gmail 앱 비밀번호 테스트용)
//   3) 둘 다 없으면 서버 터미널에 인증번호만 출력 (개발용)
const nodemailer = require('nodemailer');
const config = require('../config');

const BREVO_ENDPOINT = 'https://api.brevo.com/v3/smtp/email';

function parseSender(raw, defaultName) {
  const trimmed = String(raw || '').trim();
  const match = trimmed.match(/^(.*?)\s*<([^>]+)>$/);
  if (match) {
    return { name: match[1].trim() || defaultName, email: match[2].trim() };
  }
  return { name: defaultName, email: trimmed };
}

const brevoSender = config.brevo.apiKey && config.brevo.from
  ? parseSender(config.brevo.from, config.brevo.senderName)
  : null;
const useBrevo = Boolean(config.brevo.apiKey && brevoSender && brevoSender.email);

const { host, port, user, pass, from } = config.smtp;
const transporter = !useBrevo && host && user && pass
  ? nodemailer.createTransport({ host, port, secure: port === 465, auth: { user, pass } })
  : null;

const mailMode = useBrevo ? 'brevo' : transporter ? 'smtp' : 'dev';

const PURPOSE_LABEL = { signup: '회원가입', 'find-id': '아이디 찾기', 'reset-pw': '비밀번호 찾기' };

async function sendViaBrevo({ to, subject, text, html }) {
  const res = await fetch(BREVO_ENDPOINT, {
    method: 'POST',
    headers: {
      'api-key': config.brevo.apiKey,
      'content-type': 'application/json',
      accept: 'application/json',
    },
    body: JSON.stringify({
      sender: brevoSender,
      to: [{ email: to }],
      subject,
      textContent: text,
      htmlContent: html,
    }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    throw new Error(`Brevo 메일 전송 실패 (HTTP ${res.status}): ${detail.slice(0, 200)}`);
  }
}

async function sendVerificationCode(email, code, purpose = 'signup') {
  const label = PURPOSE_LABEL[purpose] || '이메일';
  const subject = `[SOZ] ${label} 인증번호`;
  const text = `SOZ ${label} 인증번호는 ${code} 예요.\n3분 안에 입력해 주세요.\n\n본인이 요청하지 않았다면 이 메일은 무시해 주세요.`;
  const html = `<p>SOZ ${label} 인증번호</p><p style="font-size:28px;font-weight:700;letter-spacing:4px">${code}</p><p>3분 안에 입력해 주세요.</p><p style="color:#888">본인이 요청하지 않았다면 이 메일은 무시해 주세요.</p>`;

  if (useBrevo) {
    await sendViaBrevo({ to: email, subject, text, html });
    return { sent: true, mode: 'brevo' };
  }
  if (transporter) {
    await transporter.sendMail({
      from: from.includes('<') ? from : `${config.brevo.senderName} <${from}>`,
      to: email,
      subject,
      text,
      html,
    });
    return { sent: true, mode: 'smtp' };
  }

  console.log(`[메일·개발용] ${email} 의 ${label} 인증번호: ${code}  (BREVO_API_KEY / SMTP 설정이 없어서 메일 대신 여기에 보여 줘요)`);
  return { sent: false, mode: 'dev' };
}

function describeMailer() {
  if (mailMode === 'brevo') return `Brevo HTTPS API (${brevoSender.email})`;
  if (mailMode === 'smtp') return `SMTP (${host}:${port})`;
  return '개발 모드 (메일 대신 서버 터미널에 인증번호 출력)';
}

module.exports = { sendVerificationCode, mailEnabled: useBrevo || !!transporter, mailMode, describeMailer };
