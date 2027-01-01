/**
 * Planes de AutoMailX. Todo lo que es decisión de negocio (límites, precios, ventajas) está aquí:
 * cámbialo en este archivo y se actualiza en toda la web.
 */

export type PlanId = "free" | "pro" | "business";
export type PaidPlan = Exclude<PlanId, "free">;

export type Limits = {
  /** Newsletters que puede escribir a la semana. */
  writesPerWeek: number;
  writers: number;
  subscribers: number;
  /** Correos de newsletter al mes: es lo que de verdad nos cuesta dinero. */
  emailsPerMonth: number;
  sendsPerDay: number;
  revisionsPerDay: number;
  testsPerDay: number;
};

export const PLANS: Record<PlanId, Limits & { name: string }> = {
  free: { name: "Gratis", writesPerWeek: 2, writers: 2, subscribers: 200, emailsPerMonth: 2_000, sendsPerDay: 3, revisionsPerDay: 40, testsPerDay: 15 },
  pro: { name: "Premium", writesPerWeek: 10, writers: 5, subscribers: 2_000, emailsPerMonth: 10_000, sendsPerDay: 5, revisionsPerDay: 80, testsPerDay: 20 },
  // Escribir es "ilimitado" con un tope de uso razonable (150 a la semana) para proteger el gasto de IA.
  business: { name: "Empresa", writesPerWeek: 150, writers: Infinity, subscribers: Infinity, emailsPerMonth: 50_000, sendsPerDay: 20, revisionsPerDay: 200, testsPerDay: 40 },
};

export const limitsFor = (plan: PlanId): Limits => PLANS[plan];
export const planName = (plan: PlanId) => PLANS[plan].name;
export const isPlan = (x: unknown): x is PlanId => x === "free" || x === "pro" || x === "business";
export const isPaid = (plan: PlanId): plan is PaidPlan => plan !== "free";
/** El plan siguiente, para ofrecerlo cuando se llega a un límite. */
export const nextPlan = (plan: PlanId): PaidPlan | null => (plan === "free" ? "pro" : plan === "pro" ? "business" : null);
/** "2.000" (con punto de millar también en cuatro cifras). */
export const num = (n: number) => n.toLocaleString("es-ES", { useGrouping: "always" } as unknown as Intl.NumberFormatOptions);

/** Euros al mes, IVA incluido. Al cambiarlos, la web crea sola el precio nuevo en Stripe. */
export const PRICES: Record<PaidPlan, number> = { pro: 19.7, business: 59.7 };
/** En céntimos, para Stripe. */
export const priceCents = (plan: PaidPlan) => Math.round(PRICES[plan] * 100);
/** "19,70 €" */
export const priceLabel = (plan: PaidPlan = "pro") =>
  `${PRICES[plan].toLocaleString("es-ES", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`;

const { free, pro, business } = PLANS;

/** Lo que se ve en las tarjetas de precios. */
export const PLAN_LISTS: Record<PlanId, string[]> = {
  free: [
    `${free.writesPerWeek} newsletters a la semana`,
    `Hasta ${num(free.subscribers)} suscriptores`,
    `${free.writers} redactores con personalidad`,
    "Temas programados y métricas",
    "Envío desde el dominio de AutoMailX",
  ],
  pro: [
    `${pro.writesPerWeek} newsletters a la semana`,
    `Hasta ${num(pro.subscribers)} suscriptores`,
    `${pro.writers} redactores con personalidad`,
    "Tu propio dominio: hola@tunegocio.com",
    `${num(pro.emailsPerMonth)} correos al mes`,
  ],
  business: [
    "Newsletters ilimitadas",
    "Suscriptores ilimitados",
    "Redactores ilimitados",
    "Tu propio dominio: hola@tunegocio.com",
    `${num(business.emailsPerMonth)} correos al mes`,
  ],
};

export const PREMIUM_FEATURES = [
  { icon: "✉️", title: "Tu propio dominio", text: "Tus newsletters salen desde hola@tunegocio.com: más confianza y tu marca en cada correo." },
  { icon: "👥", title: "Una lista que crece", text: `Hasta ${num(pro.subscribers)} suscriptores con Premium y sin límite con Empresa. En el plan gratis son ${num(free.subscribers)}.` },
  { icon: "✍️", title: "Más newsletters y redactores", text: `${pro.writesPerWeek} newsletters a la semana y ${pro.writers} redactores con Premium. Con Empresa, los que quieras.` },
] as const;
