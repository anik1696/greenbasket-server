import { Router } from 'express';
import { authorizeRoles, requireAssignedStore, verifyToken } from '../middleware/auth.js';
import {
  getAdminOverviewStats,
  getCustomerOverviewStats,
  getManagerOverviewStats,
} from '../services/aggregation.service.js';

const router = Router();

router.get('/admin/overview', verifyToken, authorizeRoles('admin'), async (_req, res) => {
  const stats = await getAdminOverviewStats();
  res.json(stats);
});

router.get('/manager/overview', verifyToken, requireAssignedStore, async (req, res) => {
  const stats = await getManagerOverviewStats(req.user.storeId);
  res.json(stats);
});

router.get('/customer/overview', verifyToken, async (req, res) => {
  const stats = await getCustomerOverviewStats(req.user.id);
  res.json(stats);
});

export default router;
