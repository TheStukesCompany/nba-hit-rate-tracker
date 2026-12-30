import Stripe from "stripe";

export default async (req) => {
  if (req.method !== "POST") {
    return new Response(JSON.stringify({ error: "Method not allowed" }), { status: 405 });
  }
  const secretKey = process.env.STRIPE_SECRET_KEY;
  const body = await req.json().catch(() => ({}));
  const tier = body.tier || "pro";

  const priceMap = {
    pro: process.env.STRIPE_PRO_PRICE_ID,
    pro_annual: process.env.STRIPE_PRO_ANNUAL_PRICE_ID || process.env.STRIPE_PRO_PRICE_ID,
    sharp: process.env.STRIPE_SHARP_PRICE_ID || process.env.STRIPE_PRO_PRICE_ID,
  };
  const priceId = priceMap[tier] || process.env.STRIPE_PRO_PRICE_ID;

  if (!secretKey || !priceId) {
    return new Response(JSON.stringify({
      error: "Stripe is not configured yet. Set STRIPE_SECRET_KEY and STRIPE_PRO_PRICE_ID / STRIPE_SHARP_PRICE_ID.",
    }), {
      status: 503,
      headers: { "Content-Type": "application/json" },
    });
  }

  const siteUrl = process.env.SITE_URL || new URL(req.url).origin;
  const stripe = new Stripe(secretKey);

  const session = await stripe.checkout.sessions.create({
    mode: "subscription",
    line_items: [{ price: priceId, quantity: 1 }],
    subscription_data: {
      trial_period_days: 7,
      metadata: { tier: tier === "sharp" ? "sharp" : "pro" },
    },
    customer_email: body.email || undefined,
    client_reference_id: body.userId || undefined,
    metadata: {
      userId: body.userId || "",
      tier: tier === "sharp" ? "sharp" : "pro",
    },
    success_url: `${siteUrl}/?checkout=success`,
    cancel_url: `${siteUrl}/?checkout=cancelled`,
  });

  return new Response(JSON.stringify({ url: session.url }), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
};
