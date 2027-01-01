import Link from "next/link";
import { PremiumFaq, PremiumFeatures } from "@/components/PremiumInfo";
import PricingCards from "@/components/PricingCards";
import { requireUser } from "@/lib/auth";
import { businessReady, getAccount } from "@/lib/data";
import { count, eq, inList, isNull, one } from "@/lib/db";
import { getDomain } from "@/lib/domains";
import { fecha } from "@/lib/format-utils";
import { isPaid, limitsFor, num, planName } from "@/lib/plans";
import { emailsThisMonth } from "@/lib/send";
import { billingOf, stripeEnabled } from "@/lib/stripe";
import { usedWeek } from "@/lib/rate";

export const metadata = { title: "Premium · AutoMailX" };

type SP = Promise<{ pagado?: string }>;

export default async function PanelPremiumPage({ searchParams }: { searchParams: SP }) {
  const user = await requireUser();
  const { pagado } = await searchParams;
  const [account, used, request, domain, billing, subs, mails, businessOn] = await Promise.all([
    getAccount(user.id),
    usedWeek(`write-week:${user.id}`),
    one<{ billing: "monthly" | "yearly"; created_at: string }>("premium_requests", { select: "billing,created_at", user_id: eq(user.id), handled_at: isNull }),
    getDomain(user.id),
    billingOf(user.id),
    count("subscribers", { user_id: eq(user.id), status: inList(["pending", "confirmed"]) }),
    emailsThisMonth(user.id),
    businessReady(),
  ]);
  const limits = limitsFor(account.plan);
  const isPro = isPaid(account.plan);
  const usage = [
    { label: "Newsletters esta semana", n: used, max: account.plan === "business" ? Infinity : limits.writesPerWeek, foot: "Se reinicia cada lunes." },
    { label: "Suscriptores", n: subs, max: limits.subscribers, foot: "Confirmados y pendientes." },
    { label: "Correos este mes", n: mails, max: limits.emailsPerMonth, foot: "Se reinicia el día 1." },
  ];

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-3xl font-bold">{isPro ? `Tu plan ${planName(account.plan)} ✨` : "Pásate a Premium"}</h1>
        <p className="mt-1 text-muted">
          {isPro ? "Gracias por apoyar AutoMailX. Esto es lo que tienes:" : "Envía desde tu propio dominio y haz crecer tu lista."}
        </p>
      </div>

      {pagado && (
        <p className="banner banner-ok">
          {isPro ? `¡Listo! Tu plan es ${planName(account.plan)}. Si acabas de cambiarlo y aún ves el anterior, recarga en unos segundos. ✨` : "¡Pago recibido! Estamos activando tu plan; recarga la página en unos segundos."}
        </p>
      )}
      {isPro && billing.status === "past_due" && (
        <p className="banner banner-err">No hemos podido cobrar tu última cuota. Pulsa «Gestionar mi suscripción» y revisa tu tarjeta para no perder tu plan.</p>
      )}
      {isPro && billing.periodEnd && billing.status !== "past_due" && (
        <p className="banner banner-info">
          {billing.cancelAtPeriodEnd
            ? `Has cancelado tu suscripción: sigues con tu plan hasta el ${fecha(billing.periodEnd)}. Puedes reactivarla en «Gestionar mi suscripción».`
            : `Tu suscripción se renueva el ${fecha(billing.periodEnd)}. El importe y las facturas están en «Gestionar mi suscripción».`}
        </p>
      )}

      <section aria-label="Tu uso" className="grid gap-3 sm:grid-cols-2">
        {usage.map((u) => (
          <div key={u.label} className="card p-5">
            <p className="text-sm text-muted">{u.label}</p>
            <p className="mt-1 text-2xl font-bold tabular-nums">{Number.isFinite(u.max) ? `${num(Math.min(u.n, u.max))} de ${num(u.max)}` : num(u.n)}</p>
            {Number.isFinite(u.max) && (
              <span className="mt-2 block h-1.5 overflow-hidden rounded-full bg-[#f1eff8]" aria-hidden>
                <span className="block h-full rounded-full bg-brand" style={{ width: `${Math.min(100, (u.n / u.max) * 100)}%` }} />
              </span>
            )}
            <p className="mt-1 text-xs text-muted">{Number.isFinite(u.max) ? u.foot : "Sin límite."}</p>
          </div>
        ))}
        <div className="card p-5">
          <p className="text-sm text-muted">Dominio de envío</p>
          <p className="mt-1 truncate text-2xl font-bold">{domain && isPro && domain.status === "verified" ? domain.name : isPro ? (domain ? "Pendiente" : "Sin configurar") : "AutoMailX"}</p>
          <p className="mt-1 text-xs text-muted">
            {isPro ? <Link href="/panel/ajustes" className="font-semibold text-brand hover:underline">{domain ? "Ver en Ajustes →" : "Configúralo en Ajustes →"}</Link> : "Con Premium, el tuyo."}
          </p>
        </div>
      </section>

      <PremiumFeatures />

      <section aria-labelledby="planes">
        <h2 id="planes" className="mb-4 text-xl font-bold">Planes</h2>
        <PricingCards context="app" plan={account.plan} checkout={stripeEnabled()} hasCustomer={billing.hasCustomer && !!billing.status} requested={!!request} businessOn={businessOn} />
      </section>

      <section aria-labelledby="faq">
        <h2 id="faq" className="mb-4 text-xl font-bold">Preguntas frecuentes</h2>
        <PremiumFaq />
      </section>
    </div>
  );
}
