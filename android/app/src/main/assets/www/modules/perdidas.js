function calcularEstadoPerdidasPendientes() {
    const pendientes = new Map(); // productoId -> [{ unidades, costo }]
    const impactos = new Map();   // auditoria.id -> impacto monetario de ese movimiento

    const cronologico = [...auditorias].sort((a, b) => {
        const da = new Date(String(a.fecha || '').replace(' ', 'T'));
        const db = new Date(String(b.fecha || '').replace(' ', 'T'));
        return da - db;
    });

    cronologico.forEach(a => {
        const productoId = a.productoId || a.codigo || a.nombre;
        const diferencia = Number(a.diferencia) || 0;
        const productoActual = productos.find(p => p.id === a.productoId);
        const costo = Number(a.costo ?? (productoActual ? productoActual.costo : 0)) || 0;

        if (!pendientes.has(productoId)) pendientes.set(productoId, []);
        const cola = pendientes.get(productoId);

        if (diferencia < 0) {
            const unidades = Math.abs(diferencia);
            cola.push({ unidades, costo });
            impactos.set(a.id, unidades * costo); // pérdida generada
        } else if (diferencia > 0) {
            let porReponer = diferencia;
            let recuperadoUSD = 0;

            while (porReponer > 0 && cola.length) {
                const lote = cola[0];
                const usadas = Math.min(porReponer, lote.unidades);
                recuperadoUSD += usadas * lote.costo;
                lote.unidades -= usadas;
                porReponer -= usadas;
                if (lote.unidades <= 0) cola.shift();
            }

            // Se guarda como negativo porque reduce la deuda pendiente.
            impactos.set(a.id, -recuperadoUSD);
        } else {
            impactos.set(a.id, 0);
        }
    });

    let totalPendiente = 0;
    pendientes.forEach(cola => {
        cola.forEach(lote => {
            totalPendiente += lote.unidades * lote.costo;
        });
    });

    return { totalPendiente, impactos };
}

// Resumen económico de pérdidas y recuperación con las ganancias generadas.
// Las pérdidas por daño/vencimiento/merma y las deudas de clientes eliminados
// forman una deuda económica. Las ganancias obtenidas por ventas la van reduciendo.
function obtenerCostoHistoricoProducto(productoId, item = null) {
    if (item && Number.isFinite(Number(item.costo))) return Number(item.costo);
    const actual = productos.find(p => p.id === productoId);
    if (actual) return Number(actual.costo || 0);
    const baja = [...eliminaciones].reverse().find(e => e.productoId === productoId && Number(e.costo) >= 0);
    if (baja) return Number(baja.costo || 0);
    const ajuste = [...auditorias].reverse().find(a => a.productoId === productoId && Number(a.costo) >= 0);
    return ajuste ? Number(ajuste.costo || 0) : 0;
}

// Determina si una venta o transacción se encuentra debidamente confirmada.
// Solo las ventas confirmadas pueden transferir sus ganancias a la recuperación de pérdidas.
function esVentaOTransaccionConfirmada(venta) {
    if (!venta) return false;

    // 1. Verificación de flags explícitos de no confirmación o pendiente
    if (venta.confirmada === false || venta.pendiente === true) return false;

    // 2. Verificación de estado de la venta
    const estado = String(venta.estado || '').trim().toUpperCase();
    const estadosNoConfirmados = [
        'PENDIENTE',
        'PENDIENTE_CONFIRMACION',
        'PENDIENTE_VERIFICACION',
        'POR_VERIFICAR',
        'CONFIRMANDO',
        'FALLIDO',
        'RECHAZADO',
        'CANCELADO'
    ];
    if (estadosNoConfirmados.includes(estado)) {
        return false;
    }

    const vId = String(venta.id || '').trim();
    const ref = String(venta.referencia || '').trim();
    const refNorm = (ref && ref !== 'N/A' && ref !== 'CRÉDITO-REGISTRADO') ? ref.toLowerCase() : '';

    // 3. Si existe en la lista de PagosPorVerificar de Firestore/AppState
    const pagosVerif = Array.isArray(window.AppState?.pagosPorVerificar) ? window.AppState.pagosPorVerificar : [];
    if (pagosVerif.length > 0) {
        const pago = pagosVerif.find(p => {
            const pId = String(p.id || '').trim();
            const pVentaId = String(p.ventaId || p.pedidoId || '').trim();
            const pRef = String(p.referencia || '').trim().toLowerCase();
            return (vId && (pId === vId || pVentaId === vId)) ||
                   (refNorm && pRef && pRef === refNorm);
        });
        if (pago) {
            const pEst = String(pago.estado || 'PENDIENTE_VERIFICACION').trim().toUpperCase();
            if (pEst !== 'APROBADO' && pEst !== 'CONFIRMADO' && pEst !== 'PAGO AGREGADO') {
                return false;
            }
        }
    }

    // 4. Si la venta tiene una referencia o transacción bancaria vinculada en AppState.transacciones
    const txList = Array.isArray(window.AppState?.transacciones) 
        ? window.AppState.transacciones 
        : (typeof transacciones !== 'undefined' && Array.isArray(transacciones) ? transacciones : []);

    if (txList.length > 0) {
        const txAsociada = txList.find(t => {
            const tId = String(t.id || '').trim();
            const tPedidoId = String(t.pedidoId || '').trim();
            const tRef = String(t.referencia || '').trim().toLowerCase();
            return (vId && (tId === vId || tPedidoId === vId)) ||
                   (refNorm && tRef && tRef === refNorm);
        });
        if (txAsociada) {
            const estadoTx = String(txAsociada.estado || '').trim().toLowerCase();
            if (estadoTx === 'confirmando' || estadoTx === 'fallido' || estadoTx.includes('pendiente') || estadoTx === 'rechazado' || estadoTx === 'cancelado') {
                return false;
            }
        }
    }

    return true;
}
window.esVentaOTransaccionConfirmada = esVentaOTransaccionConfirmada;

// --- PERSISTENCIA Y MANEJO DE CICLOS DE RECUPERACIÓN CONTABLE ---
function guardarCiclosRecuperacion() {
    try {
        const payload = {
            ciclosRecuperacion: window.AppState?.ciclosRecuperacion || [],
            cicloRecuperacionActual: window.AppState?.cicloRecuperacionActual || { id: 'ciclo_actual', numero: 1, fechaInicio: null, estado: 'ACTIVO' }
        };
        // Purga de almacenamiento local para garantizar 100% persistencia en la nube
        if (typeof localStorage !== 'undefined') {
            localStorage.removeItem('bodeguita_ciclos_recuperacion');
        }
        if (window.InventoryApp && window.InventoryApp.Firebase && typeof window.InventoryApp.Firebase.guardarConfiguracionGlobal === 'function') {
            window.InventoryApp.Firebase.guardarConfiguracionGlobal(payload);
        }
    } catch (e) {
        console.warn('[Auditoría] Error guardando ciclos de recuperación:', e);
    }
}

function cargarCiclosRecuperacion() {
    try {
        // Purga proactiva de datos de negocio en localStorage
        if (typeof localStorage !== 'undefined') {
            localStorage.removeItem('bodeguita_ciclos_recuperacion');
        }
    } catch (e) {
        console.warn('[Auditoría] Error al purgar ciclos locales:', e);
    }
}
cargarCiclosRecuperacion();

// Utilidad universal para interpretar timestamps y cadenas de fechas
function parsearFechaAvanzada(fechaStr) {
    if (!fechaStr) return null;
    if (fechaStr instanceof Date) return isNaN(fechaStr.getTime()) ? null : fechaStr;
    if (typeof fechaStr === 'number') {
        const d = new Date(fechaStr);
        return isNaN(d.getTime()) ? null : d;
    }
    const str = String(fechaStr).trim();
    if (!str) return null;

    // Formato ISO estándar o con espacio (YYYY-MM-DD HH:mm:ss)
    const norm = str.replace(' ', 'T');
    let d = new Date(norm);
    if (!isNaN(d.getTime())) return d;

    // Formato común español: DD/MM/YYYY o DD-MM-YYYY
    const partes = str.split(/[\/\-\s:]/);
    if (partes.length >= 3) {
        const p1 = parseInt(partes[0], 10);
        const p2 = parseInt(partes[1], 10);
        const p3 = parseInt(partes[2], 10);
        if (p3 > 1000) { // DD/MM/YYYY
            d = new Date(p3, p2 - 1, p1);
            if (!isNaN(d.getTime())) return d;
        } else if (p1 > 1000) { // YYYY/MM/DD
            d = new Date(p1, p2 - 1, p3);
            if (!isNaN(d.getTime())) return d;
        }
    }
    return null;
}

// Determina los límites de fecha (desde, hasta) según el filtro activo y el ciclo contable
function obtenerLimitesFiltroFecha(filtro, customDesde, customHasta, fechaInicioCiclo, fechaFinCiclo) {
    const ahora = new Date();
    let desde = null;
    let hasta = null;

    if (filtro === 'hoy') {
        desde = new Date(ahora.getFullYear(), ahora.getMonth(), ahora.getDate(), 0, 0, 0, 0);
        hasta = new Date(ahora.getFullYear(), ahora.getMonth(), ahora.getDate(), 23, 59, 59, 999);
    } else if (filtro === 'semana') {
        const diaSem = ahora.getDay(); // 0 domingo, 1 lunes...
        const distLunes = (diaSem + 6) % 7; // días hacia atrás hasta el lunes
        desde = new Date(ahora.getFullYear(), ahora.getMonth(), ahora.getDate() - distLunes, 0, 0, 0, 0);
        hasta = new Date(ahora.getFullYear(), ahora.getMonth(), ahora.getDate(), 23, 59, 59, 999);
    } else if (filtro === 'mes') {
        desde = new Date(ahora.getFullYear(), ahora.getMonth(), 1, 0, 0, 0, 0);
        hasta = new Date(ahora.getFullYear(), ahora.getMonth() + 1, 0, 23, 59, 59, 999);
    } else if (filtro === 'ultimos30') {
        desde = new Date(ahora.getTime() - (30 * 24 * 60 * 60 * 1000));
        hasta = ahora;
    } else if (filtro === 'personalizado' && customDesde) {
        desde = new Date(customDesde + 'T00:00:00');
        hasta = customHasta ? new Date(customHasta + 'T23:59:59') : ahora;
    }

    // Acotar según el inicio del ciclo contable si existe
    if (fechaInicioCiclo) {
        const cicloIni = parsearFechaAvanzada(fechaInicioCiclo);
        if (cicloIni) {
            if (!desde || desde < cicloIni) {
                desde = cicloIni;
            }
        }
    }

    // Acotar según el fin del ciclo (para ciclos archivados/cerrados)
    if (fechaFinCiclo) {
        const cicloFin = parsearFechaAvanzada(fechaFinCiclo);
        if (cicloFin) {
            if (!hasta || hasta > cicloFin) {
                hasta = cicloFin;
            }
        }
    }

    return { desde, hasta };
}

function estaEnRangoDeFechas(fechaItem, desde, hasta) {
    if (!desde && !hasta) return true;
    const d = parsearFechaAvanzada(fechaItem);
    if (!d) return true; // Si no tiene fecha, incluir por defecto para no perder registros
    if (desde && d < desde) return false;
    if (hasta && d > hasta) return false;
    return true;
}

function escaparHtmlAuditoria(valor) {
    if (typeof escaparHtmlInventario === 'function') return escaparHtmlInventario(valor);
    return String(valor ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#039;');
}

function obtenerTasaBcvAuditoria() {
    if (typeof window.obtenerTasaBCVDelDia === 'function') {
        const t = Number(window.obtenerTasaBCVDelDia());
        if (Number.isFinite(t) && t > 0) return t;
    }
    const st = window.AppState || {};
    const t = Number(st.tasaDolar || st.tasaBCV || st.tasaCambio || 0);
    return Number.isFinite(t) && t > 0 ? t : 0;
}

function formatearBsAuditoria(montoUSD) {
    const tasa = obtenerTasaBcvAuditoria();
    if (!tasa) return '';
    const bs = Math.abs(Number(montoUSD) || 0) * tasa;
    const signo = Number(montoUSD) < 0 ? '-' : '';
    return `${signo}Bs. ${bs.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function calcularGananciaNetaDeVenta(venta) {
    if (!venta) return { gananciaNeta: 0, margenBruto: 0, descuentoUSD: 0 };
    const margenBruto = (venta.items || []).reduce((sum, item) => {
        const costo = obtenerCostoHistoricoProducto(item.productoId, item);
        const precio = Number(item.precio || 0);
        const cantidad = Number(item.cantidad || 0);
        return sum + ((precio - costo) * cantidad);
    }, 0);
    const descuentoUSD = Math.max(0, Number(venta.descuentoUSD) || 0);
    const gananciaNeta = Math.max(0, margenBruto - descuentoUSD);
    return { gananciaNeta, margenBruto, descuentoUSD };
}

function calcularGananciaGeneradaVentas(limiteDesde = null, limiteHasta = null) {
    const listadoVentas = Array.isArray(window.AppState?.ventas)
        ? window.AppState.ventas
        : (typeof ventas !== 'undefined' && Array.isArray(ventas) ? ventas : []);

    return listadoVentas.reduce((total, venta) => {
        if (!esVentaOTransaccionConfirmada(venta)) {
            return total;
        }
        if (!estaEnRangoDeFechas(venta.fecha || venta.fechaISO, limiteDesde, limiteHasta)) {
            return total;
        }
        const { gananciaNeta } = calcularGananciaNetaDeVenta(venta);
        return total + gananciaNeta;
    }, 0);
}

function calcularResumenPerdidasEconomicas(opciones = {}) {
    const state = window.AppState || {};
    const cicloSelId = opciones.cicloIdOverride || state.cicloSeleccionadoRecuperacion || 'actual';
    const filtroFecha = opciones.filtroFechaOverride || state.filtroFechaRecuperacion || 'todos';
    const customRange = state.rangoFechaPersonalizadoRecuperacion || { desde: '', hasta: '' };

    let fechaInicioCiclo = null;
    let fechaFinCiclo = null;
    let cicloTargetId = null;
    let cicloInfo = { id: 'actual', numero: 1, estado: 'ACTIVO', label: 'Ciclo Actual (En Curso)' };

    if (cicloSelId === 'actual') {
        const cicloAct = state.cicloRecuperacionActual || {};
        fechaInicioCiclo = cicloAct.fechaInicio || null;
        cicloTargetId = (cicloAct.id && cicloAct.id !== 'ciclo_actual') ? cicloAct.id : null;
        const sufijoAud = cicloAct.auditoriaTitulo ? ` · ${cicloAct.auditoriaTitulo}` : '';
        cicloInfo = {
            id: 'actual',
            cicloRealId: cicloTargetId,
            numero: cicloAct.numero || 1,
            fechaInicio: fechaInicioCiclo,
            estado: 'ACTIVO',
            auditoriaTitulo: cicloAct.auditoriaTitulo || '',
            notaCierre: cicloAct.notaCierre || '',
            label: `Ciclo #${cicloAct.numero || 1} (En Curso${sufijoAud})`
        };
    } else {
        const cicloHist = (state.ciclosRecuperacion || []).find(c => c.id === cicloSelId);
        if (cicloHist) {
            fechaInicioCiclo = cicloHist.fechaInicio || null;
            fechaFinCiclo = cicloHist.fechaFin || cicloHist.fechaCierre || null;
            cicloTargetId = cicloHist.id;
            const recPct = Number.isFinite(Number(cicloHist.ratioRecuperacion)) ? Number(cicloHist.ratioRecuperacion) : 100;
            const estadoTxt = (recPct >= 100 || Number(cicloHist.perdidaPendiente || 0) <= 0)
                ? '100% Recuperado'
                : `${recPct}% Recuperado · Cerrado por Auditoría`;
            cicloInfo = {
                id: cicloHist.id,
                cicloRealId: cicloHist.id,
                numero: cicloHist.numero || 1,
                fechaInicio: fechaInicioCiclo,
                fechaFin: fechaFinCiclo,
                estado: 'CERRADO',
                motivoCierre: cicloHist.motivoCierre || 'MANUAL_100',
                auditoriaTitulo: cicloHist.auditoriaTitulo || '',
                notaCierre: cicloHist.notaCierre || '',
                label: `Ciclo #${cicloHist.numero || 1} (Cerrado - ${estadoTxt})`
            };
        }
    }

    const { desde, hasta } = obtenerLimitesFiltroFecha(filtroFecha, customRange.desde, customRange.hasta, fechaInicioCiclo, fechaFinCiclo);
    const subFiltroUsuario = filtroFecha !== 'todos'
        ? obtenerLimitesFiltroFecha(filtroFecha, customRange.desde, customRange.hasta, null, null)
        : { desde: null, hasta: null };

    const listElim = Array.isArray(state.eliminaciones) ? state.eliminaciones : (typeof eliminaciones !== 'undefined' ? eliminaciones : []);
    const listCliElim = Array.isArray(state.clientesEliminados) ? state.clientesEliminados : (typeof clientesEliminados !== 'undefined' ? clientesEliminados : []);
    const listAud = Array.isArray(state.auditorias) ? state.auditorias : (typeof auditorias !== 'undefined' ? auditorias : []);
    const listProd = Array.isArray(state.productos) ? state.productos : (typeof productos !== 'undefined' ? productos : []);
    const listVentas = Array.isArray(state.ventas) ? state.ventas : (typeof ventas !== 'undefined' ? ventas : []);

    const movimientos = [];

    // 1. Pérdidas por Productos Dañados / Vencidos / Retirados
    let perdidaProductos = 0;
    listElim.forEach(e => {
        if (estaEnRangoDeFechas(e.fecha, desde, hasta)) {
            const monto = Number.isFinite(Number(e.perdidaUSD))
                ? Math.max(0, Number(e.perdidaUSD))
                : (typeof calcularPerdidaBajaProducto === 'function'
                    ? calcularPerdidaBajaProducto(e.motivo, e.cantidadRetirada, e.costo)
                    : (Number(e.cantidadRetirada || 0) * Number(e.costo || 0)));
            perdidaProductos += monto;
            movimientos.push({
                id: e.id || `elim_${Math.random()}`,
                fecha: e.fecha || new Date().toISOString(),
                tipo: 'merma',
                tipoLabel: 'Merma / Dañado',
                concepto: `${e.nombre || e.codigo || 'Producto dado de baja'} (${e.motivo || 'Dañado/Vencido'})`,
                detalle: `${Number(e.cantidadRetirada || 1)} un. retiradas del stock`,
                perdidaUSD: monto,
                gananciaUSD: 0,
                impacto: -monto
            });
        }
    });

    // 2. Deudas de Clientes Eliminados
    let deudaClientesEliminados = 0;
    listCliElim.forEach(c => {
        if (estaEnRangoDeFechas(c.fecha || c.fechaEliminacion, desde, hasta)) {
            const motivoNorm = String(c.motivo || '').toLowerCase();
            const esDuplicadoOError = motivoNorm.includes('duplicad') || 
                                      motivoNorm.includes('error') || 
                                      motivoNorm.includes('incorrect') || 
                                      motivoNorm.includes('inactivo') || 
                                      motivoNorm.includes('solicitud') ||
                                      Boolean(c.esDuplicado);

            // Si el cliente fue eliminado por datos duplicados, error de registro o sin pérdida:
            // NO genera pérdida económica alguna, ni afecta el margen de pérdidas del negocio
            if (esDuplicadoOError || Number(c.perdidaUSD) === 0) {
                return;
            }

            const monto = Math.max(0, Number(c.perdidaUSD ?? c.deudaUSD ?? 0));
            if (monto <= 0) return;

            deudaClientesEliminados += monto;
            movimientos.push({
                id: c.id || `cli_elim_${Math.random()}`,
                fecha: c.fecha || c.fechaEliminacion || new Date().toISOString(),
                tipo: 'cliente',
                tipoLabel: 'Cliente Incobrable',
                concepto: `Deuda incobrable: ${c.nombre || 'Cliente eliminado'}`,
                detalle: `Cédula/RIF: ${c.cedula || 'N/A'} - Saldo declarado incobrable`,
                perdidaUSD: monto,
                gananciaUSD: 0,
                impacto: -monto
            });
        }
    });

    // 3. Faltantes y Sobrantes en Conteo Físico (Auditorías Aplicadas)
    let perdidaFaltantes = 0;
    let sobrantesConteoUSD = 0;
    listAud.forEach(a => {
        if (!a || typeof a !== 'object') return;
        if (a.modulo === 'TRANSACCIONES' || a.accion === 'ELIMINAR_TRANSACCION') return;

        let perteneceACiclo = false;
        if (a.cicloId) {
            perteneceACiclo = Boolean(cicloTargetId && a.cicloId === cicloTargetId);
            if (perteneceACiclo && filtroFecha !== 'todos') {
                perteneceACiclo = estaEnRangoDeFechas(a.fechaAplicacionISO || a.fecha, subFiltroUsuario.desde, subFiltroUsuario.hasta);
            }
        } else {
            perteneceACiclo = estaEnRangoDeFechas(a.fechaAplicacionISO || a.fecha, desde, hasta);
        }

        if (perteneceACiclo) {
            const dif = Number(a.diferencia) || 0;
            const productoActual = listProd.find(p => p.id === a.productoId);
            const costo = Number(a.costo ?? (productoActual ? productoActual.costo : 0)) || 0;
            const cod = a.codigo || (productoActual ? productoActual.codigo : '');
            const nom = a.nombre || (productoActual ? productoActual.nombre : 'Producto auditado');

            if (dif < 0) { // Faltante de stock
                const monto = Math.abs(dif) * costo;
                perdidaFaltantes += monto;
                movimientos.push({
                    id: a.id || `aud_${Math.random()}`,
                    fecha: a.fechaAplicacionISO || a.fecha || new Date().toISOString(),
                    tipo: 'faltante',
                    tipoLabel: 'Faltante en Conteo',
                    productoId: a.productoId || '',
                    productoNombre: nom,
                    productoCodigo: cod,
                    unidades: Math.abs(dif),
                    concepto: `${cod ? `[${cod}] ` : ''}${nom}`,
                    detalle: `Stock Digital: ${a.stockAnterior || 0} → Físico: ${a.stockFisico || 0} (Faltante: ${dif} un.) · Costo: $${costo.toFixed(2)}/u`,
                    perdidaUSD: monto,
                    gananciaUSD: 0,
                    impacto: -monto
                });
            } else if (dif > 0) { // Sobrante de stock
                const monto = dif * costo;
                sobrantesConteoUSD += monto;
                movimientos.push({
                    id: a.id || `aud_${Math.random()}`,
                    fecha: a.fechaAplicacionISO || a.fecha || new Date().toISOString(),
                    tipo: 'faltante',
                    tipoLabel: 'Sobrante en Conteo',
                    productoId: a.productoId || '',
                    productoNombre: nom,
                    productoCodigo: cod,
                    unidades: dif,
                    concepto: `${cod ? `[${cod}] ` : ''}${nom}`,
                    detalle: `Stock Digital: ${a.stockAnterior || 0} → Físico: ${a.stockFisico || 0} (Sobrante: +${dif} un.) · Costo: $${costo.toFixed(2)}/u`,
                    perdidaUSD: 0,
                    gananciaUSD: monto,
                    impacto: monto
                });
            }
        }
    });

    // Los conteos físicos borrador en captura (conteosFisicos) NO afectan las pérdidas económicas
    // hasta que el administrador confirme y aplique formalmente el ajuste en AppState.auditorias.

    // 4. Ganancia Generada por Ventas Confirmadas (descontando descuentos rápidos del POS)
    let gananciaGenerada = 0;
    let descuentosAplicadosUSD = 0;
    let cantidadVentasConfirmadas = 0;
    listVentas.forEach(v => {
        if (esVentaOTransaccionConfirmada(v) && estaEnRangoDeFechas(v.fecha || v.fechaISO, desde, hasta)) {
            const { gananciaNeta, descuentoUSD } = calcularGananciaNetaDeVenta(v);
            if (descuentoUSD > 0) descuentosAplicadosUSD += descuentoUSD;

            if (gananciaNeta > 0 || descuentoUSD > 0) {
                cantidadVentasConfirmadas += 1;
                gananciaGenerada += gananciaNeta;
                const descTexto = descuentoUSD > 0 ? ` · Desc. POS -$${descuentoUSD.toFixed(2)}` : '';
                movimientos.push({
                    id: v.id || `venta_${Math.random()}`,
                    fecha: v.fecha || v.fechaISO || new Date().toISOString(),
                    tipo: 'venta',
                    tipoLabel: 'Ganancia Venta',
                    concepto: `Venta #${(v.id || '').substring(0, 8)} - ${v.clienteNombre || 'Cliente mostrador'}`,
                    detalle: `Total venta: $${Number(v.totalUSD || 0).toFixed(2)}${descTexto} | Margen neto aplicado a recuperación`,
                    perdidaUSD: 0,
                    gananciaUSD: gananciaNeta,
                    impacto: gananciaNeta
                });
            }
        }
    });

    // Ordenar movimientos cronológicamente
    movimientos.sort((a, b) => {
        const da = parsearFechaAvanzada(a.fecha) || new Date(0);
        const db = parsearFechaAvanzada(b.fecha) || new Date(0);
        return da - db;
    });

    // Calcular saldos acumulados progresivos
    let saldoAcumulado = 0;
    movimientos.forEach(m => {
        saldoAcumulado += m.impacto;
        m.saldoResultante = saldoAcumulado;
    });

    const perdidaBruta = perdidaProductos + deudaClientesEliminados + perdidaFaltantes;
    const recuperacionTotal = gananciaGenerada + sobrantesConteoUSD;
    const perdidaPendiente = Math.max(0, perdidaBruta - recuperacionTotal);
    const excedente = Math.max(0, recuperacionTotal - perdidaBruta);

    let ratioRecuperacion = 0;
    if (perdidaBruta > 0) {
        ratioRecuperacion = Math.min(100, Math.max(0, Math.round((recuperacionTotal / perdidaBruta) * 100)));
    } else if (recuperacionTotal > 0 || (perdidaProductos === 0 && deudaClientesEliminados === 0 && perdidaFaltantes === 0)) {
        ratioRecuperacion = 100;
    } else {
        ratioRecuperacion = 0;
    }

    // Texto descriptivo del rango para el badge
    let rangoTexto = 'Historial Completo';
    if (filtroFecha === 'hoy') rangoTexto = 'Hoy';
    else if (filtroFecha === 'semana') rangoTexto = 'Esta Semana';
    else if (filtroFecha === 'mes') rangoTexto = 'Este Mes';
    else if (filtroFecha === 'ultimos30') rangoTexto = 'Últimos 30 días';
    else if (filtroFecha === 'personalizado') {
        rangoTexto = customRange.desde && customRange.hasta 
            ? `${customRange.desde} al ${customRange.hasta}` 
            : 'Personalizado';
    }

    return {
        perdidaProductos,
        deudaClientesEliminados,
        perdidaFaltantes,
        sobrantesConteoUSD,
        perdidaBruta,
        gananciaGenerada,
        descuentosAplicadosUSD,
        cantidadVentasConfirmadas,
        recuperacionTotal,
        perdidaPendiente,
        ratioRecuperacion,
        excedente,
        movimientos,
        filtroFecha,
        rangoTexto,
        cicloInfo,
        limiteDesde: desde,
        limiteHasta: hasta
    };
}

// Calcula proyección estimada de recuperación con base en el ritmo de ventas confirmadas
function calcularProyeccionRecuperacion(r) {
    if (!r || r.perdidaPendiente <= 0) return null;
    const ahora = new Date();
    const listVentas = Array.isArray(window.AppState?.ventas)
        ? window.AppState.ventas
        : (typeof ventas !== 'undefined' && Array.isArray(ventas) ? ventas : []);

    let gananciaRef = r.gananciaGenerada;
    let ventasRef = r.cantidadVentasConfirmadas || 0;
    let diasTranscurridos = 1;

    if (r.cicloInfo?.fechaInicio) {
        const ini = parsearFechaAvanzada(r.cicloInfo.fechaInicio);
        if (ini) {
            diasTranscurridos = Math.max(1, (ahora.getTime() - ini.getTime()) / (1000 * 60 * 60 * 24));
        }
    }

    // Si en el ciclo actual aún no hay suficiente historial de ventas, usar ritmo de los últimos 14 días
    let fuente = 'del ciclo';
    if (gananciaRef <= 0.01 || ventasRef === 0) {
        const hace14 = new Date(ahora.getTime() - (14 * 24 * 60 * 60 * 1000));
        let g14 = 0;
        let v14 = 0;
        listVentas.forEach(v => {
            if (!esVentaOTransaccionConfirmada(v)) return;
            if (!estaEnRangoDeFechas(v.fecha || v.fechaISO, hace14, ahora)) return;
            const { gananciaNeta } = calcularGananciaNetaDeVenta(v);
            if (gananciaNeta > 0) {
                g14 += gananciaNeta;
                v14 += 1;
            }
        });
        if (g14 > 0.01 && v14 > 0) {
            gananciaRef = g14;
            ventasRef = v14;
            diasTranscurridos = 14;
            fuente = 'de los últimos 14 días';
        }
    }

    if (gananciaRef <= 0.01 || ventasRef === 0) return null;

    const gananciaDiaria = gananciaRef / Math.max(1, diasTranscurridos);
    const gananciaPorVenta = gananciaRef / ventasRef;
    const diasEstimados = Math.max(1, Math.ceil(r.perdidaPendiente / Math.max(0.01, gananciaDiaria)));
    const ventasEstimadas = Math.max(1, Math.ceil(r.perdidaPendiente / Math.max(0.01, gananciaPorVenta)));

    return {
        gananciaDiaria,
        gananciaPorVenta,
        diasEstimados,
        ventasEstimadas,
        fuente
    };
}

function renderizarNotaCicloAuditoria(r) {
    const bar = document.getElementById('audit-cycle-note-bar');
    const textEl = document.getElementById('audit-cycle-note-text');
    const editBtn = document.getElementById('audit-cycle-note-edit-btn');
    const viewEl = document.getElementById('audit-cycle-note-view');
    const editorEl = document.getElementById('audit-cycle-note-editor');
    if (!bar || !textEl) return;

    if (viewEl) viewEl.style.display = 'flex';
    if (editorEl) editorEl.style.display = 'none';

    const nota = String(r.cicloInfo?.notaCierre || '').trim();
    if (nota) {
        bar.classList.add('has-note');
        textEl.innerHTML = `<i class="fas fa-note-sticky"></i> <span><strong>Nota del Ciclo #${r.cicloInfo?.numero || 1}:</strong> ${escaparHtmlAuditoria(nota)}</span>`;
        if (editBtn) editBtn.innerHTML = '<i class="fas fa-pen"></i> <span>Editar nota</span>';
    } else {
        bar.classList.remove('has-note');
        textEl.innerHTML = `<i class="fas fa-note-sticky" style="opacity:0.65;"></i> <span style="opacity:0.85;">Sin nota registrada para el Ciclo #${r.cicloInfo?.numero || 1}.</span>`;
        if (editBtn) editBtn.innerHTML = '<i class="fas fa-pen"></i> <span>Agregar nota</span>';
    }
}

function abrirEditorNotaCiclo() {
    const r = calcularResumenPerdidasEconomicas();
    const viewEl = document.getElementById('audit-cycle-note-view');
    const editorEl = document.getElementById('audit-cycle-note-editor');
    const inputEl = document.getElementById('audit-cycle-note-input');
    if (!viewEl || !editorEl || !inputEl) return;
    inputEl.value = String(r.cicloInfo?.notaCierre || '').trim();
    viewEl.style.display = 'none';
    editorEl.style.display = 'flex';
    inputEl.focus();
}
window.abrirEditorNotaCiclo = abrirEditorNotaCiclo;

function cerrarEditorNotaCiclo() {
    const viewEl = document.getElementById('audit-cycle-note-view');
    const editorEl = document.getElementById('audit-cycle-note-editor');
    if (viewEl) viewEl.style.display = 'flex';
    if (editorEl) editorEl.style.display = 'none';
}
window.cerrarEditorNotaCiclo = cerrarEditorNotaCiclo;

function guardarNotaCicloActual() {
    const state = window.AppState || {};
    const inputEl = document.getElementById('audit-cycle-note-input');
    if (!inputEl) return;
    const nota = String(inputEl.value || '').trim().slice(0, 280);
    const cicloSelId = state.cicloSeleccionadoRecuperacion || 'actual';

    if (cicloSelId === 'actual') {
        if (!state.cicloRecuperacionActual) {
            state.cicloRecuperacionActual = { id: 'ciclo_actual', numero: 1, fechaInicio: null, estado: 'ACTIVO' };
        }
        state.cicloRecuperacionActual.notaCierre = nota;
    } else {
        const idx = (state.ciclosRecuperacion || []).findIndex(c => c.id === cicloSelId);
        if (idx >= 0) {
            state.ciclosRecuperacion[idx].notaCierre = nota;
        }
    }

    guardarCiclosRecuperacion();
    if (window.InventoryApp?.Persistence?.guardar) {
        window.InventoryApp.Persistence.guardar(true);
    }

    cerrarEditorNotaCiclo();
    renderizarResumenPerdidasEconomicas();
    if (window.InventoryApp?.showToast) {
        window.InventoryApp.showToast(nota ? 'Nota del ciclo guardada' : 'Nota del ciclo eliminada', 'success', 2600);
    }
}
window.guardarNotaCicloActual = guardarNotaCicloActual;

function formatearDeltaComparativa(actual, anterior, menorEsMejor = true) {
    const a = Number(actual) || 0;
    const b = Number(anterior) || 0;
    if (Math.abs(a - b) < 0.005) {
        return { texto: 'Igual que el anterior', clase: 'neutral', icono: 'fa-equals' };
    }
    if (b <= 0.005 && a > 0.005) {
        const clase = menorEsMejor ? 'bad' : 'good';
        const icono = menorEsMejor ? 'fa-arrow-up' : 'fa-arrow-up';
        return { texto: `+$${a.toFixed(2)} vs $0.00`, clase, icono };
    }
    const pct = Math.round(((a - b) / b) * 100);
    const subio = a > b;
    const esBueno = menorEsMejor ? !subio : subio;
    const prefijo = pct > 0 ? `+${pct}%` : `${pct}%`;
    const verbo = esBueno ? (menorEsMejor ? 'menos' : 'más') : (menorEsMejor ? 'más' : 'menos');
    return {
        texto: `${prefijo} (${verbo})`,
        clase: esBueno ? 'good' : 'bad',
        icono: subio ? 'fa-arrow-trend-up' : 'fa-arrow-trend-down'
    };
}

function renderizarComparativaCiclos(rActualSeleccionado) {
    const deltaEl = document.getElementById('audit-delta-strip');
    const tbody = document.getElementById('audit-cycles-comparison-tbody');
    const subtitleEl = document.getElementById('audit-comparison-subtitle');
    if (!deltaEl || !tbody) return;

    const state = window.AppState || {};
    const cicloSelId = state.cicloSeleccionadoRecuperacion || 'actual';
    const resumenActivo = (cicloSelId === 'actual' && rActualSeleccionado.filtroFecha === 'todos')
        ? rActualSeleccionado
        : calcularResumenPerdidasEconomicas({ cicloIdOverride: 'actual', filtroFechaOverride: 'todos' });

    const listaCiclos = [
        {
            id: 'actual',
            numero: resumenActivo.cicloInfo?.numero || 1,
            estado: 'ACTIVO',
            fechaEtiqueta: 'En curso',
            perdidaBruta: resumenActivo.perdidaBruta,
            perdidaFaltantes: resumenActivo.perdidaFaltantes,
            gananciaGenerada: resumenActivo.gananciaGenerada,
            ratioRecuperacion: resumenActivo.ratioRecuperacion,
            excedente: resumenActivo.excedente,
            perdidaPendiente: resumenActivo.perdidaPendiente,
            notaCierre: resumenActivo.cicloInfo?.notaCierre || ''
        },
        ...(state.ciclosRecuperacion || []).map(c => ({
            id: c.id,
            numero: Number(c.numero) || 1,
            estado: 'CERRADO',
            fechaEtiqueta: String(c.fechaFin || c.fechaCierre || '').substring(0, 10) || 'Cerrado',
            perdidaBruta: Number(c.perdidaBruta) || 0,
            perdidaFaltantes: Number(c.perdidaFaltantes) || 0,
            gananciaGenerada: Number(c.gananciaGenerada) || 0,
            ratioRecuperacion: Number.isFinite(Number(c.ratioRecuperacion)) ? Number(c.ratioRecuperacion) : 100,
            excedente: Number(c.excedente) || 0,
            perdidaPendiente: Number(c.perdidaPendiente) || 0,
            notaCierre: c.notaCierre || ''
        }))
    ];

    const idxActual = listaCiclos.findIndex(c => c.id === cicloSelId);
    const actualObj = idxActual >= 0 ? listaCiclos[idxActual] : listaCiclos[0];
    const prevObj = (idxActual >= 0 && idxActual + 1 < listaCiclos.length) ? listaCiclos[idxActual + 1] : null;

    if (!prevObj) {
        if (subtitleEl) subtitleEl.textContent = 'Primer ciclo registrado · Se comparará al cerrar o auditar el siguiente';
        deltaEl.innerHTML = `
            <div class="audit-delta-cell">
                <span class="audit-delta-label">Pérdidas Totales</span>
                <span class="audit-delta-val">$${actualObj.perdidaBruta.toFixed(2)}</span>
                <span class="audit-delta-trend neutral"><i class="fas fa-circle-info"></i> Ciclo base</span>
            </div>
            <div class="audit-delta-cell">
                <span class="audit-delta-label">Faltantes Conteo</span>
                <span class="audit-delta-val">$${actualObj.perdidaFaltantes.toFixed(2)}</span>
                <span class="audit-delta-trend neutral"><i class="fas fa-circle-info"></i> Sin previo</span>
            </div>
            <div class="audit-delta-cell">
                <span class="audit-delta-label">Ganancia Ventas</span>
                <span class="audit-delta-val">$${actualObj.gananciaGenerada.toFixed(2)}</span>
                <span class="audit-delta-trend neutral"><i class="fas fa-circle-info"></i> En curso</span>
            </div>
        `;
    } else {
        if (subtitleEl) {
            subtitleEl.textContent = `Ciclo #${actualObj.numero} comparado frente al Ciclo #${prevObj.numero} (${prevObj.fechaEtiqueta})`;
        }
        const dPerd = formatearDeltaComparativa(actualObj.perdidaBruta, prevObj.perdidaBruta, true);
        const dFalt = formatearDeltaComparativa(actualObj.perdidaFaltantes, prevObj.perdidaFaltantes, true);
        const dGan = formatearDeltaComparativa(actualObj.gananciaGenerada, prevObj.gananciaGenerada, false);
        deltaEl.innerHTML = `
            <div class="audit-delta-cell">
                <span class="audit-delta-label">Pérdidas vs #${prevObj.numero}</span>
                <span class="audit-delta-val">$${actualObj.perdidaBruta.toFixed(2)}</span>
                <span class="audit-delta-trend ${dPerd.clase}"><i class="fas ${dPerd.icono}"></i> ${dPerd.texto}</span>
            </div>
            <div class="audit-delta-cell">
                <span class="audit-delta-label">Faltantes vs #${prevObj.numero}</span>
                <span class="audit-delta-val">$${actualObj.perdidaFaltantes.toFixed(2)}</span>
                <span class="audit-delta-trend ${dFalt.clase}"><i class="fas ${dFalt.icono}"></i> ${dFalt.texto}</span>
            </div>
            <div class="audit-delta-cell">
                <span class="audit-delta-label">Ganancia vs #${prevObj.numero}</span>
                <span class="audit-delta-val">$${actualObj.gananciaGenerada.toFixed(2)}</span>
                <span class="audit-delta-trend ${dGan.clase}"><i class="fas ${dGan.icono}"></i> ${dGan.texto}</span>
            </div>
        `;
    }

    tbody.innerHTML = listaCiclos.slice(0, 8).map(c => {
        const esSel = c.id === cicloSelId;
        const balanceVal = c.perdidaPendiente > 0
            ? `<span style="color:#dc2626; font-weight:700;">-$${c.perdidaPendiente.toFixed(2)}</span>`
            : `<span style="color:#16a34a; font-weight:700;">+$${c.excedente.toFixed(2)}</span>`;
        const notaIcon = c.notaCierre ? ` <i class="fas fa-note-sticky" style="color:#d97706; font-size:0.7rem;" title="${escaparHtmlAuditoria(c.notaCierre)}"></i>` : '';
        const idEsc = escaparHtmlAuditoria(c.id).replace(/'/g, "\\'");
        return `
            <tr class="is-selectable ${esSel ? 'is-current-row' : ''}" onclick="cambiarCicloRecuperacion('${idEsc}')" title="Clic para consultar Ciclo #${c.numero}">
                <td><strong>#${c.numero}</strong>${notaIcon}</td>
                <td>${c.estado === 'ACTIVO' ? 'Activo' : escaparHtmlAuditoria(c.fechaEtiqueta)}</td>
                <td style="text-align:right; color:${c.perdidaBruta > 0 ? '#dc2626' : 'inherit'};">$${c.perdidaBruta.toFixed(2)}</td>
                <td style="text-align:right; color:#16a34a;">$${c.gananciaGenerada.toFixed(2)}</td>
                <td style="text-align:right;">${c.ratioRecuperacion}%</td>
                <td style="text-align:right;">${balanceVal}</td>
            </tr>
        `;
    }).join('');
}

function cambiarAlcanceTopFugas(scope) {
    if (!window.AppState) return;
    window.AppState.alcanceTopFugasRecuperacion = scope === 'historico' ? 'historico' : 'ciclo';
    renderizarTopProductosFugas();
}
window.cambiarAlcanceTopFugas = cambiarAlcanceTopFugas;

function filtrarMovimientosPorProductoFuga(nombreProducto) {
    const input = document.getElementById('audit-movements-search');
    if (input) input.value = nombreProducto;
    if (window.AppState) {
        window.AppState.busquedaHistorialRecuperacion = nombreProducto;
        window.AppState.filtroTipoHistorialRecuperacion = 'todos';
    }
    renderizarTablaMovimientosRecuperacion();
    const sec = document.getElementById('audit-movements-section');
    if (sec && typeof sec.scrollIntoView === 'function') {
        sec.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
}
window.filtrarMovimientosPorProductoFuga = filtrarMovimientosPorProductoFuga;

function renderizarTopProductosFugas(resumenActual = null) {
    const listEl = document.getElementById('audit-top-leaks-list');
    if (!listEl) return;

    const state = window.AppState || {};
    const scope = state.alcanceTopFugasRecuperacion || 'ciclo';

    document.querySelectorAll('[data-leaks-scope]').forEach(btn => {
        btn.classList.toggle('active', btn.getAttribute('data-leaks-scope') === scope);
    });

    const mapa = new Map();
    const acumular = (clave, nombre, codigo, monto, unidades, origen) => {
        if (!(monto > 0)) return;
        const k = String(clave || nombre || 'sin_id').toLowerCase().trim();
        if (!mapa.has(k)) {
            mapa.set(k, {
                nombre: nombre || 'Producto',
                codigo: codigo || '',
                totalUSD: 0,
                unidades: 0,
                mermaUSD: 0,
                faltanteUSD: 0,
                eventos: 0
            });
        }
        const item = mapa.get(k);
        item.totalUSD += monto;
        item.unidades += Number(unidades) || 0;
        item.eventos += 1;
        if (origen === 'merma') item.mermaUSD += monto;
        else item.faltanteUSD += monto;
    };

    if (scope === 'ciclo') {
        const r = resumenActual || calcularResumenPerdidasEconomicas();
        const listElim = Array.isArray(state.eliminaciones) ? state.eliminaciones : (typeof eliminaciones !== 'undefined' ? eliminaciones : []);
        listElim.forEach(e => {
            if (!estaEnRangoDeFechas(e.fecha, r.limiteDesde, r.limiteHasta)) return;
            const monto = Number.isFinite(Number(e.perdidaUSD))
                ? Math.max(0, Number(e.perdidaUSD))
                : (Number(e.cantidadRetirada || 0) * Number(e.costo || 0));
            acumular(e.productoId || e.codigo || e.nombre, e.nombre || e.codigo || 'Merma puntual', e.codigo || '', monto, e.cantidadRetirada || 1, 'merma');
        });
        (r.movimientos || []).forEach(m => {
            if (m.tipo === 'faltante' && m.perdidaUSD > 0) {
                acumular(m.productoId || m.productoCodigo || m.productoNombre || m.concepto, m.productoNombre || m.concepto, m.productoCodigo || '', m.perdidaUSD, m.unidades || 1, 'faltante');
            }
        });
    } else {
        const listElim = Array.isArray(state.eliminaciones) ? state.eliminaciones : (typeof eliminaciones !== 'undefined' ? eliminaciones : []);
        const listAud = Array.isArray(state.auditorias) ? state.auditorias : (typeof auditorias !== 'undefined' ? auditorias : []);
        const listProd = Array.isArray(state.productos) ? state.productos : (typeof productos !== 'undefined' ? productos : []);

        listElim.forEach(e => {
            const monto = Number.isFinite(Number(e.perdidaUSD))
                ? Math.max(0, Number(e.perdidaUSD))
                : (Number(e.cantidadRetirada || 0) * Number(e.costo || 0));
            acumular(e.productoId || e.codigo || e.nombre, e.nombre || e.codigo || 'Merma puntual', e.codigo || '', monto, e.cantidadRetirada || 1, 'merma');
        });

        listAud.forEach(a => {
            if (!a || a.modulo === 'TRANSACCIONES' || a.accion === 'ELIMINAR_TRANSACCION') return;
            const dif = Number(a.diferencia) || 0;
            if (dif >= 0) return;
            const prod = listProd.find(p => p.id === a.productoId);
            const costo = Number(a.costo ?? (prod ? prod.costo : 0)) || 0;
            const nom = a.nombre || (prod ? prod.nombre : 'Producto auditado');
            const cod = a.codigo || (prod ? prod.codigo : '');
            acumular(a.productoId || cod || nom, nom, cod, Math.abs(dif) * costo, Math.abs(dif), 'faltante');
        });
    }

    const ranking = [...mapa.values()].sort((a, b) => b.totalUSD - a.totalUSD).slice(0, 5);

    if (ranking.length === 0) {
        listEl.innerHTML = `
            <div class="audit-empty-insight">
                <i class="fas fa-shield-check" style="font-size:1.35rem; color:#10b981;"></i>
                <strong>Sin fugas detectadas</strong>
                <span>No hay mermas ni faltantes de productos en ${scope === 'ciclo' ? 'este ciclo' : 'el historial'}.</span>
            </div>
        `;
        return;
    }

    const maxMonto = Math.max(ranking[0].totalUSD, 0.01);
    listEl.innerHTML = ranking.map((item, i) => {
        const pct = Math.max(6, Math.round((item.totalUSD / maxMonto) * 100));
        const partes = [];
        if (item.mermaUSD > 0) partes.push(`Merma $${item.mermaUSD.toFixed(2)}`);
        if (item.faltanteUSD > 0) partes.push(`Faltante $${item.faltanteUSD.toFixed(2)}`);
        const bsTxt = formatearBsAuditoria(item.totalUSD);
        const nomEsc = escaparHtmlAuditoria(item.nombre);
        const nomArg = nomEsc.replace(/'/g, "\\'");
        const undTxt = Number.isInteger(item.unidades) ? item.unidades : Number(item.unidades).toFixed(2);
        return `
            <button type="button" class="audit-leak-row" onclick="filtrarMovimientosPorProductoFuga('${nomArg}')" title="Toca para filtrar los movimientos de este producto">
                <div class="audit-leak-top">
                    <span class="audit-leak-name">${i + 1}. ${nomEsc}</span>
                    <span class="audit-leak-amount">-$${item.totalUSD.toFixed(2)}</span>
                </div>
                <div class="audit-leak-meta">
                    <span>${undTxt} ${Number(item.unidades) === 1 ? 'un.' : 'unds'} · ${partes.join(' · ')}</span>
                    <span>${bsTxt}</span>
                </div>
                <div class="audit-leak-bar-track">
                    <div class="audit-leak-bar-fill" style="width:${pct}%;"></div>
                </div>
            </button>
        `;
    }).join('');
}

function renderizarResumenPerdidasEconomicas() {
    const r = calcularResumenPerdidasEconomicas();
    const set = (id, value, forceSign = false) => {
        const el = document.getElementById(id);
        if (!el) return;
        const num = Number(value) || 0;
        const absVal = Math.abs(num);
        const parts = absVal.toFixed(2).split('.');
        const intPart = parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, ',');
        const decPart = parts[1];
        const prefix = num < 0 ? '-$' : (forceSign && num > 0 ? '+$' : '$');
        el.innerHTML = `
            <span class="audit-currency-symbol">${prefix}</span>
            <span>${intPart}</span>
            <span class="audit-currency-cents">.${decPart}</span>
        `;
    };
    const setBs = (id, usd) => {
        const el = document.getElementById(id);
        if (!el) return;
        el.textContent = formatearBsAuditoria(usd);
    };

    set('perdidas-productos-usd', r.perdidaProductos);
    setBs('perdidas-productos-bs', r.perdidaProductos);

    set('perdidas-clientes-usd', r.deudaClientesEliminados);
    setBs('perdidas-clientes-bs', r.deudaClientesEliminados);

    set('perdidas-faltantes-usd', r.perdidaFaltantes);
    setBs('perdidas-faltantes-bs', r.perdidaFaltantes);

    const sobExtra = document.getElementById('perdidas-sobrantes-extra');
    if (sobExtra) {
        if (r.sobrantesConteoUSD > 0) {
            sobExtra.style.display = 'block';
            sobExtra.textContent = `Sobrantes: +$${r.sobrantesConteoUSD.toFixed(2)}`;
        } else {
            sobExtra.style.display = 'none';
        }
    }

    set('ganancia-generada-usd', r.gananciaGenerada);
    setBs('ganancia-generada-bs', r.gananciaGenerada);

    const descExtra = document.getElementById('ganancia-descuentos-extra');
    if (descExtra) {
        if (r.descuentosAplicadosUSD > 0) {
            descExtra.style.display = 'block';
            descExtra.textContent = `Incluye desc. POS: -$${r.descuentosAplicadosUSD.toFixed(2)}`;
        } else {
            descExtra.style.display = 'none';
        }
    }

    // Tarjeta 5 inteligente: Pérdida Pendiente vs Superávit Libre
    const pendLabel = document.getElementById('perdida-pendiente-global-label');
    const pendValEl = document.getElementById('perdida-pendiente-global-usd');
    const pendExtra = document.getElementById('perdida-pendiente-extra');
    if (r.perdidaPendiente > 0) {
        if (pendLabel) pendLabel.textContent = 'Pérdida Pendiente';
        if (pendValEl) pendValEl.className = 'audit-currency-display danger';
        set('perdida-pendiente-global-usd', r.perdidaPendiente);
        setBs('perdida-pendiente-global-bs', r.perdidaPendiente);
        if (pendExtra) pendExtra.style.display = 'none';
    } else if (r.excedente > 0) {
        if (pendLabel) pendLabel.textContent = 'Superávit Libre';
        if (pendValEl) pendValEl.className = 'audit-currency-display success';
        set('perdida-pendiente-global-usd', r.excedente, true);
        setBs('perdida-pendiente-global-bs', r.excedente);
        if (pendExtra) {
            pendExtra.style.display = 'block';
            pendExtra.className = 'audit-kpi-extra-note';
            pendExtra.textContent = 'Utilidad libre tras cubrir pérdidas';
        }
    } else {
        if (pendLabel) pendLabel.textContent = 'Pérdida Pendiente';
        if (pendValEl) pendValEl.className = 'audit-currency-display primary';
        set('perdida-pendiente-global-usd', 0);
        setBs('perdida-pendiente-global-bs', 0);
        if (pendExtra) {
            pendExtra.style.display = 'block';
            pendExtra.className = 'audit-kpi-extra-note muted';
            pendExtra.textContent = 'Sin saldo pendiente';
        }
    }

    // Barra de Progreso y Tasa de Recuperación
    const fillEl = document.getElementById('audit-recovery-progress-fill');
    if (fillEl) {
        fillEl.style.width = `${r.ratioRecuperacion}%`;
        fillEl.setAttribute('aria-valuenow', r.ratioRecuperacion);
    }

    const pctEl = document.getElementById('audit-recovery-percentage');
    if (pctEl) {
        if (r.perdidaBruta === 0 && r.recuperacionTotal === 0) {
            pctEl.textContent = '100% (Sin Pérdidas)';
        } else {
            pctEl.textContent = `${r.ratioRecuperacion}% Recuperado`;
        }
    }

    const cubiertoVentas = r.perdidaBruta > 0 ? Math.min(r.perdidaBruta, r.gananciaGenerada) : r.gananciaGenerada;
    const legendGanEl = document.getElementById('audit-legend-ganancias');
    if (legendGanEl) {
        legendGanEl.textContent = r.perdidaBruta > 0
            ? `Cubierto con Ventas ($${cubiertoVentas.toFixed(2)})`
            : `Ganancia Ventas ($${r.gananciaGenerada.toFixed(2)})`;
    }

    const sobWrap = document.getElementById('audit-legend-sobrantes-wrap');
    const sobLeg = document.getElementById('audit-legend-sobrantes');
    if (sobWrap && sobLeg) {
        if (r.sobrantesConteoUSD > 0) {
            sobWrap.style.display = 'flex';
            sobLeg.textContent = `Sobrantes Conteo (+$${r.sobrantesConteoUSD.toFixed(2)})`;
        } else {
            sobWrap.style.display = 'none';
        }
    }

    const surWrap = document.getElementById('audit-legend-surplus-wrap');
    const surLeg = document.getElementById('audit-legend-surplus');
    if (surWrap && surLeg) {
        if (r.excedente > 0) {
            surWrap.style.display = 'flex';
            const bsSur = formatearBsAuditoria(r.excedente);
            surLeg.textContent = `Superávit Libre (+$${r.excedente.toFixed(2)}${bsSur ? ' · ' + bsSur : ''})`;
        } else {
            surWrap.style.display = 'none';
        }
    }

    const legendPendEl = document.getElementById('audit-legend-pendientes');
    if (legendPendEl) {
        const bsPend = r.perdidaPendiente > 0 ? formatearBsAuditoria(r.perdidaPendiente) : '';
        legendPendEl.textContent = `Por Recuperar ($${r.perdidaPendiente.toFixed(2)}${bsPend ? ' · ' + bsPend : ''})`;
    }

    // Proyección de recuperación y tasa BCV de referencia
    const projEl = document.getElementById('audit-projection-text');
    const tasaRefEl = document.getElementById('audit-tasa-bcv-ref');
    const tasaBcv = obtenerTasaBcvAuditoria();
    if (tasaRefEl) {
        tasaRefEl.textContent = tasaBcv > 0
            ? `Tasa BCV ref.: Bs. ${tasaBcv.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
            : '';
    }
    if (projEl) {
        if (r.perdidaPendiente > 0) {
            const proy = calcularProyeccionRecuperacion(r);
            if (proy) {
                const diaTxt = proy.diasEstimados === 1 ? '1 día' : `~${proy.diasEstimados} días`;
                const ventaTxt = proy.ventasEstimadas === 1 ? '1 venta' : `~${proy.ventasEstimadas} ventas`;
                projEl.innerHTML = `<i class="fas fa-bolt" style="color:#d97706;"></i> <span>Proyección (${proy.fuente}): al ritmo de <strong>$${proy.gananciaDiaria.toFixed(2)}/día</strong>, recuperas la pérdida en <strong>${diaTxt}</strong> (${ventaTxt}).</span>`;
            } else {
                projEl.innerHTML = `<i class="fas fa-clock" style="color:#64748b;"></i> <span>Registra ventas confirmadas para proyectar en cuántos días se compensará el saldo pendiente.</span>`;
            }
        } else if (r.excedente > 0) {
            const bsEx = formatearBsAuditoria(r.excedente);
            projEl.innerHTML = `<i class="fas fa-circle-check" style="color:#10b981;"></i> <span>Balance sano · Ya cuentas con <strong>+$${r.excedente.toFixed(2)}</strong>${bsEx ? ` (${bsEx})` : ''} de superávit libre en este ciclo.</span>`;
        } else {
            projEl.innerHTML = `<i class="fas fa-shield-check" style="color:#10b981;"></i> <span>Ciclo limpio · Sin pérdidas ni saldos pendientes por recuperar.</span>`;
        }
    }

    // Badge de Estado Financiero
    const statusBadge = document.getElementById('audit-financial-status-badge');
    if (statusBadge) {
        if (r.perdidaBruta === 0) {
            statusBadge.className = 'audit-financial-status-badge healthy';
            statusBadge.innerHTML = '<i class="fas fa-circle-check"></i> <span>Sin Pérdidas Registradas</span>';
        } else if (r.perdidaPendiente <= 0) {
            statusBadge.className = 'audit-financial-status-badge healthy';
            statusBadge.innerHTML = '<i class="fas fa-circle-check"></i> <span>100% Recuperado / Sin Deuda</span>';
        } else {
            statusBadge.className = 'audit-financial-status-badge critical';
            statusBadge.innerHTML = `<i class="fas fa-triangle-exclamation"></i> <span>Balance Pendiente ($${r.perdidaPendiente.toFixed(2)})</span>`;
        }
    }

    // Botón de Reinicio de Ciclo (se habilita al 100% de recuperación)
    const btnReset = document.getElementById('btn-reiniciar-ciclo-recuperacion');
    if (btnReset) {
        const puedeReiniciar = (r.ratioRecuperacion >= 100 || r.perdidaPendiente <= 0);
        if (puedeReiniciar && r.cicloInfo.estado === 'ACTIVO') {
            btnReset.removeAttribute('disabled');
            btnReset.classList.remove('disabled');
            btnReset.innerHTML = '<i class="fas fa-rotate"></i> <span>Reiniciar Ciclo (100% Recuperado)</span>';
            btnReset.title = 'El balance está completamente recuperado. Haz clic para cerrar este ciclo y comenzar uno nuevo.';
        } else if (r.cicloInfo.estado === 'CERRADO') {
            btnReset.setAttribute('disabled', 'true');
            btnReset.classList.add('disabled');
            btnReset.innerHTML = '<i class="fas fa-lock"></i> <span>Ciclo Archivado Cerrado</span>';
            btnReset.title = 'Este ciclo ya fue cerrado y archivado en el historial.';
        } else {
            btnReset.setAttribute('disabled', 'true');
            btnReset.classList.add('disabled');
            btnReset.innerHTML = '<i class="fas fa-rotate"></i> <span>Reiniciar Ciclo (Requiere 100%)</span>';
            btnReset.title = `Aún faltan $${r.perdidaPendiente.toFixed(2)} por compensar con ventas para reiniciar el ciclo.`;
        }
    }

    // Actualizar Selector de Ciclos
    const selectCiclos = document.getElementById('audit-filtro-ciclo');
    if (selectCiclos) {
        const ciclosHist = window.AppState?.ciclosRecuperacion || [];
        const cicloAct = window.AppState?.cicloRecuperacionActual || { numero: 1 };
        const selVal = window.AppState?.cicloSeleccionadoRecuperacion || 'actual';

        const tituloAct = cicloAct.auditoriaTitulo ? ` · ${String(cicloAct.auditoriaTitulo).slice(0, 28)}` : '';
        let htmlOptions = `<option value="actual" ${selVal === 'actual' ? 'selected' : ''}>Ciclo #${cicloAct.numero || 1} (En curso - Activo${escaparHtmlAuditoria(tituloAct)})</option>`;
        ciclosHist.forEach(c => {
            const fechaTxt = (c.fechaFin || c.fechaCierre || '').substring(0, 10);
            const recPct = Number.isFinite(Number(c.ratioRecuperacion)) ? Number(c.ratioRecuperacion) : 100;
            const estadoTxt = (recPct >= 100 || Number(c.perdidaPendiente || 0) <= 0)
                ? '100% Recuperado'
                : `${recPct}% Recup. · Cerrado por Auditoría`;
            htmlOptions += `<option value="${escaparHtmlAuditoria(c.id)}" ${selVal === c.id ? 'selected' : ''}>Ciclo #${c.numero || 1} (${fechaTxt} - ${estadoTxt})</option>`;
        });
        selectCiclos.innerHTML = htmlOptions;
    }

    // Actualizar Pills de Filtro de Fechas
    const pills = document.querySelectorAll('.audit-filter-pill');
    pills.forEach(p => {
        const filtro = p.getAttribute('data-filtro');
        p.classList.toggle('active', filtro === r.filtroFecha);
    });

    const customDateBox = document.getElementById('audit-custom-dates-box');
    if (customDateBox) {
        customDateBox.style.display = r.filtroFecha === 'personalizado' ? 'flex' : 'none';
    }

    const badgeRango = document.getElementById('audit-active-filter-badge');
    if (badgeRango) {
        const evTxt = r.movimientos.length === 1 ? 'evento' : 'eventos';
        badgeRango.innerHTML = `<i class="fas fa-calendar-check"></i> Mostrando: <strong>${escaparHtmlAuditoria(r.rangoTexto)}</strong> (${r.movimientos.length} ${evTxt})`;
    }

    // Renderizar Nota de Ciclo, Comparativa entre Ciclos, Top 5 Fugas y Tabla de Movimientos
    renderizarNotaCicloAuditoria(r);
    renderizarComparativaCiclos(r);
    renderizarTopProductosFugas(r);
    renderizarTablaMovimientosRecuperacion(r);
}

// Renderiza la tabla de desglose e historial financiero
function renderizarTablaMovimientosRecuperacion(resumen = null) {
    const tbody = document.getElementById('audit-movements-tbody');
    if (!tbody) return;

    const r = resumen || calcularResumenPerdidasEconomicas();
    const tipoFiltro = window.AppState?.filtroTipoHistorialRecuperacion || 'todos';
    const busquedaRaw = String(window.AppState?.busquedaHistorialRecuperacion || '').trim();
    const busquedaNorm = typeof normalizarTextoBusqueda === 'function'
        ? normalizarTextoBusqueda(busquedaRaw)
        : busquedaRaw.toLowerCase();

    // Sincronizar visibilidad de botón limpiar búsqueda
    const btnClear = document.getElementById('audit-movements-search-clear');
    if (btnClear) btnClear.style.display = busquedaRaw ? 'inline-block' : 'none';

    // Actualizar tabs de tipo de movimiento
    document.querySelectorAll('.audit-mov-tab').forEach(t => {
        t.classList.toggle('active', t.getAttribute('data-tipo') === tipoFiltro);
    });

    // Sincronizar estado activo de tarjetas KPI clickeables
    document.querySelectorAll('.audit-balance-item[data-kpi-filter]').forEach(card => {
        const kf = card.getAttribute('data-kpi-filter');
        const activo = (tipoFiltro !== 'todos' && kf === tipoFiltro);
        card.classList.toggle('is-kpi-active', activo);
        const hint = card.querySelector('.audit-kpi-filter-hint');
        if (hint && kf !== 'todos') {
            hint.textContent = activo ? 'Activo · Ver todo' : 'Filtrar';
        }
    });

    let lista = r.movimientos;
    if (tipoFiltro !== 'todos') {
        lista = lista.filter(m => m.tipo === tipoFiltro);
    }
    if (busquedaNorm) {
        lista = lista.filter(m => {
            const texto = `${m.concepto || ''} ${m.detalle || ''} ${m.tipoLabel || ''} ${m.fecha || ''}`;
            const norm = typeof normalizarTextoBusqueda === 'function'
                ? normalizarTextoBusqueda(texto)
                : texto.toLowerCase();
            return norm.includes(busquedaNorm);
        });
    }

    if (lista.length === 0) {
        const msgBusqueda = busquedaRaw
            ? `No hay coincidencias para "${escaparHtmlAuditoria(busquedaRaw)}" en ${escaparHtmlAuditoria(r.rangoTexto)}.`
            : `No se registraron movimientos contables en el rango seleccionado (${escaparHtmlAuditoria(r.rangoTexto)}).`;
        tbody.innerHTML = `
            <tr>
                <td colspan="6" style="text-align:center; padding: 2rem 1rem; color: var(--audit-slate-400);">
                    <i class="fas fa-inbox" style="font-size:1.6rem; display:block; margin-bottom:0.5rem; opacity:0.5;"></i>
                    ${msgBusqueda}
                </td>
            </tr>
        `;
        return;
    }

    // Renderizar de más reciente a más antiguo
    const ordenada = [...lista].reverse();
    tbody.innerHTML = ordenada.map(m => {
        let badgeClass = 'merma';
        let icono = 'fa-dumpster';
        if (m.tipo === 'cliente') { badgeClass = 'cliente'; icono = 'fa-user-xmark'; }
        else if (m.tipo === 'faltante') {
            if (m.tipoLabel && m.tipoLabel.includes('Sobrante')) {
                badgeClass = 'sobrante';
                icono = 'fa-arrow-trend-up';
            } else {
                badgeClass = 'faltante';
                icono = 'fa-clipboard-question';
            }
        }
        else if (m.tipo === 'venta') { badgeClass = 'venta'; icono = 'fa-cash-register'; }

        const strFecha = m.fecha ? String(m.fecha).replace('T', ' ').substring(0, 16) : 'N/A';

        return `
            <tr>
                <td style="white-space:nowrap; font-size:0.78rem; font-family:var(--audit-font-mono); color:var(--audit-slate-500);">
                    ${escaparHtmlAuditoria(strFecha)}
                </td>
                <td>
                    <span class="audit-badge-tipo ${badgeClass}">
                        <i class="fas ${icono}"></i> ${escaparHtmlAuditoria(m.tipoLabel)}
                    </span>
                </td>
                <td>
                    <strong style="color:var(--audit-slate-800); display:block;">${escaparHtmlAuditoria(m.concepto)}</strong>
                    <small style="color:var(--audit-slate-500); font-size:0.75rem;">${escaparHtmlAuditoria(m.detalle || '')}</small>
                </td>
                <td style="text-align:right;">
                    ${m.perdidaUSD > 0 ? `<span class="audit-monto-negativo">-$${m.perdidaUSD.toFixed(2)}</span>` : '<span style="color:var(--audit-slate-400);">-</span>'}
                </td>
                <td style="text-align:right;">
                    ${m.gananciaUSD > 0 ? `<span class="audit-monto-positivo">+$${m.gananciaUSD.toFixed(2)}</span>` : '<span style="color:var(--audit-slate-400);">-</span>'}
                </td>
                <td style="text-align:right; font-family:var(--audit-font-mono); font-weight:700; color:${m.saldoResultante >= 0 ? '#16a34a' : '#dc2626'};">
                    ${m.saldoResultante >= 0 ? '+$' : '-$'}${Math.abs(m.saldoResultante).toFixed(2)}
                </td>
            </tr>
        `;
    }).join('');
}

// Handlers de Interacción para Filtros
function establecerFiltroFechaRecuperacion(tipo) {
    if (!window.AppState) return;
    window.AppState.filtroFechaRecuperacion = tipo;
    renderizarResumenPerdidasEconomicas();
}
window.establecerFiltroFechaRecuperacion = establecerFiltroFechaRecuperacion;

function aplicarRangoPersonalizadoRecuperacion() {
    if (!window.AppState) return;
    const desdeInput = document.getElementById('audit-fecha-desde');
    const hastaInput = document.getElementById('audit-fecha-hasta');
    window.AppState.filtroFechaRecuperacion = 'personalizado';
    window.AppState.rangoFechaPersonalizadoRecuperacion = {
        desde: desdeInput ? desdeInput.value : '',
        hasta: hastaInput ? hastaInput.value : ''
    };
    renderizarResumenPerdidasEconomicas();
}
window.aplicarRangoPersonalizadoRecuperacion = aplicarRangoPersonalizadoRecuperacion;

function cambiarCicloRecuperacion(cicloId) {
    if (!window.AppState) return;
    window.AppState.cicloSeleccionadoRecuperacion = cicloId;
    renderizarResumenPerdidasEconomicas();
}
window.cambiarCicloRecuperacion = cambiarCicloRecuperacion;

function cambiarTabMovimientosRecuperacion(tipo) {
    if (!window.AppState) return;
    window.AppState.filtroTipoHistorialRecuperacion = tipo;
    renderizarTablaMovimientosRecuperacion();
}
window.cambiarTabMovimientosRecuperacion = cambiarTabMovimientosRecuperacion;

function filtrarPorTarjetaKpiAuditoria(tipo) {
    if (!window.AppState) return;
    const actual = window.AppState.filtroTipoHistorialRecuperacion || 'todos';
    const siguiente = (tipo !== 'todos' && actual === tipo) ? 'todos' : tipo;
    window.AppState.filtroTipoHistorialRecuperacion = siguiente;
    renderizarTablaMovimientosRecuperacion();
    const sec = document.getElementById('audit-movements-section');
    if (sec && typeof sec.scrollIntoView === 'function') {
        sec.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
}
window.filtrarPorTarjetaKpiAuditoria = filtrarPorTarjetaKpiAuditoria;

function alBuscarMovimientosRecuperacion(valor) {
    if (!window.AppState) return;
    window.AppState.busquedaHistorialRecuperacion = String(valor || '');
    renderizarTablaMovimientosRecuperacion();
}
window.alBuscarMovimientosRecuperacion = alBuscarMovimientosRecuperacion;

function limpiarBusquedaMovimientosRecuperacion() {
    const input = document.getElementById('audit-movements-search');
    if (input) input.value = '';
    if (window.AppState) window.AppState.busquedaHistorialRecuperacion = '';
    renderizarTablaMovimientosRecuperacion();
}
window.limpiarBusquedaMovimientosRecuperacion = limpiarBusquedaMovimientosRecuperacion;

// --- SOLICITUD Y CIERRE / REINICIO DE CICLO (100% COMPLETADO) ---
function solicitarReinicioCicloRecuperacion() {
    const r = calcularResumenPerdidasEconomicas();
    if (r.ratioRecuperacion < 100 && r.perdidaPendiente > 0) {
        if (window.InventoryApp && typeof window.InventoryApp.showModal === 'function') {
            window.InventoryApp.showModal({
                title: 'Recuperación Incompleta',
                message: `La barra de recuperación aún no alcanza el 100%. Falta un saldo pendiente de $${r.perdidaPendiente.toFixed(2)} para compensar con ganancias de ventas antes de reiniciar el ciclo contable.`,
                type: 'warning'
            });
        } else {
            alert(`Aún faltan $${r.perdidaPendiente.toFixed(2)} por compensar para alcanzar el 100% recuperado.`);
        }
        return;
    }

    abrirModalInformeRecuperacion(null, true);
}
window.solicitarReinicioCicloRecuperacion = solicitarReinicioCicloRecuperacion;

// Abre el modal con el informe contable y diagrama visual interactivo
function abrirModalInformeRecuperacion(cicloData = null, modoCierre = false) {
    const r = cicloData || calcularResumenPerdidasEconomicas();
    const modal = document.getElementById('modal-informe-recuperacion');
    if (!modal) return;

    // Poblar KPIs
    const elPerdida = document.getElementById('audit-report-perdida-total');
    const elGanancia = document.getElementById('audit-report-ganancia-total');
    const elExcedente = document.getElementById('audit-report-excedente');
    const elTasa = document.getElementById('audit-report-tasa');

    if (elPerdida) elPerdida.textContent = `$${r.perdidaBruta.toFixed(2)}`;
    if (elGanancia) elGanancia.textContent = `$${r.gananciaGenerada.toFixed(2)}`;
    if (elExcedente) {
        elExcedente.textContent = `+$${r.excedente.toFixed(2)}`;
        elExcedente.className = 'val success';
    }
    if (elTasa) elTasa.textContent = `${r.ratioRecuperacion}%`;

    // Renderizar Diagrama Visual SVG en el contenedor
    renderizarDiagramaVisualRecuperacion(r);

    // Veredicto
    const verdictBox = document.getElementById('audit-report-verdict-box');
    if (verdictBox) {
        if (r.perdidaPendiente <= 0) {
            verdictBox.className = 'audit-verdict-box';
            verdictBox.innerHTML = `
                <i class="fas fa-circle-check" style="font-size:1.4rem; color:#10b981; margin-top:2px;"></i>
                <div>
                    <strong>Auditoría Contable 100% Saneada y Compensada</strong>
                    <p style="margin:4px 0 0 0;">
                        Todas las pérdidas originadas por productos dañados ($${r.perdidaProductos.toFixed(2)}), 
                        deudas incobrables ($${r.deudaClientesEliminados.toFixed(2)}) y faltantes de inventario ($${r.perdidaFaltantes.toFixed(2)}) 
                        fueron absorbidas satisfactoriamente con la ganancia neta de las ventas comerciales ($${r.gananciaGenerada.toFixed(2)}), 
                        generando un excedente neto operativo a favor del negocio de <strong>+$${r.excedente.toFixed(2)}</strong>.
                    </p>
                </div>
            `;
        } else {
            verdictBox.className = 'audit-verdict-box pending';
            verdictBox.innerHTML = `
                <i class="fas fa-clock" style="font-size:1.4rem; color:#ef4444; margin-top:2px;"></i>
                <div>
                    <strong>Balance en Proceso de Recuperación</strong>
                    <p style="margin:4px 0 0 0;">
                        Se han amortizado $${r.gananciaGenerada.toFixed(2)} del total de pérdidas ($${r.perdidaBruta.toFixed(2)}). 
                        Resta compensar un saldo de <strong>$${r.perdidaPendiente.toFixed(2)}</strong> con ventas futuras para alcanzar el 100%.
                    </p>
                </div>
            `;
        }
    }

    // Nota de cierre en modal
    const notaBox = document.getElementById('audit-close-note-box');
    const notaTextarea = document.getElementById('audit-ciclo-nota-cierre');
    if (notaTextarea) {
        notaTextarea.value = String(r.cicloInfo?.notaCierre || '').trim();
        notaTextarea.readOnly = (r.cicloInfo.estado === 'CERRADO');
    }
    if (notaBox) {
        notaBox.style.display = (r.cicloInfo.estado === 'ACTIVO' || r.cicloInfo?.notaCierre) ? 'flex' : 'none';
    }

    // Botón de Confirmar Cierre dentro del Modal
    const btnConfirmar = document.getElementById('audit-report-btn-confirmar-cierre');
    if (btnConfirmar) {
        if (r.cicloInfo.estado === 'ACTIVO' && (r.ratioRecuperacion >= 100 || r.perdidaPendiente <= 0)) {
            btnConfirmar.style.display = 'inline-flex';
        } else {
            btnConfirmar.style.display = 'none';
        }
    }

    modal.classList.add('active');
}
window.abrirModalInformeRecuperacion = abrirModalInformeRecuperacion;

function cerrarModalInformeRecuperacion() {
    const modal = document.getElementById('modal-informe-recuperacion');
    if (modal) modal.classList.remove('active');
}
window.cerrarModalInformeRecuperacion = cerrarModalInformeRecuperacion;

// Genera un diagrama gráfico SVG de alta resolución con comparación visual de barras y balance
function renderizarDiagramaVisualRecuperacion(r) {
    const wrap = document.getElementById('audit-report-diagram-svg-wrap');
    if (!wrap) return;

    const maxVal = Math.max(r.perdidaBruta, r.gananciaGenerada, r.sobrantesConteoUSD || 0, 1);
    const pDañados = (r.perdidaProductos / maxVal) * 100;
    const pDeudas = (r.deudaClientesEliminados / maxVal) * 100;
    const pFaltantes = (r.perdidaFaltantes / maxVal) * 100;
    const pSobrantes = ((r.sobrantesConteoUSD || 0) / maxVal) * 100;
    const pGanancia = (r.gananciaGenerada / maxVal) * 100;
    const descTag = (r.descuentosAplicadosUSD || 0) > 0
        ? ` <small style="font-weight:600; color:#b45309;">(incl. desc. POS -$${r.descuentosAplicadosUSD.toFixed(2)})</small>`
        : '';

    const barraSobrantes = (r.sobrantesConteoUSD || 0) > 0 ? `
            <!-- Barra Sobrantes -->
            <div>
                <div style="display:flex; justify-content:space-between; font-size:0.8rem; margin-bottom:0.25rem;">
                    <span style="font-weight:700; color:#0d9488;"><i class="fas fa-arrow-trend-up"></i> Sobrantes en Conteo Físico</span>
                    <span style="font-family:var(--audit-font-mono); font-weight:700; color:#0d9488;">+$${r.sobrantesConteoUSD.toFixed(2)}</span>
                </div>
                <div style="height:12px; background:#f1f5f9; border-radius:999px; overflow:hidden;">
                    <div style="height:100%; width:${Math.max(1, Math.min(100, pSobrantes))}%; background:#14b8a6; border-radius:999px; transition:width 0.5s ease;"></div>
                </div>
            </div>` : '';

    wrap.innerHTML = `
        <div style="display:flex; flex-direction:column; gap:1.05rem; width:100%;">
            <!-- Barra 1: Dañados y Vencidos -->
            <div>
                <div style="display:flex; justify-content:space-between; font-size:0.8rem; margin-bottom:0.25rem;">
                    <span style="font-weight:700; color:#ef4444;"><i class="fas fa-trash-can"></i> Mermas / Vencidos</span>
                    <span style="font-family:var(--audit-font-mono); font-weight:700; color:#ef4444;">$${r.perdidaProductos.toFixed(2)}</span>
                </div>
                <div style="height:12px; background:#f1f5f9; border-radius:999px; overflow:hidden;">
                    <div style="height:100%; width:${Math.max(1, pDañados)}%; background:#ef4444; border-radius:999px; transition:width 0.5s ease;"></div>
                </div>
            </div>

            <!-- Barra 2: Clientes Incobrables -->
            <div>
                <div style="display:flex; justify-content:space-between; font-size:0.8rem; margin-bottom:0.25rem;">
                    <span style="font-weight:700; color:#f59e0b;"><i class="fas fa-user-xmark"></i> Clientes Incobrables</span>
                    <span style="font-family:var(--audit-font-mono); font-weight:700; color:#f59e0b;">$${r.deudaClientesEliminados.toFixed(2)}</span>
                </div>
                <div style="height:12px; background:#f1f5f9; border-radius:999px; overflow:hidden;">
                    <div style="height:100%; width:${Math.max(1, pDeudas)}%; background:#f59e0b; border-radius:999px; transition:width 0.5s ease;"></div>
                </div>
            </div>

            <!-- Barra 3: Faltantes Físicos -->
            <div>
                <div style="display:flex; justify-content:space-between; font-size:0.8rem; margin-bottom:0.25rem;">
                    <span style="font-weight:700; color:#64748b;"><i class="fas fa-boxes-stacked"></i> Faltantes en Conteo Físico</span>
                    <span style="font-family:var(--audit-font-mono); font-weight:700; color:#64748b;">$${r.perdidaFaltantes.toFixed(2)}</span>
                </div>
                <div style="height:12px; background:#f1f5f9; border-radius:999px; overflow:hidden;">
                    <div style="height:100%; width:${Math.max(1, pFaltantes)}%; background:#64748b; border-radius:999px; transition:width 0.5s ease;"></div>
                </div>
            </div>

            ${barraSobrantes}

            <!-- Barra 4: Ganancia Neta Ventas (Compensación) -->
            <div>
                <div style="display:flex; justify-content:space-between; font-size:0.8rem; margin-bottom:0.25rem;">
                    <span style="font-weight:700; color:#10b981;"><i class="fas fa-sack-dollar"></i> Ganancia Neta Ventas${descTag}</span>
                    <span style="font-family:var(--audit-font-mono); font-weight:700; color:#10b981;">$${r.gananciaGenerada.toFixed(2)}</span>
                </div>
                <div style="height:16px; background:#f1f5f9; border-radius:999px; overflow:hidden; border:1px solid #a7f3d0;">
                    <div style="height:100%; width:${Math.max(1, Math.min(100, pGanancia))}%; background:linear-gradient(90deg, #10b981, #059669); border-radius:999px; transition:width 0.5s ease;"></div>
                </div>
            </div>

            <!-- Resumen de Cobertura -->
            <div style="display:flex; justify-content:space-between; align-items:center; background:#f8fafc; border:1px solid var(--audit-slate-200); border-radius:0.75rem; padding:0.75rem 1rem; margin-top:0.35rem;">
                <div style="display:flex; align-items:center; gap:0.5rem; font-size:0.85rem; font-weight:700;">
                    <i class="fas fa-chart-pie" style="color:var(--audit-primary);"></i>
                    <span>Tasa de Amortización Efectiva:</span>
                </div>
                <div style="font-family:var(--audit-font-mono); font-size:1.1rem; font-weight:800; color:${r.ratioRecuperacion >= 100 ? '#10b981' : '#f59e0b'};">
                    ${r.ratioRecuperacion}% Recuperado
                </div>
            </div>
        </div>
    `;
}

// Crea y activa un nuevo ciclo de recuperación automáticamente al realizar una auditoría física.
// Cierra y archiva el ciclo anterior con sus métricas reales antes de aplicar los nuevos ajustes.
function iniciarNuevoCicloPorAuditoria(opciones = {}) {
    const state = window.AppState || {};
    const {
        titulo = '',
        sesionId = null,
        sesionToken = null,
        forzarNuevo = false
    } = opciones || {};

    const cicloAct = state.cicloRecuperacionActual || { id: 'ciclo_actual', numero: 1, fechaInicio: null, estado: 'ACTIVO' };

    // Si se están aplicando varios ajustes individuales dentro de la misma toma de auditoría
    // sin que haya ocurrido ninguna venta intermedia, los agrupamos en el mismo ciclo recién creado.
    if (!forzarNuevo && sesionToken && cicloAct.sesionToken && cicloAct.sesionToken === sesionToken && cicloAct.id && cicloAct.id !== 'ciclo_actual') {
        const ventasLista = Array.isArray(state.ventas) ? state.ventas : (typeof ventas !== 'undefined' ? ventas : []);
        const inicioAct = parsearFechaAvanzada(cicloAct.fechaInicio);
        const huboVentaPosterior = inicioAct && ventasLista.some(v => {
            if (!esVentaOTransaccionConfirmada(v)) return false;
            const fv = parsearFechaAvanzada(v.fecha || v.fechaISO);
            return fv && fv > inicioAct;
        });

        if (!huboVentaPosterior) {
            if (titulo && !cicloAct.auditoriaTitulo) cicloAct.auditoriaTitulo = titulo;
            if (sesionId && !cicloAct.sesionConteoId) cicloAct.sesionConteoId = sesionId;
            state.cicloSeleccionadoRecuperacion = 'actual';
            state.filtroFechaRecuperacion = 'todos';
            guardarCiclosRecuperacion();
            return { ciclo: cicloAct, cicloCerrado: null, esNuevo: false };
        }
    }

    // Calcular métricas completas reales del ciclo activo antes de cerrarlo
    const r = calcularResumenPerdidasEconomicas({
        cicloIdOverride: 'actual',
        filtroFechaOverride: 'todos'
    });

    const ahoraMs = Date.now();
    const fechaCierreStr = new Date(ahoraMs - 1000).toISOString();
    const fechaInicioNuevaStr = new Date(ahoraMs).toISOString();

    const numeroAnterior = Number(cicloAct.numero) || (state.ciclosRecuperacion?.length || 0) + 1;
    const idAnterior = (cicloAct.id && cicloAct.id !== 'ciclo_actual')
        ? cicloAct.id
        : `ciclo_${ahoraMs - 1}`;

    const cicloCerrado = {
        id: idAnterior,
        numero: numeroAnterior,
        fechaInicio: cicloAct.fechaInicio || null,
        fechaFin: fechaCierreStr,
        fechaCierre: fechaCierreStr,
        perdidaProductos: r.perdidaProductos,
        deudaClientesEliminados: r.deudaClientesEliminados,
        perdidaFaltantes: r.perdidaFaltantes,
        perdidaBruta: r.perdidaBruta,
        gananciaGenerada: r.gananciaGenerada,
        perdidaPendiente: r.perdidaPendiente,
        excedente: r.excedente,
        ratioRecuperacion: r.ratioRecuperacion,
        estado: 'CERRADO',
        motivoCierre: 'AUDITORIA',
        auditoriaTitulo: cicloAct.auditoriaTitulo || '',
        notaCierre: cicloAct.notaCierre || '',
        sobrantesConteoUSD: r.sobrantesConteoUSD || 0,
        descuentosAplicadosUSD: r.descuentosAplicadosUSD || 0,
        cerradoPor: state.usuarioActual?.nombre || state.usuarioActual?.id || 'SuperAdmin',
        totalMovimientos: r.movimientos.length
    };

    if (!Array.isArray(state.ciclosRecuperacion)) {
        state.ciclosRecuperacion = [];
    }
    state.ciclosRecuperacion.unshift(cicloCerrado);

    const nuevoNumero = numeroAnterior + 1;
    const nuevoCiclo = {
        id: `ciclo_${ahoraMs + 1}`,
        numero: nuevoNumero,
        fechaInicio: fechaInicioNuevaStr,
        estado: 'ACTIVO',
        origen: 'AUDITORIA',
        auditoriaTitulo: String(titulo || '').trim(),
        notaCierre: '',
        sesionConteoId: sesionId || null,
        sesionToken: sesionToken || null
    };

    state.cicloRecuperacionActual = nuevoCiclo;
    state.cicloSeleccionadoRecuperacion = 'actual';
    state.filtroFechaRecuperacion = 'todos';

    guardarCiclosRecuperacion();
    if (window.InventoryApp?.Persistence?.guardar) {
        window.InventoryApp.Persistence.guardar(true);
    }

    return { ciclo: nuevoCiclo, cicloCerrado, esNuevo: true };
}
window.iniciarNuevoCicloPorAuditoria = iniciarNuevoCicloPorAuditoria;

// Confirma el reinicio del ciclo: archiva el ciclo actual y comienza uno nuevo
function confirmarReinicioCiclo() {
    const state = window.AppState || {};
    const r = calcularResumenPerdidasEconomicas({
        cicloIdOverride: 'actual',
        filtroFechaOverride: 'todos'
    });
    const ahoraMs = Date.now();
    const fechaCierreStr = new Date(ahoraMs - 1000).toISOString();
    const ahoraStr = new Date(ahoraMs).toISOString();
    const cicloAct = state.cicloRecuperacionActual || {};
    const idAnterior = (cicloAct.id && cicloAct.id !== 'ciclo_actual')
        ? cicloAct.id
        : `ciclo_${ahoraMs - 1}`;

    const notaInput = document.getElementById('audit-ciclo-nota-cierre');
    const notaCierre = notaInput
        ? String(notaInput.value || '').trim().slice(0, 280)
        : String(cicloAct.notaCierre || '').trim();

    const cicloCerrado = {
        id: idAnterior,
        numero: cicloAct.numero || (state.ciclosRecuperacion?.length || 0) + 1,
        fechaInicio: cicloAct.fechaInicio || null,
        fechaFin: fechaCierreStr,
        fechaCierre: fechaCierreStr,
        perdidaProductos: r.perdidaProductos,
        deudaClientesEliminados: r.deudaClientesEliminados,
        perdidaFaltantes: r.perdidaFaltantes,
        sobrantesConteoUSD: r.sobrantesConteoUSD || 0,
        descuentosAplicadosUSD: r.descuentosAplicadosUSD || 0,
        perdidaBruta: r.perdidaBruta,
        gananciaGenerada: r.gananciaGenerada,
        perdidaPendiente: r.perdidaPendiente,
        excedente: r.excedente,
        ratioRecuperacion: r.ratioRecuperacion,
        estado: 'CERRADO',
        motivoCierre: 'MANUAL_100',
        auditoriaTitulo: cicloAct.auditoriaTitulo || '',
        notaCierre,
        cerradoPor: state.usuarioActual?.nombre || state.usuarioActual?.id || 'SuperAdmin',
        totalMovimientos: r.movimientos.length
    };

    if (!Array.isArray(state.ciclosRecuperacion)) {
        state.ciclosRecuperacion = [];
    }
    state.ciclosRecuperacion.unshift(cicloCerrado);

    // Iniciar nuevo ciclo fresco
    const nuevoNumero = cicloCerrado.numero + 1;
    state.cicloRecuperacionActual = {
        id: `ciclo_${ahoraMs + 1}`,
        numero: nuevoNumero,
        fechaInicio: ahoraStr,
        estado: 'ACTIVO',
        origen: 'MANUAL_100'
    };
    state.cicloSeleccionadoRecuperacion = 'actual';
    state.filtroFechaRecuperacion = 'todos';

    // Persistir
    guardarCiclosRecuperacion();
    if (window.InventoryApp?.Persistence?.guardar) {
        window.InventoryApp.Persistence.guardar(true);
    }

    // Notificación sonora y visual
    if (typeof playChimeNotification === 'function') {
        try { playChimeNotification(); } catch (e) {}
    }

    cerrarModalInformeRecuperacion();

    if (window.InventoryApp && typeof window.InventoryApp.showToast === 'function') {
        window.InventoryApp.showToast(`¡Ciclo #${cicloCerrado.numero} completado y cerrado con éxito! La barra de recuperación se ha reiniciado para el Ciclo #${nuevoNumero}.`, 'success', 5000);
    } else {
        alert(`¡Ciclo #${cicloCerrado.numero} completado! La barra de recuperación se ha reiniciado con éxito.`);
    }

    renderizarResumenPerdidasEconomicas();
}
window.confirmarReinicioCiclo = confirmarReinicioCiclo;

// Exportación del informe en archivo CSV compatible al 100% con Microsoft Excel y Google Sheets
function descargarInformeRecuperacionExcel(cicloData = null) {
    const r = cicloData || calcularResumenPerdidasEconomicas();
    const ahora = new Date();
    const fechaEmision = ahora.toLocaleString('es-VE');
    const nombreCiclo = r.cicloInfo?.label || `Ciclo #${r.cicloInfo?.numero || 1}`;

    const sep = ';'; // Delimitador estándar europeo/latinoamericano para Excel
    let csv = '\uFEFF'; // UTF-8 BOM para soporte total de tildes y caracteres especiales en Excel

    csv += `INFORME CONTABLE DE AUDITORÍA FINANCIERA: PÉRDIDAS Y RECUPERACIÓN\n`;
    csv += `Sistema: Tu Bodeguita de Confianza\n`;
    csv += `Fecha de Emisión:${sep}${fechaEmision}\n`;
    csv += `Ciclo Analizado:${sep}${nombreCiclo}\n`;
    csv += `Filtro Temporal:${sep}${r.rangoTexto}\n`;
    csv += `Estado del Ciclo:${sep}${r.cicloInfo?.estado === 'CERRADO' || r.ratioRecuperacion >= 100 ? '100% RECUPERADO / SANEADO' : 'BALANCE EN PROCESO'}\n`;
    if (r.cicloInfo?.notaCierre) {
        csv += `Nota del Ciclo:${sep}"${String(r.cicloInfo.notaCierre).replace(/"/g, '""')}"\n`;
    }
    csv += `\n`;

    csv += `RESUMEN EJECUTIVO DEL BALANCE\n`;
    csv += `Concepto${sep}Monto (USD)\n`;
    csv += `Pérdidas por Mermas / Vencimientos:${sep}$${r.perdidaProductos.toFixed(2)}\n`;
    csv += `Pérdidas por Clientes Incobrables:${sep}$${r.deudaClientesEliminados.toFixed(2)}\n`;
    csv += `Pérdidas por Faltantes en Conteo Físico:${sep}$${r.perdidaFaltantes.toFixed(2)}\n`;
    csv += `TOTAL PÉRDIDAS BRUTAS:${sep}$${r.perdidaBruta.toFixed(2)}\n`;
    csv += `Sobrantes en Conteo Físico:${sep}+$${(r.sobrantesConteoUSD || 0).toFixed(2)}\n`;
    csv += `Ganancia Neta Ventas Confirmadas:${sep}$${r.gananciaGenerada.toFixed(2)}\n`;
    csv += `Descuentos Rápidos POS Aplicados:${sep}-$${(r.descuentosAplicadosUSD || 0).toFixed(2)}\n`;
    csv += `Pérdida Pendiente Final:${sep}$${r.perdidaPendiente.toFixed(2)}\n`;
    csv += `Tasa de Cobertura / Recuperación:${sep}${r.ratioRecuperacion}%\n`;
    csv += `Superávit / Excedente Libre:${sep}+$${r.excedente.toFixed(2)}\n\n`;

    csv += `HISTORIAL DETALLADO DE MOVIMIENTOS\n`;
    csv += `Fecha / Hora${sep}Tipo${sep}Concepto${sep}Detalle${sep}Pérdida Originada (-USD)${sep}Ganancia Compensada (+USD)${sep}Saldo Resultante (USD)\n`;

    r.movimientos.forEach(m => {
        const fecha = (m.fecha || '').replace('T', ' ').substring(0, 16);
        const tipo = m.tipoLabel || m.tipo;
        const concepto = `"${(m.concepto || '').replace(/"/g, '""')}"`;
        const detalle = `"${(m.detalle || '').replace(/"/g, '""')}"`;
        const perdida = m.perdidaUSD > 0 ? `-$${m.perdidaUSD.toFixed(2)}` : '$0.00';
        const ganancia = m.gananciaUSD > 0 ? `+$${m.gananciaUSD.toFixed(2)}` : '$0.00';
        const saldo = `${m.saldoResultante >= 0 ? '+$' : '-$'}${Math.abs(m.saldoResultante).toFixed(2)}`;

        csv += `${fecha}${sep}${tipo}${sep}${concepto}${sep}${detalle}${sep}${perdida}${sep}${ganancia}${sep}${saldo}\n`;
    });

    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `informe_auditoria_financiera_ciclo_${r.cicloInfo?.numero || 1}_${ahora.toISOString().substring(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
}
window.descargarInformeRecuperacionExcel = descargarInformeRecuperacionExcel;

// Impresión limpia del reporte
function imprimirReporteAuditoria(cicloData = null) {
    const r = cicloData || calcularResumenPerdidasEconomicas();
    const ventana = window.open('', '_blank', 'width=900,height=700');
    if (!ventana) return;

    const notaHtml = r.cicloInfo?.notaCierre
        ? `<p style="background:#fffbeb; border:1px solid #fde68a; padding:8px 12px; border-radius:6px; color:#78350f;"><strong>Nota del ciclo:</strong> ${escaparHtmlAuditoria(r.cicloInfo.notaCierre)}</p>`
        : '';

    ventana.document.write(`
        <!DOCTYPE html>
        <html>
        <head>
            <meta charset="utf-8">
            <title>Informe de Auditoría Financiera - Ciclo #${r.cicloInfo?.numero || 1}</title>
            <style>
                body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; padding: 24px; color: #1e293b; }
                h1 { font-size: 20px; margin: 0 0 6px 0; color: #0f172a; }
                p { margin: 4px 0; font-size: 13px; color: #64748b; }
                .grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 12px; margin: 20px 0; }
                .card { border: 1px solid #e2e8f0; border-radius: 8px; padding: 12px; background: #f8fafc; }
                .card span { font-size: 11px; font-weight: 700; text-transform: uppercase; color: #64748b; display: block; }
                .card strong { font-size: 18px; font-family: monospace; display: block; margin-top: 4px; }
                table { width: 100%; border-collapse: collapse; margin-top: 20px; font-size: 12px; }
                th, td { border: 1px solid #e2e8f0; padding: 8px 10px; text-align: left; }
                th { background: #f1f5f9; }
                .num { text-align: right; font-family: monospace; }
                .success { color: #16a34a; }
                .danger { color: #dc2626; }
            </style>
        </head>
        <body>
            <h1>Informe Contable de Auditoría Financiera: Pérdidas y Recuperación</h1>
            <p><strong>Ciclo:</strong> ${escaparHtmlAuditoria(r.cicloInfo?.label || 'Ciclo Actual')} | <strong>Rango:</strong> ${escaparHtmlAuditoria(r.rangoTexto)} | <strong>Fecha Emisión:</strong> ${new Date().toLocaleString('es-VE')}</p>
            ${notaHtml}
            <hr style="border:0; border-top:1px solid #e2e8f0; margin:16px 0;">
            <div class="grid">
                <div class="card">
                    <span>Pérdidas Totales</span>
                    <strong class="danger">$${r.perdidaBruta.toFixed(2)}</strong>
                </div>
                <div class="card">
                    <span>Ganancia Neta Ventas</span>
                    <strong class="success">$${r.gananciaGenerada.toFixed(2)}</strong>
                </div>
                <div class="card">
                    <span>Superávit Libre</span>
                    <strong class="success">+$${r.excedente.toFixed(2)}</strong>
                </div>
                <div class="card">
                    <span>Tasa de Recuperación</span>
                    <strong style="color:#2563eb;">${r.ratioRecuperacion}%</strong>
                </div>
            </div>

            <h3>Movimientos Contables Registrados</h3>
            <table>
                <thead>
                    <tr>
                        <th>Fecha</th>
                        <th>Tipo</th>
                        <th>Concepto</th>
                        <th class="num">Pérdida</th>
                        <th class="num">Ganancia</th>
                        <th class="num">Saldo</th>
                    </tr>
                </thead>
                <tbody>
                    ${r.movimientos.map(m => `
                        <tr>
                            <td>${escaparHtmlAuditoria((m.fecha || '').replace('T', ' ').substring(0, 16))}</td>
                            <td>${escaparHtmlAuditoria(m.tipoLabel)}</td>
                            <td>${escaparHtmlAuditoria(m.concepto)}</td>
                            <td class="num danger">${m.perdidaUSD > 0 ? '-$' + m.perdidaUSD.toFixed(2) : '-'}</td>
                            <td class="num success">${m.gananciaUSD > 0 ? '+$' + m.gananciaUSD.toFixed(2) : '-'}</td>
                            <td class="num">${m.saldoResultante >= 0 ? '+$' : '-$'}${Math.abs(m.saldoResultante).toFixed(2)}</td>
                        </tr>
                    `).join('')}
                </tbody>
            </table>
            <script>window.onload = function() { window.print(); };</script>
        </body>
        </html>
    `);
    ventana.document.close();
}
window.imprimirReporteAuditoria = imprimirReporteAuditoria;

// =========================================================================
// REGISTRO RÁPIDO DE MERMA O PÉRDIDA PUNTUAL DESDE AUDITORÍA FINANCIERA
// =========================================================================
let _modoPerdidaRapida = 'producto';

function abrirModalPerdidaRapida() {
    const modal = document.getElementById('modal-perdida-rapida');
    if (!modal) return;
    _modoPerdidaRapida = 'producto';

    const buscarEl = document.getElementById('ql-prod-buscar');
    const cantEl = document.getElementById('ql-prod-cantidad');
    const conceptoEl = document.getElementById('ql-puntual-concepto');
    const montoEl = document.getElementById('ql-puntual-monto');
    const comEl = document.getElementById('ql-comentario');

    if (buscarEl) buscarEl.value = '';
    if (cantEl) cantEl.value = '1';
    if (conceptoEl) conceptoEl.value = '';
    if (montoEl) montoEl.value = '';
    if (comEl) comEl.value = '';

    cambiarModoPerdidaRapida('producto');
    filtrarSelectProductosPerdidaRapida('');
    actualizarPreviewPerdidaRapida();
    modal.classList.add('active');
}
window.abrirModalPerdidaRapida = abrirModalPerdidaRapida;

function cerrarModalPerdidaRapida() {
    const modal = document.getElementById('modal-perdida-rapida');
    if (modal) modal.classList.remove('active');
}
window.cerrarModalPerdidaRapida = cerrarModalPerdidaRapida;

function cambiarModoPerdidaRapida(modo) {
    _modoPerdidaRapida = modo === 'puntual' ? 'puntual' : 'producto';
    document.querySelectorAll('[data-ql-mode]').forEach(btn => {
        btn.classList.toggle('active', btn.getAttribute('data-ql-mode') === _modoPerdidaRapida);
    });
    const pProd = document.getElementById('ql-panel-producto');
    const pPunt = document.getElementById('ql-panel-puntual');
    if (pProd) pProd.style.display = _modoPerdidaRapida === 'producto' ? 'flex' : 'none';
    if (pPunt) pPunt.style.display = _modoPerdidaRapida === 'puntual' ? 'flex' : 'none';
    actualizarPreviewPerdidaRapida();
}
window.cambiarModoPerdidaRapida = cambiarModoPerdidaRapida;

function filtrarSelectProductosPerdidaRapida(termino = '') {
    const sel = document.getElementById('ql-prod-select');
    if (!sel) return;
    const listProd = Array.isArray(window.AppState?.productos)
        ? window.AppState.productos
        : (typeof productos !== 'undefined' ? productos : []);

    const q = typeof normalizarTextoBusqueda === 'function'
        ? normalizarTextoBusqueda(termino)
        : String(termino || '').trim().toLowerCase();

    const filtrados = listProd
        .filter(p => p && Number(p.stock) > 0 && !p.esCombo)
        .filter(p => {
            if (!q) return true;
            const hay = `${p.nombre || ''} ${p.codigo || ''} ${p.categoria || ''}`;
            const norm = typeof normalizarTextoBusqueda === 'function'
                ? normalizarTextoBusqueda(hay)
                : hay.toLowerCase();
            return norm.includes(q);
        })
        .sort((a, b) => String(a.nombre || '').localeCompare(String(b.nombre || '')));

    if (filtrados.length === 0) {
        sel.innerHTML = '<option value="">Sin productos con stock disponibles</option>';
    } else {
        sel.innerHTML = filtrados.map(p => {
            const st = Number(p.stock || 0);
            const c = Number(p.costo || 0);
            return `<option value="${escaparHtmlAuditoria(p.id)}">${escaparHtmlAuditoria(p.nombre)} [${escaparHtmlAuditoria(p.codigo || '-')}] · Stock: ${st} · Costo: $${c.toFixed(2)}</option>`;
        }).join('');
    }
    actualizarPreviewPerdidaRapida();
}
window.filtrarSelectProductosPerdidaRapida = filtrarSelectProductosPerdidaRapida;

function actualizarPreviewPerdidaRapida() {
    const montoEl = document.getElementById('ql-preview-monto');
    const subEl = document.getElementById('ql-preview-sub');
    if (!montoEl || !subEl) return;

    if (_modoPerdidaRapida === 'producto') {
        const sel = document.getElementById('ql-prod-select');
        const cant = Number(document.getElementById('ql-prod-cantidad')?.value || 0);
        const listProd = Array.isArray(window.AppState?.productos)
            ? window.AppState.productos
            : (typeof productos !== 'undefined' ? productos : []);
        const p = listProd.find(item => item && String(item.id) === String(sel?.value || ''));

        if (!p || !(cant > 0)) {
            montoEl.textContent = '-$0.00';
            subEl.textContent = 'Selecciona un producto y la cantidad a retirar';
            return;
        }
        const costo = Number(p.costo || 0);
        const totalUSD = cant * costo;
        const bsTxt = formatearBsAuditoria(totalUSD);
        montoEl.textContent = `-$${totalUSD.toFixed(2)}`;
        const stockFinal = Math.max(0, Number(p.stock || 0) - cant);
        subEl.textContent = `${p.nombre} · Stock quedará en ${Number.isInteger(stockFinal) ? stockFinal : stockFinal.toFixed(2)}${bsTxt ? ' · ' + bsTxt : ''}`;
    } else {
        const monto = Math.max(0, Number(document.getElementById('ql-puntual-monto')?.value || 0));
        const bsTxt = formatearBsAuditoria(monto);
        montoEl.textContent = `-$${monto.toFixed(2)}`;
        subEl.textContent = monto > 0
            ? `Se sumará al ciclo activo${bsTxt ? ' (' + bsTxt + ')' : ''}`
            : 'Ingresa el monto de la pérdida en USD';
    }
}
window.actualizarPreviewPerdidaRapida = actualizarPreviewPerdidaRapida;

async function guardarPerdidaRapida(event) {
    if (event && typeof event.preventDefault === 'function') event.preventDefault();

    const state = window.AppState || {};
    const listProd = Array.isArray(state.productos) ? state.productos : (typeof productos !== 'undefined' ? productos : []);
    if (!Array.isArray(state.eliminaciones)) state.eliminaciones = [];
    const listElim = (typeof eliminaciones !== 'undefined' && Array.isArray(eliminaciones)) ? eliminaciones : state.eliminaciones;

    const comentario = String(document.getElementById('ql-comentario')?.value || '').trim();
    const fechaLocal = typeof obtenerFechaHoraLocal === 'function'
        ? obtenerFechaHoraLocal(new Date())
        : new Date().toISOString();

    if (_modoPerdidaRapida === 'producto') {
        const prodId = String(document.getElementById('ql-prod-select')?.value || '');
        const cantidad = Number(document.getElementById('ql-prod-cantidad')?.value || 0);
        const motivo = String(document.getElementById('ql-prod-motivo')?.value || 'Producto dañado / roto');
        const p = listProd.find(item => item && String(item.id) === prodId);

        if (!p) {
            if (window.InventoryApp?.showToast) window.InventoryApp.showToast('Selecciona un producto válido.', 'warning');
            return;
        }
        const stockAntes = Number(p.stock || 0);
        if (!(cantidad > 0) || cantidad > stockAntes) {
            if (window.InventoryApp?.showToast) window.InventoryApp.showToast(`La cantidad debe ser mayor a 0 y no superar el stock (${stockAntes}).`, 'warning');
            return;
        }

        const stockDespues = Math.max(0, Number((stockAntes - cantidad).toFixed(3)));
        const costo = Number(p.costo || 0);
        const perdidaUSD = Number((cantidad * costo).toFixed(2));

        const registro = {
            id: 'EL' + Date.now(),
            fecha: fechaLocal,
            productoId: p.id,
            codigo: p.codigo || '',
            nombre: p.nombre,
            stockAntes,
            cantidadRetirada: cantidad,
            stockDespues,
            stock: stockAntes,
            costo,
            precio: Number(p.precio || 0),
            motivo,
            comentario: comentario || 'Registrado desde Auditoría Financiera',
            perdidaUSD,
            tipo: 'Merma rápida'
        };

        listElim.push(registro);
        if (listElim !== state.eliminaciones) state.eliminaciones.push(registro);

        // Descontar stock manteniendo el producto en catálogo incluso si llega a 0
        p.stock = stockDespues;

        if (window.InventoryApp?.Firebase) {
            try {
                if (typeof window.InventoryApp.Firebase.registrarEliminacion === 'function') {
                    // Pasar productoId solo si stockDespues > 0 para evitar que registrarEliminacion elimine el documento del catálogo
                    await window.InventoryApp.Firebase.registrarEliminacion(
                        registro,
                        stockDespues > 0 ? p.id : null,
                        stockDespues > 0 ? stockDespues : null
                    );
                }
                if (stockDespues === 0 && typeof window.InventoryApp.Firebase.guardarProducto === 'function') {
                    await window.InventoryApp.Firebase.guardarProducto(p);
                }
            } catch (err) {
                console.warn('[Auditoría] Error sincronizando merma rápida:', err);
            }
        }

        if (typeof renderizarInventario === 'function') renderizarInventario();
        if (typeof renderizarPosProductos === 'function') renderizarPosProductos();
        if (typeof renderizarHistorialEliminaciones === 'function') renderizarHistorialEliminaciones();

        cerrarModalPerdidaRapida();
        renderizarResumenPerdidasEconomicas();

        if (window.InventoryApp?.showToast) {
            window.InventoryApp.showToast(`Merma registrada: ${cantidad} und(s) de ${p.nombre} (-$${perdidaUSD.toFixed(2)})`, 'success', 4000);
        }
    } else {
        const concepto = String(document.getElementById('ql-puntual-concepto')?.value || '').trim();
        const monto = Number(document.getElementById('ql-puntual-monto')?.value || 0);
        const motivo = String(document.getElementById('ql-puntual-motivo')?.value || 'Merma operativa');

        if (!concepto) {
            if (window.InventoryApp?.showToast) window.InventoryApp.showToast('Indica el concepto de la pérdida.', 'warning');
            return;
        }
        if (!(monto > 0)) {
            if (window.InventoryApp?.showToast) window.InventoryApp.showToast('Ingresa un monto mayor a $0.00.', 'warning');
            return;
        }

        const perdidaUSD = Number(monto.toFixed(2));
        const registro = {
            id: 'EL' + Date.now(),
            fecha: fechaLocal,
            productoId: null,
            codigo: 'PUNTUAL',
            nombre: concepto,
            stockAntes: 0,
            cantidadRetirada: 1,
            stockDespues: 0,
            stock: 0,
            costo: perdidaUSD,
            precio: 0,
            motivo,
            comentario: comentario || 'Pérdida puntual registrada desde Auditoría Financiera',
            perdidaUSD,
            tipo: 'Pérdida puntual'
        };

        listElim.push(registro);
        if (listElim !== state.eliminaciones) state.eliminaciones.push(registro);

        if (window.InventoryApp?.Firebase && typeof window.InventoryApp.Firebase.registrarEliminacion === 'function') {
            try {
                await window.InventoryApp.Firebase.registrarEliminacion(registro, null, null);
            } catch (err) {
                console.warn('[Auditoría] Error sincronizando pérdida puntual:', err);
            }
        }

        if (typeof renderizarHistorialEliminaciones === 'function') renderizarHistorialEliminaciones();
        cerrarModalPerdidaRapida();
        renderizarResumenPerdidasEconomicas();

        if (window.InventoryApp?.showToast) {
            window.InventoryApp.showToast(`Pérdida registrada: ${concepto} (-$${perdidaUSD.toFixed(2)})`, 'success', 4000);
        }
    }

    if (window.InventoryApp?.Persistence?.guardar) {
        window.InventoryApp.Persistence.guardar(true);
    }
}
window.guardarPerdidaRapida = guardarPerdidaRapida;

// Renderiza el historial de ajustes ya aplicados con motivo y detalle contable.
function renderizarHistorialAuditoria() {
    const tbody = document.getElementById('auditoria-historial-body');
    const mobileContainer = document.getElementById('auditoria-historial-mobile');

    const estadoPerdidas = calcularEstadoPerdidasPendientes();
    const perdidaTotalEl = document.getElementById('auditoria-perdida-total');
    if (perdidaTotalEl) {
        perdidaTotalEl.textContent = `Pérdida pendiente por faltantes: $${estadoPerdidas.totalPendiente.toFixed(2)}`;
        perdidaTotalEl.style.background = estadoPerdidas.totalPendiente > 0 ? '#fff1f2' : '#eef2f7';
        perdidaTotalEl.style.color = estadoPerdidas.totalPendiente > 0 ? 'var(--danger)' : 'var(--text-muted)';
    }

    if (!auditorias || auditorias.length === 0) {
        if (tbody) {
            tbody.innerHTML = '<tr><td colspan="8" style="text-align:center; color: var(--text-muted); padding:24px;">Aún no se han aplicado ajustes de inventario físico.</td></tr>';
        }
        if (mobileContainer) {
            mobileContainer.innerHTML = '<div style="text-align:center; color:var(--text-muted); padding:24px;">Aún no se han aplicado ajustes de inventario físico.</div>';
        }
        renderizarResumenPerdidasEconomicas();
        return;
    }

    // Filtrar estrictamente solo registros de auditorías físicas / ajustes de stock reales
    const prodsRef = Array.isArray(productos) ? productos : (AppState.productos || []);
    const auditoriasValidas = (auditorias || []).filter(a => {
        if (!a || typeof a !== 'object') return false;
        // Excluir auditorías de eliminación de transacciones u operaciones que no afectaron inventario físico
        if (a.modulo === 'TRANSACCIONES' || a.accion === 'ELIMINAR_TRANSACCION') return false;
        const tieneProd = Boolean(a.productoId || a.codigo || (a.nombre && a.nombre !== 'undefined'));
        const tieneStock = a.stockFisico !== undefined || a.stockAnterior !== undefined || a.diferencia !== undefined;
        return tieneProd && tieneStock;
    });

    if (auditoriasValidas.length === 0) {
        if (tbody) {
            tbody.innerHTML = '<tr><td colspan="8" style="text-align:center; color: var(--text-muted); padding:24px;">Aún no se han aplicado ajustes de inventario físico.</td></tr>';
        }
        if (mobileContainer) {
            mobileContainer.innerHTML = '<div style="text-align:center; color:var(--text-muted); padding:24px;">Aún no se han aplicado ajustes de inventario físico.</div>';
        }
        renderizarResumenPerdidasEconomicas();
        return;
    }

    const ordenado = [...auditoriasValidas].reverse();

    if (tbody) {
        tbody.innerHTML = ordenado.map(a => {
            const impacto = Number(estadoPerdidas.impactos.get(a.id) || 0);
            let textoPerdida = '$0.00';
            let colorPerdida = 'var(--text-muted)';

            if (impacto > 0) {
                textoPerdida = '-$' + impacto.toFixed(2);
                colorPerdida = 'var(--danger)';
            } else if (impacto < 0) {
                textoPerdida = '+$' + Math.abs(impacto).toFixed(2);
                colorPerdida = 'var(--success)';
            }

            const pRef = prodsRef.find(p => p.id === a.productoId || p.codigo === a.codigo) || null;
            const nombreProd = (a.nombre && a.nombre !== 'undefined') ? a.nombre : (pRef ? pRef.nombre : 'Producto');
            const codigoProd = (a.codigo && a.codigo !== 'undefined' && a.codigo !== '-') ? a.codigo : (pRef ? pRef.codigo : (a.productoId || '-'));
            const difNum = Number(a.diferencia || 0);

            const motivo = a.motivo || (difNum > 0 ? 'Error de conteo previo' : 'Pérdida desconocida');
            let motivoBg = '#f1f5f9';
            let motivoColor = '#475569';
            let motivoIcon = 'fa-tag';

            if (motivo.includes('Error de conteo')) {
                motivoBg = '#eff6ff';
                motivoColor = '#1d4ed8';
                motivoIcon = 'fa-rotate-left';
            } else if (motivo.includes('Mercancía no registrada')) {
                motivoBg = '#fef3c7';
                motivoColor = '#92400e';
                motivoIcon = 'fa-boxes-stacked';
            } else if (motivo.includes('Merma') || motivo.includes('Daño') || motivo.includes('Vencimiento')) {
                motivoBg = '#fee2e2';
                motivoColor = '#b91c1c';
                motivoIcon = 'fa-triangle-exclamation';
            } else if (motivo.includes('despacho') || motivo.includes('Venta')) {
                motivoBg = '#fef3c7';
                motivoColor = '#b45309';
                motivoIcon = 'fa-truck';
            }

            return `
            <tr>
                <td style="font-size:0.8rem; color:var(--text-muted);">${a.fecha || 'Sin fecha'}</td>
                <td><strong>${codigoProd}</strong></td>
                <td>
                    <div style="font-weight:600; color:var(--text-color);">${nombreProd}</div>
                    ${a.notas ? `<small style="color:var(--text-muted); font-style:italic;">"${a.notas}"</small>` : ''}
                </td>
                <td class="num" style="color:var(--text-muted);">${a.stockTeorico ?? a.stockAnterior ?? '-'}</td>
                <td class="num"><strong>${a.stockFisico ?? '-'}</strong></td>
                <td class="num" style="color: ${difNum > 0 ? 'var(--success)' : difNum < 0 ? 'var(--danger)' : 'var(--text-muted)'}; font-weight: 800;">
                    ${difNum > 0 ? '+' : ''}${difNum}
                </td>
                <td>
                    <span style="display:inline-flex; align-items:center; gap:5px; background:${motivoBg}; color:${motivoColor}; padding:4px 10px; border-radius:999px; font-size:0.75rem; font-weight:700; white-space:nowrap;">
                        <i class="fas ${motivoIcon}"></i> ${motivo}
                    </span>
                </td>
                <td class="num" style="color: ${colorPerdida}; font-weight:700;">
                    ${textoPerdida}
                </td>
            </tr>
        `;
        }).join('');
    }

    if (mobileContainer) {
        mobileContainer.innerHTML = ordenado.map(a => {
            const impacto = Number(estadoPerdidas.impactos.get(a.id) || 0);
            const pRef = prodsRef.find(p => p.id === a.productoId || p.codigo === a.codigo) || null;
            const nombreProd = (a.nombre && a.nombre !== 'undefined') ? a.nombre : (pRef ? pRef.nombre : 'Producto');
            const codigoProd = (a.codigo && a.codigo !== 'undefined' && a.codigo !== '-') ? a.codigo : (pRef ? pRef.codigo : (a.productoId || '-'));
            const difNum = Number(a.diferencia || 0);
            const motivo = a.motivo || (difNum > 0 ? 'Error de conteo previo' : 'Pérdida desconocida');
            return `
                <div style="background:var(--card-bg, #ffffff); border:1px solid var(--border-color, #e2e8f0); border-radius:12px; padding:14px; margin-bottom:10px; box-shadow:0 1px 3px rgba(0,0,0,0.05);">
                    <div style="display:flex; justify-content:space-between; align-items:flex-start; margin-bottom:6px;">
                        <div>
                            <strong style="font-size:0.95rem; color:var(--text-color);">${nombreProd}</strong>
                            <div style="font-size:0.75rem; color:var(--text-muted);">${codigoProd} · ${a.fecha || ''}</div>
                        </div>
                        <span style="font-size:1rem; font-weight:800; color:${difNum > 0 ? 'var(--success)' : 'var(--danger)'};">
                            ${difNum > 0 ? '+' : ''}${difNum} unds
                        </span>
                    </div>
                    <div style="display:flex; gap:12px; font-size:0.82rem; margin-bottom:8px;">
                        <span>Teórico: <strong>${a.stockTeorico ?? a.stockAnterior ?? '-'}</strong></span>
                        <span>Físico: <strong>${a.stockFisico ?? '-'}</strong></span>
                        <span>Impacto: <strong style="color:${impacto > 0 ? 'var(--danger)' : 'var(--success)'};">${impacto > 0 ? '-$' + impacto.toFixed(2) : impacto < 0 ? '+$' + Math.abs(impacto).toFixed(2) : '$0.00'}</strong></span>
                    </div>
                    <div style="display:inline-flex; align-items:center; gap:5px; background:#f1f5f9; color:#334155; padding:3px 8px; border-radius:6px; font-size:0.75rem; font-weight:600;">
                        <i class="fas fa-tag"></i> Motivo: ${motivo}
                    </div>
                </div>
            `;
        }).join('');
    }
}
