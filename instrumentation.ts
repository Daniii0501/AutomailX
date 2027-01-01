import type { Instrumentation } from "next";

/** Errores de páginas que nadie ha capturado: aviso por correo al administrador. */
export const onRequestError: Instrumentation.onRequestError = async (err, _req, ctx) => {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { alertOwner } = await import("./lib/alert");
  await alertOwner(ctx.routePath, err);
};
