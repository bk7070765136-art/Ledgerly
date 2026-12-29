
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

  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  try {
    const authHeader = req.headers.get("Authorization") || "";
    if (!authHeader.startsWith("Bearer ")) {
      return json({ error: "Please sign in first" }, 401);
    }

    const url = Deno.env.get("SUPABASE_URL")!;
    const anon = Deno.env.get("SUPABASE_ANON_KEY")!;
    const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const secret = Deno.env.get("RAZORPAY_KEY_SECRET");

    if (!secret) return json({ error: "Razorpay secret missing" }, 500);

    const auth = createClient(url, anon, {
      global: { headers: { Authorization: authHeader } },
      auth: { persistSession: false },
    });

    const { data: { user }, error: authError } = await auth.auth.getUser();
    if (authError || !user) return json({ error: "Invalid session" }, 401);

    const {
      razorpay_order_id,
      razorpay_payment_id,
      razorpay_signature,
    } = await req.json();

    if (!razorpay_order_id || !razorpay_payment_id || !razorpay_signature) {
      return json({ error: "Missing payment details" }, 400);
    }

    const admin = createClient(url, service, {
      auth: { persistSession: false },
    });

    const { data: order, error: orderError } = await admin
      .from("razorpay_orders")
      .select("*")
      .eq("order_id", razorpay_order_id)
      .eq("user_id", user.id)
      .single();

    if (orderError || !order) {
      return json({ error: "Payment order not found" }, 404);
    }

    if (order.payment_status === "paid") {
      return json({ success: true, message: "Payment already verified" });
    }

    const encoder = new TextEncoder();
    const key = await crypto.subtle.importKey(
      "raw",
      encoder.encode(secret),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign"]
    );

    const signatureBytes = await crypto.subtle.sign(
      "HMAC",
      key,
      encoder.encode(razorpay_order_id + "|" + razorpay_payment_id)
    );

    const expected = Array.from(new Uint8Array(signatureBytes))
      .map(b => b.toString(16).padStart(2, "0"))
      .join("");

    if (expected.length !== razorpay_signature.length ||
        !crypto.subtle.timingSafeEqual) {
      // Use constant-time comparison below.
    }

    const expectedBytes = encoder.encode(expected);
    const receivedBytes = encoder.encode(String(razorpay_signature).toLowerCase());

    if (expectedBytes.length !== receivedBytes.length) {
      return json({ error: "Invalid payment signature" }, 400);
    }

    let diff = 0;
    for (let i = 0; i < expectedBytes.length; i++) {
      diff |= expectedBytes[i] ^ receivedBytes[i];
    }

    if (diff !== 0) return json({ error: "Invalid payment signature" }, 400);

    const paymentResponse = await fetch(
      "https://api.razorpay.com/v1/payments/" + encodeURIComponent(razorpay_payment_id),
      {
        headers: {
          "Authorization": "Basic " + btoa(
            Deno.env.get("RAZORPAY_KEY_ID") + ":" + secret
          ),
        },
      }
    );

    const payment = await paymentResponse.json();

    if (!paymentResponse.ok ||
        payment.order_id !== razorpay_order_id ||
        payment.status !== "captured" ||
        payment.amount !== order.amount_paise ||
        payment.currency !== order.currency) {
      return json({ error: "Payment is not captured or amount does not match" }, 400);
    }

    const { error: updateError } = await admin
      .from("razorpay_orders")
      .update({
        payment_status: "paid",
        payment_id: razorpay_payment_id,
        payment_signature: razorpay_signature,
        paid_at: new Date().toISOString(),
      })
      .eq("id", order.id)
      .eq("payment_status", "created");

    if (updateError) return json({ error: "Could not update payment record" }, 500);

    return json({ success: true, message: "Payment verified successfully" });

  } catch (error) {
    return json({
      error: error instanceof Error ? error.message : "Verification failed",
    }, 500);
  }
});
