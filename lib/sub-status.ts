/** Estados de un suscriptor (los usan el servidor y la pantalla de Audiencia). */
export const SUB_STATUSES = ["confirmed", "pending", "unsubscribed", "bounced"] as const;
export type SubStatus = (typeof SUB_STATUSES)[number];
