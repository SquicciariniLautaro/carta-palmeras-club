// Modo prueba: npm run dev:prueba
//
// Todo el sitio (carta y panel) sobre una base de mentira en memoria con el SQL
// real y tres semanas de datos inventados. No toca Supabase ni pide contraseña.
//   http://localhost:5199/                      → la carta online
//   http://localhost:5199/admin?como=dueno      → el panel como dueño
//   http://localhost:5199/admin?como=empleado   → el panel como empleado
// Nada se imprime: lo que saldría por la ticketera se muestra en pantalla (ticketera.js).
import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { DUENO, EMPLEADO, crearBase, leerSql } from "../base/entorno.mjs";
import { crearApi } from "./postgrest.mjs";
import { cargarDatos } from "./datos.mjs";

const RAIZ = path.join(path.dirname(fileURLToPath(import.meta.url)), "../..");
const PUERTO = 5199;
const USUARIOS = { dueno: DUENO, empleado: EMPLEADO };

async function arrancarBase() {
  const db = await crearBase();
  await db.exec(leerSql("schema.sql"));
  await cargarDatos(db);
  console.log("  Base de prueba lista");
  return crearApi(db);
}

// Entra solo, sin contraseña, con el usuario de ?como=
const ENTRAR = `(() => {
  const como = new URLSearchParams(location.search).get("como");
  const usuarios = ${JSON.stringify(USUARIOS)};
  if (!usuarios[como]) return;
  localStorage.setItem("sb-localhost-auth-token", JSON.stringify({
    access_token: como, refresh_token: como, token_type: "bearer", expires_in: 999999,
    expires_at: Math.floor(Date.now() / 1000) + 999999,
    user: { ...usuarios[como], aud: "authenticated", role: "authenticated", app_metadata: {}, user_metadata: {}, created_at: "2026-01-01T00:00:00Z" },
  }));
})();`;

function basePrueba() {
  return {
    name: "base-de-prueba",
    transformIndexHtml: () => [
      { tag: "script", children: ENTRAR, injectTo: "head-prepend" },
      { tag: "script", attrs: { type: "module", src: "/pruebas/panel/ticketera.js" }, injectTo: "head-prepend" },
    ],
    configureServer(server) {
      const lista = arrancarBase();
      lista.catch((e) => console.error("No se pudo armar la base de prueba:", e));
      server.middlewares.use("/base", async (req, res) => {
        const url = new URL(req.url, "http://localhost");
        let cuerpo = "";
        for await (const parte of req) cuerpo += parte;
        const responder = (estado, texto, extra = {}) => {
          res.statusCode = estado;
          res.setHeader("Content-Type", "application/json");
          for (const [k, v] of Object.entries(extra)) res.setHeader(k, v);
          res.end(texto ?? "null");
        };
        if (!url.pathname.startsWith("/rest/v1/")) return responder(200, "{}");
        const usuario = USUARIOS[(req.headers.authorization ?? "").replace("Bearer ", "")] ?? null;
        const atender = await lista;
        const r = await atender({ metodo: req.method, ruta: url.pathname.slice(9), params: url.searchParams, cuerpo, encabezados: req.headers, usuario });
        responder(r.estado, r.cuerpo, r.encabezados);
      });
    },
  };
}

export default defineConfig({
  root: RAIZ,
  plugins: [react(), tailwindcss(), basePrueba()],
  server: { port: PUERTO, strictPort: true },
  cacheDir: path.join(RAIZ, "node_modules/.vite-prueba"),
  define: {
    "import.meta.env.VITE_SUPABASE_URL": JSON.stringify(`http://localhost:${PUERTO}/base`),
    "import.meta.env.VITE_SUPABASE_ANON_KEY": JSON.stringify("prueba"),
  },
});
