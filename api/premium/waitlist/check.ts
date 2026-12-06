function getAllowedCorsOrigin(req: any): string | null {
  const origin = req?.headers?.origin;
  if (!origin || typeof origin !== "string") return null;
  const allowed = new Set<string>();
  const addUrlOrigin = (val?: string) => {
    if (!val) return;
    try {
      allowed.add(new URL(val.trim()).origin);
    } catch {
      // ignore
    }
  };
  addUrlOrigin(process.env.APP_URL);
  addUrlOrigin(process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : undefined);
  for (const item of (process.env.ALLOWED_ORIGINS || "").split(",")) {
    addUrlOrigin(item);
  }
  const host = typeof req?.headers?.host === "string" ? req.headers.host.split(",")[0].trim() : "";
  if (host) {
    addUrlOrigin(`https://${host}`);
    addUrlOrigin(`http://${host}`);
  }
  if (process.env.NODE_ENV !== "production") {
    allowed.add("http://localhost:3000");
    allowed.add("http://127.0.0.1:3000");
    allowed.add("http://localhost:5173");
    allowed.add("http://127.0.0.1:5173");
  }
  if (allowed.has(origin)) return origin;
  try {
    if (host && new URL(origin).host.toLowerCase() === host.toLowerCase()) {
      return origin;
    }
  } catch {
    return null;
  }
  return null;
}

export default async function handler(req: any, res: any) {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");

  const origin = req?.headers?.origin;
  const allowedOrigin = getAllowedCorsOrigin(req);
  if (origin) {
    if (allowedOrigin) {
      res.setHeader("Access-Control-Allow-Origin", allowedOrigin);
      res.setHeader("Vary", "Origin");
      res.setHeader("Access-Control-Allow-Credentials", "true");
    } else if (req.method === "OPTIONS") {
      return res.status(403).json({ error: "Origin not permitted by CORS policy." });
    }
  }
  res.setHeader("Access-Control-Allow-Methods", "GET,OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type, Accept, X-Requested-With");

  if (req.method === "OPTIONS") {
    return res.status(204).end();
  }

  if (req.method !== "GET") {
    return res.status(405).json({ error: "Method not allowed. Use GET." });
  }

  return res.status(200).json({
    success: true,
    registered: false,
  });
}
