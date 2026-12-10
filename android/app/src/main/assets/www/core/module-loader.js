/**
 * core/module-loader.js
 * Cargador diferido (lazy loader) por rol y por acción para reducir drásticamente
 * la descarga inicial en celulares con internet lento.
 *
 * - Los clientes solo descargan el núcleo ligero (ahorrando ~1.75 MB de JS).
 * - SheetJS (vendor/xlsx.bundle.js, 416 KB) y ExcelExporter (111 KB) solo se
 *   cargan cuando alguien solicita exportar o importar un archivo Excel.
 * - El escáner de cámara (75 KB) se carga al primer toque en el botón de escanear
 *   (o automáticamente para Admin / Vendedor / Kiosco).
 * - Los módulos de Admin, Vendedor y Kiosco se cargan exclusivamente según el rol
 *   activo o al abrir una pestaña que los necesite.
 */
(function () {
    window.InventoryApp = window.InventoryApp || {};

    const VERSION_LAZY = '20261124_lazy_v1';

    const BUNDLES = {
        excel: [
            'vendor/xlsx.bundle.js',
            'core/excel-exporter.js?v=4.5.0_anti_dup'
        ],
        escaner: [
            'modules/escaner-barras.js?v=20261122_scan_pay_v1'
        ],
        kiosco: [
            'modules/escaner-barras.js?v=20261122_scan_pay_v1',
            'modules/kiosco.js?v=20261210_stock_integrity_v1'
        ],
        pos: [
            'modules/pos.js?v=20261203_fix_stock_deuda_v1',
            'modules/escaner-barras.js?v=20261122_scan_pay_v1'
        ],
        caja: [
            'modules/caja-turnos.js?v=20261123_caja_opcional'
        ],
        historial: [
            'modules/historial-ventas.js?v=20261210_stock_integrity_v2'
        ],
        inventario: [
            'modules/productos.js?v=20261210_stock_integrity_v2',
            'modules/movimientos-stock.js?v=20261210_stock_integrity_v2',
            `modules/reposicion-compras.js?v=${VERSION_LAZY}`
        ],
        transacciones: [
            'modules/pagos-transacciones.js?v=20261210_stock_integrity_v2'
        ],
        facturas: [
            'modules/facturas.js?v=20261210_stock_integrity_v2'
        ],
        auditoria: [
            'modules/auditoria.js?v=20261210_stock_integrity_v2',
            'modules/perdidas.js?v=20261210_stock_integrity_v2'
        ],
        configuracion: [
            'core/google-drive-service.js?v=20261210_stock_integrity_v2',
            'modules/configuracion.js?v=20261205_invierno_fix_v1'
        ],
        cierreDiario: [
            'modules/cierre-diario.js?v=20261126_cierre_v1'
        ],
        reciboDigital: [
            'modules/recibo-digital.js?v=20261130_ofertas_descuentos'
        ],
        notificaciones: [
            'modules/notificaciones.js?v=20261209_deuda_audit_v1'
        ],
        resenas: [
            'modules/resenas-sugerencias.js?v=20261205_resenas_toggle_v1'
        ],
        gamificacion: [
            'components/TreeGamification.js?v=4.5.0_anti_dup'
        ],
        frases: [
            'data/banco-frases.js?v=20261123_frases_curadas_v2'
        ],
        terminos: [
            'components/TerminosPrivacidad.js?v=20260927_v1'
        ],
        pwaPush: [
            'core/pwa-push-manager.js?v=20261130_perf_v1'
        ]
    };

    // Capturar evento temprano de instalación PWA antes de que cargue core/pwa-push-manager.js
    if (!window.__pwaPromptListenerBound) {
        window.__pwaPromptListenerBound = true;
        window.addEventListener('beforeinstallprompt', (e) => {
            e.preventDefault();
            window.__deferredPwaInstallPrompt = e;
        });
    }

    const scriptPromises = new Map();
    const scriptsCargados = new Set();
    const bundlesCargados = new Set();
    let adminPrefetchProgramado = false;
    let idlePrefetchProgramado = false;

    function normalizarClave(src) {
        return String(src || '').split('?')[0].replace(/^\//, '');
    }

    function notificarCarga(mensaje, tipo = 'info', duracion = 2200) {
        try {
            if (typeof window.showCustomToast === 'function') {
                window.showCustomToast(mensaje, tipo, duracion);
            } else if (window.InventoryApp?.Modal?.toast) {
                window.InventoryApp.Modal.toast(mensaje, tipo, duracion);
            }
        } catch {}
    }

    function cargarScript(src) {
        const clave = normalizarClave(src);
        if (!clave) return Promise.resolve();
        if (scriptsCargados.has(clave)) return Promise.resolve();
        if (scriptPromises.has(clave)) return scriptPromises.get(clave);

        // Detectar si ya existe en el DOM (por ejemplo, cargado estáticamente)
        const existente = Array.from(document.querySelectorAll('script[src]')).find(s => {
            try {
                return normalizarClave(new URL(s.src, window.location.href).pathname) === clave;
            } catch {
                return normalizarClave(s.getAttribute('src')) === clave;
            }
        });
        if (existente && existente.dataset.lazyLoaded === '1') {
            scriptsCargados.add(clave);
            return Promise.resolve();
        }

        const promesa = new Promise((resolve, reject) => {
            const script = document.createElement('script');
            script.src = src;
            script.async = false;
            script.dataset.lazyModule = clave;
            script.onload = () => {
                script.dataset.lazyLoaded = '1';
                scriptsCargados.add(clave);
                resolve();
            };
            script.onerror = () => {
                scriptPromises.delete(clave);
                script.remove();
                reject(new Error(`No se pudo cargar el módulo: ${clave}`));
            };
            document.body.appendChild(script);
        });

        scriptPromises.set(clave, promesa);
        return promesa;
    }

    async function cargarBundle(nombre) {
        const lista = BUNDLES[nombre];
        if (!lista || !lista.length) return;
        if (bundlesCargados.has(nombre)) return;

        // Dentro de un mismo bundle cargamos secuencialmente para respetar dependencias internas
        for (const src of lista) {
            await cargarScript(src);
        }
        bundlesCargados.add(nombre);
    }

    async function cargarBundles(nombres) {
        const unicos = Array.from(new Set((nombres || []).filter(Boolean)));
        if (!unicos.length) return;
        await Promise.all(unicos.map(n => cargarBundle(n)));
    }

    function obtenerBundlesParaTab(tabId) {
        switch (tabId) {
            case 'pos':
                return window.AppState?.moduloCajaActivo ? ['pos', 'caja'] : ['pos'];
            case 'caja-turnos':
                return ['caja'];
            case 'inventario':
                return ['inventario'];
            case 'clientes':
                return ['transacciones'];
            case 'transacciones':
                return ['transacciones'];
            case 'facturas':
                return ['facturas'];
            case 'auditoria':
                return ['auditoria'];
            case 'historial-ventas':
                return ['historial'];
            case 'notificaciones':
                return ['notificaciones'];
            case 'admin-resenas':
            case 'cliente-resenas':
                return ['resenas'];
            case 'cliente-premio':
            case 'premio-mes-admin':
                return ['gamificacion'];
            case 'configuracion':
                return ['configuracion'];
            case 'kiosco-view':
                return ['kiosco', 'frases'];
            default:
                return [];
        }
    }

    function necesitaCargaParaTab(tabId) {
        const requeridos = obtenerBundlesParaTab(tabId);
        return requeridos.some(b => !bundlesCargados.has(b));
    }

    async function asegurarParaTab(tabId) {
        const requeridos = obtenerBundlesParaTab(tabId);
        if (!requeridos.length) return false;
        const faltantes = requeridos.filter(b => !bundlesCargados.has(b));
        if (!faltantes.length) return false;
        await cargarBundles(faltantes);
        if (tabId === 'configuracion' && window.InventoryApp?.GoogleDrive?.init) {
            try { window.InventoryApp.GoogleDrive.init(); } catch {}
        }
        return true;
    }

    function programarPrefetchIdleLigero() {
        if (idlePrefetchProgramado) return;
        idlePrefetchProgramado = true;
        const cola = ['pwaPush', 'frases'];
        const ejecutar = () => {
            if (!cola.length) return;
            const sig = cola.shift();
            if (bundlesCargados.has(sig)) {
                ejecutar();
                return;
            }
            cargarBundle(sig)
                .catch(() => {})
                .finally(() => setTimeout(ejecutar, 800));
        };
        const iniciar = () => setTimeout(ejecutar, 3200);
        if (typeof window.requestIdleCallback === 'function') {
            window.requestIdleCallback(iniciar, { timeout: 4500 });
        } else {
            setTimeout(iniciar, 3500);
        }
    }

    function programarPrefetchAdmin() {
        if (adminPrefetchProgramado) return;
        adminPrefetchProgramado = true;

        const cola = ['notificaciones', 'inventario', 'auditoria', 'facturas', 'configuracion', 'pwaPush', 'frases'];
        if (window.AppState?.moduloResenasActivo) cola.splice(1, 0, 'resenas');
        const ejecutarSiguiente = () => {
            if (!cola.length) {
                if (window.InventoryApp?.GoogleDrive?.init) {
                    try { window.InventoryApp.GoogleDrive.init(); } catch {}
                }
                return;
            }
            const siguiente = cola.shift();
            if (bundlesCargados.has(siguiente)) {
                ejecutarSiguiente();
                return;
            }
            cargarBundle(siguiente)
                .then(() => {
                    if (siguiente === 'notificaciones' && typeof window.actualizarBadgesNotificaciones === 'function') {
                        try { window.actualizarBadgesNotificaciones(); } catch {}
                    }
                    if (siguiente === 'resenas' && typeof window.actualizarBadgeResenasAdmin === 'function') {
                        try { window.actualizarBadgeResenasAdmin(); } catch {}
                    }
                })
                .catch(() => {})
                .finally(() => {
                    setTimeout(ejecutarSiguiente, 450);
                });
        };

        const iniciar = () => setTimeout(ejecutarSiguiente, 1400);
        if (typeof window.requestIdleCallback === 'function') {
            window.requestIdleCallback(iniciar, { timeout: 2800 });
        } else {
            setTimeout(iniciar, 1600);
        }
    }

    async function cargarParaRol(rol) {
        const r = String(rol || 'cliente').toLowerCase();
        if (r === 'admin' || r === 'superadmin') {
            const iniciales = ['pos', 'transacciones', 'historial'];
            if (window.AppState?.moduloCajaActivo) iniciales.push('caja');
            await cargarBundles(iniciales);
            programarPrefetchAdmin();
            return true;
        }
        if (r === 'vendedor') {
            const iniciales = ['pos', 'historial'];
            if (window.AppState?.moduloCajaActivo) iniciales.push('caja');
            await cargarBundles(iniciales);
            programarPrefetchIdleLigero();
            return true;
        }
        if (r === 'kiosco' || r === 'autoservicio') {
            await cargarBundles(['kiosco', 'frases']);
            return true;
        }
        // Rol cliente: 0 bytes adicionales en el arranque; extras ligeros en segundo plano inactivo
        programarPrefetchIdleLigero();
        return false;
    }

    async function asegurarExcel() {
        if (bundlesCargados.has('excel') && typeof window.XLSX !== 'undefined') {
            return true;
        }
        notificarCarga('Preparando módulo Excel...', 'info', 2000);
        await cargarBundle('excel');
        return typeof window.XLSX !== 'undefined';
    }

    async function asegurarEscaner() {
        if (bundlesCargados.has('escaner') && window.InventoryApp?.EscanerBarras?.abrir) {
            return true;
        }
        notificarCarga('Activando escáner de cámara...', 'info', 1800);
        await cargarBundle('escaner');
        return Boolean(window.InventoryApp?.EscanerBarras?.abrir);
    }

    function estaCargado(nombreBundle) {
        return bundlesCargados.has(nombreBundle);
    }

    // =========================================================================
    // STUBS DIFERIDOS GLOBALES (se reemplazan automáticamente al cargar el módulo)
    // =========================================================================

    if (typeof window.abrirEscanerCodigoBarras !== 'function') {
        const stubAbrirEscaner = async function (...args) {
            try {
                await asegurarEscaner();
                if (typeof window.abrirEscanerCodigoBarras === 'function' && window.abrirEscanerCodigoBarras !== stubAbrirEscaner) {
                    return window.abrirEscanerCodigoBarras(...args);
                }
                if (window.InventoryApp?.EscanerBarras?.abrir) {
                    return window.InventoryApp.EscanerBarras.abrir(...args);
                }
            } catch (err) {
                console.warn('[ModuleLoader] Error cargando escáner:', err);
                notificarCarga('No se pudo cargar el escáner. Verifica tu conexión a internet.', 'warning', 3500);
            }
        };
        window.abrirEscanerCodigoBarras = stubAbrirEscaner;
    }

    if (typeof window.abrirModalReposicionCompras !== 'function') {
        const stubReposicion = async function (...args) {
            try {
                await cargarBundle('inventario');
                if (typeof window.abrirModalReposicionCompras === 'function' && window.abrirModalReposicionCompras !== stubReposicion) {
                    return window.abrirModalReposicionCompras(...args);
                }
            } catch (err) {
                console.warn('[ModuleLoader] Error cargando reposición:', err);
            }
        };
        window.abrirModalReposicionCompras = stubReposicion;
    }

    if (typeof window.abrirModalMovimientosStock !== 'function') {
        const stubMovimientos = async function (...args) {
            try {
                await cargarBundle('inventario');
                if (typeof window.abrirModalMovimientosStock === 'function' && window.abrirModalMovimientosStock !== stubMovimientos) {
                    return window.abrirModalMovimientosStock(...args);
                }
            } catch (err) {
                console.warn('[ModuleLoader] Error cargando movimientos de stock:', err);
            }
        };
        window.abrirModalMovimientosStock = stubMovimientos;
    }

    [
        'descargarInformeRecuperacionExcel',
        'filtrarPorTarjetaKpiAuditoria',
        'cambiarAlcanceTopFugas',
        'filtrarMovimientosPorProductoFuga',
        'alBuscarMovimientosRecuperacion',
        'limpiarBusquedaMovimientosRecuperacion',
        'abrirEditorNotaCiclo',
        'cerrarEditorNotaCiclo',
        'guardarNotaCicloActual',
        'abrirModalPerdidaRapida',
        'cerrarModalPerdidaRapida',
        'cambiarModoPerdidaRapida',
        'filtrarSelectProductosPerdidaRapida',
        'actualizarPreviewPerdidaRapida',
        'guardarPerdidaRapida',
        'establecerFiltroFechaRecuperacion',
        'aplicarRangoPersonalizadoRecuperacion',
        'cambiarCicloRecuperacion',
        'cambiarTabMovimientosRecuperacion',
        'solicitarReinicioCicloRecuperacion',
        'abrirModalInformeRecuperacion',
        'cerrarModalInformeRecuperacion',
        'confirmarReinicioCiclo',
        'imprimirReporteAuditoria'
    ].forEach(fnName => {
        if (typeof window[fnName] !== 'function') {
            const stubAuditoriaFn = async function (...args) {
                try {
                    await cargarBundle('auditoria');
                    if (typeof window[fnName] === 'function' && window[fnName] !== stubAuditoriaFn) {
                        return window[fnName](...args);
                    }
                } catch (err) {
                    console.warn(`[ModuleLoader] Error cargando auditoría para ${fnName}:`, err);
                }
            };
            window[fnName] = stubAuditoriaFn;
        }
    });

    if (typeof window.abrirModalCierreDiario !== 'function') {
        const stubCierreDiario = async function (...args) {
            try {
                await cargarBundle('cierreDiario');
                if (typeof window.abrirModalCierreDiario === 'function' && window.abrirModalCierreDiario !== stubCierreDiario) {
                    return window.abrirModalCierreDiario(...args);
                }
                if (window.InventoryApp?.CierreDiario?.abrir) {
                    return window.InventoryApp.CierreDiario.abrir(...args);
                }
            } catch (err) {
                console.warn('[ModuleLoader] Error cargando cierre diario:', err);
                notificarCarga('No se pudo abrir el Cierre del Día. Revisa tu conexión.', 'warning', 3200);
            }
        };
        window.abrirModalCierreDiario = stubCierreDiario;
    }

    if (typeof window.abrirReciboVenta !== 'function') {
        const stubReciboVenta = async function (...args) {
            try {
                await cargarBundle('reciboDigital');
                if (typeof window.abrirReciboVenta === 'function' && window.abrirReciboVenta !== stubReciboVenta) {
                    return window.abrirReciboVenta(...args);
                }
                if (window.InventoryApp?.ReciboDigital?.abrirVenta) {
                    return window.InventoryApp.ReciboDigital.abrirVenta(...args);
                }
            } catch (err) {
                console.warn('[ModuleLoader] Error cargando recibo digital:', err);
                notificarCarga('No se pudo abrir el recibo digital. Revisa tu conexión.', 'warning', 3200);
            }
        };
        window.abrirReciboVenta = stubReciboVenta;
    }

    if (typeof window.abrirReciboAbono !== 'function') {
        const stubReciboAbono = async function (...args) {
            try {
                await cargarBundle('reciboDigital');
                if (typeof window.abrirReciboAbono === 'function' && window.abrirReciboAbono !== stubReciboAbono) {
                    return window.abrirReciboAbono(...args);
                }
                if (window.InventoryApp?.ReciboDigital?.abrirAbono) {
                    return window.InventoryApp.ReciboDigital.abrirAbono(...args);
                }
            } catch (err) {
                console.warn('[ModuleLoader] Error cargando recibo digital:', err);
                notificarCarga('No se pudo abrir el recibo digital. Revisa tu conexión.', 'warning', 3200);
            }
        };
        window.abrirReciboAbono = stubReciboAbono;
    }

    if (typeof window.abrirModalTerminosCondiciones !== 'function') {
        const stubTerminos = async function (...args) {
            try {
                await cargarBundle('terminos');
                if (typeof window.abrirModalTerminosCondiciones === 'function' && window.abrirModalTerminosCondiciones !== stubTerminos) {
                    return window.abrirModalTerminosCondiciones(...args);
                }
            } catch (err) {
                console.warn('[ModuleLoader] Error cargando términos y privacidad:', err);
                notificarCarga('No se pudo abrir Términos y Privacidad. Revisa tu conexión.', 'warning', 3000);
            }
        };
        window.abrirModalTerminosCondiciones = stubTerminos;
    }

    if (typeof window.registrarNotificacion !== 'function') {
        const stubRegistrarNotif = async function (...args) {
            try {
                await cargarBundle('notificaciones');
                if (typeof window.registrarNotificacion === 'function' && window.registrarNotificacion !== stubRegistrarNotif) {
                    return window.registrarNotificacion(...args);
                }
            } catch (err) {
                console.warn('[ModuleLoader] Error cargando notificaciones:', err);
            }
        };
        window.registrarNotificacion = stubRegistrarNotif;
    }

    if (typeof window.abrirModalEnviarNotificacionCliente !== 'function') {
        const stubNotifCliente = async function (...args) {
            try {
                await cargarBundle('notificaciones');
                if (typeof window.abrirModalEnviarNotificacionCliente === 'function' && window.abrirModalEnviarNotificacionCliente !== stubNotifCliente) {
                    return window.abrirModalEnviarNotificacionCliente(...args);
                }
            } catch (err) {
                console.warn('[ModuleLoader] Error cargando notificaciones para modal cliente:', err);
            }
        };
        window.abrirModalEnviarNotificacionCliente = stubNotifCliente;
    }

    [
        'toggleTemporadaInviernoConfig',
        'alternarModuloCajaAdmin',
        'alternarModuloResenasAdmin'
    ].forEach(fnName => {
        if (typeof window[fnName] !== 'function') {
            const stubConfigFn = async function (...args) {
                try {
                    await cargarBundle('configuracion');
                    if (typeof window[fnName] === 'function' && window[fnName] !== stubConfigFn) {
                        return window[fnName](...args);
                    }
                } catch (err) {
                    console.warn(`[ModuleLoader] Error cargando configuración para ${fnName}:`, err);
                }
            };
            window[fnName] = stubConfigFn;
        }
    });

    if (typeof window.deshacerVentaCompra !== 'function') {
        const stubDeshacerVenta = async function (...args) {
            try {
                await cargarBundle('historial');
                if (typeof window.deshacerVentaCompra === 'function' && window.deshacerVentaCompra !== stubDeshacerVenta) {
                    return window.deshacerVentaCompra(...args);
                }
            } catch (err) {
                console.warn('[ModuleLoader] Error cargando historial para deshacer venta:', err);
            }
        };
        window.deshacerVentaCompra = stubDeshacerVenta;
    }

    if (typeof window.solicitarHabeasDataWhatsApp !== 'function') {
        const stubHabeasData = async function (...args) {
            try {
                await cargarBundle('terminos');
                if (typeof window.solicitarHabeasDataWhatsApp === 'function' && window.solicitarHabeasDataWhatsApp !== stubHabeasData) {
                    return window.solicitarHabeasDataWhatsApp(...args);
                }
            } catch (err) {
                console.warn('[ModuleLoader] Error cargando términos para Habeas Data:', err);
            }
        };
        window.solicitarHabeasDataWhatsApp = stubHabeasData;
    }

    if (!window.InventoryApp.PWAPush) {
        const pwaPushStub = {
            _esStub: true,
            async abrirModal(...args) {
                try {
                    await cargarBundle('pwaPush');
                    if (window.InventoryApp.PWAPush && !window.InventoryApp.PWAPush._esStub) {
                        return window.InventoryApp.PWAPush.abrirModal(...args);
                    }
                } catch (err) {
                    console.warn('[ModuleLoader] Error cargando módulo PWA/Push:', err);
                }
            },
            async instalarApp(...args) {
                try {
                    await cargarBundle('pwaPush');
                    if (window.InventoryApp.PWAPush && !window.InventoryApp.PWAPush._esStub) {
                        return window.InventoryApp.PWAPush.instalarApp(...args);
                    }
                } catch {}
            },
            async sincronizarSuscripcionUsuario(...args) {
                try {
                    await cargarBundle('pwaPush');
                    if (window.InventoryApp.PWAPush && !window.InventoryApp.PWAPush._esStub && typeof window.InventoryApp.PWAPush.sincronizarSuscripcionUsuario === 'function') {
                        return window.InventoryApp.PWAPush.sincronizarSuscripcionUsuario(...args);
                    }
                } catch {}
            },
            async despacharPushEvento(...args) {
                try {
                    await cargarBundle('pwaPush');
                    if (window.InventoryApp.PWAPush && !window.InventoryApp.PWAPush._esStub && typeof window.InventoryApp.PWAPush.despacharPushEvento === 'function') {
                        return window.InventoryApp.PWAPush.despacharPushEvento(...args);
                    }
                } catch {}
            }
        };
        window.InventoryApp.PWAPush = pwaPushStub;
    }

    window.InventoryApp.ModuleLoader = {
        cargarScript,
        cargarBundle,
        cargarBundles,
        cargarParaRol,
        asegurarParaTab,
        necesitaCargaParaTab,
        asegurarExcel,
        asegurarEscaner,
        estaCargado
    };
})();
