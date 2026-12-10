/* Controlador: lectura y guardado de los módulos del sistema. */
const Datos = require('../models/datos.model');
const Bitacora = require('../models/bitacora.model');

/** GET /api/datos → { datos: { equipos: [...], bodega: [...], ... } } */
function obtener(_req, res) {
  res.json({ datos: Datos.obtenerTodo() });
}

/**
 * PUT /api/datos (solo administradores) con { cambios: { clave: { actualizar, eliminar } | { reemplazar } } }
 * → { ok, cambiados }. Solo se guardan los registros modificados, sin pisar los cambios de otros usuarios.
 */
function guardar(req, res) {
  if (!req.body || req.body.cambios === undefined) {
    // Versión anterior de la página: enviaba todos los módulos completos y podía borrar cambios ajenos.
    return res.status(409).json({ mensaje: 'La página está desactualizada. Recárguela (F5) y repita el último cambio.', recargar: true });
  }
  const cambiados = Datos.guardarCambios(req.body.cambios);
  if (cambiados.length) Bitacora.registrar(req.usuario.usuario, 'guardar-datos', cambiados.join(', '));
  res.json({ ok: true, cambiados });
}

module.exports = { obtener, guardar };
