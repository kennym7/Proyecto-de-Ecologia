(function () {
  "use strict";
  const $ = (s) => document.querySelector(s);

  function estrellas(n) {
    return "★".repeat(n) + "☆".repeat(5 - n);
  }

  async function cargarResenas() {
    const lista = $("#resenas-lista");
    if (!lista) return;
    try {
      const r = await fetch(CONFIG.PROXY_URL.replace(/\/+$/, "") + "/resenas");
      const d = await r.json();
      lista.replaceChildren();
      if (!d.resenas || !d.resenas.length) {
        const p = document.createElement("p");
        p.textContent = "Aún no hay reseñas. ¡Sé el primero en comentar!";
        lista.append(p);
        return;
      }
      d.resenas.forEach((item) => {
        const art = document.createElement("article");
        art.style.cssText = "padding: 1rem 0; border-bottom: 1px solid rgba(128,128,128,0.25);";
        const cab = document.createElement("div");
        cab.style.cssText = "display:flex; align-items:center; gap:0.6rem; margin-bottom:0.4rem;";
        if (item.foto) {
          const img = document.createElement("img");
          img.src = item.foto;
          img.alt = "";
          img.style.cssText = "width:28px; height:28px; border-radius:50%;";
          cab.append(img);
        }
        const nom = document.createElement("strong");
        nom.textContent = item.nombre || "Usuario";
        const est = document.createElement("span");
        est.textContent = estrellas(item.puntuacion);
        est.style.color = "#eab308";
        cab.append(nom, est);

        const txt = document.createElement("p");
        txt.textContent = item.comentario;
        txt.style.margin = "0";
        art.append(cab, txt);
        lista.append(art);
      });
    } catch (e) {
      lista.textContent = "No se pudieron cargar las reseñas.";
    }
  }

  function actualizarFormulario(usuario) {
    const form = $("#resena-form");
    const aviso = $("#resena-aviso");
    if (!form || !aviso) return;
    form.hidden = !usuario;
    aviso.hidden = !!usuario;
  }

  document.addEventListener("DOMContentLoaded", () => {
    const form = $("#resena-form");
    const msg = $("#resena-msg");
    if (window.Cuenta) {
      actualizarFormulario(Cuenta.usuario());
      Cuenta.alCambiar(actualizarFormulario);
    }
    if (form) {
      form.addEventListener("submit", async (e) => {
        e.preventDefault();
        const puntuacion = Number($("#resena-puntos").value);
        const comentario = $("#resena-texto").value.trim();
        if (!comentario) return;
        msg.textContent = "Publicando…";
        try {
          await Cuenta.pedir("/resenas", { method: "POST", json: { puntuacion, comentario } });
          $("#resena-texto").value = "";
          msg.textContent = "¡Gracias por tu reseña!";
          cargarResenas();
        } catch (err) {
          msg.textContent = "No se pudo publicar la reseña. Inténtalo de nuevo.";
        }
      });
    }
    cargarResenas();
  });
})();
