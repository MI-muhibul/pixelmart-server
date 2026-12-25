import { Router } from "express";
import { getCollections } from "../../config/db.js";
import { verifyAdmin, verifySeller, verifyToken } from "../../middlewares/auth.js";

export const statsRouter = Router();

statsRouter.get("/buyer", verifyToken, async (req, res, next) => {
  try {
    const { orders, reviews } = getCollections();
    const buyerId = req.user!.id;

    const [orderAgg, totalReviews, recentPurchases, recentDownloads] = await Promise.all([
      orders
        .aggregate([
          { $match: { buyerId, paymentStatus: "paid" } },
          {
            $group: {
              _id: null,
              totalPurchases: { $sum: 1 },
              totalAmountSpent: { $sum: "$totalAmount" },
              downloadableProducts: { $sum: { $size: { $ifNull: ["$items", []] } } },
            },
          },
        ])
        .toArray(),
      reviews.countDocuments({ buyerId }),
      orders
        .find({ buyerId, paymentStatus: "paid" })
        .sort({ createdAt: -1 })
        .limit(5)
        .toArray(),
      orders
        .find({ buyerId, paymentStatus: "paid", lastDownloadedAt: { $ne: null } })
        .sort({ lastDownloadedAt: -1 })
        .limit(5)
        .toArray(),
    ]);

    const summary = orderAgg[0] ?? {
      totalPurchases: 0,
      totalAmountSpent: 0,
      downloadableProducts: 0,
    };

    res.json({
      success: true,
      data: {
        totalPurchases: summary.totalPurchases,
        totalAmountSpent: Number((summary.totalAmountSpent ?? 0).toFixed(2)),
        downloadableProducts: summary.downloadableProducts,
        totalReviews,
        recentPurchases,
        recentDownloads,
      },
    });
  } catch (error) {
    next(error);
  }
});

statsRouter.get("/seller", verifyToken, verifySeller, async (req, res, next) => {
  try {
    const { products, orders } = getCollections();
    const sellerId = req.user!.id;

    const [productAgg, salesFacet, bestSellingProducts] = await Promise.all([
      products
        .aggregate([
          { $match: { sellerId } },
          {
            $group: {
              _id: null,
              totalProducts: { $sum: 1 },
              approvedProducts: {
                $sum: { $cond: [{ $eq: ["$status", "approved"] }, 1, 0] },
              },
              pendingProducts: {
                $sum: { $cond: [{ $eq: ["$status", "pending"] }, 1, 0] },
              },
              rejectedProducts: {
                $sum: { $cond: [{ $eq: ["$status", "rejected"] }, 1, 0] },
              },
              avgRating: {
                $avg: {
                  $cond: [{ $gt: ["$reviewCount", 0] }, "$averageRating", null],
                },
              },
            },
          },
        ])
        .toArray(),
      orders
        .aggregate([
          { $match: { paymentStatus: "paid" } },
          { $unwind: "$items" },
          { $match: { "items.sellerId": sellerId } },
          {
            $facet: {
              totals: [
                {
                  $group: {
                    _id: null,
                    totalSales: { $sum: 1 },
                    grossSales: { $sum: "$items.unitPrice" },
                    platformCommission: { $sum: "$items.commission" },
                    netEarnings: { $sum: "$items.netEarnings" },
                  },
                },
              ],
              monthly: [
                {
                  $group: {
                    _id: { $dateToString: { format: "%Y-%m", date: "$createdAt" } },
                    sales: { $sum: 1 },
                    gross: { $sum: "$items.unitPrice" },
                    net: { $sum: "$items.netEarnings" },
                  },
                },
                { $sort: { _id: 1 } },
                {
                  $project: {
                    _id: 0,
                    month: "$_id",
                    sales: 1,
                    gross: { $round: ["$gross", 2] },
                    net: { $round: ["$net", 2] },
                  },
                },
              ],
            },
          },
        ])
        .toArray(),
      products
        .find({ sellerId }, { projection: { storageKey: 0 } })
        .sort({ totalSales: -1, createdAt: -1 })
        .limit(5)
        .toArray(),
    ]);

    const pStats = productAgg[0] ?? {
      totalProducts: 0,
      approvedProducts: 0,
      pendingProducts: 0,
      rejectedProducts: 0,
      avgRating: 0,
    };

    const totals = salesFacet[0]?.totals?.[0] ?? {
      totalSales: 0,
      grossSales: 0,
      platformCommission: 0,
      netEarnings: 0,
    };

    res.json({
      success: true,
      data: {
        totalProducts: pStats.totalProducts,
        approvedProducts: pStats.approvedProducts,
        pendingProducts: pStats.pendingProducts,
        rejectedProducts: pStats.rejectedProducts,
        averageRating: Number((pStats.avgRating ?? 0).toFixed(2)),
        totalSales: totals.totalSales,
        grossSales: Number((totals.grossSales ?? 0).toFixed(2)),
        platformCommission: Number((totals.platformCommission ?? 0).toFixed(2)),
        netEarnings: Number((totals.netEarnings ?? 0).toFixed(2)),
        monthlyStats: salesFacet[0]?.monthly ?? [],
        bestSellingProducts,
      },
    });
  } catch (error) {
    next(error);
  }
});

statsRouter.get("/admin", verifyToken, verifyAdmin, async (_req, res, next) => {
  try {
    const { user, products, orders } = getCollections();

    const [userFacet, productFacet, orderFacet] = await Promise.all([
      user
        .aggregate([
          {
            $facet: {
              counts: [
                {
                  $group: {
                    _id: null,
                    totalUsers: { $sum: 1 },
                    totalSellers: {
                      $sum: { $cond: [{ $eq: ["$role", "seller"] }, 1, 0] },
                    },
                    totalBuyers: {
                      $sum: { $cond: [{ $eq: ["$role", "buyer"] }, 1, 0] },
                    },
                  },
                },
              ],
              registrations: [
                { $match: { createdAt: { $type: "date" } } },
                {
                  $group: {
                    _id: { $dateToString: { format: "%Y-%m", date: "$createdAt" } },
                    users: { $sum: 1 },
                  },
                },
                { $sort: { _id: 1 } },
                { $project: { _id: 0, month: "$_id", users: 1 } },
              ],
            },
          },
        ])
        .toArray(),
      products
        .aggregate([
          {
            $facet: {
              counts: [
                {
                  $group: {
                    _id: null,
                    totalProducts: { $sum: 1 },
                    pendingApprovals: {
                      $sum: { $cond: [{ $eq: ["$status", "pending"] }, 1, 0] },
                    },
                  },
                },
              ],
              categories: [
                { $group: { _id: "$category", count: { $sum: 1 } } },
                { $sort: { count: -1 } },
                { $project: { _id: 0, category: "$_id", count: 1 } },
              ],
            },
          },
        ])
        .toArray(),
      orders
        .aggregate([
          {
            $facet: {
              totals: [
                {
                  $group: {
                    _id: null,
                    totalOrders: { $sum: 1 },
                    verifiedGrossRevenue: {
                      $sum: {
                        $cond: [{ $eq: ["$paymentStatus", "paid"] }, "$totalAmount", 0],
                      },
                    },
                  },
                },
              ],
              monthly: [
                { $match: { paymentStatus: "paid" } },
                {
                  $group: {
                    _id: { $dateToString: { format: "%Y-%m", date: "$createdAt" } },
                    orders: { $sum: 1 },
                    revenue: { $sum: "$totalAmount" },
                  },
                },
                { $sort: { _id: 1 } },
                {
                  $project: {
                    _id: 0,
                    month: "$_id",
                    orders: 1,
                    revenue: { $round: ["$revenue", 2] },
                  },
                },
              ],
            },
          },
        ])
        .toArray(),
    ]);

    const uCounts = userFacet[0]?.counts?.[0] ?? {
      totalUsers: 0,
      totalSellers: 0,
      totalBuyers: 0,
    };
    const pCounts = productFacet[0]?.counts?.[0] ?? {
      totalProducts: 0,
      pendingApprovals: 0,
    };
    const oCounts = orderFacet[0]?.totals?.[0] ?? {
      totalOrders: 0,
      verifiedGrossRevenue: 0,
    };

    res.json({
      success: true,
      data: {
        totalUsers: uCounts.totalUsers,
        totalSellers: uCounts.totalSellers,
        totalBuyers: uCounts.totalBuyers,
        totalProducts: pCounts.totalProducts,
        pendingApprovals: pCounts.pendingApprovals,
        totalOrders: oCounts.totalOrders,
        verifiedGrossRevenue: Number((oCounts.verifiedGrossRevenue ?? 0).toFixed(2)),
        monthlyRevenue: orderFacet[0]?.monthly ?? [],
        userRegistrations: userFacet[0]?.registrations ?? [],
        categoryDistribution: productFacet[0]?.categories ?? [],
      },
    });
  } catch (error) {
    next(error);
  }
});
