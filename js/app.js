/* ==========================================================================
   app.js · Controlador de la interfaz
   Conecta la página con api.js (identificación) y taxonomia.js (resultados).
   Se encarga de: elegir la foto, identificar, historial, PDF y modo oscuro.
   ========================================================================== */
(function () {
  "use strict";

  const $ = (s) => document.querySelector(s);
  function el(tag, cls, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }

  const drop = $("#drop"), fileIn = $("#file"), camIn = $("#camera"), prev = $("#preview");
  const go = $("#go"), msg = $("#msg"), clearBtn = $("#clear");
  let archivo = null;      // foto elegida
  let ultimo = null;       // último resultado mostrado: { resultados, demo, foto }
  const HKEY = "historial-plantas";
  const NIVELES = [["kingdom", "Reino"], ["phylum", "División"], ["class", "Clase"], ["order", "Orden"], ["family", "Familia"], ["genus", "Género"], ["species", "Especie"]];

  const nivelDe = (p) => (p >= 70 ? "alta" : p >= 40 ? "media" : "baja");

  // Resultados de ejemplo: se usan solo si CONFIG.PROXY_URL está vacío (modo demostración)
  const DEMO = [
    { cientifico: "Monstera deliciosa", comunes: ["Costilla de Adán"], familia: "Araceae", genero: "Monstera", porcentaje: 87 },
    { cientifico: "Philodendron bipinnatifidum", comunes: ["Filodendro"], familia: "Araceae", genero: "Philodendron", porcentaje: 7 },
    { cientifico: "Epipremnum aureum", comunes: ["Poto"], familia: "Araceae", genero: "Epipremnum", porcentaje: 3 },
  ].map((r) => Object.assign(r, { comun: r.comunes[0], nivel: nivelDe(r.porcentaje), imagenes: [] }));

  // Si api.js o taxonomia.js no se cargaron (error de sintaxis, archivo faltante), la interfaz sigue viva y avisa
  if (typeof CONFIG === "undefined" || typeof Taxonomia === "undefined") {
    say("Un script no se pudo cargar (js/api.js o js/taxonomia.js). Abre la consola con F12 para ver el error.", true);
  }

  /* ---------- Mensajes ---------- */
  function say(texto, esError) { msg.textContent = texto; msg.className = "msg" + (esError ? " err" : ""); }

  /* ---------- Elegir y quitar la foto ---------- */
  async function setFile(f) {
    if (!f) return;
    try { await validarArchivo(f); } catch (e) { say(e.message, true); return; } // validación de api.js
    archivo = f;
    if (prev.src.startsWith("blob:")) URL.revokeObjectURL(prev.src);              // libera la foto anterior
    prev.src = URL.createObjectURL(f);
    prev.alt = "Vista previa de " + f.name;
    drop.classList.add("has");
    go.disabled = false; clearBtn.hidden = false;
    say("Imagen lista. Elige la parte de la planta y toca Identificar.");
  }
  function reset() {
    archivo = null;
    if (prev.src.startsWith("blob:")) URL.revokeObjectURL(prev.src);
    prev.removeAttribute("src");
    drop.classList.remove("has");
    go.disabled = true; clearBtn.hidden = true; fileIn.value = ""; camIn.value = ""; say("");
  }
  fileIn.addEventListener("change", () => setFile(fileIn.files[0]));
  camIn.addEventListener("change", () => setFile(camIn.files[0]));
  clearBtn.addEventListener("click", reset);
  ["dragenter", "dragover"].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add("over"); }));
  ["dragleave", "drop"].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.remove("over"); }));
  drop.addEventListener("drop", (e) => setFile(e.dataTransfer.files[0]));
  $("#cta").addEventListener("click", () => { location.hash = "identificador"; fileIn.click(); });

  /* ---------- Identificar ---------- */
  async function identificar() {
    const organo = document.querySelector("input[name=organ]:checked").value;
    go.disabled = true; go.textContent = "Analizando…"; go.setAttribute("aria-busy", "true");
    say("Analizando la imagen…");
    try {
      let resultados, demo = false;
      if (!CONFIG.PROXY_URL) {
        await new Promise((r) => setTimeout(r, 1200));
        resultados = DEMO; demo = true;
      } else {
        resultados = (await identificarPlanta(archivo, organo)).resultados; // api.js: valida, comprime, envía
      }
      mostrar(resultados, demo);
      guardarHistorial(resultados, demo);
      if (sesionIniciada() && !demo) cargarCuenta();   // el Worker ya la guardó: se actualizan historial y estadísticas
      say("");
    } catch (e) {
      say(e.message || "No se pudo completar la identificación. Inténtalo de nuevo.", true);
    } finally {
      go.disabled = !archivo; go.textContent = "Identificar planta"; go.removeAttribute("aria-busy");
    }
  }
  go.addEventListener("click", identificar);

  function mostrar(resultados, demo) {
    ultimo = { resultados: resultados, demo: demo, foto: null };
    $("#demo").hidden = !demo;
    Taxonomia.mostrarResultadosTaxonomicos($("#cards"), resultados); // taxonomia.js dibuja las tarjetas
    $("#resultados").hidden = false;
    location.hash = "resultados";
    $("#res-title").focus({ preventScroll: true });
  }

  /* ---------- Historial: en tu cuenta (con sesión) o en este navegador (sin sesión) ---------- */
  const sesionIniciada = () => !!(window.Cuenta && Cuenta.usuario());
  let historialServidor = [];

  function miniatura(lado) {
    if (!prev.naturalWidth) return null;
    const k = Math.min(1, lado / Math.max(prev.naturalWidth, prev.naturalHeight));
    const c = document.createElement("canvas");
    c.width = Math.round(prev.naturalWidth * k); c.height = Math.round(prev.naturalHeight * k);
    try {
      c.getContext("2d").drawImage(prev, 0, 0, c.width, c.height);
      return { url: c.toDataURL("image/jpeg", 0.75), w: c.width, h: c.height };
    } catch (e) { return null; }
  }
  function leerH() { try { return JSON.parse(sessionStorage.getItem(HKEY) || "[]"); } catch (e) { return []; } }
  function escribirH(l) { try { sessionStorage.setItem(HKEY, JSON.stringify(l)); } catch (e) { /* sin espacio o bloqueado */ } }

  // Sin sesión: se guarda en el navegador. Con sesión, el Worker ya la guardó en tu cuenta.
  function guardarHistorial(resultados, demo) {
    ultimo.foto = miniatura(320);
    if (sesionIniciada() && !demo) return;
    const lista = leerH();
    lista.unshift({
      fecha: new Date().toISOString(), demo: demo, foto: ultimo.foto,
      resultados: resultados.map((r) => ({ cientifico: r.cientifico, comun: r.comun, comunes: r.comunes || [], familia: r.familia, genero: r.genero, porcentaje: r.porcentaje, nivel: r.nivel, imagenes: [] })),
    });
    escribirH(lista.slice(0, 10));
    pintarH();
  }

  // Las entradas del servidor traen menos campos: se completan para poder dibujar las tarjetas
  function completar(r) {
    return Object.assign({}, r, { comun: (r.comunes && r.comunes[0]) || "Sin nombre común registrado", nivel: nivelDe(r.porcentaje), imagenes: [] });
  }

  function pintarH() {
    const logueado = sesionIniciada();
    const lista = logueado
      ? historialServidor.map((i) => ({ fecha: i.fecha, demo: false, foto: null, resultados: i.resultados.map(completar) }))
      : leerH();
    $("#h-title").textContent = logueado ? "Mi historial" : "Historial de esta sesión";
    $("#h-nota").textContent = logueado
      ? "Se guarda en tu cuenta y lo ves desde cualquier dispositivo. Toca una entrada para verla de nuevo."
      : "Se guarda solo en este navegador y se borra al cerrar la pestaña." + (window.Cuenta && Cuenta.activo() ? " Inicia sesión para guardarlo en tu cuenta." : "") + " Toca una entrada para verla de nuevo.";
    const ul = $("#hist");
    ul.replaceChildren();
    $("#historial").hidden = lista.length === 0;
    lista.forEach((h) => {
      const li = el("li"), b = el("button");
      b.type = "button";
      if (h.foto) { const im = el("img"); im.src = h.foto.url; im.alt = ""; b.append(im); }
      const top = h.resultados[0];
      const t = el("span");
      t.append(el("i", null, top.cientifico), " (" + top.porcentaje + " %)");
      const hora = el("time", null, new Date(h.fecha).toLocaleString("es", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }));
      hora.dateTime = h.fecha;
      b.append(t, hora);
      b.setAttribute("aria-label", "Ver de nuevo: " + top.cientifico + ", " + top.porcentaje + " por ciento, " + hora.textContent);
      b.addEventListener("click", () => { mostrar(h.resultados, h.demo); ultimo.foto = h.foto; });
      li.append(b); ul.append(li);
    });
  }

  $("#hist-clear").addEventListener("click", async () => {
    if (sesionIniciada()) {
      if (!confirm("¿Borrar todo tu historial? Esta acción es definitiva.")) return;
      try { await Cuenta.pedir("/historial", { method: "DELETE" }); } catch (e) { say("No se pudo borrar el historial. Inténtalo de nuevo.", true); return; }
      await cargarCuenta();
    } else {
      try { sessionStorage.removeItem(HKEY); } catch (e) {}
      pintarH();
    }
  });
  pintarH();

  /* ---------- Cuenta: inicio de sesión, historial y estadísticas guardados ---------- */
  async function cargarCuenta() {
    if (!sesionIniciada()) return;
    try {
      const r = await Promise.all([Cuenta.pedir("/historial"), Cuenta.pedir("/estadisticas")]);
      historialServidor = r[0].items;
      pintarH();
      Estadisticas.mostrar($("#stats-cont"), r[1]);
    } catch (e) {
      if (sesionIniciada()) say("No se pudo cargar tu historial y tus estadísticas. Inténtalo de nuevo.", true);
    }
  }

  function pintarCuenta() {
    const u = window.Cuenta ? Cuenta.usuario() : null;
    $("#g-boton").hidden = !!u;
    $("#sesion").hidden = !u;
    $("#estadisticas").hidden = !u;
    if (u) {
      $("#nombre-usuario").textContent = u.nombre || "Usuario";
      const av = $("#avatar");
      if (u.foto) { av.src = u.foto; av.hidden = false; } else { av.hidden = true; }
    }
  }

  if (window.Cuenta && Cuenta.activo()) {       // si no configuraste Google, la página funciona igual, sin cuentas
    $("#auth").hidden = false;
    Cuenta.montarBoton($("#g-boton"), (m) => say(m, true));
    Cuenta.alCambiar(() => { historialServidor = []; pintarCuenta(); pintarH(); cargarCuenta(); });
    pintarCuenta();
    cargarCuenta();
  }
  $("#salir").addEventListener("click", () => Cuenta.salir());
  $("#borrar-cuenta").addEventListener("click", async () => {
    if (!confirm("¿Eliminar tu cuenta y todo tu historial? Esta acción es definitiva.")) return;
    try { await Cuenta.pedir("/cuenta", { method: "DELETE" }); }
    catch (e) { say("No se pudo eliminar la cuenta. Inténtalo de nuevo.", true); return; }
    await Cuenta.salir();
    say("Tu cuenta y tu historial fueron eliminados.");
  });

  /* ---------- PDF (jsPDF) con clasificación taxonómica ---------- */
  async function descargarPDF() {
    if (!ultimo) return;
    if (!window.jspdf) { say("No se pudo cargar el generador de PDF. Revisa tu conexión e inténtalo de nuevo.", true); return; }
    const boton = $("#pdf");
    boton.disabled = true; boton.textContent = "Generando PDF…";
    try {
      const d = new window.jspdf.jsPDF({ unit: "mm", format: "a4" });
      const M = 18, ancho = 174;
      let y = 22;
      // Escribe un párrafo con saltos de línea y de página automáticos
      const texto = (t, estilo, tam, sangria) => {
        d.setFont("helvetica", estilo); d.setFontSize(tam);
        d.splitTextToSize(t, ancho - sangria).forEach((l) => {
          if (y > 280) { d.addPage(); y = 22; }
          d.text(l, M + sangria, y); y += tam * 0.45;
        });
        y += 1.5;
      };
      texto("Identificación de planta", "bold", 18, 0);
      texto(new Date().toLocaleString("es") + (ultimo.demo ? " (resultados de ejemplo)" : ""), "normal", 10, 0);
      if (ultimo.foto) {
        const w = 45, h = Math.min(60, w * ultimo.foto.h / ultimo.foto.w);
        d.addImage(ultimo.foto.url, "JPEG", M, y, w, h); y += h + 6;
      }
      for (let n = 0; n < ultimo.resultados.length; n++) {
        const it = ultimo.resultados[n];
        const e = await Taxonomia.enriquecerResultado(it).catch(() => null); // datos ya consultados (caché)
        y += 3;
        texto((n + 1) + ". " + it.cientifico, "bolditalic", 14, 0);
        const comunes = (it.comunes && it.comunes.length ? it.comunes : [it.comun]).join(", ");
        texto("Nombre común: " + comunes, "normal", 11, 4);
        texto("Confianza: " + it.porcentaje + " % (" + it.nivel + ")  Fuente: Pl@ntNet", "normal", 11, 4);
        if (e && e.gbif) {
          texto("Clasificación (GBIF): " + NIVELES.map(([k, et]) => et + " " + (e.gbif.niveles[k] || "no disponible")).join("; ") + ".", "normal", 10.5, 4);
        } else {
          texto("Familia: " + it.familia + "; Género: " + it.genero + "  Fuente: Pl@ntNet", "normal", 10.5, 4);
        }
        if (e && e.distribucion) {
          texto("Distribución (GBIF, " + (e.distribucion.tipo === "rango" ? "zonas descritas" : "países con más observaciones") + "): " + e.distribucion.lugares.join(", ") + ".", "normal", 10.5, 4);
        }
        if (e && e.usos && e.usos.toxica.length) {
          texto("Aviso: Wikipedia menciona toxicidad para esta especie. Verifica con un especialista antes de cualquier uso.", "bold", 10.5, 4);
        }
      }
      y += 4;
      texto("La identificación por IA es orientativa. Confírmala con un botánico o especialista antes de consumir la planta o usarla con fines medicinales.", "bold", 10.5, 0);
      texto("Fuentes: Pl@ntNet (identificación), GBIF (taxonomía y distribución) y Wikipedia (contexto, licencia CC BY-SA).", "normal", 9, 0);
      d.save("identificacion-planta.pdf");
    } catch (e) {
      say("No se pudo generar el PDF. Inténtalo de nuevo.", true);
    } finally {
      boton.disabled = false; boton.textContent = "Descargar resultado en PDF";
    }
  }
  $("#pdf").addEventListener("click", descargarPDF);

  /* ---------- Modo oscuro: sigue al sistema y se puede cambiar a mano ---------- */
  const raiz = document.documentElement, botonTema = $("#theme");
  function temaActual() { return raiz.dataset.theme || (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light"); }
  function aplicarTema(t, guardar) {
    raiz.dataset.theme = t;
    botonTema.setAttribute("aria-pressed", String(t === "dark"));
    if (guardar) { try { localStorage.setItem("tema", t); } catch (e) {} }
  }
  aplicarTema(temaActual(), false);
  botonTema.addEventListener("click", () => aplicarTema(temaActual() === "dark" ? "light" : "dark", true));
})();
