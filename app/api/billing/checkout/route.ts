import { businessReady, getAccount } from "@/lib/data";
import { authed, baseUrl, fail, json, readBody } from "@/lib/http";
import { planName, type PaidPlan } from "@/lib/plans";
import { hit } from "@/lib/rate";
import { checkoutUrl, stripeEnabled, stripeMessage } from "@/lib/stripe";

/** { plan: "pro" | "business" } -> página de Stripe para pagar o para cambiar de plan. */
export const POST = authed(async (req, user) => {
  if (!stripeEnabled()) return fail("El pago con tarjeta aún no está activado.", 503);
  const plan: PaidPlan = (await readBody(req)).plan === "business" ? "business" : "pro";
  const current = (await getAccount(user.id)).plan;
  if (current === plan) return fail(`Ya tienes ${planName(plan)}.`, 409);
  if (current === "business") return fail("Para bajar a Premium pulsa «Gestionar mi suscripción».", 409);
  if (plan === "business" && !(await businessReady())) return fail("El plan Empresa estará disponible en unos días.", 503);
  if (!(await hit(`checkout:${user.id}`, 20))) return fail("Demasiados intentos por hoy.", 429);
  try {
    return json({ url: await checkoutUrl(user, plan, baseUrl(req)) });
  } catch (e) {
    console.error("[stripe] checkout", e);
    return fail(stripeMessage(e), 502);
  }
});
