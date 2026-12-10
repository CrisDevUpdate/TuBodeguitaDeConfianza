/* core/helpers.js - shared pure utilities */
window.InventoryApp = window.InventoryApp || {};

function escaparHtmlInventario(valor) {
    return String(valor ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#039;');
}

function normalizarTextoBusqueda(texto) {
    return String(texto || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .trim()
        .toLowerCase()
        .replace(/\s+/g, ' ');
}

function referenciaNormalizada(ref) {
    return String(ref || '')
        .trim()
        .replace(/[\s-]+/g, '')
        .toUpperCase();
}

function normalizarMontoTransaccion(valor) {
    let texto = String(valor ?? '').trim();
    if (!texto) return NaN;

    texto = texto.replace(/\s/g, '');
    if (texto.includes(',') && texto.includes('.')) {
        const ultimo = Math.max(texto.lastIndexOf(','), texto.lastIndexOf('.'));
        const entero = texto.slice(0, ultimo).replace(/[.,]/g, '');
        const decimal = texto.slice(ultimo + 1).replace(/\D/g, '');
        texto = `${entero}.${decimal}`;
    } else if (texto.includes(',')) {
        texto = texto.replace(',', '.');
    }

    const numero = Number(texto);
    return Number.isFinite(numero) ? numero : NaN;
}

/**
 * Obtiene la fecha y hora en zona horaria local del dispositivo en formato YYYY-MM-DD HH:mm.
 * Regla de Oro: NUNCA usar new Date().toISOString() para registrar transacciones locales,
 * ya que en horas de la tarde/noche (ej. > 8:00 PM en UTC-4) UTC adelanta el calendario al día siguiente.
 */
function obtenerFechaHoraLocal(d = new Date()) {
    const fecha = (d instanceof Date && !isNaN(d.getTime())) ? d : new Date();
    const pad = n => String(n).padStart(2, '0');
    const anio = fecha.getFullYear();
    const mes = pad(fecha.getMonth() + 1);
    const dia = pad(fecha.getDate());
    const horas = pad(fecha.getHours());
    const minutos = pad(fecha.getMinutes());
    return `${anio}-${mes}-${dia} ${horas}:${minutos}`;
}
window.obtenerFechaHoraLocal = obtenerFechaHoraLocal;

function fechaHoraActual(d = new Date()) {
    return obtenerFechaHoraLocal(d);
}
window.fechaHoraActual = fechaHoraActual;

/**
 * Obtiene la fecha de hoy en formato YYYY-MM-DD en la zona horaria local del dispositivo.
 */
function obtenerFechaHoyISO(d = new Date()) {
    const fecha = (d instanceof Date && !isNaN(d.getTime())) ? d : new Date();
    const pad = n => String(n).padStart(2, '0');
    return `${fecha.getFullYear()}-${pad(fecha.getMonth() + 1)}-${pad(fecha.getDate())}`;
}
window.obtenerFechaHoyISO = obtenerFechaHoyISO;

/**
 * Convierte una fecha en formato YYYY-MM-DD HH:mm o ISO al formato legible en español:
 * DD/MM/YYYY hh:mm a.m./p.m. (ejemplo: 10/10/2026 08:11 p.m.)
 */
function formatearFechaLegible(fechaStr) {
    if (!fechaStr || fechaStr === '—' || fechaStr === '-') return '—';
    const partes = String(fechaStr).trim().split(' ');
    const f = partes[0] || '';
    const h = partes[1] || '';

    // Si viene en formato YYYY-MM-DD
    const mIso = f.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
    let fechaFmt = f;
    if (mIso) {
        const dia = String(mIso[3]).padStart(2, '0');
        const mes = String(mIso[2]).padStart(2, '0');
        const anio = mIso[1];
        fechaFmt = `${dia}/${mes}/${anio}`;
    }

    if (!h) return fechaFmt;

    // Convertir HH:mm a formato 12 horas con am/pm
    const mHora = h.match(/^(\d{1,2}):(\d{1,2})/);
    if (mHora) {
        let horas = parseInt(mHora[1], 10);
        const mins = String(mHora[2]).padStart(2, '0');
        const ampm = horas >= 12 ? 'p.m.' : 'a.m.';
        horas = horas % 12;
        horas = horas ? horas : 12;
        const hora12 = `${String(horas).padStart(2, '0')}:${mins} ${ampm}`;
        return `${fechaFmt} ${hora12}`;
    }

    return `${fechaFmt} ${h}`;
}
window.formatearFechaLegible = formatearFechaLegible;

/**
 * Convierte una hora en formato HH:mm a formato 12 horas con a.m. / p.m.
 */
function formatearHoraLegible(horaStr) {
    if (!horaStr || horaStr === '—' || horaStr === '-') return '—';
    const m = String(horaStr).trim().match(/^(\d{1,2}):(\d{1,2})/);
    if (!m) return horaStr;
    let horas = parseInt(m[1], 10);
    const mins = String(m[2]).padStart(2, '0');
    const ampm = horas >= 12 ? 'p.m.' : 'a.m.';
    horas = horas % 12;
    horas = horas ? horas : 12;
    return `${String(horas).padStart(2, '0')}:${mins} ${ampm}`;
}
window.formatearHoraLegible = formatearHoraLegible;

/**
 * Normaliza y sanea la fecha de un registro de venta o transacción.
 * Si la fecha fue guardada con UTC ISO adelantando el día (ej. en la noche), la convierte a la fecha local real.
 */
function normalizarFechaVenta(v) {
    if (!v) return '—';

    // 1. Timestamp numérico o Firestore Timestamp
    let ts = 0;
    if (v.createdAt && typeof v.createdAt.toDate === 'function') {
        ts = v.createdAt.toDate().getTime();
    } else if (v.createdAt && typeof v.createdAt.seconds === 'number') {
        ts = v.createdAt.seconds * 1000;
    } else if (typeof v.timestamp === 'number' && v.timestamp > 0) {
        ts = v.timestamp;
    } else if (typeof v.createdAt === 'number' && v.createdAt > 0) {
        ts = v.createdAt;
    } else if (v.creadoEn && typeof v.creadoEn.toDate === 'function') {
        ts = v.creadoEn.toDate().getTime();
    } else if (v.fecha && typeof v.fecha.toDate === 'function') {
        ts = v.fecha.toDate().getTime();
    }

    // 2. Si no tiene timestamp directo, verificar si hay transacción contable vinculada
    if (!ts && v.id && window.AppState && Array.isArray(window.AppState.transacciones)) {
        const tx = window.AppState.transacciones.find(t => t.pedidoId === v.id || t.id === v.id);
        if (tx && tx.id && String(tx.id).startsWith('TX_')) {
            const num = parseInt(String(tx.id).replace('TX_', ''), 10);
            if (!isNaN(num) && num > 1000000000000) {
                ts = num;
            }
        }
    }

    // Si tenemos timestamp numérico confiable, retornar la fecha local exacta
    if (ts > 0) {
        return obtenerFechaHoraLocal(new Date(ts));
    }

    // 3. Inspeccionar v.fecha como cadena
    if (v.fecha && typeof v.fecha === 'string') {
        const str = v.fecha.trim();
        if (!str || str === '—' || str === '-') return '—';

        // Si es formato ISO completo (contiene 'T' y 'Z' u offset)
        if (str.includes('T') && (str.includes('Z') || str.includes('+') || (str.split('-').length > 3))) {
            const parsed = new Date(str);
            if (!isNaN(parsed.getTime())) {
                return obtenerFechaHoraLocal(parsed);
            }
        }

        // Si es formato "YYYY-MM-DD HH:mm"
        const mIso = str.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[ T](\d{1,2}):(\d{1,2}))?/);
        if (mIso) {
            const y = parseInt(mIso[1], 10);
            const mo = parseInt(mIso[2], 10);
            const d = parseInt(mIso[3], 10);
            const h = mIso[4] ? parseInt(mIso[4], 10) : 0;
            const mi = mIso[5] ? parseInt(mIso[5], 10) : 0;

            const ahora = new Date();
            const hoyISO = obtenerFechaHoyISO(ahora);
            const fechaStr = `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;

            // Detección de desfase UTC: Si la fecha registrada es mañana y en horas de madrugada (<= 5:00 AM),
            // se trata de una fecha generada por new Date().toISOString() en UTC 0 durante la noche anterior.
            if (fechaStr > hoyISO && h <= 5) {
                const dUtc = new Date(Date.UTC(y, mo - 1, d, h, mi));
                return obtenerFechaHoraLocal(dUtc);
            }

            return `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')} ${String(h).padStart(2, '0')}:${String(mi).padStart(2, '0')}`;
        }

        // Formato DD/MM/YYYY
        const mLat = str.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})(?:[ T](\d{1,2}):(\d{1,2}))?/);
        if (mLat) {
            const d = parseInt(mLat[1], 10);
            const mo = parseInt(mLat[2], 10);
            const y = parseInt(mLat[3], 10);
            const h = mLat[4] ? parseInt(mLat[4], 10) : 0;
            const mi = mLat[5] ? parseInt(mLat[5], 10) : 0;
            return `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')} ${String(h).padStart(2, '0')}:${String(mi).padStart(2, '0')}`;
        }
    }

    return v.fecha || '—';
}
window.normalizarFechaVenta = normalizarFechaVenta;

/**
 * Normaliza y sanea las fechas de todas las ventas en AppState.ventas
 */
function normalizarTodasLasVentas() {
    if (!window.AppState || !Array.isArray(window.AppState.ventas)) return;
    let ventasActualizadas = false;
    window.AppState.ventas.forEach(v => {
        if (v) {
            v.fecha = normalizarFechaVenta(v);

            // Reconciliación de ventas a crédito y ventas en caja POS:
            // Toda venta a crédito otorgada o venta registrada en caja por el administrador/cajero
            // que no esté cancelada ni rechazada, debe figurar como CONFIRMADA (afectó inventario y cuenta del cliente).
            const esCredito = Boolean(
                v.tipo === 'Crédito' || 
                v.tipo === 'credito' || 
                v.tipoPago === 'Crédito' || 
                v.tipoPago === 'credito' || 
                v.metodoPago === 'Crédito' || 
                v.metodoPago === 'credito' || 
                v.modalidad === 'CREDITO' || 
                v.esCredito === true || 
                String(v.id || '').toUpperCase().startsWith('CRE_') || 
                v.referencia === 'CRÉDITO-REGISTRADO' || 
                v.referencia === 'Cuenta Corriente' || 
                String(v.referencia || '').toLowerCase().includes('crédito') || 
                String(v.metodoDetalle || '').toLowerCase().includes('crédito')
            );
            const estadoNorm = String(v.estado || '').trim().toUpperCase();
            const esCancelada = estadoNorm === 'CANCELADO' || estadoNorm === 'RECHAZADO' || estadoNorm === 'FALLIDO';

            if (esCredito && !esCancelada) {
                if (estadoNorm === 'PENDIENTE' || estadoNorm === 'PENDIENTE_CONFIRMACION' || estadoNorm === 'POR_VERIFICAR' || v.confirmada === false) {
                    v.estado = 'CONFIRMADO';
                    v.confirmada = true;
                    ventasActualizadas = true;
                    if (window.InventoryApp?.Firebase && typeof window.InventoryApp.Firebase.guardarVentaEstado === 'function') {
                        window.InventoryApp.Firebase.guardarVentaEstado(v.id, 'CONFIRMADO', true).catch(() => {});
                    }
                }
            }
        }
    });

    if (ventasActualizadas && window.InventoryApp?.Persistence?.guardar) {
        window.InventoryApp.Persistence.guardar(false);
    }
}
window.normalizarTodasLasVentas = normalizarTodasLasVentas;

/**
 * Sanea y reconcilia el catálogo de productos para asegurar que ningún producto regular
 * (ej. "Tripack de jugo", "Sixpack", galletas o víveres) sea catalogado erróneamente como combo.
 * Si un producto no es un combo legítimo, revierte sus flags a producto estándar y sincroniza.
 */
function sanitizarProductosCombos(sincronizarNube = false) {
    if (!window.AppState || !Array.isArray(window.AppState.productos)) return;
    let actualizados = false;
    window.AppState.productos.forEach(p => {
        if (!p) return;
        const esVerdadero = (typeof esProductoCombo === 'function')
            ? esProductoCombo(p)
            : Boolean(Array.isArray(p.items) && p.items.length > 0);

        if (!esVerdadero && (p.esCombo === true || p.tipo === 'combo' || p.isCombo === true)) {
            p.esCombo = false;
            p.tipo = 'producto';
            p.isCombo = false;
            actualizados = true;
            if (sincronizarNube && window.InventoryApp?.Firebase && typeof window.InventoryApp.Firebase.guardarProducto === 'function') {
                window.InventoryApp.Firebase.guardarProducto(p, { incluirStock: false }).catch(() => {});
            }
        }
    });

    if (actualizados) {
        try {
            localStorage.setItem('bodeguita_client_cache_prods_v2', JSON.stringify(window.AppState.productos));
            localStorage.setItem('bodeguita_cache_productos', JSON.stringify(window.AppState.productos));
        } catch (e) {}
        if (window.InventoryApp?.Persistence?.guardar) {
            window.InventoryApp.Persistence.guardar(false);
        }
    }
}
window.sanitizarProductosCombos = sanitizarProductosCombos;
if (window.InventoryApp) window.InventoryApp.sanitizarProductosCombos = sanitizarProductosCombos;

/**
 * Determina si una venta o transacción se encuentra debidamente confirmada.
 * - Las ventas a crédito ya otorgadas/registradas representan desembolsos asentados en la cuenta
 *   corriente del cliente con inventario ya despachado, por lo que se consideran CONFIRMADAS
 *   (a menos que figuren como canceladas o rechazadas).
 * - Una venta al contado pendiente de verificación/aprobación bancaria o en estado "Confirmando"
 *   NO se considera confirmada hasta que el pago sea validado.
 */
function esVentaOTransaccionConfirmada(venta) {
    if (!venta) return false;

    const estado = String(venta.estado || '').trim().toUpperCase();
    const esCancelada = estado === 'CANCELADO' || estado === 'RECHAZADO' || estado === 'FALLIDO';
    if (esCancelada) return false;

    // 1. Las ventas a crédito otorgadas son firmes en cuenta corriente (no requieren comprobante bancario)
    const esCredito = Boolean(
        venta.tipo === 'Crédito' || 
        venta.tipo === 'credito' || 
        venta.tipoPago === 'Crédito' || 
        venta.tipoPago === 'credito' || 
        venta.metodoPago === 'Crédito' || 
        venta.metodoPago === 'credito' || 
        venta.modalidad === 'CREDITO' || 
        venta.esCredito === true || 
        String(venta.id || '').toUpperCase().startsWith('CRE_') || 
        venta.referencia === 'CRÉDITO-REGISTRADO' || 
        venta.referencia === 'Cuenta Corriente' || 
        String(venta.referencia || '').toLowerCase().includes('crédito') || 
        String(venta.metodoDetalle || '').toLowerCase().includes('crédito')
    );
    if (esCredito) {
        return true;
    }

    // 2. Verificación de flags explícitos de no confirmación o pendiente
    if (venta.confirmada === false || venta.pendiente === true) return false;

    // 3. Verificación de estados no confirmados
    const estadosNoConfirmados = [
        'PENDIENTE',
        'PENDIENTE_CONFIRMACION',
        'PENDIENTE_VERIFICACION',
        'POR_VERIFICAR',
        'CONFIRMANDO'
    ];
    if (estadosNoConfirmados.includes(estado)) {
        return false;
    }

    const vId = String(venta.id || '').trim();
    const ref = String(venta.referencia || '').trim();
    const refNorm = (ref && ref !== 'N/A' && ref !== 'CRÉDITO-REGISTRADO') ? ref.toLowerCase() : '';

    // 3. Si existe un registro pendiente en PagosPorVerificar de Firestore/AppState para esta venta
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

    // 4. Si existe una transacción contable en AppState.transacciones vinculada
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

/**
 * Normaliza URLs de imágenes de Vercel Blob.
 * Si la URL pertenece a un store privado de Vercel Blob (que daría error 403 al navegador directo),
 * la convierte automáticamente al proxy seguro autenticado /api/avatar/view.
 */
function normalizarUrlBlob(url) {
    if (!url || typeof url !== 'string') return '';
    const str = url.trim();
    if (!str) return '';
    if (str.includes('.private.blob.vercel-storage.com/')) {
        try {
            const parsed = new URL(str);
            const pathname = parsed.pathname.replace(/^\/+/, '');
            return `/api/avatar/view?pathname=${encodeURIComponent(pathname)}`;
        } catch (e) {
            const idx = str.indexOf('.private.blob.vercel-storage.com/');
            const sub = str.substring(idx + '.private.blob.vercel-storage.com/'.length).split('?')[0];
            return `/api/avatar/view?pathname=${encodeURIComponent(sub)}`;
        }
    }
    return str;
}
window.normalizarUrlBlob = normalizarUrlBlob;

/**
 * Genera una ilustración vectorial SVG hermosa, nítida y 100% offline para cada producto.
 * Garantiza cero peticiones de red, cero consumo de cuota y máxima velocidad de carga.
 */
function generarSvgProducto(nombre = 'Producto', categoria = 'Snacks') {
    const nom = String(nombre || 'Producto').trim();
    const cat = String(categoria || 'General').trim();
    const nomLower = nom.toLowerCase();
    const catLower = cat.toLowerCase();

    let c1 = '#0D9488';
    let c2 = '#047857';
    let badgeText = 'TU BODEGUITA';
    let iconSvg = '';

    if (nomLower.includes('dorito') || nomLower.includes('nacho')) {
        c1 = '#DC2626';
        c2 = '#EA580C';
        badgeText = 'SNACK CRUJIENTE';
        // Triángulos de nachos crujientes con especias
        iconSvg = `
            <polygon points="200,90 280,225 120,225" fill="#FBBF24" stroke="#D97706" stroke-width="6" stroke-linejoin="round"/>
            <polygon points="160,130 220,230 100,230" fill="#F59E0B" stroke="#B45309" stroke-width="5" opacity="0.85" stroke-linejoin="round"/>
            <circle cx="195" cy="150" r="4" fill="#B91C1C"/>
            <circle cx="175" cy="185" r="5" fill="#B91C1C"/>
            <circle cx="225" cy="190" r="4.5" fill="#B91C1C"/>
            <circle cx="190" cy="210" r="4" fill="#B91C1C"/>
        `;
    } else if (nomLower.includes('toston') || nomLower.includes('chicharron') || nomLower.includes('papa')) {
        c1 = '#D97706';
        c2 = '#B45309';
        badgeText = 'TOSTONES & CHIPS';
        // Ruedas de tostones dorados fritos
        iconSvg = `
            <ellipse cx="170" cy="165" rx="55" ry="42" fill="#FCD34D" stroke="#D97706" stroke-width="5" transform="rotate(-15 170 165)"/>
            <ellipse cx="230" cy="150" rx="50" ry="38" fill="#FBBF24" stroke="#B45309" stroke-width="5" transform="rotate(20 230 150)"/>
            <ellipse cx="195" cy="200" rx="60" ry="45" fill="#F59E0B" stroke="#92400E" stroke-width="6" transform="rotate(5 195 200)"/>
            <path d="M 175 190 Q 195 180 215 195" stroke="#78350F" stroke-width="3" fill="none" opacity="0.6"/>
            <path d="M 165 205 Q 195 215 225 205" stroke="#78350F" stroke-width="3" fill="none" opacity="0.6"/>
        `;
    } else if (nomLower.includes('pepito') || nomLower.includes('cheese') || nomLower.includes('cheetos') || nomLower.includes('aro') || catLower.includes('snack')) {
        c1 = '#EA580C';
        c2 = '#C2410C';
        badgeText = 'SNACK DE QUESO';
        // Aros y roscas de maíz inflado con queso
        iconSvg = `
            <circle cx="170" cy="150" r="42" fill="none" stroke="#FBBF24" stroke-width="20" stroke-linecap="round"/>
            <circle cx="230" cy="180" r="38" fill="none" stroke="#F59E0B" stroke-width="18" stroke-linecap="round"/>
            <circle cx="160" cy="205" r="32" fill="none" stroke="#FCD34D" stroke-width="16" stroke-linecap="round"/>
            <circle cx="230" cy="130" r="8" fill="#F59E0B"/>
            <circle cx="130" cy="170" r="6" fill="#FBBF24"/>
        `;
    } else if (nomLower.includes('malta')) {
        c1 = '#451A03';
        c2 = '#78350F';
        badgeText = 'MALTA NUTRITIVA';
        // Botella de malta con corona de espuma
        iconSvg = `
            <path d="M 180 90 L 220 90 L 220 120 L 245 155 L 245 240 Q 245 250 235 250 L 165 250 Q 155 250 155 240 L 155 155 L 180 120 Z" fill="#291102" stroke="#B45309" stroke-width="6"/>
            <rect x="175" y="78" width="50" height="15" rx="5" fill="#D97706"/>
            <ellipse cx="200" cy="180" rx="35" ry="30" fill="#F59E0B" opacity="0.25"/>
            <text x="200" y="195" font-family="sans-serif" font-weight="900" font-size="28" fill="#FCD34D" text-anchor="middle">M</text>
            <ellipse cx="200" cy="80" rx="28" ry="10" fill="#FEF3C7" opacity="0.9"/>
        `;
    } else if (nomLower.includes('jugo') || nomLower.includes('refresco') || nomLower.includes('agua') || catLower.includes('bebida')) {
        c1 = '#0284C7';
        c2 = '#0369A1';
        badgeText = 'BEBIDA FRÍA';
        // Vaso refrescante con hielo y pajita
        iconSvg = `
            <path d="M 160 110 L 240 110 L 225 245 Q 225 255 215 255 L 185 255 Q 175 255 175 245 Z" fill="#38BDF8" stroke="#FFFFFF" stroke-width="6" opacity="0.9"/>
            <line x1="215" y1="70" x2="190" y2="170" stroke="#F43F5E" stroke-width="8" stroke-linecap="round"/>
            <rect x="180" y="140" width="22" height="22" rx="4" fill="#FFFFFF" opacity="0.8" transform="rotate(15 180 140)"/>
            <rect x="200" y="180" width="20" height="20" rx="4" fill="#FFFFFF" opacity="0.8" transform="rotate(-10 200 180)"/>
        `;
    } else if (nomLower.includes('pinguinito')) {
        c1 = '#3B0764';
        c2 = '#581C87';
        badgeText = 'PASTELITO';
        // Pastelito de chocolate relleno con espiral blanca característica
        iconSvg = `
            <path d="M 150 160 Q 200 130 250 160 L 240 235 Q 200 250 160 235 Z" fill="#2E1065" stroke="#7E22CE" stroke-width="6"/>
            <ellipse cx="200" cy="160" rx="50" ry="24" fill="#1E1B4B"/>
            <path d="M 165 160 Q 180 152 195 160 T 225 160 T 240 160" fill="none" stroke="#FFFFFF" stroke-width="7" stroke-linecap="round"/>
            <ellipse cx="200" cy="200" rx="14" ry="10" fill="#FEF08A"/>
        `;
    } else if (nomLower.includes('chocolate') || nomLower.includes('samba') || nomLower.includes('galak') || nomLower.includes('toronto')) {
        c1 = '#581C87';
        c2 = '#701A75';
        badgeText = 'CHOCOLATE';
        // Tableta de chocolate dividida en cuadros
        iconSvg = `
            <rect x="150" y="110" width="100" height="130" rx="12" fill="#3B1D11" stroke="#9A3412" stroke-width="6"/>
            <rect x="160" y="122" width="36" height="30" rx="4" fill="#5A2E1B" stroke="#78350F" stroke-width="2"/>
            <rect x="204" y="122" width="36" height="30" rx="4" fill="#5A2E1B" stroke="#78350F" stroke-width="2"/>
            <rect x="160" y="160" width="36" height="30" rx="4" fill="#5A2E1B" stroke="#78350F" stroke-width="2"/>
            <rect x="204" y="160" width="36" height="30" rx="4" fill="#5A2E1B" stroke="#78350F" stroke-width="2"/>
            <rect x="160" y="198" width="36" height="30" rx="4" fill="#5A2E1B" stroke="#78350F" stroke-width="2"/>
            <rect x="204" y="198" width="36" height="30" rx="4" fill="#5A2E1B" stroke="#78350F" stroke-width="2"/>
        `;
    } else if (nomLower.includes('oreo')) {
        c1 = '#0F172A';
        c2 = '#1E3A8A';
        badgeText = 'GALLETAS';
        // Galleta sándwich Oreo rellena
        iconSvg = `
            <circle cx="200" cy="175" r="58" fill="#18181B" stroke="#3F3F46" stroke-width="5"/>
            <circle cx="200" cy="175" r="46" fill="none" stroke="#52525B" stroke-width="4" stroke-dasharray="8 6"/>
            <rect x="150" y="170" width="100" height="12" rx="6" fill="#F8FAFC" opacity="0.95"/>
            <text x="200" y="183" font-family="sans-serif" font-weight="900" font-size="18" fill="#E4E4E7" text-anchor="middle" letter-spacing="2">OREO</text>
        `;
    } else if (nomLower.includes('galleta') || nomLower.includes('club') || nomLower.includes('kraker') || nomLower.includes('susy') || nomLower.includes('cocosette') || catLower.includes('galleta')) {
        c1 = '#B45309';
        c2 = '#78350F';
        badgeText = 'GALLETAS';
        // Galleta dorada crujiente
        iconSvg = `
            <rect x="150" y="125" width="100" height="100" rx="16" fill="#FDE68A" stroke="#D97706" stroke-width="6"/>
            <circle cx="175" cy="150" r="5" fill="#B45309"/>
            <circle cx="200" cy="150" r="5" fill="#B45309"/>
            <circle cx="225" cy="150" r="5" fill="#B45309"/>
            <circle cx="175" cy="175" r="5" fill="#B45309"/>
            <circle cx="200" cy="175" r="5" fill="#B45309"/>
            <circle cx="225" cy="175" r="5" fill="#B45309"/>
            <circle cx="175" cy="200" r="5" fill="#B45309"/>
            <circle cx="200" cy="200" r="5" fill="#B45309"/>
            <circle cx="225" cy="200" r="5" fill="#B45309"/>
        `;
    } else if (nomLower.includes('gomita') || nomLower.includes('chicle') || nomLower.includes('chupeta') || nomLower.includes('bocadillo') || catLower.includes('dulce') || catLower.includes('chuchería')) {
        c1 = '#BE185D';
        c2 = '#831843';
        badgeText = 'CONFITERÍA';
        // Dulce envuelto con destellos
        iconSvg = `
            <circle cx="200" cy="175" r="42" fill="#FB7185" stroke="#E11D48" stroke-width="6"/>
            <polygon points="158,175 125,145 130,205" fill="#FDA4AF" stroke="#E11D48" stroke-width="4"/>
            <polygon points="242,175 275,145 270,205" fill="#FDA4AF" stroke="#E11D48" stroke-width="4"/>
            <circle cx="190" cy="165" r="8" fill="#FFF1F2" opacity="0.8"/>
            <polygon points="200,105 205,120 220,125 205,130 200,145 195,130 180,125 195,120" fill="#FDE047"/>
        `;
    } else if (nomLower.includes('combo') || catLower.includes('combo')) {
        c1 = '#DC2626';
        c2 = '#EA580C';
        badgeText = 'SUPER COMBO';
        // Emblema de combo fuego / ahorro
        iconSvg = `
            <path d="M 200 95 Q 230 140 215 170 Q 240 180 230 215 Q 215 250 170 235 Q 150 205 165 175 Q 155 145 200 95 Z" fill="#FBBF24" stroke="#D97706" stroke-width="6"/>
            <path d="M 195 145 Q 215 170 205 190 Q 220 195 210 215 Q 195 230 180 220 Z" fill="#EF4444"/>
            <text x="200" y="210" font-family="sans-serif" font-weight="900" font-size="34" fill="#FFFFFF" text-anchor="middle">★</text>
        `;
    } else {
        c1 = '#0F766E';
        c2 = '#115E59';
        badgeText = 'TU BODEGUITA';
        // Bolsa de compras de bodega
        iconSvg = `
            <rect x="150" y="130" width="100" height="115" rx="14" fill="#2DD4BF" stroke="#14B8A6" stroke-width="6"/>
            <path d="M 175 130 C 175 95 225 95 225 130" fill="none" stroke="#FFFFFF" stroke-width="7" stroke-linecap="round"/>
            <circle cx="200" cy="180" r="18" fill="#0F766E"/>
            <path d="M 192 180 L 198 186 L 210 174" fill="none" stroke="#FFFFFF" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/>
        `;
    }

    const nombreSeguro = nom.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    const nombreCorto = nombreSeguro.length > 22 ? nombreSeguro.substring(0, 20) + '…' : nombreSeguro;

    const svg = `
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 400" width="100%" height="100%">
  <defs>
    <linearGradient id="bgGrad" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="${c1}"/>
      <stop offset="100%" stop-color="${c2}"/>
    </linearGradient>
    <filter id="shadow" x="-20%" y="-20%" width="140%" height="140%">
      <feDropShadow dx="0" dy="6" stdDeviation="10" flood-color="#000000" flood-opacity="0.35"/>
    </filter>
  </defs>
  <rect width="400" height="400" rx="32" fill="url(#bgGrad)"/>
  <circle cx="200" cy="175" r="115" fill="#ffffff" opacity="0.08"/>
  <circle cx="200" cy="175" r="85" fill="#ffffff" opacity="0.10"/>
  
  <rect x="115" y="24" width="170" height="28" rx="14" fill="#ffffff" opacity="0.22"/>
  <text x="200" y="43" font-family="-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif" font-size="11" font-weight="800" letter-spacing="1.5" fill="#ffffff" text-anchor="middle">${badgeText}</text>
  
  <g filter="url(#shadow)">
    ${iconSvg}
  </g>
  
  <rect x="24" y="316" width="352" height="60" rx="18" fill="rgba(15, 23, 42, 0.70)" stroke="rgba(255,255,255,0.22)" stroke-width="1.5"/>
  <text x="200" y="345" font-family="-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif" font-size="17" font-weight="900" fill="#ffffff" text-anchor="middle" letter-spacing="0.4">${nombreCorto}</text>
  <text x="200" y="364" font-family="-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif" font-size="11" font-weight="600" fill="#cbd5e1" text-anchor="middle" opacity="0.95">Tu Bodeguita de Confianza</text>
</svg>`.trim();

    return 'data:image/svg+xml;utf8,' + encodeURIComponent(svg);
}
window.generarSvgProducto = generarSvgProducto;

/**
 * Manejador inteligente de fallos de imagen:
 * 1. Detiene bucles de error.
 * 2. Si es una URL de red o Blob, consulta el almacén IndexedDB del navegador.
 * 3. Si no está en caché o falla, genera de inmediato el SVG específico del producto.
 * Garantiza que NUNCA desaparezca ninguna imagen de la interfaz.
 */
function alFallarCargaImagen(imgEl, nombre = '', categoria = '') {
    if (!imgEl) return;
    imgEl.onerror = null; // Prevenir cualquier bucle infinito
    
    const nomFinal = nombre || imgEl.getAttribute('data-prod-nombre') || imgEl.alt || 'Producto';
    const catFinal = categoria || imgEl.getAttribute('data-prod-cat') || 'Snacks';
    const srcOriginal = imgEl.getAttribute('data-original-src') || imgEl.getAttribute('data-src') || imgEl.src;
    
    // Si la imagen tenía URL remota o de Vercel Blob, consultar el caché local persistente
    if (window.InventoryApp && window.InventoryApp.ImageCache && typeof window.InventoryApp.ImageCache.obtenerUrlConCache === 'function' && srcOriginal && !srcOriginal.startsWith('data:')) {
        window.InventoryApp.ImageCache.obtenerUrlConCache(srcOriginal).then(cachedUrl => {
            if (cachedUrl && cachedUrl !== srcOriginal && !cachedUrl.includes('photo-1542838132-92c53300491e')) {
                imgEl.src = cachedUrl;
                return;
            }
            imgEl.src = generarSvgProducto(nomFinal, catFinal);
        }).catch(() => {
            imgEl.src = generarSvgProducto(nomFinal, catFinal);
        });
    } else {
        imgEl.src = generarSvgProducto(nomFinal, catFinal);
    }
}
window.alFallarCargaImagen = alFallarCargaImagen;

/**
 * Obtiene la imagen de un producto de forma segura, inteligente y 100% resiliente.
 * - Si el producto tiene una imagen personalizada real (blob, /api/, data:, https://), la utiliza.
 * - Si la imagen está vacía o apunta al viejo estante genérico de verduras, entrega el SVG vectorial oficial.
 */
function obtenerImagenProducto(p) {
    if (!p) return generarSvgProducto('Producto', 'General');
    const raw = (p.imagen || '').trim();
    if (raw && !raw.includes('photo-1542838132-92c53300491e') && !raw.includes('images.unsplash.com')) {
        return typeof normalizarUrlBlob === 'function' ? normalizarUrlBlob(raw) : raw;
    }
    return generarSvgProducto(p.nombre || 'Producto', p.categoria || 'Snacks');
}
window.obtenerImagenProducto = obtenerImagenProducto;

/**
 * Genera un avatar vectorial SVG elegante y 100% offline basado en iniciales.
 */
function generarSvgAvatar(iniciales = 'U') {
    const letra = String(iniciales || 'U').trim().substring(0, 2).toUpperCase();
    const svg = `
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120" width="100%" height="100%">
  <defs>
    <linearGradient id="avGrad" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#0284c7"/>
      <stop offset="100%" stop-color="#0369a1"/>
    </linearGradient>
  </defs>
  <circle cx="60" cy="60" r="58" fill="url(#avGrad)" stroke="#ffffff" stroke-width="4"/>
  <text x="60" y="74" font-family="-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif" font-size="44" font-weight="800" fill="#ffffff" text-anchor="middle">${letra}</text>
</svg>`.trim();
    return 'data:image/svg+xml;utf8,' + encodeURIComponent(svg);
}
window.generarSvgAvatar = generarSvgAvatar;

function alFallarAvatar(imgEl, iniciales = 'U') {
    if (!imgEl) return;
    imgEl.onerror = null;
    imgEl.src = generarSvgAvatar(iniciales);
}
window.alFallarAvatar = alFallarAvatar;

/**
 * Implementación de SHA-256 estándar pura y robusta (funciona en cualquier navegador y contexto http/https/iframe)
 */
function sha256Sync(ascii) {
    function rightRotate(value, amount) {
        return (value >>> amount) | (value << (32 - amount));
    }
    const mathPow = Math.pow;
    const maxWord = mathPow(2, 32);
    let result = '';
    const words = [];
    const asciiBitLength = ascii.length * 8;
    
    // Initial hash value: first 32 bits of the fractional parts of the square roots of the first 8 primes
    let hash = [
        0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
        0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19
    ];
    
    // First 64 prime constants
    const k = [
        0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
        0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
        0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
        0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
        0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
        0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
        0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
        0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
    ];

    let i = 0;
    for (i = 0; i < ascii.length; i++) {
        const j = ascii.charCodeAt(i);
        words[i >> 2] |= j << ((3 - (i % 4)) * 8);
    }
    words[asciiBitLength >> 5] |= 0x80 << (24 - (asciiBitLength % 32));
    words[(((asciiBitLength + 64) >> 9) << 4) + 15] = asciiBitLength;

    const w = new Array(64);
    for (let chunk = 0; chunk < words.length; chunk += 16) {
        let a = hash[0];
        let b = hash[1];
        let c = hash[2];
        let d = hash[3];
        let e = hash[4];
        let f = hash[5];
        let g = hash[6];
        let h = hash[7];

        for (let j = 0; j < 64; j++) {
            if (j < 16) {
                w[j] = words[chunk + j] | 0;
            } else {
                const gamma0 = rightRotate(w[j - 15], 7) ^ rightRotate(w[j - 15], 18) ^ (w[j - 15] >>> 3);
                const gamma1 = rightRotate(w[j - 2], 17) ^ rightRotate(w[j - 2], 19) ^ (w[j - 2] >>> 10);
                w[j] = (w[j - 16] + gamma0 + w[j - 7] + gamma1) | 0;
            }

            const ch = (e & f) ^ (~e & g);
            const maj = (a & b) ^ (a & c) ^ (b & c);
            const sigma0 = rightRotate(a, 2) ^ rightRotate(a, 13) ^ rightRotate(a, 22);
            const sigma1 = rightRotate(e, 6) ^ rightRotate(e, 11) ^ rightRotate(e, 25);
            const temp1 = (h + sigma1 + ch + k[j] + w[j]) | 0;
            const temp2 = (sigma0 + maj) | 0;

            h = g;
            g = f;
            f = e;
            e = (d + temp1) | 0;
            d = c;
            c = b;
            b = a;
            a = (temp1 + temp2) | 0;
        }

        hash[0] = (hash[0] + a) | 0;
        hash[1] = (hash[1] + b) | 0;
        hash[2] = (hash[2] + c) | 0;
        hash[3] = (hash[3] + d) | 0;
        hash[4] = (hash[4] + e) | 0;
        hash[5] = (hash[5] + f) | 0;
        hash[6] = (hash[6] + g) | 0;
        hash[7] = (hash[7] + h) | 0;
    }

    for (let j = 0; j < 8; j++) {
        for (let bit = 3; bit >= 0; bit--) {
            const byte = (hash[j] >> (bit * 8)) & 255;
            result += (byte < 16 ? '0' : '') + byte.toString(16);
        }
    }
    return result;
}

/**
 * Genera un Hash criptográfico SHA-256 irreversible para proteger contraseñas.
 */
function calcularHashSha256(texto) {
    if (!texto && texto !== 0) return '';
    const str = String(texto).trim();
    if (!str) return '';
    return sha256Sync(str);
}

/**
 * Valida si la contraseña introducida coincide con el Hash o texto almacenado.
 */
function verificarPasswordHash(inputPassword, storedPasswordOrHash) {
    if (!inputPassword && inputPassword !== 0) return false;
    const cleanInput = String(inputPassword).trim();
    const cleanStored = String(storedPasswordOrHash || '').trim();

    if (!cleanInput) return false;

    // 1. Coincidencia directa por Hash SHA-256
    const inputHash = calcularHashSha256(cleanInput);
    if (cleanStored && inputHash && cleanStored.toLowerCase() === inputHash.toLowerCase()) {
        return true;
    }

    // 2. Coincidencia para migración de contraseñas previas sin hashear
    if (cleanStored && cleanStored === cleanInput) {
        return true;
    }

    return false;
}

/**
 * Comprueba de forma infalible si un usuario tiene privilegios de Administrador.
 * Reconoce al SuperAdmin por ID, cédula, nombre o correo (independiente de mayúsculas/minúsculas),
 * así como los roles 'admin', 'superadmin' y 'administrador'.
 */
function esUsuarioAdmin(usuario) {
    if (!usuario) return true; // Si no hay usuario en sesión, permitir navegación sin bloquear
    const id = String(usuario.id || '').trim().toUpperCase();
    const ced = String(usuario.cedula || '').trim().toUpperCase();
    const nom = String(usuario.nombre || '').trim().toUpperCase();
    const mail = String(usuario.email || '').trim().toLowerCase();
    const r = String(usuario.rol || '').trim().toLowerCase();

    if (id === 'SUPERADMIN' || ced === 'SUPERADMIN' || nom === 'SUPERADMIN' || mail === 'superadmin@tubodeguita.com') {
        return true;
    }
    return r === 'admin' || r === 'superadmin' || r === 'administrador';
}
window.esUsuarioAdmin = esUsuarioAdmin;
if (window.InventoryApp) window.InventoryApp.esUsuarioAdmin = esUsuarioAdmin;

/**
 * Aplica de forma inmediata la visibilidad del módulo de Reseñas (Admin y Cliente)
 * según window.AppState.moduloResenasActivo (oculto por defecto hasta que el Admin lo active en Configuración).
 */
function aplicarVisibilidadModuloResenas() {
    const activo = Boolean(window.AppState?.moduloResenasActivo);
    const usuario = window.AppState?.usuarioActual;
    const rol = String(usuario?.rol || 'cliente').toLowerCase();
    const esAdmin = Boolean(usuario && (typeof esUsuarioAdmin === 'function' ? esUsuarioAdmin(usuario) : (rol === 'admin' || rol === 'superadmin')));
    const esVendedor = Boolean(usuario && !esAdmin && rol === 'vendedor');
    const esKiosco = Boolean(usuario && !esAdmin && (rol === 'autoservicio' || rol === 'kiosco'));
    const esCliente = Boolean(usuario && !esAdmin && !esVendedor && !esKiosco);

    document.querySelectorAll('#main-nav-tabs .nav-btn[data-tab="admin-resenas"]').forEach(btn => {
        btn.style.display = (activo && esAdmin) ? '' : 'none';
    });
    document.querySelectorAll('#main-nav-tabs .nav-btn[data-tab="cliente-resenas"], #mobile-bottom-nav .bottom-nav-item[data-tab="cliente-resenas"]').forEach(btn => {
        btn.style.display = (activo && esCliente) ? '' : 'none';
    });

    const bannerBtn = document.getElementById('btn-cliente-resenas-banner');
    if (bannerBtn) {
        bannerBtn.style.display = activo ? 'inline-flex' : 'none';
    }

    const configBox = document.getElementById('config-resenas-sugerencias-box');
    if (configBox) {
        configBox.style.display = activo ? '' : 'none';
        if (!activo) configBox.innerHTML = '';
    }

    // Si el usuario estaba dentro de una pestaña de reseñas cuando se ocultó, redirigir limpiamente
    if (!activo) {
        const activeView = document.querySelector('.view-content.active')?.id || document.body.getAttribute('data-active-tab');
        if (activeView === 'admin-resenas') {
            switchTab('pos');
        } else if (activeView === 'cliente-resenas') {
            switchTab('cliente-catalogo');
        }
    }
}
window.aplicarVisibilidadModuloResenas = aplicarVisibilidadModuloResenas;
if (window.InventoryApp) window.InventoryApp.aplicarVisibilidadModuloResenas = aplicarVisibilidadModuloResenas;

/**
 * Aplica de forma consistente el estado de Temporada de Invierno en memoria,
 * premioMes, estilos de puntos y caché local para evitar que se pierda al reiniciar.
 */
function aplicarEstadoModoInvierno(activo) {
    const isWinter = Boolean(activo);
    if (window.AppState) {
        window.AppState.temporadaInviernoActiva = isWinter;
        window.AppState.isWinterMode = isWinter;
        if (window.AppState.premioMes) {
            window.AppState.premioMes.temporadaActiva = !isWinter;
            if (isWinter) {
                if (window.AppState.premioMes.estado !== 'ELIMINADO') {
                    window.AppState.premioMes.estado = 'INVIERNO';
                }
            } else if (window.AppState.premioMes.estado === 'INVIERNO' || window.AppState.premioMes.estado === 'PAUSADO') {
                window.AppState.premioMes.estado = 'ACTIVO';
            }
        }
    }
    try {
        localStorage.setItem('bodeguita_modo_invierno_activo', String(isWinter));
    } catch (_) {}

    if (typeof document !== 'undefined' && document.head) {
        let styleTag = document.getElementById('winter-mode-global-style');
        if (!styleTag) {
            styleTag = document.createElement('style');
            styleTag.id = 'winter-mode-global-style';
            document.head.appendChild(styleTag);
        }
        styleTag.textContent = isWinter
            ? '.cliente-prod-points-badge, .combo-points-badge, #cliente-carrito-puntos-row, .puntos-premio-row, [data-points-badge] { display: none !important; }'
            : '';

        const row = document.getElementById('cliente-carrito-puntos-row');
        if (row) row.style.display = isWinter ? 'none' : 'flex';
        const preview = document.getElementById('cliente-carrito-puntos-preview');
        if (preview && isWinter) preview.textContent = '+0 Pts';
    }
}
window.aplicarEstadoModoInvierno = aplicarEstadoModoInvierno;
if (window.InventoryApp) window.InventoryApp.aplicarEstadoModoInvierno = aplicarEstadoModoInvierno;

// Aplicar estilos iniciales de modo invierno si venía activo en caché antes de responder Firestore
try {
    if (localStorage.getItem('bodeguita_modo_invierno_activo') === 'true') {
        aplicarEstadoModoInvierno(true);
    }
} catch (_) {}

function toggleMainNavTabs() {
    const tabs = document.getElementById('main-nav-tabs');
    const chevron = document.querySelector('.main-nav-mobile-chevron');
    if (!tabs) return;

    const isCollapsed = tabs.classList.contains('nav-tabs-collapsed-mobile');
    if (isCollapsed) {
        tabs.classList.remove('nav-tabs-collapsed-mobile');
        if (chevron) chevron.classList.remove('open');
    } else {
        tabs.classList.add('nav-tabs-collapsed-mobile');
        if (chevron) chevron.classList.add('open');
    }
}
window.toggleMainNavTabs = toggleMainNavTabs;

function switchTab(tabId) {
    if (!tabId) return;

    if (tabId === 'caja-turnos' && !window.AppState?.moduloCajaActivo) {
        tabId = 'pos';
    }
    if (tabId === 'admin-resenas' && !window.AppState?.moduloResenasActivo) {
        tabId = 'pos';
    }
    if (tabId === 'cliente-resenas' && !window.AppState?.moduloResenasActivo) {
        tabId = 'cliente-catalogo';
    }

    // Control de Acceso por Rol Estricto (RBAC) en Navegación
    const usuarioActual = window.AppState?.usuarioActual;
    if (usuarioActual) {
        const rol = (usuarioActual.rol || 'cliente').toLowerCase();
        const esAdmin = typeof esUsuarioAdmin === 'function' ? esUsuarioAdmin(usuarioActual) : (rol === 'admin' || rol === 'superadmin');
        const esVendedor = !esAdmin && rol === 'vendedor';
        const esKiosco = !esAdmin && (rol === 'autoservicio' || rol === 'kiosco');

        if (!esAdmin) {
            if (esKiosco) {
                // Perfil Kiosco / AutoServicio: navegación bloqueada exclusivamente en la interfaz de kiosco
                if (tabId !== 'kiosco-view') {
                    console.warn(`[switchTab] Acceso denegado a "${tabId}" en modo Auto-Servicio/Kiosco.`);
                    tabId = 'kiosco-view';
                }
            } else if (esVendedor) {
                const vendedorAllowed = ['pos', 'clientes', 'historial-ventas', 'notificaciones'];
                if (window.AppState?.moduloCajaActivo) vendedorAllowed.push('caja-turnos');
                if (!vendedorAllowed.includes(tabId)) {
                    console.warn(`[switchTab] Acceso restringido a "${tabId}" para perfil vendedor.`);
                    tabId = 'pos';
                }
            } else {
                // Perfil Cliente: acceso estrictamente limitado a vistas de cliente
                if (!tabId.startsWith('cliente-') && tabId !== 'notificaciones') {
                    console.warn(`[switchTab] Acceso restringido a "${tabId}" para perfil cliente.`);
                    tabId = 'cliente-catalogo';
                }
            }
        }
    }

    const targetView = document.getElementById(tabId);
    if (!targetView) {
        console.warn(`[switchTab] No se encontró la vista con ID: "${tabId}"`);
        return;
    }
    
    const yaEstaActivo = targetView.classList.contains('active') && targetView.style.display === 'block';

    if (!yaEstaActivo) {
        // Ocultar todas las vistas
        const allViews = document.querySelectorAll('.view-content');
        allViews.forEach(v => {
            v.classList.remove('active');
            v.style.display = 'none';
        });

        // Mostrar la vista seleccionada
        targetView.classList.add('active');
        targetView.style.display = 'block';
    }

    // Gestionar visibilidad del footer: ocultar en vistas operacionales (POS, Kiosco, Catálogo)
    document.body.setAttribute('data-active-tab', tabId);
    const appFooter = document.getElementById('bodeguita-app-footer');
    if (appFooter) {
        const vistasSinFooter = ['pos', 'kiosco-view', 'cliente-catalogo'];
        appFooter.style.display = vistasSinFooter.includes(tabId) ? 'none' : 'block';
    }

    // Si salimos de la vista de auto-servicio, ocultar barra flotante y remover clase
    if (tabId !== 'kiosco-view') {
        document.body.classList.remove('modo-autoservicio');
        const barMobileKiosco = document.getElementById('kiosco-bottom-cart-bar');
        if (barMobileKiosco) barMobileKiosco.style.display = 'none';
    }

    // Actualizar botones de navegación desktop
    const allNavButtons = document.querySelectorAll('#main-nav-tabs .nav-btn');
    allNavButtons.forEach(btn => {
        if (btn.getAttribute('data-tab') === tabId) {
            btn.classList.add('active');
        } else {
            btn.classList.remove('active');
        }
    });

    // Actualizar botones de navegación móvil
    const allMobileNavButtons = document.querySelectorAll('#mobile-bottom-nav .bottom-nav-item');
    allMobileNavButtons.forEach(btn => {
        if (btn.getAttribute('data-tab') === tabId) {
            btn.classList.add('active');
        } else {
            btn.classList.remove('active');
        }
    });

    // Desplazamiento suave al inicio
    try {
        const mainContainer = document.getElementById('app-main-container');
        if (mainContainer && typeof mainContainer.scrollTo === 'function') {
            mainContainer.scrollTo({ top: 0, behavior: 'smooth' });
        } else {
            window.scrollTo({ top: 0, behavior: 'smooth' });
        }
    } catch {}

    const renderizarContenidoTab = () => {
        try {
            if (tabId === 'pos') {
                if (typeof actualizarChipsCategoriasPOS === 'function') actualizarChipsCategoriasPOS();
                if (typeof renderizarPosProductos === 'function') renderizarPosProductos();
                if (typeof renderizarCarrito === 'function') renderizarCarrito();
                if (typeof actualizarSelectClientes === 'function') actualizarSelectClientes();
                if (typeof sincronizarClienteSelects === 'function') sincronizarClienteSelects('pos-cliente-select');
                if (window.InventoryApp && window.InventoryApp.CajaTurnos) window.InventoryApp.CajaTurnos.actualizarBadgesTurno();
                if (window.InventoryApp?.PedidosAdelantados?.renderizarBarraPOS) window.InventoryApp.PedidosAdelantados.renderizarBarraPOS();
                if (window.InventoryApp?.PedidosAdelantados?.renderizarBannerPedidoActivoEnPOS) window.InventoryApp.PedidosAdelantados.renderizarBannerPedidoActivoEnPOS();
            } else if (tabId === 'caja-turnos') {
                if (window.InventoryApp && window.InventoryApp.CajaTurnos) {
                    window.InventoryApp.CajaTurnos.actualizarBadgesTurno();
                    window.InventoryApp.CajaTurnos.renderizarVistaCajaTurnos();
                }
            } else if (tabId === 'inventario') {
                if (typeof renderizarInventario === 'function') renderizarInventario();
                if (typeof prepararCodigoNuevoProducto === 'function') prepararCodigoNuevoProducto();
                if (typeof actualizarVistaImagenProducto === 'function') actualizarVistaImagenProducto();
                if (typeof actualizarBadgeReposicionCompras === 'function') actualizarBadgeReposicionCompras();
            } else if (tabId === 'clientes') {
                if (typeof renderizarClientes === 'function') renderizarClientes();
                if (typeof renderizarHistorialClientesEliminados === 'function') renderizarHistorialClientesEliminados();
                if (typeof renderizarAbonosPendientesReportados === 'function') renderizarAbonosPendientesReportados();
            } else if (tabId === 'transacciones') {
                if (typeof renderizarTransacciones === 'function') renderizarTransacciones();
                if (typeof actualizarSelectTransacciones === 'function') actualizarSelectTransacciones();
                if (typeof alCambiarMetodoTransaccionDirecta === 'function') alCambiarMetodoTransaccionDirecta();
                if (typeof renderizarAbonosPendientesReportados === 'function') renderizarAbonosPendientesReportados();
            } else if (tabId === 'facturas') {
                if (typeof inicializarModuloFacturas === 'function') inicializarModuloFacturas();
            } else if (tabId === 'auditoria') {
                if (typeof renderizarAuditoria === 'function') renderizarAuditoria();
                if (typeof renderizarHistorialAuditoria === 'function') renderizarHistorialAuditoria();
                if (typeof renderizarResumenPerdidasEconomicas === 'function') renderizarResumenPerdidasEconomicas();
            } else if (tabId === 'usuarios') {
                if (typeof renderizarUsuarios === 'function') renderizarUsuarios();
                if (typeof actualizarBadgesUsuarios === 'function') actualizarBadgesUsuarios();
            } else if (tabId === 'historial-ventas') {
                if (typeof marcarHistorialVentasRevisado === 'function') marcarHistorialVentasRevisado();
                if (typeof renderizarHistorialVentasAdmin === 'function') renderizarHistorialVentasAdmin();
                if (typeof actualizarBadgeVentasHoy === 'function') actualizarBadgeVentasHoy();
            } else if (tabId === 'notificaciones') {
                if (typeof renderizarNotificaciones === 'function') renderizarNotificaciones();
                if (typeof actualizarBadgesNotificaciones === 'function') actualizarBadgesNotificaciones();
            } else if (tabId === 'premio-mes-admin') {
                if (typeof renderizarConfiguradorPremioAdmin === 'function') renderizarConfiguradorPremioAdmin();
            } else if (tabId === 'configuracion') {
                if (typeof renderizarConfiguracionAdmin === 'function') renderizarConfiguracionAdmin();
            } else if (tabId === 'admin-resenas') {
                if (typeof renderizarBuzonResenasAdmin === 'function') renderizarBuzonResenasAdmin();
            } else if (tabId === 'cliente-catalogo') {
                if (typeof renderizarCatalogoCliente === 'function') renderizarCatalogoCliente();
                if (typeof renderizarCarritoCliente === 'function') renderizarCarritoCliente();
                if (window.InventoryApp?.PedidosAdelantados?.actualizarBadgeEncargosCliente) window.InventoryApp.PedidosAdelantados.actualizarBadgeEncargosCliente();
            } else if (tabId === 'cliente-cuenta') {
                if (typeof renderizarEstadoCuentaCliente === 'function') renderizarEstadoCuentaCliente();
            } else if (tabId === 'cliente-premio') {
                if (typeof renderizarPremioMesCliente === 'function') renderizarPremioMesCliente();
            } else if (tabId === 'cliente-resenas') {
                if (typeof renderizarVistaResenasCliente === 'function') renderizarVistaResenasCliente();
            } else if (tabId === 'cliente-perfil') {
                if (typeof renderizarPerfilCliente === 'function') renderizarPerfilCliente();
            } else if (tabId === 'kiosco-view') {
                document.body.classList.add('modo-autoservicio');
                if (window.KioscoModule && typeof window.KioscoModule.init === 'function') {
                    window.KioscoModule.init();
                }
            }

            if (tabId !== 'kiosco-view') {
                const u = window.AppState?.usuarioActual;
                const esAutoServicioUser = u && (u.rol === 'autoservicio' || u.rol === 'kiosco');
                if (!esAutoServicioUser) {
                    document.body.classList.remove('modo-autoservicio');
                }
            }

            if (typeof actualizarBadgesAbonos === 'function') actualizarBadgesAbonos();
        } catch (err) {
            console.warn('[switchTab] Advertencia al renderizar tab:', tabId, err);
        }
    };

    // En pantallas móviles, colapsar el menú de navegación para maximizar el espacio de trabajo
    if (window.innerWidth <= 768) {
        const navTabs = document.getElementById('main-nav-tabs');
        const chevron = document.querySelector('.main-nav-mobile-chevron');
        if (navTabs) navTabs.classList.add('nav-tabs-collapsed-mobile');
        if (chevron) chevron.classList.remove('open');
    }

    // Si la pestaña requiere módulos diferidos que aún no se han descargado, cargarlos bajo demanda
    const loader = window.InventoryApp?.ModuleLoader;
    if (loader && typeof loader.necesitaCargaParaTab === 'function' && loader.necesitaCargaParaTab(tabId)) {
        let toastTimer = setTimeout(() => {
            if (typeof window.showCustomToast === 'function') {
                window.showCustomToast('Cargando módulo...', 'info', 1800);
            }
        }, 250);

        loader.asegurarParaTab(tabId)
            .then(() => {
                clearTimeout(toastTimer);
                if (document.body.getAttribute('data-active-tab') === tabId) {
                    renderizarContenidoTab();
                }
            })
            .catch((err) => {
                clearTimeout(toastTimer);
                console.warn('[switchTab] No se pudo cargar el módulo para tab:', tabId, err);
                if (typeof window.showCustomToast === 'function') {
                    window.showCustomToast('No se pudo cargar este módulo. Verifica tu conexión e inténtalo de nuevo.', 'warning', 3500);
                }
            });
        return;
    }

    // Re-renderizado inmediato cuando los módulos ya están en memoria
    renderizarContenidoTab();
}

/**
 * Obtiene la Tasa Oficial BCV del Día activa, verificando variables globales,
 * AppState, y caché local para garantizar cálculos precisos en notificaciones y mensajes.
 */
function obtenerTasaBCVDelDia() {
    let t = 0;
    if (typeof tasaActiva === 'number' && tasaActiva > 0) t = tasaActiva;
    else if (typeof window !== 'undefined' && typeof window.tasaActiva === 'number' && window.tasaActiva > 0) t = window.tasaActiva;
    else if (typeof AppState !== 'undefined' && AppState) {
        if (typeof AppState.tasaActiva === 'number' && AppState.tasaActiva > 0) t = AppState.tasaActiva;
        else if (typeof AppState.tasaUSD_BCV === 'number' && AppState.tasaUSD_BCV > 0) t = AppState.tasaUSD_BCV;
    }
    if (!t && typeof window !== 'undefined' && typeof window.tasaUSD_BCV === 'number' && window.tasaUSD_BCV > 0) t = window.tasaUSD_BCV;
    if (!t && typeof tasaUSD_BCV === 'number' && tasaUSD_BCV > 0) t = tasaUSD_BCV;

    if (!t) {
        try {
            const raw = localStorage.getItem('bodeguita_tasas_bcv');
            if (raw) {
                const parsed = JSON.parse(raw);
                if (parsed && parseFloat(parsed.tasaUSD) > 0) {
                    t = parseFloat(parsed.tasaUSD);
                }
            }
        } catch (_) {}
    }
    return t > 0 ? t : 0;
}
window.obtenerTasaBCVDelDia = obtenerTasaBCVDelDia;

/**
 * Normaliza y sanea montos en Bolívares (VES) y Divisas ($ USD) para cualquier transacción o abono.
 * Garantiza que métodos en Bolívares (Pago Móvil, Transferencias, Efectivo VES) nunca se confundan
 * ni se almacenen/muestren como dólares, sanando datos históricos guardados erróneamente.
 */
function sanitizarAbonoMonedas(a, tasaParam = 0) {
    if (!a) return { esDivisa: false, montoUSD: 0, montoVES: 0 };
    const metodo = String(a.formaPago || a.metodo || a.metodoPago || a.tipoPago || a.tipo || '').trim();
    const esDivisa = a.esDivisasUSD === true || a.monedaOriginal === 'USD' || ((!a.monedaOriginal && a.esDivisasUSD !== false) && (metodo.includes('USD') || metodo.includes('Divisa')));
    const t = Number(a.tasaMomento || tasaParam || window.AppState?.tasaActiva || window.AppState?.tasaUSD_BCV || 0);

    let usd = Number(a.montoUSD || a.totalUSD || 0);
    let ves = Number(a.montoVES || a.totalVES || 0);

    if (esDivisa) {
        if (usd <= 0 && ves > 0 && t > 0) {
            usd = Number((ves / t).toFixed(2));
        } else if (ves <= 0 && usd > 0 && t > 0) {
            ves = Number((usd * t).toFixed(2));
        }
    } else {
        // Método en Bolívares: Pago Móvil, Transferencia Bancaria, Efectivo VES
        if (a.monedaOriginal === 'VES') {
            // Creado con la nueva lógica: montoVES es el monto base en Bs
            if (ves <= 0 && usd > 0 && t > 0) {
                ves = Number((usd * t).toFixed(2));
            } else if (usd <= 0 && ves > 0 && t > 0) {
                usd = Number((ves / t).toFixed(2));
            }
        } else {
            // Histórico / Legacy:
            // Solo reparar registros históricos corruptos (sin monedaOriginal ni tasaMomento y montoUSD absurdo >= 300)
            // Nunca dividir por la tasa abonos legítimos de $50-$299 registrados en Bs.
            if (t > 0 && !a.tasaMomento && usd >= 300 && ves > (usd * 10)) {
                ves = usd;
                usd = Number((ves / t).toFixed(2));
            } else if (ves <= 0 && usd > 0) {
                // Si solo vino usd sin ves para un método en bolívares
                if (t > 0 && !a.tasaMomento && usd >= 300) {
                    ves = usd;
                    usd = Number((ves / t).toFixed(2));
                } else {
                    ves = t > 0 ? Number((usd * t).toFixed(2)) : 0;
                }
            } else if (usd <= 0 && ves > 0 && t > 0) {
                usd = Number((ves / t).toFixed(2));
            }
        }
    }

    return {
        esDivisa,
        montoUSD: isNaN(usd) ? 0 : Number(usd.toFixed(2)),
        montoVES: isNaN(ves) ? 0 : Number(ves.toFixed(2))
    };
}
window.sanitizarAbonoMonedas = sanitizarAbonoMonedas;

function obtenerUmbralStockBajo() {
    try {
        if (window.AppState && typeof window.AppState.umbralStockBajo === 'number' && window.AppState.umbralStockBajo >= 0) {
            return window.AppState.umbralStockBajo;
        }
        const saved = localStorage.getItem('inv_filtro_stock_cant') || localStorage.getItem('umbral_stock_bajo');
        if (saved !== null && !isNaN(parseInt(saved, 10))) {
            const val = Math.max(0, parseInt(saved, 10));
            if (window.AppState) window.AppState.umbralStockBajo = val;
            return val;
        }
    } catch (_) {}
    return 5;
}

function fijarUmbralStockBajo(nuevoUmbral) {
    const val = isNaN(parseInt(nuevoUmbral, 10)) ? 5 : Math.max(0, parseInt(nuevoUmbral, 10));
    if (window.AppState) window.AppState.umbralStockBajo = val;
    try {
        localStorage.setItem('inv_filtro_stock_cant', String(val));
        localStorage.setItem('umbral_stock_bajo', String(val));
    } catch (_) {}

    // Sincronizar input en Inventario si existe en pantalla
    const inputCantEl = document.getElementById('inv-stock-cantidad-input');
    if (inputCantEl && String(inputCantEl.value) !== String(val)) {
        inputCantEl.value = val;
    }

    return val;
}

window.obtenerUmbralStockBajo = obtenerUmbralStockBajo;
window.fijarUmbralStockBajo = fijarUmbralStockBajo;

function obtenerAppWhatsAppPreferida() {
    try {
        return localStorage.getItem('whatsapp_app_preferida') || 'normal';
    } catch (_) {
        return 'normal';
    }
}

function fijarAppWhatsAppPreferida(pref) {
    try {
        localStorage.setItem('whatsapp_app_preferida', pref);
    } catch (_) {}
    return pref;
}

function abrirWhatsAppEnlace({ telefono, mensaje, app = null }) {
    let tel = String(telefono || '').replace(/[^0-9]/g, '');
    if (tel.startsWith('0')) {
        tel = '58' + tel.substring(1);
    } else if (tel.length === 10 && !tel.startsWith('58')) {
        tel = '58' + tel;
    }

    const appPref = app || obtenerAppWhatsAppPreferida();

    if (appPref === 'preguntar') {
        mostrarModalSeleccionWhatsApp({ telefono: tel, mensaje });
        return;
    }

    const textoCodificado = encodeURIComponent(mensaje || '');
    // El parámetro &app=normal (o &app=business) permite a la app nativa y a los scripts enrutar al paquete correcto
    const urlWeb = `https://wa.me/${tel}?text=${textoCodificado}&app=${appPref}`;

    const link = document.createElement('a');
    link.href = urlWeb;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    document.body.appendChild(link);
    link.click();
    setTimeout(() => link.remove(), 300);
}

function mostrarModalSeleccionWhatsApp({ telefono, mensaje }) {
    const modalId = 'modal-seleccion-whatsapp-dinamico';
    let modal = document.getElementById(modalId);
    if (modal) modal.remove();

    modal = document.createElement('div');
    modal.id = modalId;
    modal.className = 'modal active';
    modal.style.cssText = 'position:fixed; inset:0; z-index:99999; background:rgba(0,0,0,0.6); display:flex; align-items:center; justify-content:center; padding:16px; backdrop-filter:blur(3px);';

    modal.innerHTML = `
        <div style="background:var(--bg-card, #ffffff); border-radius:16px; width:100%; max-width:380px; padding:24px; box-shadow:0 10px 30px rgba(0,0,0,0.3); border:1px solid var(--border-light, #e2e8f0); text-align:center;">
            <div style="font-size:2.5rem; margin-bottom:10px;">💬</div>
            <h3 style="margin:0 0 8px 0; font-size:1.15rem; color:var(--text-main, #1e293b); font-weight:800;">¿Con cuál WhatsApp deseas enviar?</h3>
            <p style="margin:0 0 18px 0; font-size:0.85rem; color:var(--text-muted, #64748b);">Selecciona la aplicación de WhatsApp que tiene tu número comercial registrado.</p>

            <div style="display:flex; flex-direction:column; gap:10px;">
                <button type="button" id="btn-wa-opt-normal" style="background:#25d366; color:#ffffff; border:none; border-radius:10px; padding:12px 16px; font-size:0.95rem; font-weight:800; display:flex; align-items:center; justify-content:center; gap:8px; cursor:pointer; box-shadow:0 3px 8px rgba(37,211,102,0.3);">
                    <i class="fab fa-whatsapp" style="font-size:1.2rem;"></i> WhatsApp Normal (Messenger)
                </button>
                <button type="button" id="btn-wa-opt-business" style="background:#128c7e; color:#ffffff; border:none; border-radius:10px; padding:12px 16px; font-size:0.95rem; font-weight:800; display:flex; align-items:center; justify-content:center; gap:8px; cursor:pointer; box-shadow:0 3px 8px rgba(18,140,126,0.3);">
                    <i class="fas fa-briefcase" style="font-size:1.1rem;"></i> WhatsApp Business
                </button>
            </div>

            <div style="margin-top:14px; display:flex; align-items:center; justify-content:center; gap:6px;">
                <input type="checkbox" id="chk-recordar-wa-app" checked style="cursor:pointer; width:16px; height:16px;">
                <label for="chk-recordar-wa-app" style="font-size:0.8rem; color:var(--text-muted, #64748b); cursor:pointer;">Recordar mi elección</label>
            </div>

            <button type="button" id="btn-wa-opt-cancel" style="margin-top:14px; background:none; border:none; color:var(--text-muted, #94a3b8); font-size:0.82rem; cursor:pointer; text-decoration:underline;">
                Cancelar
            </button>
        </div>
    `;

    document.body.appendChild(modal);

    const ejecutarEleccion = (tipo) => {
        const recordar = document.getElementById('chk-recordar-wa-app')?.checked;
        if (recordar) {
            fijarAppWhatsAppPreferida(tipo);
        }
        modal.remove();
        abrirWhatsAppEnlace({ telefono, mensaje, app: tipo });
    };

    document.getElementById('btn-wa-opt-normal').onclick = () => ejecutarEleccion('normal');
    document.getElementById('btn-wa-opt-business').onclick = () => ejecutarEleccion('business');
    document.getElementById('btn-wa-opt-cancel').onclick = () => modal.remove();
    modal.onclick = (e) => { if (e.target === modal) modal.remove(); };
}

window.obtenerAppWhatsAppPreferida = obtenerAppWhatsAppPreferida;
window.fijarAppWhatsAppPreferida = fijarAppWhatsAppPreferida;
window.abrirWhatsAppEnlace = abrirWhatsAppEnlace;
window.mostrarModalSeleccionWhatsApp = mostrarModalSeleccionWhatsApp;

/**
 * Normaliza y verifica si un identificador corresponde a Rebeca (excluido de purgas por fusión)
 */
function esIdentificadorRebeca(objOId) {
    if (!objOId) return false;
    if (typeof objOId === 'string') {
        const s = objOId.trim().toLowerCase();
        return s === 'rebeca' || s === 'rebecca' || s.includes('rebeca') || s.includes('rebecca');
    }
    if (typeof objOId === 'object') {
        const nom = String(objOId.nombre || '').toLowerCase();
        const id = String(objOId.id || '').toLowerCase();
        const vin = String(objOId.clienteVinculado || '').toLowerCase();
        const em = String(objOId.email || '').toLowerCase();
        const ced = String(objOId.cedula || '').toLowerCase();
        const cId = String(objOId.clienteId || '').toLowerCase();
        const uId = String(objOId.usuarioId || '').toLowerCase();
        if (nom.includes('rebeca') || nom.includes('rebecca') || id.includes('rebeca') || vin.includes('rebeca') || em.includes('rebeca') || ced.includes('rebeca') || cId.includes('rebeca') || uId.includes('rebeca')) return true;
        if (Array.isArray(objOId.nombresAnteriores) && objOId.nombresAnteriores.some(n => String(n).toLowerCase().includes('rebeca'))) return true;
        if (Array.isArray(objOId.codigosAnteriores) && objOId.codigosAnteriores.some(c => String(c).toUpperCase() === 'CLI-019')) return true;
    }
    return false;
}
window.esIdentificadorRebeca = esIdentificadorRebeca;

/**
 * Normaliza y verifica si un cliente o ID ha sido eliminado o marcado como duplicado/excluido.
 * Soporta variantes por ID, código normalizado (CLI-002 vs CLI002), cédula limpia y nombre de pila (salvo fusiones).
 */
function esClienteEliminadoOExcluido(clienteOId, eliminadosList = null) {
    const list = Array.isArray(eliminadosList) 
        ? eliminadosList 
        : (Array.isArray(window.AppState?.clientesEliminados) ? window.AppState.clientesEliminados : (window.clientesEliminados || []));
    if (!list || !list.length) return false;

    if (esIdentificadorRebeca(clienteOId)) {
        return false;
    }

    const id = typeof clienteOId === 'object' && clienteOId ? (clienteOId.id || clienteOId.cedula || '') : String(clienteOId || '');
    const nom = typeof clienteOId === 'object' && clienteOId ? String(clienteOId.nombre || '').trim().toLowerCase() : String(clienteOId || '').trim().toLowerCase();

    const idClean = String(id || '').trim().toUpperCase();
    const nomClean = String(nom || '').trim().toLowerCase();
    if (!idClean && !nomClean) return false;

    const normCod = s => {
        let str = String(s || '').trim().toUpperCase().replace(/[\s\-_]/g, '');
        if (str.startsWith('CLIO')) str = 'CLI0' + str.slice(4);
        return str;
    };
    const idNorm = normCod(idClean);

    const cedulaDigitos = s => {
        const digits = String(s || '').replace(/^[VEJPG]/i, '').replace(/\D/g, '');
        return digits.length >= 5 ? digits : '';
    };
    const idDigits = cedulaDigitos(idClean);

    return list.some(e => {
        if (!e) return false;

        const fusId = String(e.fusionadoEn || e.idDestino || '').trim().toUpperCase();
        const fusDigits = cedulaDigitos(fusId);
        if (fusId && idClean && (fusId === idClean || normCod(fusId) === idNorm || (fusDigits && idDigits && fusDigits === idDigits))) {
            return false;
        }

        const eIdClean = String(e.id || e.cedula || '').trim().toUpperCase();
        const eIdNorm = normCod(eIdClean);
        const eDigits = cedulaDigitos(eIdClean);
        const eNom = String(e.nombre || '').trim().toLowerCase();

        // Coincidencia exacta por ID, código normalizado o cédula limpia
        if (idClean && eIdClean && idClean === eIdClean) return true;
        if (idNorm && eIdNorm && idNorm === eIdNorm) return true;
        if (idDigits && eDigits && idDigits === eDigits) return true;

        if (Array.isArray(e.codigosAnteriores) && e.codigosAnteriores.some(c => {
            const cNorm = normCod(c);
            return cNorm === idNorm || String(c).trim().toUpperCase() === idClean;
        })) return true;

        // Caso específico CLI-013 / Johan
        if ((idNorm === 'CLI013' || (nomClean && nomClean === 'johan' && idClean.startsWith('CLI'))) && (eIdNorm === 'CLI013' || (eNom && eNom === 'johan'))) return true;

        // Comparación por nombre (únicamente si no fue una fusión, para no bloquear al sobreviviente)
        const esFusion = e.motivo === 'FUSIÓN / UNIFICACIÓN' || Boolean(e.fusionadoEn) || Boolean(e.idDestino);
        if (!esFusion) {
            if (nomClean && eNom && nomClean === eNom && nomClean.length >= 2) return true;
            if (idClean && eNom && idClean === eNom.toUpperCase() && idClean.length >= 2) return true;
            if (nomClean && eIdClean && nomClean.toUpperCase() === eIdClean) return true;
            if (Array.isArray(e.nombresAnteriores) && e.nombresAnteriores.some(n => String(n).trim().toLowerCase() === nomClean)) return true;
        }

        return false;
    });
}
window.esClienteEliminadoOExcluido = esClienteEliminadoOExcluido;

/**
 * Normaliza una cédula o identificador venezolano para comparaciones sin duplicados.
 * Ejemplos: "V-19.110.433", "v19110433", "19110433" -> "19110433".
 * Si no es una cédula numérica (ej: "CLI-011", "Autoservicio"), devuelve el código en mayúsculas limpio.
 */
function normalizarCedulaComparacion(val) {
    const raw = String(val || '').trim();
    if (!raw) return '';
    const sinPrefijo = raw.replace(/^[VEJPGvejpg][\s\-_.]*/, '');
    const soloDigitos = sinPrefijo.replace(/\D/g, '');
    if (soloDigitos.length >= 5 && !/^CLI/i.test(raw)) {
        return soloDigitos;
    }
    return raw.toUpperCase().replace(/[\s\-_.]/g, '');
}
window.normalizarCedulaComparacion = normalizarCedulaComparacion;

/**
 * Normaliza teléfonos a sus últimos 10 dígitos válidos (ignorando teléfonos placeholder como 04000000000).
 */
function normalizarTelefonoComparacion(tel) {
    const digitos = String(tel || '').replace(/\D/g, '');
    if (digitos.length < 7) return '';
    const ult10 = digitos.slice(-10);
    if (/^0+$/.test(ult10) || ult10 === '0400000000' || ult10 === '4000000000' || ult10 === '4120000000') return '';
    return ult10;
}
window.normalizarTelefonoComparacion = normalizarTelefonoComparacion;

/**
 * Normaliza nombres eliminando acentos, espacios múltiples y mayúsculas para comparación exacta.
 */
function normalizarNombreComparacion(nombre) {
    return String(nombre || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .trim()
        .replace(/\s+/g, ' ')
        .toLowerCase();
}
window.normalizarNombreComparacion = normalizarNombreComparacion;

/**
 * Busca un cliente existente evitando duplicados por:
 * 1) ID exacto / codigoOficial / codigosAnteriores
 * 2) Cédula normalizada (ignora V-, v, guiones y puntos)
 * 3) Teléfono normalizado
 * 4) Email exacto
 * 5) Nombre normalizado (sin acentos/mayúsculas)
 */
function buscarClienteExistenteUniversal(criterio, listaClientes = null) {
    const lista = Array.isArray(listaClientes)
        ? listaClientes
        : (Array.isArray(window.AppState?.clientes) ? window.AppState.clientes : []);
    if (!criterio || !lista.length) return null;

    const critObj = typeof criterio === 'object' ? criterio : { id: String(criterio), cedula: String(criterio) };
    const idRaw = String(critObj.id || '').trim().toUpperCase();
    const cedRaw = String(critObj.cedula || critObj.id || '').trim().toUpperCase();
    const cedNorm = normalizarCedulaComparacion(cedRaw || idRaw);
    const idNorm = normalizarCedulaComparacion(idRaw);
    const telNorm = normalizarTelefonoComparacion(critObj.telefono);
    const emailNorm = String(critObj.email || '').trim().toLowerCase();
    const nomNorm = normalizarNombreComparacion(critObj.nombre);
    const cliIdRef = String(critObj.clienteId || '').trim().toUpperCase();

    // 1. Coincidencia exacta por ID, clienteId, codigoOficial o codigosAnteriores
    let match = lista.find(c => {
        if (!c) return false;
        const cId = String(c.id || '').trim().toUpperCase();
        const cOfic = String(c.codigoOficial || '').trim().toUpperCase();
        const cAnts = Array.isArray(c.codigosAnteriores) ? c.codigosAnteriores.map(x => String(x || '').trim().toUpperCase()) : [];
        if (idRaw && (cId === idRaw || cOfic === idRaw || cAnts.includes(idRaw))) return true;
        if (cliIdRef && (cId === cliIdRef || cOfic === cliIdRef || cAnts.includes(cliIdRef))) return true;
        return false;
    });
    if (match) return match;

    // 2. Coincidencia por cédula normalizada (ej: "v19110433" === "V-19110433" === "19110433")
    if (cedNorm || idNorm) {
        match = lista.find(c => {
            if (!c) return false;
            const cIdN = normalizarCedulaComparacion(c.id);
            const cCedN = normalizarCedulaComparacion(c.cedula);
            const cUidN = normalizarCedulaComparacion(c.usuarioId);
            if (cedNorm && ((cIdN && cIdN === cedNorm) || (cCedN && cCedN === cedNorm) || (cUidN && cUidN === cedNorm))) return true;
            if (idNorm && ((cIdN && cIdN === idNorm) || (cCedN && cCedN === idNorm) || (cUidN && cUidN === idNorm))) return true;
            return false;
        });
        if (match) return match;
    }

    // 3. Coincidencia por teléfono real (no placeholder)
    if (telNorm) {
        match = lista.find(c => c && normalizarTelefonoComparacion(c.telefono) === telNorm);
        if (match) return match;
    }

    // 4. Coincidencia por correo real (no sintético @cliente.com)
    if (emailNorm && !emailNorm.endsWith('@cliente.com')) {
        match = lista.find(c => c && String(c.email || '').trim().toLowerCase() === emailNorm);
        if (match) return match;
    }

    // 5. Coincidencia por nombre exacto normalizado (sin tildes ni mayúsculas)
    if (nomNorm && nomNorm.length >= 3) {
        match = lista.find(c => c && normalizarNombreComparacion(c.nombre) === nomNorm);
        if (match) return match;
    }

    return null;
}
window.buscarClienteExistenteUniversal = buscarClienteExistenteUniversal;

/**
 * Busca un usuario real existente evitando crear documentos fantasma en la colección `usuarios`.
 */
function buscarUsuarioExistenteUniversal(criterio, listaUsuarios = null) {
    const lista = Array.isArray(listaUsuarios)
        ? listaUsuarios
        : (Array.isArray(window.AppState?.usuarios) ? window.AppState.usuarios : []);
    if (!criterio || !lista.length) return null;

    const critObj = typeof criterio === 'object' ? criterio : { id: String(criterio), cedula: String(criterio) };
    const idRaw = String(critObj.id || critObj.cedula || '').trim().toUpperCase();
    const cedNorm = normalizarCedulaComparacion(critObj.cedula || critObj.id);
    const emailNorm = String(critObj.email || '').trim().toLowerCase();
    const telNorm = normalizarTelefonoComparacion(critObj.telefono);

    // Filtrar usuarios reales (ignorar documentos fantasma sin nombre ni rol ni email)
    const reales = lista.filter(u => u && (u.nombre || u.email || u.rol));

    // 1. Coincidencia exacta por id, cedula o clienteId vinculado
    let match = reales.find(u => {
        const uId = String(u.id || '').trim().toUpperCase();
        const uCed = String(u.cedula || '').trim().toUpperCase();
        const uCli = String(u.clienteId || '').trim().toUpperCase();
        return idRaw && (uId === idRaw || uCed === idRaw || uCli === idRaw);
    });
    if (match) return match;

    // 2. Coincidencia por cédula normalizada
    if (cedNorm) {
        match = reales.find(u => {
            const uIdN = normalizarCedulaComparacion(u.id);
            const uCedN = normalizarCedulaComparacion(u.cedula);
            return (uIdN && uIdN === cedNorm) || (uCedN && uCedN === cedNorm);
        });
        if (match) return match;
    }

    // 3. Si criterio era un CLI-xxx, resolverlo a través del cliente en AppState.clientes
    if (idRaw && Array.isArray(window.AppState?.clientes)) {
        const cli = buscarClienteExistenteUniversal({ id: idRaw, cedula: idRaw }, window.AppState.clientes);
        if (cli) {
            const cliCedNorm = normalizarCedulaComparacion(cli.cedula || cli.usuarioId || cli.id);
            match = reales.find(u => {
                const uIdN = normalizarCedulaComparacion(u.id);
                const uCedN = normalizarCedulaComparacion(u.cedula);
                return (cliCedNorm && ((uIdN && uIdN === cliCedNorm) || (uCedN && uCedN === cliCedNorm))) ||
                       (cli.email && u.email && String(cli.email).trim().toLowerCase() === String(u.email).trim().toLowerCase());
            });
            if (match) return match;
        }
    }

    // 4. Coincidencia por email o teléfono
    if (emailNorm && !emailNorm.endsWith('@cliente.com')) {
        match = reales.find(u => String(u.email || '').trim().toLowerCase() === emailNorm);
        if (match) return match;
    }
    if (telNorm) {
        match = reales.find(u => normalizarTelefonoComparacion(u.telefono) === telNorm);
        if (match) return match;
    }

    return null;
}
window.buscarUsuarioExistenteUniversal = buscarUsuarioExistenteUniversal;

if (window.InventoryApp) {
    window.InventoryApp.obtenerUmbralStockBajo = obtenerUmbralStockBajo;
    window.InventoryApp.fijarUmbralStockBajo = fijarUmbralStockBajo;
    window.InventoryApp.obtenerAppWhatsAppPreferida = obtenerAppWhatsAppPreferida;
    window.InventoryApp.fijarAppWhatsAppPreferida = fijarAppWhatsAppPreferida;
    window.InventoryApp.abrirWhatsAppEnlace = abrirWhatsAppEnlace;
    window.InventoryApp.esIdentificadorRebeca = esIdentificadorRebeca;
    window.InventoryApp.esClienteEliminadoOExcluido = esClienteEliminadoOExcluido;
    window.InventoryApp.normalizarCedulaComparacion = normalizarCedulaComparacion;
    window.InventoryApp.buscarClienteExistenteUniversal = buscarClienteExistenteUniversal;
    window.InventoryApp.buscarUsuarioExistenteUniversal = buscarUsuarioExistenteUniversal;
}

/**
 * Helpers globales de Ofertas del Día (disponibles desde el arranque antes de cargar módulos diferidos).
 */
function esProductoEnOferta(p) {
    if (!p) return false;
    return Boolean(p.enOferta === true);
}

function obtenerPrecioEfectivoProducto(p) {
    if (!p) return 0;
    const base = Number(p.precio) || 0;
    if (p.enOferta === true) {
        const po = Number(p.precioOferta);
        if (Number.isFinite(po) && po > 0 && po < base) {
            return po;
        }
    }
    return base;
}

function obtenerPorcentajeOfertaProducto(p) {
    if (!p || p.enOferta !== true) return 0;
    const base = Number(p.precio) || 0;
    const po = Number(p.precioOferta);
    if (!Number.isFinite(po) || po <= 0 || base <= 0 || po >= base) return 0;
    return Math.round(((base - po) / base) * 100);
}

function obtenerEtiquetaOfertaProducto(p) {
    if (!p || p.enOferta !== true) return '';
    const custom = String(p.etiquetaOferta || '').trim();
    if (custom) return custom;
    const pct = obtenerPorcentajeOfertaProducto(p);
    return pct > 0 ? `-${pct}% OFF` : 'Oferta del Día';
}

window.esProductoEnOferta = esProductoEnOferta;
window.obtenerPrecioEfectivoProducto = obtenerPrecioEfectivoProducto;
window.obtenerPorcentajeOfertaProducto = obtenerPorcentajeOfertaProducto;
window.obtenerEtiquetaOfertaProducto = obtenerEtiquetaOfertaProducto;

window.switchTab = switchTab;

window.InventoryApp.Helpers = Object.freeze({
    escaparHtmlInventario,
    normalizarTextoBusqueda,
    referenciaNormalizada,
    normalizarMontoTransaccion,
    fechaHoraActual,
    calcularHashSha256,
    verificarPasswordHash,
    sanitizarAbonoMonedas,
    obtenerUmbralStockBajo,
    fijarUmbralStockBajo,
    switchTab,
    esUsuarioAdmin,
    esIdentificadorRebeca,
    esClienteEliminadoOExcluido,
    normalizarCedulaComparacion,
    normalizarTelefonoComparacion,
    normalizarNombreComparacion,
    buscarClienteExistenteUniversal,
    buscarUsuarioExistenteUniversal,
    esProductoEnOferta,
    obtenerPrecioEfectivoProducto,
    obtenerPorcentajeOfertaProducto,
    obtenerEtiquetaOfertaProducto
});


