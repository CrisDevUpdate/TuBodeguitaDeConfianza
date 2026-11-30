/**
 * modules/recibo-digital.js
 * Comprobante / Recibo Digital descargable (PNG), imprimible y compartible por WhatsApp en 1 toque.
 * Funciona 100% con los datos en memoria de AppState (0 lecturas/escrituras extra en la nube).
 */
(function () {
    window.InventoryApp = window.InventoryApp || {};

    let _reciboActual = null;

    function escHtml(valor) {
        return String(valor == null ? '' : valor)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    function fmtUSD(monto) {
        const num = Number(monto || 0);
        const limpio = Math.abs(num) < 0.005 ? 0 : num;
        return '$' + limpio.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    }

    function fmtBs(monto) {
        const num = Number(monto || 0);
        const limpio = Math.abs(num) < 0.005 ? 0 : num;
        return 'Bs. ' + limpio.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    }

    function notificar(msg, tipo = 'info', duracion = 3000) {
        try {
            if (typeof window.showCustomToast === 'function') {
                window.showCustomToast(msg, tipo, duracion);
            } else if (window.InventoryApp?.Modal?.toast) {
                window.InventoryApp.Modal.toast(msg, tipo, duracion);
            }
        } catch {}
    }

    function esVentaCredito(v) {
        if (!v) return false;
        const tipo = String(v.tipo || '').toLowerCase();
        const tipoPago = String(v.tipoPago || '').toLowerCase();
        const metodo = String(v.metodoPago || '').toLowerCase();
        const ref = String(v.referencia || '').toLowerCase();
        const det = String(v.metodoDetalle || '').toLowerCase();
        const idUp = String(v.id || '').toUpperCase();
        return Boolean(
            tipo === 'crédito' || tipo === 'credito' ||
            tipoPago === 'crédito' || tipoPago === 'credito' ||
            metodo === 'crédito' || metodo === 'credito' ||
            v.modalidad === 'CREDITO' ||
            v.esCredito === true ||
            idUp.startsWith('CRE_') ||
            v.referencia === 'CRÉDITO-REGISTRADO' ||
            ref.includes('crédito') ||
            det.includes('crédito')
        );
    }

    function esClienteGenerico(clienteId, clienteNombre) {
        const cid = String(clienteId || '').trim().toUpperCase();
        const nom = String(clienteNombre || '').trim().toUpperCase();
        if (!cid && !nom) return true;
        return (
            cid === 'CLIENTE-GENERAL' ||
            cid === 'GENERAL' ||
            cid === 'PUBLICO' ||
            cid === 'CONTADO' ||
            cid === 'N/A' ||
            nom === 'CLIENTE GENERAL' ||
            nom === 'PÚBLICO GENERAL' ||
            nom === 'VENTA AL CONTADO'
        );
    }

    function buscarClienteYTelefono(clienteId, nombreFallback) {
        const state = window.AppState || {};
        const cid = String(clienteId || '').trim();
        const cidNorm = cid.toLowerCase();

        const clientes = Array.isArray(state.clientes) ? state.clientes : [];
        const usuarios = Array.isArray(state.usuarios) ? state.usuarios : [];

        const clienteObj = cid
            ? clientes.find(c =>
                String(c.id || '').trim().toLowerCase() === cidNorm ||
                String(c.cedula || '').trim().toLowerCase() === cidNorm
            )
            : null;

        const usuarioObj = cid
            ? usuarios.find(u =>
                String(u.id || '').trim().toLowerCase() === cidNorm ||
                String(u.cedula || '').trim().toLowerCase() === cidNorm ||
                (clienteObj && String(u.id || '').trim().toLowerCase() === String(clienteObj.id || '').trim().toLowerCase())
            )
            : null;

        const nombre = clienteObj?.nombre || usuarioObj?.nombre || nombreFallback || (cid && !esClienteGenerico(cid, '') ? cid : 'Cliente General');
        const telefono = String(
            clienteObj?.telefono ||
            clienteObj?.whatsapp ||
            usuarioObj?.telefono ||
            usuarioObj?.whatsapp ||
            ''
        ).trim();

        return {
            clienteObj,
            usuarioObj,
            id: clienteObj?.id || cid || '',
            cedula: clienteObj?.cedula || usuarioObj?.cedula || cid || '',
            nombre,
            telefono
        };
    }

    function obtenerSaldoCliente(clienteId, clienteObj, tasaBCV) {
        if (!clienteId || esClienteGenerico(clienteId, clienteObj?.nombre)) {
            return { mostrarSaldo: false, saldoUSD: 0, saldoVES: 0 };
        }

        let saldoUSD = null;
        if (typeof window.calcularEstadoFinancieroCliente === 'function') {
            try {
                const est = window.calcularEstadoFinancieroCliente(clienteObj?.id || clienteId);
                if (est && typeof est.saldoDeudaUSD === 'number' && !isNaN(est.saldoDeudaUSD)) {
                    saldoUSD = Math.max(0, Number(est.saldoDeudaUSD));
                }
            } catch {}
        }

        if (saldoUSD === null && clienteObj && typeof clienteObj.deudaUSD !== 'undefined') {
            saldoUSD = Math.max(0, Number(clienteObj.deudaUSD || 0));
        }

        if (saldoUSD === null) {
            return { mostrarSaldo: false, saldoUSD: 0, saldoVES: 0 };
        }

        if (saldoUSD < 0.005) saldoUSD = 0;
        const tasa = Number(tasaBCV || window.AppState?.tasaActiva || window.AppState?.tasaUSD_BCV || 0);
        const saldoVES = tasa > 0 ? saldoUSD * tasa : 0;
        return { mostrarSaldo: true, saldoUSD, saldoVES };
    }

    function formatearFechaRecibo(fechaRaw) {
        if (!fechaRaw) return '—';
        if (typeof window.formatearFechaLegible === 'function') {
            try {
                const res = window.formatearFechaLegible(fechaRaw);
                if (res) return res;
            } catch {}
        }
        return String(fechaRaw);
    }

    function construirDatosReciboVenta(ventaId) {
        const state = window.AppState || {};
        const ventas = Array.isArray(state.ventas) ? state.ventas : [];
        const venta = ventas.find(v => String(v.id) === String(ventaId));
        if (!venta) return null;

        const tasa = Number(venta.tasaBCV || venta.tasaAplicada || state.tasaActiva || state.tasaUSD_BCV || 0);
        const totalUSD = Number(venta.total != null ? venta.total : (venta.totalUSD || 0));
        const totalVES = Number(venta.totalVES || 0) > 0
            ? Number(venta.totalVES)
            : (tasa > 0 ? totalUSD * tasa : 0);

        const esCred = esVentaCredito(venta);
        const clienteInfo = buscarClienteYTelefono(venta.clienteId, venta.clienteNombre);
        const saldoInfo = obtenerSaldoCliente(clienteInfo.id, clienteInfo.clienteObj, state.tasaActiva || state.tasaUSD_BCV || tasa);

        const esConf = typeof window.esVentaOTransaccionConfirmada === 'function'
            ? window.esVentaOTransaccionConfirmada(venta)
            : (venta.confirmada === true || !['PENDIENTE', 'PENDIENTE_CONFIRMACION', 'PENDIENTE_VERIFICACION', 'POR_VERIFICAR', 'CONFIRMANDO', 'FALLIDO', 'RECHAZADO', 'CANCELADO'].includes(String(venta.estado || '').toUpperCase()));

        const rawItems = Array.isArray(venta.items) && venta.items.length > 0
            ? venta.items
            : [{
                nombre: venta.descripcion || venta.concepto || (esCred ? 'Cargo a crédito en tienda' : 'Compra en tienda'),
                cantidad: 1,
                precio: totalUSD
            }];

        const items = rawItems.map(it => {
            const cant = Math.max(1, Number(it.cantidad || 1));
            const precio = Number(it.precio != null ? it.precio : (it.precioUnitario || 0));
            const subtotal = Number(it.subtotal != null ? it.subtotal : (cant * precio));
            return {
                nombre: String(it.nombre || 'Producto'),
                cantidad: cant,
                precio,
                subtotal
            };
        });

        const refLimpia = String(venta.referencia || '').trim();
        const referencia = (
            refLimpia &&
            refLimpia !== 'N/A' &&
            refLimpia !== 'Sin Ref' &&
            refLimpia !== 'CRÉDITO-REGISTRADO' &&
            refLimpia !== 'Efectivo en caja POS'
        ) ? refLimpia : '';

        const descuentoUSD = Math.max(0, Number(venta.descuentoUSD || 0));
        const subtotalSinDescuento = Number(venta.subtotalSinDescuento || 0) > 0
            ? Number(venta.subtotalSinDescuento)
            : (descuentoUSD > 0 ? Number((totalUSD + descuentoUSD).toFixed(2)) : totalUSD);
        const descuentoPorcentaje = Number(venta.descuentoPorcentaje || 0);
        const descuentoMotivo = String(venta.descuentoMotivo || '').trim();

        return {
            tipo: 'venta',
            esCredito: esCred,
            negocio: state.nombreNegocio || 'Tu Bodeguita de Confianza',
            titulo: esCred ? 'COMPROBANTE DE CRÉDITO' : 'COMPROBANTE DE COMPRA',
            id: String(venta.id),
            fecha: formatearFechaRecibo(venta.fecha),
            clienteId: clienteInfo.id,
            clienteNombre: clienteInfo.nombre,
            clienteTelefono: clienteInfo.telefono,
            metodoPago: esCred ? 'Crédito / Fiado' : String(venta.tipo || venta.tipoPago || venta.metodoPago || 'Contado'),
            referencia,
            nota: '',
            confirmado: esConf,
            estadoTexto: esConf ? 'Confirmado' : 'En verificación',
            tasaBCV: tasa,
            subtotalSinDescuento,
            descuentoUSD,
            descuentoPorcentaje,
            descuentoMotivo,
            totalUSD,
            totalVES,
            items,
            mostrarSaldo: saldoInfo.mostrarSaldo || esCred,
            saldoUSD: saldoInfo.saldoUSD,
            saldoVES: saldoInfo.saldoVES
        };
    }

    function construirDatosReciboAbono(abonoId) {
        const state = window.AppState || {};
        const abonos = Array.isArray(state.abonos) ? state.abonos : [];
        let abono = abonos.find(a => String(a.id) === String(abonoId) || String(a.transaccionId || '') === String(abonoId));

        if (!abono && Array.isArray(state.transacciones)) {
            const tx = state.transacciones.find(t => String(t.id) === String(abonoId) || String(t.abonoId || '') === String(abonoId));
            if (tx) {
                abono = {
                    id: tx.abonoId || tx.id,
                    clienteId: tx.clienteId,
                    clienteNombre: tx.clienteNombre,
                    montoUSD: tx.montoUSD || tx.totalUSD || 0,
                    montoVES: tx.montoVES || tx.totalVES || 0,
                    formaPago: tx.tipo || tx.metodoPago || 'Abono',
                    referencia: tx.referencia || '',
                    fecha: tx.fecha,
                    estado: tx.estado || 'Confirmado',
                    nota: tx.nota || 'Abono a cuenta de crédito'
                };
            }
        }
        if (!abono) return null;

        const tasa = Number(abono.tasaBCV || state.tasaActiva || state.tasaUSD_BCV || 0);
        let montoUSD = Number(abono.montoUSD || 0);
        let montoVES = Number(abono.montoVES || 0);
        if (typeof window.sanitizarAbonoMonedas === 'function') {
            try {
                const san = window.sanitizarAbonoMonedas(abono, tasa);
                if (san) {
                    montoUSD = Number(san.montoUSD || 0);
                    montoVES = Number(san.montoVES || 0);
                }
            } catch {}
        }
        if (montoVES <= 0 && tasa > 0 && montoUSD > 0) {
            montoVES = montoUSD * tasa;
        }

        const estadoStr = String(abono.estado || '').trim();
        const estadoUp = estadoStr.toUpperCase();
        const aprobado = !estadoStr ||
            estadoStr === 'Pago agregado' ||
            estadoUp === 'CONFIRMADO' ||
            estadoUp === 'APROBADO';

        const clienteInfo = buscarClienteYTelefono(abono.clienteId, abono.clienteNombre);
        const saldoInfo = obtenerSaldoCliente(clienteInfo.id, clienteInfo.clienteObj, state.tasaActiva || state.tasaUSD_BCV || tasa);

        const refLimpia = String(abono.referencia || '').trim();
        const referencia = (refLimpia && refLimpia !== 'N/A' && refLimpia !== 'Sin Ref' && refLimpia !== 'Efectivo') ? refLimpia : '';

        return {
            tipo: 'abono',
            esCredito: false,
            negocio: state.nombreNegocio || 'Tu Bodeguita de Confianza',
            titulo: 'COMPROBANTE DE ABONO',
            id: String(abono.id),
            fecha: formatearFechaRecibo(abono.fecha),
            clienteId: clienteInfo.id,
            clienteNombre: clienteInfo.nombre,
            clienteTelefono: clienteInfo.telefono,
            metodoPago: String(abono.formaPago || abono.metodo || 'Abono'),
            referencia,
            nota: String(abono.nota || abono.concepto || 'Abono aplicado a cuenta de crédito'),
            confirmado: aprobado,
            estadoTexto: aprobado ? 'Confirmado' : 'En verificación',
            tasaBCV: tasa,
            totalUSD: montoUSD,
            totalVES: montoVES,
            items: [],
            mostrarSaldo: saldoInfo.mostrarSaldo,
            saldoUSD: saldoInfo.saldoUSD,
            saldoVES: saldoInfo.saldoVES
        };
    }

    function construirTextoWhatsAppRecibo(datos) {
        if (!datos) return '';
        const sep = '────────────────────';
        const lineas = [];

        lineas.push(`🧾 *${datos.negocio.toUpperCase()}*`);
        lineas.push(`*${datos.titulo}*`);
        lineas.push(sep);
        lineas.push(`🔖 *N°:* #${datos.id}`);
        lineas.push(`📅 *Fecha:* ${datos.fecha}`);
        lineas.push(`👤 *Cliente:* ${datos.clienteNombre}`);
        lineas.push(`💳 *Método:* ${datos.metodoPago}${datos.referencia ? ` (Ref: ${datos.referencia})` : ''}`);
        if (!datos.confirmado) {
            lineas.push(`⏳ *Estado:* ${datos.estadoTexto}`);
        }
        lineas.push(sep);

        if (datos.tipo === 'venta') {
            lineas.push('*DETALLE:*');
            (datos.items || []).forEach(it => {
                lineas.push(`• ${it.cantidad}x ${it.nombre} — ${fmtUSD(it.subtotal)}`);
            });
            lineas.push(sep);
            if (Number(datos.descuentoUSD || 0) > 0.004) {
                const pctTxt = Number(datos.descuentoPorcentaje || 0) > 0 ? ` (${datos.descuentoPorcentaje}%)` : '';
                const motTxt = datos.descuentoMotivo ? ` · ${datos.descuentoMotivo}` : '';
                lineas.push(`Subtotal: ${fmtUSD(datos.subtotalSinDescuento)}`);
                lineas.push(`🏷️ *Descuento${pctTxt}:* -${fmtUSD(datos.descuentoUSD)}${motTxt}`);
            }
            lineas.push(`💵 *TOTAL USD:* ${fmtUSD(datos.totalUSD)}`);
            if (datos.totalVES > 0) {
                lineas.push(`🇻🇪 *TOTAL BS.:* ${fmtBs(datos.totalVES)}`);
            }
        } else {
            lineas.push(`📝 *Concepto:* ${datos.nota}`);
            lineas.push(sep);
            lineas.push(`✅ *MONTO ABONADO:* ${fmtUSD(datos.totalUSD)}`);
            if (datos.totalVES > 0) {
                lineas.push(`🇻🇪 *EQUIVALENTE BS.:* ${fmtBs(datos.totalVES)}`);
            }
        }

        if (datos.tasaBCV > 0) {
            lineas.push(`📊 _Tasa BCV: ${fmtBs(datos.tasaBCV)} / $_`);
        }

        if (datos.mostrarSaldo) {
            lineas.push(sep);
            if (datos.saldoUSD > 0.005) {
                const bsSaldo = datos.saldoVES > 0 ? ` (${fmtBs(datos.saldoVES)})` : '';
                lineas.push(`📌 *Saldo pendiente actual:* ${fmtUSD(datos.saldoUSD)}${bsSaldo}`);
            } else {
                lineas.push(`✅ *Estado de cuenta:* ¡Al día! Sin deuda pendiente ($0.00)`);
            }
        }

        lineas.push(sep);
        lineas.push(datos.tipo === 'abono' ? '¡Gracias por tu pago puntual! 🙌' : '¡Gracias por tu preferencia! 🙌');

        return lineas.join('\n');
    }

    function obtenerModalRecibo() {
        let modal = document.getElementById('modal-recibo-digital');
        if (!modal) {
            modal = document.createElement('div');
            modal.id = 'modal-recibo-digital';
            modal.className = 'modal';
            modal.style.zIndex = '10050';
            modal.onclick = function (e) {
                if (e.target === modal) cerrarModalReciboDigital();
            };
            document.body.appendChild(modal);
        }
        return modal;
    }

    function renderizarModalRecibo(datos) {
        _reciboActual = datos;
        const modal = obtenerModalRecibo();

        const esAbono = datos.tipo === 'abono';
        const colorCabecera = esAbono
            ? 'linear-gradient(135deg, #059669 0%, #047857 100%)'
            : (datos.esCredito
                ? 'linear-gradient(135deg, #d97706 0%, #b45309 100%)'
                : 'linear-gradient(135deg, #0f172a 0%, #1e293b 100%)');

        const badgeEstado = datos.confirmado
            ? `<span style="display:inline-flex; align-items:center; gap:4px; background:#dcfce7; color:#166534; padding:2px 9px; border-radius:999px; font-size:0.72rem; font-weight:700;"><i class="fas fa-check-circle"></i> ${escHtml(datos.estadoTexto)}</span>`
            : `<span style="display:inline-flex; align-items:center; gap:4px; background:#fef3c7; color:#92400e; padding:2px 9px; border-radius:999px; font-size:0.72rem; font-weight:700;"><i class="fas fa-clock"></i> ${escHtml(datos.estadoTexto)}</span>`;

        const bloqueDetalleHtml = !esAbono ? `
            <div style="margin:14px 0; border-top:1px dashed #cbd5e1; border-bottom:1px dashed #cbd5e1; padding:12px 0;">
                <div style="font-size:0.72rem; font-weight:800; color:#64748b; text-transform:uppercase; letter-spacing:0.06em; margin-bottom:8px;">
                    Detalle de productos (${datos.items.reduce((s, i) => s + i.cantidad, 0)} unid.)
                </div>
                <div style="display:flex; flex-direction:column; gap:7px; max-height:210px; overflow-y:auto; padding-right:2px;">
                    ${datos.items.map(it => `
                        <div style="display:flex; justify-content:space-between; align-items:flex-start; gap:10px; font-size:0.86rem;">
                            <div style="color:#1e293b; line-height:1.3;">
                                <strong style="color:#0f172a;">${it.cantidad}x</strong> ${escHtml(it.nombre)}
                                <div style="font-size:0.72rem; color:#64748b;">${fmtUSD(it.precio)} c/u</div>
                            </div>
                            <strong style="color:#0f172a; white-space:nowrap;">${fmtUSD(it.subtotal)}</strong>
                        </div>
                    `).join('')}
                </div>
            </div>
        ` : `
            <div style="margin:14px 0; border-top:1px dashed #cbd5e1; border-bottom:1px dashed #cbd5e1; padding:12px 0;">
                <div style="font-size:0.72rem; font-weight:800; color:#64748b; text-transform:uppercase; letter-spacing:0.06em; margin-bottom:5px;">
                    Concepto del Pago
                </div>
                <div style="font-size:0.9rem; font-weight:600; color:#1e293b;">
                    ${escHtml(datos.nota)}
                </div>
            </div>
        `;

        const bloqueSaldoHtml = datos.mostrarSaldo ? (
            datos.saldoUSD > 0.005 ? `
                <div style="background:#fffbeb; border:1px solid #fde68a; border-radius:10px; padding:10px 12px; margin-top:12px; display:flex; justify-content:space-between; align-items:center; gap:8px;">
                    <div style="font-size:0.8rem; color:#92400e; font-weight:700;">
                        <i class="fas fa-wallet" style="margin-right:4px;"></i> Saldo pendiente actual
                    </div>
                    <div style="text-align:right;">
                        <div style="font-size:0.98rem; font-weight:800; color:#b45309;">${fmtUSD(datos.saldoUSD)}</div>
                        ${datos.saldoVES > 0 ? `<div style="font-size:0.74rem; color:#92400e; font-weight:600;">${fmtBs(datos.saldoVES)}</div>` : ''}
                    </div>
                </div>
            ` : `
                <div style="background:#f0fdf4; border:1px solid #bbf7d0; border-radius:10px; padding:10px 12px; margin-top:12px; display:flex; align-items:center; justify-content:center; gap:7px; color:#166534; font-size:0.82rem; font-weight:700;">
                    <i class="fas fa-circle-check" style="color:#16a34a;"></i>
                    <span>¡Cuenta al día! Sin deuda pendiente ($0.00)</span>
                </div>
            `
        ) : '';

        modal.innerHTML = `
            <div class="modal-content" style="max-width:460px; width:95%; max-height:92vh; overflow-y:auto; padding:0; border-radius:18px; overflow-x:hidden; background:#f8fafc;">
                <!-- Encabezado Modal -->
                <div style="background:${colorCabecera}; color:#ffffff; padding:16px 18px; display:flex; justify-content:space-between; align-items:center;">
                    <div style="display:flex; align-items:center; gap:10px;">
                        <div style="width:38px; height:38px; border-radius:10px; background:rgba(255,255,255,0.18); display:flex; align-items:center; justify-content:center; font-size:1.1rem;">
                            <i class="fas fa-receipt"></i>
                        </div>
                        <div>
                            <div style="font-size:0.72rem; opacity:0.85; text-transform:uppercase; letter-spacing:0.08em; font-weight:700;">Recibo Digital</div>
                            <h3 style="margin:0; font-size:1.05rem; font-weight:800; color:#ffffff;">${escHtml(datos.titulo)}</h3>
                        </div>
                    </div>
                    <button type="button" onclick="cerrarModalReciboDigital()" aria-label="Cerrar recibo" style="background:rgba(255,255,255,0.18); border:none; color:#ffffff; width:34px; height:34px; border-radius:10px; cursor:pointer; display:flex; align-items:center; justify-content:center; font-size:1rem;">
                        <i class="fas fa-times"></i>
                    </button>
                </div>

                <!-- Vista Previa Estilo Ticket -->
                <div style="padding:16px;">
                    <div id="recibo-digital-ticket-preview" style="background:#ffffff; border:1px solid #e2e8f0; border-radius:14px; padding:18px 16px; box-shadow:0 4px 14px rgba(15,23,42,0.06);">
                        <div style="text-align:center; padding-bottom:12px; border-bottom:1px dashed #cbd5e1;">
                            <div style="font-size:1.05rem; font-weight:900; color:#0f172a; letter-spacing:0.02em;">${escHtml(datos.negocio)}</div>
                            <div style="font-size:0.76rem; color:#64748b; margin-top:2px;">${escHtml(datos.titulo)} • <strong>#${escHtml(datos.id)}</strong></div>
                            <div style="margin-top:7px;">${badgeEstado}</div>
                        </div>

                        <div style="display:grid; grid-template-columns:1fr 1fr; gap:8px 12px; margin-top:12px; font-size:0.8rem;">
                            <div>
                                <div style="color:#64748b; font-size:0.7rem; text-transform:uppercase; font-weight:700;">Cliente</div>
                                <div style="font-weight:700; color:#0f172a;">${escHtml(datos.clienteNombre)}</div>
                            </div>
                            <div style="text-align:right;">
                                <div style="color:#64748b; font-size:0.7rem; text-transform:uppercase; font-weight:700;">Fecha</div>
                                <div style="font-weight:600; color:#334155;">${escHtml(datos.fecha)}</div>
                            </div>
                            <div>
                                <div style="color:#64748b; font-size:0.7rem; text-transform:uppercase; font-weight:700;">Método de Pago</div>
                                <div style="font-weight:700; color:#0f172a;">${escHtml(datos.metodoPago)}</div>
                            </div>
                            <div style="text-align:right;">
                                <div style="color:#64748b; font-size:0.7rem; text-transform:uppercase; font-weight:700;">Referencia</div>
                                <div style="font-weight:600; color:#334155;">${escHtml(datos.referencia || '—')}</div>
                            </div>
                        </div>

                        ${bloqueDetalleHtml}

                        <!-- Totales -->
                        <div style="background:#f8fafc; border:1px solid #e2e8f0; border-radius:10px; padding:12px 14px;">
                            ${!esAbono && Number(datos.descuentoUSD || 0) > 0.004 ? `
                                <div style="display:flex; justify-content:space-between; align-items:center; font-size:0.8rem; color:#64748b; margin-bottom:4px;">
                                    <span>Subtotal</span>
                                    <span>${fmtUSD(datos.subtotalSinDescuento)}</span>
                                </div>
                                <div style="display:flex; justify-content:space-between; align-items:center; font-size:0.82rem; color:#e11d48; font-weight:700; margin-bottom:6px; padding-bottom:6px; border-bottom:1px dashed #cbd5e1;">
                                    <span>🏷️ Descuento${Number(datos.descuentoPorcentaje || 0) > 0 ? ` (${datos.descuentoPorcentaje}%)` : ''}${datos.descuentoMotivo ? ` · ${escHtml(datos.descuentoMotivo)}` : ''}</span>
                                    <span>-${fmtUSD(datos.descuentoUSD)}</span>
                                </div>
                            ` : ''}
                            <div style="display:flex; justify-content:space-between; align-items:center;">
                                <span style="font-size:0.86rem; font-weight:700; color:#334155;">${esAbono ? 'Monto Abonado (USD)' : 'Total a Pagar (USD)'}</span>
                                <strong style="font-size:1.3rem; font-weight:900; color:#0f172a;">${fmtUSD(datos.totalUSD)}</strong>
                            </div>
                            ${datos.totalVES > 0 ? `
                                <div style="display:flex; justify-content:space-between; align-items:center; margin-top:4px;">
                                    <span style="font-size:0.8rem; color:#64748b; font-weight:600;">Equivalente en Bolívares</span>
                                    <strong style="font-size:1rem; font-weight:800; color:#15803d;">${fmtBs(datos.totalVES)}</strong>
                                </div>
                            ` : ''}
                            ${datos.tasaBCV > 0 ? `
                                <div style="font-size:0.72rem; color:#64748b; text-align:right; margin-top:4px;">
                                    Tasa BCV aplicada: ${fmtBs(datos.tasaBCV)} / $
                                </div>
                            ` : ''}
                        </div>

                        ${bloqueSaldoHtml}
                    </div>

                    <!-- Teléfono destino para WhatsApp -->
                    <div style="margin-top:14px; background:#ffffff; border:1px solid #e2e8f0; border-radius:12px; padding:10px 12px;">
                        <label for="recibo-digital-telefono" style="display:flex; justify-content:space-between; align-items:center; font-size:0.75rem; font-weight:700; color:#475569; margin-bottom:6px;">
                            <span><i class="fab fa-whatsapp" style="color:#16a34a; margin-right:4px;"></i> WhatsApp del cliente (opcional)</span>
                            <span style="font-weight:500; color:#64748b;">${datos.clienteTelefono ? 'Registrado' : 'Si queda vacío, eliges el contacto'}</span>
                        </label>
                        <input
                            type="tel"
                            id="recibo-digital-telefono"
                            value="${escHtml(datos.clienteTelefono)}"
                            placeholder="Ej: 04141234567"
                            style="width:100%; padding:9px 12px; border:1px solid #cbd5e1; border-radius:8px; font-size:0.9rem; font-weight:600; color:#0f172a; outline:none; box-sizing:border-box;"
                        />
                    </div>

                    <!-- Botones de Acción -->
                    <div style="display:grid; grid-template-columns:1fr; gap:8px; margin-top:12px;">
                        <button type="button" onclick="enviarReciboDigitalWhatsApp()" style="width:100%; background:#16a34a; color:#ffffff; border:none; border-radius:12px; padding:12px 16px; font-size:0.95rem; font-weight:800; cursor:pointer; display:flex; align-items:center; justify-content:center; gap:8px; box-shadow:0 4px 12px rgba(22,163,74,0.28);">
                            <i class="fab fa-whatsapp" style="font-size:1.2rem;"></i> Enviar Recibo por WhatsApp
                        </button>
                    </div>

                    <div style="display:grid; grid-template-columns:1fr 1fr 1fr; gap:8px; margin-top:8px;">
                        <button type="button" onclick="descargarReciboDigitalPNG()" style="background:#0f172a; color:#ffffff; border:none; border-radius:10px; padding:10px 8px; font-size:0.8rem; font-weight:700; cursor:pointer; display:flex; align-items:center; justify-content:center; gap:5px;">
                            <i class="fas fa-download"></i> Imagen
                        </button>
                        <button type="button" onclick="copiarReciboDigitalTexto()" style="background:#ffffff; color:#1e293b; border:1px solid #cbd5e1; border-radius:10px; padding:10px 8px; font-size:0.8rem; font-weight:700; cursor:pointer; display:flex; align-items:center; justify-content:center; gap:5px;">
                            <i class="fas fa-copy"></i> Copiar
                        </button>
                        <button type="button" onclick="imprimirReciboDigital()" style="background:#ffffff; color:#1e293b; border:1px solid #cbd5e1; border-radius:10px; padding:10px 8px; font-size:0.8rem; font-weight:700; cursor:pointer; display:flex; align-items:center; justify-content:center; gap:5px;">
                            <i class="fas fa-print"></i> Imprimir
                        </button>
                    </div>
                </div>
            </div>
        `;

        modal.classList.add('active');
    }

    function abrirReciboVenta(ventaId) {
        const datos = construirDatosReciboVenta(ventaId);
        if (!datos) {
            notificar('No se encontró la venta para generar el recibo.', 'warning');
            return false;
        }
        renderizarModalRecibo(datos);
        return true;
    }

    function abrirReciboAbono(abonoId) {
        const datos = construirDatosReciboAbono(abonoId);
        if (!datos) {
            notificar('No se encontró el abono para generar el recibo.', 'warning');
            return false;
        }
        renderizarModalRecibo(datos);
        return true;
    }

    function cerrarModalReciboDigital() {
        const modal = document.getElementById('modal-recibo-digital');
        if (modal) modal.classList.remove('active');
    }

    function enviarReciboDigitalWhatsApp() {
        if (!_reciboActual) return;
        const mensaje = construirTextoWhatsAppRecibo(_reciboActual);
        const inputTel = document.getElementById('recibo-digital-telefono');
        const telRaw = inputTel ? inputTel.value.trim() : (_reciboActual.clienteTelefono || '');
        const soloDigitos = telRaw.replace(/[^0-9]/g, '');

        if (soloDigitos.length >= 7 && typeof window.abrirWhatsAppEnlace === 'function') {
            window.abrirWhatsAppEnlace({ telefono: soloDigitos, mensaje });
            return;
        }

        // Sin número: abrir selector de contactos de WhatsApp con el mensaje listo
        const textoCodificado = encodeURIComponent(mensaje);
        const url = soloDigitos.length >= 7
            ? `https://wa.me/${soloDigitos.startsWith('0') ? '58' + soloDigitos.slice(1) : (soloDigitos.length === 10 ? '58' + soloDigitos : soloDigitos)}?text=${textoCodificado}`
            : `https://api.whatsapp.com/send?text=${textoCodificado}`;

        const a = document.createElement('a');
        a.href = url;
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        document.body.appendChild(a);
        a.click();
        setTimeout(() => a.remove(), 300);
    }

    async function copiarReciboDigitalTexto() {
        if (!_reciboActual) return;
        const texto = construirTextoWhatsAppRecibo(_reciboActual);
        try {
            if (navigator.clipboard && navigator.clipboard.writeText) {
                await navigator.clipboard.writeText(texto);
                notificar('Recibo copiado al portapapeles.', 'success', 2400);
                return;
            }
        } catch {}

        try {
            const ta = document.createElement('textarea');
            ta.value = texto;
            ta.style.position = 'fixed';
            ta.style.opacity = '0';
            document.body.appendChild(ta);
            ta.select();
            document.execCommand('copy');
            ta.remove();
            notificar('Recibo copiado al portapapeles.', 'success', 2400);
        } catch {
            notificar('No se pudo copiar automáticamente el texto.', 'warning');
        }
    }

    function envolverLineasCanvas(ctx, texto, maxAncho) {
        const palabras = String(texto || '').split(/\s+/);
        const lineas = [];
        let actual = '';
        for (const p of palabras) {
            const prueba = actual ? `${actual} ${p}` : p;
            if (ctx.measureText(prueba).width > maxAncho && actual) {
                lineas.push(actual);
                actual = p;
            } else {
                actual = prueba;
            }
        }
        if (actual) lineas.push(actual);
        return lineas.length ? lineas : [''];
    }

    function dibujarRectRedondeado(ctx, x, y, w, h, r) {
        ctx.beginPath();
        ctx.moveTo(x + r, y);
        ctx.lineTo(x + w - r, y);
        ctx.quadraticCurveTo(x + w, y, x + w, y + r);
        ctx.lineTo(x + w, y + h - r);
        ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
        ctx.lineTo(x + r, y + h);
        ctx.quadraticCurveTo(x, y + h, x, y + h - r);
        ctx.lineTo(x, y + r);
        ctx.quadraticCurveTo(x, y, x + r, y);
        ctx.closePath();
    }

    function descargarReciboDigitalPNG() {
        if (!_reciboActual) return;
        const datos = _reciboActual;
        const esAbono = datos.tipo === 'abono';

        try {
            const W = 720;
            const padX = 48;
            const contentW = W - padX * 2;
            const scale = 2;

            // Medición previa para calcular altura exacta
            const measureCanvas = document.createElement('canvas');
            const mctx = measureCanvas.getContext('2d');
            mctx.font = '600 22px system-ui, -apple-system, Segoe UI, Roboto, sans-serif';

            const itemLayouts = !esAbono
                ? (datos.items || []).map(it => {
                    const lineas = envolverLineasCanvas(mctx, `${it.cantidad}x ${it.nombre}`, contentW - 150);
                    return { it, lineas, h: Math.max(46, lineas.length * 28 + 20) };
                })
                : [];

            const notaLineas = esAbono ? envolverLineasCanvas(mctx, datos.nota, contentW) : [];
            const detalleH = esAbono
                ? (56 + notaLineas.length * 28 + 24)
                : (52 + itemLayouts.reduce((s, l) => s + l.h, 0) + 18);

            const saldoH = datos.mostrarSaldo ? 104 : 0;
            const descExtraH = (!esAbono && Number(datos.descuentoUSD || 0) > 0.004) ? 52 : 0;
            const totalBoxH = 140 + (datos.tasaBCV > 0 ? 28 : 0) + descExtraH;
            const H = 180 + 170 + detalleH + totalBoxH + saldoH + 110;

            const canvas = document.createElement('canvas');
            canvas.width = W * scale;
            canvas.height = H * scale;
            const ctx = canvas.getContext('2d');
            ctx.scale(scale, scale);

            // Fondo
            ctx.fillStyle = '#f1f5f9';
            ctx.fillRect(0, 0, W, H);

            // Tarjeta blanca del recibo
            ctx.fillStyle = '#ffffff';
            dibujarRectRedondeado(ctx, 24, 24, W - 48, H - 48, 24);
            ctx.fill();
            ctx.strokeStyle = '#e2e8f0';
            ctx.lineWidth = 2;
            ctx.stroke();

            // Cabecera de color
            const headerColor = esAbono ? '#059669' : (datos.esCredito ? '#d97706' : '#0f172a');
            ctx.save();
            dibujarRectRedondeado(ctx, 24, 24, W - 48, 138, 24);
            ctx.clip();
            ctx.fillStyle = headerColor;
            ctx.fillRect(24, 24, W - 48, 138);
            ctx.restore();
            ctx.fillStyle = headerColor;
            ctx.fillRect(24, 130, W - 48, 32);

            ctx.fillStyle = '#ffffff';
            ctx.textAlign = 'center';
            ctx.font = '800 30px system-ui, -apple-system, Segoe UI, Roboto, sans-serif';
            ctx.fillText(datos.negocio.toUpperCase(), W / 2, 78);

            ctx.font = '700 20px system-ui, -apple-system, Segoe UI, Roboto, sans-serif';
            ctx.fillStyle = 'rgba(255,255,255,0.92)';
            ctx.fillText(`${datos.titulo}  •  #${datos.id}`, W / 2, 114);

            ctx.font = '600 17px system-ui, -apple-system, Segoe UI, Roboto, sans-serif';
            ctx.fillStyle = 'rgba(255,255,255,0.82)';
            ctx.fillText(`Estado: ${datos.estadoTexto}`, W / 2, 144);

            // Metadatos
            let y = 198;
            ctx.textAlign = 'left';

            const dibujarPar = (labelIzq, valIzq, labelDer, valDer) => {
                ctx.font = '700 15px system-ui, -apple-system, Segoe UI, Roboto, sans-serif';
                ctx.fillStyle = '#64748b';
                ctx.textAlign = 'left';
                ctx.fillText(labelIzq.toUpperCase(), padX, y);
                ctx.textAlign = 'right';
                ctx.fillText(labelDer.toUpperCase(), W - padX, y);

                y += 26;
                ctx.font = '700 21px system-ui, -apple-system, Segoe UI, Roboto, sans-serif';
                ctx.fillStyle = '#0f172a';
                ctx.textAlign = 'left';
                ctx.fillText(String(valIzq).slice(0, 28), padX, y);
                ctx.textAlign = 'right';
                ctx.fillText(String(valDer).slice(0, 28), W - padX, y);
                y += 42;
            };

            dibujarPar('Cliente', datos.clienteNombre, 'Fecha', datos.fecha);
            dibujarPar('Método de Pago', datos.metodoPago, 'Referencia', datos.referencia || '—');

            // Línea punteada
            const dibujarDivisor = (posY) => {
                ctx.save();
                ctx.setLineDash([7, 7]);
                ctx.strokeStyle = '#cbd5e1';
                ctx.lineWidth = 2;
                ctx.beginPath();
                ctx.moveTo(padX, posY);
                ctx.lineTo(W - padX, posY);
                ctx.stroke();
                ctx.restore();
            };

            dibujarDivisor(y - 10);
            y += 24;

            // Detalle
            ctx.textAlign = 'left';
            ctx.font = '800 16px system-ui, -apple-system, Segoe UI, Roboto, sans-serif';
            ctx.fillStyle = '#64748b';
            ctx.fillText(esAbono ? 'CONCEPTO DEL PAGO' : 'DETALLE DE PRODUCTOS', padX, y);
            y += 30;

            if (esAbono) {
                ctx.font = '600 22px system-ui, -apple-system, Segoe UI, Roboto, sans-serif';
                ctx.fillStyle = '#0f172a';
                notaLineas.forEach(ln => {
                    ctx.fillText(ln, padX, y);
                    y += 28;
                });
                y += 12;
            } else {
                itemLayouts.forEach(({ it, lineas }) => {
                    ctx.textAlign = 'left';
                    ctx.font = '600 21px system-ui, -apple-system, Segoe UI, Roboto, sans-serif';
                    ctx.fillStyle = '#0f172a';
                    lineas.forEach((ln, idx) => {
                        ctx.fillText(ln, padX, y + idx * 28);
                    });

                    ctx.textAlign = 'right';
                    ctx.font = '800 21px system-ui, -apple-system, Segoe UI, Roboto, sans-serif';
                    ctx.fillStyle = '#0f172a';
                    ctx.fillText(fmtUSD(it.subtotal), W - padX, y);

                    ctx.textAlign = 'left';
                    ctx.font = '500 16px system-ui, -apple-system, Segoe UI, Roboto, sans-serif';
                    ctx.fillStyle = '#64748b';
                    ctx.fillText(`${fmtUSD(it.precio)} c/u`, padX, y + (lineas.length - 1) * 28 + 20);

                    y += Math.max(46, lineas.length * 28 + 20);
                });
                y += 8;
            }

            dibujarDivisor(y - 6);
            y += 20;

            // Caja de totales
            const tieneDescPng = !esAbono && Number(datos.descuentoUSD || 0) > 0.004;
            const extraDescH = tieneDescPng ? 52 : 0;
            const boxH = (datos.tasaBCV > 0 ? 142 : 114) + extraDescH;
            ctx.fillStyle = '#f8fafc';
            dibujarRectRedondeado(ctx, padX, y, contentW, boxH, 14);
            ctx.fill();
            ctx.strokeStyle = '#e2e8f0';
            ctx.lineWidth = 2;
            ctx.stroke();

            let totY = y;
            if (tieneDescPng) {
                ctx.textAlign = 'left';
                ctx.font = '600 18px system-ui, -apple-system, Segoe UI, Roboto, sans-serif';
                ctx.fillStyle = '#64748b';
                ctx.fillText('Subtotal', padX + 20, totY + 28);
                ctx.textAlign = 'right';
                ctx.fillText(fmtUSD(datos.subtotalSinDescuento), W - padX - 20, totY + 28);

                ctx.textAlign = 'left';
                ctx.font = '700 18px system-ui, -apple-system, Segoe UI, Roboto, sans-serif';
                ctx.fillStyle = '#e11d48';
                ctx.fillText(`Descuento${Number(datos.descuentoPorcentaje || 0) > 0 ? ` (${datos.descuentoPorcentaje}%)` : ''}`, padX + 20, totY + 54);
                ctx.textAlign = 'right';
                ctx.fillText(`-${fmtUSD(datos.descuentoUSD)}`, W - padX - 20, totY + 54);
                totY += 52;
            }

            ctx.textAlign = 'left';
            ctx.font = '700 21px system-ui, -apple-system, Segoe UI, Roboto, sans-serif';
            ctx.fillStyle = '#334155';
            ctx.fillText(esAbono ? 'MONTO ABONADO (USD)' : 'TOTAL (USD)', padX + 20, totY + 46);

            ctx.textAlign = 'right';
            ctx.font = '900 34px system-ui, -apple-system, Segoe UI, Roboto, sans-serif';
            ctx.fillStyle = '#0f172a';
            ctx.fillText(fmtUSD(datos.totalUSD), W - padX - 20, totY + 48);

            if (datos.totalVES > 0) {
                ctx.textAlign = 'left';
                ctx.font = '600 19px system-ui, -apple-system, Segoe UI, Roboto, sans-serif';
                ctx.fillStyle = '#64748b';
                ctx.fillText('Equivalente en Bolívares', padX + 20, totY + 88);

                ctx.textAlign = 'right';
                ctx.font = '800 24px system-ui, -apple-system, Segoe UI, Roboto, sans-serif';
                ctx.fillStyle = '#15803d';
                ctx.fillText(fmtBs(datos.totalVES), W - padX - 20, totY + 88);
            }

            if (datos.tasaBCV > 0) {
                ctx.textAlign = 'right';
                ctx.font = '600 16px system-ui, -apple-system, Segoe UI, Roboto, sans-serif';
                ctx.fillStyle = '#64748b';
                ctx.fillText(`Tasa BCV: ${fmtBs(datos.tasaBCV)} / $`, W - padX - 20, totY + 122);
            }

            y += boxH + 20;

            // Caja de saldo restante
            if (datos.mostrarSaldo) {
                const tieneDeuda = datos.saldoUSD > 0.005;
                ctx.fillStyle = tieneDeuda ? '#fffbeb' : '#f0fdf4';
                dibujarRectRedondeado(ctx, padX, y, contentW, 82, 14);
                ctx.fill();
                ctx.strokeStyle = tieneDeuda ? '#fde68a' : '#bbf7d0';
                ctx.lineWidth = 2;
                ctx.stroke();

                if (tieneDeuda) {
                    ctx.textAlign = 'left';
                    ctx.font = '700 19px system-ui, -apple-system, Segoe UI, Roboto, sans-serif';
                    ctx.fillStyle = '#92400e';
                    ctx.fillText('Saldo pendiente actual', padX + 20, y + 48);

                    ctx.textAlign = 'right';
                    ctx.font = '800 24px system-ui, -apple-system, Segoe UI, Roboto, sans-serif';
                    ctx.fillStyle = '#b45309';
                    ctx.fillText(fmtUSD(datos.saldoUSD), W - padX - 20, y + 38);

                    if (datos.saldoVES > 0) {
                        ctx.font = '600 16px system-ui, -apple-system, Segoe UI, Roboto, sans-serif';
                        ctx.fillStyle = '#92400e';
                        ctx.fillText(fmtBs(datos.saldoVES), W - padX - 20, y + 64);
                    }
                } else {
                    ctx.textAlign = 'center';
                    ctx.font = '800 20px system-ui, -apple-system, Segoe UI, Roboto, sans-serif';
                    ctx.fillStyle = '#166534';
                    ctx.fillText('✓ ¡Cuenta al día! Sin deuda pendiente ($0.00)', W / 2, y + 48);
                }
                y += 102;
            }

            // Pie de página
            ctx.textAlign = 'center';
            ctx.font = '600 17px system-ui, -apple-system, Segoe UI, Roboto, sans-serif';
            ctx.fillStyle = '#64748b';
            ctx.fillText(esAbono ? '¡Gracias por tu pago puntual!' : '¡Gracias por tu preferencia!', W / 2, y + 26);

            const nombreArchivo = `Recibo_${String(datos.id).replace(/[^a-zA-Z0-9_-]/g, '')}.png`;
            const dataUrl = canvas.toDataURL('image/png');
            const enlace = document.createElement('a');
            enlace.href = dataUrl;
            enlace.download = nombreArchivo;
            document.body.appendChild(enlace);
            enlace.click();
            setTimeout(() => enlace.remove(), 300);

            notificar('Imagen del recibo descargada.', 'success', 2500);
        } catch (err) {
            console.warn('[ReciboDigital] Error generando imagen PNG:', err);
            notificar('No se pudo generar la imagen del recibo.', 'warning');
        }
    }

    function imprimirReciboDigital() {
        if (!_reciboActual) return;
        const datos = _reciboActual;
        const esAbono = datos.tipo === 'abono';

        const filasItems = !esAbono
            ? (datos.items || []).map(it => `
                <tr>
                    <td style="padding:4px 0;">${it.cantidad}x ${escHtml(it.nombre)}</td>
                    <td style="padding:4px 0; text-align:right; font-weight:700; white-space:nowrap;">${fmtUSD(it.subtotal)}</td>
                </tr>
            `).join('')
            : `<tr><td colspan="2" style="padding:4px 0;">${escHtml(datos.nota)}</td></tr>`;

        const html = `<!DOCTYPE html>
<html lang="es">
<head>
<meta charset="utf-8">
<title>Recibo #${escHtml(datos.id)}</title>
<style>
    @page { margin: 6mm; }
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; color:#0f172a; max-width:300px; margin:0 auto; font-size:12px; }
    h1 { font-size:15px; text-align:center; margin:0 0 2px 0; text-transform:uppercase; }
    .sub { text-align:center; font-size:11px; color:#475569; margin-bottom:10px; }
    .div { border-top:1px dashed #94a3b8; margin:8px 0; }
    table { width:100%; border-collapse:collapse; }
    .tot { font-size:15px; font-weight:800; }
    .foot { text-align:center; margin-top:12px; font-size:11px; color:#475569; }
</style>
</head>
<body>
    <h1>${escHtml(datos.negocio)}</h1>
    <div class="sub">${escHtml(datos.titulo)} • #${escHtml(datos.id)}</div>
    <div class="div"></div>
    <div><strong>Fecha:</strong> ${escHtml(datos.fecha)}</div>
    <div><strong>Cliente:</strong> ${escHtml(datos.clienteNombre)}</div>
    <div><strong>Método:</strong> ${escHtml(datos.metodoPago)}${datos.referencia ? ` (Ref: ${escHtml(datos.referencia)})` : ''}</div>
    <div><strong>Estado:</strong> ${escHtml(datos.estadoTexto)}</div>
    <div class="div"></div>
    <table>${filasItems}</table>
    <div class="div"></div>
    <table>
        ${!esAbono && Number(datos.descuentoUSD || 0) > 0.004 ? `
        <tr>
            <td>Subtotal</td>
            <td style="text-align:right;">${fmtUSD(datos.subtotalSinDescuento)}</td>
        </tr>
        <tr style="color:#be123c; font-weight:700;">
            <td>Descuento${Number(datos.descuentoPorcentaje || 0) > 0 ? ` (${datos.descuentoPorcentaje}%)` : ''}</td>
            <td style="text-align:right;">-${fmtUSD(datos.descuentoUSD)}</td>
        </tr>` : ''}
        <tr class="tot">
            <td>${esAbono ? 'ABONADO USD' : 'TOTAL USD'}</td>
            <td style="text-align:right;">${fmtUSD(datos.totalUSD)}</td>
        </tr>
        ${datos.totalVES > 0 ? `
        <tr>
            <td>Equivalente Bs.</td>
            <td style="text-align:right; font-weight:700;">${fmtBs(datos.totalVES)}</td>
        </tr>` : ''}
        ${datos.tasaBCV > 0 ? `
        <tr>
            <td colspan="2" style="text-align:right; font-size:10px; color:#475569;">Tasa BCV: ${fmtBs(datos.tasaBCV)} / $</td>
        </tr>` : ''}
    </table>
    ${datos.mostrarSaldo ? `
    <div class="div"></div>
    <div style="text-align:center; font-weight:700;">
        ${datos.saldoUSD > 0.005
            ? `Saldo pendiente actual: ${fmtUSD(datos.saldoUSD)}${datos.saldoVES > 0 ? ` (${fmtBs(datos.saldoVES)})` : ''}`
            : '¡Cuenta al día! Sin deuda pendiente ($0.00)'}
    </div>` : ''}
    <div class="foot">${esAbono ? '¡Gracias por tu pago puntual!' : '¡Gracias por tu preferencia!'}</div>
</body>
</html>`;

        try {
            const oldFrame = document.getElementById('iframe-print-recibo-digital');
            if (oldFrame) oldFrame.remove();

            const iframe = document.createElement('iframe');
            iframe.id = 'iframe-print-recibo-digital';
            iframe.style.position = 'fixed';
            iframe.style.right = '0';
            iframe.style.bottom = '0';
            iframe.style.width = '0';
            iframe.style.height = '0';
            iframe.style.border = '0';
            document.body.appendChild(iframe);

            const doc = iframe.contentWindow.document;
            doc.open();
            doc.write(html);
            doc.close();

            setTimeout(() => {
                try {
                    iframe.contentWindow.focus();
                    iframe.contentWindow.print();
                } catch {}
                setTimeout(() => {
                    try { iframe.remove(); } catch {}
                }, 1500);
            }, 200);
        } catch (err) {
            console.warn('[ReciboDigital] Error imprimiendo recibo:', err);
            notificar('No se pudo abrir la ventana de impresión.', 'warning');
        }
    }

    // Exponer API global
    window.abrirReciboVenta = abrirReciboVenta;
    window.abrirReciboAbono = abrirReciboAbono;
    window.cerrarModalReciboDigital = cerrarModalReciboDigital;
    window.enviarReciboDigitalWhatsApp = enviarReciboDigitalWhatsApp;
    window.descargarReciboDigitalPNG = descargarReciboDigitalPNG;
    window.copiarReciboDigitalTexto = copiarReciboDigitalTexto;
    window.imprimirReciboDigital = imprimirReciboDigital;

    window.InventoryApp.ReciboDigital = {
        abrirVenta: abrirReciboVenta,
        abrirAbono: abrirReciboAbono,
        cerrar: cerrarModalReciboDigital,
        construirDatosVenta: construirDatosReciboVenta,
        construirDatosAbono: construirDatosReciboAbono,
        construirTextoWhatsApp: construirTextoWhatsAppRecibo,
        enviarWhatsApp: enviarReciboDigitalWhatsApp,
        descargarPNG: descargarReciboDigitalPNG,
        copiarTexto: copiarReciboDigitalTexto,
        imprimir: imprimirReciboDigital
    };
})();
