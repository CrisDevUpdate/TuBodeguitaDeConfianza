// --- INVENTARIO Y PRECIOS ---
// Genera el siguiente código de producto automáticamente.
// Ejemplo: PROD-001, PROD-002, PROD-003 -> PROD-004.
// No depende del índice del arreglo: toma el mayor número existente.
function generarSiguienteCodigoProducto() {
    let mayorNumero = 0;

    productos.forEach(p => {
        const codigo = String(p.codigo || '').trim().toUpperCase();
        const match = codigo.match(/(\d+)$/);
        if (match) {
            const numero = parseInt(match[1], 10);
            if (Number.isFinite(numero) && numero > mayorNumero) {
                mayorNumero = numero;
            }
        }
    });

    return `PROD-${String(mayorNumero + 1).padStart(3, '0')}`;
}

function prepararCodigoNuevoProducto() {
    const idInput = document.getElementById('prod-id');
    const codigoInput = document.getElementById('prod-codigo');
    const boton = document.getElementById('btn-prod-save');
    if (!codigoInput || !idInput) return;

    // Solo se genera automáticamente al crear un producto nuevo.
    const stockInput = document.getElementById('prod-stock');
    if (!idInput.value) {
        codigoInput.value = generarSiguienteCodigoProducto();
        codigoInput.readOnly = true;
        if (stockInput) {
            stockInput.readOnly = false;
            stockInput.title = 'Stock inicial del nuevo producto.';
        }
        if (boton) boton.textContent = 'Guardar Producto';
    }
}

// --- CÁLCULO INTELIGENTE Y BIDIRECCIONAL DE PRECIOS Y COSTOS ---
let ultimoOrigenCalculo = 'costo'; // 'costo' | 'precio'

function actualizarIndicadorGananciaUnitaria() {
    const costoInput = document.getElementById('prod-costo');
    const precioInput = document.getElementById('prod-precio');
    const infoGU = document.getElementById('prod-ganancia-unitaria-info');
    if (!infoGU) return;

    const c = parseFloat(costoInput?.value) || 0;
    const p = parseFloat(precioInput?.value) || 0;
    if (p > 0 || c > 0) {
        const gu = p - c;
        infoGU.innerHTML = `<strong>GU</strong>: <span style="color:${gu >= 0 ? '#16a34a' : '#dc2626'}; font-weight:700;">${gu >= 0 ? '+' : ''}$${gu.toFixed(2)}</span> (PV - PU)`;
    } else {
        infoGU.textContent = 'GU: Ganancia Unitaria ($) = PV - PU';
    }
}

function calcularPreciosDesdeCosto() {
    ultimoOrigenCalculo = 'costo';
    const costoInput = document.getElementById('prod-costo');
    const gananciaInput = document.getElementById('prod-ganancia');
    const precioInput = document.getElementById('prod-precio');
    if (!costoInput || !gananciaInput || !precioInput) return;

    const costoVal = costoInput.value.trim();
    if (costoVal === '') {
        if (ultimoOrigenCalculo === 'costo') {
            precioInput.value = '';
        }
        actualizarIndicadorGananciaUnitaria();
        return;
    }

    const costo = parseFloat(costoVal);
    const ganancia = parseFloat(gananciaInput.value) || 0;

    if (!isNaN(costo) && costo >= 0) {
        const precioSugerido = costo * (1 + (ganancia / 100));
        precioInput.value = precioSugerido.toFixed(2);
    }
    actualizarIndicadorGananciaUnitaria();
}

function calcularCostoDesdePrecio() {
    ultimoOrigenCalculo = 'precio';
    const costoInput = document.getElementById('prod-costo');
    const gananciaInput = document.getElementById('prod-ganancia');
    const precioInput = document.getElementById('prod-precio');
    if (!costoInput || !gananciaInput || !precioInput) return;

    const precioVal = precioInput.value.trim();
    if (precioVal === '') {
        costoInput.value = '';
        actualizarIndicadorGananciaUnitaria();
        return;
    }

    const precio = parseFloat(precioVal);
    const ganancia = parseFloat(gananciaInput.value) || 0;

    if (isNaN(precio) || precio < 0) {
        costoInput.value = '';
        actualizarIndicadorGananciaUnitaria();
        return;
    }

    // Fórmula: Precio Venta = Costo * (1 + Ganancia% / 100)
    // Despeje: Costo = Precio Venta / (1 + Ganancia% / 100)
    const divisor = 1 + (ganancia / 100);
    if (divisor > 0) {
        const costoCalculado = precio / divisor;
        costoInput.value = costoCalculado.toFixed(2);
    }
    actualizarIndicadorGananciaUnitaria();
}

function alCambiarGanancia() {
    const costoInput = document.getElementById('prod-costo');
    const precioInput = document.getElementById('prod-precio');
    const costoVal = costoInput ? costoInput.value.trim() : '';
    const precioVal = precioInput ? precioInput.value.trim() : '';

    // Si el usuario fijó el precio de venta o no recuerda el costo,
    // recalculamos el costo de compra en base al nuevo porcentaje de ganancia.
    if (ultimoOrigenCalculo === 'precio' || (costoVal === '' && precioVal !== '')) {
        calcularCostoDesdePrecio();
    } else {
        calcularPreciosDesdeCosto();
    }
    actualizarIndicadorGananciaUnitaria();
}

// Mantener compatibilidad total con llamadas anteriores
function calcularGananciaDesdePrecio() {
    calcularCostoDesdePrecio();
}

window.calcularPreciosDesdeCosto = calcularPreciosDesdeCosto;
window.calcularCostoDesdePrecio = calcularCostoDesdePrecio;
window.calcularGananciaDesdePrecio = calcularGananciaDesdePrecio;
window.alCambiarGanancia = alCambiarGanancia;

// --- IMAGEN Y PRESENTACIÓN DEL PRODUCTO ---
function abrirSelectorImagenProducto() {
    const input = document.getElementById('prod-imagen-input');
    if (input) input.click();
}

function seleccionarImagenProducto(event) {
    const archivo = event.target.files && event.target.files[0];
    if (archivo) procesarImagenProducto(archivo);
}

function cambiarImagenProducto(event) {
    if (event) event.stopPropagation();
    abrirSelectorImagenProducto();
}

function eliminarImagenProducto(event) {
    if (event) event.stopPropagation();
    productoImagenTemporal = '';
    const input = document.getElementById('prod-imagen-input');
    if (input) input.value = '';
    actualizarVistaImagenProducto();
}

function manejarDragImagenProducto(event) {
    event.preventDefault();
    event.stopPropagation();
    const dropzone = document.getElementById('product-image-dropzone');
    if (dropzone) dropzone.classList.add('drag-over');
}

function manejarDragLeaveImagenProducto(event) {
    event.preventDefault();
    event.stopPropagation();
    const dropzone = document.getElementById('product-image-dropzone');
    if (dropzone && !dropzone.contains(event.relatedTarget)) dropzone.classList.remove('drag-over');
}

function manejarDropImagenProducto(event) {
    event.preventDefault();
    event.stopPropagation();
    const dropzone = document.getElementById('product-image-dropzone');
    if (dropzone) dropzone.classList.remove('drag-over');
    const archivo = event.dataTransfer && event.dataTransfer.files && event.dataTransfer.files[0];
    if (archivo) procesarImagenProducto(archivo);
}

let estaSubiendoImagenProducto = false;
let promesaSubidaImagen = null;
let productoImagenRespaldoBase64 = '';

async function procesarImagenProducto(archivo) {
    if (!archivo.type || !archivo.type.startsWith('image/')) {
        alert('Selecciona una imagen válida en formato JPG, PNG o WEBP.');
        return;
    }

    if (archivo.size > 5 * 1024 * 1024) {
        alert('La imagen supera el límite de 5 MB. Selecciona una imagen más liviana.');
        return;
    }

    const dropzone = document.getElementById('product-image-dropzone');
    const lector = new FileReader();
    lector.onload = () => {
        const imagen = new Image();
        imagen.onload = async () => {
            // Siguiendo los principios de la foto de perfil:
            // Escalado optimizado y liviano (~480px) para máxima nitidez y peso ultraligero (~20-35KB)
            const maxDimension = 480;
            const escala = Math.min(1, maxDimension / Math.max(imagen.width, imagen.height));
            const canvas = document.createElement('canvas');
            canvas.width = Math.max(1, Math.round(imagen.width * escala));
            canvas.height = Math.max(1, Math.round(imagen.height * escala));
            const contexto = canvas.getContext('2d');
            contexto.drawImage(imagen, 0, 0, canvas.width, canvas.height);
            
            let optimizadoDataUrl = '';
            try {
                optimizadoDataUrl = canvas.toDataURL('image/webp', 0.85);
            } catch (e) {
                optimizadoDataUrl = canvas.toDataURL('image/jpeg', 0.85);
            }
            productoImagenTemporal = optimizadoDataUrl;
            productoImagenRespaldoBase64 = optimizadoDataUrl;
            actualizarVistaImagenProducto('subiendo');

            // Subir a Vercel Blob en segundo plano a través de la API segura
            try {
                estaSubiendoImagenProducto = true;
                if (dropzone) dropzone.classList.add('uploading-blob');

                if (window.InventoryApp && window.InventoryApp.ImageCache) {
                    const nombreBlob = `prod_${Date.now()}.webp`;
                    promesaSubidaImagen = window.InventoryApp.ImageCache.subirImagenVercelBlob(optimizadoDataUrl, 'productos', nombreBlob);
                    const resultado = await promesaSubidaImagen;
                    if (resultado && (resultado.viewUrl || resultado.url || resultado.pathname)) {
                        const finalBlobUrl = resultado.viewUrl || resultado.url || (resultado.pathname ? `/api/avatar/view?pathname=${encodeURIComponent(resultado.pathname)}` : optimizadoDataUrl);
                        productoImagenTemporal = finalBlobUrl;
                        console.log('[Productos] Imagen subida y asociada a Vercel Blob con éxito:', productoImagenTemporal);
                        actualizarVistaImagenProducto('completado');
                    } else {
                        actualizarVistaImagenProducto('listo');
                    }
                }
            } catch (blobErr) {
                // Siguiendo el principio de la foto de perfil: no bloqueamos ni alarmamos con errores,
                // mantenemos la copia optimizada local lista para guardar
                console.warn('[Productos] Aviso al subir a Vercel Blob, manteniendo copia optimizada:', blobErr);
                actualizarVistaImagenProducto('listo');
            } finally {
                estaSubiendoImagenProducto = false;
                promesaSubidaImagen = null;
                if (dropzone) dropzone.classList.remove('uploading-blob');
            }
        };
        imagen.onerror = () => alert('No fue posible procesar la imagen seleccionada.');
        imagen.src = lector.result;
    };
    lector.onerror = () => alert('No fue posible leer la imagen seleccionada.');
    lector.readAsDataURL(archivo);
}

function actualizarVistaImagenProducto(estadoBlob = null) {
    const empty = document.getElementById('product-image-empty');
    const preview = document.getElementById('product-image-preview');
    const actions = document.getElementById('product-image-actions');
    const img = document.getElementById('prod-imagen-preview');
    const dropzone = document.getElementById('product-image-dropzone');

    const tieneImagen = Boolean(productoImagenTemporal);
    if (empty) empty.hidden = tieneImagen;
    if (preview) preview.hidden = !tieneImagen;
    if (actions) actions.hidden = !tieneImagen;
    const urlSegura = tieneImagen ? (typeof normalizarUrlBlob === 'function' ? normalizarUrlBlob(productoImagenTemporal) : productoImagenTemporal) : '';
    if (img) img.src = urlSegura;
    if (dropzone) dropzone.classList.toggle('has-image', tieneImagen);

    // Indicador visual de estado Vercel Blob
    let statusBadge = document.getElementById('product-blob-status-badge');
    if (!statusBadge && preview) {
        statusBadge = document.createElement('div');
        statusBadge.id = 'product-blob-status-badge';
        statusBadge.style.cssText = 'margin-top:6px; font-size:0.75rem; font-weight:600; display:flex; align-items:center; justify-content:center; gap:6px; padding:4px 8px; border-radius:6px;';
        preview.appendChild(statusBadge);
    }

    if (statusBadge) {
        if (!tieneImagen) {
            statusBadge.innerHTML = '';
            statusBadge.style.display = 'none';
        } else if (estadoBlob === 'subiendo' || estaSubiendoImagenProducto) {
            statusBadge.style.display = 'flex';
            statusBadge.style.background = '#e0f2fe';
            statusBadge.style.color = '#0369a1';
            statusBadge.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Guardando imagen...';
        } else if (productoImagenTemporal && (productoImagenTemporal.includes('blob') || productoImagenTemporal.includes('/api/avatar/view') || productoImagenTemporal.includes('/api/blob/view'))) {
            statusBadge.style.display = 'flex';
            statusBadge.style.background = '#dcfce7';
            statusBadge.style.color = '#15803d';
            statusBadge.innerHTML = '<i class="fas fa-circle-check"></i> Imagen guardada en la nube <button type="button" onclick="if(window.abrirModalVisorBlob) window.abrirModalVisorBlob();" style="margin-left:8px; border:none; background:none; color:#0369a1; text-decoration:underline; font-weight:700; cursor:pointer; font-size:0.75rem;">Ver fotos</button>';
        } else {
            statusBadge.style.display = 'flex';
            statusBadge.style.background = '#f1f5f9';
            statusBadge.style.color = '#475569';
            statusBadge.innerHTML = '<i class="fas fa-check"></i> Imagen optimizada lista para guardar';
        }
    }
}

function alCambiarCategoriaFormulario(val) {
    const wrap = document.getElementById('wrapper-nueva-categoria');
    const input = document.getElementById('prod-categoria-nueva');
    if (val === '__NUEVA__') {
        if (wrap) wrap.style.display = 'block';
        if (input) {
            input.focus();
            input.required = true;
        }
    } else {
        if (wrap) wrap.style.display = 'none';
        if (input) {
            input.required = false;
            input.value = '';
        }
    }
}
window.alCambiarCategoriaFormulario = alCambiarCategoriaFormulario;

function toggleCamposPesables(activo) {
    const wrap = document.getElementById('wrapper-campos-pesables');
    if (wrap) wrap.style.display = activo ? 'block' : 'none';
}
window.toggleCamposPesables = toggleCamposPesables;

function toggleCamposEmpaque(activo) {
    const wrap = document.getElementById('wrapper-campos-empaque');
    if (wrap) wrap.style.display = activo ? 'block' : 'none';
}
window.toggleCamposEmpaque = toggleCamposEmpaque;

function esProductoEnOferta(p) {
    return Boolean(p && p.enOferta === true);
}
window.esProductoEnOferta = esProductoEnOferta;

function obtenerPrecioEfectivoProducto(p) {
    if (!p) return 0;
    const regular = Number(p.precio || 0);
    const oferta = Number(p.precioOferta || 0);
    if (p.enOferta === true && oferta > 0 && (regular <= 0 || oferta < regular)) {
        return Number(oferta.toFixed(2));
    }
    return Number(regular.toFixed(2));
}
window.obtenerPrecioEfectivoProducto = obtenerPrecioEfectivoProducto;

function obtenerPorcentajeOfertaProducto(p) {
    if (!p || p.enOferta !== true) return 0;
    const regular = Number(p.precio || 0);
    const oferta = Number(p.precioOferta || 0);
    if (regular > 0 && oferta > 0 && oferta < regular) {
        return Math.max(1, Math.round(((regular - oferta) / regular) * 100));
    }
    return 0;
}
window.obtenerPorcentajeOfertaProducto = obtenerPorcentajeOfertaProducto;

function obtenerEtiquetaOfertaProducto(p) {
    if (!p || p.enOferta !== true) return '';
    const pct = obtenerPorcentajeOfertaProducto(p);
    const etq = String(p.etiquetaOferta || '').trim();
    if (pct > 0 && etq && etq.toLowerCase() !== 'oferta del día') return `${etq} -${pct}%`;
    if (pct > 0) return `-${pct}% OFF`;
    return etq || 'Oferta del Día';
}
window.obtenerEtiquetaOfertaProducto = obtenerEtiquetaOfertaProducto;

function toggleCamposOferta(activo) {
    const wrap = document.getElementById('wrapper-campos-oferta');
    if (wrap) wrap.style.display = activo ? 'block' : 'none';
    actualizarResumenOfertaFormulario();
}
window.toggleCamposOferta = toggleCamposOferta;

function actualizarResumenOfertaFormulario() {
    const infoEl = document.getElementById('prod-oferta-resumen-info');
    if (!infoEl) return;
    const chk = document.getElementById('prod-en-oferta');
    if (!chk || !chk.checked) {
        infoEl.textContent = '';
        return;
    }
    const precioReg = parseFloat(document.getElementById('prod-precio')?.value) || 0;
    const costo = parseFloat(document.getElementById('prod-costo')?.value) || 0;
    const precioOf = parseFloat(document.getElementById('prod-precio-oferta')?.value) || 0;
    if (precioOf > 0 && precioReg > 0 && precioOf < precioReg) {
        const ahorro = precioReg - precioOf;
        const pct = Math.max(1, Math.round((ahorro / precioReg) * 100));
        const alertaCosto = costo > 0 && precioOf < costo
            ? ' · ⚠️ Menor al costo ($' + costo.toFixed(2) + ')'
            : '';
        infoEl.innerHTML = `<span style="color:${alertaCosto ? '#dc2626' : '#be123c'}; font-weight:700;">Ahorro para el cliente: -$${ahorro.toFixed(2)} (-${pct}%)${alertaCosto}</span>`;
    } else if (precioOf > 0 && precioReg > 0 && precioOf >= precioReg) {
        infoEl.innerHTML = `<span style="color:#d97706; font-weight:700;">El precio de oferta debe ser menor al precio regular ($${precioReg.toFixed(2)}) para mostrar rebaja.</span>`;
    } else {
        infoEl.innerHTML = `<span style="color:#64748b;">Si lo dejas vacío, se destacará arriba en <strong>Ofertas del Día</strong> con su precio regular.</span>`;
    }
}
window.actualizarResumenOfertaFormulario = actualizarResumenOfertaFormulario;

function resetearFormularioProducto() {
    ultimoOrigenCalculo = 'costo';
    const form = document.getElementById('form-producto');
    if (form) form.reset();
    const id = document.getElementById('prod-id');
    if (id) id.value = '';
    const codigoBarrasEl = document.getElementById('prod-codigo-barras');
    if (codigoBarrasEl) codigoBarrasEl.value = '';
    const gananciaInput = document.getElementById('prod-ganancia');
    if (gananciaInput && !gananciaInput.value) gananciaInput.value = '40';
    const input = document.getElementById('prod-imagen-input');
    if (input) input.value = '';
    productoImagenTemporal = '';
    productoImagenRespaldoBase64 = '';
    actualizarVistaImagenProducto();
    const stockInput = document.getElementById('prod-stock');
    if (stockInput) {
        stockInput.readOnly = false;
        stockInput.title = 'Stock inicial del nuevo producto.';
    }
    const catSelect = document.getElementById('prod-categoria');
    if (catSelect) catSelect.value = 'Dulces';
    const wrapNueva = document.getElementById('wrapper-nueva-categoria');
    if (wrapNueva) wrapNueva.style.display = 'none';
    const catNueva = document.getElementById('prod-categoria-nueva');
    if (catNueva) {
        catNueva.value = '';
        catNueva.required = false;
    }

    // Resetear switches de balanza y empaque múltiple
    const chkPesable = document.getElementById('prod-es-pesable');
    if (chkPesable) chkPesable.checked = false;
    toggleCamposPesables(false);

    const chkEmpaque = document.getElementById('prod-tiene-empaque');
    if (chkEmpaque) chkEmpaque.checked = false;
    toggleCamposEmpaque(false);

    const chkOferta = document.getElementById('prod-en-oferta');
    if (chkOferta) chkOferta.checked = false;
    const inputPrecioOferta = document.getElementById('prod-precio-oferta');
    if (inputPrecioOferta) inputPrecioOferta.value = '';
    const inputEtiquetaOferta = document.getElementById('prod-etiqueta-oferta');
    if (inputEtiquetaOferta) inputEtiquetaOferta.value = '';
    toggleCamposOferta(false);

    const boton = document.getElementById('btn-prod-save');
    if (boton) boton.innerHTML = '<i class="fas fa-save"></i> Guardar Producto';
}

async function guardarProducto(e) {
    if (e && e.preventDefault) e.preventDefault();

    const id = document.getElementById('prod-id').value.trim();
    const descripcion = document.getElementById('prod-descripcion').value.trim();
    const contenido = document.getElementById('prod-contenido').value.trim();
    const btnSave = document.getElementById('btn-prod-save');
    const originalBtnHtml = btnSave ? btnSave.innerHTML : '';

    // Si la imagen todavía se está subiendo en segundo plano, esperar a que culmine
    if (estaSubiendoImagenProducto && promesaSubidaImagen) {
        if (btnSave) {
            btnSave.disabled = true;
            btnSave.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Sincronizando imagen...';
        }
        try {
            await promesaSubidaImagen;
        } catch (err) {
            console.warn('[Productos] Espera de subida en segundo plano:', err);
        }
    }

    // Si la imagen sigue en formato base64/dataURI temporal, asegurar subida a Vercel Blob
    let imagenFinal = productoImagenTemporal || '';
    if (imagenFinal.startsWith('data:')) {
        if (btnSave) {
            btnSave.disabled = true;
            btnSave.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Guardando imagen...';
        }
        try {
            if (window.InventoryApp && window.InventoryApp.ImageCache) {
                const resultado = await window.InventoryApp.ImageCache.subirImagenVercelBlob(imagenFinal, 'productos', `prod_${Date.now()}.webp`);
                if (resultado && (resultado.viewUrl || resultado.url || resultado.pathname)) {
                    imagenFinal = resultado.viewUrl || resultado.url || (resultado.pathname ? `/api/avatar/view?pathname=${encodeURIComponent(resultado.pathname)}` : imagenFinal);
                    productoImagenTemporal = imagenFinal;
                    console.log('[Productos] Imagen sincronizada con Vercel Blob:', imagenFinal);
                    actualizarVistaImagenProducto('completado');
                }
            }
        } catch (uploadErr) {
            // Siguiendo los principios de la foto de perfil:
            // No emitimos aviso bloqueante de error ("Aviso: La imagen no pudo vincularse").
            // Mantenemos la copia optimizada local para que se guarde de forma segura
            // y se replique en Firestore y en los teléfonos de inmediato.
            console.warn('[Productos] Aviso al subir imagen a Vercel Blob en guardado, manteniendo copia optimizada:', uploadErr);
        } finally {
            if (btnSave) {
                btnSave.disabled = false;
                btnSave.innerHTML = originalBtnHtml;
            }
        }
    }

    let categoria = 'Dulces';
    const catSelect = document.getElementById('prod-categoria');
    if (catSelect) {
        if (catSelect.value === '__NUEVA__') {
            const catNuevaInput = document.getElementById('prod-categoria-nueva');
            categoria = (catNuevaInput ? catNuevaInput.value.trim() : '') || 'General';
            if (Array.isArray(AppState.categoriasPersonalizadas) && !AppState.categoriasPersonalizadas.includes(categoria)) {
                AppState.categoriasPersonalizadas.push(categoria);
            }
        } else {
            categoria = catSelect.value.trim() || 'General';
        }
    }

    const catNorm = categoria.trim().toLowerCase();
    const esComboDetectado = Boolean(
        catNorm === 'combos' || catNorm === 'combos & ofertas' || catNorm === 'super combos'
    );

    const esPesable = Boolean(document.getElementById('prod-es-pesable')?.checked);
    const unidadMedida = esPesable ? (document.getElementById('prod-unidad-medida')?.value || 'kg') : 'und';
    const tieneEmpaque = Boolean(document.getElementById('prod-tiene-empaque')?.checked);
    const empaqueNombre = document.getElementById('prod-empaque-nombre')?.value.trim() || 'Fardo';
    const empaqueContenido = parseFloat(document.getElementById('prod-empaque-contenido')?.value) || 0;
    const empaquePrecio = parseFloat(document.getElementById('prod-empaque-precio')?.value) || 0;
    const empaqueCosto = parseFloat(document.getElementById('prod-empaque-costo')?.value) || 0;

    const codigoBarras = (document.getElementById('prod-codigo-barras')?.value || '').trim();
    const precioRegular = parseFloat(document.getElementById('prod-precio').value) || 0;
    const enOferta = Boolean(document.getElementById('prod-en-oferta')?.checked);
    const rawPrecioOferta = parseFloat(document.getElementById('prod-precio-oferta')?.value) || 0;
    const precioOferta = (enOferta && rawPrecioOferta > 0 && rawPrecioOferta < precioRegular)
        ? Number(rawPrecioOferta.toFixed(2))
        : 0;
    const etiquetaOferta = enOferta
        ? ((document.getElementById('prod-etiqueta-oferta')?.value || '').trim() || 'Oferta del Día')
        : '';

    // IMPORTANTE: Descripción y Contenido/Medida son campos independientes.
    // Nunca usamos uno para construir o reemplazar el otro.
    const datosProducto = {
        codigo: document.getElementById('prod-codigo').value,
        codigoBarras: codigoBarras,
        nombre: document.getElementById('prod-nombre').value,
        categoria: categoria,
        costo: parseFloat(document.getElementById('prod-costo').value),
        ganancia: parseFloat(document.getElementById('prod-ganancia').value),
        precio: precioRegular,
        stock: parseFloat(document.getElementById('prod-stock').value) || 0,
        descripcion,
        contenido,
        imagen: imagenFinal,
        esCombo: esComboDetectado,
        tipo: esComboDetectado ? 'combo' : 'producto',
        isCombo: esComboDetectado,
        es_pesable: esPesable,
        esPesable: esPesable,
        unidad_medida: unidadMedida,
        unidadMedida: unidadMedida,
        tiene_empaque_multiple: tieneEmpaque,
        tieneEmpaqueMultiple: tieneEmpaque,
        empaque_nombre: empaqueNombre,
        empaqueNombre: empaqueNombre,
        empaque_contenido: empaqueContenido,
        empaqueContenido: empaqueContenido,
        empaque_precio: empaquePrecio,
        empaquePrecio: empaquePrecio,
        empaque_costo: empaqueCosto,
        empaqueCosto: empaqueCosto,
        enOferta: enOferta,
        precioOferta: precioOferta,
        etiquetaOferta: etiquetaOferta
    };

    let productoGuardado = null;
    if (id) {
        const idx = productos.findIndex(p => p.id === id);
        if (idx !== -1) {
            // Conservamos cualquier dato adicional del producto que ya exista.
            // Esto evita que editar Contenido/Medida borre la Descripción u otros campos.
            // Regla arquitectónica: editar un producto NO puede modificar stock.
            // El stock solo cambia mediante venta, retiro o auditoría.
            const stockActual = productos[idx].stock;
            productoGuardado = { ...productos[idx], ...datosProducto, stock: stockActual, id: productos[idx].id };
            productos[idx] = productoGuardado;
        }
    } else {
        // El ID interno nunca depende de la longitud del arreglo: no se reutiliza
        // aunque se eliminen productos durante la sesión.
        const nuevoId = `P${AppState.nextProductSequence++}`;
        productoGuardado = {
            id: nuevoId,
            ...datosProducto
        };
        if (esComboDetectado) {
            productos.unshift(productoGuardado);
        } else {
            productos.push(productoGuardado);
        }
    }

    // Persistir directamente en Firebase Firestore
    if (productoGuardado && window.InventoryApp && window.InventoryApp.Firebase && typeof window.InventoryApp.Firebase.guardarProducto === 'function') {
        try {
            await window.InventoryApp.Firebase.guardarProducto(productoGuardado, { incluirStock: !id, esNuevo: !id });
            if (productoImagenRespaldoBase64 && productoGuardado.imagen && !String(productoGuardado.imagen).startsWith('data:') && typeof window.InventoryApp.Firebase.guardarRespaldoImagenProducto === 'function') {
                window.InventoryApp.Firebase.guardarRespaldoImagenProducto(productoGuardado.id, productoImagenRespaldoBase64, {
                    nombre: productoGuardado.nombre,
                    blobUrl: productoGuardado.imagen
                }).catch(() => {});
            }
        } catch (err) {
            console.warn('[Productos] Error en guardado cloud:', err);
        }
    }

    if (window.InventoryApp && window.InventoryApp.Persistence) {
        window.InventoryApp.Persistence.guardar(true);
    }

    resetearFormularioProducto();
    prepararCodigoNuevoProducto();

    renderizarInventario();
    renderizarPosProductos();
    renderizarAuditoria(document.getElementById('auditoria-search') ? document.getElementById('auditoria-search').value : "");
    if (typeof renderizarResumenPerdidasEconomicas === 'function') {
        renderizarResumenPerdidasEconomicas();
    }
    if (typeof renderizarCatalogoCliente === 'function') {
        renderizarCatalogoCliente();
    }
    if (typeof renderizarCategoriasCatalogo === 'function') {
        renderizarCategoriasCatalogo();
    }
}

function editarProducto(id) {
    const p = productos.find(prod => prod.id === id);
    if (!p) return;

    if (typeof window.toggleFormularioProducto === 'function') {
        window.toggleFormularioProducto(true);
    }
    const formCard = document.getElementById('card-product-form') || document.getElementById('form-producto');
    if (formCard) {
        formCard.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }

    document.getElementById('prod-id').value = p.id;
    document.getElementById('prod-codigo').value = p.codigo;
    document.getElementById('prod-codigo').readOnly = true;
    const codigoBarrasInput = document.getElementById('prod-codigo-barras');
    if (codigoBarrasInput) codigoBarrasInput.value = p.codigoBarras || p.barcode || p.ean || '';
    document.getElementById('prod-nombre').value = p.nombre;
    document.getElementById('prod-costo').value = p.costo;
    document.getElementById('prod-ganancia').value = p.ganancia;
    document.getElementById('prod-precio').value = p.precio;
    document.getElementById('prod-stock').value = p.stock;
    document.getElementById('prod-stock').readOnly = true;
    document.getElementById('prod-stock').title = 'El stock solo se modifica mediante Venta, Retiro o Auditoría.';
    // Cargamos cada campo desde su propia propiedad.
    // Compatibilidad con registros antiguos: si existía "description", también lo recuperamos.
    document.getElementById('prod-descripcion').value = p.descripcion ?? p.description ?? '';
    document.getElementById('prod-contenido').value = p.contenido ?? p.medida ?? p.presentacion ?? '';

    const catSelect = document.getElementById('prod-categoria');
    const wrapNueva = document.getElementById('wrapper-nueva-categoria');
    const catNueva = document.getElementById('prod-categoria-nueva');
    if (catSelect) {
        const catVal = p.categoria || 'General';
        let optionExists = false;
        for (let i = 0; i < catSelect.options.length; i++) {
            if (catSelect.options[i].value.toLowerCase() === catVal.toLowerCase()) {
                catSelect.selectedIndex = i;
                optionExists = true;
                break;
            }
        }
        if (!optionExists) {
            const opt = document.createElement('option');
            opt.value = catVal;
            opt.textContent = `🏷️ ${catVal}`;
            const refNode = catSelect.querySelector('option[value="__NUEVA__"]');
            if (refNode) {
                catSelect.insertBefore(opt, refNode);
            } else {
                catSelect.appendChild(opt);
            }
            catSelect.value = catVal;
        }
        if (wrapNueva) wrapNueva.style.display = 'none';
        if (catNueva) catNueva.value = '';
    }

    productoImagenTemporal = p.imagen || '';
    productoImagenRespaldoBase64 = '';
    actualizarVistaImagenProducto();
    actualizarIndicadorGananciaUnitaria();

    // Cargar opciones de pesable y empaque múltiple
    const esPes = Boolean(p.es_pesable || p.esPesable);
    const chkPes = document.getElementById('prod-es-pesable');
    if (chkPes) chkPes.checked = esPes;
    toggleCamposPesables(esPes);
    const selUnidad = document.getElementById('prod-unidad-medida');
    if (selUnidad) selUnidad.value = p.unidad_medida || p.unidadMedida || 'kg';

    const tieneEmp = Boolean(p.tiene_empaque_multiple || p.tieneEmpaqueMultiple);
    const chkEmp = document.getElementById('prod-tiene-empaque');
    if (chkEmp) chkEmp.checked = tieneEmp;
    toggleCamposEmpaque(tieneEmp);

    const empNombre = document.getElementById('prod-empaque-nombre');
    if (empNombre) empNombre.value = p.empaque_nombre || p.empaqueNombre || 'Fardo';
    const empContenido = document.getElementById('prod-empaque-contenido');
    if (empContenido) empContenido.value = p.empaque_contenido || p.empaqueContenido || '';
    const empPrecio = document.getElementById('prod-empaque-precio');
    if (empPrecio) empPrecio.value = p.empaque_precio || p.empaquePrecio || '';

    // Cargar campos de Oferta del Día
    const enOf = Boolean(p.enOferta);
    const chkOf = document.getElementById('prod-en-oferta');
    if (chkOf) chkOf.checked = enOf;
    const inpOfPrecio = document.getElementById('prod-precio-oferta');
    if (inpOfPrecio) inpOfPrecio.value = (Number(p.precioOferta || 0) > 0) ? Number(p.precioOferta).toFixed(2) : '';
    const inpOfEtiqueta = document.getElementById('prod-etiqueta-oferta');
    if (inpOfEtiqueta) inpOfEtiqueta.value = p.etiquetaOferta || '';
    toggleCamposOferta(enOf);

    document.getElementById('btn-prod-save').innerHTML = '<i class="fas fa-save"></i> Actualizar Producto';
}

function normalizarDatosProducto(p) {
    if (!p || typeof p !== 'object') return p;

    // Migración segura de datos anteriores. La descripción y el contenido
    // permanecen separados aunque el producto haya sido creado con una versión vieja.
    if (p.descripcion === undefined && p.description !== undefined) {
        p.descripcion = p.description;
    }
    if (p.contenido === undefined) {
        p.contenido = p.medida ?? p.presentacion ?? '';
    }
    p.codigoBarras = String(p.codigoBarras || p.barcode || p.ean || '').trim();
    const precio = Number(p.precio) || 0;
    const costo = Number(p.costo) || 0;
    if (p.gananciaUnitaria === undefined || isNaN(p.gananciaUnitaria)) {
        p.gananciaUnitaria = Number((precio - costo).toFixed(2));
    }

    // Normalizar pesable y empaque múltiple
    p.es_pesable = Boolean(p.es_pesable || p.esPesable);
    p.esPesable = p.es_pesable;
    p.unidad_medida = p.unidad_medida || p.unidadMedida || (p.es_pesable ? 'kg' : 'und');
    p.unidadMedida = p.unidad_medida;
    p.tiene_empaque_multiple = Boolean(p.tiene_empaque_multiple || p.tieneEmpaqueMultiple);
    p.tieneEmpaqueMultiple = p.tiene_empaque_multiple;
    p.empaque_nombre = p.empaque_nombre || p.empaqueNombre || 'Fardo';
    p.empaqueNombre = p.empaque_nombre;
    p.empaque_contenido = Number(p.empaque_contenido || p.empaqueContenido || 0);
    p.empaqueContenido = p.empaque_contenido;
    p.empaque_precio = Number(p.empaque_precio || p.empaquePrecio || 0);
    p.empaquePrecio = p.empaque_precio;
    p.empaque_costo = Number(p.empaque_costo || p.empaqueCosto || 0);
    p.empaqueCosto = p.empaque_costo;
    p.enOferta = Boolean(p.enOferta);
    p.precioOferta = Number(p.precioOferta || 0);
    p.etiquetaOferta = String(p.etiquetaOferta || '').trim();
    p.stock = Number(p.stock || 0);

    return p;
}

function normalizarProductos() {
    if ((!Array.isArray(productos) || productos.length === 0) && typeof PRODUCTOS_INVENTARIO_PDF !== 'undefined' && Array.isArray(PRODUCTOS_INVENTARIO_PDF)) {
        productos = JSON.parse(JSON.stringify(PRODUCTOS_INVENTARIO_PDF));
        AppState.productos = productos;
    }
    productos = productos.map(normalizarDatosProducto);
}

let busquedaInventario = '';
let filtroStockInventario = 'todos';
let filtroStockCantidad = typeof obtenerUmbralStockBajo === 'function' ? obtenerUmbralStockBajo() : 5;
let filtroStockOperador = '<=';

try {
    const savedCant = localStorage.getItem('inv_filtro_stock_cant') || localStorage.getItem('umbral_stock_bajo');
    if (savedCant !== null && !isNaN(parseInt(savedCant, 10))) {
        filtroStockCantidad = Math.max(0, parseInt(savedCant, 10));
    }
    const savedOp = localStorage.getItem('inv_filtro_stock_op');
    if (savedOp && ['<=', '=', '>='].includes(savedOp)) {
        filtroStockOperador = savedOp;
    }
} catch (_) {}

function alClickChipStockCustom(e) {
    filtroStockInventario = 'bajo';
    ['todos', 'bajo', 'agotado'].forEach(st => {
        const chip = document.getElementById(`chip-stock-${st}`);
        if (chip) {
            if (st === 'bajo') chip.classList.add('active');
            else chip.classList.remove('active');
        }
    });
    renderizarInventario();
}
window.alClickChipStockCustom = alClickChipStockCustom;

function alCambiarOperadorStock(e) {
    if (e && e.stopPropagation) e.stopPropagation();
    const select = document.getElementById('inv-stock-operador') || (e ? e.target : null);
    if (select) {
        filtroStockOperador = select.value || '<=';
        try { localStorage.setItem('inv_filtro_stock_op', filtroStockOperador); } catch (_) {}
    }
    filtroStockInventario = 'bajo';
    ['todos', 'bajo', 'agotado'].forEach(st => {
        const chip = document.getElementById(`chip-stock-${st}`);
        if (chip) {
            if (st === 'bajo') chip.classList.add('active');
            else chip.classList.remove('active');
        }
    });
    renderizarInventario();
}
window.alCambiarOperadorStock = alCambiarOperadorStock;

function alCambiarCantidadStock(e) {
    if (e && e.stopPropagation) e.stopPropagation();
    const input = document.getElementById('inv-stock-cantidad-input') || (e ? e.target : null);
    if (input) {
        const val = parseInt(input.value, 10);
        filtroStockCantidad = isNaN(val) ? 0 : Math.max(0, val);
        if (typeof fijarUmbralStockBajo === 'function') {
            fijarUmbralStockBajo(filtroStockCantidad);
        } else {
            try { localStorage.setItem('inv_filtro_stock_cant', String(filtroStockCantidad)); } catch (_) {}
        }
    }
    filtroStockInventario = 'bajo';
    ['todos', 'bajo', 'agotado', 'oferta'].forEach(st => {
        const chip = document.getElementById(`chip-stock-${st}`);
        if (chip) {
            if (st === 'bajo') chip.classList.add('active');
            else chip.classList.remove('active');
        }
    });
    renderizarInventario();

    // Actualizar catálogo del POS y cliente en vivo para que el indicador amarillo refleje el nuevo umbral
    if (typeof window.renderizarCatalogoPOS === 'function') {
        window.renderizarCatalogoPOS();
    }
    if (typeof window.renderizarCatalogoCliente === 'function') {
        window.renderizarCatalogoCliente();
    }
}
window.alCambiarCantidadStock = alCambiarCantidadStock;

function filtrarInventarioTexto(valor) {
    busquedaInventario = (valor || '').toLowerCase().trim();
    const btnClear = document.getElementById('btn-clear-inv-search');
    if (btnClear) {
        btnClear.style.display = busquedaInventario ? 'inline-flex' : 'none';
    }
    if (!busquedaInventario) {
        if (typeof programarFiltroFluido === 'function') {
            programarFiltroFluido('inv-search', renderizarInventario, 0);
        } else {
            renderizarInventario();
        }
        return;
    }
    if (typeof programarFiltroFluido === 'function') {
        programarFiltroFluido('inv-search', renderizarInventario, 95);
    } else {
        renderizarInventario();
    }
}
window.filtrarInventarioTexto = filtrarInventarioTexto;

function limpiarBusquedaInventario() {
    busquedaInventario = '';
    const input = document.getElementById('inventario-buscar-input');
    if (input) input.value = '';
    const btnClear = document.getElementById('btn-clear-inv-search');
    if (btnClear) btnClear.style.display = 'none';
    renderizarInventario();
}
window.limpiarBusquedaInventario = limpiarBusquedaInventario;

function filtrarInventarioStock(estado) {
    filtroStockInventario = estado || 'todos';
    ['todos', 'bajo', 'agotado', 'oferta'].forEach(st => {
        const chip = document.getElementById(`chip-stock-${st}`);
        if (chip) {
            if (st === filtroStockInventario) chip.classList.add('active');
            else chip.classList.remove('active');
        }
    });
    renderizarInventario();
}
window.filtrarInventarioStock = filtrarInventarioStock;

function nuevoProductoDesdeInventario() {
    resetearFormularioProducto();
    if (typeof window.toggleFormularioProducto === 'function') {
        window.toggleFormularioProducto(true);
    }
    const formCard = document.getElementById('card-product-form') || document.getElementById('form-producto');
    if (formCard) {
        formCard.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
    setTimeout(() => {
        const inputNombre = document.getElementById('prod-nombre');
        if (inputNombre) inputNombre.focus();
    }, 250);
}
window.nuevoProductoDesdeInventario = nuevoProductoDesdeInventario;

function toggleFormularioProducto(forzar) {
    const form = document.getElementById('form-producto');
    const icon = document.getElementById('icon-toggle-form');
    const lbl = document.getElementById('lbl-toggle-form');
    if (!form) return;
    const estaOculto = form.style.display === 'none';
    const mostrar = forzar !== undefined ? Boolean(forzar) : estaOculto;
    form.style.display = mostrar ? 'block' : 'none';
    if (icon) icon.className = mostrar ? 'fas fa-chevron-up' : 'fas fa-chevron-down';
    if (lbl) lbl.textContent = mostrar ? 'Ocultar' : 'Mostrar Formulario';
}
window.toggleFormularioProducto = toggleFormularioProducto;

function renderizarInventario() {
    normalizarProductos();
    const tbody = document.getElementById('inventario-body');
    const mobileList = document.getElementById('inventario-mobile-list');

    // Valor del inventario a costo: cuánto dinero está invertido actualmente en stock.
    const totalCosto = productos.reduce((total, p) => {
        return total + (Number(p.costo) || 0) * (Number(p.stock) || 0);
    }, 0);

    // Ganancia esperada si se vende todo el stock al precio de venta configurado.
    const gananciaEsperada = productos.reduce((total, p) => {
        return total + ((Number(p.precio) || 0) - (Number(p.costo) || 0)) * (Number(p.stock) || 0);
    }, 0);

    const prodsConPerdida = productos.filter(p => Number(p.stock) > 0 && Number(p.costo) > 0 && Number(p.precio) < Number(p.costo));

    const totalCostoUsd = document.getElementById('inventario-total-costo-usd');
    const totalCostoBs = document.getElementById('inventario-total-costo-ves');
    const gananciaUsd = document.getElementById('inventario-ganancia-esperada-usd');
    const gananciaBs = document.getElementById('inventario-ganancia-esperada-ves');
    const cardGanancia = document.getElementById('inventario-card-ganancia-esperada');
    const titleGanancia = document.getElementById('inventario-title-ganancia-esperada');
    const alertaGanancia = document.getElementById('inventario-alerta-ganancia-negativa');

    if (totalCostoUsd) totalCostoUsd.textContent = `$${totalCosto.toFixed(2)}`;
    if (totalCostoBs) totalCostoBs.textContent = `Bs. ${tasaActiva > 0 ? (totalCosto * tasaActiva).toFixed(2) : '—'}`;
    
    if (gananciaUsd) {
        gananciaUsd.textContent = `$${gananciaEsperada.toFixed(2)}`;
        if (gananciaEsperada < 0) {
            gananciaUsd.style.color = '#dc2626';
        } else {
            gananciaUsd.style.color = 'var(--success, #16a34a)';
        }
    }
    if (gananciaBs) {
        gananciaBs.textContent = `Bs. ${tasaActiva > 0 ? (gananciaEsperada * tasaActiva).toFixed(2) : '—'}`;
        if (gananciaEsperada < 0) {
            gananciaBs.style.color = '#dc2626';
        } else {
            gananciaBs.style.color = '';
        }
    }

    if (cardGanancia) {
        if (gananciaEsperada < 0 || prodsConPerdida.length > 0) {
            cardGanancia.style.borderLeftColor = '#dc2626';
            if (titleGanancia) titleGanancia.textContent = 'PROYECCIÓN DE GANANCIA (ALERTA)';
            if (alertaGanancia) {
                alertaGanancia.style.display = 'block';
                alertaGanancia.innerHTML = `<i class="fas fa-triangle-exclamation"></i> <strong>Atención:</strong> Tienes ${prodsConPerdida.length} producto(s) con precio menor al costo (margen negativo). Pulsa en "Ajustar PVP" o "Editar" para corregir el precio de venta.`;
            }
        } else {
            cardGanancia.style.borderLeftColor = 'var(--success, #16a34a)';
            if (titleGanancia) titleGanancia.textContent = 'GANANCIA ESPERADA';
            if (alertaGanancia) alertaGanancia.style.display = 'none';
        }
    }

    // Filtrado de productos para la vista
    let prodsFiltrados = [...productos];
    if (busquedaInventario) {
        const q = busquedaInventario.toLowerCase();
        prodsFiltrados = prodsFiltrados.filter(p => 
            (p.nombre && p.nombre.toLowerCase().includes(q)) ||
            (p.codigo && String(p.codigo).toLowerCase().includes(q)) ||
            (p.codigoBarras && String(p.codigoBarras).toLowerCase().includes(q)) ||
            (p.barcode && String(p.barcode).toLowerCase().includes(q)) ||
            (p.categoria && p.categoria.toLowerCase().includes(q)) ||
            (p.descripcion && p.descripcion.toLowerCase().includes(q)) ||
            (p.contenido && p.contenido.toLowerCase().includes(q))
        );
    }
    // Sincronizar inputs del chip de stock en el DOM si no están en foco activo
    const inputCantEl = document.getElementById('inv-stock-cantidad-input');
    if (inputCantEl && document.activeElement !== inputCantEl && String(inputCantEl.value) !== String(filtroStockCantidad)) {
        inputCantEl.value = filtroStockCantidad;
    }
    const selectOpEl = document.getElementById('inv-stock-operador');
    if (selectOpEl && selectOpEl.value !== filtroStockOperador) {
        selectOpEl.value = filtroStockOperador;
    }

    if (filtroStockInventario === 'bajo') {
        const cantObjetivo = Number(filtroStockCantidad !== undefined ? filtroStockCantidad : 5);
        const op = filtroStockOperador || '<=';
        prodsFiltrados = prodsFiltrados.filter(p => {
            const stock = Number(p.stock || 0);
            if (op === '<=') {
                if (cantObjetivo === 0) return stock <= 0;
                return stock > 0 && stock <= cantObjetivo;
            } else if (op === '=') {
                return stock === cantObjetivo;
            } else if (op === '>=') {
                return stock >= cantObjetivo;
            }
            return stock <= cantObjetivo;
        });
    } else if (filtroStockInventario === 'agotado') {
        prodsFiltrados = prodsFiltrados.filter(p => Number(p.stock || 0) <= 0);
    } else if (filtroStockInventario === 'oferta') {
        prodsFiltrados = prodsFiltrados.filter(p => esProductoEnOferta(p));
    }

    const totalOfertasInv = productos.filter(p => esProductoEnOferta(p)).length;
    const chipOfertaCount = document.getElementById('chip-stock-oferta-count');
    if (chipOfertaCount) {
        chipOfertaCount.textContent = totalOfertasInv > 0 ? ` (${totalOfertasInv})` : '';
    }

    const badgeTotal = document.getElementById('inventario-total-items-badge');
    if (badgeTotal) {
        badgeTotal.textContent = `${prodsFiltrados.length} ${prodsFiltrados.length === 1 ? 'producto' : 'productos'}${prodsFiltrados.length !== productos.length ? ` (de ${productos.length})` : ''}`;
    }
    if (typeof window.actualizarBadgeReposicionCompras === 'function') {
        window.actualizarBadgeReposicionCompras();
    }

    // Mensaje contextual para estados vacíos
    let mensajeVacio = 'Prueba ajustando los filtros de búsqueda';
    if (filtroStockInventario === 'bajo') {
        const opSign = filtroStockOperador === '<=' ? '≤' : (filtroStockOperador === '>=' ? '≥' : '=');
        mensajeVacio = `No hay productos con Stock ${opSign} ${filtroStockCantidad}`;
    } else if (filtroStockInventario === 'agotado') {
        mensajeVacio = 'No hay productos con stock agotado';
    } else if (filtroStockInventario === 'oferta') {
        mensajeVacio = 'No tienes productos marcados en Oferta del Día todavía';
    } else if (busquedaInventario) {
        mensajeVacio = `No se encontraron coincidencias para "${busquedaInventario}"`;
    }

    // 1. Renderizar Vista Móvil: Opción A - Vista en Lista Horizontal / Row Item
    if (mobileList) {
        if (prodsFiltrados.length === 0) {
            mobileList.innerHTML = `
                <div class="inventario-empty-state">
                    <i class="fas fa-box-open"></i>
                    <p>No se encontraron productos</p>
                    <small>${busquedaInventario || filtroStockInventario !== 'todos' ? mensajeVacio : 'Registra tu primer producto con el botón superior'}</small>
                </div>
            `;
        } else {
            mobileList.innerHTML = prodsFiltrados.map(p => {
                const stock = Number(p.stock || 0);
                const precioRegular = Number(p.precio || 0);
                const precioEfectivo = obtenerPrecioEfectivoProducto(p);
                const enOf = esProductoEnOferta(p);
                const tieneRebaja = enOf && precioEfectivo < precioRegular;
                const etqOf = obtenerEtiquetaOfertaProducto(p);
                const precioUSD = precioEfectivo;
                const precioVES = tasaActiva > 0 ? (precioUSD * tasaActiva) : 0;
                const costoUSD = Number(p.costo || 0);
                const ganancia = Number(p.ganancia || 0);
                const esAgotado = stock <= 0;
                const esCombo = (typeof esProductoCombo === 'function') ? esProductoCombo(p) : Boolean(p.esCombo === true && (Array.isArray(p.items) && p.items.length > 0));

                const imagenSrc = (typeof obtenerImagenProducto === 'function' ? obtenerImagenProducto(p) : (p.imagen || ''));

                const umbralBajo = typeof obtenerUmbralStockBajo === 'function' ? obtenerUmbralStockBajo() : (filtroStockCantidad || 5);

                return `
                    <div class="inventario-item-card ${esAgotado ? 'card-agotado' : ''} ${enOf ? 'card-en-oferta' : ''}" id="inv-card-${p.id}">
                        <div class="inventario-item-img-wrap">
                            <img src="${imagenSrc}" data-original-src="${p.imagen || ''}" data-prod-nombre="${escaparHtmlInventario(p.nombre)}" data-prod-cat="${escaparHtmlInventario(p.categoria || 'Snacks')}" alt="${escaparHtmlInventario(p.nombre)}" class="inventario-item-img" loading="lazy" onerror="alFallarCargaImagen(this)">
                            ${esAgotado ? '<span class="inv-badge-agotado">Agotado</span>' : ''}
                            ${enOf ? `<span class="prod-badge-oferta-corner">🔥 ${escaparHtmlInventario(etqOf)}</span>` : (esCombo ? '<span class="inv-badge-combo"><i class="fas fa-fire"></i></span>' : '')}
                        </div>

                        <div class="inventario-item-body">
                            <div class="inventario-item-meta">
                                <span class="inv-code">#${p.codigo || p.id}</span>
                                <span class="inv-cat-badge ${esCombo ? 'is-combo' : ''}">
                                    ${esCombo ? '🔥 Combo' : escaparHtmlInventario(p.categoria || 'General')}
                                </span>
                                ${enOf ? `<span class="prod-badge-oferta-inline"><i class="fas fa-bolt"></i> ${escaparHtmlInventario(etqOf)}</span>` : ''}
                                ${esAgotado 
                                    ? '<span class="inv-stock-pill stock-agotado"><i class="fas fa-circle-xmark"></i> 0 disp.</span>'
                                    : (stock > 0 && stock <= umbralBajo 
                                        ? `<span class="inv-stock-pill stock-bajo"><i class="fas fa-triangle-exclamation"></i> ${stock} disp.</span>`
                                        : `<span class="inv-stock-pill stock-ok"><i class="fas fa-check"></i> ${stock} disp.</span>`
                                    )
                                }
                            </div>

                            <h4 class="inventario-item-title" title="${escaparHtmlInventario(p.nombre)}">${escaparHtmlInventario(p.nombre)}</h4>

                            ${p.contenido ? `<div class="inv-item-contenido"><i class="fas fa-cube"></i> ${escaparHtmlInventario(p.contenido)}</div>` : ''}

                            <div class="inventario-item-pricing-row">
                                <div class="inv-prices-block">
                                    ${tieneRebaja ? `<span class="price-old-strike">$${precioRegular.toFixed(2)}</span>` : ''}
                                    <span class="inv-price-usd ${enOf ? 'price-oferta-now' : ''}" style="${!enOf && costoUSD > 0 && precioUSD < costoUSD ? 'color:#dc2626; font-weight:800;' : ''}">$${precioUSD.toFixed(2)}</span>
                                    <span class="inv-price-ves">Bs. ${precioVES > 0 ? precioVES.toFixed(2) : '—'}</span>
                                </div>
                                <div class="inv-cost-margin">
                                    <span>Costo (PU): <strong>$${costoUSD.toFixed(2)}</strong></span>
                                    ${costoUSD > 0 && precioUSD < costoUSD 
                                        ? `<span class="inv-margin-tag" style="background:#fee2e2; color:#dc2626; border:1px solid #fca5a5; font-weight:800;" title="Venta a pérdida: El precio de venta es menor al costo"><i class="fas fa-triangle-exclamation"></i> ${ganancia}% (GU: -$${Math.abs(precioUSD - costoUSD).toFixed(2)})</span>`
                                        : `<span class="inv-margin-tag" title="Ganancia Unitaria GU: $${(precioUSD - costoUSD).toFixed(2)}">${ganancia >= 0 ? '+' : ''}${ganancia}% <small style="font-weight:700; opacity:0.9;">(GU: +$${(precioUSD - costoUSD).toFixed(2)})</small></span>`
                                    }
                                </div>
                            </div>
                        </div>

                        <div class="inventario-item-actions">
                            <button type="button" class="btn-inv-action" onclick="abrirModalOfertaRapidaProducto('${p.id}')" title="${enOf ? 'Editar o quitar Oferta del Día' : 'Poner en Oferta del Día'}" aria-label="Oferta del día" style="${enOf ? 'background:#e11d48; color:#ffffff; border:1px solid #be123c;' : 'background:#fff1f2; color:#be123c; border:1px solid #fecdd3;'}">
                                <i class="fas fa-fire"></i>
                                <span>${enOf ? 'En Oferta' : 'Oferta'}</span>
                            </button>
                            <button type="button" class="btn-inv-action" onclick="abrirModalMovimientosStock('${p.id}')" title="Ver movimientos y desglose de stock" aria-label="Ver movimientos" style="background:#f0f9ff; color:#0284c7; border:1px solid #bae6fd;">
                                <i class="fas fa-boxes-packing"></i>
                                <span>Kardex</span>
                            </button>
                            <button type="button" class="btn-inv-action btn-inv-edit" onclick="editarProducto('${p.id}')" title="Editar producto" aria-label="Editar producto" style="${costoUSD > 0 && precioUSD < costoUSD ? 'background:#f97316; color:#ffffff;' : ''}">
                                <i class="fas fa-pen-to-square"></i>
                                <span>${costoUSD > 0 && precioUSD < costoUSD ? 'Ajustar PVP' : 'Editar'}</span>
                            </button>
                            <button type="button" class="btn-inv-action btn-inv-retire" onclick="abrirModalEliminarProducto('${p.id}')" title="Retirar o dar de baja" aria-label="Retirar producto">
                                <i class="fas fa-trash-can"></i>
                                <span>Baja</span>
                            </button>
                        </div>
                    </div>
                `;
            }).join('');
        }
    }

    // 2. Renderizar Vista Escritorio: Tabla tradicional
    if (tbody) {
        if (prodsFiltrados.length === 0) {
            tbody.innerHTML = `
                <tr>
                    <td colspan="11" style="text-align: center; padding: 32px 16px; color: var(--text-muted, #94a3b8);">
                        <i class="fas fa-box-open" style="font-size: 1.8rem; margin-bottom: 8px; opacity: 0.5;"></i>
                        <div style="font-weight:600; font-size:0.95rem; margin-bottom:4px;">No se encontraron productos</div>
                        <small style="color:var(--text-muted, #64748b);">${busquedaInventario || filtroStockInventario !== 'todos' ? mensajeVacio : 'Registra tu primer producto con el botón superior'}</small>
                    </td>
                </tr>
            `;
        } else {
            const umbralBajo = typeof obtenerUmbralStockBajo === 'function' ? obtenerUmbralStockBajo() : (filtroStockCantidad || 5);
            tbody.innerHTML = prodsFiltrados.map(p => {
                const stock = Number(p.stock || 0);
                const precioRegular = Number(p.precio || 0);
                const precioEfectivo = obtenerPrecioEfectivoProducto(p);
                const enOf = esProductoEnOferta(p);
                const tieneRebaja = enOf && precioEfectivo < precioRegular;
                const etqOf = obtenerEtiquetaOfertaProducto(p);
                const esPerdida = Number(p.costo || 0) > 0 && precioEfectivo < Number(p.costo || 0);
                return `
                <tr style="${esPerdida ? 'background:#fffbfb;' : (enOf ? 'background:rgba(255,241,242,0.45);' : '')}">
                    <td>
                        <div>${p.codigo}</div>
                        ${p.codigoBarras ? `<small style="display:inline-flex; align-items:center; gap:4px; margin-top:2px; color:#0369a1; font-size:0.72rem; font-weight:700; font-family:monospace;"><i class="fas fa-barcode"></i> ${escaparHtmlInventario(p.codigoBarras)}</small>` : ''}
                    </td>
                    <td>
                        <div class="inventory-product-cell">
                            <div class="inventory-product-thumb">
                                <img src="${typeof obtenerImagenProducto === 'function' ? obtenerImagenProducto(p) : (p.imagen || '')}" data-original-src="${p.imagen || ''}" data-prod-nombre="${escaparHtmlInventario(p.nombre)}" data-prod-cat="${escaparHtmlInventario(p.categoria || 'Snacks')}" alt="${p.nombre}" loading="lazy" onerror="alFallarCargaImagen(this)">
                            </div>
                            <div>
                                <div class="inventory-product-name">${p.nombre}</div>
                                ${enOf ? `<span class="prod-badge-oferta-inline" style="margin-top:3px;">🔥 ${escaparHtmlInventario(etqOf)}</span>` : ''}
                            </div>
                        </div>
                    </td>
                    <td>
                        <span class="badge" style="background:${(typeof esProductoCombo === 'function' ? esProductoCombo(p) : p.esCombo) ? '#ffedd5' : '#f1f5f9'}; color:${(typeof esProductoCombo === 'function' ? esProductoCombo(p) : p.esCombo) ? '#c2410c' : '#334155'}; font-size:0.75rem; font-weight:700; border:1px solid ${(typeof esProductoCombo === 'function' ? esProductoCombo(p) : p.esCombo) ? '#fdba74' : '#cbd5e1'}; padding:3px 8px; border-radius:12px; white-space:nowrap;">
                            ${(typeof esProductoCombo === 'function' ? esProductoCombo(p) : p.esCombo) ? '🔥 ' : '🏷️ '}${escaparHtmlInventario(p.categoria || 'General')}
                        </span>
                    </td>
                    <td class="inventory-description">${p.descripcion ? escaparHtmlInventario(p.descripcion) : '<span class="inventory-empty">Sin descripción</span>'}</td>
                    <td class="inventory-content-cell">${p.contenido ? escaparHtmlInventario(p.contenido) : '<span class="inventory-empty">—</span>'}</td>
                    <td class="num font-weight-bold" title="PU: Precio Unitario">$${p.costo.toFixed(2)}</td>
                    <td class="num">
                        ${esPerdida 
                            ? `<span class="badge" style="background:#fee2e2; color:#dc2626; font-weight:800; border:1px solid #fca5a5; padding:3px 7px; border-radius:6px;" title="Venta a pérdida: El precio de venta es menor al costo"><i class="fas fa-triangle-exclamation"></i> ${p.ganancia}%</span><br><small style="color:#dc2626; font-size:0.72rem; font-weight:700;">GU: -$${Math.abs(precioEfectivo - p.costo).toFixed(2)}</small>`
                            : `<span style="color:${p.ganancia > 0 ? '#16a34a' : 'inherit'}; font-weight:600;">+${p.ganancia}%</span><br><small style="color:var(--text-muted, #64748b); font-size:0.75rem; font-weight:600;" title="GU: Ganancia Unitaria ($) = PV - PU">GU: +$${(precioEfectivo - (p.costo || 0)).toFixed(2)}</small>`
                        }
                    </td>
                    <td class="num">
                        ${tieneRebaja
                            ? `<span class="price-old-strike">$${precioRegular.toFixed(2)}</span><br><strong class="price-oferta-now" title="Precio Oferta del Día">$${precioEfectivo.toFixed(2)}</strong>`
                            : (esPerdida 
                                ? `<strong style="color:#dc2626;" title="PV: Precio Venta">$${precioEfectivo.toFixed(2)}</strong><br><span style="color:#dc2626; font-size:0.72rem; font-weight:700;">⚠️ Menor al costo</span>`
                                : `<strong title="PV: Precio Venta">$${precioEfectivo.toFixed(2)}</strong>`
                            )
                        }
                    </td>
                    <td class="num">Bs. ${tasaActiva > 0 ? (precioEfectivo * tasaActiva).toFixed(2) : '—'}</td>
                    <td class="num font-weight-bold" style="${stock > 0 && stock <= umbralBajo ? 'color:#d97706;' : ''}">${p.stock}</td>
                    <td class="inventory-actions" style="white-space:nowrap;">
                        <button type="button" class="btn" onclick="abrirModalOfertaRapidaProducto('${p.id}')" style="${enOf ? 'background:#e11d48; border-color:#be123c; color:#ffffff;' : 'background:#fff1f2; border:1px solid #fda4af; color:#be123c;'} font-weight:700; padding:4px 8px; border-radius:6px; font-size:0.78rem; display:inline-flex; align-items:center; gap:4px;" title="${enOf ? 'Editar o quitar Oferta del Día' : 'Marcar como Oferta del Día'}">
                            <i class="fas fa-fire"></i> ${enOf ? 'En Oferta' : 'Oferta'}
                        </button>
                        <button type="button" class="btn btn-info" onclick="abrirModalMovimientosStock('${p.id}')" style="background:#0284c7; border-color:#0369a1; color:#ffffff; font-weight:600; padding:4px 8px; border-radius:6px; font-size:0.78rem; display:inline-flex; align-items:center; gap:4px;" title="Ver desglose y movimientos de stock (Kardex)">
                            <i class="fas fa-boxes-packing"></i> Kardex
                        </button>
                        ${esPerdida 
                            ? `<button class="btn btn-warning" onclick="editarProducto('${p.id}')" style="background:#f97316; border-color:#ea580c; color:#ffffff; font-weight:700;" title="Ajustar precio de venta">Ajustar PVP</button>`
                            : `<button class="btn btn-warning" onclick="editarProducto('${p.id}')">Editar</button>`
                        }
                        <button class="btn btn-danger" onclick="abrirModalEliminarProducto('${p.id}')">Retirar</button>
                    </td>
                </tr>
            `;
            }).join('');
        }
    }

    renderizarHistorialEliminaciones();
    renderizarResumenPerdidasEconomicas();
}

// ============================================================================
// MODAL RÁPIDO DE OFERTA DEL DÍA (1 CLIC DESDE INVENTARIO)
// ============================================================================
let _ofertaRapidaProdId = null;

function abrirModalOfertaRapidaProducto(prodId) {
    const p = productos.find(prod => prod.id === prodId);
    if (!p) return;
    _ofertaRapidaProdId = prodId;

    let modal = document.getElementById('modal-oferta-rapida-producto');
    if (!modal) {
        modal = document.createElement('div');
        modal.id = 'modal-oferta-rapida-producto';
        modal.className = 'modal';
        modal.style.zIndex = '10040';
        modal.onclick = function (ev) {
            if (ev.target === modal) cerrarModalOfertaRapidaProducto();
        };
        document.body.appendChild(modal);
    }

    const precioReg = Number(p.precio || 0);
    const costo = Number(p.costo || 0);
    const enOf = Boolean(p.enOferta);
    const precioOfActual = Number(p.precioOferta || 0) > 0 && Number(p.precioOferta) < precioReg
        ? Number(p.precioOferta).toFixed(2)
        : '';
    const etiquetaActual = p.etiquetaOferta || 'Oferta del Día';

    modal.innerHTML = `
        <div class="modal-content" style="max-width:460px; border-radius:16px; animation: modalPop 0.22s ease-out;">
            <div style="display:flex; justify-content:space-between; align-items:center; padding-bottom:10px; margin-bottom:12px; border-bottom:1px solid var(--border, #e2e8f0);">
                <h3 style="margin:0; font-size:1.1rem; display:flex; align-items:center; gap:8px; color:#be123c;">
                    <i class="fas fa-fire"></i> Oferta del Día
                </h3>
                <button type="button" class="btn-icon-tasa" onclick="cerrarModalOfertaRapidaProducto()"><i class="fas fa-times"></i></button>
            </div>

            <div style="background:var(--bg-main, #f8fafc); border:1px solid var(--border-color, #e2e8f0); border-radius:10px; padding:10px 12px; margin-bottom:12px;">
                <div style="font-weight:800; font-size:0.95rem; color:var(--text-main);">${escaparHtmlInventario(p.nombre)}</div>
                <div style="font-size:0.8rem; color:var(--text-muted); margin-top:3px;">
                    Precio regular: <strong style="color:var(--text-main);">$${precioReg.toFixed(2)}</strong>
                    ${costo > 0 ? ` · Costo: <strong>$${costo.toFixed(2)}</strong>` : ''}
                    · Stock: <strong>${p.stock}</strong>
                </div>
            </div>

            <div style="margin-bottom:12px;">
                <label style="display:block; font-size:0.78rem; font-weight:800; color:var(--text-muted); margin-bottom:6px;">Rebaja rápida (opcional):</label>
                <div style="display:flex; gap:6px; flex-wrap:wrap;">
                    <button type="button" class="pos-desc-chip" onclick="aplicarDescuentoPorcentajeOfertaRapida(10)">-10%</button>
                    <button type="button" class="pos-desc-chip" onclick="aplicarDescuentoPorcentajeOfertaRapida(15)">-15%</button>
                    <button type="button" class="pos-desc-chip" onclick="aplicarDescuentoPorcentajeOfertaRapida(20)">-20%</button>
                    <button type="button" class="pos-desc-chip" onclick="aplicarDescuentoPorcentajeOfertaRapida(30)">-30%</button>
                    <button type="button" class="pos-desc-chip" onclick="aplicarDescuentoPorcentajeOfertaRapida(0)">Solo destacar</button>
                </div>
            </div>

            <div style="display:grid; grid-template-columns:1fr 1fr; gap:10px; margin-bottom:10px;">
                <div class="form-group" style="margin-bottom:0;">
                    <label style="font-size:0.8rem; font-weight:700;">Precio Oferta ($ USD)</label>
                    <input type="number" id="oferta-rapida-precio" step="0.01" min="0" value="${precioOfActual}" placeholder="Ej: ${(precioReg * 0.85).toFixed(2)}" oninput="actualizarPreviewOfertaRapida()">
                </div>
                <div class="form-group" style="margin-bottom:0;">
                    <label style="font-size:0.8rem; font-weight:700;">Etiqueta visible</label>
                    <input type="text" id="oferta-rapida-etiqueta" maxlength="28" value="${escaparHtmlInventario(etiquetaActual)}" placeholder="Oferta del Día">
                </div>
            </div>

            <div style="display:flex; gap:5px; flex-wrap:wrap; margin-bottom:10px;">
                ${['Oferta del Día', 'Liquidación', 'Promo Flash', 'Últimas unidades'].map(tag => `
                    <button type="button" class="pos-desc-chip" style="font-size:0.7rem;" onclick="document.getElementById('oferta-rapida-etiqueta').value='${tag}'">${tag}</button>
                `).join('')}
            </div>

            <div id="oferta-rapida-preview" style="font-size:0.8rem; padding:8px 10px; border-radius:8px; background:#fff1f2; border:1px solid #fecdd3; color:#be123c; margin-bottom:14px;"></div>

            <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap;">
                ${enOf ? `<button type="button" class="btn btn-outline" style="color:#dc2626; border-color:#fca5a5;" onclick="guardarOfertaRapidaProducto(false)"><i class="fas fa-times"></i> Quitar Oferta</button>` : '<span></span>'}
                <div style="display:flex; gap:8px;">
                    <button type="button" class="btn btn-outline" onclick="cerrarModalOfertaRapidaProducto()">Cancelar</button>
                    <button type="button" class="btn" style="background:linear-gradient(135deg,#e11d48,#ea580c); color:#ffffff; border:none; font-weight:800;" onclick="guardarOfertaRapidaProducto(true)">
                        <i class="fas fa-fire"></i> ${enOf ? 'Actualizar Oferta' : 'Activar Oferta'}
                    </button>
                </div>
            </div>
        </div>
    `;

    modal.classList.add('active');
    actualizarPreviewOfertaRapida();
}
window.abrirModalOfertaRapidaProducto = abrirModalOfertaRapidaProducto;

function cerrarModalOfertaRapidaProducto() {
    const modal = document.getElementById('modal-oferta-rapida-producto');
    if (modal) modal.classList.remove('active');
    _ofertaRapidaProdId = null;
}
window.cerrarModalOfertaRapidaProducto = cerrarModalOfertaRapidaProducto;

function aplicarDescuentoPorcentajeOfertaRapida(pct) {
    const p = productos.find(prod => prod.id === _ofertaRapidaProdId);
    const input = document.getElementById('oferta-rapida-precio');
    if (!p || !input) return;
    if (!pct || pct <= 0) {
        input.value = '';
    } else {
        const reg = Number(p.precio || 0);
        const calc = Math.max(0.01, Number((reg * (1 - pct / 100)).toFixed(2)));
        input.value = calc.toFixed(2);
    }
    actualizarPreviewOfertaRapida();
}
window.aplicarDescuentoPorcentajeOfertaRapida = aplicarDescuentoPorcentajeOfertaRapida;

function actualizarPreviewOfertaRapida() {
    const p = productos.find(prod => prod.id === _ofertaRapidaProdId);
    const prev = document.getElementById('oferta-rapida-preview');
    if (!p || !prev) return;
    const reg = Number(p.precio || 0);
    const costo = Number(p.costo || 0);
    const ofVal = parseFloat(document.getElementById('oferta-rapida-precio')?.value) || 0;

    if (ofVal > 0 && reg > 0 && ofVal < reg) {
        const ahorro = reg - ofVal;
        const pct = Math.max(1, Math.round((ahorro / reg) * 100));
        const warn = costo > 0 && ofVal < costo ? `<br><strong style="color:#dc2626;">⚠️ Aviso: este precio es menor al costo ($${costo.toFixed(2)}).</strong>` : '';
        prev.innerHTML = `🔥 Se mostrará arriba en <strong>Ofertas del Día</strong> a <strong>$${ofVal.toFixed(2)}</strong> <span style="text-decoration:line-through; opacity:0.7;">$${reg.toFixed(2)}</span> (<strong>-${pct}%</strong> · ahorro $${ahorro.toFixed(2)}).${warn}`;
    } else if (ofVal > 0 && ofVal >= reg) {
        prev.innerHTML = `⚠️ El precio oferta debe ser menor a $${reg.toFixed(2)} para mostrar descuento, o déjalo vacío para destacarlo a precio regular.`;
    } else {
        prev.innerHTML = `🔥 Se destacará arriba en <strong>Ofertas del Día</strong> en el catálogo del cliente al precio actual ($${reg.toFixed(2)}).`;
    }
}
window.actualizarPreviewOfertaRapida = actualizarPreviewOfertaRapida;

async function guardarOfertaRapidaProducto(activar) {
    const idx = productos.findIndex(prod => prod.id === _ofertaRapidaProdId);
    if (idx === -1) return;
    const p = productos[idx];
    const reg = Number(p.precio || 0);

    if (activar) {
        const rawOf = parseFloat(document.getElementById('oferta-rapida-precio')?.value) || 0;
        const etq = (document.getElementById('oferta-rapida-etiqueta')?.value || '').trim() || 'Oferta del Día';
        p.enOferta = true;
        p.precioOferta = (rawOf > 0 && rawOf < reg) ? Number(rawOf.toFixed(2)) : 0;
        p.etiquetaOferta = etq;
    } else {
        p.enOferta = false;
        p.precioOferta = 0;
        p.etiquetaOferta = '';
    }

    if (window.InventoryApp?.Firebase?.guardarProducto) {
        try {
            await window.InventoryApp.Firebase.guardarProducto(p, { incluirStock: false });
        } catch (err) {
            console.warn('[Productos] Error sincronizando oferta en la nube:', err);
        }
    }
    if (window.InventoryApp?.Persistence?.guardar) {
        window.InventoryApp.Persistence.guardar(true);
    }

    cerrarModalOfertaRapidaProducto();
    renderizarInventario();
    if (typeof renderizarPosProductos === 'function') renderizarPosProductos();
    if (typeof renderizarCatalogoCliente === 'function') renderizarCatalogoCliente();
    if (typeof renderizarCategoriasCatalogo === 'function') renderizarCategoriasCatalogo();
    if (typeof showCustomToast === 'function') {
        showCustomToast(activar ? `🔥 "${p.nombre}" activado en Ofertas del Día` : `Oferta removida de "${p.nombre}"`, activar ? 'success' : 'info');
    }
}
window.guardarOfertaRapidaProducto = guardarOfertaRapidaProducto;

// Calcula el valor de una baja que representa pérdida económica.
// Daño, vencimiento y merma/pérdida se contabilizan al costo de compra.
function esMotivoConPerdidaProducto(motivo = '') {
    const m = motivo.toLowerCase();
    return m.includes('dañado') || m.includes('vencido') || m.includes('pérdida') || m.includes('merma');
}

function calcularPerdidaBajaProducto(motivo, cantidad, costo) {
    return esMotivoConPerdidaProducto(motivo) ? Math.max(0, Number(cantidad) || 0) * Math.max(0, Number(costo) || 0) : 0;
}

// Abre el formulario de retiro del producto. El código no se puede cambiar desde aquí:
// al confirmar la eliminación, los productos restantes se renumeran automáticamente.
function abrirModalEliminarProducto(productoId) {
    const p = productos.find(prod => prod.id === productoId);
    if (!p) return;

    const modal = document.getElementById('modal-eliminar-producto');
    const productoIdInput = document.getElementById('eliminar-producto-id');
    const codigo = document.getElementById('eliminar-producto-codigo');
    const nombre = document.getElementById('eliminar-producto-nombre');
    const stockActual = document.getElementById('eliminar-stock-actual');
    const cantidad = document.getElementById('eliminar-cantidad');
    const comentario = document.getElementById('eliminar-comentario');
    const motivo = document.getElementById('eliminar-motivo');

    if (!modal || !productoIdInput || !codigo || !nombre || !stockActual || !cantidad || !comentario || !motivo) return;

    productoIdInput.value = p.id;
    codigo.value = p.codigo;
    nombre.value = p.nombre;
    stockActual.value = Number(p.stock) || 0;
    cantidad.value = '';
    cantidad.max = Math.max(0, Number(p.stock) || 0);
    comentario.value = '';
    motivo.value = '';
    modal.classList.add('active');
    setTimeout(() => cantidad.focus(), 50);
}

function cerrarModalEliminarProducto() {
    const modal = document.getElementById('modal-eliminar-producto');
    if (modal) modal.classList.remove('active');
}

// Retira una cantidad de unidades. Si se retira todo el stock, el producto se elimina
// y los códigos posteriores se corren hacia atrás.
async function confirmarEliminacionProducto(event) {
    if (event && event.preventDefault) event.preventDefault();

    const productoId = document.getElementById('eliminar-producto-id').value;
    const motivo = document.getElementById('eliminar-motivo').value.trim();
    const comentario = document.getElementById('eliminar-comentario').value.trim();
    const cantidad = parseInt(document.getElementById('eliminar-cantidad').value, 10);
    const p = productos.find(prod => prod.id === productoId);

    if (!p) {
        cerrarModalEliminarProducto();
        return;
    }

    const stockAntes = Number(p.stock) || 0;

    if (!Number.isInteger(cantidad) || cantidad <= 0 || cantidad > stockAntes) {
        if (typeof showCustomAlert === 'function') {
            showCustomAlert('Cantidad Inválida', `La cantidad a retirar debe ser un número entero entre 1 y ${stockAntes}.`, 'warning');
        } else {
            alert(`La cantidad a retirar debe ser un número entero entre 1 y ${stockAntes}.`);
        }
        return;
    }

    if (!motivo || !comentario) {
        if (typeof showCustomAlert === 'function') {
            showCustomAlert('Campos Requeridos', 'Debes indicar el motivo de retiro y un comentario explicativo.', 'warning');
        } else {
            alert('Debes indicar el motivo de retiro y un comentario sobre el producto.');
        }
        return;
    }

    const indiceEliminado = productos.findIndex(prod => prod.id === productoId);
    const codigoAnterior = p.codigo;
    const nombre = p.nombre;
    const stockDespues = stockAntes - cantidad;
    const eliminaProductoCompleto = stockDespues === 0;

    const accionTexto = eliminaProductoCompleto
        ? 'Se retirará todo el stock y el producto será retirado del catálogo activo.'
        : `Se retirarán ${cantidad} unidades y quedarán ${stockDespues} unidades en inventario.`;

    const detalleHtml = `¿Confirmar retiro de <b>${cantidad} und(s)</b> de "${nombre}" (${codigoAnterior})?<br><br>` +
        `• <b>Motivo:</b> ${motivo}<br>` +
        `• <b>Comentario:</b> ${comentario}<br>` +
        `• <b>Resultado:</b> ${accionTexto}`;

    let confirmado = false;
    if (typeof showCustomConfirm === 'function') {
        confirmado = await showCustomConfirm('Confirmar Retiro / Baja de Producto', detalleHtml, 'warning');
    } else {
        confirmado = confirm(`¿Confirmar retiro de ${cantidad} und(s) de "${nombre}" (${codigoAnterior})?\nMotivo: ${motivo}`);
    }

    if (!confirmado) return;

    const registroEliminacion = {
        id: 'EL' + Date.now(),
        fecha: new Date().toLocaleString('es-VE'),
        productoId: p.id,
        codigo: codigoAnterior,
        nombre,
        stockAntes,
        cantidadRetirada: cantidad,
        stockDespues,
        stock: stockAntes,
        costo: p.costo,
        precio: p.precio,
        motivo,
        comentario,
        perdidaUSD: calcularPerdidaBajaProducto(motivo, cantidad, p.costo),
        tipo: eliminaProductoCompleto ? 'Eliminación completa' : 'Retiro parcial'
    };
    eliminaciones.push(registroEliminacion);

    if (eliminaProductoCompleto) {
        productos.splice(indiceEliminado, 1);
        delete conteosFisicos[productoId];
        carrito = carrito.filter(item => item.productoId !== productoId);
    } else {
        if (!InventoryApp.StockService.retiro(productoId, cantidad)) {
            if (typeof showCustomAlert === 'function') {
                showCustomAlert('Error', 'No fue posible aplicar el retiro de stock.', 'error');
            } else {
                alert('No fue posible aplicar el retiro de stock.');
            }
            return;
        }
        delete conteosFisicos[productoId];

        carrito = carrito.map(item => {
            if (item.productoId !== productoId) return item;
            return { ...item, cantidad: Math.min(item.cantidad, stockDespues) };
        }).filter(item => item.cantidad > 0);
    }

    // Sincronizar retiro en Firebase Firestore
    if (window.InventoryApp && window.InventoryApp.Firebase && typeof window.InventoryApp.Firebase.registrarEliminacion === 'function') {
        window.InventoryApp.Firebase.registrarEliminacion(registroEliminacion, productoId, stockDespues, { eliminarDocumento: eliminaProductoCompleto }).catch(err => {
            console.warn('[Productos] Error sincronizando eliminación en Firestore:', err);
        });
    }

    cerrarModalEliminarProducto();
    renderizarInventario();
    renderizarPosProductos();
    renderizarAuditoria(document.getElementById('auditoria-search') ? document.getElementById('auditoria-search').value : "");
    renderizarHistorialEliminaciones();
    if (typeof renderizarResumenPerdidasEconomicas === 'function') {
        renderizarResumenPerdidasEconomicas();
    }

    if (typeof showCustomToast === 'function') {
        showCustomToast(`Retiro de ${cantidad} unds registrado para ${nombre}`, 'success');
    }
}

function renderizarHistorialEliminaciones() {
    const tbody = document.getElementById('eliminaciones-body');
    if (!tbody) return;

    if (eliminaciones.length === 0) {
        tbody.innerHTML = '<tr><td colspan="10" style="text-align:center; color: var(--text-muted);">Aún no hay retiros registrados.</td></tr>';
        return;
    }

    tbody.innerHTML = [...eliminaciones].reverse().map(e => `
        <tr>
            <td>${e.fecha}</td>
            <td>${e.codigo}</td>
            <td>${e.nombre}</td>
            <td class="num">${Number(e.stockAntes ?? e.stock ?? 0)}</td>
            <td class="num">${Number(e.cantidadRetirada ?? e.stock ?? 0)}</td>
            <td class="num">${Number(e.stockDespues ?? 0)}</td>
            <td>${e.motivo}</td>
            <td>${e.comentario}</td>
            <td class="num">$${Number(e.costo || 0).toFixed(2)}</td>
            <td class="num" style="color:${Number(e.perdidaUSD || 0) > 0 ? 'var(--danger)' : 'var(--text-muted)'}; font-weight:700;">${Number(e.perdidaUSD || 0) > 0 ? '-$' : '$'}${Number(e.perdidaUSD || 0).toFixed(2)}</td>
        </tr>
    `).join('');
}

async function limpiarHistorialEliminaciones() {
    if (eliminaciones.length === 0) {
        if (typeof showCustomAlert === 'function') {
            showCustomAlert('Historial Vacío', 'El historial ya está vacío.', 'info');
        } else {
            alert('El historial ya está vacío.');
        }
        return;
    }

    let confirmado = false;
    if (typeof showCustomConfirm === 'function') {
        confirmado = await showCustomConfirm('Limpiar Historial', '¿Seguro que deseas limpiar todo el historial de productos retirados? Esta acción no altera el stock digital.', 'warning');
    } else {
        confirmado = confirm('¿Seguro que deseas limpiar todo el historial de productos retirados?');
    }

    if (!confirmado) return;

    eliminaciones = [];
    renderizarHistorialEliminaciones();
    renderizarResumenPerdidasEconomicas();
    if (typeof showCustomToast === 'function') {
        showCustomToast('Historial de retiros limpiado', 'info');
    }
}

// --- CONSTRUCTOR DE COMBOS & OFERTAS CON CÁLCULO SEGURO DE PUNTOS ---
let itemsComboActual = [];

function abrirConstructorCombosAdmin() {
    itemsComboActual = [];
    const modal = document.getElementById('modal-admin-combo-builder');
    if (!modal) return;

    // Poblar selector de productos con costos
    const selectProd = document.getElementById('combo-select-producto');
    if (selectProd) {
        const prodsDisponibles = (productos || []).filter(p => !p.esCombo);
        selectProd.innerHTML = '<option value="">-- Seleccionar producto del inventario --</option>' +
            prodsDisponibles.map(p => `
                <option value="${p.id}" data-costo="${p.costo || 0}" data-nombre="${escaparHtmlInventario(p.nombre)}" data-stock="${p.stock || 0}">
                    ${p.codigo || ''} - ${p.nombre} (Costo: $${Number(p.costo || 0).toFixed(2)} | Stock: ${p.stock || 0})
                </option>
            `).join('');
    }

    // Auto-generar código de combo
    let maxComboNum = 0;
    (productos || []).forEach(p => {
        const c = String(p.codigo || '').toUpperCase();
        const m = c.match(/COMBO-(\d+)/);
        if (m) {
            const num = parseInt(m[1], 10);
            if (num > maxComboNum) maxComboNum = num;
        }
    });
    const codigoInput = document.getElementById('combo-builder-codigo');
    if (codigoInput) codigoInput.value = `COMBO-${String(maxComboNum + 1).padStart(3, '0')}`;

    const nombreInput = document.getElementById('combo-builder-nombre');
    if (nombreInput) nombreInput.value = '';

    const precioInput = document.getElementById('combo-builder-precio');
    if (precioInput) precioInput.value = '';

    const pctFidelidad = document.getElementById('combo-builder-pct-fidelidad');
    if (pctFidelidad) pctFidelidad.value = '15';

    const factorInput = document.getElementById('combo-builder-factor-puntos');
    if (factorInput) factorInput.value = '10';

    const descInput = document.getElementById('combo-builder-desc');
    if (descInput) descInput.value = 'Super Combo Promocional con Puntos Especiales';

    renderizarItemsComboModal();
    recalcularMatematicaComboModal();
    modal.style.display = 'flex';
}

function cerrarConstructorCombosAdmin() {
    const modal = document.getElementById('modal-admin-combo-builder');
    if (modal) modal.style.display = 'none';
}

function agregarProductoAComboAdmin() {
    const select = document.getElementById('combo-select-producto');
    const cantInput = document.getElementById('combo-item-cantidad');
    if (!select || !select.value) {
        alert('Por favor selecciona un producto del catálogo.');
        return;
    }

    const prodId = select.value;
    const prod = (productos || []).find(p => p.id === prodId);
    if (!prod) return;

    const cantidad = Math.max(1, parseInt(cantInput?.value, 10) || 1);
    const itemExistente = itemsComboActual.find(i => i.productoId === prodId);

    if (itemExistente) {
        itemExistente.cantidad += cantidad;
    } else {
        itemsComboActual.push({
            productoId: prod.id,
            codigo: prod.codigo || '',
            nombre: prod.nombre,
            costoUnitario: Number(prod.costo || 0),
            cantidad: cantidad
        });
    }

    if (cantInput) cantInput.value = '1';
    select.value = '';

    renderizarItemsComboModal();
    recalcularMatematicaComboModal();
}

function eliminarItemDeComboAdmin(index) {
    if (index >= 0 && index < itemsComboActual.length) {
        itemsComboActual.splice(index, 1);
        renderizarItemsComboModal();
        recalcularMatematicaComboModal();
    }
}

function renderizarItemsComboModal() {
    const tbody = document.getElementById('combo-items-table-body');
    const emptyMsg = document.getElementById('combo-items-empty-msg');
    if (!tbody) return;

    if (itemsComboActual.length === 0) {
        tbody.innerHTML = '';
        if (emptyMsg) emptyMsg.style.display = 'block';
        return;
    }

    if (emptyMsg) emptyMsg.style.display = 'none';
    tbody.innerHTML = itemsComboActual.map((item, idx) => {
        const subtotalCosto = item.costoUnitario * item.cantidad;
        return `
            <tr>
                <td style="font-weight:600; color:#1e293b;">${item.nombre}</td>
                <td style="text-align:center;">
                    <span style="display:inline-block; padding:2px 8px; background:#e2e8f0; border-radius:6px; font-weight:700;">
                        ${item.cantidad}
                    </span>
                </td>
                <td class="num">$${item.costoUnitario.toFixed(2)}</td>
                <td class="num" style="font-weight:700; color:#0f172a;">$${subtotalCosto.toFixed(2)}</td>
                <td style="text-align:center;">
                    <button type="button" class="btn btn-danger" onclick="eliminarItemDeComboAdmin(${idx})" style="padding:3px 8px; font-size:0.75rem;">
                        <i class="fas fa-trash"></i>
                    </button>
                </td>
            </tr>
        `;
    }).join('');
}

function recalcularMatematicaComboModal() {
    // 1. Costo Base Consolidado
    const costoTotal = itemsComboActual.reduce((acc, item) => acc + (item.costoUnitario * item.cantidad), 0);
    const costoTotalEl = document.getElementById('combo-builder-costo-total');
    if (costoTotalEl) costoTotalEl.textContent = `$${costoTotal.toFixed(2)}`;

    // 2. Precio de Venta
    const precioInput = document.getElementById('combo-builder-precio');
    const precioVenta = Math.max(0, parseFloat(precioInput?.value) || 0);

    // 3. Ganancia Neta
    const margenNeto = Math.max(0, precioVenta - costoTotal);
    const margenEl = document.getElementById('combo-builder-margen-neto');
    if (margenEl) {
        margenEl.textContent = `$${margenNeto.toFixed(2)}`;
        margenEl.style.color = margenNeto > 0 ? '#059669' : '#dc2626';
    }

    // 4. Parámetros de Fidelización
    const pctFidelidad = Math.min(100, Math.max(1, parseFloat(document.getElementById('combo-builder-pct-fidelidad')?.value) || 15));
    const factorPuntos = Math.max(1, parseFloat(document.getElementById('combo-builder-factor-puntos')?.value) || 10);

    // 5. Puntos Sugeridos Seguros
    const puntosSugeridos = Math.max(1, Math.floor(margenNeto * (pctFidelidad / 100) * factorPuntos));
    const sugeridosEl = document.getElementById('combo-builder-puntos-sugeridos');
    if (sugeridosEl) sugeridosEl.textContent = `${puntosSugeridos} Pts`;

    // 6. Input de Puntos Asignados
    const puntosInput = document.getElementById('combo-builder-puntos');
    if (puntosInput && (!puntosInput.dataset.manual || puntosInput.value === '')) {
        puntosInput.value = puntosSugeridos;
    }

    const puntosAsignados = parseInt(puntosInput?.value, 10) || puntosSugeridos;

    // 7. Alerta de Rentabilidad
    const alertaEl = document.getElementById('combo-builder-alerta-rentabilidad');
    const valorMonetarioPuntos = puntosAsignados / factorPuntos;
    const superaMargen = valorMonetarioPuntos > margenNeto;

    if (alertaEl) {
        if (precioVenta > 0 && superaMargen) {
            alertaEl.style.display = 'block';
            alertaEl.innerHTML = `
                <i class="fas fa-triangle-exclamation"></i> 
                <strong>Advertencia de Margen:</strong> Los puntos asignados equivalen a $${valorMonetarioPuntos.toFixed(2)} en costo de fidelización, superando la ganancia neta ($${margenNeto.toFixed(2)}). Reduce los puntos para garantizar rentabilidad.
            `;
        } else {
            alertaEl.style.display = 'none';
        }
    }

    // 8. Preview Badge del Catálogo
    const previewBadge = document.getElementById('combo-builder-preview-badge');
    if (previewBadge) {
        previewBadge.innerHTML = `🔥 Super Combo: +${puntosAsignados} Puntos`;
    }
}

async function guardarComboAdmin(e) {
    if (e && e.preventDefault) e.preventDefault();

    if (itemsComboActual.length === 0) {
        alert('Debes agregar al menos un producto al combo.');
        return;
    }

    const nombre = (document.getElementById('combo-builder-nombre')?.value || '').trim();
    const codigo = (document.getElementById('combo-builder-codigo')?.value || '').trim() || `COMBO-${Date.now()}`;
    const precio = parseFloat(document.getElementById('combo-builder-precio')?.value) || 0;
    const desc = (document.getElementById('combo-builder-desc')?.value || '').trim();
    const puntos = parseInt(document.getElementById('combo-builder-puntos')?.value, 10) || 1;

    const costoTotal = itemsComboActual.reduce((acc, item) => acc + (item.costoUnitario * item.cantidad), 0);

    if (!nombre) {
        alert('Por favor ingresa el nombre del combo.');
        return;
    }
    if (precio <= 0) {
        alert('El precio de venta del combo debe ser mayor a 0.');
        return;
    }
    if (precio < costoTotal) {
        const confirmar = confirm(`El precio de venta ($${precio.toFixed(2)}) es menor que el costo consolidado ($${costoTotal.toFixed(2)}). ¿Deseas continuar de todos modos?`);
        if (!confirmar) return;
    }

    // Calcular stock disponible basado en los ingredientes/productos incluidos
    let stockCalculado = 999;
    itemsComboActual.forEach(item => {
        const prod = (productos || []).find(p => p.id === item.productoId);
        if (prod) {
            const disponibles = Math.floor(Number(prod.stock || 0) / Number(item.cantidad || 1));
            if (disponibles < stockCalculado) stockCalculado = disponibles;
        }
    });
    if (stockCalculado < 0 || stockCalculado === 999) stockCalculado = 10;

    const nuevoCombo = {
        id: 'combo_' + Date.now(),
        codigo: codigo,
        nombre: nombre,
        descripcion: desc || 'Super Combo con puntos especiales',
        costo: Number(costoTotal.toFixed(2)),
        precio: Number(precio.toFixed(2)),
        ganancia: costoTotal > 0 ? Math.round(((precio - costoTotal) / costoTotal) * 100) : 100,
        stock: stockCalculado,
        categoria: 'Combos & Ofertas',
        esCombo: true,
        tipo: 'combo',
        isCombo: true,
        items: itemsComboActual,
        puntosCombo: puntos,
        points_given: puntos,
        margenNetoUnitario: Number((precio - costoTotal).toFixed(2)),
        badge: `🔥 Super Combo: +${puntos} Puntos`,
        imagen: 'https://images.unsplash.com/photo-1546069901-ba9599a7e63c?w=600&auto=format&fit=crop&q=80',
        fechaCreacion: new Date().toISOString()
    };

    productos.unshift(nuevoCombo);
    AppState.productos = productos;

    // Sincronizar con Firestore si está disponible
    if (window.InventoryApp?.Firebase) {
        if (typeof window.InventoryApp.Firebase.guardarProducto === 'function') {
            window.InventoryApp.Firebase.guardarProducto(nuevoCombo, { incluirStock: true, esNuevo: true }).catch(e => console.warn('[Combo] Error guardando producto en Firestore:', e));
        }
    }

    // Guardar persistencia local
    if (window.InventoryApp?.Persistence?.guardar) {
        window.InventoryApp.Persistence.guardar(true);
    }

    renderizarInventario();
    if (typeof renderizarCatalogoCliente === 'function') {
        renderizarCatalogoCliente();
    }
    if (typeof renderizarCategoriasCatalogo === 'function') {
        renderizarCategoriasCatalogo();
    }

    cerrarConstructorCombosAdmin();

    if (window.InventoryApp?.Modal?.alert) {
        window.InventoryApp.Modal.alert(
            '¡Combo Creado!',
            `El combo "${nombre}" (${codigo}) ha sido guardado exitosamente.\nPuntos asignados: +${puntos} Pts.\nMargen Neto: $${(precio - costoTotal).toFixed(2)}.`
        );
    } else {
        alert(`¡Combo "${nombre}" creado exitosamente con +${puntos} Puntos!`);
    }
}

window.abrirConstructorCombosAdmin = abrirConstructorCombosAdmin;
window.cerrarConstructorCombosAdmin = cerrarConstructorCombosAdmin;
window.agregarProductoAComboAdmin = agregarProductoAComboAdmin;
window.eliminarItemDeComboAdmin = eliminarItemDeComboAdmin;
window.recalcularMatematicaComboModal = recalcularMatematicaComboModal;
window.guardarComboAdmin = guardarComboAdmin;

