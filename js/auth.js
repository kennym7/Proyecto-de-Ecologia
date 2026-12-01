/* ==========================================================================
   auth.js · Cuenta de usuario (inicio de sesión con Google)
   Se carga después de api.js. Expone window.Cuenta.
   - Google entrega un "credential" (token firmado) al pulsar el botón.
   - Se envía al Worker, que lo verifica y devuelve un token de sesión propio.
   - Ese token se guarda en este navegador y se envía en cada petición.
   ========================================================================== */
(function () {
  "use strict";

  const CLAVE = "sesion-plantas";
  let sesion = null;                       // { token, usuario: { nombre, email, foto } }
  const oyentes = [];
  try { sesion = JSON.parse(localStorage.getItem(CLAVE) || "null"); } catch (e) { sesion = null; }

  const base = () => String(CONFIG.PROXY_URL || "").replace(/\/+$/, "");

  // Las cuentas solo se activan si configuraste la URL del Worker y el ID de cliente de Google
  function activo() {
    return !!CONFIG.PROXY_URL && !CONFIG.PROXY_URL.includes("TU-WORKER") &&
           !!CONFIG.GOOGLE_CLIENT_ID && !CONFIG.GOOGLE_CLIENT_ID.includes("TU-");
  }

  function fijar(s) {
    sesion = s;
    try { if (s) localStorage.setItem(CLAVE, JSON.stringify(s)); else localStorage.removeItem(CLAVE); } catch (e) { /* almacenamiento bloqueado */ }
    oyentes.forEach((f) => f(sesion ? sesion.usuario : null));
  }

  // Petición al Worker con el token de sesión. Si el servidor dice que la sesión venció, se cierra sola.
  async function pedir(ruta, opciones) {
    opciones = opciones || {};
    const cabeceras = {};
    if (sesion) cabeceras.Authorization = "Bearer " + sesion.token;
    if (opciones.json !== undefined) cabeceras["Content-Type"] = "application/json";
    const r = await fetch(base() + ruta, {
      method: opciones.method || "GET",
      headers: cabeceras,
      body: opciones.json !== undefined ? JSON.stringify(opciones.json) : undefined,
    });
    const datos = await r.json().catch(() => null);
    if (r.status === 401 && sesion) fijar(null);
    if (!r.ok) {
      const e = new Error((datos && datos.error) || "error");
      e.estado = r.status;
      throw e;
    }
    return datos;
  }

  async function entrarConGoogle(credential) {
    const d = await pedir("/auth/google", { method: "POST", json: { credential: credential } });
    fijar({ token: d.token, usuario: d.usuario });
  }

  async function salir() {
    try { if (sesion) await pedir("/auth/logout", { method: "POST" }); } catch (e) { /* si falla, igual se cierra aquí */ }
    fijar(null);
    try { if (window.google && google.accounts) google.accounts.id.disableAutoSelect(); } catch (e) {}
  }

  // Dibuja el botón oficial de Google dentro de "contenedor" cuando el script de Google ya cargó
  function montarBoton(contenedor, alError, intentos) {
    intentos = intentos || 0;
    if (!window.google || !google.accounts || !google.accounts.id) {
      if (intentos < 40) setTimeout(() => montarBoton(contenedor, alError, intentos + 1), 250);
      else if (alError) alError("No se pudo cargar el inicio de sesión de Google.");
      return;
    }
    google.accounts.id.initialize({
      client_id: CONFIG.GOOGLE_CLIENT_ID,
      callback: (resp) => entrarConGoogle(resp.credential).catch(() => alError && alError("No se pudo iniciar sesión. Inténtalo de nuevo.")),
    });
    google.accounts.id.renderButton(contenedor, { theme: "outline", size: "large", text: "signin_with", locale: "es", shape: "pill" });
  }

  window.Cuenta = {
    activo: activo,
    usuario: () => (sesion ? sesion.usuario : null),
    token: () => (sesion ? sesion.token : null),
    pedir: pedir,
    salir: salir,
    montarBoton: montarBoton,
    alCambiar: (f) => oyentes.push(f),
  };
})();
