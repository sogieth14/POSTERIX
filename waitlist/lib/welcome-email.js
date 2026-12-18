// The welcome email every new waitlist signup receives.
// Edit the copy here. SITE_URL must be the public site address so the logo loads.

function welcomeEmail({ siteUrl, replyTo }) {
  const logo = `${siteUrl}/assets/icon-512.png`;
  const subject = "You’re on the Posterix waitlist";

  const text = [
    "You're on the Posterix waitlist.",
    "",
    "Posterix is one workspace for social media managers, agencies, clippers and cold outreach: find clients, win them, run their content and prove it worked.",
    "",
    "Early access opens in waves. We'll email you when your spot is ready, plus the odd build update along the way.",
    "",
    "One favour: hit reply and tell us what you manage today (how many clients or accounts, and which platforms). It shapes who gets in first.",
    "",
    "The Posterix team",
    siteUrl,
    "",
    "Posterix from Subaru Labs. Privacy: " + siteUrl + "/privacy",
    `Don't want these emails? Reply with "unsubscribe"${replyTo ? ` or write to ${replyTo}` : ""} and we'll remove you.`,
  ].join("\n");

  const html = `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="dark light"><title>${subject}</title></head>
<body style="margin:0;padding:0;background:#1b1a19;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#1b1a19;">
<tr><td align="center" style="padding:40px 16px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#262422;border:1px solid #3a3733;border-radius:20px;">
<tr><td style="padding:36px 36px 8px;">
<img src="${logo}" width="52" height="52" alt="Posterix" style="display:block;border-radius:12px;">
</td></tr>
<tr><td style="padding:20px 36px 0;font-family:'Plus Jakarta Sans',Helvetica,Arial,sans-serif;color:#f2eaf0;">
<h1 style="margin:0;font-size:28px;line-height:1.15;font-weight:800;letter-spacing:-0.5px;">You’re on the list.</h1>
<p style="margin:16px 0 0;font-size:16px;line-height:1.6;color:#cbbfcc;">Posterix is one workspace for social media managers, agencies, clippers and cold outreach. Find clients, win them, run their content and prove it worked.</p>
<p style="margin:14px 0 0;font-size:16px;line-height:1.6;color:#cbbfcc;">Early access opens in waves. We’ll email you when your spot is ready, plus the odd build update along the way.</p>
<p style="margin:22px 0 0;padding:16px 18px;border-radius:12px;background:#1f1426;font-size:15px;line-height:1.55;color:#f2eaf0;">One favour: hit reply and tell us what you manage today (how many clients or accounts, and which platforms). It shapes who gets in first.</p>
<p style="margin:26px 0 0;font-size:15px;color:#cbbfcc;">The Posterix team</p>
</td></tr>
<tr><td style="padding:28px 36px 32px;font-family:Helvetica,Arial,sans-serif;">
<a href="${siteUrl}" style="display:inline-block;padding:12px 20px;border-radius:999px;background:#a3154f;color:#ffffff;font-size:14px;font-weight:700;text-decoration:none;">Visit posterix</a>
</td></tr>
</table>
<p style="max-width:520px;margin:18px auto 0;font-family:Helvetica,Arial,sans-serif;font-size:12px;line-height:1.5;color:#76697b;">You’re getting this because you joined the Posterix waitlist. Don’t want these emails? Reply with “unsubscribe” and we’ll remove you.<br>Posterix from Subaru Labs · <a href="${siteUrl}/privacy" style="color:inherit;">Privacy</a></p>
</td></tr></table>
</body></html>`;

  return { subject, html, text };
}

module.exports = { welcomeEmail };
