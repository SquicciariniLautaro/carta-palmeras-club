// Imita lo que el panel usa de la API de Supabase (PostgREST) sobre la base de
// mentira. Corre el SQL real con los mismos roles y permisos que en producción.
const id = (x) => `"${String(x).replaceAll('"', '""')}"`;
const MAX_FILAS = 1000; // como Supabase: corta ahí sin avisar

// "id, nombre, ventas!inner(numero, pagos(monto))" → árbol
function leerColumnas(texto) {
  let i = 0;
  const lista = () => {
    const salida = [];
    let nombre = "";
    const guardar = () => {
      if (nombre.trim()) salida.push({ columna: nombre.trim() });
      nombre = "";
    };
    for (; i < texto.length; i++) {
      const c = texto[i];
      if (c === ",") guardar();
      else if (c === "(") {
        i++;
        const [tabla, modo] = nombre.trim().split("!");
        nombre = "";
        salida.push({ tabla, inner: modo === "inner", hijos: lista() });
      } else if (c === ")") {
        guardar();
        return salida;
      } else nombre += c;
    }
    guardar();
    return salida;
  };
  return lista();
}

// Parte por comas sin romper lo que está entre paréntesis o comillas
function partir(texto) {
  const partes = [];
  let nivel = 0;
  let comillas = false;
  let actual = "";
  for (const c of texto) {
    if (c === '"') comillas = !comillas;
    if (!comillas && c === "(") nivel++;
    if (!comillas && c === ")") nivel--;
    if (c === "," && nivel === 0 && !comillas) {
      partes.push(actual);
      actual = "";
    } else actual += c;
  }
  if (actual) partes.push(actual);
  return partes;
}

const OPERADORES = { eq: "=", neq: "<>", gt: ">", gte: ">=", lt: "<", lte: "<=", like: "like", ilike: "ilike" };

function condicion(alias, columna, expresion, valores) {
  if (expresion.startsWith("not.")) return `not (${condicion(alias, columna, expresion.slice(4), valores)})`;
  const corte = expresion.indexOf(".");
  const op = expresion.slice(0, corte);
  const valor = expresion.slice(corte + 1);
  const campo = `${alias}.${id(columna)}`;
  const literal = (v) => `'${v.replace(/^"(.*)"$/s, "$1").replaceAll("'", "''")}'`;
  if (op === "is") return `${campo} is ${/^(null|true|false)$/.test(valor) ? valor : "null"}`;
  if (op === "in") {
    const lista = partir(valor.slice(1, -1));
    return lista.length ? `${campo} in (${lista.map(literal).join(",")})` : "false";
  }
  if (!OPERADORES[op]) throw new Error(`El modo prueba no conoce el filtro "${op}"`);
  return `${campo} ${OPERADORES[op]} ${literal(op.includes("like") ? valor.replaceAll("*", "%") : valor)}`;
}

function grupo(alias, une, texto) {
  const partes = partir(texto.slice(1, -1)).map((p) => {
    const m = p.match(/^(and|or)(\(.*\))$/s);
    if (m) return grupo(alias, m[1], m[2]);
    const corte = p.indexOf(".");
    return condicion(alias, p.slice(0, corte), p.slice(corte + 1));
  });
  return `(${partes.join(` ${une} `)})`;
}

const orden = (alias, texto) =>
  partir(texto)
    .map((p) => {
      const [col, ...resto] = p.split(".");
      return `${alias}.${id(col)}${resto.includes("desc") ? " desc" : " asc"}${resto.includes("nullsfirst") ? " nulls first" : ""}${resto.includes("nullslast") ? " nulls last" : ""}`;
    })
    .join(", ");

export function crearApi(db) {
  let relaciones = null;
  const funciones = new Map();

  // Claves foráneas: de qué tabla a qué tabla y por qué columna
  async function leerRelaciones(tx) {
    relaciones ??= (
      await tx.query(`select c.conrelid::regclass::text as de, c.confrelid::regclass::text as a, x.attname as col, y.attname as ref
                        from pg_constraint c join pg_attribute x on x.attrelid = c.conrelid and x.attnum = c.conkey[1]
                        join pg_attribute y on y.attrelid = c.confrelid and y.attnum = c.confkey[1]
                       where c.contype = 'f'`)
    ).rows.map((r) => ({ ...r, de: r.de.replace("public.", ""), a: r.a.replace("public.", "") }));
    return relaciones;
  }

  // Arma el "select" con las tablas relacionadas adentro
  function consulta({ origen, tabla, columnas, params, prefijo = "", alias = "t0", extra = null }) {
    const campos = [];
    const donde = extra ? [extra] : [];
    let n = 0;
    for (const c of columnas) {
      if (c.columna === "*") campos.push(`${alias}.*`);
      else if (c.columna) campos.push(`${alias}.${id(c.columna)}`);
      else {
        const uno = relaciones.find((r) => r.de === tabla && r.a === c.tabla);
        const muchos = relaciones.find((r) => r.de === c.tabla && r.a === tabla);
        if (!uno && !muchos) throw new Error(`No hay relación entre ${tabla} y ${c.tabla}`);
        const hijo = `${alias}_${n++}`;
        const une = uno ? `${hijo}.${id(uno.ref)} = ${alias}.${id(uno.col)}` : `${hijo}.${id(muchos.col)} = ${alias}.${id(muchos.ref)}`;
        const sql = consulta({ origen: `public.${id(c.tabla)}`, tabla: c.tabla, columnas: c.hijos, params, prefijo: `${prefijo}${c.tabla}.`, alias: hijo, extra: une });
        campos.push(uno ? `(select to_json(x) from (${sql} limit 1) x) as ${id(c.tabla)}` : `(select coalesce(json_agg(x), '[]') from (${sql}) x) as ${id(c.tabla)}`);
        if (c.inner) donde.push(`exists (${sql})`);
      }
    }
    let ordenar = "";
    let limite = "";
    for (const [clave, valor] of params) {
      if (!clave.startsWith(prefijo)) continue;
      const corta = clave.slice(prefijo.length);
      if (corta.includes(".") || ["select", "columns", "on_conflict"].includes(corta)) continue;
      if (corta === "order") ordenar = ` order by ${orden(alias, valor)}`;
      else if (corta === "limit") limite += ` limit ${Number(valor)}`;
      else if (corta === "offset") limite += ` offset ${Number(valor)}`;
      else if (corta === "or" || corta === "and") donde.push(grupo(alias, corta, valor));
      else donde.push(condicion(alias, corta, valor));
    }
    return `select ${campos.join(", ") || "1"} from ${origen} ${alias}${donde.length ? ` where ${donde.join(" and ")}` : ""}${ordenar}${limite}`;
  }

  async function llamar(tx, nombre, datos) {
    if (!funciones.has(nombre)) {
      const { rows } = await tx.query(
        `select p.proretset as varias, p.prorettype::regtype::text as devuelve, p.proargnames as nombres,
                (select array_agg(format_type(x, null) order by n) from unnest(p.proargtypes) with ordinality as u (x, n)) as tipos
           from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = $1`, [nombre]);
      if (!rows[0]) throw Object.assign(new Error(`No existe la función ${nombre}`), { code: "PGRST202" });
      funciones.set(nombre, rows[0]);
    }
    const f = funciones.get(nombre);
    const valores = [];
    const args = Object.entries(datos).map(([clave, valor]) => {
      const tipo = f.tipos?.[f.nombres.indexOf(clave)];
      if (!tipo) throw Object.assign(new Error(`${nombre} no recibe "${clave}"`), { code: "PGRST202" });
      valores.push(valor === null ? null : tipo === "jsonb" || typeof valor === "object" ? JSON.stringify(valor) : String(valor));
      return `${id(clave)} := ($${valores.length}::text)::${tipo}`;
    });
    const { rows } = await tx.query(
      f.varias ? `select coalesce(json_agg(x), '[]')::text as r from public.${id(nombre)}(${args}) x` : `select to_json(public.${id(nombre)}(${args}))::text as r`, valores);
    return f.devuelve === "void" ? null : rows[0].r;
  }

  // Devuelve { estado, cuerpo (texto JSON), encabezados }
  return async function atender({ metodo, ruta, params, cuerpo, encabezados, usuario }) {
    try {
      return await db.transaction(async (tx) => {
        await tx.exec(`set local role ${usuario ? "authenticated" : "anon"}; set local timezone = 'UTC';
          select set_config('prueba.uid', '${usuario?.id ?? ""}', true), set_config('prueba.email', '${usuario?.email ?? ""}', true);`);
        if (ruta.startsWith("rpc/")) return { estado: 200, cuerpo: await llamar(tx, ruta.slice(4), cuerpo ? JSON.parse(cuerpo) : {}) };

        await leerRelaciones(tx);
        const prefer = encabezados.prefer ?? "";
        const uno = (encabezados.accept ?? "").includes("vnd.pgrst.object");
        const columnas = leerColumnas(params.get("select") || "*");
        const tabla = ruta;
        const T = `public.${id(tabla)}`;
        const lista = [...params];
        let sql;
        let cuantos = null;

        if (metodo === "GET" || metodo === "HEAD") {
          sql = consulta({ origen: T, tabla, columnas, params: lista });
          if (prefer.includes("count=exact")) {
            const sin = lista.filter(([k]) => !["limit", "offset", "order"].includes(k));
            cuantos = (await tx.query(`select count(*)::int as n from (${consulta({ origen: T, tabla, columnas, params: sin })}) x`)).rows[0].n;
          }
          if (metodo === "HEAD") return { estado: 200, cuerpo: "", encabezados: { "Content-Range": `*/${cuantos}` } };
        } else {
          const filtros = lista.filter(([k]) => !["select", "columns", "on_conflict"].includes(k));
          const donde = () => consulta({ origen: T, tabla, columnas: [{ columna: "*" }], params: filtros }).split(" where ")[1] ?? "true";
          const volver = prefer.includes("return=representation");
          let cambio;
          if (metodo === "DELETE") cambio = `delete from ${T} t0 where ${donde()}`;
          else {
            const datos = JSON.parse(cuerpo);
            const filas = Array.isArray(datos) ? datos : [datos];
            const cols = [...new Set(filas.flatMap(Object.keys))].map(id);
            const json = `'${JSON.stringify(filas).replaceAll("'", "''")}'`;
            if (metodo === "PATCH") {
              cambio = `update ${T} t0 set ${cols.map((c) => `${c} = n.${c}`).join(", ")} from json_populate_recordset(null::${T}, ${json}) n where ${donde()}`;
            } else {
              cambio = `insert into ${T} (${cols}) select ${cols} from json_populate_recordset(null::${T}, ${json})`;
              if (prefer.includes("merge-duplicates")) {
                const clave =
                  params.get("on_conflict")?.split(",").map(id) ??
                  (await tx.query(`select a.attname from pg_index i join pg_attribute a on a.attrelid = i.indrelid and a.attnum = any(i.indkey) where i.indrelid = '${T}'::regclass and i.indisprimary`)).rows.map((r) => id(r.attname));
                const resto = cols.filter((c) => !clave.includes(c));
                cambio += ` on conflict (${clave}) do ${resto.length ? `update set ${resto.map((c) => `${c} = excluded.${c}`).join(", ")}` : "nothing"}`;
              }
            }
          }
          if (!volver) {
            await tx.exec(cambio);
            return { estado: metodo === "POST" ? 201 : 204, cuerpo: "" };
          }
          const filas = (await tx.query(`${cambio} returning ${metodo === "POST" ? "" : "t0."}*`)).rows;
          const json = `'${JSON.stringify(filas).replaceAll("'", "''")}'`;
          sql = consulta({ origen: `json_populate_recordset(null::${T}, ${json})`, tabla, columnas, params: [] });
        }

        const { rows } = await tx.query(`select x::text as f from (select to_json(q) as x from (${sql}) q limit ${MAX_FILAS}) y`);
        const enc = cuantos === null ? {} : { "Content-Range": `0-${rows.length}/${cuantos}` };
        if (uno) {
          if (rows.length !== 1) return { estado: 406, cuerpo: JSON.stringify({ code: "PGRST116", message: "Cannot coerce the result to a single JSON object", details: `The result contains ${rows.length} rows`, hint: null }) };
          return { estado: 200, cuerpo: rows[0].f, encabezados: enc };
        }
        return { estado: 200, cuerpo: `[${rows.map((r) => r.f).join(",")}]`, encabezados: enc };
      });
    } catch (e) {
      console.error(`[base de prueba] ${metodo} ${ruta}: ${e.message}`);
      return { estado: e.code === "PGRST202" ? 404 : 400, cuerpo: JSON.stringify({ code: e.code ?? "XX000", message: e.message, details: e.detail ?? null, hint: e.hint ?? null }) };
    }
  };
}
