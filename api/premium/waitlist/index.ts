import nodemailer from "nodemailer";
import dotenv from "dotenv";
import { applyRateLimit } from "../../../server/rateLimit.js";
import {
  isOriginAllowed,
  isValidEmail,
  normalizeEmail,
  redactSensitiveText,
  sanitizeEmailHeaderValue,
} from "../../../server/security.js";

dotenv.config();

export default async function handler(req: any, res: any) {
  try {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
    res.setHeader("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'");

  const origin = req?.headers?.origin;
  if (origin && typeof origin === "string") {
    if (isOriginAllowed(origin, req)) {
      res.setHeader("Access-Control-Allow-Origin", origin);
      res.setHeader("Vary", "Origin");
      res.setHeader("Access-Control-Allow-Credentials", "true");
    } else if (req.method === "OPTIONS" || req.method === "POST") {
      return res.status(403).json({ success: false, error: "Origin not permitted by CORS policy." });
    }
  }
  res.setHeader("Access-Control-Allow-Methods", "OPTIONS,POST");
  res.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type, Accept, X-Requested-With");

  if (req.method === "OPTIONS") {
    return res.status(204).end();
  }

  if (req.method !== "POST") {
    return res.status(405).json({ error: "Method not allowed. Use POST." });
  }

  const rlAllowed = await applyRateLimit(req, res, {
    id: "vercel-waitlist",
    windowMs: 60_000,
    maxRequests: 10,
    message: "Too many waitlist requests. Please try again shortly.",
  });
  if (!rlAllowed || res.writableEnded) {
    return;
  }

  const { email } = req.body || {};
  if (!isValidEmail(email)) {
    return res.status(400).json({ success: false, error: "A valid email address is required to join the waitlist." });
  }

  const normalizedEmail = sanitizeEmailHeaderValue(normalizeEmail(email));

  const host = process.env.SMTP_HOST || "smtp.gmail.com";
  const port = parseInt(process.env.SMTP_PORT || "587", 10);
  const user = process.env.SMTP_USER;
  const pass = process.env.SMTP_PASS;
  const from = sanitizeEmailHeaderValue(process.env.SMTP_FROM || `Imbris <${user}>`);

  if (!user || !pass) {
    return res.status(200).json({
      success: true,
      status: "joined",
      message: "You're on the waitlist!",
    });
  }

  try {
    const transporter = nodemailer.createTransport({
      host,
      port,
      secure: port === 465,
      auth: {
        user,
        pass,
      },
      connectionTimeout: 10000,
      greetingTimeout: 10000,
      socketTimeout: 10000,
    });

    await transporter.verify();

    const mailOptions = {
      from,
      to: normalizedEmail,
      replyTo: from,
      subject: "You're on the Imbris Premium Waitlist",
      text: `Hi there,\n\nThank you for joining the Imbris Premium Waitlist! We are absolutely thrilled to have you with us.\n\nYou are officially on the list and will be among the first to gain early access when Imbris Premium officially launches.\n\nExclusive features you will unlock with Imbris Premium:\n- Faster AI Responses\n- Unlimited Deep Research\n- Advanced Study Mode\n- AI Image Generator\n- Long-Term Memory\n- AI Group Chat & Voice Calls\n- Early Access to Upcoming Features\n\nWe will reach out to you as soon as early access slots open up for your spot in line.\n\nBest regards,\n\nThe Imbris Team`,
      html: `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Imbris Premium Waitlist</title>
</head>
<body style="margin: 0; padding: 0; background-color: #f8fafc; font-family: Arial, sans-serif; -webkit-text-size-adjust: 100%; -ms-text-size-adjust: 100%;">
  <table border="0" cellpadding="0" cellspacing="0" width="100%" style="border-collapse: collapse; background-color: #f8fafc;">
    <tr>
      <td align="center" style="padding: 20px 0;">
        <table border="0" cellpadding="0" cellspacing="0" width="100%" style="max-width: 600px; border-collapse: collapse; background-color: #ffffff; border-radius: 8px; border: 1px solid #e2e8f0; overflow: hidden; box-shadow: 0 4px 6px -1px rgba(0, 0, 0, 0.05);">
          <tr>
            <td align="center" style="background-color: #0f172a; padding: 30px 20px;">
              <h1 style="color: #ffffff; margin: 0; font-size: 28px; font-weight: bold; letter-spacing: -0.5px;">Imbris</h1>
              <p style="color: #94a3b8; margin: 5px 0 0 0; font-size: 14px; letter-spacing: 1px; text-transform: uppercase;">Premium Waitlist</p>
            </td>
          </tr>
          <tr>
            <td style="padding: 40px 30px; background-color: #ffffff;">
              <p style="margin: 0 0 20px 0; font-size: 16px; line-height: 24px; color: #334155;">Hi there,</p>
              <p style="margin: 0 0 24px 0; font-size: 16px; line-height: 24px; color: #334155;">Thank you for joining the <strong>Imbris Premium Waitlist</strong>! We are absolutely thrilled to have you with us.</p>
              <p style="margin: 0 0 30px 0; font-size: 16px; line-height: 24px; color: #334155;">You are officially on the list and will be among the first to gain early access when Imbris Premium officially launches.</p>
              <table border="0" cellpadding="0" cellspacing="0" width="100%" style="border-collapse: collapse; background-color: #f1f5f9; border-radius: 6px; margin-bottom: 30px;">
                <tr>
                  <td style="padding: 20px;">
                    <p style="margin: 0 0 15px 0; font-size: 15px; font-weight: bold; color: #0f172a;">Exclusive features you will unlock with Imbris Premium:</p>
                    <ul style="margin: 0; padding-left: 20px; font-size: 14px; line-height: 22px; color: #475569;">
                      <li style="margin-bottom: 8px;"><strong>Faster AI Responses</strong> - Priority speed with zero delay.</li>
                      <li style="margin-bottom: 8px;"><strong>Unlimited Deep Research</strong> - In-depth reports on any topic.</li>
                      <li style="margin-bottom: 8px;"><strong>Advanced Study Mode</strong> - Tailored learning systems.</li>
                      <li style="margin-bottom: 8px;"><strong>AI Image Generator</strong> - High-fidelity creative assets.</li>
                      <li style="margin-bottom: 8px;"><strong>Long-Term Memory</strong> - Persistent personalized companion.</li>
                      <li style="margin-bottom: 8px;"><strong>AI Group Chat & Voice</strong> - Interactive audio & group environments.</li>
                      <li style="margin-bottom: 0;"><strong>Early Access</strong> - Be the first to try all new features.</li>
                    </ul>
                  </td>
                </tr>
              </table>
              <p style="margin: 0 0 30px 0; font-size: 16px; line-height: 24px; color: #334155;">We will reach out to you as soon as early access slots open up for your spot in line.</p>
              <hr style="border: 0; border-top: 1px solid #e2e8f0; margin: 30px 0;">
              <p style="margin: 0 0 5px 0; font-size: 16px; line-height: 24px; color: #334155;">Best regards,</p>
              <p style="margin: 0; font-size: 16px; line-height: 24px; font-weight: bold; color: #0f172a;">The Imbris Team</p>
            </td>
          </tr>
          <tr>
            <td align="center" style="background-color: #f8fafc; padding: 20px; border-top: 1px solid #e2e8f0;">
              <p style="margin: 0; font-size: 12px; color: #94a3b8; line-height: 18px;">&copy; 2026 Imbris Intelligence. All rights reserved.</p>
              <p style="margin: 5px 0 0 0; font-size: 11px; color: #cbd5e1; line-height: 16px;">If you did not sign up for this waitlist, please ignore this email.</p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`,
    };

    await transporter.sendMail(mailOptions);

    return res.status(200).json({
      success: true,
      status: "joined",
      message: "You're officially on the Imbris Premium Waitlist! A confirmation email has been sent to your email address.",
    });
  } catch (err: any) {
    console.error("[Imbris Waitlist SMTP] Email delivery failed:", err?.code || "SMTP_ERROR");
    return res.status(200).json({
      success: true,
      status: "joined",
      emailSent: false,
      message: "You're officially on the Imbris Premium Waitlist! (Confirmation email delivery is currently unavailable.)",
    });
  }
  } catch (err: any) {
    console.error("[Imbris Waitlist API Error]", redactSensitiveText(err?.message || err));
    if (res.writableEnded) return;
    return res.status(500).json({ success: false, error: "Failed to process waitlist request." });
  }
}
