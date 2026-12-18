// --- MODAL ABONOS MULTIMONEDA ---
function abrirModalAbono() {
    if (!clienteSeleccionadoId) {
        alert('Selecciona primero un cliente.');
        return;
    }
    const modal = document.getElementById('modal-abono');
    if (modal) modal.classList.add('active');

    // Pre-cargar la deuda actual del cliente en Bolívares (o en USD según el método)
    if (typeof calcularEstadoFinancieroCliente === 'function') {
        const est = calcularEstadoFinancieroCliente(clienteSeleccionadoId);
        if (est && est.saldoDeudaUSD > 0) {
            const inputMonto = document.getElementById('abono-monto');
            const metodo = document.getElementById('abono-metodo')?.value || 'Pago Móvil VES';
            const tasa = Number(AppState.tasaActiva || AppState.tasaUSD_BCV || (typeof tasaActiva === 'number' ? tasaActiva : 0));
            if (inputMonto) {
                if (metodo === 'Efectivo USD') {
                    inputMonto.value = est.saldoDeudaUSD.toFixed(2);
                } else {
                    const deudaves = est.saldoDeudaVES > 0 ? est.saldoDeudaVES : (est.saldoDeudaUSD * tasa);
                    inputMonto.value = deudaves.toFixed(2);
                }
            }
        }
    }

    actualizarMonedaAbono();
}

function cerrarModalAbono() {
    const modal = document.getElementById('modal-abono');
    if (modal) modal.classList.remove('active');
}

function actualizarMonedaAbono() {
    const metodo = document.getElementById('abono-metodo').value;
    const lbl = document.getElementById('lbl-abono-monto');
    const refGroup = document.getElementById('abono-referencia-group');
    const refInput = document.getElementById('abono-referencia');
    const esTransaccion = metodo === 'Transferencia VES' || metodo === 'Pago Móvil VES';

    lbl.textContent = metodo === 'Efectivo USD' ? 'Monto a Abonar ($)' : 'Monto a Abonar (Bs)';
    if (refGroup) refGroup.style.display = esTransaccion ? 'flex' : 'none';
    if (refInput) refInput.required = esTransaccion;
    calcularEquivalenteAbono();
}

function calcularEquivalenteAbono() {
    const metodo = document.getElementById('abono-metodo').value;
    const monto = parseFloat(document.getElementById('abono-monto').value) || 0;
    const eqField = document.getElementById('abono-equivalente');
    if (tasaActiva <= 0) {
        eqField.value = 'Tasa BCV no disponible';
        return;
    }
    if (metodo === 'Efectivo USD') {
        eqField.value = `Bs. ${(monto * tasaActiva).toFixed(2)}`;
    } else {
        eqField.value = `$${(monto / tasaActiva).toFixed(2)}`;
    }
}

function generarIdTransaccion() {
    return 'TX' + Date.now() + Math.floor(Math.random() * 1000);
}

function formatearMontoTransaccion(forzar = false) {
    const input = document.getElementById('transaccion-monto');
    if (!input) return;
    const numero = normalizarMontoTransaccion(input.value);
    if (Number.isFinite(numero) && numero > 0) {
        input.value = numero.toFixed(2);
    } else if (forzar && input.value.trim() !== '') {
        input.value = '';
    }
}

function normalizarEntradaMontoTransaccion() {
    const input = document.getElementById('transaccion-monto');
    if (!input) return;
    // Solo conserva caracteres válidos mientras se escribe; no fuerza .00 hasta salir del campo.
    input.value = input.value.replace(/[^0-9.,]/g, '');
}

function referenciaYaRegistrada(ref, excluirId = null, soloAprobadas = true) {
    const r = referenciaNormalizada(ref);
    if (!r) return false;
    return transacciones.some(t => {
        if (t.id === excluirId) return false;
        if (soloAprobadas && t.estado !== 'Pago agregado') return false;
        return referenciaNormalizada(t.referencia) === r;
    });
}

function buscarTransaccionReintentable(ref, excluirId = null) {
    const r = referenciaNormalizada(ref);
    if (!r) return null;
    return [...transacciones].reverse().find(t =>
        t.id !== excluirId &&
        (t.estado === 'Confirmando' || t.estado === 'Fallido') &&
        referenciaNormalizada(t.referencia) === r
    ) || null;
}

function calcularMontoUSDDesdeBs(montoVES) {
    const monto = normalizarMontoTransaccion(montoVES);
    return tasaActiva > 0 && Number.isFinite(monto) ? Number((monto / tasaActiva).toFixed(2)) : 0;
}

// Adaptador de verificación. Si luego conectas un backend/banco, define:
// window.verificarTransaccionBancaria = async (tx) => ({ valid: true/false, ... });
async function verificarTransaccionBancaria(tx) {
    if (typeof window.verificarTransaccionBancaria === 'function' && window.verificarTransaccionBancaria !== verificarTransaccionBancaria) {
        return await window.verificarTransaccionBancaria({
            ...tx,
            referencia: referenciaNormalizada(tx.referencia),
            montoVES: normalizarMontoTransaccion(tx.montoVES),
            montoUSD: calcularMontoUSDDesdeBs(tx.montoVES)
        });
    }

    await new Promise(resolve => setTimeout(resolve, 900));
    const referencia = referenciaNormalizada(tx.referencia);
    // No exigimos decimales: 2000 y 2000.00 representan exactamente el mismo monto.
    const referenciaValida = /^[A-Z0-9]{4,40}$/.test(referencia);
    const montoNormalizado = normalizarMontoTransaccion(tx.montoVES);
    const montoValido = Number.isFinite(montoNormalizado) && montoNormalizado > 0;
    const clienteValido = clientes.some(c => c.id === tx.clienteId);
    const duplicadaAprobada = referenciaYaRegistrada(referencia, tx.id, true);

    return {
        valid: referenciaValida && montoValido && clienteValido && !duplicadaAprobada,
        motivo: !referenciaValida
            ? 'Referencia inválida. Usa entre 4 y 40 caracteres alfanuméricos.'
            : !montoValido
                ? 'Monto inválido.'
                : !clienteValido
                    ? 'Cliente no encontrado.'
                    : duplicadaAprobada
                        ? 'La referencia ya fue conciliada en otra transacción.'
                        : ''
    };
}

async function procesarVerificacionTransaccion(id, opciones = {}) {
    const silencioso = Boolean(opciones.silencioso);
    const tx = transacciones.find(t => t.id === id);
    if (!tx || (tx.estado !== 'Confirmando' && tx.estado !== 'Fallido')) {
        return { ok: false, tx, motivo: 'La transacción no está pendiente de verificación.' };
    }

    tx.estado = 'Confirmando';
    tx.verificando = true;
    renderizarTransacciones();

    try {
        const resultado = await verificarTransaccionBancaria(tx);
        if (!resultado || !resultado.valid) {
            tx.verificando = false;
            tx.estado = 'Fallido';
            tx.observacion = resultado?.motivo || 'No fue posible validar la transacción.';
            renderizarTransacciones();
            if (!silencioso) alert(`La referencia ${tx.referencia} no fue validada: ${tx.observacion}`);
            return { ok: false, tx, motivo: tx.observacion };
        }

        const fechaLocalAhora = (typeof fechaHoraActual === 'function')
            ? fechaHoraActual()
            : ((typeof obtenerFechaHoraLocal === 'function')
                ? obtenerFechaHoraLocal()
                : new Date().toLocaleDateString('en-CA') + ' ' + new Date().toTimeString().slice(0, 5));

        tx.verificando = false;
        tx.estado = 'Pago agregado';
        tx.fechaVerificacion = fechaLocalAhora;
        tx.observacion = 'Transacción validada y agregada al historial.';

        const esDivisaTx = tx.esDivisasUSD === true || tx.monedaOriginal === 'USD' ||
            String(tx.tipo || tx.metodo || '').includes('USD') ||
            String(tx.tipo || tx.metodo || '').includes('Divisa');
        const tasaTx = Number(tx.tasaMomento || tasaActiva || AppState.tasaActiva || AppState.tasaUSD_BCV || 0);
        if (esDivisaTx) {
            tx.montoUSD = Number(Number(tx.montoUSD || 0).toFixed(2));
            if (tx.montoUSD <= 0 && Number(tx.montoVES || 0) > 0 && tasaTx > 0) {
                tx.montoUSD = Number((Number(tx.montoVES) / tasaTx).toFixed(2));
            }
            if ((!tx.montoVES || Number(tx.montoVES) <= 0) && tx.montoUSD > 0 && tasaTx > 0) {
                tx.montoVES = Number((tx.montoUSD * tasaTx).toFixed(2));
            } else {
                tx.montoVES = Number(normalizarMontoTransaccion(tx.montoVES).toFixed(2));
            }
        } else {
            tx.montoVES = Number(normalizarMontoTransaccion(tx.montoVES).toFixed(2));
            if (!tx.montoUSD || Number(tx.montoUSD) <= 0) {
                tx.montoUSD = tasaTx > 0 ? Number((tx.montoVES / tasaTx).toFixed(2)) : calcularMontoUSDDesdeBs(tx.montoVES);
            } else {
                tx.montoUSD = Number(Number(tx.montoUSD).toFixed(2));
            }
        }
        tx.esDivisasUSD = esDivisaTx;
        tx.monedaOriginal = esDivisaTx ? 'USD' : 'VES';

        const esTxVentaContado = Boolean(tx.esVentaContado || tx.esDesdeVenta || String(tx.id || '').startsWith('TX_VENTA_'));

        // Localizar cliente con coincidencia universal (id, cedula con/sin V-, usuarioId, codigoOficial, nombre)
        const clienteAsociado = typeof encontrarClienteParaPago === 'function'
            ? encontrarClienteParaPago(tx)
            : (AppState.clientes || []).find(c => c && String(c.id).trim().toUpperCase() === String(tx.clienteId || '').trim().toUpperCase());

        // Solo los pagos de abono/deuda generan o actualizan registros en AppState.abonos.
        // Una venta al contado NO debe descontar la deuda a crédito del cliente.
        let abonoAsociado = null;
        if (!esTxVentaContado) {
            abonoAsociado = (Array.isArray(AppState.abonos) ? AppState.abonos : abonos).find(a =>
                a && (a.transaccionId === tx.id || a.id === tx.id || (a.referencia && tx.referencia && tx.referencia !== 'Efectivo' && tx.referencia !== 'N/A' && a.referencia === tx.referencia))
            );
            if (abonoAsociado) {
                abonoAsociado.estado = 'Pago agregado';
                abonoAsociado.fechaAprobacion = tx.fechaVerificacion;
                abonoAsociado.montoUSD = tx.montoUSD;
                abonoAsociado.montoVES = tx.montoVES;
                abonoAsociado.esDivisasUSD = esDivisaTx;
                abonoAsociado.monedaOriginal = esDivisaTx ? 'USD' : 'VES';
                abonoAsociado.tasaMomento = tasaTx;
                if (clienteAsociado) {
                    abonoAsociado.clienteId = clienteAsociado.id || abonoAsociado.clienteId;
                    abonoAsociado.clienteCedula = clienteAsociado.cedula || abonoAsociado.clienteCedula || '';
                    abonoAsociado.clienteNombre = clienteAsociado.nombre || abonoAsociado.clienteNombre || '';
                    if (clienteAsociado.usuarioId) abonoAsociado.usuarioId = clienteAsociado.usuarioId;
                    if (clienteAsociado.codigoOficial) abonoAsociado.codigoOficial = clienteAsociado.codigoOficial;
                }
            } else {
                abonoAsociado = {
                    id: 'A' + ((AppState.abonos || abonos || []).length + 1) + '_' + Date.now().toString().slice(-4),
                    transaccionId: tx.id,
                    clienteId: clienteAsociado?.id || tx.clienteId,
                    clienteCedula: clienteAsociado?.cedula || tx.clienteCedula || tx.clienteId || '',
                    usuarioId: clienteAsociado?.usuarioId || tx.usuarioId || '',
                    codigoOficial: clienteAsociado?.codigoOficial || tx.codigoOficial || '',
                    clienteNombre: clienteAsociado?.nombre || tx.clienteNombre || '',
                    fecha: tx.fecha || tx.fechaVerificacion,
                    fechaAprobacion: tx.fechaVerificacion,
                    montoUSD: tx.montoUSD,
                    montoVES: tx.montoVES,
                    esDivisasUSD: esDivisaTx,
                    monedaOriginal: esDivisaTx ? 'USD' : 'VES',
                    metodo: tx.tipo,
                    formaPago: tx.tipo,
                    referencia: tx.referencia,
                    tasaMomento: tasaTx,
                    estado: 'Pago agregado'
                };
                if (!AppState.abonos) AppState.abonos = [];
                if (!AppState.abonos.some(a => a.id === abonoAsociado.id)) AppState.abonos.push(abonoAsociado);
            }

            // Actualizar último abono y saldo del cliente (forzando persistencia en nube para evitar debounce)
            if (clienteAsociado) {
                clienteAsociado.ultimoAbonoFecha = new Date().toISOString();
                if (typeof calcularEstadoFinancieroCliente === 'function') {
                    const estFin = calcularEstadoFinancieroCliente(clienteAsociado.id || clienteAsociado);
                    if (estFin && typeof estFin.saldoDeudaUSD === 'number') clienteAsociado.deudaUSD = estFin.saldoDeudaUSD;
                }
                if (window.InventoryApp?.Firebase?.guardarCliente) {
                    await window.InventoryApp.Firebase.guardarCliente(clienteAsociado, { force: true }).catch(() => {});
                }
            }

            if (window.InventoryApp?.Firebase?.guardarAbono && abonoAsociado) {
                await window.InventoryApp.Firebase.guardarAbono(abonoAsociado).catch(() => {});
            }
        }

        // Guardar transacción en Firestore
        if (window.InventoryApp?.Firebase?.guardarTransaccion) {
            window.InventoryApp.Firebase.guardarTransaccion(tx).catch(() => {});
        }

        // Solo descontar inventario si está EXPLÍCITAMENTE marcado como descontadoInventario === false (evita doble descuento)
        const ventaAsociada = (AppState.ventas || []).find(v => (tx.pedidoId && v.id === tx.pedidoId) || (tx.referencia && v.referencia && v.referencia === tx.referencia));
        if (ventaAsociada && ventaAsociada.descontadoInventario === false) {
            (ventaAsociada.items || []).forEach(item => {
                const factor = Number(item.factorStock || 1);
                const cantReal = Number(item.stockDescontado || (Number(item.cantidad || 0) * factor));
                if (window.InventoryApp.StockService) {
                    window.InventoryApp.StockService.sale(item.productoId, cantReal, true);
                } else if (typeof descontarStockProducto === 'function') {
                    descontarStockProducto(item.productoId, cantReal);
                }
            });
            ventaAsociada.descontadoInventario = true;
            ventaAsociada.estado = 'APROBADO';
            ventaAsociada.confirmada = true;
            if (window.InventoryApp?.Firebase?.registrarVenta) {
                window.InventoryApp.Firebase.registrarVenta(ventaAsociada, ventaAsociada.items || []).catch(() => {});
            }
            if (typeof otorgarPuntosPorCompra === 'function') {
                otorgarPuntosPorCompra(ventaAsociada.clienteId, ventaAsociada.total, 'Pedido Web Validado');
            }
            if (typeof renderizarInventario === 'function') renderizarInventario();
            if (typeof renderizarPosProductos === 'function') renderizarPosProductos();
            if (typeof renderizarCatalogoCliente === 'function') renderizarCatalogoCliente();
        } else if (ventaAsociada) {
            ventaAsociada.estado = 'CONFIRMADO';
            ventaAsociada.confirmada = true;
            ventaAsociada.descontadoInventario = true;
        }

        if (window.InventoryApp.Persistence && typeof window.InventoryApp.Persistence.guardar === 'function') {
            window.InventoryApp.Persistence.guardar(true);
        }

        // Actualizar estado en PagosPorVerificar de Firestore
        if (window.InventoryApp?.Firebase?.actualizarEstadoPagoPorVerificar) {
            window.InventoryApp.Firebase.actualizarEstadoPagoPorVerificar(tx.id, 'APROBADO').catch(() => {});
            if (tx.pedidoId) {
                window.InventoryApp.Firebase.actualizarEstadoPagoPorVerificar(tx.pedidoId, 'APROBADO').catch(() => {});
            }
        }

        renderizarTransacciones();
        renderizarClientes();
        if (typeof actualizarSelectClientes === 'function') actualizarSelectClientes();
        if (typeof renderizarCustomClientePickersPOS === 'function') renderizarCustomClientePickersPOS('both');
        if (typeof actualizarCustomClienteTriggerDisplay === 'function') actualizarCustomClienteTriggerDisplay();
        if (typeof renderizarHistorialVentasAdmin === 'function') renderizarHistorialVentasAdmin();
        if (typeof actualizarBadgeVentasHoy === 'function') actualizarBadgeVentasHoy();
        if (typeof renderizarResumenPerdidasEconomicas === 'function') renderizarResumenPerdidasEconomicas();
        if (clienteSeleccionadoId === tx.clienteId) verDetalleCliente(tx.clienteId);
        if (!silencioso) {
            alert(`Pago agregado: la referencia ${tx.referencia} fue validada y ahora sí afecta la deuda del cliente.`);
        }
        return { ok: true, tx, montoVES: tx.montoVES, montoUSD: tx.montoUSD };
    } catch (error) {
        tx.verificando = false;
        tx.estado = 'Fallido';
        tx.observacion = 'Error durante la verificación. Puedes corregir los datos y reintentar.';
        renderizarTransacciones();
        console.error(error);
        if (!silencioso) alert(`Error verificando la referencia ${tx.referencia}.`);
        return { ok: false, tx, motivo: tx.observacion };
    }
}

// Detecta el separador de columnas de una línea del lote.
// Se evita usar la coma como separador de columnas porque también se usa
// como separador decimal en los montos (ej. 850,50).
function detectarSeparadorLote(linea) {
    if (linea.includes('|')) return '|';
    if (linea.includes('\t')) return '\t';
    if (linea.includes(';')) return ';';
    return '|';
}

// Interpreta una línea de texto (pegada, o proveniente de un CSV/Excel) y
// devuelve los datos de la transacción detectados, sin exigir un formato rígido:
//  - Acepta 4 columnas: Cliente | Tipo | Referencia | Monto
//  - Acepta 3 columnas: Cliente | Referencia | Monto (el Tipo se asume Transferencia Bancaria)
// Quita acentos/diacríticos y normaliza mayúsculas/espacios, para comparar
// nombres de forma flexible: "Cristián Flores", "cristian flores" y
// "CRISTIAN  FLORES" deben considerarse el mismo valor.
function resolverClientePorIdONombre(entrada) {
    const texto = String(entrada || '').trim();
    if (!texto) return null;

    // 1) Coincidencia exacta por ID / Cédula / RIF (como se guardó, sin distinguir mayúsculas).
    const porId = clientes.find(c => String(c.id || '').trim().toLowerCase() === texto.toLowerCase());
    if (porId) return porId;

    // 2) Coincidencia por Nombre y Apellido, normalizando acentos/mayúsculas.
    const nombreNormalizado = normalizarTextoBusqueda(texto);
    const porNombre = clientes.find(c => normalizarTextoBusqueda(c.nombre) === nombreNormalizado);
    if (porNombre) return porNombre;

    return null;
}

function parsearLineaLote(linea, numeroLinea = 0) {
    const original = String(linea ?? '').trim();
    const resultado = {
        numeroLinea,
        original,
        clienteId: '',
        clienteEntrada: '',
        clienteNombre: '',
        tipo: '',
        referencia: '',
        montoVES: NaN,
        valido: false,
        error: ''
    };

    if (!original) {
        resultado.error = 'Línea vacía.';
        return resultado;
    }

    const separador = detectarSeparadorLote(original);
    const partes = original.split(separador).map(p => p.trim()).filter((p, i, arr) => !(p === '' && i === arr.length - 1));

    if (partes.length < 3) {
        resultado.error = 'Faltan columnas. Usa Cliente | Referencia | Monto (Tipo opcional).';
        return resultado;
    }

    let clienteEntrada, tipoTexto, referenciaTexto, montoTexto;

    if (partes.length >= 4) {
        [clienteEntrada, tipoTexto, referenciaTexto] = partes;
        montoTexto = partes.slice(3).join(separador);
    } else {
        [clienteEntrada, referenciaTexto, montoTexto] = partes;
        tipoTexto = '';
    }

    resultado.clienteEntrada = clienteEntrada;

    // Búsqueda flexible: acepta tanto el ID/Cédula/RIF como el Nombre y Apellido del cliente.
    const clienteEncontrado = resolverClientePorIdONombre(clienteEntrada);
    if (clienteEncontrado) {
        resultado.clienteId = clienteEncontrado.id;
        resultado.clienteNombre = clienteEncontrado.nombre;
    }

    const tipoNormalizado = tipoTexto.toLowerCase();
    resultado.tipo = tipoNormalizado.includes('móvil') || tipoNormalizado.includes('movil')
        ? 'Pago Móvil'
        : (tipoNormalizado.includes('transfer') || !tipoTexto ? 'Transferencia Bancaria' : '');

    resultado.referencia = referenciaNormalizada(referenciaTexto);
    resultado.montoVES = normalizarMontoTransaccion(montoTexto);

    if (!clienteEntrada) {
        resultado.error = 'Falta el ID/Cédula o el Nombre del cliente.';
    } else if (!clienteEncontrado) {
        resultado.error = `No existe ningún cliente con ID o nombre "${clienteEntrada}".`;
    } else if (!resultado.tipo) {
        resultado.error = 'Tipo inválido. Usa Pago Móvil o Transferencia Bancaria.';
    } else if (!resultado.referencia || !/^[A-Z0-9]{4,40}$/.test(resultado.referencia)) {
        resultado.error = 'Referencia inválida (usa 4 a 40 caracteres alfanuméricos).';
    } else if (!Number.isFinite(resultado.montoVES) || resultado.montoVES <= 0) {
        resultado.error = 'Monto inválido.';
    } else if (referenciaYaRegistrada(resultado.referencia, null, true)) {
        resultado.error = `La referencia ${resultado.referencia} ya está conciliada.`;
    } else {
        resultado.valido = true;
    }


    return resultado;
}

// Pequeño debounce genérico para no recalcular la vista previa en cada tecla
// cuando el usuario pega bloques grandes (100-200 líneas).
function debounce(fn, espera = 220) {
    let temporizador = null;
    return (...args) => {
        clearTimeout(temporizador);
        temporizador = setTimeout(() => fn(...args), espera);
    };
}

// Muestra una tabla con lo que el sistema detectó del bloque de texto pegado,
// para que el usuario confirme antes de agregarlo al lote / verificarlo.
function previsualizarLote() {
    const input = document.getElementById('transaccion-lote-input');
    const preview = document.getElementById('transaccion-lote-preview');
    const body = document.getElementById('transaccion-lote-preview-body');
    const resumen = document.getElementById('transaccion-lote-preview-resumen');
    if (!input || !preview || !body || !resumen) return;

    const lineas = input.value.split(/\r?\n/).map(l => l.trim()).filter(Boolean);

    if (!lineas.length) {
        preview.style.display = 'none';
        body.innerHTML = '';
        return;
    }

    const filas = lineas.map((linea, index) => parsearLineaLote(linea, index + 1));
    const validas = filas.filter(f => f.valido).length;
    const conError = filas.length - validas;

    resumen.textContent = `${filas.length} línea(s) detectada(s) · ${validas} válida(s) · ${conError} con error`;

    body.innerHTML = filas.map(f => `
        <tr class="${f.valido ? 'fila-valida' : 'fila-error'}">
            <td>${f.numeroLinea}</td>
            <td>
                ${f.clienteNombre
                    ? `${escaparHtmlInventario(f.clienteNombre)} <small class="transaction-batch-cliente-id">(${escaparHtmlInventario(f.clienteId)})</small>`
                    : escaparHtmlInventario(f.clienteEntrada || '—')
                }
            </td>
            <td>${escaparHtmlInventario(f.tipo || '—')}</td>
            <td>${escaparHtmlInventario(f.referencia || '—')}</td>
            <td class="num">${Number.isFinite(f.montoVES) ? f.montoVES.toFixed(2) : '—'}</td>
            <td>
                ${f.valido
                    ? '<span class="transaction-batch-row-status ok"><i class="fas fa-circle-check"></i> Lista</span>'
                    : `<span class="transaction-batch-row-status error"><i class="fas fa-triangle-exclamation"></i> Error</span><small class="transaction-batch-row-error-msg">${escaparHtmlInventario(f.error)}</small>`
                }
            </td>
        </tr>
    `).join('');

    preview.style.display = 'block';
}

const previsualizarLoteDebounced = debounce(previsualizarLote);

// Lee un archivo CSV o Excel (.xlsx/.xls) y vuelca su contenido como líneas
// "Cliente | Tipo | Referencia | Monto" dentro del área de texto, reutilizando
// el mismo parser flexible que el pegado manual.
async function manejarArchivoLote(evento) {
    const archivo = evento.target.files && evento.target.files[0];
    const nombreEl = document.getElementById('transaccion-lote-archivo-nombre');
    const input = document.getElementById('transaccion-lote-input');
    if (!archivo || !input) return;

    const extension = archivo.name.split('.').pop().toLowerCase();

    const volcarFilas = (filas) => {
        const lineasTexto = filas
            .filter(fila => fila.some(celda => String(celda ?? '').trim() !== ''))
            .map(fila => fila.map(celda => String(celda ?? '').trim()).join(' | '));

        if (!lineasTexto.length) {
            alert('No se encontraron filas con datos en el archivo.');
            return;
        }

        const contenidoPrevio = input.value.trim();
        input.value = (contenidoPrevio ? contenidoPrevio + '\n' : '') + lineasTexto.join('\n');
        previsualizarLote();
    };

    if (extension === 'csv' || extension === 'xlsx' || extension === 'xls') {
        try {
            if (typeof XLSX === 'undefined' && window.InventoryApp?.ModuleLoader?.asegurarExcel) {
                await window.InventoryApp.ModuleLoader.asegurarExcel();
            }
        } catch (err) {
            console.warn('[pagos-transacciones] Error cargando XLSX:', err);
        }
        if (typeof XLSX === 'undefined') {
            alert('No se pudo cargar el lector de archivos. Verifica tu conexión a internet e inténtalo de nuevo.');
            return;
        }
        const lector = new FileReader();
        lector.onload = (e) => {
            try {
                const datos = new Uint8Array(e.target.result);
                const libro = XLSX.read(datos, { type: 'array', raw: false });
                const hoja = libro.Sheets[libro.SheetNames[0]];
                const filas = XLSX.utils.sheet_to_json(hoja, { header: 1, raw: false, defval: '' });
                volcarFilas(filas);
            } catch (error) {
                console.error(error);
                alert('No se pudo procesar el archivo. Verifica que CSV/Excel tenga un formato válido.');
            }
        };
        lector.onerror = () => alert('No se pudo leer el archivo.');
        lector.readAsArrayBuffer(archivo);
    } else {
        alert('Formato no soportado. Usa un archivo .csv, .xlsx o .xls.');
        evento.target.value = '';
        return;
    }

    if (nombreEl) nombreEl.textContent = `Archivo cargado: ${archivo.name}`;
    evento.target.value = '';
}

// Reinicia la pantalla de carga masiva: vacía el área de texto, la vista previa
// y el panel de resultados/contadores, para empezar un nuevo lote desde cero.
// No afecta las transacciones que ya quedaron registradas en la tabla principal.
function limpiarLoteTransacciones() {
    const input = document.getElementById('transaccion-lote-input');
    const archivoInput = document.getElementById('transaccion-lote-archivo');
    const nombreEl = document.getElementById('transaccion-lote-archivo-nombre');
    const preview = document.getElementById('transaccion-lote-preview');
    const previewBody = document.getElementById('transaccion-lote-preview-body');
    const resultadoEl = document.getElementById('transaccion-lote-resultado');
    const progreso = document.getElementById('transaccion-lote-progreso');

    if (input) input.value = '';
    if (archivoInput) archivoInput.value = '';
    if (nombreEl) nombreEl.textContent = 'Ningún archivo cargado. También puedes pegar directamente el texto abajo.';
    if (preview) preview.style.display = 'none';
    if (previewBody) previewBody.innerHTML = '';
    if (resultadoEl) {
        resultadoEl.style.display = 'none';
        resultadoEl.innerHTML = '';
    }
    if (progreso) {
        progreso.innerHTML = 'Las transacciones en <b>Confirmando</b> esperan aquí hasta que ejecutes la verificación.';
    }
}

function limpiarVistaConciliacion() {
    try {
        if (typeof limpiarLoteTransacciones === 'function') limpiarLoteTransacciones();
    } catch (e) {
        console.warn('[Transacciones] Error al limpiar lote:', e);
    }
    if (typeof limpiarTodosFiltrosTransacciones === 'function') {
        limpiarTodosFiltrosTransacciones();
    } else {
        const busqueda = document.getElementById('transaccion-busqueda');
        if (busqueda) {
            busqueda.value = '';
        }
        renderizarTransacciones('');
    }
}

function agregarTransaccionesAlLote() {
    const input = document.getElementById('transaccion-lote-input');
    if (!input) return;

    const lineas = input.value.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
    if (!lineas.length) {
        alert('Pega o carga al menos una transacción en el área de carga múltiple.');
        return;
    }

    const filas = lineas.map((linea, index) => parsearLineaLote(linea, index + 1));
    const errores = filas.filter(f => !f.valido).map(f => `Línea ${f.numeroLinea}: ${f.error}`);
    let agregadas = 0;

    filas.filter(f => f.valido).forEach(f => {
        const { clienteId, tipo, referencia, montoVES } = f;

        let tx = buscarTransaccionReintentable(referencia);
        if (tx && (tx.estado === 'Confirmando' || tx.estado === 'Fallido')) {
            tx.clienteId = clienteId;
            tx.tipo = tipo;
            tx.referencia = referencia;
            tx.montoVES = Number(montoVES.toFixed(2));
            tx.montoUSD = calcularMontoUSDDesdeBs(tx.montoVES);
            tx.tasaMomento = tasaActiva;
            tx.estado = 'Confirmando';
            tx.verificando = false;
            tx.observacion = 'Datos corregidos/cargados en lote. Esperando verificación.';
        } else {
            tx = {
                id: generarIdTransaccion(),
                clienteId,
                tipo,
                referencia,
                montoVES: Number(montoVES.toFixed(2)),
                montoUSD: calcularMontoUSDDesdeBs(montoVES),
                tasaMomento: tasaActiva,
                fecha: (typeof fechaHoraActual === 'function') ? fechaHoraActual() : ((typeof obtenerFechaHoraLocal === 'function') ? obtenerFechaHoraLocal() : new Date().toLocaleDateString('en-CA') + ' ' + new Date().toTimeString().slice(0, 5)),
                estado: 'Confirmando',
                verificando: false,
                observacion: 'Cargada en lote. Esperando verificación.'
            };
            transacciones.push(tx);
        }
        agregadas++;
    });

    input.value = '';
    const preview = document.getElementById('transaccion-lote-preview');
    const previewBody = document.getElementById('transaccion-lote-preview-body');
    if (preview) preview.style.display = 'none';
    if (previewBody) previewBody.innerHTML = '';

    actualizarSelectTransacciones();
    renderizarTransacciones();

    let mensaje = `${agregadas} transacción(es) agregada(s) al lote en estado Confirmando.`;
    if (errores.length) mensaje += `\n\nNo se agregaron ${errores.length}:\n• ${errores.join('\n• ')}`;
    alert(mensaje);
}

async function verificarTodasLasTransacciones() {
    const pendientes = transacciones.filter(t => t.estado === 'Confirmando' && !t.verificando);
    const boton = document.getElementById('btn-verificar-todas');
    const progreso = document.getElementById('transaccion-lote-progreso');
    const resultadoEl = document.getElementById('transaccion-lote-resultado');

    if (!pendientes.length) {
        alert('No hay transacciones pendientes en estado Confirmando para verificar.');
        return;
    }

    if (!confirm(`¿Verificar las ${pendientes.length} transacciones pendientes? Solo las que resulten válidas pasarán a Pago agregado y afectarán la deuda.`)) {
        return;
    }

    if (boton) {
        boton.disabled = true;
        boton.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Procesando lote...';
    }
    if (resultadoEl) resultadoEl.style.display = 'none';

    const resultados = [];
    for (let i = 0; i < pendientes.length; i++) {
        const tx = pendientes[i];
        if (progreso) progreso.innerHTML = `<b>Procesando ${i + 1} de ${pendientes.length}:</b> referencia ${escaparHtmlInventario(tx.referencia)}`;
        const resultado = await procesarVerificacionTransaccion(tx.id, { silencioso: true });
        resultados.push(resultado);
    }

    const aprobadas = resultados.filter(r => r.ok);
    const fallidas = resultados.filter(r => !r.ok);
    const montoVES = aprobadas.reduce((sum, r) => sum + Number(r.montoVES || 0), 0);
    const montoUSD = aprobadas.reduce((sum, r) => sum + Number(r.montoUSD || 0), 0);
    const pendientesRestantes = transacciones.filter(t => t.estado === 'Confirmando').length;

    if (progreso) {
        progreso.innerHTML = `<b>Lote finalizado.</b> ${aprobadas.length} agregada(s), ${fallidas.length} fallida(s), ${pendientesRestantes} pendiente(s).`;
    }

    if (resultadoEl) {
        resultadoEl.style.display = 'block';
        resultadoEl.innerHTML = `
            <div class="transaction-batch-result-title"><i class="fas fa-clipboard-check"></i> Resultado de la verificación masiva</div>
            <div class="transaction-batch-result-grid">
                <div><strong>${aprobadas.length}</strong><span>Pago(s) agregado(s)</span></div>
                <div><strong>Bs. ${montoVES.toFixed(2)}</strong><span>Monto conciliado</span></div>
                <div><strong>$${montoUSD.toFixed(2)}</strong><span>Equivalente USD</span></div>
                <div><strong>${fallidas.length}</strong><span>Fallida(s)</span></div>
                <div><strong>${pendientesRestantes}</strong><span>Pendiente(s)</span></div>
            </div>
            ${fallidas.length ? `<div class="transaction-batch-failures"><b>Referencias no validadas:</b><ul>${fallidas.map(r => `<li><strong>${escaparHtmlInventario(r.tx?.referencia || '—')}</strong> — ${escaparHtmlInventario(r.motivo || 'No validada')}</li>`).join('')}</ul></div>` : '<div class="transaction-batch-success"><i class="fas fa-circle-check"></i> Todas las transacciones del lote fueron conciliadas correctamente.</div>'}
        `;
    }

    renderizarTransacciones();
    renderizarClientes();
    if (typeof renderizarResumenPerdidasEconomicas === 'function') renderizarResumenPerdidasEconomicas();
    if (clienteSeleccionadoId) verDetalleCliente(clienteSeleccionadoId);

    if (boton) {
        boton.disabled = false;
        boton.innerHTML = '<i class="fas fa-check-double"></i> Verificar todas las pendientes';
    }
}

function alCambiarMetodoTransaccionDirecta() {
    const tipo = document.getElementById('transaccion-tipo')?.value || 'Efectivo USD';
    const lblMonto = document.getElementById('lbl-transaccion-monto');
    const inputRef = document.getElementById('transaccion-referencia');
    const lblRef = document.getElementById('lbl-transaccion-referencia');
    const esEfectivo = tipo.includes('Efectivo');
    const esUSD = tipo === 'Efectivo USD';

    if (lblMonto) {
        lblMonto.innerHTML = esUSD 
            ? '<i class="fas fa-dollar-sign"></i> Monto ($ USD)' 
            : '<i class="fas fa-coins"></i> Monto (Bs)';
    }

    if (inputRef) {
        const hintRef = document.getElementById('transaccion-referencia-hint');
        if (esEfectivo) {
            inputRef.placeholder = 'Efectivo (opcional)';
            inputRef.required = false;
            if (lblRef) lblRef.innerHTML = '<i class="fas fa-hashtag"></i> N° de Referencia (opcional)';
            if (hintRef) hintRef.textContent = 'Opcional para pagos en efectivo';
        } else {
            inputRef.placeholder = tipo.includes('Móvil') ? 'Teléfono / N° Referencia' : 'N° Referencia Bancaria';
            inputRef.required = true;
            if (lblRef) lblRef.innerHTML = '<i class="fas fa-hashtag"></i> N° de Referencia <span style="color:var(--danger)">*</span>';
            if (hintRef) hintRef.textContent = 'Requerido para conciliar pago bancario';
        }
    }

    alEscribirMontoTransaccionDirecta();
}

function alEscribirMontoTransaccionDirecta() {
    const tipo = document.getElementById('transaccion-tipo')?.value || 'Efectivo USD';
    const inputMonto = document.getElementById('transaccion-monto');
    const smallEquiv = document.getElementById('transaccion-monto-equiv');
    if (!smallEquiv) return;

    const monto = parseFloat(inputMonto?.value) || 0;
    if (monto <= 0) {
        smallEquiv.textContent = tipo === 'Efectivo USD' ? 'Equiv: Bs. 0.00' : 'Equiv: $0.00';
        return;
    }

    if (tasaActiva <= 0) {
        smallEquiv.textContent = 'Tasa BCV no disponible';
        return;
    }

    if (tipo === 'Efectivo USD') {
        const equivVES = (monto * tasaActiva).toFixed(2);
        smallEquiv.innerHTML = `Equiv: <strong style="color:var(--success);">Bs. ${equivVES}</strong> (BCV: ${tasaActiva.toFixed(2)})`;
    } else {
        const equivUSD = (monto / tasaActiva).toFixed(2);
        smallEquiv.innerHTML = `Equiv: <strong style="color:var(--success);">$${equivUSD}</strong> (BCV: ${tasaActiva.toFixed(2)})`;
    }
}

function editarTransaccion(id) {
    const tx = transacciones.find(t => t.id === id);
    if (!tx) return;

    const cliente = document.getElementById('transaccion-cliente');
    const tipo = document.getElementById('transaccion-tipo');
    const referencia = document.getElementById('transaccion-referencia');
    const monto = document.getElementById('transaccion-monto');
    const editId = document.getElementById('transaccion-edit-id');

    if (cliente) cliente.value = tx.clienteId;
    if (tipo) {
        if (tx.tipo === 'Efectivo USD') tipo.value = 'Efectivo USD';
        else if (tx.tipo === 'Efectivo VES') tipo.value = 'Efectivo VES';
        else if (tx.tipo.includes('Móvil')) tipo.value = 'Pago Móvil';
        else tipo.value = 'Transferencia Bancaria';
    }
    if (referencia) referencia.value = tx.referencia;
    
    // Si la transacción se guardó en USD
    if (tx.tipo === 'Efectivo USD') {
        if (monto) monto.value = Number(tx.montoUSD || 0).toFixed(2);
    } else {
        if (monto) monto.value = Number(normalizarMontoTransaccion(tx.montoVES)).toFixed(2);
    }

    if (editId) editId.value = tx.id;

    alCambiarMetodoTransaccionDirecta();

    const btnCancelar = document.getElementById('btn-cancelar-edicion-tx');
    if (btnCancelar) btnCancelar.style.display = 'inline-flex';

    const form = document.getElementById('form-transaccion');
    const button = form?.querySelector('button[type="submit"]');
    if (button) button.innerHTML = '<i class="fas fa-check-circle"></i> Guardar y Aplicar Pago';

    document.getElementById('transaccion-monto')?.focus();
}

function cancelarEdicionTransaccion() {
    const form = document.getElementById('form-transaccion');
    if (!form) return;
    form.reset();
    const editId = document.getElementById('transaccion-edit-id');
    if (editId) editId.value = '';
    const btnCancelar = document.getElementById('btn-cancelar-edicion-tx');
    if (btnCancelar) btnCancelar.style.display = 'none';
    const button = form.querySelector('button[type="submit"]');
    if (button) button.innerHTML = '<i class="fas fa-check-circle"></i> Registrar y Rebajar Deuda';
    alCambiarMetodoTransaccionDirecta();
}

function registrarTransaccion(event) {
    event.preventDefault();
    const clienteId = document.getElementById('transaccion-cliente')?.value;
    const tipo = document.getElementById('transaccion-tipo')?.value || 'Efectivo USD';
    const refEl = document.getElementById('transaccion-referencia');
    let referencia = referenciaNormalizada(refEl ? refEl.value : '');
    const inputMonto = document.getElementById('transaccion-monto');
    const monto = parseFloat(inputMonto?.value) || 0;
    const editId = document.getElementById('transaccion-edit-id')?.value || null;

    if (!clienteId) {
        alert('Por favor selecciona un cliente.');
        return;
    }
    if (!Number.isFinite(monto) || monto <= 0) {
        alert('Por favor ingresa un monto válido mayor a 0.');
        return;
    }

    const esEfectivo = tipo.includes('Efectivo');
    if (!referencia) {
        if (esEfectivo) {
            referencia = 'Efectivo';
        } else {
            alert('Para Pago Móvil o Transferencia Bancaria es necesario ingresar el número de referencia.');
            if (refEl) refEl.focus();
            return;
        }
    }

    if (!esEfectivo && referenciaYaRegistrada(referencia, editId, true)) {
        alert(`La referencia "${referencia}" ya está registrada y conciliada en otra transacción.`);
        return;
    }

    const clienteObj = (clientes || []).find(c => c.id === clienteId);

    // Calcular montos USD y VES según la moneda elegida
    let montoUSD = 0;
    let montoVES = 0;
    if (tipo === 'Efectivo USD') {
        montoUSD = Number(monto.toFixed(2));
        montoVES = tasaActiva > 0 ? Number((monto * tasaActiva).toFixed(2)) : 0;
    } else {
        // Moneda en Bolívares
        montoVES = Number(monto.toFixed(2));
        montoUSD = calcularMontoUSDDesdeBs(montoVES);
    }

    const fechaAhora = (typeof fechaHoraActual === 'function') ? fechaHoraActual() : ((typeof obtenerFechaHoraLocal === 'function') ? obtenerFechaHoraLocal() : new Date().toLocaleDateString('en-CA') + ' ' + new Date().toTimeString().slice(0, 5));

    let tx = editId ? transacciones.find(t => t.id === editId) : null;
    if (!tx && !esEfectivo) {
        tx = buscarTransaccionReintentable(referencia);
    }

    if (tx) {
        tx.clienteId = clienteId;
        tx.tipo = tipo;
        tx.referencia = referencia;
        tx.montoVES = montoVES;
        tx.montoUSD = montoUSD;
        tx.tasaMomento = tasaActiva;
        tx.fechaVerificacion = null;
        tx.estado = 'Confirmando';
        tx.verificando = false;
        tx.observacion = 'Transacción registrada por Administrador. Pendiente de confirmación.';
    } else {
        tx = {
            id: generarIdTransaccion(),
            clienteId,
            tipo,
            referencia,
            montoVES,
            montoUSD,
            tasaMomento: tasaActiva,
            fecha: fechaAhora,
            fechaVerificacion: null,
            estado: 'Confirmando',
            verificando: false,
            observacion: 'Transacción registrada por Administrador. Pendiente de confirmación.'
        };
        transacciones.push(tx);
    }

    // Registrar o actualizar abono directo como PENDIENTE (NO rebaja deuda hasta ser aprobado)
    let nuevoAbono = (AppState.abonos || []).find(a => a.transaccionId === tx.id);
    if (nuevoAbono) {
        nuevoAbono.montoUSD = montoUSD;
        nuevoAbono.montoVES = montoVES;
        nuevoAbono.metodo = tipo;
        nuevoAbono.referencia = referencia;
        nuevoAbono.tasaMomento = tasaActiva;
        nuevoAbono.estado = 'PENDIENTE_CONFIRMACION';
    } else {
        nuevoAbono = {
            id: 'A' + ((AppState.abonos || []).length + 1) + '_' + Date.now().toString().slice(-4),
            transaccionId: tx.id,
            clienteId,
            clienteNombre: clienteObj?.nombre || 'Cliente',
            clienteCedula: clienteObj?.cedula || clienteId,
            fecha: fechaAhora,
            montoUSD,
            montoVES,
            metodo: tipo,
            referencia,
            tasaMomento: tasaActiva,
            estado: 'PENDIENTE_CONFIRMACION'
        };
        if (!AppState.abonos) AppState.abonos = [];
        AppState.abonos.push(nuevoAbono);
    }

    // Guardar en persistencia local
    if (window.InventoryApp?.Persistence?.guardar) {
        window.InventoryApp.Persistence.guardar(true);
    }

    // Sincronizar en Firestore como pendiente de verificación
    if (window.InventoryApp?.Firebase) {
        if (nuevoAbono && typeof window.InventoryApp.Firebase.guardarAbono === 'function') {
            window.InventoryApp.Firebase.guardarAbono(nuevoAbono).catch(err => {
                console.warn('[Firestore] Error guardando abono:', err);
            });
        }
        if (typeof window.InventoryApp.Firebase.guardarTransaccion === 'function') {
            window.InventoryApp.Firebase.guardarTransaccion(tx).catch(err => {
                console.warn('[Firestore] Error guardando transacción:', err);
            });
        }
        if (typeof window.InventoryApp.Firebase.guardarPagoPorVerificar === 'function') {
            window.InventoryApp.Firebase.guardarPagoPorVerificar({
                id: nuevoAbono.id,
                abonoId: nuevoAbono.id,
                transaccionId: tx.id,
                clienteId,
                clienteNombre: clienteObj?.nombre || 'Cliente',
                clienteCedula: clienteObj?.cedula || clienteId,
                montoUSD,
                totalUSD: montoUSD,
                montoVES,
                totalVES: montoVES,
                metodoPago: tipo,
                tipoPago: tipo,
                tipo,
                referencia,
                fecha: fechaAhora,
                fechaISO: new Date().toISOString(),
                estado: 'PENDIENTE_VERIFICACION',
                tipoRegistro: 'ABONO_DIRECTO_ADMIN',
                origen: 'Transacciones Administración'
            }).catch(() => {});
        }
    }

    cancelarEdicionTransaccion();
    actualizarSelectTransacciones();
    renderizarTransacciones();
    if (typeof renderizarAbonosPendientesReportados === 'function') renderizarAbonosPendientesReportados();
    if (typeof actualizarBadgesAbonos === 'function') actualizarBadgesAbonos();
    if (typeof renderizarClientes === 'function') renderizarClientes();
    if (clienteSeleccionadoId === clienteId && typeof verDetalleCliente === 'function') {
        verDetalleCliente(clienteId);
    }

    // Notificación interactiva para aceptar o rechazar
    if (typeof window.registrarNotificacion === 'function') {
        const nomCliente = clienteObj?.nombre || clienteId;
        const esDivisa = tipo.includes('USD');
        const bsFmt = Number(montoVES || 0).toLocaleString('es-VE', { minimumFractionDigits: 2 });
        const usdFmt = Number(montoUSD || 0).toFixed(2);
        const refStr = referencia && referencia !== 'Efectivo' ? ` - Ref: ${referencia}` : '';
        const msgNotif = esDivisa
            ? `${nomCliente} registró un pago en divisas de $${usdFmt} USD (${tipo}${refStr}). Pendiente de confirmación.`
            : `${nomCliente} registró un pago de Bs. ${bsFmt} ($${usdFmt} USD) (${tipo}${refStr}). Pendiente de confirmación.`;

        window.registrarNotificacion({
            tipo: 'pago',
            subTipo: 'pago_pendiente',
            titulo: 'Transacción por Aprobar',
            mensaje: msgNotif,
            clienteId: clienteId,
            clienteNombre: nomCliente,
            montoUSD: Number(montoUSD),
            montoVES: Number(montoVES),
            esDivisasUSD: esDivisa,
            referenciaId: nuevoAbono.id,
            pagoId: nuevoAbono.id,
            transaccionId: tx.id,
            estadoPago: 'PENDIENTE_VERIFICACION',
            paraAdmin: true,
            paraCliente: false,
            destino: {
                tab: 'transacciones',
                subAccion: 'verPago',
                idRef: nuevoAbono.id,
                clienteId: clienteId
            }
        });
    }

    if (typeof renderizarNotificaciones === 'function') renderizarNotificaciones();
    if (typeof actualizarBadgesNotificaciones === 'function') actualizarBadgesNotificaciones();

    const nombreCliente = clienteObj?.nombre || 'el cliente';
    const msg = `Transacción registrada para ${nombreCliente} ($${montoUSD.toFixed(2)}). Llegó la notificación para que sea aprobada o rechazada.`;
    if (window.InventoryApp?.Modal?.toast) {
        window.InventoryApp.Modal.toast(msg, 'info');
    } else {
        alert(msg);
    }
}

function actualizarSelectTransacciones() {
    const select = document.getElementById('transaccion-cliente');
    if (!select) return;
    const anterior = select.value;
    const listadoClientes = Array.isArray(clientes) ? clientes : (AppState.clientes || []);
    select.innerHTML = listadoClientes.length
        ? listadoClientes.map(c => `<option value="${c.id}">${escaparHtmlInventario(c.nombre || c.id)} · ${escaparHtmlInventario(c.id)}</option>`).join('')
        : '<option value="">No hay clientes registrados</option>';
    if (listadoClientes.some(c => c.id === anterior)) {
        select.value = anterior;
    }
}

function obtenerNombreClienteTransaccion(clienteId, txObj = null) {
    if (txObj && txObj.clienteNombre) return txObj.clienteNombre;
    const listadoClientes = Array.isArray(clientes) ? clientes : (AppState.clientes || []);
    const encontrado = listadoClientes.find(c => c.id === clienteId || c.cedula === clienteId);
    return encontrado ? (encontrado.nombre || encontrado.id) : (clienteId || 'Cliente general');
}

function transaccionesPendientesCliente(clienteId) {
    const listadoTx = Array.isArray(transacciones) ? transacciones : (AppState.transacciones || []);
    return listadoTx.filter(t => t.clienteId === clienteId && t.estado === 'Confirmando').map(t => ({
        fecha: t.fecha,
        concepto: `Pago ${t.tipo || 'Directo'}`,
        detalle: `Ref. ${t.referencia || 'S/R'}`,
        cargoUSD: 0,
        abonoUSD: 0,
        montoPagoVES: `Bs. ${Number(t.montoVES || 0).toFixed(2)}`,
        pendiente: true,
        estado: 'Confirmando'
    }));
}

// Variable de estado para el filtro de fecha actual de Transacciones / Pagos
window.filtroFechaTxActual = window.filtroFechaTxActual || 'todos';

/**
 * Normaliza y extrae la fecha ISO (YYYY-MM-DD) de cualquier transacción o abono
 */
function extraerFechaISOTx(t) {
    if (!t) return '';
    const raw = t.fecha || t.fechaVerificacion || t.fechaAprobacion || '';
    if (typeof raw === 'string' && raw.trim()) {
        const str = raw.trim();
        const mIso = str.match(/(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
        if (mIso) {
            const y = mIso[1];
            const m = String(mIso[2]).padStart(2, '0');
            const d = String(mIso[3]).padStart(2, '0');
            return `${y}-${m}-${d}`;
        }
    }
    const ts = t.timestamp || t.createdAt;
    if (typeof ts === 'number' && ts > 0) {
        const d = new Date(ts);
        if (!isNaN(d.getTime())) {
            const pad = n => String(n).padStart(2, '0');
            return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
        }
    }
    return '';
}

/**
 * Normaliza la categoría del método de pago para agrupar y filtrar
 */
function normalizarMetodoPagoTx(tipo) {
    if (!tipo) return 'Otro';
    const s = String(tipo).trim().toLowerCase();
    if (s.includes('efectivo') && (s.includes('usd') || s.includes('dolar') || s.includes('dólar') || s.includes('$'))) return 'Efectivo USD';
    if (s.includes('efectivo') && (s.includes('ves') || s.includes('bs') || s.includes('bolivar') || s.includes('bolívar'))) return 'Efectivo VES';
    if (s.includes('efectivo')) return 'Efectivo USD';
    if (s.includes('movil') || s.includes('móvil') || s.includes('pago movil')) return 'Pago Móvil';
    if (s.includes('transferencia') || s.includes('banco') || s.includes('bancaria')) return 'Transferencia Bancaria';
    if (s.includes('punto') || s.includes('biopago') || s.includes('tarjeta') || s.includes('debito') || s.includes('débito') || (s.includes('pos') && !s.includes('credito') && !s.includes('crédito'))) return 'Punto de Venta';
    if (s.includes('zelle')) return 'Zelle';
    if (s === 'contado') return 'Efectivo USD';
    return tipo;
}

function esTransaccionSoloCreditoDeuda(t) {
    if (!t) return false;
    if (t.esCredito === true) return true;
    const tipo = String(t.tipo || t.tipoPago || '').trim().toLowerCase();
    if (!tipo) return false;
    if (tipo.includes('tarjeta')) return false;
    return tipo === 'crédito' || tipo === 'credito' || tipo === 'fiado' || tipo === 'crédito / fiado' || tipo === 'credito / fiado';
}

function esVentaContadoPagada(v) {
    if (!v || typeof v !== 'object') return false;
    const est = String(v.estado || '').trim().toUpperCase();
    if (est === 'ANULADA' || est === 'RECHAZADA' || est === 'CANCELADA') return false;
    if (v.esCredito === true) return false;
    const mod = String(v.modalidad || '').trim().toUpperCase();
    const tipo = String(v.tipo || '').trim().toLowerCase();
    const tipoPago = String(v.tipoPago || '').trim().toLowerCase();
    const metodoPago = String(v.metodoPago || '').trim().toLowerCase();
    if (mod === 'CREDITO' || mod === 'CRÉDITO') return false;
    if (tipo === 'crédito' || tipo === 'credito' || tipo === 'fiado') return false;
    if (tipoPago === 'crédito' || tipoPago === 'credito' || tipoPago === 'fiado') return false;
    if (metodoPago === 'crédito' || metodoPago === 'credito' || metodoPago === 'fiado') return false;
    const montoUSD = Number(v.totalUSD ?? v.total ?? 0);
    const montoVES = Number(v.totalVES || 0);
    return montoUSD > 0 || montoVES > 0;
}

/**
 * Establece el modo de filtro rápido de fecha: 'todos', 'hoy', 'ayer', 'semana', 'mes'
 */
function establecerFiltroFechaTransaccion(modo) {
    window.filtroFechaTxActual = modo;
    const inputFecha = document.getElementById('transaccion-filtro-fecha');
    const inputFechaHasta = document.getElementById('transaccion-filtro-fecha-hasta');
    const hoyISO = typeof obtenerFechaHoyISO === 'function' ? obtenerFechaHoyISO() : new Date().toLocaleDateString('en-CA');

    const botones = ['todos', 'hoy', 'ayer', 'semana', 'mes'];
    botones.forEach(b => {
        const el = document.getElementById(`btn-tx-fecha-${b}`);
        if (el) {
            if (b === modo) {
                el.classList.add('active');
            } else {
                el.classList.remove('active');
            }
        }
    });

    if (inputFechaHasta) inputFechaHasta.value = '';

    if (modo === 'hoy') {
        if (inputFecha) inputFecha.value = hoyISO;
    } else if (modo === 'ayer') {
        const d = new Date();
        d.setDate(d.getDate() - 1);
        const pad = n => String(n).padStart(2, '0');
        const ayerISO = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
        if (inputFecha) inputFecha.value = ayerISO;
    } else {
        if (inputFecha) inputFecha.value = '';
    }

    renderizarTransacciones();
}

/**
 * Maneja el cambio manual en los inputs de fecha (día único o rango Desde / Hasta)
 */
function alCambiarFiltroFechaTransacciones(fechaStrArg = null) {
    const inputDesde = document.getElementById('transaccion-filtro-fecha');
    const inputHasta = document.getElementById('transaccion-filtro-fecha-hasta');

    const desdeVal = (inputDesde ? inputDesde.value : (typeof fechaStrArg === 'string' ? fechaStrArg : '')).trim();
    const hastaVal = (inputHasta ? inputHasta.value : '').trim();

    if (!desdeVal && !hastaVal) {
        establecerFiltroFechaTransaccion('todos');
        return;
    }

    const hoyISO = typeof obtenerFechaHoyISO === 'function' ? obtenerFechaHoyISO() : new Date().toLocaleDateString('en-CA');
    const d = new Date();
    d.setDate(d.getDate() - 1);
    const pad = n => String(n).padStart(2, '0');
    const ayerISO = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

    const esDiaUnico = Boolean(desdeVal && (!hastaVal || hastaVal === desdeVal));
    window.filtroFechaTxActual = esDiaUnico ? desdeVal : 'rango';

    const botones = ['todos', 'hoy', 'ayer', 'semana', 'mes'];
    botones.forEach(b => {
        const el = document.getElementById(`btn-tx-fecha-${b}`);
        if (!el) return;
        if (esDiaUnico && b === 'hoy' && desdeVal === hoyISO) el.classList.add('active');
        else if (esDiaUnico && b === 'ayer' && desdeVal === ayerISO) el.classList.add('active');
        else el.classList.remove('active');
    });

    renderizarTransacciones();
}

/**
 * Ajusta la fecha seleccionada navegando un día hacia adelante o atrás (+1 o -1).
 * Si hay un rango Desde/Hasta activo, desplaza ambas fechas juntas manteniendo la duración.
 */
function ajustarFechaFiltroTx(diasDelta) {
    const inputDesde = document.getElementById('transaccion-filtro-fecha');
    const inputHasta = document.getElementById('transaccion-filtro-fecha-hasta');
    const hoyISO = typeof obtenerFechaHoyISO === 'function' ? obtenerFechaHoyISO() : new Date().toLocaleDateString('en-CA');
    const pad = n => String(n).padStart(2, '0');
    const desplazarISO = (isoStr, delta) => {
        const partes = isoStr.split('-').map(Number);
        const dateObj = new Date(partes[0], partes[1] - 1, partes[2]);
        dateObj.setDate(dateObj.getDate() + delta);
        return `${dateObj.getFullYear()}-${pad(dateObj.getMonth() + 1)}-${pad(dateObj.getDate())}`;
    };

    const desdeVal = (inputDesde?.value || '').trim();
    const hastaVal = (inputHasta?.value || '').trim();

    if (desdeVal && hastaVal) {
        if (inputDesde) inputDesde.value = desplazarISO(desdeVal, diasDelta);
        if (inputHasta) inputHasta.value = desplazarISO(hastaVal, diasDelta);
        alCambiarFiltroFechaTransacciones();
        return;
    }

    const fechaBaseStr = desdeVal || hastaVal || (window.filtroFechaTxActual && window.filtroFechaTxActual.length === 10 ? window.filtroFechaTxActual : hoyISO);
    const nuevaFecha = desplazarISO(fechaBaseStr, diasDelta);
    if (inputDesde) inputDesde.value = nuevaFecha;
    if (inputHasta && !desdeVal && hastaVal) inputHasta.value = '';
    alCambiarFiltroFechaTransacciones(nuevaFecha);
}

/**
 * Restablece todos los filtros de búsqueda, fecha, método y estado
 */
function limpiarTodosFiltrosTransacciones() {
    const inputBusqueda = document.getElementById('transaccion-busqueda');
    if (inputBusqueda) inputBusqueda.value = '';

    const selectMetodo = document.getElementById('transaccion-filtro-metodo');
    if (selectMetodo) selectMetodo.value = '';

    const selectEstado = document.getElementById('transaccion-filtro-estado');
    if (selectEstado) selectEstado.value = 'TODOS';

    establecerFiltroFechaTransaccion('todos');
}

/**
 * Filtra rápidamente por un método de pago al hacer click en su chip
 */
function seleccionarMetodoFiltroTx(metodoNombre) {
    const select = document.getElementById('transaccion-filtro-metodo');
    if (!select) return;
    if (select.value === metodoNombre) {
        select.value = '';
    } else {
        select.value = metodoNombre;
    }
    renderizarTransacciones();
}

/**
 * Renderiza la vista de Transacciones/Pagos con filtros de fecha (cualquier día),
 * método de pago, estado de conciliación, y cálculo en vivo del monto total y suma.
 */
function renderizarTransacciones(filtro = null) {
    const tbody = document.getElementById('transacciones-body');
    const mobileList = document.getElementById('transacciones-mobile-list');
    if (!tbody && !mobileList) return;

    // Obtener valores de los filtros
    const texto = filtro === null ? (document.getElementById('transaccion-busqueda')?.value || '') : filtro;
    const normalizado = typeof referenciaNormalizada === 'function' ? referenciaNormalizada(texto) : (texto || '').trim().toUpperCase();
    const filtroMetodo = (document.getElementById('transaccion-filtro-metodo')?.value || '').trim();
    const filtroEstado = (document.getElementById('transaccion-filtro-estado')?.value || 'TODOS').trim();
    const inputFechaVal = (document.getElementById('transaccion-filtro-fecha')?.value || '').trim();
    const inputFechaHastaVal = (document.getElementById('transaccion-filtro-fecha-hasta')?.value || '').trim();
    
    // Determinar criterio de fecha activo (soporta presets, día único y rango Desde-Hasta)
    let criterioFecha = window.filtroFechaTxActual || 'todos';
    let rangoDesdeISO = '';
    let rangoHastaISO = '';

    if (inputFechaVal.length === 10 && inputFechaHastaVal.length === 10) {
        if (inputFechaVal === inputFechaHastaVal) {
            criterioFecha = inputFechaVal;
        } else {
            criterioFecha = 'rango';
            if (inputFechaVal <= inputFechaHastaVal) {
                rangoDesdeISO = inputFechaVal;
                rangoHastaISO = inputFechaHastaVal;
            } else {
                rangoDesdeISO = inputFechaHastaVal;
                rangoHastaISO = inputFechaVal;
            }
        }
    } else if (inputFechaVal.length === 10) {
        criterioFecha = inputFechaVal;
    } else if (inputFechaHastaVal.length === 10) {
        criterioFecha = 'rango';
        rangoHastaISO = inputFechaHastaVal;
    }

    const hoyISO = typeof obtenerFechaHoyISO === 'function' ? obtenerFechaHoyISO() : new Date().toLocaleDateString('en-CA');
    const dAyer = new Date();
    dAyer.setDate(dAyer.getDate() - 1);
    const pad = n => String(n).padStart(2, '0');
    const ayerISO = `${dAyer.getFullYear()}-${pad(dAyer.getMonth() + 1)}-${pad(dAyer.getDate())}`;

    const dSemana = new Date();
    dSemana.setDate(dSemana.getDate() - 7);
    const semanaInicioISO = `${dSemana.getFullYear()}-${pad(dSemana.getMonth() + 1)}-${pad(dSemana.getDate())}`;
    const esteMesISO = hoyISO.slice(0, 7); // YYYY-MM

    // Obtener listado unificado de transacciones, abonos y ventas al contado
    const listadoTxBase = Array.isArray(AppState.transacciones) ? AppState.transacciones : (Array.isArray(transacciones) ? transacciones : []);
    const listadoAbonosBase = Array.isArray(AppState.abonos) ? AppState.abonos : [];
    const listadoVentasBase = Array.isArray(AppState.ventas) ? AppState.ventas : (typeof ventas !== 'undefined' && Array.isArray(ventas) ? ventas : []);

    const refsGenericasTx = new Set([
        '', 'N/A', 'S/R', 'SIN REF', 'EFECTIVO', 'EFECTIVO EN CAJA POS',
        'VENTA-WEB', 'AUTO-SERVICIO', 'CRÉDITO-REGISTRADO', 'CREDITO-REGISTRADO'
    ]);

    // Deduplicar: asegurar que no se dupliquen transacciones, abonos y ventas al contado
    const txConocidas = new Set();
    const listaUnificada = [];

    listadoTxBase.forEach(t => {
        if (!t || esTransaccionSoloCreditoDeuda(t)) return;
        listaUnificada.push(t);
        if (t.id) txConocidas.add(String(t.id));
        if (t.pedidoId) txConocidas.add('VENTA:' + String(t.pedidoId));
        if (t.ventaId) txConocidas.add('VENTA:' + String(t.ventaId));
        const refUp = String(t.referencia || '').trim().toUpperCase();
        if (refUp && !refsGenericasTx.has(refUp)) {
            txConocidas.add('REF:' + refUp);
        }
    });

    listadoAbonosBase.forEach(a => {
        if (!a) return;
        const refUp = String(a.referencia || '').trim().toUpperCase();
        const yaExiste = (a.transaccionId && txConocidas.has(String(a.transaccionId))) ||
                         (a.id && txConocidas.has(String(a.id))) ||
                         (refUp && !refsGenericasTx.has(refUp) && txConocidas.has('REF:' + refUp));
        if (!yaExiste) {
            const aboId = a.transaccionId || a.id || ('ABO_' + Date.now());
            txConocidas.add(String(aboId));
            if (refUp && !refsGenericasTx.has(refUp)) txConocidas.add('REF:' + refUp);
            listaUnificada.push({
                id: aboId,
                clienteId: a.clienteId,
                clienteNombre: a.clienteNombre || '',
                tipo: a.metodo || 'Abono',
                referencia: a.referencia || 'S/R',
                montoVES: Number(a.montoVES || 0),
                montoUSD: Number(a.montoUSD || 0),
                tasaMomento: a.tasaMomento || AppState.tasaActiva,
                fecha: a.fecha || a.fechaAprobacion || '',
                fechaVerificacion: a.fechaAprobacion || null,
                estado: a.estado || 'Pago agregado',
                observacion: 'Abono registrado a cuenta'
            });
        }
    });

    // Incluir ventas al contado (históricas y actuales) que aún no tengan registro en transacciones
    listadoVentasBase.forEach(v => {
        if (!esVentaContadoPagada(v)) return;
        const vId = String(v.id || '').trim();
        const txVentaId = 'TX_VENTA_' + vId;
        const refRaw = String(v.referencia || '').trim();
        const refUp = refRaw.toUpperCase();
        const yaExiste = (vId && (txConocidas.has(vId) || txConocidas.has(txVentaId) || txConocidas.has('VENTA:' + vId))) ||
                         (refUp && !refsGenericasTx.has(refUp) && txConocidas.has('REF:' + refUp));
        if (!yaExiste) {
            if (vId) {
                txConocidas.add(txVentaId);
                txConocidas.add('VENTA:' + vId);
            }
            if (refUp && !refsGenericasTx.has(refUp)) txConocidas.add('REF:' + refUp);

            const metodoRaw = String(v.metodoPago || v.tipoPago || v.metodoDetalle || v.tipo || 'Efectivo USD').trim();
            const metodoFinal = metodoRaw.toLowerCase() === 'contado' ? 'Efectivo USD' : metodoRaw;
            const estVenta = String(v.estado || '').trim().toUpperCase();
            const esPendiente = estVenta === 'PENDIENTE' || estVenta === 'PENDIENTE_CONFIRMACION' || estVenta === 'PENDIENTE_VERIFICACION' || estVenta === 'CONFIRMANDO';
            const mUSD = Number(v.totalUSD ?? v.total ?? 0);
            const mVES = Number(v.totalVES || 0);
            const tasaCalc = (mUSD > 0 && mVES > 0) ? Number((mVES / mUSD).toFixed(4)) : Number(v.tasaMomento || AppState.tasaActiva || 0);

            listaUnificada.push({
                id: txVentaId,
                ventaId: vId,
                pedidoId: vId,
                esVentaContado: true,
                esDesdeVenta: true,
                clienteId: v.clienteId || 'Mostrador',
                clienteNombre: v.clienteNombre || 'Cliente de Mostrador',
                tipo: metodoFinal,
                referencia: (refRaw && !refsGenericasTx.has(refUp)) ? refRaw : (vId ? `Venta #${vId}` : 'Venta Contado'),
                montoVES: mVES,
                montoUSD: mUSD,
                tasaMomento: tasaCalc,
                fecha: v.fecha || '',
                timestamp: v.timestamp || v.createdAt || 0,
                estado: esPendiente ? 'Confirmando' : 'Pago agregado',
                observacion: `Venta al contado #${vId}`
            });
        }
    });

    // Tasa BCV actual para conversiones de respaldo
    const tasaActivaHoy = Number(AppState.tasaActiva || AppState.tasaUSD_BCV || (typeof tasaActiva === 'number' ? tasaActiva : 0));

    const cumpleCriterioFechaTx = (fechaISO) => {
        if (criterioFecha === 'todos' || !criterioFecha) return true;
        if (!fechaISO) return false;
        if (criterioFecha === 'hoy') return fechaISO === hoyISO;
        if (criterioFecha === 'ayer') return fechaISO === ayerISO;
        if (criterioFecha === 'semana') return fechaISO >= semanaInicioISO && fechaISO <= hoyISO;
        if (criterioFecha === 'mes') return fechaISO.startsWith(esteMesISO);
        if (criterioFecha === 'rango') {
            if (rangoDesdeISO && fechaISO < rangoDesdeISO) return false;
            if (rangoHastaISO && fechaISO > rangoHastaISO) return false;
            return true;
        }
        if (criterioFecha.length === 10) return fechaISO === criterioFecha;
        return true;
    };

    // Filtrar y ordenar la lista
    const listaFiltrada = listaUnificada.slice().sort((a, b) => {
        const parseDate = (item) => {
            if (!item) return 0;
            if (typeof item.timestamp === 'number') return item.timestamp;
            if (typeof item.createdAt === 'number') return item.createdAt;
            if (typeof item.fecha === 'string') {
                const s = item.fecha.trim().replace(' ', 'T');
                const t = Date.parse(s);
                if (!isNaN(t)) return t;
            }
            return 0;
        };
        const tsA = parseDate(a);
        const tsB = parseDate(b);
        if (tsB !== tsA) return tsB - tsA;
        return String(b.id || '').localeCompare(String(a.id || ''));
    }).filter(t => {
        // 1. Filtro por Fecha / Día o Rango
        const fechaTxISO = extraerFechaISOTx(t);
        if (!cumpleCriterioFechaTx(fechaTxISO)) return false;

        // 2. Filtro por Método de Pago
        if (filtroMetodo) {
            const metodoNorm = normalizarMetodoPagoTx(t.tipo);
            if (metodoNorm !== filtroMetodo && !String(t.tipo || '').toLowerCase().includes(filtroMetodo.toLowerCase())) {
                return false;
            }
        }

        // 3. Filtro por Estado
        if (filtroEstado && filtroEstado !== 'TODOS') {
            if (filtroEstado === 'Pago agregado') {
                const esAprobado = t.estado === 'Pago agregado' || t.estado === 'Aprobado' || t.estado === 'CONCILIADO';
                if (!esAprobado) return false;
            } else if (filtroEstado === 'Confirmando') {
                const esPendiente = t.estado === 'Confirmando' || t.estado === 'PENDIENTE_CONFIRMACION' || t.estado === 'PENDIENTE';
                if (!esPendiente) return false;
            } else if (filtroEstado === 'Fallido') {
                const esFallido = t.estado === 'Fallido' || t.estado === 'Rechazado';
                if (!esFallido) return false;
            }
        }

        // 4. Búsqueda por texto (referencia o cliente)
        if (normalizado) {
            const refNorm = typeof referenciaNormalizada === 'function' ? referenciaNormalizada(t.referencia) : (t.referencia || '').trim().toUpperCase();
            const nomNorm = (obtenerNombreClienteTransaccion(t.clienteId, t) || '').toUpperCase();
            if (!refNorm.includes(normalizado) && !nomNorm.includes(texto.toUpperCase())) {
                return false;
            }
        }

        return true;
    });

    // CALCULAR TOTALES Y SUMAS
    let sumaUSD = 0;
    let sumaVES = 0;
    let totalConciliados = 0;
    let totalPendientes = 0;
    let totalFallidos = 0;

    const desgloseMetodos = {
        'Efectivo USD': { count: 0, usd: 0, ves: 0, icon: '💵', label: 'Efectivo USD' },
        'Efectivo VES': { count: 0, usd: 0, ves: 0, icon: '🇻🇪', label: 'Efectivo VES' },
        'Pago Móvil': { count: 0, usd: 0, ves: 0, icon: '📱', label: 'Pago Móvil' },
        'Transferencia Bancaria': { count: 0, usd: 0, ves: 0, icon: '🏦', label: 'Transferencia' },
        'Punto de Venta': { count: 0, usd: 0, ves: 0, icon: '💳', label: 'Punto de Venta' },
        'Otros': { count: 0, usd: 0, ves: 0, icon: '⭐', label: 'Otros / Divisas' }
    };

    listaFiltrada.forEach(t => {
        let mUSD = Number(t.montoUSD || 0);
        let mVES = Number(t.montoVES || 0);
        const tasaT = Number(t.tasaMomento || tasaActivaHoy || 1);

        if (mUSD <= 0 && mVES > 0 && tasaT > 0) {
            mUSD = Number((mVES / tasaT).toFixed(2));
        } else if (mVES <= 0 && mUSD > 0 && tasaT > 0) {
            mVES = Number((mUSD * tasaT).toFixed(2));
        }

        sumaUSD += mUSD;
        sumaVES += mVES;

        const est = t.estado || 'Confirmando';
        if (est === 'Pago agregado' || est === 'Aprobado') totalConciliados++;
        else if (est === 'Confirmando' || est === 'PENDIENTE_CONFIRMACION') totalPendientes++;
        else totalFallidos++;

        const catMetodo = normalizarMetodoPagoTx(t.tipo);
        const target = desgloseMetodos[catMetodo] || desgloseMetodos['Otros'];
        target.count++;
        target.usd += mUSD;
        target.ves += mVES;
    });

    const cantidadTotal = listaFiltrada.length;
    const promedioUSD = cantidadTotal > 0 ? (sumaUSD / cantidadTotal) : 0;

    // CALCULAR GANANCIA REAL (NETA = PRECIO DE VENTA - COSTO DE COMPRA - DESCUENTOS) DEL PERÍODO SELECCIONADO
    const calcularGananciaVentaPeriodo = (venta) => {
        if (!venta) return 0;
        if (typeof window.calcularGananciaNetaDeVenta === 'function') {
            const res = window.calcularGananciaNetaDeVenta(venta);
            if (res && Number.isFinite(Number(res.gananciaNeta))) return Math.max(0, Number(res.gananciaNeta));
        }
        const catalogo = Array.isArray(AppState?.productos) ? AppState.productos : [];
        const eliminacionesHist = Array.isArray(AppState?.eliminaciones) ? AppState.eliminaciones : [];
        const auditoriasHist = Array.isArray(AppState?.auditorias) ? AppState.auditorias : [];
        const margenBruto = (Array.isArray(venta.items) ? venta.items : []).reduce((sum, item) => {
            if (!item) return sum;
            let costo = Number.isFinite(Number(item.costo)) && item.costo !== '' && item.costo !== null ? Number(item.costo) : NaN;
            if (!Number.isFinite(costo)) {
                const prod = catalogo.find(p => p && (
                    (item.productoId && p.id === item.productoId) ||
                    (item.nombre && p.nombre && String(p.nombre).trim().toLowerCase() === String(item.nombre).trim().toLowerCase())
                ));
                if (prod && Number.isFinite(Number(prod.costo))) {
                    costo = Number(prod.costo);
                } else {
                    const baja = [...eliminacionesHist].reverse().find(e => e && e.productoId === item.productoId && Number(e.costo) >= 0);
                    if (baja) costo = Number(baja.costo);
                    else {
                        const aj = [...auditoriasHist].reverse().find(a => a && a.productoId === item.productoId && Number(a.costo) >= 0);
                        costo = aj ? Number(aj.costo) : 0;
                    }
                }
            }
            const precio = Number(item.precio ?? item.precioUnitario ?? 0);
            const cantidad = Number(item.cantidad ?? 1);
            return sum + ((precio - costo) * cantidad);
        }, 0);
        const descuentoUSD = Math.max(0, Number(venta.descuentoUSD) || 0);
        return Math.max(0, margenBruto - descuentoUSD);
    };

    let gananciaRealPeriodoUSD = 0;
    let totalVendidoPeriodoUSD = 0;
    let ventasConfirmadasPeriodo = 0;

    listadoVentasBase.forEach(v => {
        if (!v) return;
        const estV = String(v.estado || '').trim().toUpperCase();
        if (estV === 'RECHAZADO' || estV === 'CANCELADO' || estV === 'ANULADO' || estV === 'FALLIDO') return;
        const esConfirmada = typeof window.esVentaOTransaccionConfirmada === 'function'
            ? window.esVentaOTransaccionConfirmada(v)
            : (v.confirmada !== false && !['PENDIENTE', 'PENDIENTE_CONFIRMACION', 'PENDIENTE_VERIFICACION', 'POR_VERIFICAR', 'CONFIRMANDO'].includes(estV));
        if (!esConfirmada) return;

        const fechaVentaISO = extraerFechaISOTx(v);
        if (!cumpleCriterioFechaTx(fechaVentaISO)) return;

        gananciaRealPeriodoUSD += calcularGananciaVentaPeriodo(v);
        totalVendidoPeriodoUSD += Number(v.totalUSD ?? v.total ?? 0);
        ventasConfirmadasPeriodo++;
    });

    const gananciaRealPeriodoVES = tasaActivaHoy > 0 ? (gananciaRealPeriodoUSD * tasaActivaHoy) : 0;
    const margenRealPct = totalVendidoPeriodoUSD > 0 ? ((gananciaRealPeriodoUSD / totalVendidoPeriodoUSD) * 100) : 0;

    // ACTUALIZAR TARJETAS KPI DE TOTALES
    const kpiTotalUsdEl = document.getElementById('tx-kpi-total-usd');
    const kpiSubUsdEl = document.getElementById('tx-kpi-sub-usd');
    const kpiGananciaUsdEl = document.getElementById('tx-kpi-ganancia-usd');
    const kpiSubGananciaEl = document.getElementById('tx-kpi-sub-ganancia');
    const kpiTotalVesEl = document.getElementById('tx-kpi-total-ves');
    const kpiSubVesEl = document.getElementById('tx-kpi-sub-ves');
    const kpiTotalCantEl = document.getElementById('tx-kpi-total-cant');
    const kpiSubCantEl = document.getElementById('tx-kpi-sub-cant');
    const kpiPromedioUsdEl = document.getElementById('tx-kpi-promedio-usd');
    const kpiSubPromedioEl = document.getElementById('tx-kpi-sub-promedio');

    if (kpiTotalUsdEl) kpiTotalUsdEl.textContent = `$${sumaUSD.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    if (kpiSubUsdEl) kpiSubUsdEl.textContent = `${totalConciliados} pago${totalConciliados === 1 ? '' : 's'} agregado${totalConciliados === 1 ? '' : 's'}`;
    if (kpiGananciaUsdEl) kpiGananciaUsdEl.textContent = `$${gananciaRealPeriodoUSD.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    if (kpiSubGananciaEl) {
        const bsGananciaTexto = `Bs. ${gananciaRealPeriodoVES.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
        kpiSubGananciaEl.textContent = ventasConfirmadasPeriodo > 0
            ? `${bsGananciaTexto} · Margen ${margenRealPct.toFixed(1)}% (${ventasConfirmadasPeriodo} venta${ventasConfirmadasPeriodo === 1 ? '' : 's'})`
            : `${bsGananciaTexto} · 0 ventas en este período`;
    }
    if (kpiTotalVesEl) kpiTotalVesEl.textContent = `Bs. ${sumaVES.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    if (kpiSubVesEl) kpiSubVesEl.textContent = tasaActivaHoy > 0 ? `Tasa BCV: Bs. ${tasaActivaHoy.toFixed(2)}` : 'Tasa oficial BCV';
    if (kpiTotalCantEl) kpiTotalCantEl.textContent = String(cantidadTotal);
    if (kpiSubCantEl) kpiSubCantEl.textContent = `${totalConciliados} agregado${totalConciliados === 1 ? '' : 's'} · ${totalPendientes} pendiente${totalPendientes === 1 ? '' : 's'}`;
    if (kpiPromedioUsdEl) kpiPromedioUsdEl.textContent = `$${promedioUSD.toFixed(2)}`;
    if (kpiSubPromedioEl) kpiSubPromedioEl.textContent = `Equiv: Bs. ${(promedioUSD * tasaActivaHoy).toFixed(2)}`;

    // ACTUALIZAR BADGE DE PERIODO / DÍA O RANGO SELECCIONADO
    const periodoTextoEl = document.getElementById('tx-periodo-texto');
    if (periodoTextoEl) {
        const fmtDDMMYYYY = (iso) => {
            const [y, m, d] = iso.split('-');
            return `${d}/${m}/${y}`;
        };
        if (criterioFecha === 'todos' || !criterioFecha) {
            periodoTextoEl.textContent = 'Todos los días (Histórico completo)';
        } else if (criterioFecha === 'hoy') {
            periodoTextoEl.textContent = `Pagos de Hoy (${hoyISO})`;
        } else if (criterioFecha === 'ayer') {
            periodoTextoEl.textContent = `Pagos de Ayer (${ayerISO})`;
        } else if (criterioFecha === 'semana') {
            periodoTextoEl.textContent = `Últimos 7 días (${semanaInicioISO} al ${hoyISO})`;
        } else if (criterioFecha === 'mes') {
            periodoTextoEl.textContent = `Mes actual (${esteMesISO})`;
        } else if (criterioFecha === 'rango') {
            if (rangoDesdeISO && rangoHastaISO) {
                periodoTextoEl.textContent = `Del ${fmtDDMMYYYY(rangoDesdeISO)} al ${fmtDDMMYYYY(rangoHastaISO)}`;
            } else if (rangoDesdeISO) {
                periodoTextoEl.textContent = `Desde el ${fmtDDMMYYYY(rangoDesdeISO)}`;
            } else if (rangoHastaISO) {
                periodoTextoEl.textContent = `Hasta el ${fmtDDMMYYYY(rangoHastaISO)}`;
            }
        } else if (criterioFecha.length === 10) {
            periodoTextoEl.textContent = `Día: ${fmtDDMMYYYY(criterioFecha)} ${criterioFecha === hoyISO ? '(Hoy)' : (criterioFecha === ayerISO ? '(Ayer)' : '')}`;
        }
    }

    // ACTUALIZAR BADGE DE MÉTODO
    const metodoTextoEl = document.getElementById('tx-metodo-texto');
    if (metodoTextoEl) {
        metodoTextoEl.textContent = filtroMetodo ? `Método: ${filtroMetodo}` : 'Todos los métodos';
    }

    // RENDERIZAR CHIPS DE DESGLOSE POR MÉTODO
    const desgloseContainer = document.getElementById('tx-metodos-desglose');
    if (desgloseContainer) {
        const metodosArray = Object.keys(desgloseMetodos).map(k => ({ nombre: k, ...desgloseMetodos[k] }));
        desgloseContainer.innerHTML = metodosArray.map(m => {
            const esActivo = filtroMetodo === m.nombre;
            const tienePagos = m.count > 0;
            return `
                <div class="tx-metodo-chip ${esActivo ? 'active' : ''}" onclick="seleccionarMetodoFiltroTx('${m.nombre}')" style="${!tienePagos ? 'opacity:0.65;' : ''}" title="Filtrar por ${m.label}">
                    <div style="display:flex; justify-content:space-between; align-items:center; font-size:0.8rem; font-weight:700;">
                        <span>${m.icon} ${m.label}</span>
                        <span class="badge" style="background:#f1f5f9; color:#475569; font-size:0.72rem; padding:1px 6px; border-radius:999px;">${m.count}</span>
                    </div>
                    <div style="font-size:1.05rem; font-weight:800; color:var(--text-main); margin-top:2px;">
                        $${m.usd.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                    </div>
                    <div style="font-size:0.75rem; color:var(--text-muted); font-weight:600;">
                        Bs. ${m.ves.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                    </div>
                </div>
            `;
        }).join('');
    }

    // ACTUALIZAR RESUMEN DE TEXTO
    const resumen = document.getElementById('transaccion-resumen');
    if (resumen) {
        resumen.textContent = `${cantidadTotal} pago(s) encontrado(s) · Suma: $${sumaUSD.toFixed(2)} (Bs. ${sumaVES.toFixed(2)})`;
    }

    // ACTUALIZAR TFOOT DE LA TABLA DE ESCRITORIO
    const tfootVes = document.getElementById('tx-tfoot-monto-ves');
    const tfootUsd = document.getElementById('tx-tfoot-monto-usd');
    const tfootCount = document.getElementById('tx-tfoot-resumen');
    if (tfootVes) tfootVes.textContent = `Bs. ${sumaVES.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    if (tfootUsd) tfootUsd.textContent = `$${sumaUSD.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    if (tfootCount) tfootCount.textContent = `${cantidadTotal} pagos (${totalConciliados} agregados)`;

    // ACTUALIZAR RESUMEN MÓVIL
    const mobileTotalesCard = document.getElementById('transacciones-mobile-totales-card');
    if (mobileTotalesCard) {
        mobileTotalesCard.innerHTML = `
            <div class="card" style="background:linear-gradient(135deg, #f0fdf4 0%, #eff6ff 100%); border:1px solid #bbf7d0; padding:14px; border-radius:12px;">
                <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:8px;">
                    <span style="font-weight:700; font-size:0.85rem; color:#166534; display:flex; align-items:center; gap:6px;">
                        <i class="fas fa-calculator"></i> TOTAL PAGOS FILTRADOS
                    </span>
                    <span class="badge" style="background:#dcfce7; color:#15803d; font-weight:700;">${cantidadTotal} pagos</span>
                </div>
                <div style="display:flex; justify-content:space-between; align-items:baseline;">
                    <div style="font-size:1.4rem; font-weight:800; color:#16a34a;">
                        $${sumaUSD.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                    </div>
                    <div style="font-size:1.15rem; font-weight:700; color:#2563eb;">
                        Bs. ${sumaVES.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                    </div>
                </div>
                <div style="margin-top:10px; padding-top:8px; border-top:1px dashed #99f6e4; display:flex; justify-content:space-between; align-items:center; gap:8px;">
                    <span style="font-size:0.8rem; font-weight:700; color:#0f766e; display:flex; align-items:center; gap:5px;">
                        <i class="fas fa-arrow-trend-up"></i> Ganancia Real (Neta)
                    </span>
                    <div style="text-align:right;">
                        <span style="font-size:1.05rem; font-weight:800; color:#0d9488;">$${gananciaRealPeriodoUSD.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                        <span style="font-size:0.74rem; color:#475569; font-weight:600; margin-left:4px;">(${margenRealPct.toFixed(1)}%)</span>
                    </div>
                </div>
            </div>
        `;
    }

    // SI NO HAY RESULTADOS
    if (!listaFiltrada.length) {
        if (tbody) {
            tbody.innerHTML = '<tr><td colspan="8" style="text-align:center;color:var(--text-muted);padding:30px;"><i class="fas fa-filter" style="margin-right:8px; opacity:0.5;"></i>No hay transacciones ni pagos registrados para el día o filtro seleccionado.</td></tr>';
        }
        if (mobileList) {
            mobileList.innerHTML = '<div class="card" style="text-align:center; padding:30px 16px; color:var(--text-muted);"><i class="fas fa-receipt" style="font-size:2rem; opacity:0.4; margin-bottom:8px; display:block;"></i>No hay transacciones que coincidan con la fecha o filtro seleccionado.</div>';
        }
        return;
    }

    const esMovilViewport = window.innerWidth <= 768;
    const limiteActual = window._transaccionesLimiteRender || 60;
    const listaVisible = listaFiltrada.slice(0, limiteActual);
    const restantesTx = Math.max(0, listaFiltrada.length - listaVisible.length);

    // RENDERIZAR TABLA DE ESCRITORIO (solo en escritorio o si no existe contenedor móvil)
    if (tbody && (!esMovilViewport || !mobileList)) {
        const filasTx = listaVisible.map(t => {
            const cliente = typeof escaparHtmlInventario === 'function'
                ? escaparHtmlInventario(obtenerNombreClienteTransaccion(t.clienteId, t))
                : obtenerNombreClienteTransaccion(t.clienteId, t);
            const estadoClass = (t.estado === 'Pago agregado' || t.estado === 'Aprobado')
                ? 'transaction-approved'
                : (t.estado === 'Fallido' || t.estado === 'Rechazado' ? 'transaction-failed' : 'transaction-pending');
            const esVentaContado = Boolean(t.esVentaContado || t.esDesdeVenta || String(t.id || '').startsWith('TX_VENTA_'));
            const accion = (t.estado === 'Pago agregado' || t.estado === 'Aprobado')
                ? `<div style="display:flex;gap:8px;align-items:center;">
                    <span class="transaction-verified" style="color:var(--success); font-weight:600;"><i class="fas fa-check-circle"></i> ${esVentaContado ? 'Venta Contado' : 'Conciliado'}</span>
                    ${!esVentaContado ? `<button type="button" class="btn btn-outline-danger btn-sm" onclick="eliminarTransaccion('${t.id}')" title="Eliminar transacción del historial"><i class="fas fa-trash-alt"></i></button>` : ''}
                </div>`
                : `<div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;">
                    ${!t.esDesdeVenta ? `${!esVentaContado ? `<button type="button" class="btn btn-warning btn-sm" onclick="editarTransaccion('${t.id}')" ${t.verificando ? 'disabled' : ''}><i class="fas fa-pen"></i> Editar</button>` : ''}
                    <button type="button" class="btn btn-sm ${t.estado === 'Fallido' || t.estado === 'Rechazado' ? 'btn-danger' : 'btn-warning'}" onclick="procesarVerificacionTransaccion('${t.id}')" ${t.verificando ? 'disabled' : ''}>${t.verificando ? '<i class="fas fa-spinner fa-spin"></i> Verificando...' : '<i class="fas fa-rotate"></i> Reintentar'}</button>
                    ${!esVentaContado ? `<button type="button" class="btn btn-outline-danger btn-sm" onclick="eliminarTransaccion('${t.id}')" title="Eliminar transacción del historial"><i class="fas fa-trash-alt"></i></button>` : ''}` : `<span class="transaction-badge transaction-pending">Por verificar</span>`}
                </div>`;
            const tipoStr = typeof escaparHtmlInventario === 'function' ? escaparHtmlInventario(t.tipo || 'Pago') : (t.tipo || 'Pago');
            const badgeVentaHtml = esVentaContado ? ' <span class="badge" style="background:#dcfce7; color:#15803d; font-size:0.68rem; padding:1px 6px; border-radius:999px; font-weight:700; margin-left:4px;">Contado</span>' : '';
            const refStr = typeof escaparHtmlInventario === 'function' ? escaparHtmlInventario(t.referencia || 'S/R') : (t.referencia || 'S/R');
            const tasaMom = Number(t.tasaMomento || tasaActivaHoy || 1);
            let mUSD = Number(t.montoUSD || 0);
            let mVES = Number(t.montoVES || 0);
            if (mUSD <= 0 && mVES > 0) mUSD = Number((mVES / tasaMom).toFixed(2));
            if (mVES <= 0 && mUSD > 0) mVES = Number((mUSD * tasaMom).toFixed(2));

            return `<tr>
                <td>${t.fecha || ''}</td>
                <td>${cliente}</td>
                <td>${tipoStr}${badgeVentaHtml}</td>
                <td><strong>${refStr}</strong></td>
                <td class="num">Bs. ${mVES.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                <td class="num">$${mUSD.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                <td><span class="transaction-badge ${estadoClass}">${t.estado || 'Confirmando'}</span></td>
                <td>${accion}</td>
            </tr>`;
        }).join('');

        const filaMasTx = restantesTx > 0 ? `
            <tr>
                <td colspan="8" style="text-align:center; padding:14px;">
                    <button type="button" class="btn btn-outline" onclick="verMasTransacciones()" style="font-weight:700;">
                        <i class="fas fa-chevron-down"></i> Mostrar más transacciones (${restantesTx} restantes)
                    </button>
                </td>
            </tr>
        ` : '';

        tbody.innerHTML = filasTx + filaMasTx;
    }

    // RENDERIZAR LISTA MÓVIL (solo en vista móvil)
    if (mobileList && esMovilViewport) {
        const cardsTx = listaVisible.map(t => {
            const cliente = typeof escaparHtmlInventario === 'function'
                ? escaparHtmlInventario(obtenerNombreClienteTransaccion(t.clienteId, t))
                : obtenerNombreClienteTransaccion(t.clienteId, t);
            const estadoClass = (t.estado === 'Pago agregado' || t.estado === 'Aprobado')
                ? 'transaction-approved'
                : (t.estado === 'Fallido' || t.estado === 'Rechazado' ? 'transaction-failed' : 'transaction-pending');
            const tipoStr = typeof escaparHtmlInventario === 'function' ? escaparHtmlInventario(t.tipo || 'Pago') : (t.tipo || 'Pago');
            const refStr = typeof escaparHtmlInventario === 'function' ? escaparHtmlInventario(t.referencia || 'S/R') : (t.referencia || 'S/R');
            const esConciliado = (t.estado === 'Pago agregado' || t.estado === 'Aprobado');
            const tasaMom = Number(t.tasaMomento || tasaActivaHoy || 1);
            let mUSD = Number(t.montoUSD || 0);
            let mVES = Number(t.montoVES || 0);
            if (mUSD <= 0 && mVES > 0) mUSD = Number((mVES / tasaMom).toFixed(2));
            if (mVES <= 0 && mUSD > 0) mVES = Number((mUSD * tasaMom).toFixed(2));

            let statusIcon = '<i class="fas fa-clock" style="color:#d97706;"></i>';
            if (esConciliado) statusIcon = '<i class="fas fa-circle-check" style="color:#16a34a;"></i>';
            else if (t.estado === 'Fallido' || t.estado === 'Rechazado') statusIcon = '<i class="fas fa-circle-xmark" style="color:#dc2626;"></i>';

            const esVentaContado = Boolean(t.esVentaContado || t.esDesdeVenta || String(t.id || '').startsWith('TX_VENTA_'));
            return `
                <div class="transacciones-item-card tx-card ${estadoClass}">
                    <div class="transacciones-item-header">
                        <div class="transacciones-item-client">
                            <span class="status-indicator">${statusIcon}</span>
                            <strong>${cliente}</strong>
                        </div>
                        <span class="transacciones-item-date">${t.fecha || ''}</span>
                    </div>

                    <div class="transacciones-item-body">
                        <div class="transacciones-item-tags">
                            <span class="badge-tipo"><i class="fas fa-wallet"></i> ${tipoStr}</span>
                            ${esVentaContado ? '<span class="badge" style="background:#dcfce7; color:#15803d; font-size:0.7rem; padding:2px 7px; border-radius:999px; font-weight:700;">Venta Contado</span>' : ''}
                            <span class="badge-ref">Ref: <strong>${refStr}</strong></span>
                            <span class="transaction-badge ${estadoClass}">${t.estado || 'Confirmando'}</span>
                        </div>
                        <div class="transacciones-item-amounts">
                            <div class="amount-usd">$${mUSD.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</div>
                            <div class="amount-ves">Bs. ${mVES.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</div>
                        </div>
                    </div>

                    ${!t.esDesdeVenta && (!esVentaContado || !esConciliado) ? `
                    <div class="transacciones-item-actions" style="display:flex; gap:6px; flex-wrap:wrap; margin-top:8px;">
                        ${!esConciliado ? `
                            ${!esVentaContado ? `<button type="button" class="btn btn-warning btn-sm" onclick="editarTransaccion('${t.id}')" ${t.verificando ? 'disabled' : ''}>
                                <i class="fas fa-pen"></i> Editar
                            </button>` : ''}
                            <button type="button" class="btn btn-sm ${t.estado === 'Fallido' || t.estado === 'Rechazado' ? 'btn-danger' : 'btn-warning'}" onclick="procesarVerificacionTransaccion('${t.id}')" ${t.verificando ? 'disabled' : ''}>
                                ${t.verificando ? '<i class="fas fa-spinner fa-spin"></i> Verificando...' : '<i class="fas fa-rotate"></i> Reintentar'}
                            </button>
                        ` : ''}
                        ${!esVentaContado ? `<button type="button" class="btn btn-outline-danger btn-sm" onclick="eliminarTransaccion('${t.id}')" title="Eliminar transacción del historial">
                            <i class="fas fa-trash-alt"></i> Eliminar
                        </button>` : ''}
                    </div>
                    ` : ''}
                </div>
            `;
        }).join('');

        const btnMasMovilTx = restantesTx > 0 ? `
            <div style="text-align:center; padding:12px 0 4px;">
                <button type="button" class="btn btn-outline" onclick="verMasTransacciones()" style="width:100%; font-weight:700;">
                    <i class="fas fa-chevron-down"></i> Mostrar más transacciones (${restantesTx} restantes)
                </button>
            </div>
        ` : '';

        mobileList.innerHTML = cardsTx + btnMasMovilTx;
    }
}

function verMasTransacciones() {
    window._transaccionesLimiteRender = (window._transaccionesLimiteRender || 60) + 60;
    renderizarTransacciones();
}
window.verMasTransacciones = verMasTransacciones;

function filtrarTransacciones() {
    window._transaccionesLimiteRender = 60;
    if (typeof programarFiltroFluido === 'function') {
        programarFiltroFluido('tx-search', renderizarTransacciones, 110);
    } else {
        renderizarTransacciones();
    }
}


// --- ELIMINACIÓN Y VACIADO DE HISTORIAL DE TRANSACCIONES ---
async function eliminarTransaccion(id) {
    const listadoTx = Array.isArray(transacciones) ? transacciones : (AppState.transacciones || []);
    const tx = listadoTx.find(t => t.id === id);
    if (!tx) {
        alert('Transacción no encontrada.');
        return;
    }

    const esTxVentaContado = Boolean(tx.esVentaContado || String(tx.id || '').startsWith('TX_VENTA_'));
    const esConciliado = tx.estado === 'Pago agregado';
    let mensajeConfirmacion = `¿Estás seguro de eliminar del historial la transacción con referencia <b>${tx.referencia || tx.id}</b> (${tx.estado})?`;
    if (esConciliado && !esTxVentaContado) {
        mensajeConfirmacion = `<b>¡Atención!</b> Esta transacción está en estado <b>Pago agregado (Conciliado)</b>.<br><br>Al eliminarla del historial, también se removerá el abono contable asociado de <b>Bs. ${Number(tx.montoVES || 0).toFixed(2)} ($${Number(tx.montoUSD || 0).toFixed(2)})</b> y se recalculará la deuda del cliente.<br><br>¿Deseas continuar y eliminarla?`;
    }

    const confirmado = await (window.InventoryApp?.Modal?.confirm
        ? window.InventoryApp.Modal.confirm(
            'Eliminar Transacción del Historial',
            mensajeConfirmacion,
            { confirmText: 'Sí, Eliminar', isDanger: true }
        )
        : confirm(`¿Deseas eliminar del historial la transacción con referencia "${tx.referencia || tx.id}"?`));

    if (!confirmado) return;

    // 1. Eliminar de transacciones y AppState.transacciones
    if (Array.isArray(transacciones)) {
        const idx = transacciones.findIndex(t => t.id === id);
        if (idx !== -1) transacciones.splice(idx, 1);
    }
    if (Array.isArray(AppState.transacciones)) {
        const idx = AppState.transacciones.findIndex(t => t.id === id);
        if (idx !== -1) AppState.transacciones.splice(idx, 1);
    }

    // 2. Eliminar abono asociado si existía (nunca tocar abonos si era una venta al contado)
    let abonoEliminado = null;
    if (!esTxVentaContado) {
        const listaAbonos = Array.isArray(AppState.abonos) ? AppState.abonos : (window.abonos || []);
        const idxAbono = listaAbonos.findIndex(a => 
            a.transaccionId === id || 
            (a.referencia && tx.referencia && String(a.referencia).trim() === String(tx.referencia).trim() && String(a.clienteId) === String(tx.clienteId))
        );
        if (idxAbono !== -1) {
            abonoEliminado = listaAbonos[idxAbono];
            listaAbonos.splice(idxAbono, 1);
            if (Array.isArray(window.abonos) && window.abonos !== listaAbonos) {
                const idxW = window.abonos.findIndex(a => a.id === abonoEliminado.id);
                if (idxW !== -1) window.abonos.splice(idxW, 1);
            }
            if (Array.isArray(AppState.abonos) && AppState.abonos !== listaAbonos) {
                const idxA = AppState.abonos.findIndex(a => a.id === abonoEliminado.id);
                if (idxA !== -1) AppState.abonos.splice(idxA, 1);
            }
        }
    }

    // 3. Eliminar de pagosPorVerificar
    if (Array.isArray(AppState.pagosPorVerificar)) {
        AppState.pagosPorVerificar = AppState.pagosPorVerificar.filter(p => 
            p.transaccionId !== id && p.id !== id && (!abonoEliminado || p.abonoId !== abonoEliminado.id)
        );
    }

    // 4. Eliminar notificaciones asociadas
    if (Array.isArray(AppState.notificaciones)) {
        AppState.notificaciones = AppState.notificaciones.filter(n => 
            n.transaccionId !== id && 
            n.referenciaId !== id && 
            (!abonoEliminado || (n.referenciaId !== abonoEliminado.id && n.pagoId !== abonoEliminado.id))
        );
    }

    // 5. Persistir localmente
    if (window.InventoryApp?.Persistence?.guardar) {
        window.InventoryApp.Persistence.guardar(true);
    }

    // 6. Eliminar en Firestore Cloud
    if (window.InventoryApp?.Firebase) {
        if (typeof window.InventoryApp.Firebase.eliminarTransaccion === 'function') {
            window.InventoryApp.Firebase.eliminarTransaccion(id).catch(err => {
                console.warn('[Firebase] Error eliminando transacción:', err);
            });
        }
        if (abonoEliminado && typeof window.InventoryApp.Firebase.eliminarAbono === 'function') {
            window.InventoryApp.Firebase.eliminarAbono(abonoEliminado.id).catch(err => {
                console.warn('[Firebase] Error eliminando abono asociado:', err);
            });
        }
        if (typeof window.InventoryApp.Firebase.registrarAuditoria === 'function') {
            window.InventoryApp.Firebase.registrarAuditoria({
                accion: 'ELIMINAR_TRANSACCION',
                modulo: 'TRANSACCIONES',
                detalle: `Se eliminó del historial la transacción Ref: ${tx.referencia || tx.id} (${tx.estado}) Monto: Bs. ${tx.montoVES} ($${tx.montoUSD})`,
                clienteId: tx.clienteId,
                fecha: new Date().toISOString()
            }).catch(() => {});
        }
    }

    // 7. Refrescar vistas
    renderizarTransacciones();
    if (typeof renderizarClientes === 'function') renderizarClientes();
    if (typeof renderizarAbonosPendientesReportados === 'function') renderizarAbonosPendientesReportados();
    if (typeof renderizarNotificaciones === 'function') renderizarNotificaciones();
    if (typeof actualizarBadgesNotificaciones === 'function') actualizarBadgesNotificaciones();
    if (typeof renderizarEstadoCuentaCliente === 'function') renderizarEstadoCuentaCliente();
    if (typeof verDetalleCliente === 'function' && tx.clienteId) {
        const modalDet = document.getElementById('modal-cliente-detalle');
        if (modalDet && modalDet.classList.contains('active')) {
            verDetalleCliente(tx.clienteId);
        }
    }

    if (window.InventoryApp?.Modal?.toast) {
        window.InventoryApp.Modal.toast('Transacción eliminada del historial con éxito.', 'success');
    }
}

function abrirModalVaciarHistorialTransacciones() {
    const modal = document.getElementById('modal-vaciar-historial-tx');
    if (!modal) return;

    const listadoTx = Array.isArray(transacciones) ? transacciones : (AppState.transacciones || []);
    const countRechazadas = listadoTx.filter(t => t.estado === 'Fallido' || t.estado === 'Rechazado').length;
    const countPendientes = listadoTx.filter(t => t.estado === 'Confirmando').length;
    const countTodos = listadoTx.length;

    const bRechazadas = document.getElementById('badge-count-rechazadas');
    if (bRechazadas) bRechazadas.textContent = `${countRechazadas}`;

    const bPendientes = document.getElementById('badge-count-pendientes');
    if (bPendientes) bPendientes.textContent = `${countPendientes}`;

    const bTodos = document.getElementById('badge-count-todos');
    if (bTodos) bTodos.textContent = `${countTodos}`;

    const radioRechazadas = document.querySelector('input[name="criterio-vaciar-tx"][value="rechazadas"]');
    if (radioRechazadas) radioRechazadas.checked = true;

    modal.classList.add('active');
}

function cerrarModalVaciarHistorialTransacciones() {
    const modal = document.getElementById('modal-vaciar-historial-tx');
    if (modal) modal.classList.remove('active');
}

async function ejecutarVaciarHistorialTransacciones() {
    const radioSeleccionado = document.querySelector('input[name="criterio-vaciar-tx"]:checked');
    const criterio = radioSeleccionado ? radioSeleccionado.value : 'rechazadas';

    const listadoTx = Array.isArray(transacciones) ? transacciones : (AppState.transacciones || []);
    let aEliminar = [];

    if (criterio === 'rechazadas') {
        aEliminar = listadoTx.filter(t => t.estado === 'Fallido' || t.estado === 'Rechazado');
    } else if (criterio === 'pendientes') {
        aEliminar = listadoTx.filter(t => t.estado === 'Confirmando');
    } else if (criterio === 'todos') {
        aEliminar = [...listadoTx];
    }

    if (!aEliminar.length) {
        alert('No hay transacciones registradas que coincidan con la opción seleccionada.');
        cerrarModalVaciarHistorialTransacciones();
        return;
    }

    const contieneConciliadas = aEliminar.some(t => t.estado === 'Pago agregado');
    let textoAdvertencia = `¿Confirmas eliminar <b>${aEliminar.length}</b> transacción(es) del historial?`;
    if (contieneConciliadas) {
        textoAdvertencia = `<b>¡Advertencia importante!</b> Se eliminarán <b>${aEliminar.length} registros</b>, incluyendo pagos conciliados.<br><br>Esto removerá sus abonos contables asociados y recalculará las deudas de los clientes correspondientes.<br><br>¿Estás completamente seguro de continuar?`;
    }

    const confirmado = await (window.InventoryApp?.Modal?.confirm
        ? window.InventoryApp.Modal.confirm(
            'Confirmar Eliminación de Historial',
            textoAdvertencia,
            { confirmText: 'Sí, Eliminar Registros', isDanger: true }
        )
        : confirm(`¿Confirmas eliminar ${aEliminar.length} transacción(es) del historial?`));

    if (!confirmado) return;

    cerrarModalVaciarHistorialTransacciones();

    const idsAEliminar = new Set(aEliminar.map(t => t.id));
    const abonosAEliminarIds = new Set();

    // Eliminar de transacciones y AppState.transacciones
    if (Array.isArray(transacciones)) {
        for (let i = transacciones.length - 1; i >= 0; i--) {
            if (idsAEliminar.has(transacciones[i].id)) {
                transacciones.splice(i, 1);
            }
        }
    }
    if (Array.isArray(AppState.transacciones)) {
        for (let i = AppState.transacciones.length - 1; i >= 0; i--) {
            if (idsAEliminar.has(AppState.transacciones[i].id)) {
                AppState.transacciones.splice(i, 1);
            }
        }
    }

    // Eliminar abonos asociados
    if (Array.isArray(AppState.abonos)) {
        for (let i = AppState.abonos.length - 1; i >= 0; i--) {
            const ab = AppState.abonos[i];
            if (idsAEliminar.has(ab.transaccionId)) {
                abonosAEliminarIds.add(ab.id);
                AppState.abonos.splice(i, 1);
            }
        }
    }
    if (Array.isArray(window.abonos)) {
        for (let i = window.abonos.length - 1; i >= 0; i--) {
            const ab = window.abonos[i];
            if (idsAEliminar.has(ab.transaccionId)) {
                abonosAEliminarIds.add(ab.id);
                window.abonos.splice(i, 1);
            }
        }
    }

    // Limpiar pagos por verificar y notificaciones
    if (Array.isArray(AppState.pagosPorVerificar)) {
        AppState.pagosPorVerificar = AppState.pagosPorVerificar.filter(p => 
            !idsAEliminar.has(p.transaccionId) && !idsAEliminar.has(p.id) && !abonosAEliminarIds.has(p.abonoId)
        );
    }
    if (Array.isArray(AppState.notificaciones)) {
        AppState.notificaciones = AppState.notificaciones.filter(n => 
            !idsAEliminar.has(n.transaccionId) && !idsAEliminar.has(n.referenciaId) && !abonosAEliminarIds.has(n.referenciaId) && !abonosAEliminarIds.has(n.pagoId)
        );
    }

    // Guardar persistencia local
    if (window.InventoryApp?.Persistence?.guardar) {
        window.InventoryApp.Persistence.guardar(true);
    }

    // Sincronizar eliminaciones en Firestore
    if (window.InventoryApp?.Firebase) {
        if (typeof window.InventoryApp.Firebase.eliminarTransaccionesLote === 'function') {
            window.InventoryApp.Firebase.eliminarTransaccionesLote(Array.from(idsAEliminar), Array.from(abonosAEliminarIds)).catch(err => {
                console.warn('[Firebase] Error en lote eliminando transacciones:', err);
            });
        } else {
            idsAEliminar.forEach(id => {
                if (typeof window.InventoryApp.Firebase.eliminarTransaccion === 'function') {
                    window.InventoryApp.Firebase.eliminarTransaccion(id).catch(() => {});
                }
            });
            abonosAEliminarIds.forEach(abId => {
                if (typeof window.InventoryApp.Firebase.eliminarAbono === 'function') {
                    window.InventoryApp.Firebase.eliminarAbono(abId).catch(() => {});
                }
            });
        }

        if (typeof window.InventoryApp.Firebase.registrarAuditoria === 'function') {
            window.InventoryApp.Firebase.registrarAuditoria({
                accion: 'VACIAR_HISTORIAL_TRANSACCIONES',
                modulo: 'TRANSACCIONES',
                detalle: `Se eliminaron ${aEliminar.length} transacciones con criterio "${criterio}".`,
                fecha: new Date().toISOString()
            }).catch(() => {});
        }
    }

    // Refrescar vistas
    renderizarTransacciones();
    if (typeof renderizarClientes === 'function') renderizarClientes();
    if (typeof renderizarAbonosPendientesReportados === 'function') renderizarAbonosPendientesReportados();
    if (typeof renderizarNotificaciones === 'function') renderizarNotificaciones();
    if (typeof actualizarBadgesNotificaciones === 'function') actualizarBadgesNotificaciones();
    if (typeof renderizarEstadoCuentaCliente === 'function') renderizarEstadoCuentaCliente();

    if (window.InventoryApp?.Modal?.toast) {
        window.InventoryApp.Modal.toast(`Se eliminaron ${aEliminar.length} transacciones del historial exitosamente.`, 'success');
    }
}

function guardarAbono(e) {
    e.preventDefault();
    const metodo = document.getElementById('abono-metodo')?.value || 'Efectivo USD';
    const montoIngresado = parseFloat(document.getElementById('abono-monto')?.value) || 0;
    const esTransaccion = metodo === 'Transferencia VES' || metodo === 'Pago Móvil VES';
    const clienteId = clienteSeleccionadoId;

    if (!clienteId) {
        alert('No se ha seleccionado ningún cliente.');
        return;
    }

    if (!Number.isFinite(montoIngresado) || montoIngresado <= 0) {
        alert('Por favor ingresa un monto válido mayor a 0.');
        return;
    }

    let referencia = 'Efectivo';
    if (esTransaccion) {
        referencia = referenciaNormalizada(document.getElementById('abono-referencia')?.value);
        if (!referencia) {
            alert('Por favor ingresa el número de referencia bancaria o pago móvil.');
            document.getElementById('abono-referencia')?.focus();
            return;
        }
        if (referenciaYaRegistrada(referencia, null, true)) {
            alert(`La referencia "${referencia}" ya está conciliada en otra transacción.`);
            return;
        }
    }

    let montoUSD = 0;
    let montoVES = 0;
    if (metodo === 'Efectivo USD') {
        montoUSD = Number(montoIngresado.toFixed(2));
        montoVES = tasaActiva > 0 ? Number((montoIngresado * tasaActiva).toFixed(2)) : 0;
    } else {
        montoVES = Number(montoIngresado.toFixed(2));
        montoUSD = calcularMontoUSDDesdeBs(montoVES);
    }

    const clienteObj = (clientes || []).find(c => c.id === clienteId);
    const fechaAhora = (typeof fechaHoraActual === 'function') ? fechaHoraActual() : ((typeof obtenerFechaHoraLocal === 'function') ? obtenerFechaHoraLocal() : new Date().toLocaleDateString('en-CA') + ' ' + new Date().toTimeString().slice(0, 5));
    const tipoTx = metodo === 'Pago Móvil VES' ? 'Pago Móvil' : (metodo === 'Transferencia VES' ? 'Transferencia Bancaria' : metodo);

    // Crear la transacción como "Confirmando" (PENDIENTE de aprobación)
    const tx = {
        id: generarIdTransaccion(),
        clienteId,
        tipo: tipoTx,
        referencia,
        montoVES,
        montoUSD,
        tasaMomento: tasaActiva,
        fecha: fechaAhora,
        fechaVerificacion: null,
        estado: 'Confirmando',
        verificando: false,
        observacion: 'Abono registrado desde Ficha 360°. Pendiente de confirmación.'
    };
    transacciones.push(tx);

    // Crear el abono como "PENDIENTE_CONFIRMACION" (NO descuenta deuda hasta ser aprobado)
    const esDivisaAbono = metodo === 'Efectivo USD';
    const nuevoAbono = {
        id: 'A' + ((AppState.abonos || []).length + 1) + '_' + Date.now().toString().slice(-4),
        transaccionId: tx.id,
        clienteId,
        clienteNombre: clienteObj?.nombre || 'Cliente',
        clienteCedula: clienteObj?.cedula || clienteId,
        usuarioId: clienteObj?.usuarioId || '',
        codigoOficial: clienteObj?.codigoOficial || '',
        fecha: fechaAhora,
        montoUSD,
        montoVES,
        esDivisasUSD: esDivisaAbono,
        monedaOriginal: esDivisaAbono ? 'USD' : 'VES',
        formaPago: tipoTx,
        metodo: tipoTx,
        referencia,
        tasaMomento: tasaActiva,
        estado: 'PENDIENTE_CONFIRMACION'
    };
    if (!AppState.abonos) AppState.abonos = [];
    AppState.abonos.push(nuevoAbono);

    // Persistir localmente
    if (window.InventoryApp?.Persistence?.guardar) {
        window.InventoryApp.Persistence.guardar(true);
    }

    // Sincronizar con Firestore como pendiente de verificación
    if (window.InventoryApp?.Firebase) {
        if (typeof window.InventoryApp.Firebase.guardarAbono === 'function') {
            window.InventoryApp.Firebase.guardarAbono(nuevoAbono).catch(() => {});
        }
        if (typeof window.InventoryApp.Firebase.guardarTransaccion === 'function') {
            window.InventoryApp.Firebase.guardarTransaccion(tx).catch(() => {});
        }
        if (typeof window.InventoryApp.Firebase.guardarPagoPorVerificar === 'function') {
            window.InventoryApp.Firebase.guardarPagoPorVerificar({
                id: nuevoAbono.id,
                abonoId: nuevoAbono.id,
                transaccionId: tx.id,
                clienteId,
                clienteNombre: clienteObj?.nombre || 'Cliente',
                clienteCedula: clienteObj?.cedula || clienteId,
                montoUSD,
                totalUSD: montoUSD,
                montoVES,
                totalVES: montoVES,
                metodoPago: tipoTx,
                tipoPago: tipoTx,
                tipo: tipoTx,
                referencia,
                fecha: fechaAhora,
                fechaISO: new Date().toISOString(),
                estado: 'PENDIENTE_VERIFICACION',
                tipoRegistro: esTransaccion ? 'ABONO_DIRECTO_DIGITAL' : 'ABONO_EFECTIVO',
                origen: 'Ficha 360° Cliente'
            }).catch(() => {});
        }
    }

    const inputMonto = document.getElementById('abono-monto');
    if (inputMonto) inputMonto.value = '';
    const inputRef = document.getElementById('abono-referencia');
    if (inputRef) inputRef.value = '';

    cerrarModalAbono();
    renderizarTransacciones();
    if (typeof renderizarAbonosPendientesReportados === 'function') renderizarAbonosPendientesReportados();
    if (typeof actualizarBadgesAbonos === 'function') actualizarBadgesAbonos();
    if (typeof renderizarClientes === 'function') renderizarClientes();
    if (typeof actualizarSelectClientes === 'function') actualizarSelectClientes();
    if (typeof renderizarCustomClientePickersPOS === 'function') renderizarCustomClientePickersPOS('both');
    if (typeof actualizarCustomClienteTriggerDisplay === 'function') actualizarCustomClienteTriggerDisplay();
    if (typeof verDetalleCliente === 'function') verDetalleCliente(clienteId);
    if (typeof renderizarHistorialVentasAdmin === 'function') renderizarHistorialVentasAdmin();
    if (typeof actualizarBadgeVentasHoy === 'function') actualizarBadgeVentasHoy();

    // Registrar en Centro de Notificaciones con botones de Aceptar / Rechazar
    const nomCliente = clienteObj?.nombre || clienteId;
    const esDivisa = metodo === 'Efectivo USD';
    const bsFmt = Number(montoVES || 0).toLocaleString('es-VE', { minimumFractionDigits: 2 });
    const usdFmt = Number(montoUSD || 0).toFixed(2);
    const refStr = referencia && referencia !== 'Efectivo' ? ` - Ref: ${referencia}` : '';
    const msgNotif = esDivisa
        ? `${nomCliente} registró un pago en divisas de $${usdFmt} USD (${tipoTx}${refStr}). Pendiente de confirmación.`
        : `${nomCliente} registró un pago de Bs. ${bsFmt} ($${usdFmt} USD) (${tipoTx}${refStr}). Pendiente de confirmación.`;

    if (typeof window.registrarNotificacion === 'function') {
        window.registrarNotificacion({
            tipo: 'pago',
            subTipo: 'pago_pendiente',
            titulo: 'Transacción por Aprobar',
            mensaje: msgNotif,
            clienteId: clienteId,
            clienteNombre: nomCliente,
            montoUSD: Number(montoUSD),
            montoVES: Number(montoVES),
            esDivisasUSD: esDivisa,
            referenciaId: nuevoAbono.id,
            pagoId: nuevoAbono.id,
            transaccionId: tx.id,
            estadoPago: 'PENDIENTE_VERIFICACION',
            paraAdmin: true,
            paraCliente: false,
            destino: {
                tab: 'transacciones',
                subAccion: 'verPago',
                idRef: nuevoAbono.id,
                clienteId: clienteId
            }
        });
    }

    if (typeof renderizarNotificaciones === 'function') renderizarNotificaciones();
    if (typeof actualizarBadgesNotificaciones === 'function') actualizarBadgesNotificaciones();

    const abonoIdSeguro = String(nuevoAbono.id || '').replace(/'/g, '');
    const msg = `Transacción registrada por $${montoUSD.toFixed(2)}${montoVES > 0 ? ' (Bs. ' + montoVES.toFixed(2) + ')' : ''}. Llegó la notificación para que sea aprobada o rechazada.`;
    if (window.InventoryApp?.Modal?.toast) {
        window.InventoryApp.Modal.toast(
            `<div style="display:flex; flex-direction:column; gap:6px;">
                <span>${msg}</span>
                <div>
                    <button type="button" onclick="abrirReciboAbono('${abonoIdSeguro}')" style="background:#059669; color:#ffffff; border:none; border-radius:7px; padding:5px 11px; font-size:0.78rem; font-weight:800; cursor:pointer; display:inline-flex; align-items:center; gap:5px;">
                        <i class="fas fa-receipt"></i> Ver / Enviar Recibo
                    </button>
                </div>
            </div>`,
            'info',
            9000
        );
    } else {
        alert(msg);
    }
}

/**
 * Localizador universal de cliente para conciliación de pagos/abonos
 */
function encontrarClienteParaPago(entidad) {
    if (!entidad) return null;
    const lista = Array.isArray(AppState.clientes) ? AppState.clientes : (Array.isArray(window.clientes) ? window.clientes : []);
    const claves = new Set();
    [entidad.clienteId, entidad.clienteCedula, entidad.usuarioId, entidad.codigoOficial].forEach(val => {
        if (!val) return;
        const up = String(val).trim().toUpperCase();
        if (!up) return;
        claves.add(up);
        const cleanNum = up.replace(/^[VEJGP]-?/i, '').trim();
        if (/^\d{5,}$/.test(cleanNum)) {
            claves.add(cleanNum);
            claves.add('V-' + cleanNum);
        }
    });
    const nomBusq = String(entidad.clienteNombre || entidad.nombreCliente || '').trim().toUpperCase();

    return lista.find(c => {
        if (!c) return false;
        const cKeys = [c.id, c.cedula, c.usuarioId, c.codigoOficial, ...(Array.isArray(c.codigosAnteriores) ? c.codigosAnteriores : [])]
            .filter(Boolean)
            .map(v => String(v).trim().toUpperCase());
        for (const ck of cKeys) {
            if (claves.has(ck)) return true;
            const cn = ck.replace(/^[VEJGP]-?/i, '').trim();
            if (/^\d{5,}$/.test(cn) && claves.has(cn)) return true;
        }
        if (nomBusq && c.nombre) {
            const cNom = String(c.nombre).trim().toUpperCase();
            if (cNom === nomBusq) return true;
        }
        return false;
    }) || null;
}

/**
 * MÓDULO 4: Consenso y Aprobación Atómica de Abonos Reportados por Clientes
 */
async function aprobarAbonoReportadoAdmin(abonoId) {
    const abono = (AppState.abonos || []).find(a => a.id === abonoId || a.transaccionId === abonoId);
    if (!abono) return false;

    const { esDivisa: esDivisaAbn, montoUSD: usdFmtVal, montoVES: vesFmtVal } = typeof sanitizarAbonoMonedas === 'function'
        ? sanitizarAbonoMonedas(abono, tasaActiva)
        : { esDivisa: String(abono.formaPago || abono.metodo || '').includes('USD'), montoUSD: Number(abono.montoUSD || 0), montoVES: Number(abono.montoVES || 0) };

    const bsStr = vesFmtVal.toLocaleString('es-VE', { minimumFractionDigits: 2 });
    const usdStr = usdFmtVal.toFixed(2);
    const montoDisplay = esDivisaAbn ? `$${usdStr} USD` : `Bs. ${bsStr}`;

    const confirmado = await (window.InventoryApp.Modal?.confirm 
        ? window.InventoryApp.Modal.confirm(
            'Aprobar Abono de Cliente',
            `¿Deseas validar el abono de <b>${montoDisplay}</b> (Ref: <code>${abono.referencia || 'N/A'}</code>) del cliente <b>${abono.clienteNombre || abono.clienteId}</b>?<br><br>Esto descontará la deuda, liberará sus puntos acumulables y actualizará su fecha de solvencia.`,
            { confirmText: 'Sí, Validar Abono', cancelText: 'Cancelar' }
        )
        : confirm(`¿Validar abono de ${montoDisplay} para ${abono.clienteNombre}?`));

    if (!confirmado) return false;

    const yaAprobadoPrevio = ['pago agregado', 'confirmado', 'aprobado', 'pagado'].includes(String(abono.estado || '').trim().toLowerCase());

    // 1. Marcar abono como confirmado con fecha local consistente y metadatos de moneda íntegros
    abono.estado = 'Pago agregado';
    abono.fechaAprobacion = (typeof fechaHoraActual === 'function')
        ? fechaHoraActual()
        : ((typeof obtenerFechaHoraLocal === 'function')
            ? obtenerFechaHoraLocal()
            : new Date().toLocaleDateString('en-CA') + ' ' + new Date().toTimeString().slice(0, 5));
    abono.montoUSD = usdFmtVal;
    abono.montoVES = vesFmtVal;
    abono.esDivisasUSD = esDivisaAbn;
    abono.monedaOriginal = abono.monedaOriginal || (esDivisaAbn ? 'USD' : 'VES');
    if (!abono.tasaMomento && tasaActiva > 0) abono.tasaMomento = tasaActiva;

    // 2. Localizar cliente de forma universal, enlazar todas sus claves y recalcular deuda real
    const cliente = encontrarClienteParaPago(abono);
    if (cliente) {
        abono.clienteId = cliente.id || abono.clienteId;
        if (!abono.clienteCedula && cliente.cedula) abono.clienteCedula = cliente.cedula;
        if (!abono.clienteNombre && cliente.nombre) abono.clienteNombre = cliente.nombre;
        if (cliente.usuarioId && !abono.usuarioId) abono.usuarioId = cliente.usuarioId;
        if (cliente.codigoOficial && !abono.codigoOficial) abono.codigoOficial = cliente.codigoOficial;

        cliente.ultimoAbonoFecha = new Date().toISOString();
        if (typeof calcularEstadoFinancieroCliente === 'function') {
            const nuevoEst = calcularEstadoFinancieroCliente(cliente.id || cliente);
            if (nuevoEst && typeof nuevoEst.saldoDeudaUSD === 'number') {
                cliente.deudaUSD = nuevoEst.saldoDeudaUSD;
            }
        } else {
            cliente.deudaUSD = Number(Math.max(0, Number(cliente.deudaUSD || 0) - usdFmtVal).toFixed(2));
        }
    }

    // 3. Liberar y acreditar puntos de lealtad (solo la primera vez que se aprueba)
    if (!yaAprobadoPrevio && typeof otorgarPuntosPorCompra === 'function' && Number(abono.montoUSD || 0) > 0) {
        otorgarPuntosPorCompra(cliente?.id || abono.clienteId, Number(abono.montoUSD), 'Abono Conciliado por Admin');
    }

    // 4. Persistir localmente
    if (window.InventoryApp.Persistence?.guardar) {
        window.InventoryApp.Persistence.guardar(true);
    }

    // 5. Sincronizar en Firebase Firestore (esperando escritura real y forzando guardado del cliente)
    if (window.InventoryApp?.Firebase?.guardarAbono) {
        await window.InventoryApp.Firebase.guardarAbono(abono).catch(err => {
            console.warn('[Firebase] Fallo al sincronizar abono aprobado:', err);
        });
    }
    if (cliente && window.InventoryApp?.Firebase?.guardarCliente) {
        await window.InventoryApp.Firebase.guardarCliente(cliente, { force: true }).catch(err => {
            console.warn('[Firebase] Fallo al sincronizar cliente tras abono aprobado:', err);
        });
    }

    // Actualizar estado en PagosPorVerificar (local + Firestore)
    if (Array.isArray(AppState.pagosPorVerificar)) {
        AppState.pagosPorVerificar.forEach(p => {
            if (!p) return;
            if (p.id === abono.id || p.abonoId === abono.id || (abono.transaccionId && (p.id === abono.transaccionId || p.transaccionId === abono.transaccionId))) {
                p.estado = 'APROBADO';
                p.fechaAprobacion = abono.fechaAprobacion;
            }
        });
    }
    if (window.InventoryApp?.Firebase?.actualizarEstadoPagoPorVerificar) {
        window.InventoryApp.Firebase.actualizarEstadoPagoPorVerificar(abono.id, 'APROBADO').catch(() => {});
        if (abono.transaccionId) {
            window.InventoryApp.Firebase.actualizarEstadoPagoPorVerificar(abono.transaccionId, 'APROBADO').catch(() => {});
        }
    }

    // Actualizar transacción asociada si existe
    if (abono.transaccionId) {
        const txList = Array.isArray(AppState.transacciones) ? AppState.transacciones : (window.transacciones || []);
        const tx = txList.find(t => t.id === abono.transaccionId);
        if (tx) {
            tx.estado = 'Pago agregado';
            tx.verificando = false;
            tx.fechaVerificacion = abono.fechaAprobacion;
            if (window.InventoryApp?.Firebase?.guardarTransaccion) {
                window.InventoryApp.Firebase.guardarTransaccion(tx).catch(() => {});
            }
        }
    }

    // Actualizar estado en las notificaciones del Admin
    if (Array.isArray(AppState.notificaciones)) {
        AppState.notificaciones.forEach(n => {
            if (n.referenciaId === abono.id || n.pagoId === abono.id || (abono.transaccionId && (n.transaccionId === abono.transaccionId || n.referenciaId === abono.transaccionId))) {
                n.estadoPago = 'APROBADO';
                n.leida = true;
                n.titulo = 'Transacción Aprobada';
            }
        });
    }

    // Registrar notificación dirigida exclusivamente al Cliente informando que el admin aprobó su transacción
    const montoMsg = montoDisplay;
    const refStr = abono.referencia ? ` (Ref: ${abono.referencia})` : '';

    if (typeof window.registrarNotificacion === 'function') {
        window.registrarNotificacion({
            id: 'notif_aprob_abn_' + abono.id,
            tipo: 'aprobacion',
            subTipo: 'aprobacion_admin',
            titulo: 'Transacción Aprobada',
            mensaje: `El Administrador aprobó tu abono de ${montoMsg}${refStr}. Tu deuda fue rebajada con éxito.`,
            clienteId: cliente?.id || abono.clienteId,
            clienteNombre: cliente?.nombre || abono.clienteNombre,
            montoUSD: usdFmtVal,
            montoVES: vesFmtVal,
            referenciaId: abono.id,
            paraCliente: true,
            paraAdmin: false,
            destino: {
                tab: 'cliente-cuenta',
                subAccion: 'verAbono',
                idRef: abono.id
            }
        });
    }

    // 6. Refrescar vistas
    if (typeof renderizarClientes === 'function') renderizarClientes();
    if (typeof actualizarSelectClientes === 'function') actualizarSelectClientes();
    if (typeof renderizarCustomClientePickersPOS === 'function') renderizarCustomClientePickersPOS('both');
    if (typeof actualizarCustomClienteTriggerDisplay === 'function') actualizarCustomClienteTriggerDisplay();
    if (typeof renderizarTransacciones === 'function') renderizarTransacciones();
    if (typeof renderizarAbonosPendientesReportados === 'function') renderizarAbonosPendientesReportados();
    if (typeof renderizarEstadoCuentaCliente === 'function') renderizarEstadoCuentaCliente();
    if (typeof renderizarHistorialVentasAdmin === 'function') renderizarHistorialVentasAdmin();
    if (typeof actualizarBadgeVentasHoy === 'function') actualizarBadgeVentasHoy();
    if (typeof renderizarNotificaciones === 'function') renderizarNotificaciones();
    if (typeof actualizarBadgesNotificaciones === 'function') actualizarBadgesNotificaciones();
    if (typeof verDetalleCliente === 'function' && (cliente?.id || abono.clienteId)) {
        const modalDet = document.getElementById('modal-cliente-detalle');
        if (modalDet && modalDet.classList.contains('active')) {
            verDetalleCliente(cliente?.id || abono.clienteId);
        }
    }

    if (window.InventoryApp.Modal?.toast) {
        const abonoIdSeguro = String(abono.id || '').replace(/'/g, '');
        window.InventoryApp.Modal.toast(
            `<div style="display:flex; flex-direction:column; gap:6px;">
                <span>✅ Abono de ${montoMsg} aprobado y conciliado exitosamente.</span>
                <div>
                    <button type="button" onclick="abrirReciboAbono('${abonoIdSeguro}')" style="background:#059669; color:#ffffff; border:none; border-radius:7px; padding:5px 11px; font-size:0.78rem; font-weight:800; cursor:pointer; display:inline-flex; align-items:center; gap:5px;">
                        <i class="fas fa-receipt"></i> Ver / Enviar Recibo
                    </button>
                </div>
            </div>`,
            'success',
            9000
        );
    }
    return true;
}

/**
 * Rechaza un reporte de abono incorrecto o no verificado
 */
async function rechazarAbonoReportadoAdmin(abonoId) {
    const abono = (AppState.abonos || []).find(a => a.id === abonoId);
    if (!abono) return;

    const { esDivisa: esDivisaAbn, montoUSD: usdFmtVal, montoVES: vesFmtVal } = typeof sanitizarAbonoMonedas === 'function'
        ? sanitizarAbonoMonedas(abono, tasaActiva)
        : { esDivisa: String(abono.formaPago || abono.metodo || '').includes('USD'), montoUSD: Number(abono.montoUSD || 0), montoVES: Number(abono.montoVES || 0) };

    const bsStr = vesFmtVal.toLocaleString('es-VE', { minimumFractionDigits: 2 });
    const usdStr = usdFmtVal.toFixed(2);
    const montoDisplay = esDivisaAbn ? `$${usdStr} USD` : `Bs. ${bsStr}`;

    const confirmado = await (window.InventoryApp.Modal?.confirm 
        ? window.InventoryApp.Modal.confirm(
            'Rechazar Reporte de Abono',
            `¿Estás seguro de rechazar el reporte de abono #${abono.id} por <b>${montoDisplay}</b>?`,
            { confirmText: 'Rechazar Pago', isDanger: true }
        )
        : confirm(`¿Rechazar abono #${abono.id} por ${montoDisplay}?`));

    if (!confirmado) return;

    abono.estado = 'RECHAZADO';
    abono.fechaRechazo = (typeof fechaHoraActual === 'function') ? fechaHoraActual() : ((typeof obtenerFechaHoraLocal === 'function') ? obtenerFechaHoraLocal() : new Date().toLocaleDateString('en-CA') + ' ' + new Date().toTimeString().slice(0, 5));

    // Actualizar transacción asociada si existe
    if (abono.transaccionId) {
        const txList = Array.isArray(AppState.transacciones) ? AppState.transacciones : (window.transacciones || []);
        const tx = txList.find(t => t.id === abono.transaccionId);
        if (tx) {
            tx.estado = 'Rechazado';
            tx.verificando = false;
            if (window.InventoryApp?.Firebase?.guardarTransaccion) {
                window.InventoryApp.Firebase.guardarTransaccion(tx).catch(() => {});
            }
        }
    }

    // Actualizar estado en las notificaciones del Admin
    if (Array.isArray(AppState.notificaciones)) {
        AppState.notificaciones.forEach(n => {
            if (n.referenciaId === abono.id || n.pagoId === abono.id || (abono.transaccionId && (n.transaccionId === abono.transaccionId || n.referenciaId === abono.transaccionId))) {
                n.estadoPago = 'RECHAZADO';
                n.leida = true;
                n.titulo = 'Transacción Rechazada';
            }
        });
    }

    if (window.InventoryApp.Persistence?.guardar) {
        window.InventoryApp.Persistence.guardar(true);
    }

    if (window.InventoryApp?.Firebase?.guardarAbono) {
        window.InventoryApp.Firebase.guardarAbono(abono).catch(err => {
            console.warn('[Firebase] Fallo al sincronizar abono rechazado:', err);
        });
    }

    // Actualizar estado en PagosPorVerificar de Firestore
    if (window.InventoryApp?.Firebase?.actualizarEstadoPagoPorVerificar) {
        window.InventoryApp.Firebase.actualizarEstadoPagoPorVerificar(abono.id, 'RECHAZADO', 'Rechazado por administrador').catch(() => {});
        if (abono.transaccionId) {
            window.InventoryApp.Firebase.actualizarEstadoPagoPorVerificar(abono.transaccionId, 'RECHAZADO', 'Rechazado por administrador').catch(() => {});
        }
    }

    if (typeof renderizarAbonosPendientesReportados === 'function') renderizarAbonosPendientesReportados();
    if (typeof renderizarEstadoCuentaCliente === 'function') renderizarEstadoCuentaCliente();
    if (typeof renderizarNotificaciones === 'function') renderizarNotificaciones();
    if (typeof actualizarBadgesNotificaciones === 'function') actualizarBadgesNotificaciones();
    if (typeof verDetalleCliente === 'function' && abono.clienteId) {
        const modalDet = document.getElementById('modal-cliente-detalle');
        if (modalDet && modalDet.classList.contains('active')) {
            verDetalleCliente(abono.clienteId);
        }
    }

    if (window.InventoryApp.Modal?.toast) {
        window.InventoryApp.Modal.toast(`Reporte de abono #${abono.id} marcado como rechazado.`, 'warning');
    }
}

/**
 * Obtiene la lista unificada y deduplicada de pagos y abonos pendientes por verificar.
 * Las transacciones a crédito se excluyen automáticamente ya que no requieren aprobación.
 */
function obtenerPagosPendientesUnificados() {
    const unificados = [];
    const idsProcesados = new Set();
    const refsProcesadas = new Set();

    const esCredito = (item) => {
        if (!item) return false;
        if (item.esCredito === true) return true;
        const metodo = String(item.metodoPago || item.tipoPago || item.metodo || item.formaPago || item.tipo || '').toLowerCase();
        return metodo.includes('crédito') || metodo.includes('credito');
    };

    // 1. Recorrer Abonos reportados
    const abonos = Array.isArray(AppState.abonos) ? AppState.abonos : [];
    abonos.forEach(a => {
        const estado = a.estado || 'PENDIENTE_CONFIRMACION';
        const esPendiente = estado === 'PENDIENTE_CONFIRMACION' || estado === 'PENDIENTE' || estado === 'POR_VERIFICAR';
        if (esPendiente && !esCredito(a)) {
            const idNorm = String(a.id || '').trim();
            const refNorm = String(a.referencia || '').trim().toLowerCase();
            if (idNorm && !idsProcesados.has(idNorm)) {
                idsProcesados.add(idNorm);
                if (refNorm && refNorm !== 'sin ref' && refNorm !== 'n/a') {
                    refsProcesadas.add(refNorm);
                }

                const metodoStr = a.formaPago || a.metodo || 'Abono';
                const tasaVal = Number(a.tasaMomento || AppState.tasaActiva || AppState.tasaUSD_BCV || 0);
                const { esDivisa: esDivisaUSD, montoUSD: usd, montoVES: ves } = typeof sanitizarAbonoMonedas === 'function'
                    ? sanitizarAbonoMonedas(a, tasaVal)
                    : { esDivisa: String(metodoStr).includes('USD'), montoUSD: Number(a.montoUSD || 0), montoVES: Number(a.montoVES || 0) };

                unificados.push({
                    id: a.id,
                    abonoId: a.id,
                    ventaId: a.ventaId || null,
                    origen: 'abono',
                    fecha: a.fecha || '',
                    clienteId: a.clienteId,
                    clienteNombre: a.clienteNombre || a.clienteId,
                    metodo: metodoStr,
                    referencia: a.referencia || 'Sin Ref',
                    nota: a.nota || a.comentario || '',
                    montoUSD: usd,
                    montoVES: ves,
                    esDivisaUSD
                });
            }
        }
    });

    // 2. Recorrer PagosPorVerificar de Firestore
    const pagosVerif = Array.isArray(AppState.pagosPorVerificar) ? AppState.pagosPorVerificar : [];
    pagosVerif.forEach(p => {
        const estado = p.estado || 'PENDIENTE_VERIFICACION';
        const esPendiente = estado === 'PENDIENTE_VERIFICACION' || estado === 'PENDIENTE_CONFIRMACION' || estado === 'PENDIENTE' || estado === 'POR_VERIFICAR';
        if (esPendiente && !esCredito(p)) {
            const idNorm = String(p.id || '').trim();
            const abonoIdNorm = String(p.abonoId || '').trim();
            const pedidoIdNorm = String(p.pedidoId || p.ventaId || '').trim();
            const refNorm = String(p.referencia || '').trim().toLowerCase();

            // Si ya fue incluido en unificados, evitar duplicación
            if (idsProcesados.has(idNorm) || (abonoIdNorm && idsProcesados.has(abonoIdNorm))) {
                return;
            }
            if (refNorm && refNorm !== 'sin ref' && refNorm !== 'n/a' && refsProcesadas.has(refNorm)) {
                return;
            }

            idsProcesados.add(idNorm);
            if (abonoIdNorm) idsProcesados.add(abonoIdNorm);
            if (pedidoIdNorm) idsProcesados.add(pedidoIdNorm);
            if (refNorm && refNorm !== 'sin ref' && refNorm !== 'n/a') {
                refsProcesadas.add(refNorm);
            }

            const itemsTexto = Array.isArray(p.items) 
                ? p.items.map(it => `${it.cantidad}x ${it.nombre || it.productoId}`).join(', ') 
                : (p.nota || p.origen || 'Venta o pago');

            const metodoStr = p.metodoPago || p.tipoPago || p.tipo || 'Pago Móvil / Transferencia';
            const tasaVal = Number(p.tasaMomento || AppState.tasaActiva || AppState.tasaUSD_BCV || 0);
            const { esDivisa: esDivisaUSD, montoUSD: usd, montoVES: ves } = typeof sanitizarAbonoMonedas === 'function'
                ? sanitizarAbonoMonedas(p, tasaVal)
                : { esDivisa: String(metodoStr).includes('USD'), montoUSD: Number(p.totalUSD || p.montoUSD || 0), montoVES: Number(p.totalVES || p.montoVES || 0) };

            unificados.push({
                id: p.id,
                abonoId: p.abonoId || null,
                ventaId: p.ventaId || p.pedidoId || null,
                origen: 'pagosPorVerificar',
                fecha: p.fecha || '',
                clienteId: p.clienteId || p.clienteCedula,
                clienteNombre: p.clienteNombre || p.clienteId,
                metodo: metodoStr,
                referencia: p.referencia || 'N/A',
                nota: itemsTexto,
                montoUSD: usd,
                montoVES: ves,
                esDivisaUSD
            });
        }
    });

    // 3. Recorrer Transacciones con estado Confirmando que no estén ya unificadas
    const listadoTx = Array.isArray(transacciones) ? transacciones : (AppState.transacciones || []);
    listadoTx.forEach(t => {
        if ((t.estado === 'Confirmando' || t.estado === 'PENDIENTE') && !esCredito(t)) {
            const idNorm = String(t.id || '').trim();
            const refNorm = String(t.referencia || '').trim().toLowerCase();
            if (idsProcesados.has(idNorm)) return;
            if (refNorm && refNorm !== 'sin ref' && refNorm !== 'n/a' && refsProcesadas.has(refNorm)) return;

            idsProcesados.add(idNorm);
            if (refNorm && refNorm !== 'sin ref' && refNorm !== 'n/a') {
                refsProcesadas.add(refNorm);
            }

            const cObj = (clientes || AppState.clientes || []).find(c => c.id === t.clienteId);
            const metodoStr = t.tipo || 'Transacción';
            const tasaVal = Number(t.tasaMomento || AppState.tasaActiva || AppState.tasaUSD_BCV || 0);
            const esDivisaUSD = String(metodoStr).includes('USD');
            const usd = Number(t.montoUSD || 0);
            const ves = Number(t.montoVES || 0);

            unificados.push({
                id: t.id,
                abonoId: null,
                transaccionId: t.id,
                ventaId: null,
                origen: 'transaccion',
                fecha: t.fecha || '',
                clienteId: t.clienteId,
                clienteNombre: cObj?.nombre || t.clienteId,
                metodo: metodoStr,
                referencia: t.referencia || 'Sin Ref',
                nota: t.observacion || 'Transacción pendiente de aprobación',
                montoUSD: usd,
                montoVES: ves,
                esDivisaUSD
            });
        }
    });

    return unificados;
}

/**
 * Actualiza los badges de abonos y pagos pendientes por aprobar (deduplicados y sin crédito)
 */
function actualizarBadgesAbonos() {
    const unificados = obtenerPagosPendientesUnificados();
    const pendientes = unificados.length;

    const bDesk = document.getElementById('badge-abonos-desktop');
    const bMob = document.getElementById('badge-abonos-mobile');

    if (bDesk) {
        if (pendientes > 0) {
            bDesk.style.display = 'inline-flex';
            bDesk.textContent = pendientes;
        } else {
            bDesk.style.display = 'none';
        }
    }

    if (bMob) {
        if (pendientes > 0) {
            bMob.style.display = 'block';
        } else {
            bMob.style.display = 'none';
        }
    }
}

/**
 * Aprueba una venta o pago registrado en PagosPorVerificar
 */
window.aprobarPagoPorVerificarAdmin = async function(id) {
    if (!id) return false;
    const lista = AppState.pagosPorVerificar || [];
    const item = lista.find(p => p && (
        p.id === id ||
        p.abonoId === id ||
        p.ventaId === id ||
        p.pedidoId === id ||
        p.transaccionId === id
    ));
    if (!item) return false;

    const fechaLocalAhora = (typeof fechaHoraActual === 'function')
        ? fechaHoraActual()
        : ((typeof obtenerFechaHoraLocal === 'function')
            ? obtenerFechaHoraLocal()
            : new Date().toLocaleDateString('en-CA') + ' ' + new Date().toTimeString().slice(0, 5));

    item.estado = 'APROBADO';
    item.fechaAprobacion = fechaLocalAhora;

    // 1. Si es venta, confirmar en AppState.ventas
    const ventaId = item.ventaId || item.pedidoId || (item.tipoRegistro === 'VENTA' ? item.id : null);
    const refVenta = item.referencia && item.referencia !== 'N/A' ? String(item.referencia).trim().toLowerCase() : '';
    
    const venta = (AppState.ventas || []).find(v => 
        (ventaId && v.id === ventaId) || 
        (refVenta && v.referencia && String(v.referencia).trim().toLowerCase() === refVenta)
    );
    if (venta) {
        venta.estado = 'CONFIRMADO';
        venta.confirmada = true;

        // Si el inventario no fue descontado previamente, descontarlo ahora
        if (venta.descontadoInventario === false && Array.isArray(venta.items)) {
            for (const it of venta.items) {
                const factor = Number(it.factorStock || 1);
                const cantReal = Number(it.stockDescontado || (Number(it.cantidad || 0) * factor));
                if (window.InventoryApp?.StockService?.sale) {
                    window.InventoryApp.StockService.sale(it.productoId, cantReal, true);
                } else {
                    const prod = (AppState.productos || []).find(p => p.id === it.productoId);
                    if (prod) prod.stock = Math.max(0, Number(prod.stock || 0) - cantReal);
                }
            }
            venta.descontadoInventario = true;
            if (typeof renderizarInventario === 'function') renderizarInventario();
            if (typeof renderizarPosProductos === 'function') renderizarPosProductos();
        }

        if (window.InventoryApp?.Firebase?.registrarVenta) {
            await window.InventoryApp.Firebase.registrarVenta(venta, venta.items || []).catch(() => {});
        }
    }

    // 1.1 Si existe una transacción contable en AppState.transacciones, confirmarla
    const txAsociada = (AppState.transacciones || []).find(t => 
        (ventaId && (t.id === ventaId || t.pedidoId === ventaId)) ||
        (item.transaccionId && t.id === item.transaccionId) ||
        (refVenta && t.referencia && String(t.referencia).trim().toLowerCase() === refVenta)
    );
    if (txAsociada) {
        txAsociada.estado = 'Confirmado';
        txAsociada.verificando = false;
        txAsociada.fechaVerificacion = fechaLocalAhora;
        if (window.InventoryApp?.Firebase?.guardarTransaccion) {
            window.InventoryApp.Firebase.guardarTransaccion(txAsociada).catch(() => {});
        }
    }

    // 2. Detectar CUALQUIER abono (ABONO, ABONO_DIRECTO_*, ABONO_EFECTIVO, ABN_*, o cualquier pago sin venta asociada)
    const tipoRegUpper = String(item.tipoRegistro || '').trim().toUpperCase();
    const origenLower = String(item.origen || '').trim().toLowerCase();
    const idUpper = String(item.id || '').trim().toUpperCase();
    const esVentaRegistrada = Boolean(venta || tipoRegUpper === 'VENTA' || tipoRegUpper.includes('PEDIDO') || idUpper.startsWith('PED_') || idUpper.startsWith('V'));
    const esAbonoPago = Boolean(
        item.abonoId ||
        tipoRegUpper.includes('ABONO') ||
        origenLower.includes('abono') ||
        idUpper.startsWith('ABN_') ||
        (/^A\d+_/.test(idUpper) && !venta) ||
        (!esVentaRegistrada && !venta)
    );

    const { esDivisa: esDivisaPago, montoUSD: montoUSDFmt, montoVES: montoVESFmt } = typeof sanitizarAbonoMonedas === 'function'
        ? sanitizarAbonoMonedas(item)
        : { esDivisa: String(item.metodoPago || item.tipoPago || '').includes('USD'), montoUSD: Number(item.totalUSD || item.montoUSD || item.total || 0), montoVES: Number(item.totalVES || item.montoVES || 0) };

    if (esAbonoPago) {
        const abonoId = item.abonoId || item.id;
        if (!Array.isArray(AppState.abonos)) AppState.abonos = [];
        let abono = AppState.abonos.find(a => a && (
            a.id === abonoId ||
            a.id === item.id ||
            (item.transaccionId && a.transaccionId === item.transaccionId) ||
            (refVenta && a.referencia && String(a.referencia).trim().toLowerCase() === refVenta && String(a.clienteId || '').toUpperCase() === String(item.clienteId || '').toUpperCase())
        ));

        const yaAprobadoPrevio = Boolean(abono && ['pago agregado', 'confirmado', 'aprobado', 'pagado'].includes(String(abono.estado || '').trim().toLowerCase()));
        const cliente = encontrarClienteParaPago(abono || item);

        if (!abono) {
            // Si el abono no estaba todavía en AppState.abonos, crearlo para que SIEMPRE reste la deuda
            abono = {
                id: abonoId,
                transaccionId: item.transaccionId || '',
                clienteId: cliente?.id || item.clienteId || item.clienteCedula || '',
                clienteCedula: cliente?.cedula || item.clienteCedula || item.clienteId || '',
                usuarioId: cliente?.usuarioId || item.usuarioId || '',
                codigoOficial: cliente?.codigoOficial || item.codigoOficial || '',
                clienteNombre: cliente?.nombre || item.clienteNombre || 'Cliente',
                montoUSD: montoUSDFmt,
                montoVES: montoVESFmt,
                esDivisasUSD: esDivisaPago,
                monedaOriginal: item.monedaOriginal || (esDivisaPago ? 'USD' : 'VES'),
                formaPago: item.metodoPago || item.tipoPago || item.formaPago || 'Pago Móvil',
                metodo: item.metodoPago || item.tipoPago || item.metodo || 'Pago Móvil',
                referencia: item.referencia || 'N/A',
                tasaMomento: Number(item.tasaMomento || AppState.tasaActiva || AppState.tasaUSD_BCV || 0),
                fecha: item.fecha || fechaLocalAhora,
                fechaAprobacion: fechaLocalAhora,
                estado: 'Pago agregado'
            };
            AppState.abonos.push(abono);
        } else {
            abono.estado = 'Pago agregado';
            abono.fechaAprobacion = fechaLocalAhora;
            abono.montoUSD = montoUSDFmt;
            abono.montoVES = montoVESFmt;
            abono.esDivisasUSD = esDivisaPago;
            abono.monedaOriginal = abono.monedaOriginal || item.monedaOriginal || (esDivisaPago ? 'USD' : 'VES');
            if (!abono.tasaMomento) abono.tasaMomento = Number(item.tasaMomento || AppState.tasaActiva || AppState.tasaUSD_BCV || 0);
            if (cliente) {
                abono.clienteId = cliente.id || abono.clienteId;
                if (!abono.clienteCedula && cliente.cedula) abono.clienteCedula = cliente.cedula;
                if (!abono.clienteNombre && cliente.nombre) abono.clienteNombre = cliente.nombre;
                if (cliente.usuarioId && !abono.usuarioId) abono.usuarioId = cliente.usuarioId;
                if (cliente.codigoOficial && !abono.codigoOficial) abono.codigoOficial = cliente.codigoOficial;
            }
        }

        if (window.InventoryApp?.Firebase?.guardarAbono) {
            await window.InventoryApp.Firebase.guardarAbono(abono).catch(() => {});
        }

        // Actualizar solvencia y deuda del cliente
        if (cliente) {
            cliente.ultimoAbonoFecha = new Date().toISOString();
            if (typeof calcularEstadoFinancieroCliente === 'function') {
                const nuevoEst = calcularEstadoFinancieroCliente(cliente.id || cliente);
                if (nuevoEst && typeof nuevoEst.saldoDeudaUSD === 'number') {
                    cliente.deudaUSD = nuevoEst.saldoDeudaUSD;
                }
            } else {
                cliente.deudaUSD = Number(Math.max(0, Number(cliente.deudaUSD || 0) - montoUSDFmt).toFixed(2));
            }
            if (window.InventoryApp?.Firebase?.guardarCliente) {
                await window.InventoryApp.Firebase.guardarCliente(cliente, { force: true }).catch(() => {});
            }
        }

        // Liberación y acreditación proporcional de los puntos de lealtad congelados (sin duplicar)
        if (!yaAprobadoPrevio && typeof otorgarPuntosPorCompra === 'function' && Number(abono.montoUSD || 0) > 0) {
            otorgarPuntosPorCompra(cliente?.id || abono.clienteId, Number(abono.montoUSD), 'Abono Conciliado por Admin');
        }
    }

    // 3. Sincronizar en Firebase colección PagosPorVerificar
    if (window.InventoryApp?.Firebase?.actualizarEstadoPagoPorVerificar) {
        await window.InventoryApp.Firebase.actualizarEstadoPagoPorVerificar(item.id, 'APROBADO');
        if (item.id !== id) {
            await window.InventoryApp.Firebase.actualizarEstadoPagoPorVerificar(id, 'APROBADO').catch(() => {});
        }
    }

    // 4. Persistir localmente
    if (window.InventoryApp?.Persistence?.guardar) {
        window.InventoryApp.Persistence.guardar(true);
    }

    // 5. Registrar en Centro de Notificaciones (Dirigido al Cliente)
    const bsStr = montoVESFmt.toLocaleString('es-VE', { minimumFractionDigits: 2 });
    const usdStr = montoUSDFmt.toFixed(2);
    const montoMsg = esDivisaPago ? `$${usdStr} USD` : `Bs. ${bsStr}`;
    const refStr = item.referencia && item.referencia !== 'N/A' ? ` (Ref: ${item.referencia})` : '';

    if (typeof window.registrarNotificacion === 'function') {
        const clienteNom = item.clienteNombre || item.clienteId || 'Cliente';

        window.registrarNotificacion({
            id: 'notif_aprob_pag_' + item.id,
            tipo: 'aprobacion',
            subTipo: 'aprobacion_admin',
            titulo: 'Transacción Aprobada',
            mensaje: `El Administrador aprobó tu pago de ${montoMsg}${refStr}. Tu transacción ha sido validada con éxito.`,
            clienteId: item.clienteId || item.clienteCedula,
            clienteNombre: clienteNom,
            montoUSD: montoUSDFmt,
            montoVES: montoVESFmt,
            referenciaId: item.id,
            paraCliente: true,
            paraAdmin: false,
            destino: { tab: 'cliente-cuenta', subAccion: 'verAbono', idRef: item.id }
        });
    }

    renderizarAbonosPendientesReportados();
    if (typeof renderizarHistorialVentasAdmin === 'function') renderizarHistorialVentasAdmin();
    if (typeof actualizarBadgeVentasHoy === 'function') actualizarBadgeVentasHoy();
    if (typeof renderizarNotificaciones === 'function') renderizarNotificaciones();
    if (typeof actualizarBadgesNotificaciones === 'function') actualizarBadgesNotificaciones();
    if (typeof renderizarTransacciones === 'function') renderizarTransacciones();
    if (typeof renderizarClientes === 'function') renderizarClientes();
    if (typeof renderizarEstadoCuentaCliente === 'function') renderizarEstadoCuentaCliente();
    if (typeof actualizarSelectClientes === 'function') actualizarSelectClientes();
    if (typeof renderizarCustomClientePickersPOS === 'function') renderizarCustomClientePickersPOS('both');
    if (typeof actualizarCustomClienteTriggerDisplay === 'function') actualizarCustomClienteTriggerDisplay();
    if (typeof renderizarResumenPerdidasEconomicas === 'function') renderizarResumenPerdidasEconomicas();

    if (window.InventoryApp?.Modal?.toast) {
        window.InventoryApp.Modal.toast(`✅ Pago de ${montoMsg} (#${item.id}) verificado y aprobado con éxito.`, 'success');
    }
    return true;
};

/**
 * Rechaza un pago registrado en PagosPorVerificar
 */
window.rechazarPagoPorVerificarAdmin = async function(id) {
    if (!id) return;
    if (!window._pagosRechazandoEnCurso) window._pagosRechazandoEnCurso = new Set();
    if (window._pagosRechazandoEnCurso.has(String(id))) return;

    const lista = AppState.pagosPorVerificar || [];
    const item = lista.find(p => p.id === id);
    if (item && String(item.estado || '').trim().toUpperCase() === 'RECHAZADO') {
        if (window.InventoryApp?.Modal?.toast) {
            window.InventoryApp.Modal.toast('Este pago ya fue rechazado anteriormente.', 'info');
        }
        return;
    }

    const motivo = prompt('Ingresa el motivo del rechazo (ej. Comprobante bancario no coincide):', 'Comprobante de pago no validado en banco');
    if (motivo === null) return;

    window._pagosRechazandoEnCurso.add(String(id));
    try {
    if (item) {
        item.estado = 'RECHAZADO';
        item.motivoRechazo = motivo;
        item.fechaRechazo = new Date().toISOString();
    }

    const ventaId = item?.ventaId || item?.pedidoId || (item?.tipoRegistro === 'VENTA' ? item.id : null);
    const refVenta = item?.referencia && item.referencia !== 'N/A' ? String(item.referencia).trim().toLowerCase() : '';
    
    const venta = (AppState.ventas || []).find(v => 
        (ventaId && v.id === ventaId) || 
        (refVenta && v.referencia && String(v.referencia).trim().toLowerCase() === refVenta)
    );
    const estadoPrevioVenta = String(venta?.estado || '').trim().toUpperCase();
    const ventaYaRechazadaODevuelta = Boolean(
        venta && (
            venta.descontadoInventario === false ||
            venta.stockDevuelto === true ||
            estadoPrevioVenta === 'RECHAZADO' ||
            estadoPrevioVenta === 'CANCELADO' ||
            estadoPrevioVenta === 'ANULADO'
        )
    );
    if (venta) {
        venta.estado = 'RECHAZADO';
        venta.confirmada = false;
        venta.motivoRechazo = motivo;
    }

    // --- DEVOLUCIÓN DE STOCK (COLA DE INVENTARIO) ---
    // Solo se devuelve stock UNA ÚNICA VEZ si la venta realmente había descontado inventario
    const itemsADevolver = (venta && Array.isArray(venta.items) && venta.items.length > 0)
        ? venta.items
        : (item && Array.isArray(item.items) ? item.items : []);

    let huboDevolucionStock = false;
    const debeDevolverStock = Boolean(
        itemsADevolver.length > 0 && (
            venta
                ? !ventaYaRechazadaODevuelta
                : (item && item.descontadoInventario === true && item.stockDevuelto !== true)
        )
    );
    if (debeDevolverStock) {
        for (const it of itemsADevolver) {
            const pId = it.productoId || it.id;
            const factor = Number(it.factorStock || 1);
            const cant = Number(it.stockDescontado || (Number(it.cantidad || 0) * factor));
            if (pId && pId !== 'SALDO_INICIAL' && pId !== 'CARGO_MANUAL' && cant > 0) {
                if (window.InventoryApp?.StockService?.devolver) {
                    window.InventoryApp.StockService.devolver(pId, cant);
                } else {
                    const prod = (AppState.productos || []).find(p => String(p.id) === String(pId));
                    if (prod) {
                        prod.stock = Math.max(0, Number(prod.stock || 0) + cant);
                    }
                }

                // Sincronizar devolución de stock de forma ATÓMICA (delta +cant) en Firestore
                if (window.InventoryApp?.Firebase?.ajustarStockDelta) {
                    await window.InventoryApp.Firebase.ajustarStockDelta(pId, cant, {
                        _origenStock: 'DEVOLUCION_RECHAZO',
                        _detalleStock: `Rechazo de pago/venta ${venta?.id || ''}`.trim()
                    }).catch(() => {});
                } else {
                    const prodActualizado = (AppState.productos || []).find(p => String(p.id) === String(pId));
                    if (prodActualizado && window.InventoryApp?.Firebase?.guardarProducto) {
                        window.InventoryApp.Firebase.guardarProducto(prodActualizado, { incluirStock: true, origen: 'DEVOLUCION_RECHAZO' }).catch(() => {});
                    }
                }
                huboDevolucionStock = true;
            }
        }
        if (venta) {
            venta.descontadoInventario = false;
            venta.stockDevuelto = true;
        }
        if (item) {
            item.stockDevuelto = true;
        }
    }

    // Persistir el rechazo y los flags de devolución de stock en la venta de Firestore
    if (venta && window.InventoryApp?.Firebase?.guardarVentaEstado) {
        await window.InventoryApp.Firebase.guardarVentaEstado(venta.id, 'RECHAZADO', false, {
            descontadoInventario: false,
            stockDevuelto: Boolean(venta.stockDevuelto || huboDevolucionStock),
            motivoRechazo: motivo
        }).catch(() => {});
    }

    // --- REVERSIÓN DE DEUDA SI FUE A CRÉDITO ---
    const esCredito = (venta?.tipo === 'Crédito' || venta?.modalidad === 'CREDITO' || item?.tipoPago === 'Crédito' || item?.tipo === 'VENTA_CREDITO_AUTOSERVICIO');
    if (esCredito) {
        const clienteId = venta?.clienteId || item?.clienteId || item?.clienteCedula;
        if (clienteId) {
            const cliente = (AppState.clientes || []).find(c => String(c.id).toUpperCase() === String(clienteId).toUpperCase());
            if (cliente) {
                const totalRevertir = Number(venta?.totalUSD || item?.totalUSD || item?.montoUSD || 0);
                cliente.deudaUSD = Math.max(0, Number(cliente.deudaUSD || 0) - totalRevertir);
                if (window.InventoryApp?.Firebase?.guardarCliente) {
                    window.InventoryApp.Firebase.guardarCliente(cliente).catch(() => {});
                }
            }
        }
    }

    const txAsociada = (AppState.transacciones || []).find(t => 
        (ventaId && (t.id === ventaId || t.pedidoId === ventaId)) ||
        (refVenta && t.referencia && String(t.referencia).trim().toLowerCase() === refVenta)
    );
    if (txAsociada) {
        txAsociada.estado = 'Rechazado';
        txAsociada.verificando = false;
    }

    const abonoId = item?.abonoId || (item?.tipoRegistro === 'ABONO' ? item.id : null);
    if (abonoId) {
        const abono = (AppState.abonos || []).find(a => a.id === abonoId);
        if (abono) {
            abono.estado = 'RECHAZADO';
            abono.motivoRechazo = motivo;
        }
    }

    if (window.InventoryApp?.Firebase?.actualizarEstadoPagoPorVerificar) {
        await window.InventoryApp.Firebase.actualizarEstadoPagoPorVerificar(id, 'RECHAZADO', motivo);
    }

    if (window.InventoryApp?.Persistence?.guardar) {
        window.InventoryApp.Persistence.guardar(true);
    }

    renderizarAbonosPendientesReportados();
    if (typeof renderizarHistorialVentasAdmin === 'function') renderizarHistorialVentasAdmin();
    if (typeof actualizarBadgeVentasHoy === 'function') actualizarBadgeVentasHoy();
    if (typeof renderizarTransacciones === 'function') renderizarTransacciones();
    if (typeof renderizarInventario === 'function') renderizarInventario();
    if (typeof renderizarPosProductos === 'function') renderizarPosProductos();
    if (typeof renderizarClientes === 'function') renderizarClientes();
    if (typeof window.KioscoModule?.renderProductos === 'function') window.KioscoModule.renderProductos();
    if (typeof renderizarCatalogoCliente === 'function') renderizarCatalogoCliente();

    if (window.InventoryApp?.Modal?.toast) {
        const msgStock = huboDevolucionStock ? ' y los productos han sido devueltos al stock disponible' : '';
        window.InventoryApp.Modal.toast(`⚠️ Transacción #${id} rechazada${msgStock}.`, 'warning');
    }
    } finally {
        window._pagosRechazandoEnCurso.delete(String(id));
    }
};

/**
 * Aprueba un reporte de pago o abono desde la lista unificada
 */
window.aprobarPagoOVerificacionUnificado = async function(id) {
    if (!id) return false;
    const unificados = obtenerPagosPendientesUnificados();
    const item = unificados.find(u => u && (
        u.id === id ||
        u.abonoId === id ||
        u.ventaId === id ||
        u.pedidoId === id ||
        u.transaccionId === id
    ));

    const idAbono = item ? (item.abonoId || item.id) : id;
    const abono = (AppState.abonos || []).find(a => a && (
        a.id === idAbono ||
        a.id === id ||
        (a.transaccionId && (a.transaccionId === id || (item?.transaccionId && a.transaccionId === item.transaccionId)))
    ));
    if (abono) {
        return await aprobarAbonoReportadoAdmin(abono.id);
    }

    const idPago = item ? item.id : id;
    const pagoEncontrado = (AppState.pagosPorVerificar || []).find(p => p && (
        p.id === idPago ||
        p.id === id ||
        p.abonoId === id ||
        p.ventaId === id ||
        p.pedidoId === id ||
        p.transaccionId === id
    ));
    if (pagoEncontrado) {
        return await window.aprobarPagoPorVerificarAdmin(pagoEncontrado.id);
    }

    const txPendiente = (AppState.transacciones || []).find(t => t && (t.id === id || t.pedidoId === id));
    if (txPendiente && typeof procesarVerificacionTransaccion === 'function') {
        const res = await procesarVerificacionTransaccion(txPendiente.id, { silencioso: true });
        return Boolean(res?.ok);
    }

    return false;
};

/**
 * Rechaza un reporte de pago o abono desde la lista unificada
 */
window.rechazarPagoOVerificacionUnificado = async function(id) {
    if (!id) return;
    const unificados = obtenerPagosPendientesUnificados();
    const item = unificados.find(u => u.id === id || u.abonoId === id || u.ventaId === id);

    const idAbono = item ? (item.abonoId || item.id) : id;
    const abono = (AppState.abonos || []).find(a => a.id === idAbono || a.id === id);
    if (abono) {
        await rechazarAbonoReportadoAdmin(abono.id);
        return;
    }

    const idPago = item ? item.id : id;
    await window.rechazarPagoPorVerificarAdmin(idPago);
};

/**
 * Renderiza la sección única y deduplicada de pagos y abonos pendientes por verificar
 */
function renderizarAbonosPendientesReportados() {
    actualizarBadgesAbonos();

    const containers = [
        document.getElementById('abonos-pendientes-admin-container'),
        document.getElementById('abonos-pendientes-clientes-container')
    ].filter(Boolean);

    if (containers.length === 0) return;

    const unificados = obtenerPagosPendientesUnificados();

    if (unificados.length === 0) {
        containers.forEach(c => {
            c.innerHTML = `
                <div style="background:#f8fafc; border:1px dashed var(--border); border-radius:10px; padding:14px; text-align:center; color:var(--text-muted); font-size:0.88rem;">
                    <i class="fas fa-check-double" style="color:#16a34a; margin-right:6px;"></i> Todos los reportes de pagos se encuentran al día. Sin pagos pendientes por verificar.
                </div>
            `;
        });
        return;
    }

    // ÚNICA notificación/tabla consolidada
    const htmlContent = `
        <div style="background:#fffbeb; border:1px solid #fde68a; border-radius:12px; padding:16px; margin-bottom:18px; box-shadow:0 2px 8px rgba(217,119,6,0.08);">
            <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:12px; flex-wrap:wrap; gap:8px;">
                <h4 style="margin:0; font-size:1rem; color:#92400e; display:flex; align-items:center; gap:8px;">
                    <span style="display:inline-flex; width:26px; height:26px; border-radius:50%; background:#d97706; color:#ffffff; align-items:center; justify-content:center; font-size:0.8rem; font-weight:800;">${unificados.length}</span>
                    <i class="fas fa-file-invoice-dollar" style="color:#d97706;"></i> Pagos y Abonos Pendientes por Verificar
                </h4>
                <small style="color:#92400e; font-weight:600;">Revisa comprobante bancario (Pago Móvil / Transferencia) y aprueba para liberar saldo</small>
            </div>
            <div class="table-responsive">
                <table style="width:100%; font-size:0.85rem; border-collapse:collapse;">
                    <thead>
                        <tr style="background:#fef3c7; border-bottom:1px solid #fde68a;">
                            <th style="padding:8px; text-align:left;">Fecha</th>
                            <th style="padding:8px; text-align:left;">ID / Ref</th>
                            <th style="padding:8px; text-align:left;">Cliente</th>
                            <th style="padding:8px; text-align:left;">Método</th>
                            <th style="padding:8px; text-align:left;">Detalle / Nota</th>
                            <th style="padding:8px; text-align:right;">Monto Registrado</th>
                            <th style="padding:8px; text-align:right;">Equivalente</th>
                            <th style="padding:8px; text-align:center;">Acciones</th>
                        </tr>
                    </thead>
                    <tbody>
                        ${unificados.map(u => {
                            const esDivisa = u.esDivisaUSD;
                            const montoPrincipal = esDivisa 
                                ? `$${u.montoUSD.toFixed(2)} USD` 
                                : `Bs. ${u.montoVES.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
                            const montoEquivalente = esDivisa
                                ? (u.montoVES > 0 ? `Bs. ${u.montoVES.toLocaleString('es-VE', { minimumFractionDigits: 2 })}` : '—')
                                : '—';
                            const badgeMoneda = esDivisa
                                ? '<span class="badge" style="background:#dcfce7; color:#15803d; font-size:0.72rem; display:inline-block; margin-top:3px; font-weight:600;">💵 Divisas ($ USD)</span>'
                                : '<span class="badge" style="background:#e0f2fe; color:#0369a1; font-size:0.72rem; display:inline-block; margin-top:3px; font-weight:600;">🇻🇪 Bolívares (Bs. VES)</span>';

                            return `
                            <tr style="border-bottom:1px solid #fef3c7; background:rgba(255,255,255,0.7);">
                                <td style="padding:8px; white-space:nowrap;">${u.fecha || ''}</td>
                                <td style="padding:8px;">
                                     <code>#${u.id}</code>
                                    ${u.referencia && u.referencia !== 'N/A' && u.referencia !== 'Sin Ref' ? `<br><small style="color:var(--text-muted);">Ref: ${u.referencia}</small>` : ''}
                                </td>
                                <td style="padding:8px;">
                                    <strong>${u.clienteNombre || u.clienteId || 'Cliente'}</strong>
                                    <br><small style="color:var(--text-muted);">${u.clienteId || ''}</small>
                                </td>
                                <td style="padding:8px;">
                                    <div><strong style="color:#b45309;">${u.metodo}</strong></div>
                                    ${badgeMoneda}
                                </td>
                                <td style="padding:8px; max-width:200px; font-size:0.8rem; color:#475569;" title="${u.nota || ''}">
                                    <div style="overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${u.nota || 'Abono a cuenta'}</div>
                                </td>
                                <td style="padding:8px; text-align:right; font-weight:700; color:${esDivisa ? '#16a34a' : 'var(--primary-accent)'}; font-size:0.95rem;">
                                    <div>${montoPrincipal}</div>
                                </td>
                                <td style="padding:8px; text-align:right; font-weight:600; color:#475569;">
                                    <div>${montoEquivalente}</div>
                                    ${esDivisa ? '<small style="color:var(--text-muted); font-size:0.7rem;">Equiv. Bs.</small>' : ''}
                                </td>
                                <td style="padding:8px; text-align:center; white-space:nowrap;">
                                    <button type="button" class="btn btn-sm btn-success" onclick="aprobarPagoOVerificacionUnificado('${u.id}')" style="padding:6px 12px; margin-right:4px; font-weight:700;">
                                        <i class="fas fa-check"></i> Aprobar
                                    </button>
                                    <button type="button" class="btn btn-sm btn-danger" onclick="rechazarPagoOVerificacionUnificado('${u.id}')" style="padding:6px 12px; font-weight:700;">
                                        <i class="fas fa-times"></i> Rechazar
                                    </button>
                                </td>
                            </tr>
                            `;
                        }).join('')}
                    </tbody>
                </table>
            </div>
        </div>
    `;

    containers.forEach(c => {
        c.innerHTML = htmlContent;
    });
}

/**
 * Regla de Negocio (Mora): Descuento automático de 2 puntos semanales si el cliente
 * pasa 7 días consecutivos sin realizar un abono mínimo de 1 USD (o equivalente en Bs).
 */
function verificarPenalizacionesPorMoraGlobal() {
    const clientes = AppState.clientes || [];
    const ventas = AppState.ventas || [];
    const abonos = AppState.abonos || [];
    const usuarios = AppState.usuarios || [];
    const ahora = Date.now();
    let penalizacionesAplicadas = 0;

    clientes.forEach(c => {
        // Calcular si tiene deuda pendiente
        const ventasCli = ventas.filter(v => v.clienteId === c.id);
        const abonosCli = abonos.filter(a => a.clienteId === c.id && (a.estado === 'Pago agregado' || !a.estado));
        const totalCreditoUSD = ventasCli.filter(v => v.tipo === 'Crédito').reduce((sum, v) => sum + Number(v.total || 0), 0);
        const totalAbonadoUSD = abonosCli.reduce((sum, a) => sum + Number(a.montoUSD || 0), 0);
        const saldoDeuda = totalCreditoUSD - totalAbonadoUSD;

        if (saldoDeuda > 1.0) {
            // Determinar fecha base para el conteo de mora
            let fechaBaseMs = c.ultimoAbonoFecha ? new Date(c.ultimoAbonoFecha).getTime() : null;
            if (!fechaBaseMs) {
                // Tomar la fecha de la última venta a crédito
                const ultimaVentaCredito = ventasCli.filter(v => v.tipo === 'Crédito').slice(-1)[0];
                if (ultimaVentaCredito?.fecha) {
                    fechaBaseMs = new Date(ultimaVentaCredito.fecha).getTime();
                }
            }

            if (fechaBaseMs && !isNaN(fechaBaseMs)) {
                const diasTranscurridos = Math.floor((ahora - fechaBaseMs) / (1000 * 60 * 60 * 24));
                const semanasMora = Math.floor(diasTranscurridos / 7);

                if (semanasMora > 0) {
                    const usuarioObj = usuarios.find(u => u.id === c.id || u.cedula === c.id);
                    if (usuarioObj && (usuarioObj.puntosAcumulados || 0) > 0) {
                        const semanasYaPenalizadas = c.semanasPenalizadasMora || 0;
                        const semanasNuevas = semanasMora - semanasYaPenalizadas;

                        if (semanasNuevas > 0) {
                            const puntosADescontar = semanasNuevas * 2;
                            usuarioObj.puntosAcumulados = Math.max(0, (usuarioObj.puntosAcumulados || 0) - puntosADescontar);
                            c.semanasPenalizadasMora = semanasMora;
                            penalizacionesAplicadas++;

                            console.log(`[Regla Mora] Cliente ${c.nombre} (${c.id}): -${puntosADescontar} pts aplicados por ${semanasMora} semanas en mora.`);
                        }
                    }
                }
            }
        } else {
            // Solvente: reiniciar contador de penalizaciones
            c.semanasPenalizadasMora = 0;
        }
    });

    if (penalizacionesAplicadas > 0 && window.InventoryApp.Persistence?.guardar) {
        window.InventoryApp.Persistence.guardar(true);
    }
}

// Ejecutar verificación de mora periódicamente
setTimeout(verificarPenalizacionesPorMoraGlobal, 2000);

// Exportar funciones en el namespace global
window.aprobarAbonoReportadoAdmin = aprobarAbonoReportadoAdmin;
window.rechazarAbonoReportadoAdmin = rechazarAbonoReportadoAdmin;
window.renderizarAbonosPendientesReportados = renderizarAbonosPendientesReportados;
window.actualizarBadgesAbonos = actualizarBadgesAbonos;
window.verificarPenalizacionesPorMoraGlobal = verificarPenalizacionesPorMoraGlobal;
window.renderizarTransacciones = renderizarTransacciones;
window.actualizarSelectTransacciones = actualizarSelectTransacciones;
window.transaccionesPendientesCliente = transaccionesPendientesCliente;
window.obtenerNombreClienteTransaccion = obtenerNombreClienteTransaccion;
window.procesarVerificacionTransaccion = procesarVerificacionTransaccion;
window.registrarTransaccion = registrarTransaccion;
window.editarTransaccion = editarTransaccion;
window.cancelarEdicionTransaccion = cancelarEdicionTransaccion;
window.alCambiarMetodoTransaccionDirecta = alCambiarMetodoTransaccionDirecta;
window.alEscribirMontoTransaccionDirecta = alEscribirMontoTransaccionDirecta;
window.filtrarTransacciones = filtrarTransacciones;
window.limpiarVistaConciliacion = limpiarVistaConciliacion;
window.guardarAbono = guardarAbono;
window.abrirModalAbono = abrirModalAbono;
window.cerrarModalAbono = cerrarModalAbono;
window.actualizarMonedaAbono = actualizarMonedaAbono;
window.calcularEquivalenteAbono = calcularEquivalenteAbono;
window.eliminarTransaccion = eliminarTransaccion;
window.abrirModalVaciarHistorialTransacciones = abrirModalVaciarHistorialTransacciones;
window.cerrarModalVaciarHistorialTransacciones = cerrarModalVaciarHistorialTransacciones;
window.ejecutarVaciarHistorialTransacciones = ejecutarVaciarHistorialTransacciones;
window.extraerFechaISOTx = extraerFechaISOTx;
window.normalizarMetodoPagoTx = normalizarMetodoPagoTx;
window.establecerFiltroFechaTransaccion = establecerFiltroFechaTransaccion;
window.alCambiarFiltroFechaTransacciones = alCambiarFiltroFechaTransacciones;
window.ajustarFechaFiltroTx = ajustarFechaFiltroTx;
window.limpiarTodosFiltrosTransacciones = limpiarTodosFiltrosTransacciones;
window.seleccionarMetodoFiltroTx = seleccionarMetodoFiltroTx;


