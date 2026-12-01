/* ==========================================================================
   api.js · Cliente de identificación de plantas (se ejecuta en el navegador)
   Flujo: validar archivo → comprimir → enviar al proxy → normalizar resultados
   IMPORTANTE: aquí NO va la API key. La key vive solo en el proxy (worker.js).
   ========================================================================== */

/* ---------- 1. CONFIGURACIÓN ---------- */
const CONFIG = {
  // Ruta del proxy: lo atiende _worker.js en el mismo dominio de la web
  PROXY_URL: "https://identificador-de-plantas.fapazav.workers.dev",  // URL de tu Worker de Cloudflare. "" = modo demostración
  GOOGLE_CLIENT_ID: "870001231414-3brb1i58gcluvbp4qvk5s4sg8lf25lma.apps.googleusercontent.com",  // ID de cliente de Google (para iniciar sesión). Déjalo así para desactivar las cuentas
  MAX_BYTES: 5 * 1024 * 1024,           // límite de 5 MB para el archivo original
  TIPOS_VALIDOS: ["image/jpeg", "image/png"],
  ORGANOS: ["leaf", "flower", "fruit", "bark"], // órganos que acepta Pl@ntNet
  LADO_MAX: 1280,                       // lado mayor (px) tras comprimir
  CALIDAD_JPEG: 0.85,                   // calidad de compresión (0 a 1)
  TIMEOUT_MS: 30000,                    // si el servidor no responde en 30 s, se cancela
  MAX_RESULTADOS: 3,                    // cuántas especies mostrar
};

/* Error propio: lleva un "codigo" para que la interfaz decida qué hacer
   y un "message" ya redactado en español, listo para mostrar al usuario. */
class ErrorIdentificacion extends Error {
  constructor(codigo, mensaje) {
    super(mensaje);
    this.name = "ErrorIdentificacion";
    this.codigo = codigo;
  }
}

/* ---------- 2. VALIDACIÓN DEL ARCHIVO ---------- */
async function validarArchivo(archivo) {
  if (!archivo) {
    throw new ErrorIdentificacion("sin_archivo", "Elige una imagen primero.");
  }
  // Tipo MIME declarado por el navegador
  if (!CONFIG.TIPOS_VALIDOS.includes(archivo.type)) {
    throw new ErrorIdentificacion("formato", "Formato no válido. Usa una imagen JPG o PNG.");
  }
  if (archivo.size === 0) {
    throw new ErrorIdentificacion("archivo_vacio", "El archivo está vacío. Elige otra imagen.");
  }
  if (archivo.size > CONFIG.MAX_BYTES) {
    const mb = (archivo.size / 1024 / 1024).toFixed(1);
    throw new ErrorIdentificacion("tamano", "La imagen pesa " + mb + " MB. El máximo es 5 MB.");
  }
  // El tipo MIME se puede falsear cambiando la extensión, así que además se
  // revisan los primeros bytes del archivo (la "firma" real del formato).
  const cabecera = new Uint8Array(await archivo.slice(0, 4).arrayBuffer());
  const esJpg = cabecera[0] === 0xff && cabecera[1] === 0xd8 && cabecera[2] === 0xff;
  const esPng = cabecera[0] === 0x89 && cabecera[1] === 0x50 && cabecera[2] === 0x4e && cabecera[3] === 0x47;
  if (!esJpg && !esPng) {
    throw new ErrorIdentificacion("formato", "El archivo no parece ser una imagen JPG o PNG válida.");
  }
}

/* ---------- 3. COMPRESIÓN DE LA IMAGEN ---------- */
// Reduce la foto en el propio dispositivo: sube más rápido, gasta menos datos
// móviles y la API responde antes. Siempre devuelve un JPG.
async function comprimirImagen(archivo) {
  let bitmap;
  try {
    // createImageBitmap respeta la orientación EXIF, así las fotos del celular no salen giradas
    bitmap = await createImageBitmap(archivo);
  } catch (e) {
    throw new ErrorIdentificacion("imagen_ilegible", "No se pudo leer la imagen. Prueba con otra foto.");
  }
  // Nunca se amplía: si la foto ya es pequeña, la escala se queda en 1
  const escala = Math.min(1, CONFIG.LADO_MAX / Math.max(bitmap.width, bitmap.height));
  const ancho = Math.round(bitmap.width * escala);
  const alto = Math.round(bitmap.height * escala);

  const lienzo = document.createElement("canvas");
  lienzo.width = ancho;
  lienzo.height = alto;
  const ctx = lienzo.getContext("2d");
  ctx.fillStyle = "#ffffff";            // fondo blanco: los PNG transparentes no quedan negros al pasar a JPG
  ctx.fillRect(0, 0, ancho, alto);
  ctx.drawImage(bitmap, 0, 0, ancho, alto);
  bitmap.close();                       // libera memoria

  return new Promise((resolver, rechazar) => {
    lienzo.toBlob(
      (blob) => (blob ? resolver(blob) : rechazar(new ErrorIdentificacion("compresion", "No se pudo preparar la imagen."))),
      "image/jpeg",
      CONFIG.CALIDAD_JPEG
    );
  });
}

/* ---------- 4. TRADUCCIÓN DE ERRORES HTTP ---------- */
function errorPorEstado(estado) {
  if (estado === 429) {
    return new ErrorIdentificacion("cuota", "Se agotó la cuota diaria de identificaciones. Vuelve a intentarlo mañana.");
  }
  if (estado === 404) {
    // Pl@ntNet responde 404 cuando no reconoce ninguna especie en la foto
    return new ErrorIdentificacion("no_reconocida", "No se reconoció ninguna planta. Prueba con una foto más cercana, enfocada y con buena luz.");
  }
  if (estado === 400 || estado === 413 || estado === 415) {
    return new ErrorIdentificacion("imagen_invalida", "El servidor no aceptó la imagen. Prueba con otra foto JPG o PNG.");
  }
  if (estado === 403) {
    return new ErrorIdentificacion("configuracion", "El servicio rechazó la petición. Recarga la página e inténtalo de nuevo.");
  }
  return new ErrorIdentificacion("servidor", "El servicio no está disponible ahora. Inténtalo de nuevo en unos minutos.");
}

/* ---------- 5. FUNCIÓN PRINCIPAL: IDENTIFICAR ---------- */
async function identificarPlanta(archivo, organo = "leaf") {
  await validarArchivo(archivo);

  // Si olvidaste cambiar la URL de ejemplo, se avisa en lugar de fallar de forma confusa
  if (CONFIG.PROXY_URL.includes("TU-WORKER")) {
    throw new ErrorIdentificacion("configuracion", "Falta configurar PROXY_URL en js/api.js con la URL de tu Worker de Cloudflare.");
  }

  // Si el órgano no es válido se usa "auto" (Pl@ntNet lo detecta solo)
  if (!CONFIG.ORGANOS.includes(organo)) organo = "auto";

  if (!navigator.onLine) {
    throw new ErrorIdentificacion("sin_conexion", "Sin conexión. Revisa tu internet e inténtalo de nuevo.");
  }

  const foto = await comprimirImagen(archivo);

  // multipart/form-data: "images" es el archivo y "organs" indica qué parte de la planta es.
  // No se escribe el encabezado Content-Type a mano: el navegador lo añade con su "boundary".
  const datos = new FormData();
  datos.append("images", foto, "foto.jpg");
  datos.append("organs", organo);

  // AbortController permite cancelar la petición si tarda demasiado
  const control = new AbortController();
  const temporizador = setTimeout(() => control.abort(), CONFIG.TIMEOUT_MS);

  let respuesta;
  try {
    // Si hay sesión iniciada, el token viaja en el encabezado y el Worker guarda la identificación en la cuenta
    const token = window.Cuenta ? Cuenta.token() : null;
    respuesta = await fetch(CONFIG.PROXY_URL, {
      method: "POST", body: datos, signal: control.signal,
      headers: token ? { Authorization: "Bearer " + token } : undefined,
    });
  } catch (e) {
    if (e.name === "AbortError") {
      throw new ErrorIdentificacion("tiempo_agotado", "El servicio tardó demasiado en responder. Inténtalo de nuevo.");
    }
    // fetch solo falla aquí por problemas de red (o por CORS mal configurado en el proxy)
    console.error("Falló la llamada al proxy:", CONFIG.PROXY_URL, e, "Si tu internet funciona, revisa la URL del Worker y ORIGENES_PERMITIDOS (CORS).");
    throw new ErrorIdentificacion("sin_conexion", "No se pudo conectar con el servicio. Revisa tu internet e inténtalo de nuevo.");
  } finally {
    clearTimeout(temporizador);
  }

  if (!respuesta.ok) {
    const tipo = respuesta.headers.get("Content-Type") || "";
    if (respuesta.status === 404 && !tipo.includes("json")) {
      // La ruta no existe (la URL del proxy está mal): no es un problema de la foto
      throw new ErrorIdentificacion("configuracion", "No se encontró el servicio de identificación. Revisa PROXY_URL en js/api.js.");
    }
    throw errorPorEstado(respuesta.status);
  }

  let json;
  try {
    json = await respuesta.json();
  } catch (e) {
    throw new ErrorIdentificacion("servidor", "La respuesta del servicio no es válida. Inténtalo de nuevo.");
  }
  return normalizarRespuesta(json);
}

/* ---------- 6. NORMALIZAR LA RESPUESTA ---------- */
// Convierte el JSON de Pl@ntNet en un formato simple y estable para la interfaz.
// Si algún día cambias de API (por ejemplo a Plant.id), solo se modifica esta función.
function normalizarRespuesta(json) {
  const crudos = (json.results || []).slice(0, CONFIG.MAX_RESULTADOS);
  if (crudos.length === 0) {
    throw errorPorEstado(404);
  }
  const resultados = crudos.map((r) => {
    const sp = r.species || {};
    const porcentaje = Math.round((r.score || 0) * 100);
    return {
      cientifico: sp.scientificNameWithoutAuthor || sp.scientificName || "Especie sin nombre",
      comun: (sp.commonNames && sp.commonNames[0]) || "Sin nombre común registrado",
      comunes: (sp.commonNames || []).slice(0, 3),  // lista completa (la usa taxonomia.js)
      familia: sp.family ? sp.family.scientificNameWithoutAuthor : "No disponible",
      genero: sp.genus ? sp.genus.scientificNameWithoutAuthor : "No disponible",
      porcentaje: porcentaje,
      nivel: etiquetaConfianza(porcentaje),
      imagenes: (r.images || []).slice(0, 3).map((i) => (i.url && (i.url.m || i.url.s)) || "").filter(Boolean),
    };
  });
  return { resultados: resultados, restantes: json.remainingIdentificationRequests };
}

// Texto para acompañar al porcentaje (así el nivel no depende solo del color de la barra)
function etiquetaConfianza(porcentaje) {
  if (porcentaje >= 70) return "alta";
  if (porcentaje >= 40) return "media";
  return "baja";
}

/* ---------- 7. EJEMPLO DE USO (conectar con tu botón "Identificar") ----------
   boton.addEventListener("click", async () => {
     boton.disabled = true;
     boton.textContent = "Analizando…";                  // estado de carga
     try {
       const { resultados } = await identificarPlanta(archivoElegido, organoElegido);
       mostrarResultados(resultados);                    // tu función que dibuja las tarjetas
     } catch (e) {
       mostrarMensaje(e.message);                        // mensaje en español, ya listo
       // e.codigo: "formato", "tamano", "sin_conexion", "cuota", "no_reconocida", ...
     } finally {
       boton.disabled = false;
       boton.textContent = "Identificar planta";
     }
   });
   ------------------------------------------------------------------------- */
