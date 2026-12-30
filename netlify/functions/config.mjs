export default async () => {
  const config = {
    brand: "Ball Up Top",
    supabaseUrl: process.env.SUPABASE_URL || "",
    supabaseAnonKey: process.env.SUPABASE_ANON_KEY || "",
    stripeEnabled: Boolean(process.env.STRIPE_SECRET_KEY && process.env.STRIPE_PRO_PRICE_ID),
    proPrice: "$9.99/mo",
    plausibleDomain: process.env.PLAUSIBLE_DOMAIN || "",
    gaMeasurementId: process.env.GA_MEASUREMENT_ID || "",
  };
  return new Response(JSON.stringify(config), {
    status: 200,
    headers: { "Content-Type": "application/json", "Cache-Control": "public, max-age=60" },
  });
};
