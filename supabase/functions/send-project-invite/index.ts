const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: CORS_HEADERS })
  }

  try {
    const brevoApiKey = Deno.env.get('BREVO_API_KEY')
    if (!brevoApiKey) {
      return new Response(
        JSON.stringify({ error: 'BREVO_API_KEY is not configured on the server.' }),
        { status: 500, headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' } },
      )
    }

    const { toEmail, projectName, inviterName, token, appUrl } = await req.json()
    if (!toEmail || !projectName || !token || !appUrl) {
      return new Response(
        JSON.stringify({ error: 'Missing required fields: toEmail, projectName, token, appUrl.' }),
        { status: 400, headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' } },
      )
    }

    const inviteUrl = `${appUrl}/#/invite?token=${token}`
    const senderLabel = inviterName || 'A teammate'

    const res = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: {
        'api-key': brevoApiKey,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        sender: { name: 'SynKita', email: 'njunwei55@gmail.com' },
        to: [{ email: toEmail }],
        subject: `${senderLabel} invited you to join "${projectName}" on SynKita`,
        htmlContent: `
          <div style="font-family: sans-serif; max-width: 480px; margin: 0 auto; padding: 24px;">
            <h2>You're invited to collaborate on ${projectName}</h2>
            <p>${senderLabel} invited you to join their shared project workspace on <strong>SynKita</strong>.</p>
            <p style="margin: 28px 0;">
              <a href="${inviteUrl}" style="background: #111827; color: #ffffff; padding: 12px 20px; border-radius: 8px; text-decoration: none; font-weight: 600;">
                Accept Invitation
              </a>
            </p>
            <p style="font-size: 13px; color: #6b7280;">Or copy and paste this link into your browser:<br/>${inviteUrl}</p>
          </div>
        `,
      }),
    })

    const data = await res.json()
    if (!res.ok) {
      return new Response(
        JSON.stringify({ error: data.message || JSON.stringify(data) }),
        { status: 502, headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' } },
      )
    }

    return new Response(
      JSON.stringify({ ok: true, id: data.messageId }),
      { status: 200, headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' } },
    )
  } catch (err) {
    return new Response(
      JSON.stringify({ error: err.message }),
      { status: 500, headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' } },
    )
  }
})