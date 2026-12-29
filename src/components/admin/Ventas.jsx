import { usePromos } from "../../hooks/usePromos";
import { estaVigente } from "../../lib/promos";
import { IconoBolsa, IconoCocina, IconoEtiqueta, IconoPelota } from "../ui/Iconos";
import Pestanas from "../ui/Pestanas";
import Cancha from "./Cancha";
import Carta from "./Carta";
import PedidosYVentas from "./PedidosYVentas";
import Promos from "./Promos";

// Todo lo que se vende en el día, en un solo lugar: mediodía, noche y cancha
export default function Ventas({ pestana, onPestana, datos, cargando, enCurso, actualizacion, onRecargarDatos, onCambioVentas }) {
  const vigentes = usePromos().filter((p) => estaVigente(p)).length;
  const comunes = { comidas: datos.comidas, categorias: datos.categorias, actualizacion, onCambio: onCambioVentas };
  return (
    <div className="space-y-5">
      <h1 className="sr-only">Ventas</h1>
      <Pestanas
        etiqueta="Secciones de Ventas"
        valor={pestana}
        onCambio={onPestana}
        opciones={[
          { id: "ventas", nombre: "Pedidos y ventas", Icono: IconoBolsa, numero: enCurso },
          { id: "cancha", nombre: "Cancha", Icono: IconoPelota },
          { id: "carta", nombre: "Comidas de la carta", Icono: IconoCocina },
          { id: "promos", nombre: "Promos", Icono: IconoEtiqueta, numero: vigentes },
        ]}
      />
      {pestana === "cancha" ? (
        <Cancha {...comunes} />
      ) : pestana === "carta" ? (
        <Carta datos={datos} cargando={cargando} onCambio={onRecargarDatos} />
      ) : pestana === "promos" ? (
        <Promos comidas={datos.comidas} onCambio={onRecargarDatos} />
      ) : (
        <PedidosYVentas {...comunes} />
      )}
    </div>
  );
}
