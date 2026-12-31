import nodemailer from 'npm:nodemailer@6.9.16';

export type MailTemplateType =
  | 'your_turn'
  | 'progress_fyi'
  | 'gp_progress'
  | 'reminder'
  | 'completed'
  | 'superseded'
  | 'voided'
  | 'declined';

export interface EmailSendResult {
  to: string;
  template: MailTemplateType;
  sent: boolean;
  skipped?: boolean;
  error?: string;
}

function escapeHtml(value: string): string {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

function buildEmailHtml(params: {
  heading: string;
  recipientName: string;
  bodyParagraphs: string[];
  progressSummary?: string;
  ctaLabel: string;
  ctaUrl: string;
}): string {
  const paragraphsHtml = params.bodyParagraphs
    .map((p) => `<p style="margin:0 0 14px 0;color:#27272A;font-size:15px;line-height:1.6;">${p}</p>`)
    .join('');

  const progressBox = params.progressSummary
    ? `<div style="margin:18px 0;padding:12px 16px;background:#F1EEE8;border-left:3px solid #C4984F;border-radius:4px;font-size:13px;color:#0E233D;">
         ${escapeHtml(params.progressSummary)}
       </div>`
    : '';

  return `<!DOCTYPE html>
<html>
<body style="margin:0;padding:0;background:#F1EEE8;font-family:'Helvetica Neue',Arial,sans-serif;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="padding:32px 16px;">
    <tr>
      <td align="center">
        <table role="presentation" width="600" cellspacing="0" cellpadding="0" style="max-width:600px;width:100%;background:#FAF8F5;border:1px solid #DDDAD5;border-radius:8px;overflow:hidden;">
          <tr>
            <td style="background:#0E233D;padding:24px 32px;border-bottom:3px solid #C4984F;">
              <div style="color:#C4984F;font-size:11px;letter-spacing:1.6px;text-transform:uppercase;font-weight:700;">Ganetika Capital Partners</div>
              <h1 style="margin:6px 0 0 0;color:#FAF8F5;font-family:Georgia,serif;font-size:22px;font-weight:600;">${escapeHtml(params.heading)}</h1>
            </td>
          </tr>
          <tr>
            <td style="padding:28px 32px;">
              <p style="margin:0 0 14px 0;color:#0E233D;font-size:15px;font-weight:600;">Dear ${escapeHtml(params.recipientName)},</p>
              ${paragraphsHtml}
              ${progressBox}
              <div style="margin:26px 0 10px 0;">
                <a href="${escapeHtml(params.ctaUrl)}" style="display:inline-block;background:#0E233D;color:#FAF8F5;text-decoration:none;padding:12px 24px;border-radius:6px;font-size:14px;font-weight:600;border:1px solid #C4984F;">
                  ${escapeHtml(params.ctaLabel)}
                </a>
              </div>
              <p style="margin:16px 0 0 0;font-size:12px;color:#5B6270;">Or open this link directly:<br><a href="${escapeHtml(params.ctaUrl)}" style="color:#85652B;word-break:break-all;">${escapeHtml(params.ctaUrl)}</a></p>
            </td>
          </tr>
          <tr>
            <td style="padding:18px 32px;background:#F1EEE8;border-top:1px solid #DDDAD5;font-size:12px;color:#5B6270;">
              This notification was sent from the Ganetika Capital Partners Partner Portal. Sign in with your authorized Google account to review or sign.
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

export async function sendSigningEmail(opts: {
  to: string;
  recipientName: string;
  template: MailTemplateType;
  envelopeId: string;
  envelopeTitle: string;
  signingMode: string;
  signedCount: number;
  totalSigners: number;
  signOrder?: number;
  customMessage?: string | null;
  actorName?: string;
  reason?: string;
}): Promise<EmailSendResult> {
  const appUrl = (Deno.env.get('APP_URL') || 'https://ganetikacapital.com').replace(/\/+$/, '');
  const signingUrl = `${appUrl}/portal/sign/?id=${encodeURIComponent(opts.envelopeId)}`;
  const safeTitle = escapeHtml(opts.envelopeTitle);
  const progressText = `Signing Progress: ${opts.signedCount} of ${opts.totalSigners} signed (${opts.signingMode === 'sequential' ? 'In Order' : 'Any Order'}).`;

  let subject = '';
  let heading = '';
  let bodyParagraphs: string[] = [];
  let ctaLabel = 'Open Agreement';

  const noteHtml = opts.customMessage
    ? `<em>"${escapeHtml(opts.customMessage)}"</em>`
    : '';

  switch (opts.template) {
    case 'your_turn':
      subject = `Action Required: Please sign "${opts.envelopeTitle}"`;
      heading = 'Signature Requested';
      bodyParagraphs = [
        `Your signature is requested on <strong>${safeTitle}</strong>.`,
        ...(noteHtml ? [noteHtml] : []),
        'You can review the agreement, see who has already signed, and complete your signature directly in the Partner Portal.',
      ];
      ctaLabel = 'Review & Sign Document';
      break;

    case 'progress_fyi':
      subject = `Agreement Initiated: "${opts.envelopeTitle}" (You are Signer #${opts.signOrder ?? ''})`;
      heading = 'Agreement Signing Progress';
      bodyParagraphs = [
        `A new agreement <strong>${safeTitle}</strong> has been sent for sequential execution. You are designated as <strong>Signer #${opts.signOrder ?? ''}</strong>.`,
        ...(noteHtml ? [noteHtml] : []),
        'We will notify you as soon as it is your turn to sign. In the meantime, you can open the portal at any time to preview the document and track live signing progress.',
      ];
      ctaLabel = 'View Live Progress';
      break;

    case 'gp_progress':
      subject = `Signature Received: ${opts.actorName || 'A signer'} signed "${opts.envelopeTitle}" (${opts.signedCount}/${opts.totalSigners})`;
      heading = 'Signature Progress Update';
      bodyParagraphs = [
        `<strong>${escapeHtml(opts.actorName || 'A signer')}</strong> has completed signing <strong>${safeTitle}</strong>.`,
      ];
      ctaLabel = 'View Signing Status';
      break;

    case 'reminder':
      subject = `Reminder: Your signature is pending on "${opts.envelopeTitle}"`;
      heading = 'Signature Reminder';
      bodyParagraphs = [
        `This is a reminder that your signature is currently awaited on <strong>${safeTitle}</strong>.`,
        'Please open the Partner Portal using the button below to review and execute the document.',
      ];
      ctaLabel = 'Review & Sign Document';
      break;

    case 'completed':
      subject = `Fully Executed: "${opts.envelopeTitle}"`;
      heading = 'Agreement Fully Executed';
      bodyParagraphs = [
        `All ${opts.totalSigners} parties have completed signing <strong>${safeTitle}</strong>.`,
        'The final executed PDF with its Certificate of Completion is now archived and available for download in the Partner Portal.',
      ];
      ctaLabel = 'Download Executed PDF';
      break;

    case 'superseded':
      subject = `Agreement Superseded: "${opts.envelopeTitle}"`;
      heading = 'Agreement Superseded';
      bodyParagraphs = [
        `The previously executed agreement <strong>${safeTitle}</strong> has been formally marked as <strong>Superseded</strong> for archival purposes.`,
        ...(opts.reason ? [`Reference / Reason: ${escapeHtml(opts.reason)}`] : []),
        'The historical executed copy remains available for download in the Partner Portal for your records.',
      ];
      ctaLabel = 'View Archived Copy';
      break;

    case 'voided':
      subject = `Agreement Voided: "${opts.envelopeTitle}"`;
      heading = 'Agreement Voided';
      bodyParagraphs = [
        `The agreement <strong>${safeTitle}</strong> has been voided by the administrator and no longer requires action.`,
        ...(opts.reason ? [`Reason: ${escapeHtml(opts.reason)}`] : []),
      ];
      ctaLabel = 'View in Portal';
      break;

    case 'declined':
      subject = `Agreement Declined: "${opts.envelopeTitle}"`;
      heading = 'Signature Declined';
      bodyParagraphs = [
        `<strong>${escapeHtml(opts.actorName || 'A signer')}</strong> declined to sign <strong>${safeTitle}</strong>.`,
        ...(opts.reason ? [`Reason provided: ${escapeHtml(opts.reason)}`] : []),
      ];
      ctaLabel = 'Inspect Agreement';
      break;
  }

  const html = buildEmailHtml({
    heading,
    recipientName: opts.recipientName || opts.to,
    bodyParagraphs,
    progressSummary: progressText,
    ctaLabel,
    ctaUrl: signingUrl,
  });

  const smtpHost = Deno.env.get('SMTP_HOST');
  const smtpUser = Deno.env.get('SMTP_USER');
  const smtpPass = Deno.env.get('SMTP_PASS');
  const smtpPort = Number(Deno.env.get('SMTP_PORT') || '465');
  const smtpFrom = Deno.env.get('SMTP_FROM') || (smtpUser ? `Ganetika Capital Partners <${smtpUser}>` : 'Ganetika Capital Partners <gp@ganetikacapital.com>');

  if (smtpHost && smtpUser && smtpPass) {
    try {
      const transporter = nodemailer.createTransport({
        host: smtpHost,
        port: smtpPort,
        secure: smtpPort === 465,
        auth: {
          user: smtpUser,
          pass: smtpPass,
        },
      });
      await transporter.sendMail({
        from: smtpFrom,
        to: opts.to,
        subject,
        html,
      });
      return { to: opts.to, template: opts.template, sent: true };
    } catch (err) {
      console.error('SMTP send failed:', err);
      return {
        to: opts.to,
        template: opts.template,
        sent: false,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  const resendApiKey = Deno.env.get('RESEND_API_KEY');
  if (resendApiKey) {
    try {
      const res = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${resendApiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from: smtpFrom,
          to: [opts.to],
          subject,
          html,
        }),
      });
      if (!res.ok) {
        const text = await res.text();
        return { to: opts.to, template: opts.template, sent: false, error: text };
      }
      return { to: opts.to, template: opts.template, sent: true };
    } catch (err) {
      return {
        to: opts.to,
        template: opts.template,
        sent: false,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  return {
    to: opts.to,
    template: opts.template,
    sent: false,
    skipped: true,
    error: 'Email transport not configured (set SMTP_* or RESEND_API_KEY secrets).',
  };
}
