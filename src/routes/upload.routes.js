import { Router } from 'express';
import multer from 'multer';
import { env } from '../config/env.js';
import { verifyToken } from '../middleware/auth.js';
import { createHttpError } from '../utils/helpers.js';

const router = Router();
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (file.mimetype.startsWith('image/')) cb(null, true);
    else cb(createHttpError(400, 'Only image files are allowed.'));
  },
});

router.post('/', verifyToken, upload.single('image'), async (req, res) => {
  if (!req.file) {
    throw createHttpError(400, 'Please select an image file to upload.');
  }

  const base64 = req.file.buffer.toString('base64');

  // Primary: ImgBB when configured and reachable
  if (env.imgbbApiKey && !env.imgbbApiKey.includes('your_imgbb')) {
    try {
      const body = new URLSearchParams();
      body.append('image', base64);

      const response = await fetch(`https://api.imgbb.com/1/upload?key=${env.imgbbApiKey}`, {
        method: 'POST',
        body,
      });

      const payload = await response.json();
      if (response.ok && payload?.data?.url) {
        return res.json({
          url: payload.data.url,
          displayUrl: payload.data.display_url || payload.data.url,
          provider: 'imgbb',
        });
      }
      console.warn('ImgBB upload unavailable, using inline fallback:', payload?.error?.message || response.status);
    } catch (err) {
      console.warn('ImgBB upload error, using inline fallback:', err.message);
    }
  }

  // Fallback: store compact data URL so uploads work seamlessly without external outage
  if (req.file.size > 1.5 * 1024 * 1024) {
    throw createHttpError(
      400,
      'Image is too large for fallback storage (max 1.5 MB). Please use a smaller image or paste an image URL.'
    );
  }

  const dataUrl = `data:${req.file.mimetype};base64,${base64}`;
  res.json({
    url: dataUrl,
    displayUrl: dataUrl,
    provider: 'inline',
  });
});

export default router;
