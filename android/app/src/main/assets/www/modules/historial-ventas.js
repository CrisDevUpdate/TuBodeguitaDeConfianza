// modules/historial-ventas.js - Historial de Ventas Diario y Acumulado (Vista Administrador)

let subtabHistorialVentasActual = 'hoy'; // 'hoy' | 'general'
let filtroHistorialCliente = '';
let filtroHistorialFechaDesde = '';
let filtroHistorialFechaHasta = '';
let filtroHistorialMetodo = 'TODOS';
let filtroHistorialEstado = 'TODOS';

// Estado de ordenamiento predeterminado: DE LA MÁS NUEVA A LA MÁS VIEJA
let ordenHistorialCampo = 'fecha'; // 'fecha' | 'id' | 'total' | 'cliente'
let ordenHistorialDireccion = 'desc'; // 'desc' (más nueva a más vieja) | 'asc' (más vieja a más nueva)
const HISTORIAL_GENERAL_PASO = 60;
let historialGeneralLimite = HISTORIAL_GENERAL_PASO;

/**
 * Extrae un valor numérico en milisegundos a partir de cualquier propiedad de fecha o timestamp de una venta
 */
function obtenerTimestampVenta(v) {
    if (!v) return 0;

    // 1. Timestamp numérico explícito
    if (typeof v.timestamp === 'number' && !isNaN(v.timestamp) && v.timestamp > 0) {
        return v.timestamp;
    }
    if (typeof v.createdAt === 'number' && !isNaN(v.createdAt) && v.createdAt > 0) {
        return v.createdAt;
    }

    // 2. Objeto Date nativo
    if (v.fecha instanceof Date) {
        return v.fecha.getTime();
    }
    if (v.createdAt instanceof Date) {
        return v.createdAt.getTime();
    }

    // 3. Firestore Timestamp (.toDate o .seconds)
    if (v.createdAt && typeof v.createdAt.toDate === 'function') {
        return v.createdAt.toDate().getTime();
    }
    if (v.creadoEn && typeof v.creadoEn.toDate === 'function') {
        return v.creadoEn.toDate().getTime();
    }
    if (v.fecha && typeof v.fecha.toDate === 'function') {
        return v.fecha.toDate().getTime();
    }
    if (v.createdAt && typeof v.createdAt.seconds === 'number') {
        return v.createdAt.seconds * 1000;
    }

    // 4. Cadena en v.fecha (e.g. "2026-09-13 11:04", "2026-09-13", ISO string)
    if (v.fecha && typeof v.fecha === 'string') {
        const str = v.fecha.trim();
        if (str && str !== '—' && str !== '-') {
            // Normalizar "YYYY-MM-DD HH:mm" a "YYYY-MM-DDTHH:mm:00" para Date.parse estándar
            const isoLike = str.includes(' ') ? str.replace(' ', 'T') : str;
            const parsedIso = Date.parse(isoLike);
            if (!isNaN(parsedIso)) {
                return parsedIso;
            }

            // Fallback Regex YYYY-MM-DD o YYYY-MM-DD HH:mm:ss
            const mIso = str.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[ T](\d{1,2}):(\d{1,2})(?::(\d{1,2}))?)?/);
            if (mIso) {
                const y = parseInt(mIso[1], 10);
                const mo = parseInt(mIso[2], 10) - 1;
                const d = parseInt(mIso[3], 10);
                const h = mIso[4] ? parseInt(mIso[4], 10) : 0;
                const mi = mIso[5] ? parseInt(mIso[5], 10) : 0;
                const s = mIso[6] ? parseInt(mIso[6], 10) : 0;
                return new Date(y, mo, d, h, mi, s).getTime();
            }

            // Formato DD/MM/YYYY o DD-MM-YYYY HH:mm
            const mLat = str.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})(?:[ T](\d{1,2}):(\d{1,2})(?::(\d{1,2}))?)?/);
            if (mLat) {
                const d = parseInt(mLat[1], 10);
                const mo = parseInt(mLat[2], 10) - 1;
                const y = parseInt(mLat[3], 10);
                const h = mLat[4] ? parseInt(mLat[4], 10) : 0;
                const mi = mLat[5] ? parseInt(mLat[5], 10) : 0;
                const s = mLat[6] ? parseInt(mLat[6], 10) : 0;
                return new Date(y, mo, d, h, mi, s).getTime();
            }
        }
    }

    // 5. Cadena en v.createdAt
    if (typeof v.createdAt === 'string') {
        const parsed = Date.parse(v.createdAt);
        if (!isNaN(parsed)) return parsed;
    }

    // 6. Si el ID contiene timestamp de milisegundos (ej: TX_1726200000)
    if (v.id) {
        const matchTx = String(v.id).match(/TX_(\d{10,13})/);
        if (matchTx) {
            const num = parseInt(matchTx[1], 10);
            return num < 10000000000 ? num * 1000 : num;
        }
    }

    return 0;
}

/**
 * Extrae el número secuencial de pedido/venta para desempates (e.g. CRE_17_2403 -> 17)
 */
function extraerNumeroSecuencialVenta(id) {
    if (!id) return 0;
    const str = String(id);
    const mPrefix = str.match(/(?:CRE_|PED_|V_?|VENTA_?)(\d+)/i);
    if (mPrefix) {
        return parseInt(mPrefix[1], 10);
    }
    const mAny = str.match(/\d+/);
    return mAny ? parseInt(mAny[0], 10) : 0;
}

/**
 * Comparador cronológico de más nueva a más vieja (Descendente)
 */
function compararVentasMasNuevaAMasVieja(a, b) {
    const tsA = obtenerTimestampVenta(a);
    const tsB = obtenerTimestampVenta(b);

    // Mayor timestamp va primero (más reciente primero)
    if (tsB !== tsA) {
        return tsB - tsA;
    }

    // Desempate por número de correlativo de venta (mayor correlativo es más nuevo)
    const numA = extraerNumeroSecuencialVenta(a.id);
    const numB = extraerNumeroSecuencialVenta(b.id);
    if (numB !== numA) {
        return numB - numA;
    }

    // Desempate alfanumérico secundario
    return String(b.id || '').localeCompare(String(a.id || ''));
}

/**
 * Ordena un listado de ventas según el campo y dirección configurados
 */
function ordenarListadoVentas(lista, campo = ordenHistorialCampo, direccion = ordenHistorialDireccion) {
    if (!Array.isArray(lista)) return [];
    const copia = [...lista];

    copia.sort((a, b) => {
        let resultado = 0;

        if (campo === 'fecha') {
            resultado = compararVentasMasNuevaAMasVieja(a, b);
            return direccion === 'desc' ? resultado : -resultado;
        } else if (campo === 'id') {
            const numA = extraerNumeroSecuencialVenta(a.id);
            const numB = extraerNumeroSecuencialVenta(b.id);
            resultado = (numB !== numA) ? (numB - numA) : String(b.id || '').localeCompare(String(a.id || ''));
            return direccion === 'desc' ? resultado : -resultado;
        } else if (campo === 'total') {
            const totA = Number(a.total || 0);
            const totB = Number(b.total || 0);
            resultado = totB - totA;
            return direccion === 'desc' ? resultado : -resultado;
        } else if (campo === 'cliente') {
            const nomA = (a.clienteNombre || a.clienteId || '').toLowerCase();
            const nomB = (b.clienteNombre || b.clienteId || '').toLowerCase();
            resultado = nomA.localeCompare(nomB);
            return direccion === 'asc' ? resultado : -resultado;
        }

        // Por defecto: Más nueva a más vieja
        return compararVentasMasNuevaAMasVieja(a, b);
    });

    return copia;
}

/**
 * Cambia el campo de ordenamiento al hacer clic en un encabezado de columna
 */
function cambiarOrdenHistorialVentas(campo) {
    if (ordenHistorialCampo === campo) {
        ordenHistorialDireccion = (ordenHistorialDireccion === 'desc') ? 'asc' : 'desc';
    } else {
        ordenHistorialCampo = campo;
        ordenHistorialDireccion = (campo === 'cliente') ? 'asc' : 'desc';
    }
    renderizarHistorialVentasAdmin();
}

/**
 * Cambia el ordenamiento desde el menú selector de opciones
 */
function cambiarOrdenHistorialVentasDesdeSelect(valor) {
    if (!valor) return;
    const [campo, direccion] = valor.split('-');
    if (campo && direccion) {
        ordenHistorialCampo = campo;
        ordenHistorialDireccion = direccion;
        renderizarHistorialVentasAdmin();
    }
}

/**
 * Actualiza los íconos de orden en la cabecera de la tabla
 */
function actualizarIconosOrdenHistorial() {
    const iconos = {
        'sort-icon-fecha': 'fecha',
        'sort-icon-id': 'id',
        'sort-icon-cliente': 'cliente',
        'sort-icon-total': 'total'
    };

    Object.entries(iconos).forEach(([idElem, campo]) => {
        const el = document.getElementById(idElem);
        if (!el) return;
        if (ordenHistorialCampo === campo) {
            el.className = ordenHistorialDireccion === 'desc'
                ? 'fas fa-arrow-down-wide-short'
                : 'fas fa-arrow-up-short-wide';
            el.style.color = 'var(--primary-accent)';
            el.style.opacity = '1';
        } else {
            el.className = 'fas fa-sort';
            el.style.color = '';
            el.style.opacity = '0.4';
        }
    });

    const selector = document.getElementById('historial-selector-orden');
    if (selector) {
        selector.value = `${ordenHistorialCampo}-${ordenHistorialDireccion}`;
    }
}

/**
 * Obtiene la fecha actual en formato YYYY-MM-DD
 */
function obtenerFechaHoyISO() {
    const ahora = new Date();
    const anio = ahora.getFullYear();
    const mes = String(ahora.getMonth() + 1).padStart(2, '0');
    const dia = String(ahora.getDate()).padStart(2, '0');
    return `${anio}-${mes}-${dia}`;
}

/**
 * Cambia entre la pestaña "Ventas de Hoy" y "Historial General"
 */
function cambiarSubTabHistorialVentas(subtab) {
    subtabHistorialVentasActual = subtab;
    
    const btnHoy = document.getElementById('tab-historial-hoy');
    const btnGeneral = document.getElementById('tab-historial-general');
    const viewHoy = document.getElementById('subview-historial-hoy');
    const viewGeneral = document.getElementById('subview-historial-general');

    if (btnHoy) btnHoy.classList.toggle('active', subtab === 'hoy');
    if (btnGeneral) btnGeneral.classList.toggle('active', subtab === 'general');

    if (viewHoy) viewHoy.style.display = (subtab === 'hoy') ? 'block' : 'none';
    if (viewGeneral) viewGeneral.style.display = (subtab === 'general') ? 'block' : 'none';

    renderizarHistorialVentasAdmin();
}

/**
 * Renderiza el módulo completo de Historial de Ventas para el Administrador
 */
function renderizarHistorialVentasAdmin() {
    // Cuando el usuario abre el historial de ventas, se marca como revisado
    // para que la notificación de ventas vuelva a cero
    marcarHistorialVentasRevisado();

    // Normalizar fechas de todas las ventas para resolver desfases de zona horaria UTC
    if (typeof normalizarTodasLasVentas === 'function') {
        normalizarTodasLasVentas();
    }

    // Filtrar ventas reales y válidas (excluyendo documentos de control o no-ventas)
    const ventas = (AppState.ventas || []).filter(v => {
        if (!v || !v.id) return false;
        const idLower = String(v.id).trim().toLowerCase();
        return idLower !== 'pagosporverificar' && idLower !== 'app_state' && idLower !== 'config' && idLower !== 'global';
    });

    const tasa = Number(AppState.tasaActiva || AppState.tasaUSD_BCV || 0);
    const fechaHoy = (typeof window.obtenerFechaHoyISO === 'function') ? window.obtenerFechaHoyISO() : obtenerFechaHoyISO();

    // 1. Filtrar ventas de hoy
    const ventasHoy = ventas.filter(v => {
        const f = String(v.fecha || '').trim();
        return f.startsWith(fechaHoy);
    });

    // 2. Calcular KPIs de Ventas (SOLO transacciones y ventas confirmadas)
    let totalVentasHoyUSD = 0;
    let totalVentasHoyVES = 0;
    let totalCreditoHoyUSD = 0;
    let totalCreditoHoyVES = 0;
    let totalVentasHistoricoUSD = 0;
    let totalVentasCreditoUSD = 0;
    let totalVentasContadoUSD = 0;
    let totalGananciaHistoricaUSD = 0;
    let totalGananciaHoyUSD = 0;

    const calcularGananciaVentaHist = (venta) => {
        if (!venta) return 0;
        if (typeof window.calcularGananciaNetaDeVenta === 'function') {
            const res = window.calcularGananciaNetaDeVenta(venta);
            if (res && Number.isFinite(Number(res.gananciaNeta))) return Math.max(0, Number(res.gananciaNeta));
        }
        const catalogo = Array.isArray(AppState?.productos) ? AppState.productos : [];
        const margenBruto = (Array.isArray(venta.items) ? venta.items : []).reduce((sum, item) => {
            if (!item) return sum;
            let costo = Number.isFinite(Number(item.costo)) && item.costo !== '' && item.costo !== null ? Number(item.costo) : NaN;
            if (!Number.isFinite(costo)) {
                const prod = catalogo.find(p => p && (
                    (item.productoId && p.id === item.productoId) ||
                    (item.nombre && p.nombre && String(p.nombre).trim().toLowerCase() === String(item.nombre).trim().toLowerCase())
                ));
                costo = prod && Number.isFinite(Number(prod.costo)) ? Number(prod.costo) : 0;
            }
            const precio = Number(item.precio ?? item.precioUnitario ?? 0);
            const cantidad = Number(item.cantidad ?? 1);
            return sum + ((precio - costo) * cantidad);
        }, 0);
        const descuentoUSD = Math.max(0, Number(venta.descuentoUSD) || 0);
        return Math.max(0, margenBruto - descuentoUSD);
    };

    ventas.forEach(v => {
        const total = Number(v.total || 0);
        const esCredito = Boolean(v.tipo === 'Crédito' || v.tipo === 'credito' || v.tipoPago === 'Crédito' || v.tipoPago === 'credito' || v.metodoPago === 'Crédito' || v.modalidad === 'CREDITO' || v.esCredito === true || String(v.id || '').toUpperCase().startsWith('CRE_') || v.referencia === 'CRÉDITO-REGISTRADO' || String(v.referencia || '').toLowerCase().includes('crédito') || String(v.metodoDetalle || '').toLowerCase().includes('crédito'));
        const esConf = typeof window.esVentaOTransaccionConfirmada === 'function'
            ? window.esVentaOTransaccionConfirmada(v)
            : (v.confirmada === true && !['PENDIENTE', 'PENDIENTE_CONFIRMACION', 'PENDIENTE_VERIFICACION', 'POR_VERIFICAR', 'CONFIRMANDO', 'FALLIDO', 'RECHAZADO', 'CANCELADO'].includes(String(v.estado || '').toUpperCase()));

        if (esCredito) {
            // Ventas a crédito acumuladas (si no fueron rechazadas ni canceladas)
            if (v.estado !== 'RECHAZADO' && v.estado !== 'CANCELADO') {
                totalVentasCreditoUSD += total;
                totalVentasHistoricoUSD += total;
                totalGananciaHistoricaUSD += calcularGananciaVentaHist(v);
            }
        } else {
            // Ventas de contado/pagos: ÚNICAMENTE se suman al histórico si la transacción fue CONFIRMADA
            if (esConf) {
                totalVentasContadoUSD += total;
                totalVentasHistoricoUSD += total;
                totalGananciaHistoricaUSD += calcularGananciaVentaHist(v);
            }
        }
    });

    // "Ventas de hoy" sólo se suma cuando el cliente paga (contado/pagado) Y LA TRANSACCIÓN ESTÁ CONFIRMADA.
    // Si sólo sacó a crédito, no se suma a ventas de hoy, sino a "Total Ventas a crédito" y "Crédito de Hoy".
    // Si la transacción está por verificar o pendiente de validación, NO se suma a ventas de hoy hasta que sea aprobada.
    let pedidosProcesadosHoy = 0;
    ventasHoy.forEach(v => {
        const total = Number(v.total || 0);
        const esCredito = (v.tipo === 'Crédito' || v.tipoPago === 'Crédito' || v.esCredito === true);
        const totalV = Number(v.totalVES || 0) || (tasa > 0 ? (total * tasa) : 0);
        const esConf = typeof window.esVentaOTransaccionConfirmada === 'function'
            ? window.esVentaOTransaccionConfirmada(v)
            : (v.confirmada === true && !['PENDIENTE', 'PENDIENTE_CONFIRMACION', 'PENDIENTE_VERIFICACION', 'POR_VERIFICAR', 'CONFIRMANDO', 'FALLIDO', 'RECHAZADO', 'CANCELADO'].includes(String(v.estado || '').toUpperCase()));

        if (esCredito) {
            if (v.estado !== 'RECHAZADO' && v.estado !== 'CANCELADO') {
                totalCreditoHoyUSD += total;
                totalCreditoHoyVES += totalV;
                totalGananciaHoyUSD += calcularGananciaVentaHist(v);
                pedidosProcesadosHoy++;
            }
        } else {
            // Venta de contado: SOLO suma si está plenamente confirmada
            if (esConf) {
                totalVentasHoyUSD += total;
                totalVentasHoyVES += totalV;
                totalGananciaHoyUSD += calcularGananciaVentaHist(v);
                pedidosProcesadosHoy++;
            }
        }
    });

    // Actualizar elementos de KPI en UI
    const kpiHoyUSD = document.getElementById('kpi-ventas-hoy-usd');
    const kpiHoyVES = document.getElementById('kpi-ventas-hoy-ves');
    const kpiCreditoHoyUSD = document.getElementById('kpi-ventas-credito-hoy-usd');
    const kpiCreditoHoyVES = document.getElementById('kpi-ventas-credito-hoy-ves');
    const kpiHoyCant = document.getElementById('kpi-ventas-hoy-cant');
    const kpiHistUSD = document.getElementById('kpi-ventas-historico-usd');
    const kpiCreditoUSD = document.getElementById('kpi-ventas-credito-usd');
    const kpiGananciaHoyUSD = document.getElementById('kpi-ganancia-real-hoy-usd');
    const kpiGananciaTotalSub = document.getElementById('kpi-ganancia-real-total-sub');
    const badgeHoy = document.getElementById('badge-ventas-hoy-count');

    if (kpiHoyUSD) kpiHoyUSD.textContent = `$${totalVentasHoyUSD.toFixed(2)}`;
    if (kpiHoyVES) kpiHoyVES.textContent = `Bs. ${totalVentasHoyVES.toFixed(2)}`;
    if (kpiCreditoHoyUSD) kpiCreditoHoyUSD.textContent = `$${totalCreditoHoyUSD.toFixed(2)}`;
    if (kpiCreditoHoyVES) kpiCreditoHoyVES.textContent = `Bs. ${totalCreditoHoyVES.toFixed(2)}`;
    if (kpiHoyCant) kpiHoyCant.textContent = pedidosProcesadosHoy;
    if (kpiHistUSD) kpiHistUSD.textContent = `$${totalVentasHistoricoUSD.toFixed(2)}`;
    if (kpiCreditoUSD) kpiCreditoUSD.textContent = `$${totalVentasCreditoUSD.toFixed(2)}`;
    if (kpiGananciaHoyUSD) kpiGananciaHoyUSD.textContent = `$${totalGananciaHoyUSD.toFixed(2)}`;
    if (kpiGananciaTotalSub) kpiGananciaTotalSub.textContent = `Acumulado: $${totalGananciaHistoricaUSD.toFixed(2)}`;
    // El badge de la barra de navegación se actualiza a continuación con ventas no revisadas
    actualizarBadgeVentasHoy();

    // 3. Renderizar Tabla y Mobile List de Ventas de Hoy
    const tbodyHoy = document.getElementById('ventas-hoy-body');
    const mobileListHoy = document.getElementById('ventas-hoy-mobile-list');

    const ventasHoyOrdenadas = (ventasHoy.length > 0) ? [...ventasHoy].sort(compararVentasMasNuevaAMasVieja) : [];

    if (tbodyHoy) {
        if (ventasHoyOrdenadas.length === 0) {
            tbodyHoy.innerHTML = `
                <tr>
                    <td colspan="7" style="text-align:center; padding:30px; color:var(--text-muted);">
                        <i class="fas fa-calendar-day" style="font-size:2rem; margin-bottom:8px; opacity:0.4; display:block;"></i>
                        No se han procesado compras ni ventas el día de hoy (${fechaHoy}).
                    </td>
                </tr>
            `;
        } else {
            tbodyHoy.innerHTML = ventasHoyOrdenadas.map((v, idx) => {
                const totalUSD = Number(v.total || 0);
                const totalVES = Number(v.totalVES || 0) || (tasa > 0 ? (totalUSD * tasa) : 0);
                const rawHora = v.fecha ? v.fecha.split(' ')[1] || v.fecha : '—';
                const hora = (typeof formatearHoraLegible === 'function') ? formatearHoraLegible(rawHora) : rawHora;
                const itemsCount = Array.isArray(v.items) ? v.items.reduce((s, i) => s + Number(i.cantidad || 1), 0) : 1;
                const itemsDetalle = Array.isArray(v.items) 
                    ? v.items.map(i => `${i.cantidad}x ${i.nombre}`).join(', ')
                    : 'Detalle de productos';
                
                const metodo = v.tipo || v.tipoPago || 'Crédito';
                const esCredito = (metodo === 'Crédito');
                const badgeMetodo = esCredito
                    ? '<span class="badge-status-pill badge-warning" style="font-weight:700;"><i class="fas fa-hand-holding-dollar"></i> Crédito / Fiado</span>'
                    : `<span class="badge-status-pill badge-success" style="font-weight:700;"><i class="fas fa-money-bill-wave"></i> ${metodo}</span>`;

                const clienteNom = v.clienteNombre || (v.clienteId ? (AppState.clientes.find(c => c.id === v.clienteId)?.nombre || v.clienteId) : 'Cliente General');

                const esConf = typeof window.esVentaOTransaccionConfirmada === 'function'
                    ? window.esVentaOTransaccionConfirmada(v)
                    : (v.confirmada === true || (!['PENDIENTE', 'PENDIENTE_CONFIRMACION', 'PENDIENTE_VERIFICACION', 'CONFIRMANDO', 'FALLIDO'].includes(String(v.estado || '').toUpperCase())));

                return `
                    <tr>
                        <td style="font-weight:700; color:var(--primary-accent);">
                            #${v.id}
                        </td>
                        <td>
                            <i class="far fa-clock" style="color:var(--text-muted); margin-right:4px;"></i>
                            <strong style="font-size:0.88rem;">${hora}</strong>
                        </td>
                        <td>
                            <div style="font-weight:600;">${clienteNom}</div>
                            <small style="color:var(--text-muted); font-size:0.75rem;">ID: ${v.clienteId || 'N/A'}</small>
                        </td>
                        <td>
                            <span style="font-weight:600;">${itemsCount} unid.</span>
                            <small style="display:block; color:var(--text-muted); font-size:0.75rem; max-width:220px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;" title="${itemsDetalle}">
                                ${itemsDetalle}
                            </small>
                        </td>
                        <td>${badgeMetodo}</td>
                        <td class="num" style="font-weight:700;">
                            <div style="color:var(--text-main);">$${totalUSD.toFixed(2)}</div>
                            <small style="color:#16a34a; font-size:0.78rem;">Bs. ${totalVES.toFixed(2)}</small>
                        </td>
                        <td style="text-align:center;">
                            <div style="display:inline-flex; align-items:center; gap:6px; justify-content:center;">
                                ${esConf ? `
                                    <span class="badge-status-pill badge-success" style="font-size:0.72rem; padding:3px 8px; font-weight:700;" title="Transacción confirmada">
                                        <i class="fas fa-check-circle"></i> Confirmado
                                    </span>
                                ` : `
                                    <span class="badge-status-pill badge-warning" style="font-size:0.72rem; padding:3px 8px; font-weight:700;" title="Pendiente de validación en Usuarios & Aprobación">
                                        <i class="fas fa-clock"></i> Pendiente
                                    </span>
                                `}
                                <button type="button" class="btn btn-sm" onclick="abrirReciboVenta('${v.id}')" title="Ver o enviar recibo digital por WhatsApp" style="background:#ecfdf5; color:#047857; border:1px solid #a7f3d0; padding:4px 8px; border-radius:6px;">
                                    <i class="fas fa-receipt"></i>
                                </button>
                                <button type="button" class="btn btn-sm btn-outline" onclick="abrirModalDetalleVenta('${v.id}')" title="Ver detalle de la venta">
                                    <i class="fas fa-eye"></i>
                                </button>
                                ${!String(v.id).startsWith('V_FIADO_') ? `
                                    <button type="button" class="btn btn-sm btn-outline-danger" onclick="deshacerVentaCompra('${v.id}', '${v.clienteId}')" title="Deshacer / Anular esta compra" style="color:#dc2626; border-color:#fca5a5; background:#fef2f2; padding:4px 8px; border-radius:6px;">
                                        <i class="fas fa-rotate-left"></i>
                                    </button>
                                ` : ''}
                            </div>
                        </td>
                    </tr>
                `;
            }).join('');
        }
    }

    if (mobileListHoy) {
        if (ventasHoyOrdenadas.length === 0) {
            mobileListHoy.innerHTML = `
                <div class="card" style="text-align:center; padding:30px 16px; color:var(--text-muted);">
                    <i class="fas fa-calendar-day" style="font-size:2rem; margin-bottom:8px; opacity:0.4; display:block;"></i>
                    No se han procesado compras ni ventas el día de hoy (${fechaHoy}).
                </div>
            `;
        } else {
            mobileListHoy.innerHTML = ventasHoyOrdenadas.map(v => {
                const totalUSD = Number(v.total || 0);
                const totalVES = Number(v.totalVES || 0) || (tasa > 0 ? (totalUSD * tasa) : 0);
                const rawHora = v.fecha ? v.fecha.split(' ')[1] || v.fecha : '—';
                const hora = (typeof formatearHoraLegible === 'function') ? formatearHoraLegible(rawHora) : rawHora;
                const itemsCount = Array.isArray(v.items) ? v.items.reduce((s, i) => s + Number(i.cantidad || 1), 0) : 1;
                const esCredito = Boolean(v.tipo === 'Crédito' || v.tipo === 'credito' || v.tipoPago === 'Crédito' || v.tipoPago === 'credito' || v.metodoPago === 'Crédito' || v.modalidad === 'CREDITO' || v.esCredito === true || String(v.id || '').toUpperCase().startsWith('CRE_') || v.referencia === 'CRÉDITO-REGISTRADO' || String(v.referencia || '').toLowerCase().includes('crédito') || String(v.metodoDetalle || '').toLowerCase().includes('crédito'));
                const metodo = esCredito ? 'Crédito' : (v.tipo || v.tipoPago || 'Contado');
                const badgeMetodo = esCredito
                    ? '<span class="badge-status-pill badge-warning" style="font-size:0.72rem;"><i class="fas fa-hand-holding-dollar"></i> Crédito</span>'
                    : `<span class="badge-status-pill badge-success" style="font-size:0.72rem;"><i class="fas fa-money-bill-wave"></i> ${metodo}</span>`;

                const clienteNom = v.clienteNombre || (v.clienteId ? (AppState.clientes.find(c => c.id === v.clienteId)?.nombre || v.clienteId) : 'Cliente General');

                const esConf = typeof window.esVentaOTransaccionConfirmada === 'function'
                    ? window.esVentaOTransaccionConfirmada(v)
                    : (v.confirmada === true || (!['PENDIENTE', 'PENDIENTE_CONFIRMACION', 'PENDIENTE_VERIFICACION', 'CONFIRMANDO', 'FALLIDO'].includes(String(v.estado || '').toUpperCase())));

                return `
                    <div class="ventas-item-card">
                        <div class="ventas-item-top">
                            <div class="ventas-item-id-time">
                                <span class="ventas-item-id">#${v.id}</span>
                                <span class="ventas-item-time"><i class="far fa-clock"></i> ${hora}</span>
                            </div>
                            <div class="ventas-item-amounts">
                                <span class="ventas-item-usd">$${totalUSD.toFixed(2)}</span>
                                <span class="ventas-item-ves">Bs. ${totalVES.toFixed(2)}</span>
                            </div>
                        </div>

                        <div class="ventas-item-middle">
                            <div class="ventas-item-client">
                                <span class="ventas-item-client-name"><i class="fas fa-user"></i> ${clienteNom}</span>
                                <span class="ventas-item-items-count">${itemsCount} unid.</span>
                            </div>
                            <div class="ventas-item-method">
                                ${badgeMetodo}
                            </div>
                        </div>

                        <div class="ventas-item-bottom">
                            <div>
                                ${esConf ? `
                                    <span class="badge-status-pill badge-success" style="font-size:0.72rem; padding:3px 8px; font-weight:700;">
                                        <i class="fas fa-check-circle"></i> Confirmado
                                    </span>
                                ` : `
                                    <span class="badge-status-pill badge-warning" style="font-size:0.72rem; padding:3px 8px; font-weight:700;">
                                        <i class="fas fa-clock"></i> Pendiente
                                    </span>
                                `}
                            </div>
                            <div style="display:flex; gap:6px;">
                                <button type="button" class="btn btn-sm" onclick="abrirReciboVenta('${v.id}')" style="background:#ecfdf5; color:#047857; border:1px solid #a7f3d0; font-weight:700; padding:4px 9px; border-radius:6px;">
                                    <i class="fas fa-receipt"></i> Recibo
                                </button>
                                <button type="button" class="btn btn-sm btn-outline" onclick="abrirModalDetalleVenta('${v.id}')">
                                    <i class="fas fa-eye"></i> Ver Detalle
                                </button>
                                ${!String(v.id).startsWith('V_FIADO_') ? `
                                    <button type="button" class="btn btn-sm btn-outline-danger" onclick="deshacerVentaCompra('${v.id}', '${v.clienteId}')" title="Deshacer compra" style="color:#dc2626; border-color:#fca5a5; background:#fef2f2; padding:4px 8px; border-radius:6px;">
                                        <i class="fas fa-rotate-left"></i>
                                    </button>
                                ` : ''}
                            </div>
                        </div>
                    </div>
                `;
            }).join('');
        }
    }

    // 4. Renderizar Tabla y Mobile List de Historial General (con filtros y orden aplicados)
    const tbodyGeneral = document.getElementById('ventas-general-body');
    const mobileListGeneral = document.getElementById('ventas-general-mobile-list');
    if (tbodyGeneral) {
        let filtradas = [...ventas];

        // Filtro por texto de cliente o ID
        if (filtroHistorialCliente.trim()) {
            const query = filtroHistorialCliente.trim().toLowerCase();
            filtradas = filtradas.filter(v => {
                const id = String(v.id || '').toLowerCase();
                const nom = String(v.clienteNombre || '').toLowerCase();
                const cid = String(v.clienteId || '').toLowerCase();
                return id.includes(query) || nom.includes(query) || cid.includes(query);
            });
        }

        // Filtro por fecha desde
        if (filtroHistorialFechaDesde) {
            filtradas = filtradas.filter(v => {
                const f = String(v.fecha || '').split(' ')[0];
                return f >= filtroHistorialFechaDesde;
            });
        }

        // Filtro por fecha hasta
        if (filtroHistorialFechaHasta) {
            filtradas = filtradas.filter(v => {
                const f = String(v.fecha || '').split(' ')[0];
                return f <= filtroHistorialFechaHasta;
            });
        }

        // Filtro por método
        if (filtroHistorialMetodo !== 'TODOS') {
            filtradas = filtradas.filter(v => {
                const esCred = Boolean(v.tipo === 'Crédito' || v.tipo === 'credito' || v.tipoPago === 'Crédito' || v.tipoPago === 'credito' || v.metodoPago === 'Crédito' || v.modalidad === 'CREDITO' || v.esCredito === true || String(v.id || '').toUpperCase().startsWith('CRE_') || v.referencia === 'CRÉDITO-REGISTRADO' || String(v.referencia || '').toLowerCase().includes('crédito') || String(v.metodoDetalle || '').toLowerCase().includes('crédito'));
                const m = esCred ? 'Crédito' : String(v.tipo || v.tipoPago || '');
                if (filtroHistorialMetodo === 'Crédito') {
                    return esCred;
                } else if (filtroHistorialMetodo === 'Contado') {
                    return !esCred;
                } else {
                    return m.toLowerCase().includes(filtroHistorialMetodo.toLowerCase());
                }
            });
        }

        // Filtro por estado
        if (filtroHistorialEstado !== 'TODOS') {
            filtradas = filtradas.filter(v => {
                const esConf = typeof window.esVentaOTransaccionConfirmada === 'function'
                    ? window.esVentaOTransaccionConfirmada(v)
                    : (v.confirmada === true && !['PENDIENTE', 'PENDIENTE_CONFIRMACION', 'PENDIENTE_VERIFICACION', 'POR_VERIFICAR', 'CONFIRMANDO', 'FALLIDO', 'RECHAZADO', 'CANCELADO'].includes(String(v.estado || '').toUpperCase()));

                if (filtroHistorialEstado === 'CONFIRMADO') {
                    return esConf;
                } else if (filtroHistorialEstado === 'PENDIENTE_CONFIRMACION' || filtroHistorialEstado === 'PENDIENTE') {
                    return !esConf;
                }
                const est = String(v.estado || (esConf ? 'CONFIRMADO' : 'PENDIENTE_CONFIRMACION'));
                return est === filtroHistorialEstado;
            });
        }

        const countGeneralElem = document.getElementById('ventas-general-count');
        if (countGeneralElem) {
            const descripOrden = (ordenHistorialCampo === 'fecha' && ordenHistorialDireccion === 'desc')
                ? 'De más nueva a más vieja'
                : (ordenHistorialCampo === 'fecha' && ordenHistorialDireccion === 'asc')
                ? 'De más vieja a más nueva'
                : `${ordenHistorialCampo} (${ordenHistorialDireccion === 'desc' ? 'descendente' : 'ascendente'})`;

            countGeneralElem.innerHTML = `
                <span><strong>${filtradas.length}</strong> transacciones encontradas</span>
                <span style="display:inline-flex; align-items:center; gap:5px; margin-left:8px; font-weight:600; color:#1d4ed8; background:#eff6ff; border:1px solid #bfdbfe; padding:2px 10px; border-radius:12px; font-size:0.75rem;">
                    <i class="fas ${ordenHistorialDireccion === 'desc' ? 'fa-arrow-down-wide-short' : 'fa-arrow-up-short-wide'}"></i> Orden: ${descripOrden}
                </span>
            `;
        }

        const esMovilViewport = window.innerWidth <= 768;
        const mapaClientesNombre = new Map();
        (AppState.clientes || []).forEach(c => {
            if (c && c.id) mapaClientesNombre.set(c.id, c.nombre || c.id);
        });

        const ordenadas = filtradas.length > 0
            ? ordenarListadoVentas(filtradas, ordenHistorialCampo, ordenHistorialDireccion)
            : [];
        const visibles = ordenadas.slice(0, historialGeneralLimite);
        const restantes = Math.max(0, ordenadas.length - visibles.length);

        if (tbodyGeneral && (!esMovilViewport || !mobileListGeneral)) {
            if (filtradas.length === 0) {
                tbodyGeneral.innerHTML = `
                    <tr>
                        <td colspan="8" style="text-align:center; padding:30px; color:var(--text-muted);">
                            <i class="fas fa-search" style="font-size:2rem; margin-bottom:8px; opacity:0.4; display:block;"></i>
                            No se encontraron registros de ventas con los filtros aplicados.
                        </td>
                    </tr>
                `;
            } else {
                const filasHtml = visibles.map(v => {
                    const totalUSD = Number(v.total || 0);
                    const totalVES = Number(v.totalVES || 0) || (tasa > 0 ? (totalUSD * tasa) : 0);
                    const fechaRaw = v.fecha || '—';
                    const fechaFmt = (typeof formatearFechaLegible === 'function') ? formatearFechaLegible(fechaRaw) : fechaRaw;
                    const itemsCount = Array.isArray(v.items) ? v.items.reduce((s, i) => s + Number(i.cantidad || 1), 0) : 1;
                    const esCredito = Boolean(v.tipo === 'Crédito' || v.tipo === 'credito' || v.tipoPago === 'Crédito' || v.tipoPago === 'credito' || v.metodoPago === 'Crédito' || v.modalidad === 'CREDITO' || v.esCredito === true || String(v.id || '').toUpperCase().startsWith('CRE_') || v.referencia === 'CRÉDITO-REGISTRADO' || String(v.referencia || '').toLowerCase().includes('crédito') || String(v.metodoDetalle || '').toLowerCase().includes('crédito'));
                    const metodo = esCredito ? 'Crédito' : (v.tipo || v.tipoPago || 'Contado');

                    const badgeMetodo = esCredito
                        ? '<span class="badge-status-pill badge-warning" style="font-weight:700;"><i class="fas fa-hand-holding-dollar"></i> Crédito</span>'
                        : `<span class="badge-status-pill badge-success" style="font-weight:700;">${metodo}</span>`;

                    const clienteNom = v.clienteNombre || (v.clienteId ? (mapaClientesNombre.get(v.clienteId) || v.clienteId) : 'Cliente General');

                    const esConf = typeof window.esVentaOTransaccionConfirmada === 'function'
                        ? window.esVentaOTransaccionConfirmada(v)
                        : (v.confirmada === true || (!['PENDIENTE', 'PENDIENTE_CONFIRMACION', 'PENDIENTE_VERIFICACION', 'CONFIRMANDO', 'FALLIDO'].includes(String(v.estado || '').toUpperCase())));

                    return `
                        <tr>
                            <td style="font-weight:700; color:var(--primary-accent);">#${v.id}</td>
                            <td style="font-size:0.85rem; color:var(--text-muted); font-weight:600; white-space:nowrap;">
                                <i class="far fa-calendar-alt" style="margin-right:4px; opacity:0.7;"></i>${fechaFmt}
                            </td>
                            <td>
                                <div style="font-weight:600;">${clienteNom}</div>
                                <small style="color:var(--text-muted); font-size:0.75rem;">ID: ${v.clienteId || 'N/A'}</small>
                            </td>
                            <td>${itemsCount} unid.</td>
                            <td>${badgeMetodo}</td>
                            <td class="num" style="font-weight:700;">$${totalUSD.toFixed(2)}</td>
                            <td class="num" style="color:#16a34a; font-weight:600;">Bs. ${totalVES.toFixed(2)}</td>
                            <td style="text-align:center;">
                                <div style="display:inline-flex; align-items:center; gap:6px; justify-content:center;">
                                    ${esConf ? `
                                        <span class="badge-status-pill badge-success" style="font-size:0.72rem; padding:3px 8px; font-weight:700;" title="Transacción confirmada">
                                            <i class="fas fa-check-circle"></i> Confirmado
                                        </span>
                                    ` : `
                                        <span class="badge-status-pill badge-warning" style="font-size:0.72rem; padding:3px 8px; font-weight:700;" title="Pendiente de validación en Usuarios & Aprobación">
                                            <i class="fas fa-clock"></i> Pendiente
                                        </span>
                                    `}
                                    <button type="button" class="btn btn-sm" onclick="abrirReciboVenta('${v.id}')" title="Ver o enviar recibo digital por WhatsApp" style="background:#ecfdf5; color:#047857; border:1px solid #a7f3d0; padding:4px 8px; border-radius:6px;">
                                        <i class="fas fa-receipt"></i>
                                    </button>
                                    <button type="button" class="btn btn-sm btn-outline" onclick="abrirModalDetalleVenta('${v.id}')" title="Ver detalle de la venta">
                                        <i class="fas fa-eye"></i>
                                    </button>
                                    ${!String(v.id).startsWith('V_FIADO_') ? `
                                        <button type="button" class="btn btn-sm btn-outline-danger" onclick="deshacerVentaCompra('${v.id}', '${v.clienteId}')" title="Deshacer / Anular esta compra" style="color:#dc2626; border-color:#fca5a5; background:#fef2f2; padding:4px 8px; border-radius:6px;">
                                            <i class="fas fa-rotate-left"></i>
                                        </button>
                                    ` : ''}
                                </div>
                            </td>
                        </tr>
                    `;
                }).join('');

                const filaVerMas = restantes > 0 ? `
                    <tr>
                        <td colspan="8" style="text-align:center; padding:14px;">
                            <button type="button" class="btn btn-outline" onclick="verMasHistorialVentasGeneral()" style="font-weight:700;">
                                <i class="fas fa-chevron-down"></i> Mostrar más ventas (${restantes} restantes)
                            </button>
                        </td>
                    </tr>
                ` : '';

                tbodyGeneral.innerHTML = filasHtml + filaVerMas;
            }
        }

        // Renderizar mobile list de historial general (solo cuando está en vista móvil)
        if (mobileListGeneral && esMovilViewport) {
            if (filtradas.length === 0) {
                mobileListGeneral.innerHTML = `
                    <div class="card" style="text-align:center; padding:30px 16px; color:var(--text-muted);">
                        <i class="fas fa-search" style="font-size:2rem; margin-bottom:8px; opacity:0.4; display:block;"></i>
                        No se encontraron registros de ventas con los filtros aplicados.
                    </div>
                `;
            } else {
                const cardsHtml = visibles.map(v => {
                    const totalUSD = Number(v.total || 0);
                    const totalVES = Number(v.totalVES || 0) || (tasa > 0 ? (totalUSD * tasa) : 0);
                    const fechaRaw = v.fecha || '—';
                    const fechaFmt = (typeof formatearFechaLegible === 'function') ? formatearFechaLegible(fechaRaw) : fechaRaw;
                    const itemsCount = Array.isArray(v.items) ? v.items.reduce((s, i) => s + Number(i.cantidad || 1), 0) : 1;
                    const metodo = v.tipo || v.tipoPago || 'Crédito';
                    const esCredito = (metodo === 'Crédito');
                    const badgeMetodo = esCredito
                        ? '<span class="badge-status-pill badge-warning" style="font-size:0.72rem;"><i class="fas fa-hand-holding-dollar"></i> Crédito</span>'
                        : `<span class="badge-status-pill badge-success" style="font-size:0.72rem;">${metodo}</span>`;

                    const clienteNom = v.clienteNombre || (v.clienteId ? (mapaClientesNombre.get(v.clienteId) || v.clienteId) : 'Cliente General');

                    const esConf = typeof window.esVentaOTransaccionConfirmada === 'function'
                        ? window.esVentaOTransaccionConfirmada(v)
                        : (v.confirmada === true || (!['PENDIENTE', 'PENDIENTE_CONFIRMACION', 'PENDIENTE_VERIFICACION', 'CONFIRMANDO', 'FALLIDO'].includes(String(v.estado || '').toUpperCase())));

                    return `
                        <div class="ventas-item-card venta-card">
                            <div class="ventas-item-top">
                                <div class="ventas-item-id-time">
                                    <span class="ventas-item-id">#${v.id}</span>
                                    <span class="ventas-item-time"><i class="far fa-calendar-alt"></i> ${fechaFmt}</span>
                                </div>
                                <div class="ventas-item-amounts">
                                    <span class="ventas-item-usd">$${totalUSD.toFixed(2)}</span>
                                    <span class="ventas-item-ves">Bs. ${totalVES.toFixed(2)}</span>
                                </div>
                            </div>

                            <div class="ventas-item-middle">
                                <div class="ventas-item-client">
                                    <span class="ventas-item-client-name"><i class="fas fa-user"></i> ${clienteNom}</span>
                                    <span class="ventas-item-items-count">${itemsCount} unid.</span>
                                </div>
                                <div class="ventas-item-method">
                                    ${badgeMetodo}
                                </div>
                            </div>

                            <div class="ventas-item-bottom">
                                <div>
                                    ${esConf ? `
                                        <span class="badge-status-pill badge-success" style="font-size:0.72rem; padding:3px 8px; font-weight:700;">
                                            <i class="fas fa-check-circle"></i> Confirmado
                                        </span>
                                    ` : `
                                        <span class="badge-status-pill badge-warning" style="font-size:0.72rem; padding:3px 8px; font-weight:700;">
                                            <i class="fas fa-clock"></i> Pendiente
                                        </span>
                                    `}
                                </div>
                                <div style="display:flex; gap:6px;">
                                    <button type="button" class="btn btn-sm" onclick="abrirReciboVenta('${v.id}')" style="background:#ecfdf5; color:#047857; border:1px solid #a7f3d0; font-weight:700; padding:4px 9px; border-radius:6px;">
                                        <i class="fas fa-receipt"></i> Recibo
                                    </button>
                                    <button type="button" class="btn btn-sm btn-outline" onclick="abrirModalDetalleVenta('${v.id}')">
                                        <i class="fas fa-eye"></i> Ver Detalle
                                    </button>
                                    ${!String(v.id).startsWith('V_FIADO_') ? `
                                        <button type="button" class="btn btn-sm btn-outline-danger" onclick="deshacerVentaCompra('${v.id}', '${v.clienteId}')" title="Deshacer compra" style="color:#dc2626; border-color:#fca5a5; background:#fef2f2; padding:4px 8px; border-radius:6px;">
                                            <i class="fas fa-rotate-left"></i>
                                        </button>
                                    ` : ''}
                                </div>
                            </div>
                        </div>
                    `;
                }).join('');

                const btnVerMasMovil = restantes > 0 ? `
                    <div style="text-align:center; padding:12px 0 4px;">
                        <button type="button" class="btn btn-outline" onclick="verMasHistorialVentasGeneral()" style="width:100%; font-weight:700;">
                            <i class="fas fa-chevron-down"></i> Mostrar más ventas (${restantes} restantes)
                        </button>
                    </div>
                ` : '';

                mobileListGeneral.innerHTML = cardsHtml + btnVerMasMovil;
            }
        }

        // Actualizar los iconos de orden en la cabecera
        actualizarIconosOrdenHistorial();
    }
}

function verMasHistorialVentasGeneral() {
    historialGeneralLimite += HISTORIAL_GENERAL_PASO;
    renderizarHistorialVentasAdmin();
}
window.verMasHistorialVentasGeneral = verMasHistorialVentasGeneral;

/**
 * Filtra el historial general por búsqueda en vivo (con debounce para fluidez en móvil)
 */
function filtrarHistorialGeneralPorCliente(query) {
    filtroHistorialCliente = query || '';
    historialGeneralLimite = HISTORIAL_GENERAL_PASO;
    if (typeof programarFiltroFluido === 'function') {
        programarFiltroFluido('historial-cliente-search', renderizarHistorialVentasAdmin, query ? 110 : 0);
    } else {
        renderizarHistorialVentasAdmin();
    }
}

function filtrarHistorialGeneralPorFechas(desde, hasta) {
    filtroHistorialFechaDesde = desde || '';
    filtroHistorialFechaHasta = hasta || '';
    historialGeneralLimite = HISTORIAL_GENERAL_PASO;
    renderizarHistorialVentasAdmin();
}

function filtrarHistorialGeneralPorMetodo(metodo) {
    filtroHistorialMetodo = metodo || 'TODOS';
    historialGeneralLimite = HISTORIAL_GENERAL_PASO;
    renderizarHistorialVentasAdmin();
}

function filtrarHistorialGeneralPorEstado(estado) {
    filtroHistorialEstado = estado || 'TODOS';
    historialGeneralLimite = HISTORIAL_GENERAL_PASO;
    renderizarHistorialVentasAdmin();
}

function limpiarFiltrosHistorialVentas() {
    filtroHistorialCliente = '';
    filtroHistorialFechaDesde = '';
    filtroHistorialFechaHasta = '';
    filtroHistorialMetodo = 'TODOS';
    filtroHistorialEstado = 'TODOS';

    const inputCli = document.getElementById('historial-filtro-cliente');
    const inputDesde = document.getElementById('historial-filtro-desde');
    const inputHasta = document.getElementById('historial-filtro-hasta');
    const selectMetodo = document.getElementById('historial-filtro-metodo');
    const selectEstado = document.getElementById('historial-filtro-estado');

    if (inputCli) inputCli.value = '';
    if (inputDesde) inputDesde.value = '';
    if (inputHasta) inputHasta.value = '';
    if (selectMetodo) selectMetodo.value = 'TODOS';
    if (selectEstado) selectEstado.value = 'TODOS';

    renderizarHistorialVentasAdmin();
}

/**
 * Modal para visualizar el detalle completo de una venta
 */
function abrirModalDetalleVenta(ventaId) {
    const venta = (AppState.ventas || []).find(v => v.id === ventaId);
    if (!venta) return;

    let modal = document.getElementById('modal-detalle-venta-admin');
    if (!modal) {
        modal = document.createElement('div');
        modal.id = 'modal-detalle-venta-admin';
        modal.className = 'modal';
        modal.onclick = function(e) { if (e.target === this) cerrarModalDetalleVenta(); };
        document.body.appendChild(modal);
    }

    const tasa = Number(AppState.tasaActiva || AppState.tasaUSD_BCV || 0);
    const totalUSD = Number(venta.total || 0);
    const totalVES = Number(venta.totalVES || 0) || (tasa > 0 ? (totalUSD * tasa) : 0);
    const items = Array.isArray(venta.items) ? venta.items : [];
    const clienteNom = venta.clienteNombre || (venta.clienteId ? (AppState.clientes.find(c => c.id === venta.clienteId)?.nombre || venta.clienteId) : 'Cliente General');

    const esConf = typeof window.esVentaOTransaccionConfirmada === 'function'
        ? window.esVentaOTransaccionConfirmada(venta)
        : (venta.confirmada === true || (!['PENDIENTE', 'PENDIENTE_CONFIRMACION', 'PENDIENTE_VERIFICACION', 'CONFIRMANDO', 'FALLIDO'].includes(String(venta.estado || '').toUpperCase())));

    modal.innerHTML = `
        <div class="modal-content" style="max-width: 580px; max-height: 90vh; overflow-y: auto;">
            <div style="display:flex; justify-content:space-between; align-items:center; border-bottom:1px solid var(--border); padding-bottom:12px; margin-bottom:14px;">
                <h3 style="margin:0; display:flex; align-items:center; gap:8px;">
                    <i class="fas fa-receipt" style="color:var(--primary-accent);"></i> Detalle de Venta #${venta.id}
                </h3>
                <button type="button" class="btn-icon-tasa" onclick="cerrarModalDetalleVenta()"><i class="fas fa-times"></i></button>
            </div>

            ${!esConf ? `
                <div style="background:#fffbeb; border:1px solid #fde68a; border-radius:10px; padding:12px 16px; margin-bottom:14px; display:flex; align-items:center; gap:12px;">
                    <div style="color:#92400e; font-size:0.85rem; line-height:1.4;">
                        <i class="fas fa-clock" style="color:#d97706; margin-right:5px;"></i>
                        <strong>Transacción Pendiente de Confirmación:</strong> Las validaciones y aprobaciones de pagos se gestionan exclusivamente en el módulo de <em>Usuarios & Aprobación</em>.
                    </div>
                </div>
            ` : `
                <div style="background:#f0fdf4; border:1px solid #bbf7d0; border-radius:10px; padding:10px 14px; margin-bottom:14px; display:flex; align-items:center; gap:8px; color:#166534; font-size:0.85rem;">
                    <i class="fas fa-circle-check" style="color:#16a34a;"></i>
                    <span><strong>Transacción Confirmada:</strong> Sus ganancias ya están computadas y activas en el sistema.</span>
                </div>
            `}

            <div style="background:#f8fafc; border:1px solid var(--border); border-radius:10px; padding:14px; margin-bottom:16px; font-size:0.88rem;">
                <div style="display:grid; grid-template-columns:1fr 1fr; gap:10px;">
                    <div>
                        <span style="color:var(--text-muted); display:block; font-size:0.75rem; text-transform:uppercase;">Cliente</span>
                        <strong>${clienteNom}</strong>
                        <div style="font-size:0.78rem; color:var(--text-muted);">ID: ${venta.clienteId || 'N/A'}</div>
                    </div>
                    <div>
                        <span style="color:var(--text-muted); display:block; font-size:0.75rem; text-transform:uppercase;">Fecha y Hora</span>
                        <strong>${(typeof formatearFechaLegible === 'function') ? formatearFechaLegible(venta.fecha) : (venta.fecha || '—')}</strong>
                    </div>
                    <div>
                        <span style="color:var(--text-muted); display:block; font-size:0.75rem; text-transform:uppercase;">Método de Pago</span>
                        <strong style="color:var(--primary-accent);">${venta.tipo || venta.tipoPago || 'Crédito'}</strong>
                    </div>
                    <div>
                        <span style="color:var(--text-muted); display:block; font-size:0.75rem; text-transform:uppercase;">Estado Transacción</span>
                        ${esConf
                            ? '<span class="badge-status-pill badge-success" style="font-size:0.75rem;"><i class="fas fa-check-circle"></i> Confirmado</span>'
                            : '<span class="badge-status-pill badge-warning" style="font-size:0.75rem;"><i class="fas fa-clock"></i> Pendiente</span>'}
                    </div>
                    <div style="grid-column: span 2;">
                        <span style="color:var(--text-muted); display:block; font-size:0.75rem; text-transform:uppercase;">Referencia</span>
                        <strong>${venta.referencia || 'N/A'}</strong>
                    </div>
                </div>
            </div>

            <h4 style="margin:0 0 10px 0; font-size:0.95rem;"><i class="fas fa-boxes-stacked"></i> Productos Despachados</h4>
            <div class="table-responsive" style="margin-bottom:16px;">
                <table>
                    <thead>
                        <tr>
                            <th>Producto</th>
                            <th class="num">Cant.</th>
                            <th class="num">Precio ($)</th>
                            <th class="num">Subtotal ($)</th>
                        </tr>
                    </thead>
                    <tbody>
                        ${items.map(i => `
                            <tr>
                                <td>${i.nombre}</td>
                                <td class="num">${i.cantidad}</td>
                                <td class="num">$${Number(i.precio || 0).toFixed(2)}</td>
                                <td class="num" style="font-weight:700;">$${(Number(i.cantidad || 1) * Number(i.precio || 0)).toFixed(2)}</td>
                            </tr>
                        `).join('')}
                    </tbody>
                </table>
            </div>

            <div style="background:#f0fdf4; border:1px solid #bbf7d0; border-radius:10px; padding:14px; margin-bottom:16px;">
                <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:6px;">
                    <span style="color:#166534; font-size:0.95rem;">Total Venta (USD):</span>
                    <strong style="font-size:1.3rem; color:#166534;">$${totalUSD.toFixed(2)}</strong>
                </div>
                <div style="display:flex; justify-content:space-between; align-items:center;">
                    <span style="color:#166534; font-size:0.9rem;">Equivalente en Bolívares:</span>
                    <strong style="font-size:1.15rem; color:#15803d;">Bs. ${totalVES.toFixed(2)}</strong>
                </div>
            </div>

            <div style="display:flex; justify-content:space-between; align-items:center; gap:10px; flex-wrap:wrap;">
                ${!String(venta.id).startsWith('V_FIADO_') ? `
                    <button type="button" class="btn" onclick="deshacerVentaCompra('${venta.id}', '${venta.clienteId}')" style="background:#dc2626; color:#ffffff; font-weight:700; border:none; padding:8px 16px; border-radius:8px; display:inline-flex; align-items:center; gap:6px; cursor:pointer;">
                        <i class="fas fa-rotate-left"></i> Deshacer / Anular esta Compra
                    </button>
                ` : '<div></div>'}
                <div style="display:flex; align-items:center; gap:8px;">
                    <button type="button" class="btn" onclick="abrirReciboVenta('${venta.id}')" style="background:#16a34a; color:#ffffff; font-weight:700; border:none; padding:8px 15px; border-radius:8px; display:inline-flex; align-items:center; gap:6px; cursor:pointer;">
                        <i class="fas fa-receipt"></i> Recibo / WhatsApp
                    </button>
                    <button type="button" class="btn btn-outline" onclick="cerrarModalDetalleVenta()">Cerrar</button>
                </div>
            </div>
        </div>
    `;

    modal.classList.add('active');
}

function cerrarModalDetalleVenta() {
    const modal = document.getElementById('modal-detalle-venta-admin');
    if (modal) modal.classList.remove('active');
}

/**
 * Abre el modal del limpiador de historial de ventas
 */
function abrirModalLimpiadorVentas() {
    if (typeof normalizarTodasLasVentas === 'function') normalizarTodasLasVentas();
    const ventas = AppState.ventas || [];
    const fechaHoy = (typeof window.obtenerFechaHoyISO === 'function') ? window.obtenerFechaHoyISO() : obtenerFechaHoyISO();
    const ventasHoy = ventas.filter(v => String(v.fecha || '').trim().startsWith(fechaHoy));
    const totalHoyUSD = ventasHoy.reduce((s, v) => s + Number(v.total || 0), 0);
    const totalHistoricoUSD = ventas.reduce((s, v) => s + Number(v.total || 0), 0);

    let modal = document.getElementById('modal-limpiador-ventas');
    if (!modal) {
        modal = document.createElement('div');
        modal.id = 'modal-limpiador-ventas';
        modal.className = 'modal';
        modal.onclick = function(e) { if (e.target === this) cerrarModalLimpiadorVentas(); };
        document.body.appendChild(modal);
    }

    modal.innerHTML = `
        <div class="modal-content" style="max-width:550px; border-radius:14px; padding:24px;">
            <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:16px; border-bottom:1px solid var(--border); padding-bottom:12px;">
                <h3 style="margin:0; font-size:1.25rem; display:flex; align-items:center; gap:10px; color:#b91c1c;">
                    <i class="fas fa-broom"></i> Limpiador de Historial de Ventas
                </h3>
                <button type="button" class="btn-icon-tasa" onclick="cerrarModalLimpiadorVentas()"><i class="fas fa-times"></i></button>
            </div>

            <p style="color:var(--text-muted); font-size:0.9rem; margin-bottom:18px; line-height:1.5;">
                Selecciona la opción de limpieza deseada. Esta acción depurará los registros de ventas y actualizará automáticamente los balances, contadores y la sincronización en la nube.
            </p>

            <div style="display:flex; flex-direction:column; gap:12px; margin-bottom:20px;">
                <!-- Opción 1: Limpiar Solo Ventas de Hoy -->
                <div style="border:1px solid var(--border); border-radius:10px; padding:14px; background:#fff; display:flex; justify-content:space-between; align-items:center; gap:14px;">
                    <div>
                        <div style="font-weight:700; color:var(--text-main); font-size:0.95rem; display:flex; align-items:center; gap:8px;">
                            <i class="fas fa-calendar-day" style="color:#d97706;"></i> Limpiar Ventas de Hoy
                        </div>
                        <div style="font-size:0.8rem; color:var(--text-muted); margin-top:3px;">
                            ${ventasHoy.length} transacciones registradas hoy ($${totalHoyUSD.toFixed(2)} USD).
                        </div>
                        <div style="font-size:0.75rem; color:#64748b; margin-top:2px;">
                            Reinicia la jornada actual manteniendo el histórico anterior intacto.
                        </div>
                    </div>
                    <button type="button" class="btn btn-sm btn-warning" onclick="ejecutarLimpiezaVentas('hoy')" ${ventasHoy.length === 0 ? 'disabled' : ''} style="white-space:nowrap; font-weight:700;">
                        <i class="fas fa-calendar-xmark"></i> Limpiar Hoy
                    </button>
                </div>

                <!-- Opción 2: Limpiar Todo el Historial Acumulado -->
                <div style="border:1px solid #fecaca; border-radius:10px; padding:14px; background:#fef2f2; display:flex; justify-content:space-between; align-items:center; gap:14px;">
                    <div>
                        <div style="font-weight:700; color:#b91c1c; font-size:0.95rem; display:flex; align-items:center; gap:8px;">
                            <i class="fas fa-trash-can" style="color:#ef4444;"></i> Limpiar Todo el Historial
                        </div>
                        <div style="font-size:0.8rem; color:#991b1b; margin-top:3px;">
                            ${ventas.length} transacciones totales ($${totalHistoricoUSD.toFixed(2)} USD).
                        </div>
                        <div style="font-size:0.75rem; color:#b91c1c; margin-top:2px;">
                            Vacía permanentemente todas las ventas acumuladas de la base de datos.
                        </div>
                    </div>
                    <button type="button" class="btn btn-sm btn-danger" onclick="ejecutarLimpiezaVentas('todas')" ${ventas.length === 0 ? 'disabled' : ''} style="white-space:nowrap; font-weight:700;">
                        <i class="fas fa-skull-crossbones"></i> Vaciar Todo
                    </button>
                </div>
            </div>

            <div style="display:flex; justify-content:flex-end;">
                <button type="button" class="btn btn-outline" onclick="cerrarModalLimpiadorVentas()">Cancelar</button>
            </div>
        </div>
    `;

    modal.classList.add('active');
}

function cerrarModalLimpiadorVentas() {
    const modal = document.getElementById('modal-limpiador-ventas');
    if (modal) modal.classList.remove('active');
}

/**
 * Ejecuta la limpieza de ventas según el alcance seleccionado
 */
async function ejecutarLimpiezaVentas(tipo) {
    const ventas = AppState.ventas || [];
    const fechaHoy = obtenerFechaHoyISO();

    let ventasAEliminar = [];
    let tituloConfirm = '';
    let mensajeConfirm = '';

    if (tipo === 'hoy') {
        ventasAEliminar = ventas.filter(v => String(v.fecha || '').trim().startsWith(fechaHoy));
        if (ventasAEliminar.length === 0) {
            if (typeof showCustomAlert === 'function') {
                showCustomAlert('Sin Ventas', 'No hay ventas registradas el día de hoy para limpiar.', 'info');
            } else {
                alert('No hay ventas registradas el día de hoy para limpiar.');
            }
            return;
        }
        tituloConfirm = 'Limpiar Ventas de Hoy';
        mensajeConfirm = `¿Confirmas que deseas eliminar las <b>${ventasAEliminar.length}</b> ventas registradas el día de hoy (${fechaHoy})?<br><br>Esta acción reiniciará los indicadores y la tabla de la jornada de hoy.`;
    } else if (tipo === 'todas') {
        ventasAEliminar = [...ventas];
        if (ventasAEliminar.length === 0) {
            if (typeof showCustomAlert === 'function') {
                showCustomAlert('Historial Vacío', 'El historial de ventas ya se encuentra completamente vacío.', 'info');
            } else {
                alert('El historial de ventas ya se encuentra vacío.');
            }
            return;
        }
        tituloConfirm = 'Vaciar Todo el Historial de Ventas';
        mensajeConfirm = `⚠️ <b>ADVERTENCIA:</b> ¿Estás completamente seguro de que deseas eliminar las <b>${ventasAEliminar.length}</b> ventas de todo el historial acumulado?<br><br>Esta acción vaciará permanentemente las ventas del sistema y no se puede deshacer.`;
    }

    let confirmado = false;
    if (typeof showCustomConfirm === 'function') {
        confirmado = await showCustomConfirm(tituloConfirm, mensajeConfirm, tipo === 'todas' ? 'danger' : 'warning');
    } else {
        confirmado = confirm(mensajeConfirm.replace(/<[^>]+>/g, ''));
    }

    if (!confirmado) return;

    const idsAEliminar = ventasAEliminar.map(v => v.id);
    const cantEliminada = idsAEliminar.length;

    // 1. Filtrar en AppState.ventas
    if (tipo === 'todas') {
        AppState.ventas = [];
    } else {
        AppState.ventas = ventas.filter(v => !idsAEliminar.includes(v.id));
    }

    // Sincronizar variable global ventas si existe
    if (typeof window.ventas !== 'undefined' && Array.isArray(window.ventas)) {
        window.ventas = AppState.ventas;
    }

    // 2. Eliminar en Firestore si está conectado
    if (window.InventoryApp && window.InventoryApp.Firebase && typeof window.InventoryApp.Firebase.eliminarVentas === 'function') {
        window.InventoryApp.Firebase.eliminarVentas(idsAEliminar).catch(err => {
            console.warn('[HistorialVentas] Error al sincronizar eliminación en Firestore:', err);
        });
    }

    // 3. Guardar persistencia local
    if (window.InventoryApp && window.InventoryApp.Persistence && typeof window.InventoryApp.Persistence.guardar === 'function') {
        window.InventoryApp.Persistence.guardar(true);
    }

    // 4. Cerrar modal y actualizar UI
    cerrarModalLimpiadorVentas();
    renderizarHistorialVentasAdmin();
    actualizarBadgeVentasHoy();

    if (typeof renderizarResumenPerdidasEconomicas === 'function') {
        renderizarResumenPerdidasEconomicas();
    }
    if (typeof window.actualizarResumenAuditoria === 'function') {
        window.actualizarResumenAuditoria();
    }

    if (typeof showCustomToast === 'function') {
        showCustomToast(`Se eliminaron ${cantEliminada} transacciones del historial de ventas`, 'success');
    }
}

/**
 * Clave de almacenamiento para rastrear las ventas que ya han sido revisadas por el administrador.
 */
const STORAGE_KEY_VENTAS_REVISADAS = 'app_historial_ventas_ultima_revision_ts';

/**
 * Marca el historial de ventas como revisado, actualizando la marca de tiempo de lectura
 */
function marcarHistorialVentasRevisado() {
    try {
        // Obtenemos el mayor timestamp entre Date.now() y cualquiera de las ventas existentes para asegurar que ninguna quede marcada como "posterior"
        const ahora = Date.now();
        let maxTs = ahora;
        const ventas = Array.isArray(AppState.ventas) ? AppState.ventas : [];
        ventas.forEach(v => {
            const ts = typeof obtenerTimestampVenta === 'function' ? obtenerTimestampVenta(v) : (Number(v.timestamp || v.createdAt || 0) || 0);
            if (ts > maxTs) maxTs = ts;
        });
        const nuevaMarca = maxTs + 1000; // 1 segundo por delante del máximo existente

        localStorage.setItem(STORAGE_KEY_VENTAS_REVISADAS, String(nuevaMarca));
        if (window.AppState) {
            window.AppState._historialVentasUltimaRevision = nuevaMarca;
        }
        actualizarBadgeVentasHoy();
    } catch (e) {
        console.warn('[HistorialVentas] Error al marcar ventas como revisadas:', e);
    }
}

/**
 * Obtiene el número de ventas no revisadas (nuevas después de la última revisión).
 * Si el usuario se encuentra actualmente en la pestaña de 'historial-ventas',
 * automáticamente cuenta como 0 ya que las está revisando.
 */
function obtenerVentasNoRevisadasCount() {
    // Si la vista de historial de ventas está activa en pantalla, no hay pendientes sin ver
    const vistaHistorial = document.getElementById('historial-ventas');
    if (vistaHistorial && (vistaHistorial.classList.contains('active') || vistaHistorial.style.display === 'block')) {
        return 0;
    }

    const ventas = (AppState.ventas || []).filter(v => {
        if (!v || !v.id) return false;
        const idLower = String(v.id).trim().toLowerCase();
        return idLower !== 'pagosporverificar' && idLower !== 'app_state' && idLower !== 'config' && idLower !== 'global';
    });

    if (typeof normalizarTodasLasVentas === 'function') normalizarTodasLasVentas();
    const fechaHoy = (typeof window.obtenerFechaHoyISO === 'function') ? window.obtenerFechaHoyISO() : obtenerFechaHoyISO();
    const ventasHoy = ventas.filter(v => String(v.fecha || '').trim().startsWith(fechaHoy));

    let ultimaRevision = 0;
    try {
        const stored = localStorage.getItem(STORAGE_KEY_VENTAS_REVISADAS);
        if (stored) ultimaRevision = Number(stored) || 0;
        else if (window.AppState && window.AppState._historialVentasUltimaRevision) {
            ultimaRevision = Number(window.AppState._historialVentasUltimaRevision) || 0;
        }
    } catch {
        ultimaRevision = 0;
    }

    // Si nunca ha revisado, o si hay ventas registradas después de la última revisión
    // Solo se consideran ventas confirmadas para notificaciones de ventas
    const ventasHoyConfirmadas = ventasHoy.filter(v => {
        return typeof window.esVentaOTransaccionConfirmada === 'function'
            ? window.esVentaOTransaccionConfirmada(v)
            : (v.confirmada === true && !['PENDIENTE', 'PENDIENTE_CONFIRMACION', 'PENDIENTE_VERIFICACION', 'POR_VERIFICAR', 'CONFIRMANDO', 'FALLIDO', 'RECHAZADO', 'CANCELADO'].includes(String(v.estado || '').toUpperCase()));
    });

    if (ultimaRevision === 0) {
        return ventasHoyConfirmadas.length;
    }

    const ventasNuevas = ventasHoyConfirmadas.filter(v => {
        const tsVenta = typeof obtenerTimestampVenta === 'function'
            ? obtenerTimestampVenta(v)
            : (Number(v.timestamp || v.createdAt || 0) || (v.fecha ? new Date(v.fecha).getTime() : 0));
        if (tsVenta > 0) {
            return tsVenta > ultimaRevision;
        }
        return false;
    });

    return ventasNuevas.length;
}

/**
 * Actualiza el contador del badge de ventas de hoy.
 * Si el administrador ya abrió el historial de ventas o no hay ventas nuevas no revisadas,
 * el badge vuelve a cero y se oculta automáticamente.
 */
function actualizarBadgeVentasHoy() {
    const noRevisadas = obtenerVentasNoRevisadasCount();
    const badgeDesktop = document.getElementById('badge-ventas-hoy-count');
    const badgeMobile = document.getElementById('badge-ventas-hoy-mobile');

    if (badgeDesktop) {
        badgeDesktop.textContent = noRevisadas;
        if (noRevisadas > 0) {
            badgeDesktop.style.display = 'inline-flex';
        } else {
            badgeDesktop.style.display = 'none';
        }
    }

    if (badgeMobile) {
        if (noRevisadas > 0) {
            badgeMobile.style.display = 'block';
        } else {
            badgeMobile.style.display = 'none';
        }
    }
}

/**
 * Ninguna transacción se debe confirmar desde el Historial de Ventas.
 * Toda confirmación y aprobación de pagos se gestiona exclusivamente
 * en el módulo de Usuarios & Aprobación.
 */
async function confirmarVentaAdmin(ventaId) {
    if (typeof showCustomAlert === 'function') {
        showCustomAlert(
            'Aprobación Restringida',
            'Ninguna transacción se debe confirmar por el Historial de Ventas.<br><br>' +
            'Las validaciones de pagos y comprobantes bancarios deben aprobarse exclusivamente desde el módulo de <b>Usuarios & Aprobación</b> para mantener la trazabilidad contable.',
            'warning'
        );
    } else {
        alert('Ninguna transacción se debe confirmar por el Historial de Ventas. Gestiona las aprobaciones en Usuarios & Aprobación.');
    }
}

// Exportar globalmente
window.subtabHistorialVentasActual = subtabHistorialVentasActual;
window.cambiarSubTabHistorialVentas = cambiarSubTabHistorialVentas;
window.renderizarHistorialVentasAdmin = renderizarHistorialVentasAdmin;
window.compararVentasMasNuevaAMasVieja = compararVentasMasNuevaAMasVieja;
window.ordenarListadoVentas = ordenarListadoVentas;
window.cambiarOrdenHistorialVentas = cambiarOrdenHistorialVentas;
window.cambiarOrdenHistorialVentasDesdeSelect = cambiarOrdenHistorialVentasDesdeSelect;
window.filtrarHistorialGeneralPorCliente = filtrarHistorialGeneralPorCliente;
window.filtrarHistorialGeneralPorFechas = filtrarHistorialGeneralPorFechas;
window.filtrarHistorialGeneralPorMetodo = filtrarHistorialGeneralPorMetodo;
window.filtrarHistorialGeneralPorEstado = filtrarHistorialGeneralPorEstado;
window.limpiarFiltrosHistorialVentas = limpiarFiltrosHistorialVentas;
window.abrirModalDetalleVenta = abrirModalDetalleVenta;
window.cerrarModalDetalleVenta = cerrarModalDetalleVenta;
window.confirmarVentaAdmin = confirmarVentaAdmin;
window.abrirModalLimpiadorVentas = abrirModalLimpiadorVentas;
window.cerrarModalLimpiadorVentas = cerrarModalLimpiadorVentas;
window.ejecutarLimpiezaVentas = ejecutarLimpiezaVentas;
window.deshacerVentaCompra = deshacerVentaCompra;
window.actualizarBadgeVentasHoy = actualizarBadgeVentasHoy;
window.marcarHistorialVentasRevisado = marcarHistorialVentasRevisado;
window.obtenerVentasNoRevisadasCount = obtenerVentasNoRevisadasCount;

/**
 * Deshace y anula una compra registrada en el sistema.
 * Reincorpora el stock al inventario, descuenta la deuda si fue a crédito,
 * y elimina la venta del historial contable y de Firebase Firestore.
 */
async function deshacerVentaCompra(ventaId, clienteIdOpcional) {
    if (!ventaId) return;
    if (!window._ventasDeshaciendoEnCurso) window._ventasDeshaciendoEnCurso = new Set();
    if (window._ventasDeshaciendoEnCurso.has(String(ventaId))) return;

    const listaVentas = Array.isArray(AppState.ventas) ? AppState.ventas : (typeof ventas !== 'undefined' ? ventas : []);
    const venta = listaVentas.find(v => String(v.id) === String(ventaId));

    if (!venta) {
        if (typeof showCustomAlert === 'function') {
            showCustomAlert('Venta no encontrada', `No se encontró el registro de la venta #${ventaId}.`, 'warning');
        } else {
            alert(`No se encontró el registro de la venta #${ventaId}.`);
        }
        return;
    }

    if (String(venta.id).startsWith('V_FIADO_')) {
        if (typeof showCustomAlert === 'function') {
            showCustomAlert('Saldo Inicial Protegido', 'Este registro corresponde a un saldo inicial de la libreta y no puede deshacerse como venta de mostrador.', 'info');
        } else {
            alert('Este registro corresponde a un saldo inicial de la libreta y no puede deshacerse.');
        }
        return;
    }

    const items = Array.isArray(venta.items) ? venta.items : [];
    const resumenItems = items.map(i => `${i.cantidad}x ${i.nombre}`).join(', ') || 'Productos despachados';
    const totalUSD = Number(venta.total || venta.totalUSD || 0).toFixed(2);
    const esCredito = Boolean(venta.tipo === 'Crédito' || venta.tipo === 'credito' || venta.tipoPago === 'Crédito' || venta.tipoPago === 'credito' || venta.metodoPago === 'Crédito' || venta.modalidad === 'CREDITO' || venta.esCredito === true || String(venta.id || '').toUpperCase().startsWith('CRE_') || venta.referencia === 'CRÉDITO-REGISTRADO' || String(venta.referencia || '').toLowerCase().includes('crédito') || String(venta.metodoDetalle || '').toLowerCase().includes('crédito'));
    const tipoPago = esCredito ? 'Crédito' : (venta.tipo || venta.tipoPago || 'Contado');
    const fechaVenta = venta.fecha || 'Sin fecha';
    const clienteNombre = venta.clienteNombre || (clienteIdOpcional ? (AppState.clientes?.find(c => c.id === clienteIdOpcional)?.nombre || clienteIdOpcional) : 'Cliente');
    const esCargoManual = venta.esCargoManual || (venta.items && venta.items.some(i => i.productoId === 'CARGO_MANUAL')) || String(venta.id).startsWith('CARGO_');

    let mensajeConfirm = '';
    let tituloConfirm = 'Deshacer Compra';

    const estadoVentaNorm = String(venta.estado || '').trim().toUpperCase();
    const stockYaDevueltoONoDescontado = Boolean(
        esCargoManual ||
        venta.afectaInventario === false ||
        venta.descontadoInventario === false ||
        venta.stockDevuelto === true ||
        estadoVentaNorm === 'RECHAZADO' ||
        estadoVentaNorm === 'CANCELADO' ||
        estadoVentaNorm === 'ANULADO'
    );

    if (esCargoManual) {
        tituloConfirm = 'Anular Préstamo / Cargo';
        const motivoCargo = venta.motivo || venta.referencia || 'Préstamo de dinero en efectivo';
        mensajeConfirm = `¿Confirmas que deseas anular el préstamo / cargo manual <b>#${venta.id}</b> de <b>$${totalUSD} USD</b> registrado el <b>${fechaVenta}</b> para <b>${clienteNombre}</b>?<br><br>` +
            `📝 <b>Motivo registrado:</b><br>${motivoCargo}<br><br>` +
            `💳 <b>Cuenta Corriente:</b> Se descontarán los $${totalUSD} USD de la deuda del cliente.<br>` +
            `📦 <b>Inventario:</b> No se modificará el stock ya que fue un préstamo / cargo directo de saldo.<br><br>` +
            `⚠️ <b>Esta acción eliminará el cargo y actualizará el saldo del cliente inmediatamente.</b>`;
    } else {
        mensajeConfirm = `¿Confirmas que deseas deshacer y anular la compra <b>#${venta.id}</b> de <b>$${totalUSD} USD</b> (${tipoPago}) realizada el <b>${fechaVenta}</b> para <b>${clienteNombre}</b>?<br><br>` +
            (stockYaDevueltoONoDescontado
                ? `📦 <b>Inventario:</b> El stock de esta venta ya fue devuelto anteriormente (o no fue descontado), por lo que <b>no se sumará nuevamente</b>.<br><br>`
                : `📦 <b>Productos a devolver al inventario:</b><br>${resumenItems}<br><br>`) +
            (esCredito 
                ? `💳 <b>Cuenta Corriente:</b> Se descontará el cargo de $${totalUSD} USD de la deuda del cliente.<br><br>` 
                : `💰 <b>Venta Contado:</b> Se revertirá el cargo registrado en caja.<br><br>`) +
            `⚠️ <b>Esta acción eliminará permanentemente la compra${stockYaDevueltoONoDescontado ? '' : ' y repondrá las unidades al stock'}.</b>`;
    }

    let confirmado = false;
    if (typeof showCustomConfirm === 'function') {
        confirmado = await showCustomConfirm(tituloConfirm, mensajeConfirm, 'danger');
    } else {
        confirmado = confirm(esCargoManual 
            ? `¿Anular el préstamo / cargo #${venta.id} por $${totalUSD} USD a ${clienteNombre}?\n\nMotivo: ${venta.motivo || 'Préstamo'}\nSe descontará de la deuda sin alterar inventario.`
            : `¿Deshacer la compra #${venta.id} por $${totalUSD} USD?\n\nProductos: ${resumenItems}\n\n${stockYaDevueltoONoDescontado ? 'El stock ya estaba devuelto (no se volverá a sumar).' : 'Se devolverá el stock y se descontará la deuda.'}`);
    }

    if (!confirmado) return;

    window._ventasDeshaciendoEnCurso.add(String(venta.id));
    try {
    // 1. Devolver los productos al inventario SOLO si realmente fueron descontados y no devueltos previamente
    const prodsList = Array.isArray(AppState.productos) ? AppState.productos : (typeof productos !== 'undefined' ? productos : []);
    if (!stockYaDevueltoONoDescontado) {
        for (const it of items) {
            if (!it || !it.productoId || it.productoId === 'SALDO_INICIAL' || it.productoId === 'CARGO_MANUAL') continue;
            const prod = prodsList.find(p => p.id === it.productoId || p.codigo === it.productoId);
            if (prod) {
                const cant = Number(it.stockDescontado || (Number(it.cantidad || 1) * Number(it.factorStock || 1)));
                if (cant > 0) {
                    if (window.InventoryApp?.StockService?.devolver) {
                        window.InventoryApp.StockService.devolver(prod.id, cant);
                    } else {
                        prod.stock = Math.max(0, (Number(prod.stock) || 0) + cant);
                    }
                    if (window.InventoryApp?.Firebase?.ajustarStockDelta) {
                        await window.InventoryApp.Firebase.ajustarStockDelta(prod.id, cant, {
                            _origenStock: 'DEVOLUCION_DESHACER_VENTA',
                            _detalleStock: `Venta deshecha ${venta.id}`
                        }).catch(() => {});
                    } else if (window.InventoryApp?.Firebase?.guardarProducto) {
                        window.InventoryApp.Firebase.guardarProducto(prod, { incluirStock: true, origen: 'DEVOLUCION_DESHACER_VENTA' }).catch(() => {});
                    }
                }
            }
        }
        venta.descontadoInventario = false;
        venta.stockDevuelto = true;
    }

    // 2. Quitar la venta de AppState.ventas y window.ventas
    if (Array.isArray(AppState.ventas)) {
        AppState.ventas = AppState.ventas.filter(v => String(v.id) !== String(venta.id));
    }
    if (typeof ventas !== 'undefined' && Array.isArray(ventas)) {
        ventas = ventas.filter(v => String(v.id) !== String(venta.id));
    }

    // 3. Quitar de transacciones y pagos por verificar si estuvieran vinculados (sin borrar otras ventas por referencias genéricas)
    const refsGenericas = new Set(['', 'n/a', 'sin ref', 'crédito-registrado', 'credito-registrado', 'cuenta corriente', 'venta-web', 'crédito auto-servicio', 'credito auto-servicio', 'efectivo', 'efectivo-usd', 'efectivo-ves']);
    const refVentaLimpia = String(venta.referencia || '').trim().toLowerCase();
    const usarRefUnica = Boolean(refVentaLimpia && !refsGenericas.has(refVentaLimpia));
    const txVentaIdEliminar = 'TX_VENTA_' + String(venta.id);
    if (Array.isArray(AppState.transacciones)) {
        AppState.transacciones = AppState.transacciones.filter(t =>
            String(t.id) !== String(venta.id) &&
            String(t.id) !== txVentaIdEliminar &&
            String(t.ventaId) !== String(venta.id) &&
            String(t.pedidoId) !== String(venta.id) &&
            (!usarRefUnica || String(t.referencia || '').trim().toLowerCase() !== refVentaLimpia)
        );
    }
    if (typeof transacciones !== 'undefined' && Array.isArray(transacciones)) {
        transacciones = transacciones.filter(t =>
            String(t.id) !== String(venta.id) &&
            String(t.id) !== txVentaIdEliminar &&
            String(t.ventaId) !== String(venta.id) &&
            String(t.pedidoId) !== String(venta.id) &&
            (!usarRefUnica || String(t.referencia || '').trim().toLowerCase() !== refVentaLimpia)
        );
    }
    if (Array.isArray(AppState.pagosPorVerificar)) {
        AppState.pagosPorVerificar = AppState.pagosPorVerificar.filter(p => 
            String(p.id) !== String(venta.id) && String(p.ventaId) !== String(venta.id) && String(p.pedidoId) !== String(venta.id)
        );
    }

    // 4. Eliminar de Firebase Firestore
    if (window.InventoryApp?.Firebase) {
        if (typeof window.InventoryApp.Firebase.eliminarVentas === 'function') {
            await window.InventoryApp.Firebase.eliminarVentas([venta.id]);
        }
        if (typeof window.InventoryApp.Firebase.eliminarTransaccion === 'function') {
            window.InventoryApp.Firebase.eliminarTransaccion(venta.id).catch(() => {});
            window.InventoryApp.Firebase.eliminarTransaccion(txVentaIdEliminar).catch(() => {});
        }
    }
    if (typeof renderizarTransacciones === 'function') renderizarTransacciones();

    // 5. Guardar en almacenamiento local
    if (window.InventoryApp?.Persistence?.guardar) {
        window.InventoryApp.Persistence.guardar(true);
    }

    // 6. Recalcular y actualizar la deuda del cliente
    const targetCliId = venta.clienteId || clienteIdOpcional;
    let clienteTarget = null;
    if (targetCliId) {
        const listaClientes = Array.isArray(AppState.clientes) ? AppState.clientes : (typeof clientes !== 'undefined' ? clientes : []);
        clienteTarget = listaClientes.find(c => 
            c.id === targetCliId || c.cedula === targetCliId || (c.nombre && venta.clienteNombre && c.nombre.trim().toLowerCase() === venta.clienteNombre.trim().toLowerCase())
        );
        if (clienteTarget) {
            if (typeof calcularEstadoFinancieroCliente === 'function') {
                const nuevoEst = calcularEstadoFinancieroCliente(clienteTarget.id || clienteTarget);
                if (nuevoEst && typeof nuevoEst.saldoDeudaUSD === 'number') {
                    clienteTarget.deudaUSD = nuevoEst.saldoDeudaUSD;
                }
            }
            if (window.InventoryApp?.Firebase?.guardarCliente) {
                window.InventoryApp.Firebase.guardarCliente(clienteTarget, { force: true }).catch(() => {});
            }
        }
    }

    // 7. Notificación administrativa
    if (typeof window.registrarNotificacion === 'function') {
        window.registrarNotificacion({
            id: 'notif_anul_' + Date.now(),
            tipo: 'auditoria',
            subTipo: esCargoManual ? 'cargo_anulado' : 'venta_anulada',
            titulo: esCargoManual ? 'Préstamo / Cargo Anulado' : 'Compra Deshecha / Anulada',
            mensaje: esCargoManual 
                ? `Se anuló el préstamo / cargo #${venta.id} por $${totalUSD} USD (${clienteNombre}). La deuda fue recalculada sin afectar inventario.`
                : `Se deshizo con éxito la compra #${venta.id} por $${totalUSD} USD (${clienteNombre}). El stock fue reincorporado al inventario.`,
            montoUSD: Number(totalUSD),
            paraAdmin: true,
            paraCliente: false
        });
    }

    // 8. Refrescar interfaces
    if (typeof cerrarModalDetalleVenta === 'function') cerrarModalDetalleVenta();
    
    // Si la Ficha 360° está abierta, refrescarla de inmediato
    const modal360 = document.getElementById('modal-cliente-detalle');
    if (modal360 && modal360.classList.contains('active') && targetCliId) {
        if (typeof verDetalleCliente === 'function') {
            verDetalleCliente(targetCliId, false);
        }
    }

    if (typeof renderizarClientes === 'function') renderizarClientes();
    if (typeof actualizarSelectClientes === 'function') actualizarSelectClientes();
    if (typeof renderizarCustomClientePickersPOS === 'function') renderizarCustomClientePickersPOS('both');
    if (typeof actualizarCustomClienteTriggerDisplay === 'function') actualizarCustomClienteTriggerDisplay();
    if (typeof renderizarHistorialVentasAdmin === 'function') renderizarHistorialVentasAdmin();
    if (typeof actualizarBadgeVentasHoy === 'function') actualizarBadgeVentasHoy();
    if (typeof renderizarInventario === 'function') renderizarInventario();
    if (typeof renderizarPosProductos === 'function') renderizarPosProductos();
    if (typeof renderizarTransacciones === 'function') renderizarTransacciones();
    if (typeof renderizarResumenPerdidasEconomicas === 'function') renderizarResumenPerdidasEconomicas();
    if (typeof renderizarNotificaciones === 'function') renderizarNotificaciones();
    if (typeof actualizarBadgesNotificaciones === 'function') actualizarBadgesNotificaciones();

    // 9. Feedback visual
    const msgExito = esCargoManual 
        ? `✅ Préstamo / cargo #${venta.id} anulado con éxito. Se reajustó la deuda sin alterar inventario.`
        : (stockYaDevueltoONoDescontado
            ? `✅ Compra #${venta.id} anulada con éxito. El stock ya estaba devuelto (no se duplicó).`
            : `✅ Compra #${venta.id} deshecha con éxito. Se reincorporaron las unidades al inventario y se ajustó la deuda.`);
    if (typeof showCustomToast === 'function') {
        showCustomToast(msgExito, 'success');
    } else if (typeof alert === 'function') {
        alert(msgExito);
    }
    } finally {
        window._ventasDeshaciendoEnCurso.delete(String(venta.id));
    }
}
