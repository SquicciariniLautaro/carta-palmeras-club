// Ticketera de mentira (solo en el modo prueba): en vez del cuadro de impresión
// de Windows, muestra en pantalla el papel tal como saldría en el local, donde el
// acceso directo "Panel Palmeras" imprime y corta solo.
const CLASE = "papel-de-prueba";

// Los mismos estilos que usa la impresión (index.css), pero para la pantalla
function estilosDelTicket() {
  const reglas = [];
  const juntar = (lista, impresion) => {
    for (const r of lista) {
      if (r instanceof CSSMediaRule) juntar(r.cssRules, impresion || r.conditionText === "print");
      else if (r instanceof CSSStyleRule && impresion && r.selectorText.startsWith("#zona-impresion")) reglas.push(r.cssText.replaceAll("#zona-impresion", `.${CLASE}`));
      else if (r.cssRules && !(r instanceof CSSStyleRule)) juntar(r.cssRules, impresion);
    }
  };
  for (const hoja of document.styleSheets) juntar(hoja.cssRules, false);
  return reglas.join("\n");
}

function abrirVista() {
  let vista = document.getElementById("ticketera-de-prueba");
  if (vista) return vista;
  vista = document.createElement("dialog");
  vista.id = "ticketera-de-prueba";
  vista.setAttribute("aria-label", "Así sale por la ticketera");
  vista.innerHTML = `
    <style>
      ${estilosDelTicket()}
      #ticketera-de-prueba { margin: auto; width: min(360px, calc(100% - 24px)); max-height: 85dvh; padding: 0; border: 0; border-radius: 16px; background: #2b2320; color: #fff; }
      #ticketera-de-prueba::backdrop { background: rgb(0 0 0 / 0.5); }
      #ticketera-de-prueba header { position: sticky; top: 0; z-index: 1; padding: 14px 16px; background: #2b2320; }
      #ticketera-de-prueba header strong { display: block; }
      #ticketera-de-prueba header span { font-size: 12px; opacity: 0.8; }
      #ticketera-de-prueba header button { float: right; min-height: 40px; padding: 0 14px; border-radius: 10px; background: #fff; color: #222; font-weight: 600; cursor: pointer; }
      .${CLASE} { width: fit-content; max-width: calc(100% - 24px); margin: 0 auto 18px; background: #fff; color: #000; box-shadow: 0 4px 14px rgb(0 0 0 / 0.4); }
      .${CLASE} .ticket { max-width: 100%; box-sizing: border-box; }
    </style>
    <header>
      <button type="button">Cerrar</button>
      <strong>Así sale por la ticketera</strong>
      <span>Modo prueba: no se imprime nada.</span>
    </header>
    <div></div>`;
  // Se saca en el momento (el evento "close" llega después y podía llevarse un papel nuevo)
  const cerrar = () => {
    vista.close();
    vista.remove();
  };
  vista.querySelector("button").addEventListener("click", cerrar);
  vista.addEventListener("click", (e) => e.target === vista && cerrar());
  vista.addEventListener("cancel", cerrar); // Escape
  document.body.appendChild(vista);
  return vista;
}

window.print = () => {
  const zona = document.getElementById("zona-impresion");
  if (zona?.innerHTML) {
    const papel = document.createElement("div");
    papel.className = `${CLASE} ${zona.className}`;
    papel.innerHTML = zona.innerHTML;
    const vista = abrirVista();
    vista.lastElementChild.append(papel);
    if (!vista.open) vista.showModal();
  }
  setTimeout(() => window.dispatchEvent(new Event("afterprint")), 0);
};

// Borra el aviso "la comanda no sale sola" que haya dejado un cuadro de impresión anterior
localStorage.removeItem("palmeras.impresion.modo");
