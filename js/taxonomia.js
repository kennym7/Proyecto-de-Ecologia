/* ==========================================================================
   taxonomia.js · Clasificación taxonómica y datos complementarios
   Se carga DESPUÉS de api.js. Para cada especie que devuelve Pl@ntNet consulta:
     · GBIF       → Reino a Especie, nombres comunes en español, distribución
     · Wikipedia  → resumen y menciones de usos / toxicidad
   Cada dato se muestra con su fuente. Si una consulta falla, la tarjeta se
   muestra igual con lo que sí se obtuvo (los datos extra son opcionales).
   Ninguna de estas APIs necesita clave, por eso se llaman desde el navegador.
   ========================================================================== */
(function () {
  "use strict";

  const GBIF_API = "https://api.gbif.org/v1";
  const TIMEOUT_MS = 10000;
  const cache = new Map(); // evita repetir consultas de la misma especie en la sesión

  // Niveles taxonómicos. En plantas, GBIF llama "phylum" a lo que en botánica se
  // conoce como División (ej.: Tracheophyta).
  const NIVELES = [
    ["kingdom", "Reino"], ["phylum", "División"], ["class", "Clase"], ["order", "Orden"],
    ["family", "Familia"], ["genus", "Género"], ["species", "Especie"],
  ];

  /* ---------- 1. UTILIDADES ---------- */

  // Pide un JSON y devuelve null si algo falla (red, error HTTP o tiempo agotado).
  // Nunca lanza error: así una fuente caída no rompe todo el resultado.
  async function pedirJSON(url) {
    const control = new AbortController();
    const temporizador = setTimeout(() => control.abort(), TIMEOUT_MS);
    try {
      const r = await fetch(url, { signal: control.signal });
      if (!r.ok) return null;
      return await r.json();
    } catch (e) {
      return null;
    } finally {
      clearTimeout(temporizador);
    }
  }

  // Corta un texto largo en un espacio y añade puntos suspensivos
  function recortar(texto, max) {
    if (texto.length <= max) return texto;
    return texto.slice(0, texto.lastIndexOf(" ", max)) + "…";
  }

  function unicos(lista) {
    const vistos = new Set();
    return lista.filter((x) => {
      const k = x.toLowerCase();
      if (vistos.has(k)) return false;
      vistos.add(k);
      return true;
    });
  }

  /* ---------- 2. GBIF: CLASIFICACIÓN COMPLETA ---------- */
  // /species/match compara el nombre científico con la taxonomía de referencia de GBIF
  // y devuelve la clasificación completa. "kingdom=Plantae" evita confundir con animales.
  async function obtenerTaxonomiaGBIF(nombre) {
    const d = await pedirJSON(GBIF_API + "/species/match?kingdom=Plantae&name=" + encodeURIComponent(nombre));
    if (!d || d.matchType === "NONE" || !d.usageKey) return null;
    return {
      clave: d.acceptedUsageKey || d.usageKey, // si el nombre es sinónimo, se usa el nombre aceptado
      sinonimo: !!d.synonym,
      aproximada: d.matchType !== "EXACT",     // GBIF encontró un nombre parecido, no idéntico
      niveles: {
        kingdom: d.kingdom, phylum: d.phylum, class: d.class, order: d.order,
        family: d.family, genus: d.genus, species: d.species,
      },
    };
  }

  /* ---------- 3. GBIF: NOMBRES COMUNES EN ESPAÑOL ---------- */
  async function obtenerNombresGBIF(clave) {
    const d = await pedirJSON(GBIF_API + "/species/" + clave + "/vernacularNames?limit=100");
    if (!d || !d.results) return [];
    const nombres = d.results
      .filter((n) => n.language === "spa" && n.vernacularName)
      .map((n) => n.vernacularName.trim());
    return unicos(nombres).slice(0, 3);
  }

  /* ---------- 4. GBIF: DISTRIBUCIÓN GEOGRÁFICA ---------- */
  // Primero busca zonas de distribución descritas. Muchas especies no las tienen,
  // así que si faltan se usan los países con más observaciones registradas.
  // Son cosas distintas, y por eso la interfaz las rotula de forma diferente.
  async function obtenerDistribucionGBIF(clave) {
    const d = await pedirJSON(GBIF_API + "/species/" + clave + "/distributions?limit=50");
    const zonas = unicos(((d && d.results) || []).map((x) => (x.locality || "").trim()).filter(Boolean)).slice(0, 8);
    if (zonas.length) return { tipo: "rango", lugares: zonas };

    const o = await pedirJSON(GBIF_API + "/occurrence/search?limit=0&facet=country&facetLimit=8&taxonKey=" + clave);
    const cuentas = o && o.facets && o.facets[0] ? o.facets[0].counts : [];
    if (!cuentas.length) return null;
    let paises;
    try { paises = new Intl.DisplayNames(["es"], { type: "region" }); } catch (e) { paises = null; }
    return {
      tipo: "registros",
      lugares: cuentas.map((c) => { try { return paises ? paises.of(c.name) : c.name; } catch (e) { return c.name; } }),
    };
  }

  /* ---------- 5. WIKIPEDIA: ARTÍCULO COMPLETO ---------- */
  // Busca primero en español y, si no existe, en inglés. "origin=*" permite la llamada desde el navegador.
  async function obtenerWikipedia(nombre) {
    for (const idioma of ["es", "en"]) {
      const url = "https://" + idioma + ".wikipedia.org/w/api.php?action=query&prop=extracts&explaintext=1&redirects=1&format=json&origin=*&titles=" + encodeURIComponent(nombre);
      const d = await pedirJSON(url);
      const paginas = d && d.query && d.query.pages ? Object.values(d.query.pages) : [];
      const p = paginas[0];
      if (!p || p.missing !== undefined || !p.extract) continue;
      const parrafos = p.extract.split("\n").map((s) => s.trim()).filter(Boolean);
      // Descarta páginas de desambiguación ("puede referirse a...")
      if (/may refer to|puede referirse|pueden referirse/i.test(parrafos[0] || "")) continue;
      return {
        idioma: idioma,
        url: "https://" + idioma + ".wikipedia.org/wiki/" + encodeURIComponent(p.title.replace(/ /g, "_")),
        resumen: recortar(parrafos[0] || "", 450),
        texto: p.extract,
      };
    }
    return null;
  }

  /* ---------- 6. DETECTAR USOS Y TOXICIDAD EN EL TEXTO ---------- */
  // Ninguna de estas fuentes tiene un campo estructurado y confiable de "tóxica" o "medicinal".
  // Por eso se buscan oraciones del artículo que mencionen el tema y se muestran tal cual,
  // junto con su fuente. Es una ayuda para investigar, NO una evaluación de seguridad.
  const PATRONES = {
    toxica: /t[oó]xic|veneno|poison|toxic|intoxicaci|irritante|irritant/i,
    medicinal: /medicinal|medicine|fitoter|herbal|curativ/i,
    comestible: /comestible|edible|aliment|culinar|se consume|consumed|eaten/i,
    ornamental: /ornamental|jard[ií]n|garden/i,
  };

  function analizarUsos(texto) {
    const oraciones = texto.match(/[^.!?\n]+[.!?]/g) || [];
    const usos = {};
    for (const clave in PATRONES) {
      usos[clave] = oraciones
        .map((o) => o.trim())
        .filter((o) => o.length > 20 && o.length < 400 && PATRONES[clave].test(o))
        .slice(0, 2)
        .map((o) => recortar(o, 260));
    }
    return usos;
  }

  /* ---------- 7. UNIR TODAS LAS FUENTES ---------- */
  function enriquecerResultado(r) {
    if (cache.has(r.cientifico)) return cache.get(r.cientifico);
    const promesa = (async () => {
      // GBIF y Wikipedia se consultan al mismo tiempo para ahorrar espera
      const [gbif, wiki] = await Promise.all([obtenerTaxonomiaGBIF(r.cientifico), obtenerWikipedia(r.cientifico)]);
      let nombresGbif = [], distribucion = null;
      if (gbif) {
        [nombresGbif, distribucion] = await Promise.all([obtenerNombresGBIF(gbif.clave), obtenerDistribucionGBIF(gbif.clave)]);
      }
      return { gbif: gbif, wiki: wiki, nombresGbif: nombresGbif, distribucion: distribucion, usos: wiki ? analizarUsos(wiki.texto) : null };
    })();
    cache.set(r.cientifico, promesa);
    return promesa;
  }

  /* ---------- 8. INTERFAZ ---------- */
  // Todo el texto se inserta con textContent (nunca innerHTML), así ningún dato externo puede inyectar código.
  function txEl(etiqueta, clase, texto) {
    const n = document.createElement(etiqueta);
    if (clase) n.className = clase;
    if (texto != null) n.textContent = texto;
    return n;
  }

  // Etiqueta que indica de dónde viene cada dato
  function fuente(nombre) { return txEl("span", "tx-fuente", "Fuente: " + nombre); }

  function seccion(titulo, nombreFuente) {
    const s = txEl("section", "tx-seccion");
    const cab = txEl("div", "tx-cab");
    cab.append(txEl("h4", null, titulo));
    if (nombreFuente) cab.append(fuente(nombreFuente));
    s.append(cab);
    return s;
  }

  // Advertencia general: aparece siempre encima de los resultados
  function crearAdvertencia() {
    const a = txEl("div", "tx-aviso");
    a.setAttribute("role", "note");
    a.append(txEl("strong", null, "Identificación orientativa. "));
    a.append(document.createTextNode(
      "El resultado de la IA es una sugerencia, no un diagnóstico. Confírmalo con un botánico o especialista " +
      "antes de consumir la planta o usarla con fines medicinales: confundir una especie puede causar intoxicaciones."
    ));
    return a;
  }

  function construirTarjeta(r, e) {
    const card = txEl("article", "tx-card");
    card.append(txEl("h3", "tx-sci", r.cientifico));

    /* Nombre común: Pl@ntNet y, si falta o complementa, GBIF */
    const deGbif = e ? e.nombresGbif : [];
    const comunes = unicos((r.comunes || []).concat(deGbif)).slice(0, 4);
    const pNombre = txEl("p", "tx-comun", comunes.length ? comunes.join(", ") : "Sin nombre común registrado");
    if (comunes.length) {
      const orig = (r.comunes || []).length ? (deGbif.length ? "Pl@ntNet y GBIF" : "Pl@ntNet") : "GBIF";
      pNombre.append(" ", fuente(orig));
    }
    card.append(pNombre);

    /* Confianza (Pl@ntNet) */
    const conf = txEl("div", "tx-conf");
    conf.append(txEl("span", null, "Confianza " + r.nivel + ": " + r.porcentaje + " %"), fuente("Pl@ntNet"));
    const barra = txEl("div", "tx-barra");
    barra.setAttribute("role", "img");
    barra.setAttribute("aria-label", "Confianza " + r.porcentaje + " por ciento");
    const relleno = txEl("span");
    relleno.style.width = Math.max(r.porcentaje, 2) + "%";
    barra.append(relleno);
    card.append(conf, barra);

    /* Fotos de referencia (Pl@ntNet) */
    if (r.imagenes && r.imagenes.length) {
      const refs = txEl("div", "tx-refs");
      r.imagenes.forEach((src) => {
        const im = txEl("img");
        im.src = src; im.loading = "lazy"; im.decoding = "async"; im.width = 160; im.height = 120;
        im.alt = "Foto de referencia de " + r.cientifico;
        refs.append(im);
      });
      card.append(refs);
    }

    /* Clasificación taxonómica */
    const sTax = seccion("Clasificación taxonómica", e && e.gbif ? "GBIF" : null);
    if (!e) {
      sTax.append(txEl("p", "tx-nota", "Cargando datos de GBIF y Wikipedia…"));
    } else if (e.gbif) {
      const dl = txEl("dl", "tx-dl");
      NIVELES.forEach(([clave, etiqueta]) => {
        const valor = e.gbif.niveles[clave];
        dl.append(txEl("dt", null, etiqueta), txEl("dd", clave === "species" ? "tx-especie" : null, valor || "No disponible"));
      });
      sTax.append(dl);
      if (e.gbif.sinonimo) {
        sTax.append(txEl("p", "tx-nota", "Este nombre es un sinónimo. La clasificación mostrada corresponde al nombre aceptado por GBIF."));
      }
      if (e.gbif.aproximada) {
        sTax.append(txEl("p", "tx-nota", "GBIF encontró un nombre parecido, no idéntico. Verifica la especie."));
      }
      const famPN = r.familia, famGB = e.gbif.niveles.family;
      if (famPN && famPN !== "No disponible" && famGB && famPN !== famGB) {
        sTax.append(txEl("p", "tx-nota", "Pl@ntNet indica la familia " + famPN + " y GBIF " + famGB + ". Las bases de datos usan clasificaciones distintas."));
      }
    } else {
      // Plan B: GBIF no respondió o no encontró la especie; se muestran los datos de Pl@ntNet
      const dl = txEl("dl", "tx-dl");
      dl.append(txEl("dt", null, "Familia"), txEl("dd", null, r.familia), txEl("dt", null, "Género"), txEl("dd", null, r.genero));
      sTax.append(txEl("p", "tx-nota", "No se pudo obtener la clasificación completa de GBIF. Se muestran los datos de Pl@ntNet."), dl, fuente("Pl@ntNet"));
    }
    card.append(sTax);
    if (!e) return card; // mientras carga, no se dibuja el resto

    /* Distribución geográfica */
    const sDis = seccion("Distribución geográfica", e.distribucion ? "GBIF" : null);
    if (e.distribucion) {
      const tipo = e.distribucion.tipo === "rango" ? "Zonas descritas: " : "Países con más observaciones registradas (no equivale al área nativa): ";
      sDis.append(txEl("p", null, tipo + e.distribucion.lugares.join(", ") + "."));
    } else {
      sDis.append(txEl("p", "tx-nota", "Sin datos de distribución en las fuentes consultadas."));
    }
    card.append(sDis);

    /* Usos y toxicidad */
    const sUso = seccion("Usos y toxicidad", e.wiki ? "Wikipedia" : null);
    if (!e.wiki) {
      sUso.append(txEl("p", "tx-nota", "No se encontró un artículo de Wikipedia para esta especie. Consulta una fuente botánica especializada."));
    } else {
      sUso.append(txEl("p", "tx-resumen", e.wiki.resumen));
      const grupos = [
        ["toxica", "Se menciona toxicidad", "tx-uso tx-alerta"],
        ["medicinal", "Se menciona uso medicinal", "tx-uso"],
        ["comestible", "Se menciona uso alimentario", "tx-uso"],
        ["ornamental", "Se menciona uso ornamental", "tx-uso"],
      ];
      let hubo = false;
      grupos.forEach(([clave, titulo, clase]) => {
        const frases = e.usos[clave];
        if (!frases.length) return;
        hubo = true;
        const bloque = txEl("div", clase);
        bloque.append(txEl("strong", null, titulo));
        const ul = txEl("ul");
        frases.forEach((f) => ul.append(txEl("li", null, f)));
        bloque.append(ul);
        sUso.append(bloque);
      });
      if (!hubo) {
        sUso.append(txEl("p", "tx-nota", "El artículo no menciona usos ni toxicidad. Esto no significa que la planta sea segura."));
      }
      sUso.append(txEl("p", "tx-nota", "Son menciones tomadas automáticamente de Wikipedia, no una evaluación de seguridad. No consumas ni uses una planta por este resultado."));
      const a = txEl("a", null, "Leer el artículo en Wikipedia");
      a.href = e.wiki.url; a.target = "_blank"; a.rel = "noopener";
      sUso.append(a, txEl("span", "tx-nota", " (texto bajo licencia CC BY-SA)"));
    }
    card.append(sUso);

    /* Enlace a GBIF */
    if (e.gbif) {
      const pie = txEl("p", "tx-pie");
      const g = txEl("a", null, "Ver la especie en GBIF");
      g.href = "https://www.gbif.org/species/" + e.gbif.clave; g.target = "_blank"; g.rel = "noopener";
      pie.append(g);
      card.append(pie);
    }
    return card;
  }

  /* ---------- 9. FUNCIÓN PÚBLICA ---------- */
  // Dibuja primero las tarjetas con lo que ya sabe Pl@ntNet y las completa
  // cuando llegan GBIF y Wikipedia (así el usuario no espera con la pantalla vacía).
  function mostrarResultadosTaxonomicos(contenedor, resultados) {
    contenedor.replaceChildren(crearAdvertencia());
    const lista = txEl("div", "tx-lista");
    contenedor.append(lista);
    resultados.forEach((r) => {
      let tarjeta = construirTarjeta(r, null);
      lista.append(tarjeta);
      enriquecerResultado(r)
        .catch(() => ({ gbif: null, wiki: null, nombresGbif: [], distribucion: null, usos: null }))
        .then((e) => {
          const nueva = construirTarjeta(r, e);
          tarjeta.replaceWith(nueva);
          tarjeta = nueva;
        });
    });
  }

  window.Taxonomia = { mostrarResultadosTaxonomicos: mostrarResultadosTaxonomicos, enriquecerResultado: enriquecerResultado };
})();

/* ---------- EJEMPLO DE USO ----------
   const { resultados } = await identificarPlanta(archivo, organo);
   Taxonomia.mostrarResultadosTaxonomicos(document.getElementById("cards"), resultados);
   ------------------------------------ */
