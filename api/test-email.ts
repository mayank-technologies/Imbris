import crypto from "crypto";
import { createClient } from "@supabase/supabase-js";
import nodemailer from "nodemailer";
import dotenv from "dotenv";
import { applyRateLimit } from "../server/rateLimit.js";
import {
  isOriginAllowed,
  redactSensitiveText,
  sanitizeEmailHeaderValue,
} from "../server/security.js";

dotenv.config();

function timingSafeEqualStr(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function verifyHmacAdminToken(token: string): boolean {
  const secret = (process.env.SESSION_SECRET || "").trim();
  if (secret.length < 16) return false;
  const parts = token.split(".");
  if (parts.length !== 2) return false;
  const [encodedPayload, signature] = parts;
  if (!encodedPayload || !signature) return false;
  try {
    const expected = crypto.createHmac("sha256", secret).update(encodedPayload).digest();
    const actual = Buffer.from(signature, "base64url");
    if (expected.length !== actual.length || !crypto.timingSafeEqual(expected, actual)) {
      return false;
    }
    const parsed = JSON.parse(Buffer.from(encodedPayload, "base64url").toString("utf8"));
    return Boolean(parsed?.typ === "imbris_admin" && typeof parsed?.exp === "number" && Date.now() <= parsed.exp);
  } catch {
    return false;
  }
}

async function isAuthorizedAdmin(req: any): Promise<{ ok: boolean; status: number; error?: string }> {
  const authHeader = req?.headers?.authorization;
  const raw = Array.isArray(authHeader) ? authHeader[0] : authHeader;
  const match = typeof raw === "string" ? raw.match(/^Bearer\s+(.+)$/i) : null;
  const token = match?.[1]?.trim();

  if (!token) {
    return { ok: false, status: 401, error: "Admin authentication required." };
  }

  if (verifyHmacAdminToken(token)) {
    return { ok: true, status: 200 };
  }

  const envPass = (process.env.IMBRIS_ADMIN_PASSCODE || "").trim();
  if (envPass.length >= 6 && timingSafeEqualStr(token, envPass)) {
    return { ok: true, status: 200 };
  }

  const adminEmails = (process.env.IMBRIS_ADMIN_EMAILS || "")
    .split(",")
    .map((e) => e.toLowerCase().trim())
    .filter(Boolean);
  const supaUrl = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
  const supaKey = process.env.VITE_SUPABASE_ANON_KEY || process.env.SUPABASE_ANON_KEY;

  if (adminEmails.length > 0 && supaUrl && supaKey) {
    try {
      const supabase = createClient(supaUrl, supaKey);
      const { data, error } = await supabase.auth.getUser(token);
      const email = data?.user?.email?.toLowerCase().trim();
      if (!error && email && adminEmails.includes(email)) {
        return { ok: true, status: 200 };
      }
    } catch {
      // fall through to 403
    }
  }

  return { ok: false, status: 403, error: "Forbidden: invalid admin credentials." };
}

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
    return res.status(405).json({ success: false, error: "Method not allowed. Use POST." });
  }

  const rlAllowed = await applyRateLimit(req, res, {
    id: "vercel-test-email",
    windowMs: 60_000,
    maxRequests: 10,
    message: "Too many test-email requests. Please try again shortly.",
  });
  if (!rlAllowed || res.writableEnded) {
    return;
  }

  const authCheck = await isAuthorizedAdmin(req);
  if (!authCheck.ok) {
    return res.status(authCheck.status).json({ success: false, error: authCheck.error });
  }

  const host = process.env.SMTP_HOST || "smtp.gmail.com";
  const port = parseInt(process.env.SMTP_PORT || "587", 10);
  const user = process.env.SMTP_USER;
  const pass = process.env.SMTP_PASS;
  const from = sanitizeEmailHeaderValue(process.env.SMTP_FROM || `Imbris <${user}>`);

  if (!user || !pass) {
    return res.status(500).json({
      success: false,
      error: "SMTP credentials are not configured in environment variables.",
    });
  }

  const adminEmails = (process.env.IMBRIS_ADMIN_EMAILS || "")
    .split(",")
    .map((e) => sanitizeEmailHeaderValue(e))
    .filter(Boolean);
  const recipients = adminEmails.length > 0 ? adminEmails : [sanitizeEmailHeaderValue(user)];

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
      to: recipients.join(", "),
      replyTo: from,
      subject: "Imbris SMTP Test",
      text: `Hello! This is a test email from Imbris. SMTP configuration is active.`,
      html: `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Imbris SMTP Test</title>
</head>
<body style="margin: 0; padding: 24px; background-color: #f8fafc; font-family: Arial, sans-serif; color: #334155;">
  <div style="max-width: 560px; margin: 0 auto; background: #ffffff; border: 1px solid #e2e8f0; border-radius: 8px; padding: 24px;">
    <h2 style="margin-top: 0; color: #0f172a;">Imbris SMTP Test</h2>
    <p>This diagnostic test confirmed that transactional email delivery is active.</p>
  </div>
</body>
</html>`,
    };

    const info = await transporter.sendMail(mailOptions);

    return res.status(200).json({
      success: true,
      message: "Test email sent successfully.",
      messageId: info.messageId,
    });
  } catch (err: any) {
    console.error("[Imbris Test Email API] Email send failure:", err?.code || "SMTP_ERROR");
    return res.status(500).json({
      success: false,
      error: "Failed to send test email. Verify SMTP configuration.",
    });
  }
  } catch (err: any) {
    console.error("[Imbris Test Email API Outer Error]", redactSensitiveText(err?.message || err));
    if (res.writableEnded) return;
    return res.status(500).json({ success: false, error: "Failed to process test-email request." });
  }
}
