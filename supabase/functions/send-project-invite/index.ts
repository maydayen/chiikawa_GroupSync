// Edge Function: sends the "Accept Invitation" email for a project invite
// via Resend. Invoked from the frontend with supabase.functions.invoke.
//
// Body: { toEmail, projectName, inviterName, token, appUrl }
// Returns the Resend API result so the frontend can surface delivery errors
// (e.g. Resend's unverified-domain recipient restriction) in a toast.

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
    const resendApiKey = Deno.env.get('RESEND_API_KEY')
    if (!resendApiKey) {
      return new Response(
        JSON.stringify({ error: 'RESEND_API_KEY is not configured on the server.' }),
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

    const acceptUrl = `${appUrl}/#/invite?token=${token}`
    const inviter = inviterName || 'A teammate'
    const html = `
      <div style="font-family:Arial,Helvetica,sans-serif;max-width:520px;margin:0 auto;padding:32px 24px;color:#1f2937;">
        <h1 style="font-size:20px;color:#25316d;margin:0 0 12px;">You've been invited to a project</h1>
        <p style="font-size:14px;line-height:1.6;margin:0 0 8px;">
          ${inviter} invited you to join <strong>${projectName}</strong> on Synkita.
        </p>
        <p style="font-size:14px;line-height:1.6;margin:0 0 24px;">
          Accept the invitation to open the shared workspace with tasks, meetings, and budget — no setup needed.
        </p>
        <a href="${acceptUrl}"
           style="display:inline-block;background:#25316d;color:#ffffff;text-decoration:none;font-size:14px;font-weight:600;padding:12px 24px;border-radius:8px;">
          Accept Invitation
        </a>
        <p style="font-size:12px;color:#6b7280;line-height:1.6;margin:24px 0 0;">
          This link is personal to <strong>${toEmail}</strong>. Sign in with that email to accept.
          If the button doesn't work, paste this URL into your browser:<br>
          <a href="${acceptUrl}" style="color:#4338ca;word-break:break-all;">${acceptUrl}</a>
        </p>
      </div>`

    const resendRes = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${resendApiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: 'Synkita <onboarding@resend.dev>',
        to: [toEmail],
        subject: `${inviter} invited you to ${projectName}`,
        html,
      }),
    })

    const payload = await resendRes.json().catch(() => ({}))
    if (!resendRes.ok) {
      // Surface Resend errors verbatim (422 = recipient outside a verified domain).
      return new Response(
        JSON.stringify({
          error: payload?.message || `Resend returned ${resendRes.status}.`,
          statusCode: resendRes.status,
        }),
        { status: 502, headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' } },
      )
    }

    return new Response(JSON.stringify({ ok: true, id: payload.id }), {
      headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
    })
  } catch (err) {
    return new Response(
      JSON.stringify({ error: err?.message || 'Unexpected error sending the invite email.' }),
      { status: 500, headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' } },
    )
  }
})
