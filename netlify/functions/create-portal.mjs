import Stripe from "stripe";

export default async (req) => {
  if (req.method !== "POST") {
    return new Response(JSON.stringify({ error: "Method not allowed" }), { status: 405 });
  }
  const secretKey = process.env.STRIPE_SECRET_KEY;
  if (!secretKey) {
    return new Response(JSON.stringify({ error: "Stripe is not configured." }), {
      status: 503,
      headers: { "Content-Type": "application/json" },
    });
  }

  const body = await req.json().catch(() => ({}));
  if (!body.customerId) {
    return new Response(JSON.stringify({ error: "Missing Stripe customerId." }), {
      status: 400,
      headers: { "Content-Type": "application/json" },
    });
  }

  const siteUrl = process.env.SITE_URL || new URL(req.url).origin;
  const stripe = new Stripe(secretKey);
  const session = await stripe.billingPortal.sessions.create({
    customer: body.customerId,
    return_url: siteUrl,
  });

  return new Response(JSON.stringify({ url: session.url }), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
};
