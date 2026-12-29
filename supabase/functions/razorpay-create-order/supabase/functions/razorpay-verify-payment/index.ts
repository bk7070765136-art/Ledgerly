
import { createClient } from "npm:@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function safeCompare(a: string, b: string): boolean {
  if (a.length !== b.length) return false;

  let result = 0;
  for (let i = 0; i < a.length; i++) {
    result |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return result === 0;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  const respond = (data: unknown, status = 200) =>
    new Response(JSON.stringify(data), {
      status,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });

  try {
    if (req.method !== "POST") {
      return respond({ error: "Method not allowed" }, 405);
    }

    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    const razorpayKey = Deno.env.get("RAZORPAY_KEY_ID");
    const razorpaySecret = Deno.env.get("RAZORPAY_KEY_SECRET");

    if (!supabaseUrl || !serviceKey || !razorpayKey || !razorpaySecret) {
      return respond({ error: "Server configuration missing" }, 500);
    }

    const authHeader = req.headers.get("Authorization");
    if (!authHeader?.startsWith("Bearer ")) {
      return respond({ error: "Please log in first" }, 401);
    }

    const supabase = createClient(supabaseUrl, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const token = authHeader.replace("Bearer ", "");
    const { data: authData, error: authError } =
      await supabase.auth.getUser(token);

    if (authError || !authData.user) {
      return respond({ error: "Invalid login session" }, 401);
    }

    const body = await req.json();
    const orderId = body.razorpay_order_id;
    const paymentId = body.razorpay_payment_id;
    const signature = body.razorpay_signature;

    if (
      typeof orderId !== "string" ||
      typeof paymentId !== "string" ||
      typeof signature !== "string"
    ) {
      return respond({ error: "Payment details missing" }, 400);
    }

    const { data: order, error: orderError } = await supabase
      .from("razorpay_orders")
      .select("order_id, user_id, amount_paise, currency, payment_status")
      .eq("order_id", orderId)
      .eq("user_id", authData.user.id)
      .maybeSingle();

    if (orderError || !order) {
      return respond({ error: "Order not found" }, 404);
    }

    if (order.payment_status === "paid") {
      return respond({ success: true, message: "Payment already verified" });
    }

    const encoder = new TextEncoder();
    const cryptoKey = await crypto.subtle.importKey(
      "raw",
      encoder.encode(razorpaySecret),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign"],
    );

    const signatureBytes = await crypto.subtle.sign(
      "HMAC",
      cryptoKey,
      encoder.encode(`${orderId}|${paymentId}`),
    );

    const expectedSignature = Array.from(new Uint8Array(signatureBytes))
      .map((byte) => byte.toString(16).padStart(2, "0"))
      .join("");

    if (!safeCompare(expectedSignature, signature.toLowerCase())) {
      return respond({ error: "Invalid payment signature" }, 400);
    }

    const razorpayResponse = await fetch(
      `https://api.razorpay.com/v1/payments/${encodeURIComponent(paymentId)}`,
      {
        headers: {
          "Authorization":
            "Basic " + btoa(`${razorpayKey}:${razorpaySecret}`),
        },
      },
    );

    const payment = await razorpayResponse.json();

    if (
      !razorpayResponse.ok ||
      payment.status !== "captured" ||
      payment.order_id !== orderId ||
      payment.amount !== order.amount_paise ||
      String(payment.currency).toUpperCase() !==
        String(order.currency).toUpperCase()
    ) {
      return respond({ error: "Payment verification failed" }, 400);
    }

    const { data: activation, error: activationError } =
      await supabase.rpc("razorpay_complete_payment", {
        p_order_id: orderId,
        p_payment_id: paymentId,
        p_amount_paise: payment.amount,
        p_currency: payment.currency,
      });

    if (activationError) {
      console.error("Subscription activation error:", activationError);
      return respond({ error: "Payment verified but subscription activation failed. Contact support." }, 500);
    }

    return respond({
      success: true,
      message: "Payment verified and subscription activated",
      subscription: activation,
    });
  } catch (error) {
    console.error("Verify payment error:", error);
    return respond({ error: "Unexpected server error" }, 500);
  }
});
