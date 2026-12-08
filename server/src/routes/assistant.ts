import { Router } from 'express';
import { z } from 'zod';
import { hasPermission } from '../../../shared/rbac.js';
import { getDb } from '../db/index.js';
import { authenticate } from '../middleware/auth.js';
import { createRateLimiter } from '../middleware/rateLimit.js';
import {
  buildRbacInventorySnapshot,
  generateDeterministicReply,
  tryOptionalLlmRefinement,
} from '../services/assistantEngine.js';

export const assistantRouter = Router();
assistantRouter.use(authenticate);

const chatLimiter = createRateLimiter({
  windowMs: 60_000,
  max: 45,
  keyPrefix: 'assistant-chat',
});

const chatSchema = z.object({
  message: z.string().trim().min(1).max(1000),
  history: z
    .array(
      z.object({
        role: z.enum(['user', 'assistant']),
        content: z.string(),
      }),
    )
    .max(12)
    .optional(),
});

assistantRouter.get('/suggestions', (req, res) => {
  const role = req.user!.role;
  const canSeeFinancials = hasPermission(role, 'reports:financial');
  const canReadPartners = hasPermission(role, 'partners:read');

  const suggestions = [
    'Which items are low on stock or out of stock?',
    'Show warehouse capacities and bin storage',
    'Which products have unassigned barcodes?',
    'What orders, transfers, and adjustments are pending?',
    'Where is SKU-BAR-1001 stored and how many are available?',
    ...(canSeeFinancials
      ? ['What is our total inventory valuation (FIFO / LIFO / WAC) and Class A SKUs?']
      : []),
    ...(canReadPartners ? ['Show supplier lead times and terms'] : []),
  ];

  res.json({ suggestions });
});

assistantRouter.post('/chat', chatLimiter, async (req, res, next) => {
  try {
    const parsed = chatSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Please enter a valid inventory question.' });
      return;
    }

    const db = await getDb();
    const wantsValuationOrOverview =
      /\b(cost|margin|valuation|fifo|lifo|wac|abc|stock value|inventory value|financial|worth|summary|overview)\b/i.test(
        parsed.data.message,
      ) || Boolean(process.env.GEMINI_API_KEY?.trim() || process.env.OPENAI_API_KEY?.trim());

    const snapshot = await buildRbacInventorySnapshot(db, req.user!.role, wantsValuationOrOverview);
    const grounded = generateDeterministicReply(parsed.data.message, snapshot);
    const reply = await tryOptionalLlmRefinement(
      parsed.data.message,
      snapshot,
      grounded,
      parsed.data.history ?? [],
    );

    res.json(reply);
  } catch (err) {
    next(err);
  }
});
