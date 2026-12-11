// Aviso por e-mail. Só envia depois de a organização configurar um destes dois caminhos na Cloudflare; sem isso, não envia nada.
//  A) Gmail da organização, através de um pequeno Google Apps Script (envia como esse Gmail, para qualquer destinatário):
//       MAIL_WEBHOOK_URL     endereço do script publicado como «aplicação Web»
//       MAIL_WEBHOOK_SECRET  palavra secreta, igual à que está escrita no script (segredo)
//  B) Resend (https://resend.com), que exige um domínio verificado para enviar a terceiros:
//       RESEND_API_KEY (segredo) e MAIL_FROM
//  MAIL_TO  destinatário (por omissão, a driver do shuttle)
export function makeMail(env, ctx) {
  if (!env.MAIL_WEBHOOK_URL && !env.RESEND_API_KEY) return null;
  const to = (env.MAIL_TO || 'cindi_neves@hotmail.com').split(',').map((x) => x.trim()).filter(Boolean);
  const post = (subject, text) => (env.MAIL_WEBHOOK_URL
    ? fetch(env.MAIL_WEBHOOK_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ secret: env.MAIL_WEBHOOK_SECRET || '', to: to.join(','), subject, text }),
    })
    : fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: env.MAIL_FROM || 'MLO Shuttle <onboarding@resend.dev>', to, subject, text }),
    }));
  return (subject, text) => {
    ctx.waitUntil(post(subject, text)
      .then(async (r) => { if (!r.ok) console.error('email não enviado', r.status, (await r.text()).slice(0, 300)); })
      .catch((e) => console.error('email não enviado', String(e))));
  };
}
