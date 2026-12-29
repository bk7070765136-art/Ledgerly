
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "https://bk7070765136-art.github.io",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const plans: Record<string, { name: string; amount: number }> = {
  essential: { name: "Essential", amount: 99900 },
  growth: { name: "Growth", amount: 200000 },
  professional: { name: "Professional", amount: 500000 },
  enterprise: { name: "Enterprise", amount: 1000000 },
};

function response(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...cors, "Content-Type": "application/json" },
  });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: cors });
  }

  if (req.method !== "POST") {
    return response({ error: "Method not allowed" }, 405);
  }

  try {
    const authHeader = req.headers.get("Authorization") || "";
    if (!authHeader.startsWith("Bearer ")) {
      return response({ error: "Please sign in first" }, 401);
    }

    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY")!;
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const keyId = Deno.env.get("RAZORPAY_KEY_ID")!;
    const keySecret = Deno.env.get("RAZORPAY_KEY_SECRET")!;

    if (!keyId || !keySecret) {
      return response({ error: "Razorpay credentials are missing" }, 500);
    }

    const authClient = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: authHeader } },
      auth: { persistSession: false },
    });

    const { data: { user }, error: authError } =
      await authClient.auth.getUser();

    if (authError || !user) {
      return response({ error: "Invalid login session" }, 401);
    }

    const body = await req.json();
    const planKey = String(body.plan_key || "").toLowerCase();
    const plan = plans[planKey];

    if (!plan) {
      return response({ error: "Invalid subscription plan" }, 400);
    }

    const receipt = "ledgerly_" + crypto.randomUUID();

    const razorpayResponse = await fetch(
      "https://api.razorpay.com/v1/orders",
      {
        method: "POST",
        headers: {
          "Authorization": "Basic " + btoa(keyId + ":" + keySecret),
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          amount: plan.amount,
          currency: "INR",
          receipt,
          notes: {
            user_id: user.id,
            plan_key: planKey,
            billing_interval: "yearly",
          },
        }),
      }
    );

    const order = await razorpayResponse.json();

    if (!razorpayResponse.ok) {
      return response({
        error: order.error?.description || "Razorpay order creation failed",
      }, 500);
    }

    const admin = createClient(supabaseUrl, serviceKey, {
      auth: { persistSession: false },
    });

    const { error: insertError } = await admin
      .from("razorpay_orders")
      .insert({
        user_id: user.id,
        order_id: order.id,
        amount_paise: plan.amount,
        currency: "INR",
        payment_status: "created",
      });

    if (insertError) {
      return response({ error: "Could not save payment order" }, 500);
    }

    return response({
      success: true,
      order_id: order.id,
      amount: order.amount,
      currency: order.currency,
      plan_key: planKey,
      plan_name: plan.name,
      key_id: keyId,
    });

  } catch (error) {
    return response({
      error: error instanceof Error ? error.message : "Order creation failed",
    }, 500);
  }
});
