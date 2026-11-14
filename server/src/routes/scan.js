import { Router } from "express";
import { validateUrl } from "../middleware/validateUrl.js";
import { browserScan } from "../scanner/browserScan.js";
import { groupEntries } from "../analysis/categorize.js";
import { redactHeaders, redactUrl } from "../analysis/redact.js";

const router = Router();

router.post("/scan", validateUrl, async (request, response, next) => {
  try {
    const raw = await browserScan(request.targetUrl);
    const entries = raw.map((entry) => ({
      ...entry,
      url: redactUrl(entry.url),
      headers: redactHeaders(entry.headers),
    }));
    response.json({
      url: redactUrl(request.targetUrl.href),
      scannedAt: new Date().toISOString(),
      total: entries.length,
      groups: groupEntries(entries),
    });
  } catch (err) {
    next(err);
  }
});

export default router;
