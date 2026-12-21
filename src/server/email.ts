export interface PasswordResetEmailParams {
  to: string;
  fullName?: string;
  companyName: string;
  companyCode: string;
  resetCode: string;
  expiresInMinutes?: number;
}

export interface SendEmailResult {
  configured: boolean;
  sent: boolean;
  error?: string;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function isResendConfigured(): boolean {
  return Boolean(process.env.RESEND_API_KEY?.trim());
}

export async function sendPasswordResetEmail(params: PasswordResetEmailParams): Promise<SendEmailResult> {
  const apiKey = process.env.RESEND_API_KEY?.trim();
  if (!apiKey) {
    return { configured: false, sent: false, error: 'RESEND_API_KEY is not configured' };
  }

  const from = process.env.EMAIL_FROM?.trim() || 'CAPT.DTR <onboarding@resend.dev>';
  const expiresInMinutes = params.expiresInMinutes ?? 15;
  const recipientName = params.fullName?.trim() || 'there';

  const safeName = escapeHtml(recipientName);
  const safeCompanyName = escapeHtml(params.companyName);
  const safeCompanyCode = escapeHtml(params.companyCode);
  const safeResetCode = escapeHtml(params.resetCode);

  const subject = `${params.resetCode} is your CAPT.DTR password recovery code`;

  const text = [
    `Hi ${recipientName},`,
    '',
    `We received a request to reset the password for your CAPT.DTR account in ${params.companyName} (${params.companyCode}).`,
    '',
    `Your 6-digit recovery code is: ${params.resetCode}`,
    `This code expires in ${expiresInMinutes} minutes.`,
    '',
    'If you did not request this password reset, you can safely ignore this email.',
  ].join('\n');

  const html = `<!DOCTYPE html>
<html lang="en">
  <body style="margin:0;padding:0;background-color:#f1f5f9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#0f172a;">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="padding:32px 16px;">
      <tr>
        <td align="center">
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:520px;background-color:#ffffff;border:1px solid #e2e8f0;border-radius:16px;overflow:hidden;">
            <tr>
              <td style="background-color:#0B1220;padding:24px 28px;border-bottom:3px solid #10B981;">
                <div style="font-size:12px;font-weight:700;letter-spacing:0.12em;text-transform:uppercase;color:#6EE7B7;">CAPT.DTR</div>
                <div style="font-size:20px;font-weight:700;color:#ffffff;margin-top:4px;">Password Recovery Code</div>
              </td>
            </tr>
            <tr>
              <td style="padding:28px;">
                <p style="margin:0 0 14px;font-size:15px;line-height:1.5;color:#1e293b;">Hi ${safeName},</p>
                <p style="margin:0 0 20px;font-size:14px;line-height:1.6;color:#475569;">
                  We received a request to reset your password for <strong>${safeCompanyName}</strong>
                  (<span style="font-family:monospace;font-weight:600;color:#064E3B;">${safeCompanyCode}</span>).
                  Enter the 6-digit code below in the app to choose a new password:
                </p>
                <div style="background-color:#ECFDF5;border:1px solid #A7F3D0;border-radius:12px;padding:18px;text-align:center;margin:0 0 20px;">
                  <div style="font-size:11px;font-weight:700;letter-spacing:0.1em;text-transform:uppercase;color:#047857;margin-bottom:6px;">Recovery Code</div>
                  <div style="font-family:'Courier New',Courier,monospace;font-size:32px;font-weight:700;letter-spacing:0.25em;color:#064E3B;">${safeResetCode}</div>
                </div>
                <p style="margin:0 0 12px;font-size:13px;line-height:1.5;color:#64748b;">
                  This code expires in <strong>${expiresInMinutes} minutes</strong>.
                </p>
                <p style="margin:0;font-size:13px;line-height:1.5;color:#64748b;">
                  If you did not request a password reset, you can safely ignore this email—your current password will remain unchanged.
                </p>
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;

  try {
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from,
        to: [params.to],
        subject,
        html,
        text,
      }),
      signal: AbortSignal.timeout(10000),
    });

    if (!response.ok) {
      const errBody = await response.text().catch(() => '');
      return {
        configured: true,
        sent: false,
        error: `HTTP ${response.status}${errBody ? `: ${errBody.slice(0, 240)}` : ''}`,
      };
    }

    return { configured: true, sent: true };
  } catch (err) {
    return {
      configured: true,
      sent: false,
      error: err instanceof Error ? err.message : 'Network error sending email',
    };
  }
}
