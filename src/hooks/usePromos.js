import { createContext, useContext } from "react";

// Promos cargadas por el Panel (con sus productos). Las usan la venta en caja,
// las cuentas abiertas y la cancha para mostrar los precios rebajados.
export const PromosContext = createContext([]);

export function usePromos() {
  return useContext(PromosContext);
}
