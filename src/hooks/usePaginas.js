import { useState } from "react";

// Parte una lista en páginas. "reinicio" cambia cuando cambian los filtros:
// ahí se vuelve a la primera página.
export function usePaginas(lista, porPagina = 10, reinicio = "") {
  const [estado, setEstado] = useState({ reinicio, pagina: 1 });
  const paginas = Math.max(1, Math.ceil(lista.length / porPagina));
  const pagina = Math.min(estado.reinicio === reinicio ? estado.pagina : 1, paginas);
  const desde = (pagina - 1) * porPagina;
  return {
    visibles: lista.slice(desde, desde + porPagina),
    paginador: { pagina, paginas, desde, total: lista.length, porPagina, onIr: (n) => setEstado({ reinicio, pagina: n }) },
  };
}
