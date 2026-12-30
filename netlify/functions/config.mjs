export default async () => {
  const stripeEnabled = Boolean(
    process.env.STRIPE_SECRET_KEY &&
    (process.env.STRIPE_PRO_PRICE_ID || process.env.STRIPE_SHARP_PRICE_ID)
  );
  const config = {
    brand: "Ball Up Top",
    supabaseUrl: process.env.SUPABASE_URL || "",
    supabaseAnonKey: process.env.SUPABASE_ANON_KEY || "",
    stripeEnabled,
    proPrice: "$24/mo",
    pricing: {
      proMonthly: "$24/mo",
      proAnnual: "$149/season",
      sharpMonthly: "$49/mo",
      trialDays: 7,
    },
    affiliates: {
      draftkings: process.env.AFFILIATE_DK_URL || "https://sportsbook.draftkings.com/",
      fanduel: process.env.AFFILIATE_FD_URL || "https://sportsbook.fanduel.com/",
      prizepicks: process.env.AFFILIATE_PP_URL || "https://app.prizepicks.com/",
      underdog: process.env.AFFILIATE_UD_URL || "https://underdogfantasy.com/",
    },
    plausibleDomain: process.env.PLAUSIBLE_DOMAIN || "",
    gaMeasurementId: process.env.GA_MEASUREMENT_ID || "",
  };
  return new Response(JSON.stringify(config), {
    status: 200,
    headers: { "Content-Type": "application/json", "Cache-Control": "public, max-age=60" },
  });
};
