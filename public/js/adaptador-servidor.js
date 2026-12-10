/* Adaptador del servidor local: reemplaza la persistencia y el ingreso basados en localStorage
   por llamadas a la API (/api/...). Debe cargarse al final, después de todos los módulos. */
(() => {
  const API = {
    async json(url, options = {}) {
      const r = await fetch(url, { credentials: 'same-origin', ...options, headers: { 'Content-Type': 'application/json', ...(options.headers || {}) } });
      const j = await r.json().catch(() => ({}));
      if (r.status === 401 && j.sesionExpirada && currentUser) sesionVencida('Su sesión expiró. Ingrese nuevamente.');
      if (!r.ok) throw Object.assign(new Error(j.mensaje || `Error ${r.status}`), { status: r.status });
      return j;
    },
    estado() { return this.json('/api/estado'); },
    login(usuario, password) { return this.json('/api/login', { method: 'POST', body: JSON.stringify({ cuenta: usuario, clave: password }) }); },
    guest() { return this.json('/api/invitado', { method: 'POST', body: '{}' }); },
    logout() { return this.json('/api/logout', { method: 'POST', body: '{}' }); },
    datos() { return this.json('/api/datos'); },
    guardarCambios(cambios) { return this.json('/api/datos', { method: 'PUT', body: JSON.stringify({ cambios }) }); },
    usuarios() { return this.json('/api/usuarios'); },
    syncUsuarios(u) { return this.json('/api/usuarios/sync', { method: 'PUT', body: JSON.stringify({ usuarios: u }) }); }
  };

  /* Versiones locales originales: se restauran si el servidor no responde (modo local). */
  const local = { saveData, saveCronogramasData, savePreventiveContracts, saveUsuarios, getSessionUser, loginUser, loginAsGuest, logoutUser };
  function activarModoLocal() {
    ({ saveData, saveCronogramasData, savePreventiveContracts, saveUsuarios, getSessionUser, loginUser, loginAsGuest, logoutUser } = local);
    window.interceptarGuardado?.(); // mantiene las notificaciones con las funciones locales
  }

  /* ---------- Persistencia ---------- */
  // Solo se envían los registros que cambiaron desde la última sincronización (comparando por id).
  // Antes se enviaban todos los módulos completos y el servidor reemplazaba las tablas: una pestaña
  // o un equipo con datos viejos borraba lo que otro había guardado (p. ej. visitas preventivas).
  const CLAVES = ['equipos', 'bodega', 'ordenes', 'movimientos', 'salidasEquipos', 'proveedores', 'averias', 'procedimientos', 'cronogramasPreventivos', 'preventiveContracts', 'ubicaciones'];
  let base = null;           // { clave: huella } del último estado confirmado por el servidor
  let usuarioBase = null;    // dueño de esa base (para recuperar cambios pendientes al volver a ingresar)
  let timerServidor = null, timerReintento = null, enviando = null, repetir = false, cargandoServidor = false;

  const idDe = r => (r && typeof r === 'object' && r.id != null ? String(r.id) : null);

  /** JSON de la lista y de cada registro por id (porId = null si hay registros sin id o repetidos). */
  function huella(lista) {
    let porId = new Map();
    for (const r of lista) {
      const id = idDe(r);
      if (id == null || porId.has(id)) { porId = null; break; }
      porId.set(id, JSON.stringify(r));
    }
    return { json: JSON.stringify(lista), porId };
  }
  function fijarBase() {
    const s = snapshot();
    base = Object.fromEntries(CLAVES.map(c => [c, huella(Array.isArray(s[c]) ? s[c] : [])]));
  }

  /** Diferencias entre los datos actuales y la base: { cambios, nuevaBase }. */
  function calcularCambios() {
    const s = snapshot(), cambios = {}, nuevaBase = {};
    for (const clave of CLAVES) {
      const lista = Array.isArray(s[clave]) ? s[clave] : [], anterior = base[clave], h = huella(lista);
      if (h.json === anterior.json) continue;
      nuevaBase[clave] = h;
      if (!h.porId || !anterior.porId) { cambios[clave] = { reemplazar: lista }; continue; }
      const actualizar = [];
      lista.forEach((r, i) => {
        const id = String(r.id);
        if (h.porId.get(id) !== anterior.porId.get(id)) actualizar.push({ registro: r, antesDe: idDe(lista[i + 1]) });
      });
      const eliminar = [...anterior.porId.keys()].filter(id => !h.porId.has(id));
      if (actualizar.length || eliminar.length) cambios[clave] = { actualizar, eliminar };
    }
    return { cambios, nuevaBase };
  }
  const hayCambios = () => Boolean(base) && Object.keys(calcularCambios().cambios).length > 0;

  /** Misma regla que el servidor (src/models/datos.model.js → aplicarCambios). */
  function aplicarCambiosEnLista(lista, { actualizar = [], eliminar = [], reemplazar }) {
    if (reemplazar) return reemplazar;
    const borrar = new Set(eliminar.map(String));
    const resultado = lista.filter(r => !borrar.has(idDe(r)));
    for (const { registro, antesDe } of actualizar) {
      const i = resultado.findIndex(r => idDe(r) === idDe(registro));
      if (i >= 0) { resultado[i] = registro; continue; }
      const j = antesDe != null ? resultado.findIndex(r => idDe(r) === String(antesDe)) : -1;
      if (j >= 0) resultado.splice(j, 0, registro); else resultado.push(registro);
    }
    return resultado;
  }

  /** Envía los cambios pendientes. Nunca hay dos envíos a la vez; si falla, se reintenta. */
  function enviar() {
    clearTimeout(timerServidor); timerServidor = null;
    if (!base || currentUser?.rol !== 'admin') return Promise.resolve(); // solo los administradores modifican datos
    if (enviando) { repetir = true; return enviando; }
    const { cambios, nuevaBase } = calcularCambios();
    if (!Object.keys(cambios).length) { Object.assign(base, nuevaBase); return Promise.resolve(); }
    enviando = (async () => {
      try {
        await API.guardarCambios(cambios);
        Object.assign(base, nuevaBase);
        clearTimeout(timerReintento);
      } catch (e) {
        // La base no se actualiza: los mismos cambios se vuelven a enviar en el siguiente intento.
        console.error('No se pudo guardar en servidor:', e);
        window.notificar?.('error', 'No se pudo guardar en el servidor', e.status === 401 ? 'Ingrese nuevamente: los cambios pendientes se guardarán al ingresar.' : e.message);
        if (!e.status || e.status >= 500) { clearTimeout(timerReintento); timerReintento = setTimeout(enviar, 15000); }
      } finally {
        enviando = null;
        if (repetir) { repetir = false; enviar(); }
      }
    })();
    return enviando;
  }

  function snapshot() {
    return { equipos, bodega, ordenes, movimientos, salidasEquipos, proveedores, averias, procedimientos, cronogramasPreventivos, preventiveContracts, ubicaciones };
  }
  function aplicar(s) {
    if (!s || typeof s !== 'object') return;
    equipos = s.equipos || equipos; bodega = s.bodega || bodega; ordenes = s.ordenes || ordenes;
    movimientos = s.movimientos || movimientos; salidasEquipos = s.salidasEquipos || salidasEquipos;
    proveedores = s.proveedores || proveedores; averias = s.averias || averias; procedimientos = s.procedimientos || procedimientos;
    cronogramasPreventivos = s.cronogramasPreventivos || cronogramasPreventivos;
    preventiveContracts = s.preventiveContracts || preventiveContracts; ubicaciones = s.ubicaciones || ubicaciones;
  }

  const saveLocal = saveData;
  /** La copia en localStorage es solo un respaldo: si falla (p. ej. espacio lleno por fotos), el envío al servidor sigue. */
  function copiaLocal(clave, valor) {
    try { localStorage.setItem(clave, JSON.stringify(valor)); } catch (e) { console.warn('Copia local no disponible:', e); }
  }
  saveData = function () {
    try { saveLocal(); } catch (e) {
      console.warn('Copia local no disponible:', e);
      try { renderAll(); } catch (error) { console.error(error); }
    }
    if (cargandoServidor) return;
    clearTimeout(timerServidor);
    timerServidor = setTimeout(enviar, 180);
  };
  saveCronogramasData = function () { copiaLocal('EM_v51_cronogramas_preventivos', cronogramasPreventivos); saveData(); };
  savePreventiveContracts = function () { copiaLocal('EM_v51_preventive_contracts', preventiveContracts); saveData(); };

  // Guarda lo pendiente antes de que la pestaña quede oculta y avisa si se intenta cerrar sin guardar.
  document.addEventListener('visibilitychange', () => { if (document.hidden && (timerServidor || hayCambios())) enviar(); });
  window.addEventListener('beforeunload', e => {
    if (currentUser?.rol === 'admin' && (timerServidor || enviando || hayCambios())) { enviar(); e.preventDefault(); e.returnValue = ''; }
  });
  saveUsuarios = function () {
    localStorage.setItem('EM_v51_usuarios', JSON.stringify(usuarios.map(u => ({ ...u, password: undefined }))));
    API.syncUsuarios(usuarios).then(r => { usuarios = r.usuarios || usuarios; renderUsuarios(); }).catch(e => {
      window.notificar ? notificar('error', 'No se pudieron guardar los usuarios', e.message) : alert(e.message);
      // La lista vuelve a lo que realmente quedó guardado, para no mostrar un cambio que no se aplicó.
      API.usuarios().then(r => { usuarios = r.usuarios || usuarios; renderUsuarios(); }).catch(() => {});
    });
  };

  /* ---------- Cierre de sesión por inactividad ---------- */
  // La última actividad se comparte entre pestañas (localStorage) para no cerrar una pestaña
  // mientras el usuario trabaja en otra. El servidor también valida la inactividad.
  const CLAVE_ACTIVIDAD = 'gem-ultima-actividad';
  const AVISAR_SERVIDOR_MS = 2 * 60 * 1000;
  let inactividadMs = 30 * 60 * 1000, ultimaActividad = Date.now(), ultimoAviso = 0, vigilando = false, timerVigilancia = null;

  function leerActividadCompartida() {
    try { return Number(localStorage.getItem(CLAVE_ACTIVIDAD)) || 0; } catch { return 0; }
  }
  function registrarActividad() {
    if (!vigilando) return;
    const ahora = Date.now();
    if (ahora - ultimaActividad < 1000) return;
    ultimaActividad = ahora;
    try { localStorage.setItem(CLAVE_ACTIVIDAD, String(ahora)); } catch { /* sin almacenamiento */ }
    // Mantiene viva la sesión en el servidor mientras se usa la aplicación, aunque no se guarde nada.
    if (ahora - ultimoAviso > AVISAR_SERVIDOR_MS) { ultimoAviso = ahora; API.estado().catch(() => {}); }
  }
  function revisarInactividad() {
    if (!vigilando) return;
    const ultima = Math.max(ultimaActividad, leerActividadCompartida());
    if (Date.now() - ultima >= inactividadMs) sesionVencida('Su sesión se cerró por inactividad. Ingrese nuevamente.');
  }
  function iniciarVigilancia(ms) {
    if (Number(ms) > 0) inactividadMs = Number(ms);
    ultimaActividad = ultimoAviso = Date.now();
    try { localStorage.setItem(CLAVE_ACTIVIDAD, String(ultimaActividad)); } catch { /* sin almacenamiento */ }
    vigilando = true;
    clearInterval(timerVigilancia);
    timerVigilancia = setInterval(revisarInactividad, 15 * 1000);
  }
  function detenerVigilancia() {
    vigilando = false;
    clearInterval(timerVigilancia);
  }
  function sesionVencida(mensaje) {
    if (!currentUser) return;
    detenerVigilancia();
    API.logout().catch(() => {});
    currentUser = null;
    delete document.body.dataset.userRole;
    document.querySelectorAll('[id^="modal-"].fixed:not(.hidden)').forEach(m => m.classList.add('hidden'));
    if (window.Swal?.isVisible()) Swal.close();
    showLoginScreen();
    setLoginError(mensaje, 'info');
  }
  ['pointerdown', 'keydown', 'wheel', 'touchstart', 'mousemove'].forEach(evento =>
    document.addEventListener(evento, registrarActividad, { passive: true, capture: true }));
  // Los temporizadores se pausan en pestañas ocultas: se revisa al volver a la pestaña.
  document.addEventListener('visibilitychange', () => { if (!document.hidden) revisarInactividad(); });
  window.addEventListener('focus', revisarInactividad);

  /** En modo local se consulta el servidor cada 20 s; cuando responde se pide recargar la página. */
  function vigilarReconexion() {
    const timer = setInterval(async () => {
      try { await API.estado(); } catch { return; }
      clearInterval(timer);
      window.notificar?.('info', 'Servidor disponible', 'Recargue la página (F5) para volver a guardar en la base de datos.');
    }, 20000);
  }

  /* ---------- Sesión ---------- */
  async function cargarDatosSesion() {
    // Cambios que no llegaron al servidor (p. ej. la sesión venció antes de guardar): si vuelve a
    // ingresar el mismo usuario se aplican sobre los datos actuales del servidor y se guardan.
    const pendientes = base && usuarioBase === currentUser.id ? calcularCambios().cambios : {};
    clearTimeout(timerServidor); timerServidor = null;
    const d = await API.datos();
    aplicar(d.datos);
    fijarBase();
    usuarioBase = currentUser.id;
    if (Object.keys(pendientes).length) {
      const s = snapshot();
      aplicar(Object.fromEntries(Object.entries(pendientes).map(([clave, c]) => [clave, aplicarCambiosEnLista(s[clave], c)])));
      setTimeout(enviar, 0);
    }
    window.reiniciarDeteccionCambios?.();
    if (currentUser.rol === 'admin') {
      try { usuarios = (await API.usuarios()).usuarios || usuarios; } catch { /* sin permiso o sin datos */ }
      window.reiniciarDeteccionCambios?.();
    }
  }

  getSessionUser = function () { return currentUser; };

  loginUser = async function (e) {
    e.preventDefault();
    const usuario = document.getElementById('login-usuario').value.trim();
    const password = document.getElementById('login-password').value;
    setLoginBusy(true);
    try {
      const r = await API.login(usuario, password);
      currentUser = r.usuario;
      iniciarVigilancia(r.inactividadMs);
      clearLoginError();
      cargandoServidor = true;
      await cargarDatosSesion();
      showLoginSuccess(currentUser.nombre || currentUser.usuario || usuario);
    } catch (ex) {
      setLoginError(ex.message);
    } finally {
      cargandoServidor = false;
      setLoginBusy(false);
    }
  };

  loginAsGuest = async function () {
    setLoginBusy(true);
    try {
      const r = await API.guest();
      currentUser = r.usuario;
      iniciarVigilancia(r.inactividadMs);
      clearLoginError();
      cargandoServidor = true;
      await cargarDatosSesion();
      showApplication();
    } catch (ex) {
      setLoginError(ex.message);
    } finally {
      cargandoServidor = false;
      setLoginBusy(false);
    }
  };

  logoutUser = async function () {
    detenerVigilancia();
    try { await enviar(); } catch { /* el error ya se notificó */ }
    try { await API.logout(); } catch { /* la sesión local se cierra igualmente */ }
    currentUser = null;
    delete document.body.dataset.userRole;
    showLoginScreen();
  };

  window.onload = async function () {
    initSmartSearches();
    cargandoServidor = true;
    try {
      const estado = await API.estado();
      currentUser = estado.usuario || null;
      if (currentUser) {
        iniciarVigilancia(estado.inactividadMs);
        await cargarDatosSesion();
        showApplication();
      } else {
        showLoginScreen();
        if (estado.sesionExpirada) setLoginError('Su sesión se cerró por inactividad. Ingrese nuevamente.', 'info');
      }
    } catch (e) {
      console.warn('Servidor no disponible; se usa el modo local.', e);
      activarModoLocal();
      vigilarReconexion();
      currentUser = getSessionUser();
      if (currentUser) {
        showApplication();
        window.notificar?.('error', 'Sin conexión al servidor', 'Modo local: los cambios NO se guardan en la base de datos, solo en este navegador.');
        return;
      }
      showLoginScreen();
      setLoginError('Sin conexión al servidor: modo local. Los datos se guardan solo en este navegador.', 'info');
    } finally {
      cargandoServidor = false;
    }
  };
})();
