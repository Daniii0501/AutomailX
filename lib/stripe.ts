import "server-only";
import Stripe from "stripe";
import { businessReady } from "./data";
import { eq, isNull, one, update } from "./db";
import { DESISTIMIENTO_DIAS } from "./legal";
import { num, PLANS, planName, priceCents, priceLabel, type PaidPlan, type PlanId } from "./plans";

/**
 * Cobro de Premium y Empresa con Stripe.
 * - Los productos y precios se crean solos la primera vez (se buscan por `lookup_key`; si cambias
 *   el precio en lib/plans.ts, se crea uno nuevo y los clientes antiguos siguen con el suyo).
 * - Al pagar, Stripe avisa a /api/webhooks/stripe y el usuario pasa a su plan; si cancela o deja de
 *   pagar, vuelve a gratis.
 */

export const stripeEnabled = () => !!process.env.STRIPE_SECRET_KEY;
export const stripeTestMode = () => (process.env.STRIPE_SECRET_KEY ?? "").startsWith("sk_test_");

let _stripe: Stripe | null = null;
export function stripe(): Stripe {
  if (!_stripe) {
    // STRIPE_API_URL solo para pruebas en local (simulador): "http://localhost:4005".
    const local = process.env.STRIPE_API_URL ? new URL(process.env.STRIPE_API_URL) : null;
    _stripe = new Stripe(process.env.STRIPE_SECRET_KEY ?? "", {
      maxNetworkRetries: 1,
      timeout: 20_000,
      appInfo: { name: "AutoMailX" },
      ...(local ? { host: local.hostname, port: local.port, protocol: local.protocol.replace(":", "") as "http" | "https" } : {}),
    });
  }
  return _stripe;
}

// El de Premium conserva el nombre que ya tenía en Stripe.
const lookupKey = (plan: PaidPlan) => `automailx_${plan === "pro" ? "premium" : "empresa"}_monthly_${priceCents(plan)}`;
/** Cambia con los precios: así el portal ofrece siempre los vigentes. */
const PORTAL_TAG = `automailx-v2-${priceCents("pro")}-${priceCents("business")}`;

const PRODUCT: Record<PaidPlan, { name: string; description: string }> = {
  pro: { name: "AutoMailX Premium", description: `Hasta ${num(PLANS.pro.subscribers)} suscriptores, ${PLANS.pro.writesPerWeek} newsletters a la semana y tu propio dominio.` },
  business: { name: "AutoMailX Empresa", description: `Suscriptores, newsletters y redactores ilimitados, ${num(PLANS.business.emailsPerMonth)} correos al mes y tu propio dominio.` },
};

/** Precio mensual vigente de un plan (lo crea si no existe). */
async function currentPrice(plan: PaidPlan): Promise<{ id: string; product: string }> {
  const s = stripe();
  const found = await s.prices.list({ lookup_keys: [lookupKey(plan)], active: true, limit: 1 });
  const p = found.data[0];
  if (p) return { id: p.id, product: typeof p.product === "string" ? p.product : p.product.id };
  const product = await s.products.create({ ...PRODUCT[plan], metadata: { app: "automailx", plan } }, { idempotencyKey: `${lookupKey(plan)}-product` });
  const price = await s.prices.create({
    product: product.id,
    currency: "eur",
    unit_amount: priceCents(plan),
    recurring: { interval: "month" },
    tax_behavior: "inclusive",
    lookup_key: lookupKey(plan),
    nickname: `${planName(plan)} mensual`,
    metadata: { app: "automailx", plan },
  }, { idempotencyKey: `${lookupKey(plan)}-price` });
  return { id: price.id, product: product.id };
}

/** Qué plan compra una suscripción. Los precios antiguos de Premium no llevan etiqueta. */
function planOf(sub: Stripe.Subscription): PaidPlan {
  const price = sub.items?.data?.[0]?.price;
  return price?.metadata?.plan === "business" || price?.lookup_key?.startsWith("automailx_empresa_") ? "business" : "pro";
}

type BillingUser = { id: string; email: string; stripe_customer_id: string | null };

async function customerFor(user: { id: string; email: string }): Promise<string> {
  const row = await one<BillingUser>("users", { select: "id,email,stripe_customer_id", id: eq(user.id) });
  if (row?.stripe_customer_id) return row.stripe_customer_id;
  const c = await stripe().customers.create({ email: user.email, metadata: { user_id: user.id } });
  // Si dos peticiones llegan a la vez, nos quedamos con el primero que se guardó.
  const saved = await update<BillingUser>("users", { id: eq(user.id), stripe_customer_id: isNull }, { stripe_customer_id: c.id });
  if (saved.length) return c.id;
  const again = await one<BillingUser>("users", { select: "stripe_customer_id", id: eq(user.id) });
  return again?.stripe_customer_id ?? c.id;
}

/** Página de Stripe para contratar un plan o, si ya paga otro, para confirmar el cambio. */
export async function checkoutUrl(user: { id: string; email: string }, plan: PaidPlan, base: string): Promise<string> {
  const row = await one<{ stripe_subscription_id: string | null; subscription_status: string | null }>("users", { select: "stripe_subscription_id,subscription_status", id: eq(user.id) });
  // Con una suscripción viva no se crea otra: pagaría las dos.
  if (row?.stripe_subscription_id && KEEPS_PRO.has(row.subscription_status ?? "")) return changeUrl(row.stripe_subscription_id, plan, base);

  const [price, customer] = await Promise.all([currentPrice(plan), customerFor(user)]);
  const session = await stripe().checkout.sessions.create({
    mode: "subscription",
    customer,
    client_reference_id: user.id,
    line_items: [{ price: price.id, quantity: 1 }],
    subscription_data: { metadata: { user_id: user.id } },
    allow_promotion_codes: true,
    locale: "es",
    custom_text: {
      submit: {
        message: `Suscripción mensual a AutoMailX ${planName(plan)} de ${priceLabel(plan)} (IVA incluido) que se renueva sola cada mes. Puedes cancelarla cuando quieras desde tu panel. Si eres consumidor, tienes ${DESISTIMIENTO_DIAS} días para desistir y te devolvemos el importe. Al pagar aceptas los Términos: ${base}/terminos`,
      },
    },
    success_url: `${base}/panel/premium?pagado=1`,
    cancel_url: `${base}/panel/premium`,
  });
  if (!session.url) throw new Error("Stripe no ha devuelto la página de pago.");
  return session.url;
}

/** Página de Stripe que enseña la diferencia a pagar y pide confirmar el cambio de plan. */
async function changeUrl(subscriptionId: string, plan: PaidPlan, base: string): Promise<string> {
  const s = stripe();
  // En orden: el portal crea los precios que falten y a la vez se crearían dos veces.
  const configuration = await portalConfigId();
  const [sub, price] = await Promise.all([s.subscriptions.retrieve(subscriptionId), currentPrice(plan)]);
  const back = `${base}/panel/premium`;
  const session = await s.billingPortal.sessions.create({
    customer: typeof sub.customer === "string" ? sub.customer : sub.customer.id,
    configuration,
    locale: "es",
    return_url: back,
    flow_data: {
      type: "subscription_update_confirm",
      subscription_update_confirm: { subscription: sub.id, items: [{ id: sub.items.data[0].id, price: price.id, quantity: 1 }] },
      after_completion: { type: "redirect", redirect: { return_url: `${back}?pagado=1` } },
    },
  });
  return session.url;
}

/** Configuración del portal del cliente (facturas, tarjeta, cambiar de plan, cancelar). La crea si no existe. */
async function portalConfigId(): Promise<string> {
  const s = stripe();
  const ready = await businessReady();
  const tag = ready ? PORTAL_TAG : "automailx-v1";
  const list = await s.billingPortal.configurations.list({ active: true, limit: 20 });
  const mine = list.data.find((c) => c.metadata?.app === tag);
  if (mine) return mine.id;
  const prices = await Promise.all((ready ? (["pro", "business"] as const) : (["pro"] as const)).map(currentPrice));
  const c = await s.billingPortal.configurations.create({
    business_profile: { headline: "Gestiona tu suscripción a AutoMailX" },
    features: {
      invoice_history: { enabled: true },
      payment_method_update: { enabled: true },
      customer_update: { enabled: true, allowed_updates: ["email", "address", "tax_id"] },
      ...(ready
        ? {
            subscription_update: {
              enabled: true,
              default_allowed_updates: ["price" as const],
              // Subir se paga en el momento (solo la diferencia); bajar se aplica al acabar el mes pagado.
              proration_behavior: "always_invoice" as const,
              schedule_at_period_end: { conditions: [{ type: "decreasing_item_amount" as const }] },
              products: prices.map((p) => ({ product: p.product, prices: [p.id] })),
            },
          }
        : {}),
      subscription_cancel: { enabled: true, mode: "at_period_end", cancellation_reason: { enabled: true, options: ["too_expensive", "unused", "missing_features", "other"] } },
    },
    metadata: { app: tag },
  });
  return c.id;
}

/** Portal de Stripe para que el cliente gestione su suscripción. */
export async function portalUrl(userId: string, base: string): Promise<string | null> {
  const row = await one<BillingUser>("users", { select: "stripe_customer_id", id: eq(userId) });
  if (!row?.stripe_customer_id) return null;
  const session = await stripe().billingPortal.sessions.create({
    customer: row.stripe_customer_id,
    configuration: await portalConfigId(),
    return_url: `${base}/panel/premium`,
    locale: "es",
  });
  return session.url;
}

// ---------------- Sincronizar con lo que dice Stripe ----------------

/** Estados en los que se mantiene Premium. past_due: Stripe está reintentando el cobro. */
const KEEPS_PRO = new Set(["active", "trialing", "past_due"]);

/** Guarda en el usuario el estado de su suscripción y le da o quita Premium. */
export async function syncSubscription(sub: Stripe.Subscription): Promise<{ userId: string; plan: PlanId } | null> {
  const customer = typeof sub.customer === "string" ? sub.customer : sub.customer.id;
  let user = sub.metadata?.user_id ? await one<{ id: string }>("users", { select: "id", id: eq(sub.metadata.user_id) }) : null;
  if (!user) user = await one<{ id: string }>("users", { select: "id", stripe_customer_id: eq(customer) });
  if (!user) return null;

  const periodEnd = sub.items?.data?.[0]?.current_period_end;
  const plan: PlanId = KEEPS_PRO.has(sub.status) ? planOf(sub) : "free";
  await update("users", { id: eq(user.id) }, {
    plan,
    stripe_customer_id: customer,
    stripe_subscription_id: sub.id,
    subscription_status: sub.status,
    current_period_end: periodEnd ? new Date(periodEnd * 1000).toISOString() : null,
    cancel_at_period_end: sub.cancel_at_period_end === true || !!sub.cancel_at,
  });
  if (plan !== "free") await update("premium_requests", { user_id: eq(user.id), handled_at: isNull }, { handled_at: new Date().toISOString() });
  return { userId: user.id, plan };
}

export type Billing = {
  status: string | null;
  periodEnd: string | null;
  cancelAtPeriodEnd: boolean;
  hasCustomer: boolean;
};

export async function billingOf(userId: string): Promise<Billing> {
  const r = await one<{ subscription_status: string | null; current_period_end: string | null; cancel_at_period_end: boolean; stripe_customer_id: string | null }>(
    "users",
    { select: "subscription_status,current_period_end,cancel_at_period_end,stripe_customer_id", id: eq(userId) },
  );
  return {
    status: r?.subscription_status ?? null,
    periodEnd: r?.current_period_end ?? null,
    cancelAtPeriodEnd: r?.cancel_at_period_end === true,
    hasCustomer: !!r?.stripe_customer_id,
  };
}

export function stripeMessage(e: unknown): string {
  if (e instanceof Stripe.errors.StripeAuthenticationError) return "La clave de Stripe no es válida.";
  if (e instanceof Stripe.errors.StripePermissionError) return "La clave de Stripe no tiene permiso para esto.";
  if (e instanceof Stripe.errors.StripeConnectionError) return "No se pudo hablar con Stripe. Prueba en un momento.";
  if (e instanceof Stripe.errors.StripeError) return `Stripe: ${e.message}`;
  return "Algo ha fallado con el pago. Prueba otra vez.";
}
