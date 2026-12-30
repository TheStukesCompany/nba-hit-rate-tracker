import Stripe from "stripe";
import { createClient } from "@supabase/supabase-js";
import { reportError } from "./lib/telemetry.mjs";

async function recordKpiEvent(sb, eventName, userId, properties = {}) {
  try {
    const tbl = sb.from("kpi_events");
    if (tbl && typeof tbl.insert === "function") {
      await tbl.insert({
        event_name: eventName,
        user_id: userId || null,
        properties,
      });
    }
  } catch {
    // Never fail webhook processing due to KPI logging
  }
}

export async function processStripeEvent(event, sb) {
  const now = new Date().toISOString();

  if (event.type === "checkout.session.completed") {
    const session = event.data.object;
    const userId = session.client_reference_id || session.metadata?.userId;
    const plan = session.metadata?.tier === "sharp" ? "sharp" : "pro";
    if (userId) {
      const { error } = await sb.from("profiles").update({
        plan,
        stripe_customer_id: session.customer,
        stripe_subscription_id: session.subscription,
        subscription_status: "active",
        updated_at: now,
      }).eq("id", userId);
      if (error) return { ok: false, error };
    }
    await recordKpiEvent(sb, "trial_started", userId, {
      source: "stripe_webhook",
      plan,
      customer: session.customer || null,
    });
  } else if (event.type === "customer.subscription.updated" || event.type === "customer.subscription.deleted") {
    const sub = event.data.object;
    const active = sub.status === "active" || sub.status === "trialing";
    const { error } = await sb.from("profiles").update({
      plan: active ? "pro" : "free",
      subscription_status: sub.status,
      updated_at: now,
    }).eq("stripe_subscription_id", sub.id);
    if (error) return { ok: false, error };
    if (event.type === "customer.subscription.deleted" || sub.status === "canceled") {
      await recordKpiEvent(sb, "subscription_canceled", null, {
        subscription: sub.id,
        status: sub.status,
      });
    }
  } else if (event.type === "invoice.payment_failed") {
    const inv = event.data.object;
    if (inv.customer) {
      const { error } = await sb.from("profiles").update({
        subscription_status: "past_due",
        updated_at: now,
      }).eq("stripe_customer_id", inv.customer);
      if (error) return { ok: false, error };
    }
  } else if (event.type === "invoice.payment_succeeded") {
    const inv = event.data.object;
    if (inv.customer && inv.subscription) {
      const { error } = await sb.from("profiles").update({
        plan: "pro",
        subscription_status: "active",
        updated_at: now,
      }).eq("stripe_customer_id", inv.customer);
      if (error) return { ok: false, error };
      await recordKpiEvent(sb, "payment_succeeded", null, {
        customer: inv.customer,
        subscription: inv.subscription,
      });
    }
  }

  return { ok: true };
}

export default async (req) => {
  if (req.method !== "POST") {
    return new Response("Method not allowed", { status: 405 });
  }
  const secretKey = process.env.STRIPE_SECRET_KEY;
  const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET;
  const supabaseUrl = process.env.SUPABASE_URL;
  const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!secretKey || !webhookSecret || !supabaseUrl || !supabaseServiceKey) {
    return new Response("Webhook not configured", { status: 503 });
  }

  const sig = req.headers.get("stripe-signature");
  const rawBody = await req.text();
  const stripe = new Stripe(secretKey);

  let event;
  try {
    event = stripe.webhooks.constructEvent(rawBody, sig, webhookSecret);
  } catch (err) {
    await reportError("stripe-webhook:signature", err);
    return new Response(`Webhook signature error: ${err.message}`, { status: 400 });
  }

  try {
    const sb = createClient(supabaseUrl, supabaseServiceKey);
    const result = await processStripeEvent(event, sb);
    if (!result.ok) {
      await reportError("stripe-webhook:db_update", result.error, { eventType: event.type, eventId: event.id });
      return new Response(JSON.stringify({ error: "Database update failed" }), {
        status: 500,
        headers: { "Content-Type": "application/json" },
      });
    }
    return new Response(JSON.stringify({ received: true }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  } catch (err) {
    await reportError("stripe-webhook:unhandled", err, { eventType: event?.type });
    return new Response(JSON.stringify({ error: "Internal webhook error" }), {
      status: 500,
      headers: { "Content-Type": "application/json" },
    });
  }
};
