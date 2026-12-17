/* Campos de fecha escritos a mano (sin calendario desplegable).
   Marcado:  <input type="text" data-fecha="fecha">       → se escribe dd/mm/aaaa
             <input type="text" data-fecha="fecha-hora">  → se escribe dd/mm/aaaa hh:mm (24 h)
   Las barras, el espacio y los dos puntos se agregan solos al escribir los números.
   Para el resto del código el campo se comporta como antes: input.value devuelve y acepta
   "aaaa-mm-dd" o "aaaa-mm-ddThh:mm" (vacío mientras la fecha esté incompleta o no sea válida).
   También convierte los <input type="date"> y "datetime-local" que se creen después (p. ej. en ventanas SweetAlert). */
(() => {
  const VALOR = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
  const leerTexto = el => VALOR.get.call(el);
  const escribirTexto = (el, v) => VALOR.set.call(el, v);
  const dos = n => String(n).padStart(2, '0');

  /** "17/12/2026 10:30" → "2026-12-17T10:30" ("" si está incompleta o no existe). */
  function textoAIso(texto, conHora) {
    const m = String(texto || '').trim().match(conHora
      ? /^(\d{2})\/(\d{2})\/(\d{4}) (\d{2}):(\d{2})$/
      : /^(\d{2})\/(\d{2})\/(\d{4})$/);
    if (!m) return '';
    const [, d, mes, a, h = '00', min = '00'] = m;
    const fecha = new Date(Number(a), Number(mes) - 1, Number(d));
    if (Number(a) < 1900 || fecha.getFullYear() !== Number(a) || fecha.getMonth() !== Number(mes) - 1 || fecha.getDate() !== Number(d)) return '';
    if (Number(h) > 23 || Number(min) > 59) return '';
    return conHora ? `${a}-${mes}-${d}T${h}:${min}` : `${a}-${mes}-${d}`;
  }

  /** "2026-12-17" o "2026-12-17T10:30[:ss]" → "17/12/2026" o "17/12/2026 10:30". */
  function isoATexto(valor, conHora) {
    const v = String(valor ?? '').trim();
    if (!v) return '';
    const m = v.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}))?/);
    if (m) {
      const [, a, mes, d, h = '00', min = '00'] = m;
      return conHora ? `${d}/${mes}/${a} ${h}:${min}` : `${d}/${mes}/${a}`;
    }
    return formatear(v.replace(/\D/g, ''), conHora); // ya viene como dd/mm/aaaa
  }

  /** Coloca separadores a los dígitos escritos: 17122026 → 17/12/2026. */
  function formatear(digitos, conHora) {
    const d = digitos.slice(0, conHora ? 12 : 8);
    let t = d.slice(0, 2);
    if (d.length > 2) t += '/' + d.slice(2, 4);
    if (d.length > 4) t += '/' + d.slice(4, 8);
    if (conHora && d.length > 8) t += ' ' + d.slice(8, 10);
    if (conHora && d.length > 10) t += ':' + d.slice(10, 12);
    return t;
  }

  const MENSAJE = { fecha: 'Escriba una fecha válida con el formato dd/mm/aaaa.', 'fecha-hora': 'Escriba la fecha y la hora con el formato dd/mm/aaaa hh:mm (24 horas).' };

  /** Marca el campo como inválido si tiene texto que no forma una fecha real (impide guardar el formulario). */
  function validar(el) {
    const texto = leerTexto(el).trim();
    const invalido = texto !== '' && !textoAIso(texto, el.dataset.fecha === 'fecha-hora');
    el.setCustomValidity(invalido ? MENSAJE[el.dataset.fecha] : '');
    el.classList.toggle('campo-fecha-invalido', invalido && document.activeElement !== el);
  }

  function alEscribir(e) {
    const el = e.target, conHora = el.dataset.fecha === 'fecha-hora';
    const texto = leerTexto(el);
    const cursor = el.selectionStart ?? texto.length;
    const digitosAntes = texto.slice(0, cursor).replace(/\D/g, '').length;
    const nuevo = formatear(texto.replace(/\D/g, ''), conHora);
    if (nuevo !== texto) {
      escribirTexto(el, nuevo);
      // Deja el cursor después del mismo número de dígitos que tenía antes.
      let pos = 0, vistos = 0;
      while (pos < nuevo.length && vistos < digitosAntes) { if (/\d/.test(nuevo[pos])) vistos++; pos++; }
      if (e.inputType !== 'deleteContentBackward' && /[/ :]/.test(nuevo[pos] || '')) pos++;
      el.setSelectionRange(pos, pos);
    }
    validar(el);
  }

  function preparar(el) {
    if (el.dataset.fechaListo) return;
    const tipo = el.dataset.fecha || (el.type === 'datetime-local' ? 'fecha-hora' : 'fecha');
    const conHora = tipo === 'fecha-hora';
    const inicial = el.getAttribute('value') ?? leerTexto(el);
    el.type = 'text';
    el.dataset.fecha = tipo;
    el.dataset.fechaListo = '1';
    el.inputMode = 'numeric';
    el.autocomplete = 'off';
    el.spellcheck = false;
    el.maxLength = conHora ? 16 : 10;
    if (!el.placeholder) el.placeholder = conHora ? 'dd/mm/aaaa hh:mm' : 'dd/mm/aaaa';
    if (!el.title) el.title = conHora ? 'Formato: dd/mm/aaaa hh:mm (24 horas)' : 'Formato: dd/mm/aaaa';
    el.classList.add('campo-fecha');
    Object.defineProperty(el, 'value', {
      configurable: true,
      get() { return textoAIso(leerTexto(el), conHora); },
      set(v) { escribirTexto(el, isoATexto(v, conHora)); validar(el); },
    });
    el.value = inicial;
    el.addEventListener('input', alEscribir);
    el.addEventListener('blur', () => validar(el));
    el.addEventListener('focus', () => el.classList.remove('campo-fecha-invalido'));
  }

  const SELECTOR = 'input[data-fecha]:not([data-fecha-listo]), input[type="date"], input[type="datetime-local"]';
  const prepararEn = raiz => {
    if (raiz.matches?.(SELECTOR)) preparar(raiz);
    raiz.querySelectorAll?.(SELECTOR).forEach(preparar);
  };

  prepararEn(document);
  new MutationObserver(cambios => cambios.forEach(c => c.addedNodes.forEach(n => n.nodeType === 1 && prepararEn(n))))
    .observe(document.documentElement, { childList: true, subtree: true });

  window.camposFecha = { textoAIso, isoATexto, preparar };
})();
