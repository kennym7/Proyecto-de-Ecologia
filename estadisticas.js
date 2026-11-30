/* ==========================================================================
   estadisticas.js · Dibuja las estadísticas (barras hechas solo con HTML y CSS)
   Uso: Estadisticas.mostrar(contenedor, datos)   (datos = respuesta de /estadisticas)
   Todo el texto se inserta con textContent (nunca innerHTML).
   ========================================================================== */
(function () {
  "use strict";

  const ORGANOS = { leaf: "Hoja", flower: "Flor", fruit: "Fruto", bark: "Corteza", auto: "Automático" };
  const NIVELES = { alta: "Confianza alta (70 % o más)", media: "Confianza media (40 a 69 %)", baja: "Confianza baja (menos de 40 %)" };

  function el(tag, cls, texto) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (texto != null) n.textContent = texto;
    return n;
  }

  // Lista de barras horizontales: cada fila lleva su etiqueta y su número en texto (no depende del color)
  function barras(titulo, filas) {
    const caja = el("div", "st-bloque");
    caja.append(el("h4", null, titulo));
    if (!filas.length) { caja.append(el("p", "st-vacio", "Todavía no hay datos.")); return caja; }
    const max = Math.max.apply(null, filas.map((f) => f.n));
    const ul = el("ul", "st-barras");
    filas.forEach((f) => {
      const li = el("li");
      li.append(el("span", "st-etq", f.etiqueta), el("span", "st-num", String(f.n)));
      const b = el("span", "st-barra"); const r = el("span");
      r.style.width = Math.max(4, Math.round((f.n / max) * 100)) + "%";
      b.append(r); li.append(b); ul.append(li);
    });
    caja.append(ul);
    return caja;
  }

  // Columnas por día (últimos 30 días)
  function porDia(filas) {
    const caja = el("div", "st-bloque");
    caja.append(el("h4", null, "Identificaciones por día (últimos 30 días)"));
    if (!filas.length) { caja.append(el("p", "st-vacio", "Todavía no hay datos.")); return caja; }
    const max = Math.max.apply(null, filas.map((f) => f.n));
    const total = filas.reduce((a, f) => a + f.n, 0);
    const graf = el("div", "st-dias");
    graf.setAttribute("role", "img");
    graf.setAttribute("aria-label", total + " identificaciones en " + filas.length + " días con actividad. Día con más actividad: " + max + ".");
    filas.forEach((f) => {
      const c = el("span"); c.style.height = Math.max(8, Math.round((f.n / max) * 100)) + "%"; c.title = f.dia + ": " + f.n;
      graf.append(c);
    });
    caja.append(graf, el("p", "st-nota", "Del " + filas[0].dia + " al " + filas[filas.length - 1].dia));
    return caja;
  }

  function indicadores(d, extra) {
    const dl = el("dl", "st-kpi");
    const par = (t, v) => { const w = el("div"); w.append(el("dd", null, String(v)), el("dt", null, t)); dl.append(w); };
    par("Identificaciones", d.total);
    par("Especies distintas", d.especies);
    par("Confianza media", d.promedio == null ? "—" : d.promedio + " %");
    if (extra) par(extra.t, extra.v);
    return dl;
  }

  function panel(titulo, d, extra) {
    const s = el("div", "panel st-panel");
    s.append(el("h3", null, titulo), indicadores(d, extra));
    const rejilla = el("div", "st-rejilla");
    rejilla.append(
      barras("Especies más identificadas", d.topEspecies.map((x) => ({ etiqueta: x.especie, n: x.n }))),
      barras("Por parte de la planta", d.porOrgano.map((x) => ({ etiqueta: ORGANOS[x.organo] || x.organo, n: x.n }))),
      barras("Nivel de confianza", ["alta", "media", "baja"].map((k) => ({ etiqueta: NIVELES[k], n: (d.porNivel.find((x) => x.nivel === k) || { n: 0 }).n })).filter((x) => x.n > 0)),
      porDia(d.porDia)
    );
    s.append(rejilla);
    return s;
  }

  function mostrar(contenedor, datos) {
    contenedor.replaceChildren(
      panel("Mis estadísticas", datos.mias),
      panel("Estadísticas generales de la plataforma", datos.globales, { t: "Usuarios registrados", v: datos.globales.usuarios })
    );
  }

  window.Estadisticas = { mostrar: mostrar };
})();
