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
  if (!env.imgbbApiKey || env.imgbbApiKey.includes('your_imgbb')) {
    throw createHttpError(
      503,
      'Image upload service is not configured yet. Please add IMGBB_API_KEY on the server or paste an image URL.'
    );
  }

  const base64 = req.file.buffer.toString('base64');
  const body = new URLSearchParams();
  body.append('image', base64);

  const response = await fetch(`https://api.imgbb.com/1/upload?key=${env.imgbbApiKey}`, {
    method: 'POST',
    body,
  });

  const payload = await response.json();
  if (!response.ok || !payload?.data?.url) {
    throw createHttpError(502, payload?.error?.message || 'Failed to upload image to ImgBB.');
  }

  res.json({
    url: payload.data.url,
    displayUrl: payload.data.display_url || payload.data.url,
  });
});

export default router;
