// server.js
// Performance-based TikTok Shop Partner backend
// - Sellers, creators, products, campaigns, live sessions
// - Performance-based payouts (GMV share)
// - Scoreboard endpoints
// - Error Center (can be disabled/removed)

// ====== SETUP ======
const express = require("express");
const cors = require("cors");

const app = express();
app.use(cors());
app.use(express.json());

// ====== CONFIG ======
const PORT = process.env.PORT || 3000;

// Turn Error Center on/off easily
const ENABLE_ERROR_CENTER = true; // set to false later to disable

// Default revenue share numbers (can tweak later or per-campaign)
const DEFAULT_AGENCY_SHARE_RATE = 0.15; // 15% of GMV
const DEFAULT_CREATOR_COMMISSION_RATE = 0.10; // 10% of GMV to creators

// ====== IN-MEMORY "DB" ======
// Later you can swap this with a real database.
let sellers = [];
let creators = [];
let products = [];
let campaigns = [];
let liveSessions = [];
let contributions = []; // granular performance entries per creator/campaign/product
let errors = []; // Error Center

// ====== HELPERS ======
function id() {
  return Math.random().toString(36).substring(2, 10);
}

function nowISO() {
  return new Date().toISOString();
}

// Performance payout calculation
function calculatePayoutsForCampaign(campaign) {
  const totalGMV = Number(campaign.total_gmv || 0);
  const agencyRate = Number(campaign.agency_share_rate || DEFAULT_AGENCY_SHARE_RATE);
  const creatorRateDefault = Number(
    campaign.creator_commission_rate_default || DEFAULT_CREATOR_COMMISSION_RATE
  );

  const agencyFee = totalGMV * agencyRate;

  // Total creator GMV from contributions
  const campaignContributions = contributions.filter(
    (c) => c.campaign_id === campaign.id
  );
  const creatorsMap = {};

  for (const c of campaignContributions) {
    if (!creatorsMap[c.creator_id]) {
      creatorsMap[c.creator_id] = { gmv: 0, orders: 0, commission_rate: null };
    }
    creatorsMap[c.creator_id].gmv += Number(c.gmv || 0);
    creatorsMap[c.creator_id].orders += Number(c.orders || 0);
  }

  // Calculate creator commissions using default or creator-specific override
  let totalCreatorPayout = 0;
  const creatorBreakdown = Object.entries(creatorsMap).map(([creatorId, data]) => {
    const creator = creators.find((cr) => cr.id === creatorId);
    const rate =
      (creator && creator.default_commission_rate != null)
        ? Number(creator.default_commission_rate)
        : creatorRateDefault;

    const payout = data.gmv * rate;
    totalCreatorPayout += payout;

    return {
      creator_id: creatorId,
      creator_name: creator ? creator.name : "Unknown",
      gmv: data.gmv,
      orders: data.orders,
      commission_rate: rate,
      payout,
    };
  });

  const brandNetGMV = totalGMV - agencyFee - totalCreatorPayout;

  return {
    total_gmv: totalGMV,
    agency_share_rate: agencyRate,
    agency_fee: agencyFee,
    total_creator_payout: totalCreatorPayout,
    brand_net_gmv: brandNetGMV,
    creator_breakdown: creatorBreakdown,
  };
}

// Scoreboard aggregation for one campaign
function buildCampaignScoreboard(campaignId) {
  const campaign = campaigns.find((c) => c.id === campaignId);
  if (!campaign) return null;

  const perf = calculatePayoutsForCampaign(campaign);

  const campaignContributions = contributions.filter(
    (c) => c.campaign_id === campaignId
  );

  const perCreator = {};
  const perProduct = {};
  const perLive = {};

  for (const c of campaignContributions) {
    // creator layer
    if (!perCreator[c.creator_id]) {
      perCreator[c.creator_id] = {
        creator_id: c.creator_id,
        creator_name: creators.find((cr) => cr.id === c.creator_id)?.name || "Unknown",
        gmv: 0,
        orders: 0,
        clicks: 0,
        contribution_count: 0,
      };
    }
    perCreator[c.creator_id].gmv += Number(c.gmv || 0);
    perCreator[c.creator_id].orders += Number(c.orders || 0);
    perCreator[c.creator_id].clicks += Number(c.clicks || 0);
    perCreator[c.creator_id].contribution_count += 1;

    // product layer
    if (c.product_id) {
      if (!perProduct[c.product_id]) {
        perProduct[c.product_id] = {
          product_id: c.product_id,
          product_name:
            products.find((p) => p.id === c.product_id)?.name || "Unknown",
          gmv: 0,
          orders: 0,
        };
      }
      perProduct[c.product_id].gmv += Number(c.gmv || 0);
      perProduct[c.product_id].orders += Number(c.orders || 0);
    }

    // live session layer
    if (c.live_session_id) {
      if (!perLive[c.live_session_id]) {
        const ls = liveSessions.find((l) => l.id === c.live_session_id);
        perLive[c.live_session_id] = {
          live_session_id: c.live_session_id,
          title: ls ? ls.title : "Unknown",
          gmv: 0,
          orders: 0,
        };
      }
      perLive[c.live_session_id].gmv += Number(c.gmv || 0);
      perLive[c.live_session_id].orders += Number(c.orders || 0);
    }
  }

  return {
    campaign,
    payouts: perf,
    by_creator: Object.values(perCreator),
    by_product: Object.values(perProduct),
    by_live: Object.values(perLive),
  };
}

// Error logging
function logError(err, req) {
  if (!ENABLE_ERROR_CENTER) return;

  errors.push({
    id: id(),
    message: err.message || "Unknown error",
    stack: err.stack || "",
    route: req.originalUrl,
    method: req.method,
    time: nowISO(),
  });
}

// Wrapper for safe route handling
function safe(handler) {
  return async (req, res, next) => {
    try {
      await handler(req, res, next);
    } catch (err) {
      logError(err, req);
      next(err);
    }
  };
}

// ====== ROOT ======
app.get("/", (req, res) => {
  res.json({
    status: "ok",
    message: "TikTok Shop Performance Partner API",
    docs: {
      sellers: "/api/sellers",
      creators: "/api/creators",
      products: "/api/products",
      campaigns: "/api/campaigns",
      lives: "/api/lives",
      contributions: "/api/contributions",
      scoreboard_campaign: "/api/scoreboard/campaign/:id",
      scoreboard_overview: "/api/scoreboard/overview",
      errorCenter: ENABLE_ERROR_CENTER ? "/api/admin/errors" : "disabled",
    },
  });
});

// ====== SELLERS ======
app.post(
  "/api/sellers",
  safe((req, res) => {
    const {
      name,
      tiktok_shop_id,
      contact_email,
      contact_name,
      niche, // e.g. "DIY", "Household", etc.
      category,
    } = req.body;

    if (!name) {
      throw new Error("Seller name is required");
    }

    const seller = {
      id: id(),
      name,
      tiktok_shop_id: tiktok_shop_id || null,
      contact_email: contact_email || null,
      contact_name: contact_name || null,
      niche: niche || "household_diy",
      category: category || "Household & DIY",
      created_at: nowISO(),
    };

    sellers.push(seller);
    res.status(201).json(seller);
  })
);

app.get(
  "/api/sellers",
  safe((req, res) => {
    res.json(sellers);
  })
);

// ====== CREATORS (AFFILIATES) ======
app.post(
  "/api/creators",
  safe((req, res) => {
    const { name, tiktok_handle, email, default_commission_rate, niches } = req.body;

    if (!name) {
      throw new Error("Creator name is required");
    }

    const creator = {
      id: id(),
      name,
      tiktok_handle: tiktok_handle || null,
      email: email || null,
      default_commission_rate:
        default_commission_rate != null
          ? Number(default_commission_rate)
          : DEFAULT_CREATOR_COMMISSION_RATE,
      niches: Array.isArray(niches) ? niches : [],
      created_at: nowISO(),
    };

    creators.push(creator);
    res.status(201).json(creator);
  })
);

app.get(
  "/api/creators",
  safe((req, res) => {
    res.json(creators);
  })
);

// ====== PRODUCTS ======
app.post(
  "/api/products",
  safe((req, res) => {
    const {
      seller_id,
      name,
      tiktok_product_id,
      base_cost,
      retail_price,
      category,
    } = req.body;

    if (!seller_id || !name) {
      throw new Error("seller_id and name are required for products");
    }

    const product = {
      id: id(),
      seller_id,
      name,
      tiktok_product_id: tiktok_product_id || null,
      base_cost: Number(base_cost || 0),
      retail_price: Number(retail_price || 0),
      category: category || "Household & DIY",
      created_at: nowISO(),
    };

    products.push(product);
    res.status(201).json(product);
  })
);

app.get(
  "/api/products",
  safe((req, res) => {
    res.json(products);
  })
);

// ====== CAMPAIGNS ======
app.post(
  "/api/campaigns",
  safe((req, res) => {
    const {
      seller_id,
      name,
      objective,
      agency_share_rate,
      creator_commission_rate_default,
      start_date,
      end_date,
      notes,
    } = req.body;

    if (!seller_id || !name) {
      throw new Error("seller_id and name are required for campaigns");
    }

    const campaign = {
      id: id(),
      seller_id,
      name,
      objective: objective || "GMV",
      agency_share_rate:
        agency_share_rate != null
          ? Number(agency_share_rate)
          : DEFAULT_AGENCY_SHARE_RATE,
      creator_commission_rate_default:
        creator_commission_rate_default != null
          ? Number(creator_commission_rate_default)
          : DEFAULT_CREATOR_COMMISSION_RATE,
      start_date: start_date || null,
      end_date: end_date || null,
      total_gmv: 0,
      total_orders: 0,
      total_creators_involved: 0,
      notes: notes || "",
      created_at: nowISO(),
    };

    campaigns.push(campaign);
    res.status(201).json(campaign);
  })
);

app.get(
  "/api/campaigns",
  safe((req, res) => {
    res.json(campaigns);
  })
);

// Update campaign totals (e.g. from TikTok reports)
app.post(
  "/api/campaigns/:id/performance",
  safe((req, res) => {
    const { id } = req.params;
    const { total_gmv, total_orders, total_creators_involved } = req.body;

    const campaign = campaigns.find((c) => c.id === id);
    if (!campaign) {
      return res.status(404).json({ error: "Campaign not found" });
    }

    if (total_gmv !== undefined) campaign.total_gmv = Number(total_gmv);
    if (total_orders !== undefined) campaign.total_orders = Number(total_orders);
    if (total_creators_involved !== undefined)
      campaign.total_creators_involved = Number(total_creators_involved);

    res.json({
      campaign,
      payouts: calculatePayoutsForCampaign(campaign),
    });
  })
);

// Get campaign performance + payouts
app.get(
  "/api/campaigns/:id/performance",
  safe((req, res) => {
    const { id } = req.params;
    const campaign = campaigns.find((c) => c.id === id);

    if (!campaign) {
      return res.status(404).json({ error: "Campaign not found" });
    }

    res.json({
      campaign,
      payouts: calculatePayoutsForCampaign(campaign),
    });
  })
);

// ====== LIVE SESSIONS ======
app.post(
  "/api/lives",
  safe((req, res) => {
    const {
      seller_id,
      creator_id,
      campaign_id,
      title,
      scheduled_for,
      duration_minutes,
      target_gmv,
    } = req.body;

    if (!seller_id || !creator_id || !title) {
      throw new Error(
        "seller_id, creator_id, and title are required for LIVE sessions"
      );
    }

    const live = {
      id: id(),
      seller_id,
      creator_id,
      campaign_id: campaign_id || null,
      title,
      scheduled_for: scheduled_for || null,
      duration_minutes: Number(duration_minutes || 0),
      target_gmv: Number(target_gmv || 0),
      actual_gmv: 0,
      actual_orders: 0,
      created_at: nowISO(),
    };

    liveSessions.push(live);
    res.status(201).json(live);
  })
);

app.get(
  "/api/lives",
  safe((req, res) => {
    res.json(liveSessions);
  })
);

// Update LIVE performance
app.post(
  "/api/lives/:id/performance",
  safe((req, res) => {
    const { id } = req.params;
    const { actual_gmv, actual_orders } = req.body;

    const live = liveSessions.find((l) => l.id === id);
    if (!live) {
      return res.status(404).json({ error: "LIVE session not found" });
    }

    if (actual_gmv !== undefined) live.actual_gmv = Number(actual_gmv);
    if (actual_orders !== undefined) live.actual_orders = Number(actual_orders);

    res.json(live);
  })
);

// ====== CONTRIBUTIONS (per creator/product/live performance entries) ======
app.post(
  "/api/contributions",
  safe((req, res) => {
    const {
      campaign_id,
      creator_id,
      product_id,
      live_session_id,
      gmv,
      orders,
      clicks,
      source_note,
    } = req.body;

    if (!campaign_id || !creator_id) {
      throw new Error("campaign_id and creator_id are required for contributions");
    }

    const contribution = {
      id: id(),
      campaign_id,
      creator_id,
      product_id: product_id || null,
      live_session_id: live_session_id || null,
      gmv: Number(gmv || 0),
      orders: Number(orders || 0),
      clicks: Number(clicks || 0),
      source_note: source_note || "",
      created_at: nowISO(),
    };

    contributions.push(contribution);
    res.status(201).json(contribution);
  })
);

app.get(
  "/api/contributions",
  safe((req, res) => {
    res.json(contributions);
  })
);

// ====== SCOREBOARD ENDPOINTS ======

// Overview: scoreboard across all campaigns (high level)
app.get(
  "/api/scoreboard/overview",
  safe((req, res) => {
    const overview = campaigns.map((c) => {
      const payouts = calculatePayoutsForCampaign(c);
      return {
        campaign_id: c.id,
        campaign_name: c.name,
        seller_id: c.seller_id,
        total_gmv: payouts.total_gmv,
        agency_fee: payouts.agency_fee,
        total_creator_payout: payouts.total_creator_payout,
        brand_net_gmv: payouts.brand_net_gmv,
      };
    });

    res.json(overview);
  })
);

// Detailed scoreboard for a single campaign
app.get(
  "/api/scoreboard/campaign/:id",
  safe((req, res) => {
    const { id } = req.params;
    const scoreboard = buildCampaignScoreboard(id);

    if (!scoreboard) {
      return res.status(404).json({ error: "Campaign not found" });
    }

    res.json(scoreboard);
  })
);

// ====== ERROR CENTER (ADMIN) ======
if (ENABLE_ERROR_CENTER) {
  app.get(
    "/api/admin/errors",
    safe((req, res) => {
      res.json({
        count: errors.length,
        errors,
      });
    })
  );

  app.delete(
    "/api/admin/errors/:id",
    safe((req, res) => {
      const { id } = req.params;
      errors = errors.filter((e) => e.id !== id);
      res.json({ success: true });
    })
  );

  app.delete(
    "/api/admin/errors",
    safe((req, res) => {
      errors = [];
      res.json({ success: true });
    })
  );
}

// ====== GLOBAL ERROR HANDLER ======
app.use((err, req, res, next) => {
  console.error("API ERROR:", err.message);
  res.status(500).json({
    error: "Internal server error",
    message: ENABLE_ERROR_CENTER ? err.message : "Something went wrong",
  });
});

// ====== START SERVER ======
app.listen(PORT, () => {
  console.log(`Performance Partner API running on port ${PORT}`);
});
