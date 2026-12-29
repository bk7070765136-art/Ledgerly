
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "https://bk7070765136-art.github.io",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { ...cors, "Content-Type": "application/json" },
  });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: cors });
  }

  if (req.method !== "POST") {
    return json({ error: "Method not allowed" }, 405);
  }

  try {
    const authHeader = req.headers.get("Authorization") || "";
    if (!authHeader.startsWith("Bearer ")) {
      return json({ error: "Please sign in first" }, 401);
    }

    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY")!;
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const keyId = Deno.env.get("RAZORPAY_KEY_ID");
    const keySecret = Deno.env.get("RAZORPAY_KEY_SECRET");

    if (!keyId || !keySecret) {
      return json({ error: "Razorpay credentials missing" }, 500);
    }

    const authClient = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: authHeader } },
      auth: { persistSession: false },
    });

    const { data: { user }, error: authError } =
      await authClient.auth.getUser();

    if (authError || !user) {
      return json({ error: "Invalid login session" }, 401);
    }

    const body = await req.json();
    const planKey = String(body.plan_key || "");

    if (!["essential", "growth", "professional", "enterprise"].includes(planKey)) {
      return json({ error: "Invalid plan" }, 400);
    }

    const admin = createClient(supabaseUrl, serviceKey, {
      auth: { persistSession: false },
    });

    const { data: plan, error: planError } = await admin
      .from("ledgerly_plan_catalog")
      .select("plan_key, plan_name, amount, currency, billing_interval, duration_months, is_active")
      .eq("plan_key", planKey)
      .eq("is_active", true)
      .single();

    if (planError || !plan ||
        plan.billing_interval !== "yearly" ||
        plan.duration_months !== 12) {
      return json({ error: "Annual plan unavailable" }, 400);
    }

    const amountPaise = Math.round(Number(plan.amount) * 100);

    if (!Number.isSafeInteger(amountPaise) || amountPaise < 100) {
      return json({ error: "Invalid payment amount" }, 400);
    }

    const receipt = ("ldg_" + crypto.randomUUID().replaceAll("-", "")).slice(0, 40);

    const response = await fetch(
      "https://api.razorpay.com/v1/orders",
      {
        method: "POST",
        headers: {
          "Authorization": "Basic " + btoa(keyId + ":" + keySecret),
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          amount: amountPaise,
          currency: plan.currency || "INR",
          receipt,
        }),
      }
    );

    const gatewayOrder = await response.json();

    if (!response.ok || !gatewayOrder.id) {
      return json({
        error: gatewayOrder.error?.description || "Razorpay order failed",
      }, 502);
    }

    const { error: saveError } = await admin
      .from("razorpay_orders")
      .insert({
        user_id: user.id,
        order_id: gatewayOrder.id,
        plan_key: plan.plan_key,
        amount: plan.amount,
        amount_paise: amountPaise,
        currency: plan.currency || "INR",
        payment_status: "created",
      });

    if (saveError) {
      return json({ error: "Could not save payment order" }, 500);
    }

    return json({
      order_id: gatewayOrder.id,
      amount: gatewayOrder.amount,
      currency: gatewayOrder.currency,
      key_id: keyId,
      plan_name: plan.plan_name,
    });

  } catch (error) {
    return json({
      error: error instanceof Error ? error.message : "Server error",
    }, 500);
  }
});
