// Un número importante con su título y una aclaración
export default function Dato({ titulo, valor, detalle, tono = "", destacado = false, className = "" }) {
  return (
    <div className={`tarjeta min-w-0 p-4 ${destacado ? "border-2 border-tinta" : ""} ${className}`}>
      <p className="text-xs text-tinta-suave">{titulo}</p>
      <p className={`cifras mt-1 break-words text-lg font-bold leading-tight sm:text-xl ${tono}`}>{valor}</p>
      {detalle && <p className="mt-1 text-xs text-tinta-suave">{detalle}</p>}
    </div>
  );
}
