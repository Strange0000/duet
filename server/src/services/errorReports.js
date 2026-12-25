import express from 'express';
import rateLimit from 'express-rate-limit';

// In-app "Report a problem": description + saved error log + optional
// crash screenshot, sent directly from the app (no copy-paste). Guest-safe
// (a crash may happen before sign-in), strict rate limit + validation.
const IMAGE_RE = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/;

export function validateErrorReport(body) {
  if (!body || typeof body !== 'object') return 'Invalid report.';
  const description = String(body.description || '').trim();
  if (description.length > 2000) return 'Description is too long.';
  const errors = Array.isArray(body.errors) ? body.errors.slice(-30) : [];
  if (!description && !errors.length && !body.screenshot) return 'Write what happened, or attach a screenshot, first.';
  if (body.screenshot != null) {
    if (typeof body.screenshot !== 'string' || !IMAGE_RE.test(body.screenshot)) return 'Screenshot must be a PNG, JPG or WebP image.';
    if (body.screenshot.length > 1_600_000) return 'Screenshot is too large.';
  }
  return null;
}

export function createErrorReports(db) {
  const router = express.Router();
  const limit = rateLimit({
    windowMs: 60 * 60 * 1000, max: 10, standardHeaders: true, legacyHeaders: false,
    message: { error: 'Too many reports. Try again later.' },
  });
  router.post('/', limit, express.json({ limit: '2mb' }), async (req, res) => {
    const problem = validateErrorReport(req.body);
    if (problem) return res.status(400).json({ error: problem });
    const { description = '', version = '', platform = '', page = '', errors = [], screenshot = null } = req.body;
    try {
      const saved = await db.errorReport.create({
        data: {
          description: String(description).trim().slice(0, 2000),
          version: String(version).slice(0, 32),
          platform: String(platform).slice(0, 32),
          page: String(page).slice(0, 200),
          errors: JSON.stringify((Array.isArray(errors) ? errors : []).slice(-30)).slice(0, 60000),
          screenshot,
        },
      });
      return res.status(201).json({ ok: true, id: saved.id });
    } catch {
      return res.status(503).json({ error: 'Reports are temporarily unavailable.' });
    }
  });
  return router;
}
