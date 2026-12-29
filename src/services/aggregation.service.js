import { collections } from '../config/db.js';

function getLast7DaysBuckets() {
  const days = [];
  const today = new Date();
  for (let i = 6; i >= 0; i--) {
    const d = new Date(today);
    d.setDate(today.getDate() - i);
    const key = d.toISOString().slice(0, 10);
    const label = d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
    days.push({ key, label });
  }
  return days;
}

export async function getAdminOverviewStats() {
  const { users, stores, products, orders, transactions } = collections();
  const sevenDaysAgo = new Date();
  sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 6);
  sevenDaysAgo.setHours(0, 0, 0, 0);

  const [userAgg, storeCount, productCount, orderAgg, revenueAgg, dailyRevenueAgg, categoryAgg] =
    await Promise.all([
      users
        .aggregate([
          {
            $group: {
              _id: { $toLower: { $ifNull: ['$role', 'customer'] } },
              count: { $sum: 1 },
            },
          },
        ])
        .toArray(),
      stores.countDocuments({}),
      products.countDocuments({}),
      orders
        .aggregate([
          {
            $facet: {
              summary: [
                {
                  $group: {
                    _id: null,
                    totalOrders: { $sum: 1 },
                    pendingOrders: {
                      $sum: {
                        $cond: [
                          { $in: ['$orderStatus', ['Pending', 'Confirmed', 'Processing']] },
                          1,
                          0,
                        ],
                      },
                    },
                    deliveredOrders: {
                      $sum: { $cond: [{ $eq: ['$orderStatus', 'Delivered'] }, 1, 0] },
                    },
                    cancelledOrders: {
                      $sum: { $cond: [{ $eq: ['$orderStatus', 'Cancelled'] }, 1, 0] },
                    },
                  },
                },
              ],
              byStatus: [{ $group: { _id: '$orderStatus', count: { $sum: 1 } } }],
            },
          },
        ])
        .toArray(),
      transactions
        .aggregate([
          { $match: { status: 'Paid' } },
          {
            $group: {
              _id: null,
              totalRevenue: { $sum: '$amount' },
              paidCount: { $sum: 1 },
            },
          },
        ])
        .toArray(),
      orders
        .aggregate([
          { $match: { createdAt: { $gte: sevenDaysAgo }, orderStatus: { $ne: 'Cancelled' } } },
          {
            $group: {
              _id: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt' } },
              orders: { $sum: 1 },
              sales: { $sum: '$totalAmount' },
            },
          },
          { $sort: { _id: 1 } },
        ])
        .toArray(),
      products
        .aggregate([
          { $group: { _id: '$category', count: { $sum: 1 } } },
          { $sort: { count: -1 } },
          { $limit: 8 },
        ])
        .toArray(),
    ]);

  let totalCustomers = 0;
  let totalStoreManagers = 0;
  for (const row of userAgg) {
    if (row._id === 'store_manager' || row._id === 'manager') totalStoreManagers += row.count;
    else if (row._id === 'customer' || row._id === 'user') totalCustomers += row.count;
  }

  const summary = orderAgg?.[0]?.summary?.[0] || {
    totalOrders: 0,
    pendingOrders: 0,
    deliveredOrders: 0,
    cancelledOrders: 0,
  };

  const dailyMap = new Map(dailyRevenueAgg.map((d) => [d._id, d]));
  const salesTrend = getLast7DaysBuckets().map(({ key, label }) => ({
    date: label,
    orders: dailyMap.get(key)?.orders || 0,
    sales: Math.round(dailyMap.get(key)?.sales || 0),
  }));

  const statusBreakdown = (orderAgg?.[0]?.byStatus || []).map((s) => ({
    status: s._id || 'Unknown',
    count: s.count,
  }));

  const categoryDistribution = categoryAgg.map((c) => ({
    category: c._id || 'Other',
    count: c.count,
  }));

  return {
    totalCustomers,
    totalStoreManagers,
    totalStores: storeCount,
    totalProducts: productCount,
    totalOrders: summary.totalOrders,
    pendingOrders: summary.pendingOrders,
    deliveredOrders: summary.deliveredOrders,
    cancelledOrders: summary.cancelledOrders,
    totalRevenue: Math.round(revenueAgg?.[0]?.totalRevenue || 0),
    paidTransactions: revenueAgg?.[0]?.paidCount || 0,
    salesTrend,
    statusBreakdown,
    categoryDistribution,
  };
}

export async function getManagerOverviewStats(storeId) {
  const { products, orders } = collections();
  const sevenDaysAgo = new Date();
  sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 6);
  sevenDaysAgo.setHours(0, 0, 0, 0);

  const [productAgg, orderAgg, salesAgg] = await Promise.all([
    products
      .aggregate([
        { $match: { storeId } },
        {
          $group: {
            _id: null,
            totalProducts: { $sum: 1 },
            availableProducts: { $sum: { $cond: [{ $gt: ['$stock', 0] }, 1, 0] } },
            lowStockProducts: {
              $sum: {
                $cond: [{ $and: [{ $gt: ['$stock', 0] }, { $lte: ['$stock', 10] }] }, 1, 0],
              },
            },
            outOfStockProducts: { $sum: { $cond: [{ $eq: ['$stock', 0] }, 1, 0] } },
          },
        },
      ])
      .toArray(),
    orders
      .aggregate([
        { $match: { storeId } },
        {
          $facet: {
            summary: [
              {
                $group: {
                  _id: null,
                  totalOrders: { $sum: 1 },
                  pendingOrders: {
                    $sum: {
                      $cond: [
                        { $in: ['$orderStatus', ['Pending', 'Confirmed', 'Processing']] },
                        1,
                        0,
                      ],
                    },
                  },
                  completedOrders: {
                    $sum: { $cond: [{ $eq: ['$orderStatus', 'Delivered'] }, 1, 0] },
                  },
                  totalSales: {
                    $sum: {
                      $cond: [
                        {
                          $or: [
                            { $eq: ['$paymentStatus', 'Paid'] },
                            { $eq: ['$orderStatus', 'Delivered'] },
                          ],
                        },
                        '$totalAmount',
                        0,
                      ],
                    },
                  },
                },
              },
            ],
            byStatus: [{ $group: { _id: '$orderStatus', count: { $sum: 1 } } }],
          },
        },
      ])
      .toArray(),
    orders
      .aggregate([
        {
          $match: {
            storeId,
            createdAt: { $gte: sevenDaysAgo },
            orderStatus: { $ne: 'Cancelled' },
          },
        },
        {
          $group: {
            _id: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt' } },
            orders: { $sum: 1 },
            sales: { $sum: '$totalAmount' },
          },
        },
      ])
      .toArray(),
  ]);

  const pSummary = productAgg?.[0] || {
    totalProducts: 0,
    availableProducts: 0,
    lowStockProducts: 0,
    outOfStockProducts: 0,
  };
  const oSummary = orderAgg?.[0]?.summary?.[0] || {
    totalOrders: 0,
    pendingOrders: 0,
    completedOrders: 0,
    totalSales: 0,
  };

  const dailyMap = new Map(salesAgg.map((d) => [d._id, d]));
  const salesTrend = getLast7DaysBuckets().map(({ key, label }) => ({
    date: label,
    orders: dailyMap.get(key)?.orders || 0,
    sales: Math.round(dailyMap.get(key)?.sales || 0),
  }));

  const healthyStock = Math.max(
    0,
    pSummary.availableProducts - pSummary.lowStockProducts
  );

  return {
    totalProducts: pSummary.totalProducts,
    availableProducts: pSummary.availableProducts,
    lowStockProducts: pSummary.lowStockProducts,
    outOfStockProducts: pSummary.outOfStockProducts,
    totalOrders: oSummary.totalOrders,
    pendingOrders: oSummary.pendingOrders,
    completedOrders: oSummary.completedOrders,
    totalSales: Math.round(oSummary.totalSales || 0),
    salesTrend,
    stockBreakdown: [
      { name: 'In Stock', value: healthyStock },
      { name: 'Low Stock', value: pSummary.lowStockProducts },
      { name: 'Out of Stock', value: pSummary.outOfStockProducts },
    ],
    statusBreakdown: (orderAgg?.[0]?.byStatus || []).map((s) => ({
      status: s._id || 'Pending',
      count: s.count,
    })),
  };
}

export async function getCustomerOverviewStats(customerId) {
  const { orders } = collections();
  const [agg] = await orders
    .aggregate([
      { $match: { customerId } },
      {
        $facet: {
          summary: [
            {
              $group: {
                _id: null,
                totalOrders: { $sum: 1 },
                pendingOrders: {
                  $sum: {
                    $cond: [
                      {
                        $in: [
                          '$orderStatus',
                          ['Pending', 'Confirmed', 'Processing', 'Ready for Delivery', 'Out for Delivery'],
                        ],
                      },
                      1,
                      0,
                    ],
                  },
                },
                completedOrders: {
                  $sum: { $cond: [{ $eq: ['$orderStatus', 'Delivered'] }, 1, 0] },
                },
                cancelledOrders: {
                  $sum: { $cond: [{ $eq: ['$orderStatus', 'Cancelled'] }, 1, 0] },
                },
                totalSpent: {
                  $sum: {
                    $cond: [{ $ne: ['$orderStatus', 'Cancelled'] }, '$totalAmount', 0],
                  },
                },
              },
            },
          ],
          recentOrders: [{ $sort: { createdAt: -1 } }, { $limit: 5 }],
          byStatus: [{ $group: { _id: '$orderStatus', count: { $sum: 1 } } }],
        },
      },
    ])
    .toArray();

  const summary = agg?.summary?.[0] || {
    totalOrders: 0,
    pendingOrders: 0,
    completedOrders: 0,
    cancelledOrders: 0,
    totalSpent: 0,
  };

  return {
    totalOrders: summary.totalOrders,
    pendingOrders: summary.pendingOrders,
    completedOrders: summary.completedOrders,
    cancelledOrders: summary.cancelledOrders,
    totalSpent: Math.round(summary.totalSpent || 0),
    recentOrders: (agg?.recentOrders || []).map((o) => ({
      ...o,
      _id: String(o._id),
    })),
    statusBreakdown: (agg?.byStatus || []).map((s) => ({
      status: s._id || 'Pending',
      count: s.count,
    })),
  };
}
