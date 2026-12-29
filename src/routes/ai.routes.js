import { Router } from 'express';
import { askGroceryAssistant } from '../services/gemini.service.js';
import { createHttpError } from '../utils/helpers.js';

const router = Router();

router.post('/assistant', async (req, res) => {
  const { message, history } = req.body || {};
  if (!message || !String(message).trim()) {
    throw createHttpError(400, 'Please enter a grocery question.');
  }

  const result = await askGroceryAssistant({
    message: String(message).trim(),
    history,
  });

  res.json(result);
});

export default router;
