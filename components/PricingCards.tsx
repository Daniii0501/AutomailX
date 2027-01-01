"use client";

import Link from "next/link";
import { useState } from "react";
import { api } from "@/lib/client";
import { isPaid, PLAN_LISTS, planName, priceLabel, type PaidPlan, type PlanId } from "@/lib/plans";

type Props = {
  /** public: portada y /premium. app: dentro del panel. */
  context: "public" | "app";
  plan?: PlanId;
  /** Pago con tarjeta activado (Stripe). Si no, se solicita el plan y lo activa el administrador. */
  checkout?: boolean;
  /** Tiene suscripción con tarjeta (puede abrir el portal de Stripe). */
  hasCustomer?: boolean;
  requested?: boolean;
  /** La base de datos ya admite Empresa. */
  businessOn?: boolean;
};

const PITCH: Record<PlanId, string> = {
  free: "Para empezar y probar.",
  pro: "Para negocios que envían en serio.",
  business: "Para empresas con listas grandes.",
};
const ORDER: PlanId[] = ["free", "pro", "business"];

function Check({ strong }: { strong?: boolean }) {
  return (
    <svg viewBox="0 0 20 20" width="18" height="18" aria-hidden className={`mt-0.5 shrink-0 ${strong ? "text-brand" : "text-muted"}`}>
      <path d="M5 10.5l3 3 7-7" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export default function PricingCards({ context, plan = "free", checkout = false, hasCustomer = false, requested = false, businessOn = true }: Props) {
  const [sent, setSent] = useState(requested);
  const [busy, setBusy] = useState<PaidPlan | "">("");
  const [error, setError] = useState<{ plan: PaidPlan; text: string } | null>(null);

  async function go(card: PaidPlan, path: string) {
    setBusy(card);
    setError(null);
    try {
      const r = await api<{ url?: string }>(path, { body: { plan: card } });
      if (r.url) {
        window.location.href = r.url;
        return; // seguimos "ocupados" mientras se abre Stripe
      }
      setSent(true);
    } catch (e) {
      setError({ plan: card, text: (e as Error).message });
    }
    setBusy("");
  }

  function cta(card: PlanId): React.ReactNode {
    const main = card === "pro" ? "btn-primary" : "btn-soft";
    if (context === "public") return <Link href="/login" className={`btn ${main} w-full`}>{card === "free" ? "Empezar gratis" : `Empezar con ${planName(card)}`}</Link>;
    if (card === plan && !(isPaid(card) && hasCustomer)) return <p className="rounded-full bg-[#f4f2ef] py-3 text-center font-semibold text-muted">Tu plan actual</p>;
    if (card === "free") return null;
    if (card === plan || ORDER.indexOf(card) < ORDER.indexOf(plan)) {
      // Facturas, tarjeta, bajar de plan y cancelar: todo en el portal de Stripe.
      if (!hasCustomer) return null;
      return (
        <button className="btn btn-soft w-full" onClick={() => go(card, "/api/billing/portal")} disabled={!!busy}>
          {busy === card ? "Abriendo…" : card === plan ? "Gestionar mi suscripción" : `Cambiar a ${planName(card)}`}
        </button>
      );
    }
    if (card === "business" && !businessOn) return <p className="rounded-full bg-[#f4f2ef] py-3 text-center font-semibold text-muted">Disponible muy pronto</p>;
    if (checkout)
      return (
        <button className={`btn ${plan === "pro" ? "btn-primary" : main} w-full`} onClick={() => go(card, "/api/billing/checkout")} disabled={!!busy}>
          {busy === card ? "Abriendo el pago seguro…" : hasCustomer && isPaid(plan) ? `Cambiar a ${planName(card)}` : `Contratar ${planName(card)}`}
        </button>
      );
    if (sent) return <p className="banner banner-ok text-sm">¡Recibido! Te escribiremos a tu correo para activarlo.</p>;
    return (
      <button className={`btn ${main} w-full`} onClick={() => go(card, "/api/premium/request")} disabled={!!busy}>
        {busy === card ? "Enviando…" : `Quiero ${planName(card)}`}
      </button>
    );
  }

  return (
    <div className={`grid gap-4 ${context === "public" ? "md:grid-cols-3" : "lg:grid-cols-3"}`}>
      {ORDER.map((card) => (
        <div key={card} className={`card relative flex flex-col p-6 ${card === "pro" ? "ring-2 ring-brand" : ""}`}>
          <div className="flex min-h-7 items-center justify-between gap-2">
            <p className="text-lg font-bold">{planName(card)}</p>
            {card === "pro" && plan === "free" && <span className="pill bg-brand text-white">Recomendado</span>}
          </div>
          <p className="mt-1 text-sm text-muted">{PITCH[card]}</p>
          <p className="mt-4 whitespace-nowrap">
            <span className="text-3xl font-bold">{isPaid(card) ? priceLabel(card) : "0 €"}</span>
            {isPaid(card) && <span className="text-muted"> / mes</span>}
          </p>
          <p className="text-xs text-muted">{isPaid(card) ? "IVA incluido. Cancela cuando quieras." : "Sin tarjeta."}</p>
          <ul className="mt-5 flex-1 space-y-2.5 text-sm">
            {PLAN_LISTS[card].map((f) => <li key={f} className="flex min-w-0 gap-2"><Check strong={isPaid(card)} /><span className="min-w-0 break-words">{f}</span></li>)}
          </ul>
          <div className="mt-6 space-y-2">
            {cta(card)}
            {error?.plan === card && <p role="alert" className="banner banner-err text-sm">{error.text}</p>}
          </div>
        </div>
      ))}
      {context === "app" && checkout && <p className="text-center text-xs text-muted lg:col-span-3">🔒 Pago seguro con Stripe. No guardamos tu tarjeta. «Ilimitado» está sujeto a un <Link href="/terminos" className="underline">uso razonable</Link>.</p>}
      {context === "public" && <p className="text-center text-xs text-muted md:col-span-3">«Ilimitado» está sujeto a un <Link href="/terminos" className="underline">uso razonable</Link>.</p>}
    </div>
  );
}
