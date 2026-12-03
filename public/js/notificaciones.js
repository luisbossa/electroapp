/* Notificaciones tipo toast.
   - notificar(tipo, titulo, mensaje?): muestra un aviso. tipo: 'agregado' | 'actualizado' | 'eliminado' | 'error' | 'info'.
   - Avisos automáticos: se interceptan las funciones de guardado (saveData, saveCronogramasData,
     savePreventiveContracts, saveUsuarios) y se comparan los datos antes y después para saber qué
     registros se agregaron, editaron o eliminaron. Si una validación falla o se cancela, no hay cambios
     y no se muestra nada.
   Debe cargarse después de adaptador-servidor.js (que reemplaza esas funciones). */
(() => {
  /* ---------- Toasts ---------- */
  const DURACION_MS = 4000;
  const ESTILOS = {
    agregado: { icono: 'circle-plus', clase: 'toast--agregado' },
    actualizado: { icono: 'pencil-line', clase: 'toast--actualizado' },
    eliminado: { icono: 'trash-2', clase: 'toast--eliminado' },
    error: { icono: 'circle-alert', clase: 'toast--error' },
    info: { icono: 'info', clase: 'toast--info' },
  };
  let contenedor = null;

  function obtenerContenedor() {
    if (contenedor?.isConnected) return contenedor;
    contenedor = document.createElement('div');
    contenedor.className = 'toasts no-imprimir';
    contenedor.setAttribute('aria-live', 'polite');
    document.body.appendChild(contenedor);
    return contenedor;
  }

  function cerrarToast(toast) {
    if (!toast || toast.dataset.cerrando) return;
    toast.dataset.cerrando = '1';
    toast.classList.add('toast--saliendo');
    setTimeout(() => toast.remove(), 220);
  }

  function notificar(tipo, titulo, mensaje = '') {
    const estilo = ESTILOS[tipo] || ESTILOS.info;
    const toast = document.createElement('div');
    toast.className = `toast ${estilo.clase}`;
    toast.setAttribute('role', tipo === 'error' ? 'alert' : 'status');
    toast.style.setProperty('--toast-duracion', `${DURACION_MS}ms`);
    toast.innerHTML = `
      <span class="toast-icono"><i data-lucide="${estilo.icono}"></i></span>
      <div class="toast-texto">
        <p class="toast-titulo"></p>
        ${mensaje ? '<p class="toast-mensaje"></p>' : ''}
      </div>
      <button type="button" class="toast-cerrar" aria-label="Cerrar"><i data-lucide="x"></i></button>
      <span class="toast-progreso"></span>`;
    toast.querySelector('.toast-titulo').textContent = titulo;
    if (mensaje) toast.querySelector('.toast-mensaje').textContent = mensaje;
    toast.querySelector('.toast-cerrar').addEventListener('click', () => cerrarToast(toast));

    const lista = obtenerContenedor();
    lista.appendChild(toast);
    // Máximo 4 a la vez: se cierran los más antiguos que aún no estén cerrándose.
    const abiertos = [...lista.children].filter(t => !t.dataset.cerrando);
    abiertos.slice(0, Math.max(0, abiertos.length - 4)).forEach(cerrarToast);
    window.lucide?.createIcons();

    // Se pausa mientras el mouse está encima.
    let restante = DURACION_MS, inicio = Date.now(), timer = setTimeout(() => cerrarToast(toast), restante);
    toast.addEventListener('mouseenter', () => { clearTimeout(timer); restante -= Date.now() - inicio; toast.classList.add('toast--pausado'); });
    toast.addEventListener('mouseleave', () => { inicio = Date.now(); timer = setTimeout(() => cerrarToast(toast), Math.max(restante, 800)); toast.classList.remove('toast--pausado'); });
    return toast;
  }

  window.notificar = notificar;

  /* ---------- Detección de cambios ---------- */
  // Cada colección: cómo leerla, nombre en singular/plural, género (para "agregado/agregada") y
  // qué campo identifica al registro en el mensaje. El orden define la prioridad: si una acción
  // cambia varias colecciones (p. ej. resolver una avería cambia el equipo), se informa la primera.
  const COLECCIONES = [
    { clave: 'averias', leer: () => averias, uno: 'Reporte de avería', varios: 'reportes de avería', f: false, id: r => r.numero },
    { clave: 'salidas', leer: () => salidasEquipos, uno: 'Salida de equipo', varios: 'salidas de equipo', f: true, id: r => r.activo },
    { clave: 'ordenes', leer: () => ordenes, uno: 'Orden de trabajo', varios: 'órdenes de trabajo', f: true, id: r => r.numero },
    { clave: 'contratos', leer: () => procedimientos.flatMap(p => (p.contratos || []).map(c => ({ ...c, id: `${p.id}::${c.id}` }))), uno: 'Contrato', varios: 'contratos', f: false, id: r => r.numero },
    // El procedimiento se compara sin sus contratos (estos ya tienen su propio aviso).
    { clave: 'procedimientos', leer: () => procedimientos.map(({ contratos, ...p }) => p), uno: 'Procedimiento', varios: 'procedimientos', f: false, id: r => r.numero },
    { clave: 'equipos', leer: () => equipos, uno: 'Equipo', varios: 'equipos', f: false, id: r => r.activo },
    { clave: 'bodega', leer: () => bodega, uno: 'Repuesto', varios: 'repuestos', f: false, id: r => r.parte },
    { clave: 'proveedores', leer: () => proveedores, uno: 'Proveedor', varios: 'proveedores', f: false, id: r => r.nombre },
    { clave: 'cronogramas', leer: () => cronogramasPreventivos, uno: 'Cronograma', varios: 'cronogramas', f: false, id: r => r.nombre },
    { clave: 'preventivos', leer: () => preventiveContracts, uno: 'Contrato preventivo', varios: 'contratos preventivos', f: false, id: r => r.number },
    { clave: 'ubicaciones', leer: () => ubicaciones.map(u => ({ id: u })), uno: 'Ubicación', varios: 'ubicaciones', f: true, id: r => r.id },
    { clave: 'usuarios', leer: () => usuarios.map(({ password, ...u }) => u), uno: 'Usuario', varios: 'usuarios', f: false, id: r => r.usuario },
    { clave: 'movimientos', leer: () => movimientos, uno: 'Movimiento de bodega', varios: 'movimientos de bodega', f: false, id: () => '' },
  ];

  function fotografiar(col) {
    const mapa = new Map();
    let lista = [];
    try { lista = col.leer() || []; } catch { return mapa; }
    lista.forEach((r, i) => {
      const id = r && typeof r === 'object' && r.id != null ? String(r.id) : `#${i}`;
      mapa.set(id, { json: JSON.stringify(r), registro: r });
    });
    return mapa;
  }

  let anterior = new Map();
  function fotografiarTodo(soloClave) {
    COLECCIONES.forEach(col => { if (!soloClave || col.clave === soloClave) anterior.set(col.clave, fotografiar(col)); });
  }

  function compararColeccion(col) {
    const antes = anterior.get(col.clave) || new Map();
    const ahora = fotografiar(col);
    const cambios = { agregado: [], actualizado: [], eliminado: [] };
    ahora.forEach((v, id) => {
      const previo = antes.get(id);
      if (!previo) cambios.agregado.push(v.registro);
      else if (previo.json !== v.json) cambios.actualizado.push(v.registro);
    });
    antes.forEach((v, id) => { if (!ahora.has(id)) cambios.eliminado.push(v.registro); });
    anterior.set(col.clave, ahora);
    return cambios;
  }

  // Solo se avisa de cambios hechos por el usuario (clic o tecla recientes), no de ajustes
  // automáticos que algunas pantallas guardan al dibujarse.
  let ultimaInteraccion = 0;
  ['pointerdown', 'keydown', 'submit'].forEach(ev =>
    document.addEventListener(ev, () => { ultimaInteraccion = Date.now(); }, true));
  const hayInteraccionReciente = () => Date.now() - ultimaInteraccion < 20000;

  function participio(tipo, femenino, plural) {
    const base = { agregado: 'agregad', actualizado: 'actualizad', eliminado: 'eliminad' }[tipo];
    return base + (femenino ? 'a' : 'o') + (plural ? 's' : '');
  }

  function revisarCambios() {
    const avisar = hayInteraccionReciente();
    let avisado = false;
    for (const col of COLECCIONES) {
      const cambios = compararColeccion(col);
      if (!avisar || avisado) continue;
      for (const tipo of ['eliminado', 'agregado', 'actualizado']) {
        const lista = cambios[tipo];
        if (!lista.length) continue;
        const accion = participio(tipo, col.f, lista.length > 1);
        const titulo = lista.length > 1
          ? `${lista.length} ${col.varios} ${accion}`
          : `${col.uno} ${accion}`;
        const identificador = lista.length === 1 ? String(col.id(lista[0]) || '').trim() : '';
        notificar(tipo, titulo, identificador);
        avisado = true;
        break;
      }
    }
  }

  // Intercepta una función global de guardado. Las llamadas anidadas (una función de guardado que
  // llama a otra) se comparan una sola vez, al terminar la más externa.
  let profundidad = 0;
  function interceptar(nombre) {
    const original = window[nombre];
    if (typeof original !== 'function' || original.interceptada) return;
    window[nombre] = Object.assign(function (...args) {
      profundidad++;
      try { return original.apply(this, args); }
      finally { if (--profundidad === 0) revisarCambios(); }
    }, { interceptada: true });
  }
  const interceptarGuardado = () =>
    ['saveData', 'saveCronogramasData', 'savePreventiveContracts', 'saveUsuarios'].forEach(interceptar);
  interceptarGuardado();
  /** El adaptador la llama si vuelve a las funciones locales (servidor no disponible). */
  window.interceptarGuardado = interceptarGuardado;

  // checkAtrasosSalidas marca solas las salidas vencidas como "Atrasado" al dibujar la pantalla:
  // ese cambio automático se incorpora a la base sin avisar (salvo que el usuario también haya
  // modificado esa salida, en cuyo caso se avisa del cambio del usuario).
  const checkAtrasosOriginal = window.checkAtrasosSalidas;
  if (typeof checkAtrasosOriginal === 'function') {
    const colSalidas = COLECCIONES.find(c => c.clave === 'salidas');
    window.checkAtrasosSalidas = function (...args) {
      const antes = fotografiar(colSalidas);
      const r = checkAtrasosOriginal.apply(this, args);
      const base = anterior.get('salidas');
      if (base) fotografiar(colSalidas).forEach((v, id) => {
        const previo = antes.get(id);
        if (previo && previo.json !== v.json && base.get(id)?.json === previo.json) base.set(id, v);
      });
      return r;
    };
  }

  // Al redibujar la lista de usuarios con lo que devuelve el servidor se toma como nueva base.
  const renderUsuariosOriginal = window.renderUsuarios;
  if (typeof renderUsuariosOriginal === 'function') {
    window.renderUsuarios = function (...args) {
      const r = renderUsuariosOriginal.apply(this, args);
      if (profundidad === 0) fotografiarTodo('usuarios');
      return r;
    };
  }

  /** Toma los datos actuales como punto de partida (al cargar los datos del servidor). */
  window.reiniciarDeteccionCambios = () => fotografiarTodo();
  fotografiarTodo();
})();
