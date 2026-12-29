import { IconoFlechaDerecha } from "./Iconos";

// Botones para pasar de página. Recibe el "paginador" de usePaginas.
export default function Paginas({ paginador, nombre = "resultados" }) {
  const { pagina, paginas, desde, total, porPagina, onIr } = paginador;
  if (total <= porPagina) return null;
  return (
    <nav className="flex flex-wrap items-center justify-between gap-2" aria-label={`Páginas de ${nombre}`}>
      <p className="cifras text-xs text-tinta-suave">
        {desde + 1} a {Math.min(desde + porPagina, total)} de {total} {nombre}
      </p>
      <div className="flex items-center gap-2">
        <button type="button" className="boton-secundario size-11 p-0" onClick={() => onIr(pagina - 1)} disabled={pagina === 1} aria-label="Página anterior">
          <IconoFlechaDerecha className="size-4 rotate-180" />
        </button>
        <span className="cifras min-w-20 text-center text-sm font-semibold" aria-live="polite">
          {pagina} de {paginas}
        </span>
        <button type="button" className="boton-secundario size-11 p-0" onClick={() => onIr(pagina + 1)} disabled={pagina === paginas} aria-label="Página siguiente">
          <IconoFlechaDerecha className="size-4" />
        </button>
      </div>
    </nav>
  );
}
