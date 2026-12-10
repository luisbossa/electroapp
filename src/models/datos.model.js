/* Modelo: registros de los módulos (equipos, bodega, averías, ...).
   Cada módulo tiene su tabla; cada registro es una fila con su contenido JSON. */
const { db, transaccion } = require('../database/conexion');

/** Nombre que usa la interfaz → tabla de SQLite. */
const COLECCIONES = Object.freeze({
  equipos: 'equipos',
  bodega: 'bodega',
  ordenes: 'ordenes_trabajo',
  movimientos: 'movimientos_bodega',
  salidasEquipos: 'salidas_equipos',
  proveedores: 'proveedores',
  averias: 'averias',
  procedimientos: 'procedimientos',
  cronogramasPreventivos: 'cronogramas_preventivos',
  preventiveContracts: 'contratos_preventivos',
  ubicaciones: 'ubicaciones',
});

const sql = Object.fromEntries(Object.entries(COLECCIONES).map(([clave, tabla]) => [clave, {
  listar: db.prepare(`SELECT datos FROM ${tabla} ORDER BY posicion`),
  contar: db.prepare(`SELECT COUNT(*) AS total FROM ${tabla}`),
  vaciar: db.prepare(`DELETE FROM ${tabla}`),
  insertar: db.prepare(`INSERT INTO ${tabla} (posicion, id, datos) VALUES (?, ?, ?)`),
}]));

const leer = clave => sql[clave].listar.all().map(f => JSON.parse(f.datos));

/** Devuelve todos los módulos: { equipos: [...], bodega: [...], ... } */
function obtenerTodo() {
  return Object.fromEntries(Object.keys(COLECCIONES).map(clave => [clave, leer(clave)]));
}

function estaVacia() {
  return Object.keys(COLECCIONES).every(clave => sql[clave].contar.get().total === 0);
}

function reemplazar(clave, registros) {
  const s = sql[clave];
  s.vaciar.run();
  registros.forEach((r, i) => {
    const id = r && typeof r === 'object' && r.id != null ? String(r.id) : null;
    s.insertar.run(i, id, JSON.stringify(r));
  });
}

const errorDatos = mensaje => Object.assign(new Error(mensaje), { status: 400 });
const idDe = r => (r && typeof r === 'object' && r.id != null ? String(r.id) : null);

/**
 * Aplica sobre la lista guardada solo los registros que el cliente modificó:
 *  - actualizar: [{ registro, antesDe }] → reemplaza el registro con el mismo id o, si es nuevo,
 *    lo inserta antes del registro "antesDe" (o al final);
 *  - eliminar: [ids].
 * Los registros que el cliente no tocó se conservan, aunque otro usuario los haya cambiado.
 */
function aplicarCambios(lista, { actualizar = [], eliminar = [] }, clave) {
  if (!Array.isArray(actualizar) || !Array.isArray(eliminar)) throw errorDatos(`Cambios de "${clave}" no válidos.`);
  const borrar = new Set(eliminar.map(String));
  const resultado = lista.filter(r => !borrar.has(idDe(r)));
  for (const cambio of actualizar) {
    const registro = cambio?.registro, id = idDe(registro);
    if (id == null) throw errorDatos(`Un registro de "${clave}" no tiene id.`);
    const i = resultado.findIndex(r => idDe(r) === id);
    if (i >= 0) { resultado[i] = registro; continue; }
    const j = cambio.antesDe != null ? resultado.findIndex(r => idDe(r) === String(cambio.antesDe)) : -1;
    if (j >= 0) resultado.splice(j, 0, registro); else resultado.push(registro);
  }
  return resultado;
}

/**
 * Guarda en una única transacción los cambios enviados por la interfaz:
 * { clave: { actualizar, eliminar } } o { clave: { reemplazar: [...] } } (listas sin id, como ubicaciones).
 * Devuelve la lista de módulos modificados.
 */
function guardarCambios(cambios) {
  if (!cambios || typeof cambios !== 'object' || Array.isArray(cambios)) throw errorDatos('Datos no válidos.');
  const desconocida = Object.keys(cambios).find(clave => !COLECCIONES[clave]);
  if (desconocida) throw errorDatos(`Módulo desconocido: "${desconocida}".`);
  const cambiados = [];
  transaccion(() => {
    for (const [clave, cambio] of Object.entries(cambios)) {
      if (!cambio || typeof cambio !== 'object') throw errorDatos(`Cambios de "${clave}" no válidos.`);
      const actual = leer(clave);
      let nueva;
      if (cambio.reemplazar !== undefined) {
        if (!Array.isArray(cambio.reemplazar)) throw errorDatos(`"${clave}" debe ser una lista.`);
        nueva = cambio.reemplazar;
      } else {
        nueva = aplicarCambios(actual, cambio, clave);
      }
      if (JSON.stringify(nueva) === JSON.stringify(actual)) continue;
      reemplazar(clave, nueva);
      cambiados.push(clave);
    }
  });
  return cambiados;
}

module.exports = { COLECCIONES, obtenerTodo, estaVacia, guardarCambios };
