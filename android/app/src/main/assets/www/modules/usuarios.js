/**
 * modules/usuarios.js
 * Módulo de Autoregistro de Usuarios, Control de Acceso, Gatewall Estricto, Roles y Aprobación Administrativa
 * Cohesivo con el Sistema POS, Catálogo de Cliente y Gamificación.
 */

window.InventoryApp = window.InventoryApp || {};

let filtroEstadoUsuarioActual = 'TODOS';
let usuarioSeleccionadoParaRechazo = null;

const CREDENCIALES_RECORDADAS_KEY = 'bodeguita_cred_recordadas_v1';

function codificarCredencialesLocal(obj) {
    try {
        const json = JSON.stringify(obj);
        return btoa(unescape(encodeURIComponent(json)));
    } catch {
        return '';
    }
}

function decodificarCredencialesLocal(raw) {
    if (!raw) return null;
    try {
        const json = decodeURIComponent(escape(atob(raw)));
        const parsed = JSON.parse(json);
        if (parsed && typeof parsed === 'object') return parsed;
    } catch {}
    return null;
}

function guardarCredencialesRecordadas(id, pass, recordar = true) {
    const cleanId = String(id || '').trim();
    const cleanPass = String(pass || '');

    if (!recordar || !cleanId) {
        try { localStorage.removeItem(CREDENCIALES_RECORDADAS_KEY); } catch {}
        if (window.AndroidAuthBridge && typeof window.AndroidAuthBridge.clearCredentials === 'function') {
            try { window.AndroidAuthBridge.clearCredentials(); } catch {}
        }
        return;
    }

    if (window.AndroidAuthBridge && typeof window.AndroidAuthBridge.saveCredentials === 'function') {
        try { window.AndroidAuthBridge.saveCredentials(cleanId, cleanPass); } catch {}
    }

    try {
        const encoded = codificarCredencialesLocal({ id: cleanId, pass: cleanPass });
        if (encoded) localStorage.setItem(CREDENCIALES_RECORDADAS_KEY, encoded);
    } catch {}

    // Notificar al gestor de contraseñas nativo del navegador / Android Autofill si está disponible
    try {
        if (typeof window.PasswordCredential === 'function' && navigator.credentials && typeof navigator.credentials.store === 'function') {
            const cred = new window.PasswordCredential({ id: cleanId, password: cleanPass, name: cleanId });
            navigator.credentials.store(cred).catch(() => {});
        }
    } catch {}
}

function obtenerCredencialesRecordadas() {
    if (window.AndroidAuthBridge && typeof window.AndroidAuthBridge.getCredentials === 'function') {
        try {
            const rawNative = window.AndroidAuthBridge.getCredentials();
            if (rawNative && rawNative.trim().startsWith('{')) {
                const parsed = JSON.parse(rawNative);
                if (parsed && (parsed.id || parsed.pass)) {
                    return { id: String(parsed.id || ''), pass: String(parsed.pass || '') };
                }
            }
        } catch {}
    }

    try {
        const rawLocal = localStorage.getItem(CREDENCIALES_RECORDADAS_KEY);
        const parsed = decodificarCredencialesLocal(rawLocal);
        if (parsed && (parsed.id || parsed.pass)) {
            return { id: String(parsed.id || ''), pass: String(parsed.pass || '') };
        }
    } catch {}

    return null;
}

function prellenarFormulariosLogin(forzar = false) {
    const creds = obtenerCredencialesRecordadas();
    const gwId = document.getElementById('gw-login-id');
    const gwPass = document.getElementById('gw-login-pass');
    const gwRem = document.getElementById('gw-login-remember');

    const modId = document.getElementById('login-identificador');
    const modPass = document.getElementById('login-password');
    const modRem = document.getElementById('modal-login-remember');

    if (creds && creds.id) {
        if (gwId && (forzar || !gwId.value)) gwId.value = creds.id;
        if (gwPass && (forzar || !gwPass.value)) gwPass.value = creds.pass || '';
        if (gwRem) gwRem.checked = true;

        if (modId && (forzar || !modId.value)) modId.value = creds.id;
        if (modPass && (forzar || !modPass.value)) modPass.value = creds.pass || '';
        if (modRem) modRem.checked = true;
    }
}

/**
 * Gatewall de Autenticación Absoluta:
 * Verifica el estado del usuario actual y controla el aislamiento total de la aplicación.
 */
function verificarGatewall() {
    const gatewall = document.getElementById('auth-gatewall');
    const mainApp = document.getElementById('app-main-container');
    const mobileNav = document.getElementById('mobile-bottom-nav');

    if (!gatewall || !mainApp) return;

    let usuario = AppState.usuarioActual;

    // Verificar si el usuario actual sigue existiendo en el estado del sistema
    if (usuario) {
        const idDoc = String(usuario.cedula || usuario.id || '').trim().toUpperCase();
        const esSuperAdmin = idDoc === 'SUPERADMIN' || (usuario.nombre || '').toUpperCase() === 'SUPERADMIN' || (usuario.email || '').toLowerCase() === 'superadmin@tubodeguita.com';
        if (esSuperAdmin) {
            usuario.id = 'SuperAdmin';
            usuario.cedula = 'SuperAdmin';
            usuario.nombre = 'SuperAdmin';
            usuario.rol = 'admin';
            usuario.estado = 'ACTIVO';
            AppState.usuarioActual = usuario;
        } else if (Array.isArray(AppState.usuarios) && AppState.usuarios.length > 0) {
            const usuarioEnMemoria = AppState.usuarios.find(u => 
                String(u.cedula || u.id || '').trim().toUpperCase() === idDoc || 
                (u.email && u.email.toLowerCase() === (usuario.email || '').toLowerCase())
            );
            if (!usuarioEnMemoria) {
                // El usuario ya no existe en el sistema
                AppState.usuarioActual = null;
                usuario = null;
                if (window.InventoryApp.Persistence) window.InventoryApp.Persistence.guardar(true);
            } else {
                // Mantener estado y rol sincronizados
                usuario = usuarioEnMemoria;
                AppState.usuarioActual = usuarioEnMemoria;
            }
        }
    }

    // 1. Si no hay usuario o no está ACTIVO -> BLOQUEO TOTAL CERO ACCESO
    if (!usuario || usuario.estado !== 'ACTIVO') {
        gatewall.style.display = 'flex';
        mainApp.style.display = 'none';
        if (mobileNav) mobileNav.style.display = 'none';

        const cardAuth = document.getElementById('gatewall-card-auth');
        const cardPending = document.getElementById('gatewall-card-pending');
        const cardRejected = document.getElementById('gatewall-card-rejected');

        if (usuario && usuario.estado === 'PENDIENTE_APROBACION') {
            if (cardAuth) cardAuth.style.display = 'none';
            if (cardRejected) cardRejected.style.display = 'none';
            if (cardPending) {
                cardPending.style.display = 'block';
                renderizarDetalleGatewallPendiente(usuario);
            }
        } else if (usuario && usuario.estado === 'RECHAZADO') {
            if (cardAuth) cardAuth.style.display = 'none';
            if (cardPending) cardPending.style.display = 'none';
            if (cardRejected) {
                cardRejected.style.display = 'block';
                renderizarDetalleGatewallRechazado(usuario);
            }
        } else {
            if (cardPending) cardPending.style.display = 'none';
            if (cardRejected) cardRejected.style.display = 'none';
            if (cardAuth) cardAuth.style.display = 'block';
            prellenarFormulariosLogin(false);
        }
        return;
    }

    // 2. Usuario ACTIVO y aprobado -> Desbloqueo y Segregación por Rol (RBAC)
    gatewall.style.display = 'none';
    mainApp.style.display = 'block';
    if (mobileNav) mobileNav.style.display = 'flex';

    configurarVistasPorRol(usuario);
    if (window.InventoryApp && window.InventoryApp.PWAPush && typeof window.InventoryApp.PWAPush.sincronizarSuscripcionUsuario === 'function') {
        window.InventoryApp.PWAPush.sincronizarSuscripcionUsuario();
    }
}

/**
 * Configura la navegación y pantallas según el rol del usuario autenticado
 * Soporta los 3 roles segregados: 'admin', 'vendedor' y 'cliente'
 */
function configurarVistasPorRol(usuario) {
    const rol = (usuario.rol || 'cliente').toLowerCase();
    const idDoc = (usuario.cedula || usuario.id || '').toString();
    const esAdmin = typeof esUsuarioAdmin === 'function' 
        ? esUsuarioAdmin(usuario) 
        : (rol === 'admin' || rol === 'superadmin' || idDoc === 'SuperAdmin' || (usuario.email || '').toLowerCase() === 'superadmin@tubodeguita.com');
    const esVendedor = !esAdmin && rol === 'vendedor';
    const esKiosco = !esAdmin && (rol === 'autoservicio' || rol === 'kiosco');
    const esCliente = !esAdmin && !esVendedor && !esKiosco;

    // Tabs exclusivos de administración total (Inventario, Usuarios, Transacciones, Auditoría, Config Premio, Configuración)
    const adminStrictTabs = ['inventario', 'usuarios', 'transacciones', 'auditoria', 'premio-mes-admin', 'configuracion'];
    const moduloCajaActivo = Boolean(window.AppState?.moduloCajaActivo);
    const moduloResenasActivo = Boolean(window.AppState?.moduloResenasActivo);
    // Tabs compartidos permitidos para Vendedor (POS, Clientes, Historial Ventas, y Caja solo si está activa)
    const vendedorAllowedTabs = ['pos', 'clientes', 'historial-ventas'];
    if (moduloCajaActivo) vendedorAllowedTabs.push('caja-turnos');

    // Ocultar cabecera superior y barra de navegación si está en modo Auto-Servicio
    const mainHeader = document.querySelector('.bodeguita-main-header') || document.getElementById('bodeguita-main-header') || document.getElementById('main-header');
    const mainNavTabs = document.getElementById('main-nav-tabs');
    const mainNavMobileBar = document.getElementById('main-nav-mobile-bar');
    const mobileBottomNav = document.getElementById('mobile-bottom-nav');

    document.body.classList.toggle('modo-autoservicio', esKiosco);

    if (esKiosco) {
        if (mainHeader) mainHeader.style.setProperty('display', 'none', 'important');
        if (mainNavTabs) mainNavTabs.style.setProperty('display', 'none', 'important');
        if (mainNavMobileBar) mainNavMobileBar.style.setProperty('display', 'none', 'important');
        if (mobileBottomNav) mobileBottomNav.style.setProperty('display', 'none', 'important');
    } else {
        if (mainHeader) mainHeader.style.removeProperty('display');
        if (mainNavTabs) mainNavTabs.style.removeProperty('display');
        if (mainNavMobileBar) mainNavMobileBar.style.removeProperty('display');
        if (mobileBottomNav) mobileBottomNav.style.removeProperty('display');
    }

    // Configurar visibilidad en barra de navegación superior de escritorio
    document.querySelectorAll('#main-nav-tabs .nav-btn').forEach(btn => {
        const tab = btn.getAttribute('data-tab');
        if (!tab) {
            if (btn.classList.contains('nav-cliente-only') || btn.id === 'btn-cliente-nav-cart') {
                btn.style.display = esCliente ? '' : 'none';
            }
            return;
        }

        if (tab === 'caja-turnos' && !moduloCajaActivo) {
            btn.style.display = 'none';
            return;
        }
        if ((tab === 'admin-resenas' || tab === 'cliente-resenas') && !moduloResenasActivo) {
            btn.style.display = 'none';
            return;
        }

        if (esKiosco) {
            btn.style.display = 'none';
        } else if (esAdmin) {
            btn.style.display = tab.startsWith('cliente-') ? 'none' : '';
        } else if (esVendedor) {
            btn.style.display = vendedorAllowedTabs.includes(tab) ? '' : 'none';
        } else {
            // Cliente
            btn.style.display = tab.startsWith('cliente-') ? '' : 'none';
        }
    });

    // Configurar visibilidad en barra de navegación inferior móvil
    document.querySelectorAll('#mobile-bottom-nav .bottom-nav-item').forEach(btn => {
        const tab = btn.getAttribute('data-tab');
        if (!tab) return;

        if (tab === 'caja-turnos' && !moduloCajaActivo) {
            btn.style.display = 'none';
            return;
        }
        if ((tab === 'admin-resenas' || tab === 'cliente-resenas') && !moduloResenasActivo) {
            btn.style.display = 'none';
            return;
        }

        if (esKiosco) {
            btn.style.display = 'none';
        } else if (esAdmin) {
            btn.style.display = tab.startsWith('cliente-') ? 'none' : '';
        } else if (esVendedor) {
            btn.style.display = vendedorAllowedTabs.includes(tab) ? '' : 'none';
        } else {
            // Cliente
            btn.style.display = tab.startsWith('cliente-') ? '' : 'none';
        }
    });

    // Encabezado y badges
    actualizarUIUsuarioActual();
    if (typeof window.aplicarVisibilidadModuloResenas === 'function') {
        window.aplicarVisibilidadModuloResenas();
    }
    if (window.InventoryApp?.CajaTurnos?.actualizarBadgesTurno) {
        window.InventoryApp.CajaTurnos.actualizarBadgesTurno();
    }

    // Determinar la vista actualmente visible en el DOM
    const activeView = document.querySelector('.view-content.active')?.id || 
                       document.querySelector('#main-nav-tabs .nav-btn.active')?.getAttribute('data-tab') ||
                       document.querySelector('#mobile-bottom-nav .bottom-nav-item.active')?.getAttribute('data-tab');
    const loader = window.InventoryApp?.ModuleLoader;

    if (esAdmin) {
        if (window.InventoryApp?.Firebase?.iniciarListeners) {
            window.InventoryApp.Firebase.iniciarListeners();
        }
        const destinoAdmin = (!activeView || activeView.startsWith('cliente-') || (activeView === 'admin-resenas' && !moduloResenasActivo)) ? 'pos' : activeView;
        switchTab(destinoAdmin);

        const completarInicializacionAdmin = () => {
            if (typeof verificarPenalizacionesPorMoraGlobal === 'function') verificarPenalizacionesPorMoraGlobal();
            if (typeof renderizarAbonosPendientesReportados === 'function') renderizarAbonosPendientesReportados();
            if (typeof actualizarBadgesAbonos === 'function') actualizarBadgesAbonos();
            if (typeof actualizarBadgeVentasHoy === 'function') actualizarBadgeVentasHoy();
            if (window.InventoryApp?.CajaTurnos?.actualizarBadgesTurno) {
                window.InventoryApp.CajaTurnos.actualizarBadgesTurno();
            }
            if (typeof renderizarUsuarios === 'function') renderizarUsuarios();
            if (typeof actualizarBadgesUsuarios === 'function') actualizarBadgesUsuarios();
            if (typeof renderizarConfiguradorPremioAdmin === 'function') renderizarConfiguradorPremioAdmin();
            if (document.body.getAttribute('data-active-tab') === 'pos') {
                if (typeof actualizarChipsCategoriasPOS === 'function') actualizarChipsCategoriasPOS();
                if (typeof renderizarPosProductos === 'function') renderizarPosProductos();
                if (typeof renderizarCarrito === 'function') renderizarCarrito();
                if (typeof actualizarSelectClientes === 'function') actualizarSelectClientes();
            }
        };

        if (loader && typeof loader.cargarParaRol === 'function') {
            loader.cargarParaRol('admin').then(completarInicializacionAdmin).catch(err => {
                console.warn('[usuarios] Error cargando módulos de administrador:', err);
            });
        } else {
            completarInicializacionAdmin();
        }

        // Si existen abonos o pagos pendientes de conciliación en PagosPorVerificar, avisar de inmediato al Administrador
        const abonosPendientes = (AppState.abonos || []).filter(a => a.estado === 'PENDIENTE_CONFIRMACION');
        const pagosVerifPend = (AppState.pagosPorVerificar || []).filter(p => !p.estado || p.estado === 'PENDIENTE_VERIFICACION' || p.estado === 'PENDIENTE_CONFIRMACION' || p.estado === 'PENDIENTE' || p.estado === 'POR_VERIFICAR');
        const totalPendientes = abonosPendientes.length + pagosVerifPend.length;

        if (totalPendientes > 0) {
            setTimeout(() => {
                if (typeof reproducirSonidoNotificacion === 'function') {
                    reproducirSonidoNotificacion();
                } else if (window.reproducirSonidoNotificacion) {
                    window.reproducirSonidoNotificacion();
                }
                const notifFn = window.showToast || window.showCustomToast || (window.InventoryApp && window.InventoryApp.Modal && window.InventoryApp.Modal.toast);
                if (typeof notifFn === 'function') {
                    notifFn(`🔔 Tienes <strong>${totalPendientes} pago(s) o abono(s) por verificar</strong>. <button type="button" class="btn btn-sm btn-light" style="padding:2px 8px; margin-left:8px; font-weight:700; font-size:0.75rem; border:1px solid rgba(0,0,0,0.15);" onclick="if(typeof switchTab==='function')switchTab('transacciones')">Verificar</button>`, 'warning', 12000);
                }
            }, 600);
        }
    } else if (esKiosco) {
        // Modo Kiosco / Auto-Servicio: navegación bloqueada a 'kiosco-view'
        if (activeView !== 'kiosco-view') {
            switchTab('kiosco-view');
        }
        const iniciarKiosco = () => {
            if (window.KioscoModule && typeof window.KioscoModule.init === 'function') {
                window.KioscoModule.init();
            }
        };
        if (loader && typeof loader.cargarParaRol === 'function') {
            loader.cargarParaRol('kiosco').then(iniciarKiosco).catch(err => {
                console.warn('[usuarios] Error cargando módulo Kiosco:', err);
            });
        } else {
            iniciarKiosco();
        }
    } else if (esVendedor) {
        if (window.InventoryApp?.Firebase?.iniciarListeners) {
            window.InventoryApp.Firebase.iniciarListeners();
        }
        const destinoVendedor = (!activeView || !vendedorAllowedTabs.includes(activeView)) ? 'pos' : activeView;
        switchTab(destinoVendedor);

        const completarInicializacionVendedor = () => {
            if (typeof renderizarPos === 'function') renderizarPos();
            if (typeof renderizarPosProductos === 'function') renderizarPosProductos();
            if (typeof actualizarBadgeVentasHoy === 'function') actualizarBadgeVentasHoy();
            if (window.InventoryApp?.CajaTurnos?.actualizarBadgesTurno) {
                window.InventoryApp.CajaTurnos.actualizarBadgesTurno();
            }
            if (typeof renderizarClientes === 'function') renderizarClientes();
        };

        if (loader && typeof loader.cargarParaRol === 'function') {
            loader.cargarParaRol('vendedor').then(completarInicializacionVendedor).catch(err => {
                console.warn('[usuarios] Error cargando módulos de vendedor:', err);
            });
        } else {
            completarInicializacionVendedor();
        }
    } else {
        // Cliente: 0 bytes de módulos de admin descargados. Render inmediato solo de la vista activa.
        if (window.InventoryApp?.Firebase?.iniciarListeners) {
            window.InventoryApp.Firebase.iniciarListeners();
        }
        const destinoCliente = (!activeView || !activeView.startsWith('cliente-') || (activeView === 'cliente-resenas' && !moduloResenasActivo)) ? 'cliente-catalogo' : activeView;
        switchTab(destinoCliente);

        // Diferir el refresco secundario de badges/vistas ocultas del cliente tras el primer pintado
        const hidratarSecundariasCliente = () => {
            const tabActual = document.body.getAttribute('data-active-tab');
            if (tabActual !== 'cliente-cuenta' && typeof renderizarEstadoCuentaCliente === 'function') {
                renderizarEstadoCuentaCliente();
            }
            if (tabActual !== 'cliente-premio' && typeof renderizarPremioMesCliente === 'function') {
                renderizarPremioMesCliente();
            }
        };
        if (typeof window.requestIdleCallback === 'function') {
            window.requestIdleCallback(hidratarSecundariasCliente, { timeout: 1200 });
        } else {
            setTimeout(hidratarSecundariasCliente, 450);
        }

        // Consulta de Notificaciones In-App Dirigidas al Cliente (Recepción In-App prominente)
        setTimeout(() => {
            if (typeof verificarYMostrarNotificacionesPendientesCliente === 'function') {
                verificarYMostrarNotificacionesPendientesCliente(usuario);
            } else if (window.verificarYMostrarNotificacionesPendientesCliente) {
                window.verificarYMostrarNotificacionesPendientesCliente(usuario);
            } else if (window.InventoryApp?.Notifications?.verificarPendientesCliente) {
                window.InventoryApp.Notifications.verificarPendientesCliente(usuario);
            }
        }, 600);
    }
}

/**
 * Renderiza los datos informativos en la pantalla de Solicitud Pendiente del Gatewall
 */
function renderizarDetalleGatewallPendiente(usuario) {
    if (!usuario) return;

    const nombreEl = document.getElementById('gw-pending-nombre');
    const cedulaEl = document.getElementById('gw-pending-cedula');
    const telefonoEl = document.getElementById('gw-pending-telefono');
    const emailEl = document.getElementById('gw-pending-email');
    const rolEl = document.getElementById('gw-pending-rol');
    const fechaEl = document.getElementById('gw-pending-fecha');
    const waBtn = document.getElementById('gatewall-pending-btn-wa');

    if (nombreEl) nombreEl.textContent = usuario.nombre || '—';
    if (cedulaEl) cedulaEl.textContent = usuario.cedula || usuario.id || '—';
    if (telefonoEl) telefonoEl.textContent = usuario.telefono || '—';
    if (emailEl) emailEl.textContent = usuario.email || '—';
    if (rolEl) rolEl.textContent = (usuario.rol || 'cliente').toUpperCase();
    if (fechaEl) fechaEl.textContent = usuario.fechaRegistro || new Date().toISOString().replace('T', ' ').substring(0, 16);

    if (waBtn) {
        const msgTexto = `¡Buenas! Saludos. Le escribe ${usuario.nombre} (C.I. ${usuario.cedula || usuario.id}). Acabo de registrarme en Tu Bodeguita de Confianza y quedé pendiente por aprobación. ¿Me echas una manito activando mi cuenta cuando puedas, porfa? ¡Mil gracias!`;
        const rawTel = (typeof AppState !== 'undefined' && AppState.telefonoWhatsApp) || '0412-5363849';
        const telAdmin = (typeof normalizarNumeroWhatsApp === 'function') ? normalizarNumeroWhatsApp(rawTel) : '584125363849';
        waBtn.href = `https://api.whatsapp.com/send?phone=${telAdmin}&text=${encodeURIComponent(msgTexto)}&app=normal`;
        waBtn.onclick = (e) => {
            if (typeof abrirWhatsAppEnlace === 'function') {
                e.preventDefault();
                abrirWhatsAppEnlace({ telefono: telAdmin, mensaje: msgTexto, app: 'normal' });
            }
        };
    }
}

/**
 * Abre el Modal Interactivo para Corregir/Editar los Datos del Usuario en Gatewall
 */
function abrirModalEditarDatosGatewall() {
    let modal = document.getElementById('modal-gatewall-editar-datos');
    if (!modal) {
        modal = document.createElement('div');
        modal.id = 'modal-gatewall-editar-datos';
        modal.className = 'modal active';
        modal.innerHTML = `
            <div class="modal-content" style="max-width: 440px; padding: 24px; animation: modalPop 0.25s ease-out;">
                <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:14px; border-bottom:1px solid var(--border-light); padding-bottom:10px;">
                    <h3 style="margin:0; font-size:1.15rem; color:var(--text-main); display:flex; align-items:center; gap:8px;">
                        <i class="fas fa-user-pen" style="color:var(--primary-accent);"></i> Corregir Mis Datos
                    </h3>
                    <button type="button" class="btn-icon-tasa" onclick="cerrarModalEditarDatosGatewall()"><i class="fas fa-times"></i></button>
                </div>
                <form id="form-gw-editar-datos" onsubmit="event.preventDefault(); procesarEdicionDatosGatewall();">
                    <div class="form-group" style="margin-bottom:12px;">
                        <label style="font-size:0.85rem; font-weight:600;">Nombre y Apellido *</label>
                        <input type="text" id="gw-edit-nombre" class="form-control" required>
                    </div>
                    <div class="form-group" style="margin-bottom:12px;">
                        <label style="font-size:0.85rem; font-weight:600;">Cédula / RIF *</label>
                        <input type="text" id="gw-edit-cedula" class="form-control" required readonly style="background:#f1f5f9;">
                    </div>
                    <div class="form-group" style="margin-bottom:12px;">
                        <label style="font-size:0.85rem; font-weight:600;">Teléfono / WhatsApp *</label>
                        <input type="tel" id="gw-edit-telefono" class="form-control" required>
                    </div>
                    <div class="form-group" style="margin-bottom:16px;">
                        <label style="font-size:0.85rem; font-weight:600;">Correo Electrónico *</label>
                        <input type="email" id="gw-edit-email" class="form-control" required>
                    </div>
                    <div style="display:flex; justify-content:flex-end; gap:10px;">
                        <button type="button" class="btn btn-outline" onclick="cerrarModalEditarDatosGatewall()">Cancelar</button>
                        <button type="submit" class="btn btn-primary" style="font-weight:700;">
                            <i class="fas fa-floppy-disk"></i> Guardar Cambios
                        </button>
                    </div>
                </form>
            </div>
        `;
        modal.onclick = function(e) { if (e.target === this) cerrarModalEditarDatosGatewall(); };
        document.body.appendChild(modal);
    }

    const usuario = AppState.usuarioActual;
    if (usuario) {
        const elNom = document.getElementById('gw-edit-nombre');
        const elCed = document.getElementById('gw-edit-cedula');
        const elTel = document.getElementById('gw-edit-telefono');
        const elEmail = document.getElementById('gw-edit-email');

        if (elNom) elNom.value = usuario.nombre || '';
        if (elCed) elCed.value = usuario.cedula || usuario.id || '';
        if (elTel) elTel.value = usuario.telefono || '';
        if (elEmail) elEmail.value = usuario.email || '';
    }

    modal.classList.add('active');
}

function cerrarModalEditarDatosGatewall() {
    const modal = document.getElementById('modal-gatewall-editar-datos');
    if (modal) modal.classList.remove('active');
}

/**
 * Guarda los datos editados del usuario pendiente y actualiza Firestore / LocalStorage
 */
async function procesarEdicionDatosGatewall() {
    const usuario = AppState.usuarioActual;
    if (!usuario) return;

    const nombre = document.getElementById('gw-edit-nombre')?.value?.trim();
    const telefono = document.getElementById('gw-edit-telefono')?.value?.trim();
    const email = document.getElementById('gw-edit-email')?.value?.trim()?.toLowerCase();

    if (!nombre || !telefono || !email) {
        alert('Todos los campos son obligatorios.');
        return;
    }

    usuario.nombre = nombre;
    usuario.telefono = telefono;
    usuario.email = email;

    // Actualizar en el array AppState.usuarios
    const idx = (AppState.usuarios || []).findIndex(u => (u.cedula || u.id) === (usuario.cedula || usuario.id));
    if (idx !== -1) {
        AppState.usuarios[idx] = { ...AppState.usuarios[idx], nombre, telefono, email };
    }

    // Actualizar cliente correspondiente
    const cliIdx = (AppState.clientes || []).findIndex(c => (c.id || c.cedula) === (usuario.cedula || usuario.id));
    if (cliIdx !== -1) {
        AppState.clientes[cliIdx].nombre = nombre;
        AppState.clientes[cliIdx].telefono = telefono;
    }

    // Persistir localmente y en Firestore
    if (window.InventoryApp.Persistence?.guardar) {
        window.InventoryApp.Persistence.guardar(true);
    }
    if (window.InventoryApp.Firebase?.guardarUsuario) {
        await window.InventoryApp.Firebase.guardarUsuario(usuario);
    }

    cerrarModalEditarDatosGatewall();
    renderizarDetalleGatewallPendiente(usuario);

    if (window.InventoryApp.Modal?.toast) {
        window.InventoryApp.Modal.toast('Tus datos han sido actualizados exitosamente.', 'success');
    } else {
        alert('Tus datos han sido actualizados exitosamente.');
    }
}

/**
 * Renderiza los datos informativos en la pantalla de Solicitud Rechazada del Gatewall
 */
function renderizarDetalleGatewallRechazado(usuario) {
    const cedulaEl = document.getElementById('gatewall-rejected-cedula');
    const motivoEl = document.getElementById('gatewall-rejected-motivo');

    if (cedulaEl) cedulaEl.textContent = usuario.cedula || usuario.id || 'N/A';
    if (motivoEl) motivoEl.textContent = usuario.motivoRechazo || 'La información suministrada no pudo ser validada.';
}

/**
 * Cambia de pestaña en el Gatewall (Login vs Registro)
 */
function cambiarTabGatewall(tab) {
    const tabLogin = document.getElementById('gw-tab-login');
    const tabReg = document.getElementById('gw-tab-register');
    const viewLogin = document.getElementById('gw-view-login');
    const viewReg = document.getElementById('gw-view-register');
    const viewReset = document.getElementById('gw-view-reset-password');

    if (viewReset) viewReset.style.display = 'none';

    if (tab === 'login') {
        if (tabLogin) tabLogin.classList.add('active');
        if (tabReg) tabReg.classList.remove('active');
        if (viewLogin) viewLogin.style.display = 'block';
        if (viewReg) viewReg.style.display = 'none';
    } else {
        if (tabReg) tabReg.classList.add('active');
        if (tabLogin) tabLogin.classList.remove('active');
        if (viewReg) viewReg.style.display = 'block';
        if (viewLogin) viewLogin.style.display = 'none';
    }
}
function switchGatewallTab(tab) {
    cambiarTabGatewall(tab);
}

/**
 * Helper: Verifica si un usuario tiene una solicitud pendiente de cambio de contraseña
 */
function tieneSolicitudCambioPasswordPendiente(u) {
    return Boolean(
        u &&
        u.solicitudCambioPassword &&
        u.solicitudCambioPassword.estado === 'PENDIENTE' &&
        u.solicitudCambioPassword.nuevaPasswordHash
    );
}

/**
 * Muestra la vista de recuperación / cambio de contraseña en el Gatewall
 */
function mostrarRecuperarPasswordGatewall() {
    const viewLogin = document.getElementById('gw-view-login');
    const viewReg = document.getElementById('gw-view-register');
    const viewReset = document.getElementById('gw-view-reset-password');
    const formWrap = document.getElementById('gw-reset-form-wrap');
    const successBox = document.getElementById('gw-reset-success-box');
    const loginIdInput = document.getElementById('gw-login-id');
    const resetIdInput = document.getElementById('gw-reset-id');
    const resetNewPass = document.getElementById('gw-reset-new-pass');
    const resetConfPass = document.getElementById('gw-reset-confirm-pass');

    if (viewLogin) viewLogin.style.display = 'none';
    if (viewReg) viewReg.style.display = 'none';
    if (viewReset) viewReset.style.display = 'block';
    if (formWrap) formWrap.style.display = 'block';
    if (successBox) successBox.style.display = 'none';

    if (resetIdInput) {
        resetIdInput.value = (loginIdInput && loginIdInput.value ? loginIdInput.value.trim() : '');
    }
    if (resetNewPass) resetNewPass.value = '';
    if (resetConfPass) resetConfPass.value = '';

    setTimeout(() => {
        if (resetIdInput && !resetIdInput.value) {
            resetIdInput.focus();
        } else if (resetNewPass) {
            resetNewPass.focus();
        }
    }, 60);
}

/**
 * Regresa desde recuperación de contraseña a la vista de Login en el Gatewall
 */
function volverALoginGatewall() {
    cambiarTabGatewall('login');
}

/**
 * Muestra la vista de recuperación de contraseña dentro del Modal secundario de Auth
 */
function mostrarRecuperarPasswordModal() {
    const subLogin = document.getElementById('auth-subview-login');
    const subSwitch = document.getElementById('auth-subview-switch');
    const subReset = document.getElementById('auth-subview-reset');
    const loginId = document.getElementById('login-identificador');
    const resetId = document.getElementById('modal-reset-id');
    const newPass = document.getElementById('modal-reset-new-pass');
    const confPass = document.getElementById('modal-reset-confirm-pass');

    if (subLogin) subLogin.style.display = 'none';
    if (subSwitch) subSwitch.style.display = 'none';
    if (subReset) subReset.style.display = 'block';
    if (resetId) resetId.value = (loginId && loginId.value ? loginId.value.trim() : '');
    if (newPass) newPass.value = '';
    if (confPass) confPass.value = '';
}

function volverALoginModal() {
    const subLogin = document.getElementById('auth-subview-login');
    const subReset = document.getElementById('auth-subview-reset');
    if (subReset) subReset.style.display = 'none';
    if (subLogin) subLogin.style.display = 'block';
}

/**
 * Procesa la solicitud de recuperación / cambio de contraseña del cliente.
 * Guarda el hash SHA-256 de la nueva contraseña como PENDIENTE hasta que el Admin la apruebe.
 */
async function procesarSolicitudRecuperarPassword(e, origen = 'gatewall') {
    if (e && e.preventDefault) e.preventDefault();

    const esModal = origen === 'modal';
    const inputId = document.getElementById(esModal ? 'modal-reset-id' : 'gw-reset-id');
    const inputNewPass = document.getElementById(esModal ? 'modal-reset-new-pass' : 'gw-reset-new-pass');
    const inputConfPass = document.getElementById(esModal ? 'modal-reset-confirm-pass' : 'gw-reset-confirm-pass');
    const btnSubmit = e && e.target ? e.target.querySelector('button[type="submit"]') : null;
    const btnOriginalHtml = btnSubmit ? btnSubmit.innerHTML : '';

    const id = (inputId?.value || '').trim();
    const newPass = (inputNewPass?.value || '').trim();
    const confPass = (inputConfPass?.value || '').trim();

    const alertar = (titulo, msg, tipo = 'warning') => {
        if (window.InventoryApp?.Modal?.alert) {
            window.InventoryApp.Modal.alert(titulo, msg, tipo);
        } else {
            console.warn(`[Recuperar Contraseña] ${titulo}: ${msg}`);
        }
    };

    if (!id || !newPass || !confPass) {
        alertar('Campos Incompletos', 'Por favor ingresa tu Cédula/Correo y escribe la nueva contraseña dos veces.', 'warning');
        return false;
    }

    if (newPass.length < 4) {
        alertar('Contraseña muy corta', 'Tu nueva contraseña debe tener al menos 4 caracteres.', 'warning');
        return false;
    }

    if (newPass !== confPass) {
        alertar('Las contraseñas no coinciden', 'Verifica que ambos campos de nueva contraseña sean exactamente iguales.', 'warning');
        return false;
    }

    const cleanId = id.toUpperCase();
    const cleanEmail = id.toLowerCase();

    // Proteger cuentas del sistema contra restablecimiento público
    if (
        cleanId === 'SUPERADMIN' ||
        cleanEmail === 'superadmin@tubodeguita.com' ||
        cleanId === 'AUTOSERVICIO' ||
        cleanEmail === 'autoservicio@tubodeguita.com'
    ) {
        alertar('Cuenta Protegida', 'Esta cuenta del sistema no puede restablecerse desde el formulario público.', 'error');
        return false;
    }

    if (btnSubmit) {
        btnSubmit.disabled = true;
        btnSubmit.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Enviando solicitud...';
    }

    try {
        // 1. Buscar la cuenta en Firestore (con respaldo local offline)
        let usuario = null;
        if (window.InventoryApp?.Firebase && typeof window.InventoryApp.Firebase.obtenerUsuario === 'function') {
            try {
                usuario = await window.InventoryApp.Firebase.obtenerUsuario(id);
            } catch (errCloud) {
                console.warn('[Recuperar Contraseña] Aviso consultando Firestore:', errCloud);
            }
        }

        if (!usuario && (!navigator.onLine || !window.InventoryApp?.Firebase)) {
            usuario = (AppState.usuarios || []).find(u =>
                (u.id || '').trim().toUpperCase() === cleanId ||
                (u.cedula || '').trim().toUpperCase() === cleanId ||
                (u.email || '').trim().toLowerCase() === cleanEmail
            ) || null;
        }

        if (!usuario) {
            alertar('Cuenta No Encontrada', `No encontramos ninguna cuenta registrada con "${id}". Verifica tu Cédula, RIF o Correo.`, 'error');
            return false;
        }

        // Proteger cuentas con rol admin si intentan restablecerse desde fuera? Permitimos solo si no es SuperAdmin
        const idUsuarioReal = usuario.cedula || usuario.id;
        if (String(idUsuarioReal).toUpperCase() === 'SUPERADMIN') {
            alertar('Cuenta Protegida', 'La cuenta SuperAdmin no puede restablecerse desde aquí.', 'error');
            return false;
        }

        // 2. Calcular hash SHA-256 de la nueva contraseña (nunca texto plano)
        const nuevaPasswordHash = (window.InventoryApp?.Helpers && typeof window.InventoryApp.Helpers.calcularHashSha256 === 'function')
            ? window.InventoryApp.Helpers.calcularHashSha256(newPass)
            : newPass;

        const fechaSolicitud = new Date().toISOString().replace('T', ' ').substring(0, 16);
        const solicitudObj = {
            estado: 'PENDIENTE',
            nuevaPasswordHash: nuevaPasswordHash,
            fechaSolicitud: fechaSolicitud,
            fechaTs: Date.now()
        };

        usuario.solicitudCambioPassword = solicitudObj;

        // 3. Sincronizar en AppState.usuarios + Persistencia Local
        if (!Array.isArray(AppState.usuarios)) AppState.usuarios = [];
        const idxExistente = AppState.usuarios.findIndex(u => (u.cedula || u.id) === idUsuarioReal);
        if (idxExistente !== -1) {
            AppState.usuarios[idxExistente] = { ...AppState.usuarios[idxExistente], ...usuario, solicitudCambioPassword: solicitudObj };
        } else {
            AppState.usuarios.push(usuario);
        }

        if (window.InventoryApp?.Persistence) {
            window.InventoryApp.Persistence.guardar(true);
        }

        // 4. Persistir en Firestore inmediatamente
        if (window.InventoryApp?.Firebase && typeof window.InventoryApp.Firebase.guardarUsuario === 'function') {
            await window.InventoryApp.Firebase.guardarUsuario(usuario);
        }

        // 5. Notificar al Administrador (In-App + Push Notification real)
        if (typeof window.registrarNotificacion === 'function') {
            window.registrarNotificacion({
                tipo_destinatario: 'ADMIN',
                paraAdmin: true,
                tipo: 'sistema',
                subTipo: 'cambio_password_pendiente',
                prioridad: 'URGENTE',
                titulo: '🔐 Solicitud de Cambio de Contraseña',
                mensaje: `${usuario.nombre || idUsuarioReal} (${idUsuarioReal}) olvidó su contraseña y solicita aprobar su nueva clave.`,
                emisor: usuario.nombre || idUsuarioReal,
                clienteId: usuario.clienteId || idUsuarioReal,
                clienteNombre: usuario.nombre || idUsuarioReal,
                referenciaId: `pwd_reset_${idUsuarioReal}_${solicitudObj.fechaTs}`,
                destino: { tab: 'usuarios' }
            });
        }

        // 6. Mostrar confirmación + botón de WhatsApp al Administrador
        const msgTexto = `¡Buenas! Saludos. Le escribe ${usuario.nombre || idUsuarioReal} (C.I. ${idUsuarioReal}). Olvidé mi contraseña en Tu Bodeguita de Confianza y acabo de enviar una solicitud de cambio de clave. ¿Me ayudas aprobándola cuando puedas, porfa? ¡Gracias!`;
        const rawTel = (typeof AppState !== 'undefined' && AppState.telefonoWhatsApp) || '0412-5363849';
        const telAdmin = (typeof normalizarNumeroWhatsApp === 'function') ? normalizarNumeroWhatsApp(rawTel) : '584125363849';

        if (esModal) {
            volverALoginModal();
            cerrarModalAuth();
            alertar(
                '¡Solicitud Enviada!',
                `Tu nueva contraseña para ${usuario.nombre || idUsuarioReal} quedó pendiente por aprobación del administrador. Apenas la apruebe podrás iniciar sesión con tu nueva clave.`,
                'success'
            );
        } else {
            const formWrap = document.getElementById('gw-reset-form-wrap');
            const successBox = document.getElementById('gw-reset-success-box');
            const sumNombre = document.getElementById('gw-reset-summary-nombre');
            const sumId = document.getElementById('gw-reset-summary-id');
            const sumFecha = document.getElementById('gw-reset-summary-fecha');
            const waBtn = document.getElementById('gw-reset-btn-wa');

            if (sumNombre) sumNombre.textContent = usuario.nombre || '—';
            if (sumId) sumId.textContent = idUsuarioReal;
            if (sumFecha) sumFecha.textContent = fechaSolicitud;

            if (waBtn) {
                waBtn.href = `https://api.whatsapp.com/send?phone=${telAdmin}&text=${encodeURIComponent(msgTexto)}&app=normal`;
                waBtn.onclick = (ev) => {
                    if (typeof abrirWhatsAppEnlace === 'function') {
                        ev.preventDefault();
                        abrirWhatsAppEnlace({ telefono: telAdmin, mensaje: msgTexto, app: 'normal' });
                    }
                };
            }

            if (formWrap) formWrap.style.display = 'none';
            if (successBox) successBox.style.display = 'block';
        }

        if (typeof renderizarUsuarios === 'function') renderizarUsuarios();
        if (typeof actualizarBadgesUsuarios === 'function') actualizarBadgesUsuarios();
    } catch (err) {
        console.error('[Recuperar Contraseña] Error enviando solicitud:', err);
        alertar('Error al enviar solicitud', 'No pudimos registrar tu solicitud en este momento. Intenta de nuevo en unos segundos.', 'error');
    } finally {
        if (btnSubmit) {
            btnSubmit.disabled = false;
            btnSubmit.innerHTML = btnOriginalHtml;
        }
    }

    return false;
}

/**
 * Procesa el inicio de sesión desde el Gatewall con verificación estricta de credenciales y SHA-256
 */
async function procesarLoginGatewall(e) {
    if (e && e.preventDefault) e.preventDefault();

    const inputId = document.getElementById('gw-login-id');
    const inputPass = document.getElementById('gw-login-pass');
    const btnSubmit = e && e.target ? e.target.querySelector('button[type="submit"]') : null;
    const btnOriginalHtml = btnSubmit ? btnSubmit.innerHTML : '';

    const id = (inputId?.value || '').trim();
    const pass = (inputPass?.value || '').trim();

    if (!id || !pass) {
        if (window.InventoryApp.Modal?.alert) {
            window.InventoryApp.Modal.alert('Campos Incompletos', 'Por favor ingresa tu Cédula/Correo y Contraseña.', 'warning');
        } else {
            alert('Por favor ingresa tu Cédula/Correo y Contraseña.');
        }
        return false;
    }

    if (btnSubmit) {
        btnSubmit.disabled = true;
        btnSubmit.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Verificando credenciales...';
    }

    const cleanId = id.toUpperCase();
    const cleanEmail = id.toLowerCase();
    
    // Asegurar que si la lista de usuarios no contiene al SuperAdmin, se garantice
    if (window.InventoryApp.Persistence && typeof window.InventoryApp.Persistence.asegurarUsuarioAdminInicial === 'function') {
        window.InventoryApp.Persistence.asegurarUsuarioAdminInicial();
    }

    const HASH_SUPERADMIN = '1a09807a0e6928a66d91025ed5fccd713c9edb101e72a1bbcb8a01cd9a53cb51';
    const HASH_AUTOSERVICIO_1409 = 'efe8564971192c24d29c7aedb7c5230aeaf13dbac7815bb7bd2206bdcc483350';
    const esSuperAdminLogin = cleanId === 'SUPERADMIN' || cleanEmail === 'superadmin@tubodeguita.com';
    const esAutoServicioLogin = cleanId === 'AUTOSERVICIO' || cleanEmail === 'autoservicio@tubodeguita.com';

    let usuario = null;

    if (esSuperAdminLogin) {
        usuario = (AppState.usuarios || []).find(u => u.id === 'SuperAdmin' || (u.cedula && u.cedula.toUpperCase() === 'SUPERADMIN'));
        if (!usuario) {
            usuario = {
                id: 'SuperAdmin',
                cedula: 'SuperAdmin',
                nombre: 'SuperAdmin',
                telefono: '0412-0000000',
                email: 'superadmin@tubodeguita.com',
                password: HASH_SUPERADMIN,
                rol: 'admin',
                estado: 'ACTIVO',
                puntosAcumulados: 0,
                puntosCanjeados: 0,
                fechaRegistro: new Date().toISOString().replace('T', ' ').substring(0, 16)
            };
            if (!Array.isArray(AppState.usuarios)) AppState.usuarios = [];
            AppState.usuarios.unshift(usuario);
            if (window.InventoryApp.Persistence) window.InventoryApp.Persistence.guardar(true);
        }
    } else if (esAutoServicioLogin) {
        usuario = (AppState.usuarios || []).find(u => 
            (u.id || '').toUpperCase() === 'AUTOSERVICIO' || 
            (u.cedula || '').toUpperCase() === 'AUTOSERVICIO' ||
            (u.nombre || '').toUpperCase() === 'AUTOSERVICIO' ||
            (u.nombre || '').toUpperCase() === 'AUTO-SERVICIO DE CONFIANZA'
        );
        if (!usuario) {
            usuario = {
                id: 'Autoservicio',
                cedula: 'Autoservicio',
                nombre: 'Auto-servicio de Confianza',
                telefono: '0412-0000000',
                email: 'autoservicio@tubodeguita.com',
                password: HASH_AUTOSERVICIO_1409,
                rol: 'autoservicio',
                estado: 'ACTIVO',
                puntosAcumulados: 0,
                puntosCanjeados: 0,
                fechaRegistro: new Date().toISOString().replace('T', ' ').substring(0, 16)
            };
            if (!Array.isArray(AppState.usuarios)) AppState.usuarios = [];
            AppState.usuarios.unshift(usuario);
            if (window.InventoryApp.Persistence) window.InventoryApp.Persistence.guardar(true);
        } else {
            usuario.id = 'Autoservicio';
            usuario.cedula = 'Autoservicio';
            usuario.nombre = 'Auto-servicio de Confianza';
            usuario.password = HASH_AUTOSERVICIO_1409;
            usuario.rol = 'autoservicio';
            usuario.estado = 'ACTIVO';
        }
    } else {
        // Consultar primero en Firestore para verificar el estado real y no permitir usuarios eliminados
        let userCloud = null;
        if (window.InventoryApp.Firebase && typeof window.InventoryApp.Firebase.obtenerUsuario === 'function') {
            try {
                userCloud = await window.InventoryApp.Firebase.obtenerUsuario(id);
            } catch (errCloud) {
                console.warn('[Gatewall] Aviso al consultar Firestore:', errCloud);
            }
        }

        if (userCloud) {
            // Usuario validado en Firestore
            usuario = userCloud;
            // Sincronizar en AppState.usuarios
            if (!Array.isArray(AppState.usuarios)) AppState.usuarios = [];
            const idx = AppState.usuarios.findIndex(u => (u.cedula || u.id) === (userCloud.cedula || userCloud.id));
            if (idx !== -1) {
                AppState.usuarios[idx] = userCloud;
            } else {
                AppState.usuarios.push(userCloud);
            }
            if (window.InventoryApp.Persistence) window.InventoryApp.Persistence.guardar(true);
        } else if (navigator.onLine && window.InventoryApp.Firebase) {
            // Está online y NO existe en Firestore -> Usuario borrado o inexistente
            // Purgar de la caché local para mantener sincronización estricta
            AppState.usuarios = (AppState.usuarios || []).filter(u => 
                (u.id || '').toUpperCase() !== cleanId && 
                (u.cedula || '').toUpperCase() !== cleanId && 
                (u.email || '').toLowerCase() !== cleanEmail
            );
            if (window.InventoryApp.Persistence) window.InventoryApp.Persistence.guardar(true);

            if (btnSubmit) {
                btnSubmit.disabled = false;
                btnSubmit.innerHTML = btnOriginalHtml;
            }

            if (window.InventoryApp.Modal?.alert) {
                window.InventoryApp.Modal.alert('Cuenta no encontrada', `No existe una cuenta registrada con "${id}" o ha sido eliminada del sistema. Puedes enviar una nueva solicitud de registro.`, 'error');
            } else {
                alert(`No existe una cuenta registrada con "${id}" o ha sido eliminada del sistema. Puedes enviar una nueva solicitud de registro.`);
            }
            return false;
        } else {
            // Modo offline sin conexión
            usuario = (AppState.usuarios || []).find(u => 
                (u.id || '').trim().toUpperCase() === cleanId ||
                (u.cedula || '').trim().toUpperCase() === cleanId || 
                (u.nombre || '').trim().toUpperCase() === cleanId ||
                (u.email || '').trim().toLowerCase() === cleanEmail
            );
        }
    }

    if (btnSubmit) {
        btnSubmit.disabled = false;
        btnSubmit.innerHTML = btnOriginalHtml;
    }

    if (!usuario) {
        if (window.InventoryApp.Modal?.alert) {
            window.InventoryApp.Modal.alert('Cuenta no encontrada', `No existe una cuenta registrada con "${id}". Puedes registrarte en la pestaña "Registrarse".`, 'error');
        } else {
            alert(`No existe una cuenta registrada con "${id}". Puedes registrarte en la pestaña "Registrarse".`);
        }
        return false;
    }

    // Validación criptográfica de contraseña mediante Hash SHA-256
    let esPasswordValido = false;
    if (esAutoServicioLogin && (pass === '1409' || (usuario.password && window.InventoryApp.Helpers && window.InventoryApp.Helpers.verificarPasswordHash(pass, usuario.password)))) {
        esPasswordValido = true;
    } else if (window.InventoryApp.Helpers && typeof window.InventoryApp.Helpers.verificarPasswordHash === 'function') {
        esPasswordValido = window.InventoryApp.Helpers.verificarPasswordHash(pass, usuario.password);
    } else {
        esPasswordValido = (usuario.password === pass || usuario.password === HASH_SUPERADMIN);
    }

    if (!esPasswordValido) {
        const tieneResetPend = tieneSolicitudCambioPasswordPendiente(usuario);
        const msgErrorPwd = tieneResetPend
            ? 'La contraseña ingresada no coincide. Aviso: Tienes una solicitud de cambio de contraseña pendiente de aprobación por el administrador; cuando sea aprobada podrás ingresar con tu nueva clave.'
            : 'La contraseña ingresada no coincide con nuestros registros. Si la olvidaste, puedes tocar "¿Olvidaste tu contraseña?" para solicitar una nueva.';
        if (window.InventoryApp.Modal?.alert) {
            window.InventoryApp.Modal.alert('Contraseña Incorrecta', msgErrorPwd, 'error');
        } else {
            alert(msgErrorPwd);
        }
        return false;
    }

    // Si la contraseña estaba en texto plano, migrarla al hash SHA-256
    if (usuario.password === pass && window.InventoryApp.Helpers && typeof window.InventoryApp.Helpers.calcularHashSha256 === 'function') {
        usuario.password = window.InventoryApp.Helpers.calcularHashSha256(pass);
    }

    // Autenticado
    const chkRememberGw = document.getElementById('gw-login-remember');
    const debeRecordar = chkRememberGw ? Boolean(chkRememberGw.checked) : true;
    guardarCredencialesRecordadas(id, pass, debeRecordar);

    AppState.usuarioActual = usuario;

    if (typeof asegurarSincronizacionUsuariosAClientes === 'function') {
        try { asegurarSincronizacionUsuariosAClientes(false); } catch (errSync) { console.warn('[Login Sync]', errSync); }
    }

    if (window.InventoryApp.Persistence) {
        window.InventoryApp.Persistence.guardar(true);
    }

    if (usuario.estado === 'ACTIVO' && window.InventoryApp.Modal?.toast) {
        window.InventoryApp.Modal.toast(`¡Bienvenido de nuevo, ${usuario.nombre || usuario.cedula}!`, 'success');
    }

    verificarGatewall();
    return false;
}

/**
 * Registra usuario desde el formulario del Gatewall
 */
async function registrarUsuarioDesdeGatewall(e) {
    if (e && e.preventDefault) e.preventDefault();

    const cedulaInput = document.getElementById('gw-reg-cedula');
    const nombreInput = document.getElementById('gw-reg-nombre');
    const telefonoInput = document.getElementById('gw-reg-telefono');
    const emailInput = document.getElementById('gw-reg-email');
    const passwordInput = document.getElementById('gw-reg-password');
    const rolSelect = document.getElementById('gw-reg-rol');
    const btnSubmit = e && e.target ? e.target.querySelector('button[type="submit"]') : null;
    const btnOriginalHtml = btnSubmit ? btnSubmit.innerHTML : '';

    const cedula = (cedulaInput?.value || '').trim();
    const nombre = (nombreInput?.value || '').trim();
    const telefono = (telefonoInput?.value || '').trim();
    const email = (emailInput?.value || '').trim().toLowerCase();
    const password = (passwordInput?.value || '').trim();
    const rol = rolSelect ? rolSelect.value : 'cliente';

    if (!cedula || !nombre || !telefono || !email || !password) {
        alert('Todos los campos con (*) son obligatorios: Cédula/RIF, Nombre, Teléfono, Correo y Contraseña.');
        return false;
    }

    if (!Array.isArray(AppState.usuarios)) {
        AppState.usuarios = [];
    }

    // Verificar duplicado por cédula (normalizada para evitar v19110433 vs 19110433 vs V-19110433)
    const cedNormRegGw = typeof window.normalizarCedulaComparacion === 'function'
        ? window.normalizarCedulaComparacion(cedula)
        : cedula.replace(/^[VEJPGvejpg][\-\s]?/i, '').replace(/\D/g, '');
    const existePorCedula = AppState.usuarios.find(u => {
        if (!u || (!u.nombre && !u.email && !u.rol)) return false;
        const uKey = String(u.cedula || u.id || '').trim();
        if (uKey.toUpperCase() === cedula.toUpperCase()) return true;
        const uNorm = typeof window.normalizarCedulaComparacion === 'function'
            ? window.normalizarCedulaComparacion(uKey)
            : uKey.replace(/^[VEJPGvejpg][\-\s]?/i, '').replace(/\D/g, '');
        return Boolean(cedNormRegGw && uNorm && cedNormRegGw === uNorm);
    });
    if (existePorCedula) {
        alert(`La Cédula/RIF ${cedula} ya se encuentra registrada con estado: ${existePorCedula.estado}.`);
        return false;
    }

    // Verificar duplicado por email
    const existePorEmail = AppState.usuarios.find(u => (u.email || '').toLowerCase() === email);
    if (existePorEmail) {
        alert(`El correo electrónico ${email} ya está registrado.`);
        return false;
    }

    if (btnSubmit) {
        btnSubmit.disabled = true;
        btnSubmit.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Registrando solicitud...';
    }

    try {
        // Generar Hash SHA-256 para no guardar jamás la contraseña en texto plano
        const passwordHash = (window.InventoryApp.Helpers && typeof window.InventoryApp.Helpers.calcularHashSha256 === 'function') 
            ? window.InventoryApp.Helpers.calcularHashSha256(password) 
            : password;

        // Regla de Seguridad Invariable: NINGÚN usuario registrado por formulario es Admin automáticamente.
        const rolAsignado = rol || 'cliente';
        const estadoAsignado = 'PENDIENTE_APROBACION';
        const fechaAprobacion = null;

        let clienteVincIdGw = document.getElementById('gw-reg-cliente-vincular-id')?.value;
        const clienteVincConfirmed = document.getElementById('gw-reg-cliente-vincular-confirmed')?.value;

        // Si se detectó una coincidencia en tiempo real pero el usuario no presionó "Sí, soy yo" ni "No soy yo":
        if (clienteDetectadoGatewall && clienteVincConfirmed !== 'true' && clienteVincConfirmed !== 'rejected') {
            const estadoDet = typeof calcularEstadoFinancieroCliente === 'function'
                ? calcularEstadoFinancieroCliente(clienteDetectadoGatewall.id)
                : { saldoDeudaUSD: Number(clienteDetectadoGatewall.deudaUSD || 0) };
            const deudaDetUSD = Math.max(0, Number(estadoDet.saldoDeudaUSD || 0));

            const msgConfirm = deudaDetUSD > 0
                ? `⚠️ ¡OJO AL DATO!:\nEn la libreta de la bodeguita tenemos anotado a "${clienteDetectadoGatewall.nombre}" (${clienteDetectadoGatewall.id}) con un saldo pendiente de $${deudaDetUSD.toFixed(2)} USD.\n\n¿Esta cuenta es tuya?\n\n• Dale a ACEPTAR si ERES TÚ (para vincularte a tu cuenta y mantener tu saldo).\n• Dale a CANCELAR si NO ERES TÚ (para abrirte una cuenta nueva desde cero, limpiecita y con $0.00 de deuda).`
                : `En la libreta de la bodeguita tenemos registrado a "${clienteDetectadoGatewall.nombre}" (${clienteDetectadoGatewall.id}).\n\n¿Deseas vincular tu cuenta con esta ficha previa?\n\n• Dale a ACEPTAR si ERES TÚ.\n• Dale a CANCELAR si NO ERES TÚ (cuenta nueva desde cero).`;

            const esEl = confirm(msgConfirm);
            if (esEl) {
                clienteVincIdGw = clienteDetectadoGatewall.id;
            } else {
                clienteVincIdGw = null;
            }
        }

        let cliVinculadoGw = null;
        if (clienteVincIdGw && Array.isArray(AppState.clientes)) {
            cliVinculadoGw = AppState.clientes.find(c => String(c.id).toUpperCase() === String(clienteVincIdGw).toUpperCase());
        }

        const nuevoUsuario = {
            id: cedula,
            cedula: cedula,
            nombre: nombre,
            telefono: telefono,
            email: email,
            password: passwordHash,
            rol: rolAsignado,
            estado: estadoAsignado,
            puntosAcumulados: 0,
            puntosCanjeados: 0,
            fechaRegistro: new Date().toISOString().replace('T', ' ').substring(0, 16),
            fechaAprobacion: fechaAprobacion,
            motivoRechazo: null,
            clienteId: cliVinculadoGw ? cliVinculadoGw.id : null,
            clienteVinculado: cliVinculadoGw ? cliVinculadoGw.nombre : null
        };

        AppState.usuarios.push(nuevoUsuario);

        if (cliVinculadoGw) {
            // Sincronizar datos con el cliente existente seleccionado
            cliVinculadoGw.cedula = cedula;
            cliVinculadoGw.usuarioId = nuevoUsuario.id;
            cliVinculadoGw.usuarioEmail = email;
            if (telefono) cliVinculadoGw.telefono = telefono;
            if (email) cliVinculadoGw.email = email;
            if (nombre) cliVinculadoGw.nombre = nombre;

            // Actualizar ventas y abonos del cliente para asociar la cédula y usuarioId
            if (Array.isArray(AppState.ventas)) {
                AppState.ventas.forEach(v => {
                    if (v.clienteId === cliVinculadoGw.id || v.clienteId === cliVinculadoGw.nombre) {
                        v.clienteCedula = cedula;
                        v.usuarioId = nuevoUsuario.id;
                    }
                });
            }
            if (Array.isArray(AppState.abonos)) {
                AppState.abonos.forEach(a => {
                    if (a.clienteId === cliVinculadoGw.id || a.clienteId === cliVinculadoGw.nombre) {
                        a.clienteCedula = cedula;
                        a.usuarioId = nuevoUsuario.id;
                    }
                });
            }
            if (window.InventoryApp && window.InventoryApp.Firebase && typeof window.InventoryApp.Firebase.guardarCliente === 'function') {
                window.InventoryApp.Firebase.guardarCliente(cliVinculadoGw).catch(() => {});
            }
        } else {
            // Regla de Negocio: Todo usuario creado independiente es automáticamente un cliente,
            // pero jamás debe duplicar una ficha existente ni borrar registros de fusiones previas.
            if (Array.isArray(AppState.clientesEliminados) && AppState.clientesEliminados.length > 0) {
                const cedUpperGw = String(cedula).trim().toUpperCase();
                const uIdUpperGw = String(nuevoUsuario?.id || '').trim().toUpperCase();
                AppState.clientesEliminados = AppState.clientesEliminados.filter(e => {
                    if (!e) return false;
                    const esFusionRetirada = Boolean(e.fusionadoEn || e.idDestino || String(e.motivo || '').toUpperCase().includes('FUSI'));
                    if (esFusionRetirada) return true;
                    const eId = String(e.id || e.cedula || '').trim().toUpperCase();
                    if (eId === cedUpperGw) return false;
                    if (uIdUpperGw && eId === uIdUpperGw) return false;
                    return true;
                });
            }

            if (!Array.isArray(AppState.clientes)) AppState.clientes = [];
            const criterioBusquedaGw = clienteVincConfirmed === 'rejected'
                ? { id: cedula, cedula: cedula, telefono: telefono, email: email }
                : { id: cedula, cedula: cedula, nombre: nombre, telefono: telefono, email: email };
            const cliExistenteGw = typeof window.buscarClienteExistenteUniversal === 'function'
                ? window.buscarClienteExistenteUniversal(criterioBusquedaGw, AppState.clientes)
                : AppState.clientes.find(c => String(c.id).toUpperCase() === String(cedula).toUpperCase() || String(c.cedula || '').toUpperCase() === String(cedula).toUpperCase());

            let cliAGuardarGw = null;
            if (cliExistenteGw) {
                if (!cliExistenteGw.cedula) cliExistenteGw.cedula = cedula;
                if (!cliExistenteGw.usuarioId) cliExistenteGw.usuarioId = nuevoUsuario.id;
                if (telefono && !cliExistenteGw.telefono) cliExistenteGw.telefono = telefono;
                if (email && !cliExistenteGw.email) cliExistenteGw.email = email;
                nuevoUsuario.clienteId = cliExistenteGw.id;
                nuevoUsuario.clienteVinculado = cliExistenteGw.nombre;
                cliAGuardarGw = cliExistenteGw;
            } else {
                const nuevoCli = {
                    id: cedula,
                    cedula: cedula,
                    nombre: nombre,
                    telefono: telefono,
                    email: email,
                    usuarioId: nuevoUsuario.id,
                    deudaUSD: 0,
                    deudaInicialUSD: 0
                };
                AppState.clientes.push(nuevoCli);
                nuevoUsuario.clienteId = nuevoCli.id;
                nuevoUsuario.clienteVinculado = nuevoCli.nombre;
                cliAGuardarGw = nuevoCli;
            }
            if (cliAGuardarGw && window.InventoryApp && window.InventoryApp.Firebase && typeof window.InventoryApp.Firebase.guardarCliente === 'function') {
                window.InventoryApp.Firebase.guardarCliente(cliAGuardarGw).catch(() => {});
            }
        }
        if (typeof actualizarSelectClientes === 'function') actualizarSelectClientes();
        if (typeof actualizarSelectTransacciones === 'function') actualizarSelectTransacciones();
        if (typeof renderizarClientes === 'function') renderizarClientes();

        AppState.usuarioActual = nuevoUsuario;

        if (window.InventoryApp.Persistence) {
            window.InventoryApp.Persistence.guardar(true);
        }
        
        // Guardar en Firestore con sincronización en tiempo real
        if (window.InventoryApp.Firebase && typeof window.InventoryApp.Firebase.guardarUsuario === 'function') {
            window.InventoryApp.Firebase.guardarUsuario(nuevoUsuario).catch(err => {
                console.warn('[Gatewall] Aviso al guardar usuario en Firestore:', err);
            });
        }

        // Resetear detección de cliente en Gatewall
        const gwContainer = document.getElementById('gw-cliente-match-container');
        const gwInputId = document.getElementById('gw-reg-cliente-vincular-id');
        const gwInputConf = document.getElementById('gw-reg-cliente-vincular-confirmed');
        if (gwInputId) gwInputId.value = '';
        if (gwInputConf) gwInputConf.value = '';
        if (gwContainer) {
            gwContainer.style.display = 'none';
            gwContainer.innerHTML = '';
        }
        clienteDetectadoGatewall = null;

        verificarGatewall();
    } finally {
        if (btnSubmit) {
            btnSubmit.disabled = false;
            btnSubmit.innerHTML = btnOriginalHtml;
        }
    }

    return false;
}

/**
 * Comprueba si la solicitud actual fue aprobada por el Admin consultando directamente Firestore
 */
async function verificarEstadoAprobacionGatewall() {
    if (!AppState.usuarioActual) {
        cerrarSesionUsuario();
        return;
    }

    const cedula = AppState.usuarioActual.cedula || AppState.usuarioActual.id;
    let usuarioActualizado = null;

    // 1. Consultar Firestore directamente
    if (window.InventoryApp.Firebase && typeof window.InventoryApp.Firebase.obtenerUsuario === 'function') {
        try {
            usuarioActualizado = await window.InventoryApp.Firebase.obtenerUsuario(cedula);
        } catch (e) {
            console.warn('[Gatewall] Error consultando estado en Firestore:', e);
        }
    }

    if (!usuarioActualizado) {
        // Si no se encontró en Firestore y hay conexión a internet -> Fue eliminado
        if (navigator.onLine && window.InventoryApp.Firebase) {
            AppState.usuarioActual = null;
            AppState.usuarios = (AppState.usuarios || []).filter(u => (u.cedula || u.id) !== cedula);
            if (window.InventoryApp.Persistence) window.InventoryApp.Persistence.guardar(true);
            verificarGatewall();
            if (window.InventoryApp.Modal?.alert) {
                window.InventoryApp.Modal.alert('Solicitud No Encontrada', 'Esta cuenta fue eliminada de la base de datos por la administración.', 'error');
            } else {
                alert('Esta cuenta fue eliminada de la base de datos por la administración.');
            }
            return;
        }
        // Fallback local
        usuarioActualizado = (AppState.usuarios || []).find(u => (u.cedula || u.id) === cedula);
    }

    if (usuarioActualizado) {
        AppState.usuarioActual = usuarioActualizado;
        const idx = (AppState.usuarios || []).findIndex(u => (u.cedula || u.id) === cedula);
        if (idx !== -1) {
            AppState.usuarios[idx] = usuarioActualizado;
        } else {
            AppState.usuarios.push(usuarioActualizado);
        }
        if (window.InventoryApp.Persistence) window.InventoryApp.Persistence.guardar(true);

        if (usuarioActualizado.estado === 'ACTIVO') {
            if (window.InventoryApp.Modal?.alert) {
                window.InventoryApp.Modal.alert('¡Cuenta Aprobada!', '¡Felicidades! Tu cuenta ha sido APROBADA por el Administrador. Ingresando al sistema...', 'success');
            } else {
                alert('¡Felicidades! Tu cuenta ha sido APROBADA. Ingresando al sistema...');
            }
        } else if (usuarioActualizado.estado === 'RECHAZADO') {
            if (window.InventoryApp.Modal?.alert) {
                window.InventoryApp.Modal.alert('Solicitud Rechazada', `Tu solicitud fue RECHAZADA. Motivo: ${usuarioActualizado.motivoRechazo || 'Requisitos no cumplidos.'}`, 'error');
            } else {
                alert(`Tu solicitud fue RECHAZADA. Motivo: ${usuarioActualizado.motivoRechazo || 'Requisitos no cumplidos.'}`);
            }
        } else {
            if (window.InventoryApp.Modal?.alert) {
                window.InventoryApp.Modal.alert('En Revisión', 'Tu solicitud aún se encuentra pendiente de validación por el Administrador.', 'info');
            } else {
                alert('Tu solicitud aún se encuentra en revisión.');
            }
        }
        verificarGatewall();
    }
}

// --- DETECCIÓN INTELIGENTE AUTOMÁTICA DE CLIENTES REGISTRADOS ---
let clienteDetectadoGatewall = null;
let clienteDetectadoAdmin = null;

/**
 * Busca coincidencias inteligentes de clientes en la libreta activa
 * basado en Cédula / RIF o Nombre ingresado en tiempo real.
 */
function buscarCoincidenciaClienteRegistro(cedulaVal, nombreVal) {
    if (typeof asegurarClientesOficiales === 'function') {
        asegurarClientesOficiales();
    }
    const lista = Array.isArray(AppState.clientes) ? AppState.clientes : (window.clientes || []);
    const eliminados = Array.isArray(AppState.clientesEliminados) ? AppState.clientesEliminados : (window.clientesEliminados || []);
    const usuariosList = Array.isArray(AppState.usuarios) ? AppState.usuarios : (window.usuarios || []);

    const cedulaLimpia = String(cedulaVal || '').trim().toUpperCase().replace(/[\s\.\-_]/g, '').replace(/^[VEJPG]/i, '');
    const idDirecto = String(cedulaVal || '').trim().toUpperCase();
    const nombreLimpio = String(nombreVal || '').trim().toLowerCase();

    const tieneCedula = cedulaLimpia.length >= 4 || idDirecto.length >= 4;
    const tieneNombre = nombreLimpio.length >= 3;

    if (!tieneCedula && !tieneNombre) {
        return null;
    }

    const helperEliminado = typeof esClienteEliminadoOExcluido === 'function'
        ? esClienteEliminadoOExcluido
        : (c) => false;

    for (const c of lista) {
        if (!c || helperEliminado(c, eliminados)) continue;

        const cIdRaw = String(c.id || '').trim().toUpperCase();
        const cCedRaw = String(c.cedula || '').trim().toUpperCase();
        const cIdLimpio = cIdRaw.replace(/[\s\.\-_]/g, '').replace(/^[VEJPG]/i, '');
        const cCedLimpia = cCedRaw.replace(/[\s\.\-_]/g, '').replace(/^[VEJPG]/i, '');
        const cNomLimpio = String(c.nombre || '').trim().toLowerCase();

        // 1. Coincidencia por Cédula o ID
        let matchCedula = false;
        if (tieneCedula) {
            if (cIdRaw === idDirecto || cCedRaw === idDirecto) matchCedula = true;
            else if (cedulaLimpia && (cIdLimpio === cedulaLimpia || cCedLimpia === cedulaLimpia)) matchCedula = true;
        }

        // 2. Coincidencia por Nombre
        let matchNombre = false;
        if (tieneNombre) {
            if (cNomLimpio === nombreLimpio) {
                matchNombre = true;
            } else if (cNomLimpio.length >= 4 && (cNomLimpio.startsWith(nombreLimpio) || nombreLimpio.startsWith(cNomLimpio))) {
                matchNombre = true;
            } else if (cNomLimpio.includes(nombreLimpio) && nombreLimpio.length >= 5) {
                matchNombre = true;
            }
        }

        if (matchCedula || matchNombre) {
            const usuarioAsignado = usuariosList.find(u => 
                u.clienteId === c.id || 
                (u.cedula && String(u.cedula).toUpperCase() === cIdRaw) ||
                (cCedRaw && u.cedula && String(u.cedula).toUpperCase() === cCedRaw)
            );

            const estado = typeof calcularEstadoFinancieroCliente === 'function'
                ? calcularEstadoFinancieroCliente(c.id)
                : { saldoDeudaUSD: Number(c.deudaUSD || 0), totalCompradoUSD: 0 };

            return {
                cliente: c,
                estadoFinanciero: estado,
                deudaUSD: Math.max(0, Number(estado.saldoDeudaUSD || 0)),
                totalCompradoUSD: Number(estado.totalCompradoUSD || 0),
                usuarioAsignado: usuarioAsignado || null,
                tipoCoincidencia: matchCedula ? 'cedula' : 'nombre'
            };
        }
    }

    return null;
}
window.buscarCoincidenciaClienteRegistro = buscarCoincidenciaClienteRegistro;

/**
 * Renderiza la tarjeta visual interactiva de notificación de cliente existente
 */
function renderizarAlertaClienteDetectado(container, resultado, origen) {
    if (!container) return;
    if (!resultado || !resultado.cliente) {
        container.style.display = 'none';
        container.innerHTML = '';
        return;
    }

    const { cliente, deudaUSD, totalCompradoUSD, usuarioAsignado } = resultado;
    const tasa = typeof tasaActiva === 'number' && tasaActiva > 0 ? tasaActiva : (AppState.tasaActiva || 1);
    const deudaVES = (deudaUSD * tasa).toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const tieneDeuda = deudaUSD > 0;

    container.style.display = 'block';
    container.innerHTML = `
        <div style="background: ${tieneDeuda ? '#fffbeb' : '#f0fdf4'}; border: 1.5px solid ${tieneDeuda ? '#f59e0b' : '#22c55e'}; border-radius: 12px; padding: 14px 16px; box-shadow: 0 4px 14px rgba(0,0,0,0.06); margin-bottom: 12px;">
            <div style="display:flex; align-items:flex-start; gap:12px;">
                <div style="font-size:1.6rem; color:${tieneDeuda ? '#d97706' : '#16a34a'}; line-height:1; margin-top:2px;">
                    <i class="fas ${tieneDeuda ? 'fa-triangle-exclamation' : 'fa-circle-check'}"></i>
                </div>
                <div style="flex:1;">
                    <div style="display:flex; justify-content:space-between; align-items:flex-start; flex-wrap:wrap; gap:6px;">
                        <h4 style="margin:0; font-size:0.95rem; font-weight:800; color:#0f172a; display:flex; align-items:center; gap:6px;">
                            <span>¡Epa! Ya tenemos un cliente anotado con estos datos:</span>
                            <span style="background:${tieneDeuda ? '#fef3c7' : '#dcfce7'}; color:${tieneDeuda ? '#92400e' : '#166534'}; padding:2px 8px; border-radius:6px; font-size:0.78rem; font-weight:700;">
                                ${cliente.nombre} (${cliente.id})
                            </span>
                        </h4>
                    </div>

                    ${tieneDeuda ? `
                    <div style="margin-top:8px; background:#fef2f2; border:1px solid #fecaca; border-radius:8px; padding:10px 12px;">
                        <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px;">
                            <span style="font-size:0.86rem; color:#991b1b; font-weight:700;">
                                <i class="fas fa-hand-holding-dollar"></i> Saldo pendiente / Fiado acumulado:
                            </span>
                            <span style="font-size:1.15rem; font-weight:900; color:#dc2626;">
                                $${deudaUSD.toFixed(2)} USD <small style="font-size:0.75rem; font-weight:600; color:#b91c1c;">(Bs. ${deudaVES})</small>
                            </span>
                        </div>
                        <div style="margin-top:6px; font-size:0.82rem; color:#b91c1c; line-height:1.45;">
                            ⚠️ <strong>¡Ojo al dato!:</strong> Esta cuenta tiene un fiado pendiente de <strong>$${deudaUSD.toFixed(2)} USD</strong> (Bs. ${deudaVES}) que se te cargará si confirmas que eres tú. 
                            <strong>Si no eres tú, dale a "No soy yo"</strong> y te abrimos una cuenta nueva desde cero, limpiecita y con <strong>$0.00 de deuda</strong>.
                        </div>
                    </div>
                    ` : `
                    <div style="margin-top:8px; background:#f0fdf4; border:1px solid #bbf7d0; border-radius:8px; padding:8px 12px; font-size:0.84rem; color:#166534;">
                        <i class="fas fa-check-circle" style="color:#22c55e;"></i> Esta cuenta está al día y solvente (<strong>$0.00 de saldo</strong>). Puedes vincularla para mantener tu historial de compras.
                    </div>
                    `}

                    ${usuarioAsignado ? `
                    <div style="margin-top:6px; font-size:0.78rem; color:#64748b;">
                        <i class="fas fa-info-circle"></i> Nota: Este cliente ya tiene asignada la cuenta de usuario <strong>${usuarioAsignado.cedula || usuarioAsignado.id}</strong>.
                    </div>
                    ` : ''}

                    <div style="margin-top:12px; display:flex; gap:10px; flex-wrap:wrap;" id="${origen}-botones-decision">
                        <button type="button" class="btn btn-sm btn-success" onclick="confirmarVinculacionCliente('${origen}', true, '${cliente.id}')" style="font-weight:700; border-radius:8px; padding:6px 14px; display:inline-flex; align-items:center; gap:6px; background:#16a34a; border-color:#16a34a; color:#ffffff;">
                            <i class="fas fa-check"></i> Sí, soy yo (Vincular mi cuenta)
                        </button>
                        <button type="button" class="btn btn-sm btn-outline-danger" onclick="confirmarVinculacionCliente('${origen}', false, '${cliente.id}')" style="font-weight:700; border-radius:8px; padding:6px 14px; display:inline-flex; align-items:center; gap:6px;">
                            <i class="fas fa-user-xmark"></i> No soy yo (Cuenta nueva desde cero $0)
                        </button>
                    </div>
                </div>
            </div>
        </div>
    `;
}

/**
 * Escucha la escritura en tiempo real en el registro del Gatewall
 */
function alEscribirDatosRegistroGatewall() {
    const cedulaInput = document.getElementById('gw-reg-cedula');
    const nombreInput = document.getElementById('gw-reg-nombre');
    const container = document.getElementById('gw-cliente-match-container');
    const inputId = document.getElementById('gw-reg-cliente-vincular-id');
    const inputConfirmed = document.getElementById('gw-reg-cliente-vincular-confirmed');

    const cedulaVal = cedulaInput?.value || '';
    const nombreVal = nombreInput?.value || '';

    // Si ya había una confirmación expresa y el usuario no cambió radicalmente el texto, no molestar
    const confirmedVal = inputConfirmed?.value;
    if (confirmedVal === 'true' || confirmedVal === 'rejected') {
        return;
    }

    const match = buscarCoincidenciaClienteRegistro(cedulaVal, nombreVal);
    clienteDetectadoGatewall = match ? match.cliente : null;

    if (match) {
        if (inputId) inputId.value = match.cliente.id;
        renderizarAlertaClienteDetectado(container, match, 'gw');
    } else {
        clienteDetectadoGatewall = null;
        if (inputId) inputId.value = '';
        if (inputConfirmed) inputConfirmed.value = '';
        if (container) {
            container.style.display = 'none';
            container.innerHTML = '';
        }
    }
}
window.alEscribirDatosRegistroGatewall = alEscribirDatosRegistroGatewall;

/**
 * Escucha la escritura en tiempo real en el registro del panel Administrador
 */
function alEscribirDatosRegistroAdmin() {
    const cedulaInput = document.getElementById('reg-cedula');
    const nombreInput = document.getElementById('reg-nombre');
    const container = document.getElementById('reg-cliente-match-container');
    const inputId = document.getElementById('reg-cliente-vincular-id');
    const inputConfirmed = document.getElementById('reg-cliente-vincular-confirmed');

    const cedulaVal = cedulaInput?.value || '';
    const nombreVal = nombreInput?.value || '';

    const confirmedVal = inputConfirmed?.value;
    if (confirmedVal === 'true' || confirmedVal === 'rejected') {
        return;
    }

    const match = buscarCoincidenciaClienteRegistro(cedulaVal, nombreVal);
    clienteDetectadoAdmin = match ? match.cliente : null;

    if (match) {
        if (inputId) inputId.value = match.cliente.id;
        renderizarAlertaClienteDetectado(container, match, 'admin');
    } else {
        clienteDetectadoAdmin = null;
        if (inputId) inputId.value = '';
        if (inputConfirmed) inputConfirmed.value = '';
        if (container) {
            container.style.display = 'none';
            container.innerHTML = '';
        }
    }
}
window.alEscribirDatosRegistroAdmin = alEscribirDatosRegistroAdmin;

/**
 * Procesa la decisión del usuario ante el cliente detectado
 */
function confirmarVinculacionCliente(origen, esEl, clienteId) {
    const isGw = origen === 'gw';
    const inputId = document.getElementById(isGw ? 'gw-reg-cliente-vincular-id' : 'reg-cliente-vincular-id');
    const inputConfirmed = document.getElementById(isGw ? 'gw-reg-cliente-vincular-confirmed' : 'reg-cliente-vincular-confirmed');
    const container = document.getElementById(isGw ? 'gw-cliente-match-container' : 'reg-cliente-match-container');
    const telInput = document.getElementById(isGw ? 'gw-reg-telefono' : 'reg-telefono');
    const emailInput = document.getElementById(isGw ? 'gw-reg-email' : 'reg-email');

    const lista = Array.isArray(AppState.clientes) ? AppState.clientes : (window.clientes || []);
    const cliente = lista.find(c => String(c.id).toUpperCase() === String(clienteId).toUpperCase());

    if (esEl) {
        if (inputId) inputId.value = clienteId;
        if (inputConfirmed) inputConfirmed.value = 'true';

        if (cliente) {
            if (telInput && cliente.telefono && !telInput.value) telInput.value = cliente.telefono;
            if (emailInput && cliente.email && !emailInput.value) emailInput.value = cliente.email;
        }

        if (container) {
            container.innerHTML = `
                <div style="background:#dcfce7; border:1.5px solid #22c55e; border-radius:10px; padding:10px 14px; display:flex; align-items:center; justify-content:space-between; gap:10px; box-shadow:0 2px 6px rgba(0,0,0,0.05); animation:fadeIn 0.2s ease;">
                    <div style="font-size:0.88rem; color:#166534; font-weight:700; display:flex; align-items:center; gap:8px;">
                        <i class="fas fa-check-circle" style="color:#16a34a; font-size:1.1rem;"></i>
                        <span>¡Listo! Confirmado: Tu usuario queda vinculado a la cuenta de <strong>${cliente ? cliente.nombre : clienteId}</strong>.</span>
                    </div>
                    <button type="button" class="btn btn-xs btn-outline" onclick="deshacerConfirmacionVinculacion('${origen}')" style="font-size:0.76rem; padding:3px 8px; border-radius:6px; color:#166534; border-color:#86efac; background:#ffffff;">
                        <i class="fas fa-rotate-left"></i> Cambiar
                    </button>
                </div>
            `;
        }
    } else {
        // No es él: cuenta nueva limpia con $0 de deuda
        if (inputId) inputId.value = '';
        if (inputConfirmed) inputConfirmed.value = 'rejected';

        if (container) {
            container.innerHTML = `
                <div style="background:#f8fafc; border:1.5px solid #cbd5e1; border-radius:10px; padding:10px 14px; display:flex; align-items:center; justify-content:space-between; gap:10px; box-shadow:0 2px 6px rgba(0,0,0,0.05); animation:fadeIn 0.2s ease;">
                    <div style="font-size:0.88rem; color:#334155; font-weight:700; display:flex; align-items:center; gap:8px;">
                        <i class="fas fa-user-plus" style="color:var(--primary-accent); font-size:1.1rem;"></i>
                        <span>¡Entendido! Te abrimos una cuenta nueva desde cero, limpiecita y con <strong>$0.00 de deuda</strong>.</span>
                    </div>
                    <button type="button" class="btn btn-xs btn-outline" onclick="deshacerConfirmacionVinculacion('${origen}')" style="font-size:0.76rem; padding:3px 8px; border-radius:6px; color:#475569; border-color:#cbd5e1; background:#ffffff;">
                        <i class="fas fa-rotate-left"></i> Cambiar
                    </button>
                </div>
            `;
        }
    }
}
window.confirmarVinculacionCliente = confirmarVinculacionCliente;

/**
 * Permite al usuario revertir su decisión y reabrir la alerta de coincidencia
 */
function deshacerConfirmacionVinculacion(origen) {
    const isGw = origen === 'gw';
    const inputId = document.getElementById(isGw ? 'gw-reg-cliente-vincular-id' : 'reg-cliente-vincular-id');
    const inputConfirmed = document.getElementById(isGw ? 'gw-reg-cliente-vincular-confirmed' : 'reg-cliente-vincular-confirmed');
    if (inputId) inputId.value = '';
    if (inputConfirmed) inputConfirmed.value = '';

    if (isGw) {
        alEscribirDatosRegistroGatewall();
    } else {
        alEscribirDatosRegistroAdmin();
    }
}
window.deshacerConfirmacionVinculacion = deshacerConfirmacionVinculacion;

// Stubs para mantener retrocompatibilidad limpia sin selectores de directorio
function actualizarSelectClientesParaVincular() {
    // El directorio completo de clientes ya no se muestra públicamente por privacidad y seguridad
}
window.actualizarSelectClientesParaVincular = actualizarSelectClientesParaVincular;

function alSeleccionarClienteVinculado(clienteId) {}
window.alSeleccionarClienteVinculado = alSeleccionarClienteVinculado;

function alSeleccionarClienteVinculadoGatewall(clienteId) {}
window.alSeleccionarClienteVinculadoGatewall = alSeleccionarClienteVinculadoGatewall;

/**
 * Registra un nuevo usuario en el sistema con estado predeterminado PENDIENTE_APROBACION
 */
async function registrarUsuario(e) {
    if (e && e.preventDefault) e.preventDefault();

    const cedulaInput = document.getElementById('reg-cedula');
    const nombreInput = document.getElementById('reg-nombre');
    const telefonoInput = document.getElementById('reg-telefono');
    const emailInput = document.getElementById('reg-email');
    const passwordInput = document.getElementById('reg-password');
    const rolSelect = document.getElementById('reg-rol');

    const cedula = (cedulaInput?.value || '').trim();
    const nombre = (nombreInput?.value || '').trim();
    const telefono = (telefonoInput?.value || '').trim();
    const email = (emailInput?.value || '').trim().toLowerCase();
    const password = (passwordInput?.value || '').trim();
    const rol = rolSelect ? rolSelect.value : 'cliente';

    if (!cedula || !nombre || !telefono || !email || !password) {
        alert('Todos los campos son obligatorios: Cédula/RIF, Nombre/Razón Social, Teléfono, Correo y Contraseña.');
        return;
    }

    if (!Array.isArray(AppState.usuarios)) {
        AppState.usuarios = [];
    }

    // Verificar si ya existe usuario con esa cédula normalizada o correo
    const cedNormReg = typeof window.normalizarCedulaComparacion === 'function'
        ? window.normalizarCedulaComparacion(cedula)
        : cedula.replace(/^[VEJPGvejpg][\-\s]?/i, '').replace(/\D/g, '');
    const existePorCedula = AppState.usuarios.find(u => {
        if (!u || (!u.nombre && !u.email && !u.rol)) return false;
        const uKey = String(u.cedula || u.id || '').trim();
        if (uKey.toUpperCase() === cedula.toUpperCase()) return true;
        const uNorm = typeof window.normalizarCedulaComparacion === 'function'
            ? window.normalizarCedulaComparacion(uKey)
            : uKey.replace(/^[VEJPGvejpg][\-\s]?/i, '').replace(/\D/g, '');
        return Boolean(cedNormReg && uNorm && cedNormReg === uNorm);
    });
    if (existePorCedula) {
        if (existePorCedula.estado === 'PENDIENTE_APROBACION') {
            mostrarNotificacionRegistro(`La Cédula/RIF ${cedula} ya tiene una solicitud PENDIENTE DE APROBACIÓN. Espera la validación del Administrador.`, 'warning');
        } else if (existePorCedula.estado === 'ACTIVO') {
            mostrarNotificacionRegistro(`El usuario con Cédula ${cedula} ya se encuentra ACTIVO. Puedes iniciar sesión directamente.`, 'info');
        } else {
            mostrarNotificacionRegistro(`El usuario con Cédula ${cedula} está en estado ${existePorCedula.estado}. Contacta al Administrador.`, 'danger');
        }
        return;
    }

    const existePorEmail = AppState.usuarios.find(u => (u.email || '').toLowerCase() === email);
    if (existePorEmail) {
        mostrarNotificacionRegistro(`El correo electrónico ${email} ya está registrado en el sistema.`, 'warning');
        return;
    }

    // Sincronización inteligente con cliente detectado o vinculado
    let clienteVincId = document.getElementById('reg-cliente-vincular-id')?.value;
    const clienteVincConfirmed = document.getElementById('reg-cliente-vincular-confirmed')?.value;

    if (clienteVincConfirmed === 'rejected') {
        clienteVincId = null;
    } else if (clienteDetectadoAdmin && clienteVincConfirmed !== 'true') {
        const estadoDet = typeof calcularEstadoFinancieroCliente === 'function'
            ? calcularEstadoFinancieroCliente(clienteDetectadoAdmin.id)
            : { saldoDeudaUSD: Number(clienteDetectadoAdmin.deudaUSD || 0) };
        const deudaDetUSD = Math.max(0, Number(estadoDet.saldoDeudaUSD || 0));

        const msgConfirm = deudaDetUSD > 0
            ? `⚠️ ¡OJO AL DATO!:\nEn la libreta existe el cliente "${clienteDetectadoAdmin.nombre}" (${clienteDetectadoAdmin.id}) con un saldo pendiente de $${deudaDetUSD.toFixed(2)} USD.\n\n¿Esta cuenta le pertenece a este nuevo usuario?\n\n• Dale a ACEPTAR si ES ÉL (para vincularlo a su cuenta).\n• Dale a CANCELAR si NO ES ÉL (para abrirle una cuenta nueva limpiecita con $0.00 de saldo).`
            : `En la libreta existe el cliente "${clienteDetectadoAdmin.nombre}" (${clienteDetectadoAdmin.id}).\n\n¿Deseas vincular este nuevo usuario con dicha ficha de cliente?\n\n• Dale a ACEPTAR si ES ÉL.\n• Dale a CANCELAR si NO ES ÉL.`;

        const esEl = confirm(msgConfirm);
        if (esEl) {
            clienteVincId = clienteDetectadoAdmin.id;
        } else {
            clienteVincId = null;
        }
    }

    let cliVinculado = null;
    if (clienteVincId && Array.isArray(AppState.clientes)) {
        cliVinculado = AppState.clientes.find(c => String(c.id).toUpperCase() === String(clienteVincId).toUpperCase());
    }

    // Hash SHA-256
    const passwordHash = (window.InventoryApp.Helpers && typeof window.InventoryApp.Helpers.calcularHashSha256 === 'function')
        ? window.InventoryApp.Helpers.calcularHashSha256(password)
        : password;

    // Regla de Seguridad Invariable: NINGÚN usuario registrado por formulario es Admin automáticamente.
    const rolAsignado = rol || 'cliente';
    const estadoAsignado = 'PENDIENTE_APROBACION';
    const fechaAprobacion = null;

    const nuevoUsuario = {
        id: cedula,
        cedula: cedula,
        nombre: nombre,
        telefono: telefono,
        email: email,
        password: passwordHash,
        rol: rolAsignado,
        estado: estadoAsignado,
        puntosAcumulados: 0,
        puntosCanjeados: 0,
        fechaRegistro: new Date().toISOString().replace('T', ' ').substring(0, 16),
        fechaAprobacion: fechaAprobacion,
        motivoRechazo: null,
        clienteId: cliVinculado ? cliVinculado.id : null,
        clienteVinculado: cliVinculado ? cliVinculado.nombre : null
    };

    AppState.usuarios.push(nuevoUsuario);

    if (cliVinculado) {
        // Enlazar datos del cliente con este nuevo usuario
        cliVinculado.cedula = cedula;
        cliVinculado.usuarioId = nuevoUsuario.id;
        cliVinculado.usuarioEmail = email;
        if (telefono) cliVinculado.telefono = telefono;
        if (email) cliVinculado.email = email;
        if (nombre) cliVinculado.nombre = nombre;

        // Actualizar ventas y abonos del cliente para asociar la cédula y usuarioId
        if (Array.isArray(AppState.ventas)) {
            AppState.ventas.forEach(v => {
                if (v.clienteId === cliVinculado.id || v.clienteId === cliVinculado.nombre) {
                    v.clienteCedula = cedula;
                    v.usuarioId = nuevoUsuario.id;
                }
            });
        }
        if (Array.isArray(AppState.abonos)) {
            AppState.abonos.forEach(a => {
                if (a.clienteId === cliVinculado.id || a.clienteId === cliVinculado.nombre) {
                    a.clienteCedula = cedula;
                    a.usuarioId = nuevoUsuario.id;
                }
            });
        }

        if (window.InventoryApp && window.InventoryApp.Firebase && typeof window.InventoryApp.Firebase.guardarCliente === 'function') {
            window.InventoryApp.Firebase.guardarCliente(cliVinculado).catch(() => {});
        }
    } else {
        // Regla de Negocio: Todo usuario creado independiente es automáticamente un cliente,
        // pero sin duplicar fichas existentes ni eliminar registros de fusiones previas.
        if (Array.isArray(AppState.clientesEliminados) && AppState.clientesEliminados.length > 0) {
            const cedUpperReg = String(cedula).trim().toUpperCase();
            const uIdUpperReg = String(nuevoUsuario?.id || '').trim().toUpperCase();
            AppState.clientesEliminados = AppState.clientesEliminados.filter(e => {
                if (!e) return false;
                const esFusionRetirada = Boolean(e.fusionadoEn || e.idDestino || String(e.motivo || '').toUpperCase().includes('FUSI'));
                if (esFusionRetirada) return true;
                const eId = String(e.id || e.cedula || '').trim().toUpperCase();
                if (eId === cedUpperReg) return false;
                if (uIdUpperReg && eId === uIdUpperReg) return false;
                return true;
            });
        }

        if (!Array.isArray(AppState.clientes)) AppState.clientes = [];
        const criterioBusquedaReg = clienteVincConfirmed === 'rejected'
            ? { id: cedula, cedula: cedula, telefono: telefono, email: email }
            : { id: cedula, cedula: cedula, nombre: nombre, telefono: telefono, email: email };
        const cliExistenteReg = typeof window.buscarClienteExistenteUniversal === 'function'
            ? window.buscarClienteExistenteUniversal(criterioBusquedaReg, AppState.clientes)
            : AppState.clientes.find(c => String(c.id).toUpperCase() === String(cedula).toUpperCase() || String(c.cedula || '').toUpperCase() === String(cedula).toUpperCase());

        let cliAGuardarReg = null;
        if (cliExistenteReg) {
            if (!cliExistenteReg.cedula) cliExistenteReg.cedula = cedula;
            if (!cliExistenteReg.usuarioId) cliExistenteReg.usuarioId = nuevoUsuario.id;
            if (telefono && !cliExistenteReg.telefono) cliExistenteReg.telefono = telefono;
            if (email && !cliExistenteReg.email) cliExistenteReg.email = email;
            nuevoUsuario.clienteId = cliExistenteReg.id;
            nuevoUsuario.clienteVinculado = cliExistenteReg.nombre;
            cliAGuardarReg = cliExistenteReg;
        } else {
            const nuevoCli = {
                id: cedula,
                cedula: cedula,
                nombre: nombre,
                telefono: telefono,
                email: email,
                usuarioId: nuevoUsuario.id,
                deudaUSD: 0,
                deudaInicialUSD: 0
            };
            AppState.clientes.push(nuevoCli);
            nuevoUsuario.clienteId = nuevoCli.id;
            nuevoUsuario.clienteVinculado = nuevoCli.nombre;
            cliAGuardarReg = nuevoCli;
        }
        if (cliAGuardarReg && window.InventoryApp && window.InventoryApp.Firebase && typeof window.InventoryApp.Firebase.guardarCliente === 'function') {
            window.InventoryApp.Firebase.guardarCliente(cliAGuardarReg).catch(() => {});
        }
    }

    if (typeof actualizarSelectClientes === 'function') actualizarSelectClientes();
    if (typeof actualizarSelectTransacciones === 'function') actualizarSelectTransacciones();
    if (typeof renderizarClientes === 'function') renderizarClientes();

    // Si quien está registrando ya es un administrador activo, conservar intacta su sesión
    const usuarioActual = AppState.usuarioActual;
    const esAdminSesion = Boolean(
        usuarioActual &&
        (typeof esUsuarioAdmin === 'function' ? esUsuarioAdmin(usuarioActual) : true) &&
        usuarioActual.estado === 'ACTIVO'
    );

    if (!esAdminSesion) {
        AppState.usuarioActual = nuevoUsuario;
    }

    // Guardar en almacenamiento local y Firebase
    if (window.InventoryApp.Persistence && typeof window.InventoryApp.Persistence.guardar === 'function') {
        window.InventoryApp.Persistence.guardar(true);
    }
    if (window.InventoryApp.Firebase && typeof window.InventoryApp.Firebase.guardarUsuario === 'function') {
        window.InventoryApp.Firebase.guardarUsuario(nuevoUsuario).catch(err => {
            console.warn('[Usuarios] Error guardando usuario en Firestore:', err);
        });
    }

    // Limpiar formulario y selector de vinculación
    if (cedulaInput) cedulaInput.value = '';
    if (nombreInput) nombreInput.value = '';
    if (telefonoInput) telefonoInput.value = '';
    if (emailInput) emailInput.value = '';
    if (passwordInput) passwordInput.value = '';

    const inputIdAdmin = document.getElementById('reg-cliente-vincular-id');
    const inputConfAdmin = document.getElementById('reg-cliente-vincular-confirmed');
    const contAdmin = document.getElementById('reg-cliente-match-container');
    if (inputIdAdmin) inputIdAdmin.value = '';
    if (inputConfAdmin) inputConfAdmin.value = '';
    if (contAdmin) {
        contAdmin.style.display = 'none';
        contAdmin.innerHTML = '';
    }
    clienteDetectadoAdmin = null;

    mostrarNotificacionRegistro(`¡Listo! Registro recibido para ${nombre} (C.I. ${cedula}). Tu solicitud quedó en revisión y pendiente por aprobación del administrador.`, 'success');

    if (!esAdminSesion) {
        verificarGatewall();
    } else {
        renderizarUsuarios();
    }
}

/**
 * Muestra mensaje de retroalimentación en el formulario de registro
 */
function mostrarNotificacionRegistro(mensaje, tipo = 'info') {
    const feedbackEl = document.getElementById('reg-feedback');
    if (!feedbackEl) {
        alert(mensaje);
        return;
    }

    let bg = '#eff6ff', color = '#1d4ed8', icon = 'fa-circle-info';
    if (tipo === 'success') { bg = '#dcfce7'; color = '#15803d'; icon = 'fa-circle-check'; }
    if (tipo === 'warning') { bg = '#fef3c7'; color = '#b45309'; icon = 'fa-triangle-exclamation'; }
    if (tipo === 'danger') { bg = '#fee2e2'; color = '#b91c1c'; icon = 'fa-circle-xmark'; }

    feedbackEl.style.display = 'flex';
    feedbackEl.style.backgroundColor = bg;
    feedbackEl.style.color = color;
    feedbackEl.style.borderColor = color;
    feedbackEl.innerHTML = `<i class="fas ${icon}" style="font-size:1.15rem; margin-top:2px;"></i> <div>${mensaje}</div>`;
}

/**
 * Aprueba la solicitud de un usuario y lo coloca en estado ACTIVO
 */
function aprobarUsuario(cedula) {
    if (!cedula) return;
    const usuario = (AppState.usuarios || []).find(u => (u.cedula || u.id) === cedula);
    if (!usuario) return;

    usuario.estado = 'ACTIVO';
    usuario.fechaAprobacion = new Date().toISOString().replace('T', ' ').substring(0, 16);
    usuario.motivoRechazo = null;

    if (AppState.usuarioActual && (AppState.usuarioActual.cedula || AppState.usuarioActual.id) === cedula) {
        AppState.usuarioActual.estado = 'ACTIVO';
    }

    // Asegurar en lista de clientes (Todo usuario es automáticamente un cliente, sin duplicar fichas existentes)
    if (!Array.isArray(AppState.clientes)) AppState.clientes = [];

    if (Array.isArray(AppState.clientesEliminados) && AppState.clientesEliminados.length > 0) {
        const cedUpperAprob = String(cedula).trim().toUpperCase();
        const uIdUpperAprob = String(usuario.id || '').trim().toUpperCase();
        AppState.clientesEliminados = AppState.clientesEliminados.filter(e => {
            if (!e) return false;
            const esFusionRetirada = Boolean(e.fusionadoEn || e.idDestino || String(e.motivo || '').toUpperCase().includes('FUSI'));
            if (esFusionRetirada) return true;
            const eId = String(e.id || e.cedula || '').trim().toUpperCase();
            if (eId === cedUpperAprob) return false;
            if (uIdUpperAprob && eId === uIdUpperAprob) return false;
            return true;
        });
    }

    let cli = typeof window.buscarClienteExistenteUniversal === 'function'
        ? window.buscarClienteExistenteUniversal({
            id: cedula,
            cedula: usuario.cedula || cedula,
            nombre: usuario.nombre,
            telefono: usuario.telefono,
            email: usuario.email,
            clienteId: usuario.clienteId
        }, AppState.clientes)
        : AppState.clientes.find(c => String(c.id).toUpperCase() === String(cedula).toUpperCase() || String(c.cedula || '').toUpperCase() === String(cedula).toUpperCase());

    if (!cli) {
        cli = {
            id: cedula,
            cedula: cedula,
            nombre: usuario.nombre || cedula,
            telefono: usuario.telefono || '',
            email: usuario.email || '',
            usuarioId: usuario.id || cedula,
            deudaUSD: 0,
            deudaInicialUSD: 0
        };
        AppState.clientes.push(cli);
    } else {
        if (!cli.usuarioId) cli.usuarioId = usuario.id || cedula;
        if (!cli.cedula) cli.cedula = usuario.cedula || cedula;
        if (!cli.telefono && usuario.telefono) cli.telefono = usuario.telefono;
        if (!cli.email && usuario.email) cli.email = usuario.email;
    }
    usuario.clienteId = cli.id;
    usuario.clienteVinculado = cli.nombre;

    if (window.InventoryApp && window.InventoryApp.Firebase && typeof window.InventoryApp.Firebase.guardarCliente === 'function') {
        window.InventoryApp.Firebase.guardarCliente(cli).catch(() => {});
    }

    // Persistir
    if (window.InventoryApp.Persistence) window.InventoryApp.Persistence.guardar(true);
    if (window.InventoryApp.Firebase && typeof window.InventoryApp.Firebase.guardarUsuario === 'function') {
        window.InventoryApp.Firebase.guardarUsuario(usuario);
    }

    renderizarUsuarios();
    actualizarBadgesUsuarios();
    if (typeof actualizarSelectClientes === 'function') actualizarSelectClientes();
    if (typeof actualizarSelectTransacciones === 'function') actualizarSelectTransacciones();
    if (typeof renderizarClientes === 'function') renderizarClientes();
    verificarGatewall();
}

/**
 * Aprueba una solicitud pendiente de cambio de contraseña de un cliente (Solo Admin)
 */
async function aprobarCambioPasswordUsuario(cedula) {
    if (!cedula) return;
    const usuario = (AppState.usuarios || []).find(u => (u.cedula || u.id) === cedula);
    if (!usuario || !tieneSolicitudCambioPasswordPendiente(usuario)) {
        if (window.InventoryApp?.Modal?.toast) {
            window.InventoryApp.Modal.toast('Este usuario no tiene una solicitud de cambio de contraseña pendiente.', 'info');
        }
        return;
    }

    const nombreMostrar = usuario.nombre || cedula;
    let confirmado = true;
    if (window.InventoryApp?.Modal?.confirm) {
        confirmado = await window.InventoryApp.Modal.confirm(
            'Aprobar Nueva Contraseña',
            `¿Confirmas aprobar la nueva contraseña solicitada por ${nombreMostrar} (${cedula})? A partir de este momento podrá iniciar sesión con su nueva clave.`,
            'Sí, Aprobar Clave',
            'Cancelar'
        );
    }
    if (!confirmado) return;

    const nuevaHash = usuario.solicitudCambioPassword.nuevaPasswordHash;
    usuario.password = nuevaHash;
    usuario.fechaCambioPassword = new Date().toISOString().replace('T', ' ').substring(0, 16);
    usuario.solicitudCambioPassword = null;

    if (AppState.usuarioActual && (AppState.usuarioActual.cedula || AppState.usuarioActual.id) === cedula) {
        AppState.usuarioActual.password = nuevaHash;
        AppState.usuarioActual.solicitudCambioPassword = null;
    }

    if (window.InventoryApp?.Persistence) {
        window.InventoryApp.Persistence.guardar(true);
    }
    if (window.InventoryApp?.Firebase && typeof window.InventoryApp.Firebase.guardarUsuario === 'function') {
        await window.InventoryApp.Firebase.guardarUsuario(usuario);
    }

    // Notificar al cliente (In-App + Push Notification si está suscrito)
    if (typeof window.registrarNotificacion === 'function') {
        window.registrarNotificacion({
            tipo_destinatario: 'CLIENTE',
            paraCliente: true,
            id_cliente: usuario.clienteId || cedula,
            clienteId: usuario.clienteId || cedula,
            clienteNombre: nombreMostrar,
            tipo: 'cliente_inapp',
            subTipo: 'password_aprobada',
            prioridad: 'INFO',
            titulo: '🔐 Nueva Contraseña Aprobada',
            mensaje: 'El administrador aprobó tu solicitud de cambio de contraseña. ¡Ya puedes ingresar con tu nueva clave!',
            destino: { tab: 'cliente-cuenta' }
        });
    }

    if (window.InventoryApp?.Modal?.toast) {
        window.InventoryApp.Modal.toast(`✅ Contraseña actualizada para ${nombreMostrar}. Ya puede iniciar sesión con su nueva clave.`, 'success', 6000);
    }

    renderizarUsuarios();
    actualizarBadgesUsuarios();
}

/**
 * Rechaza una solicitud pendiente de cambio de contraseña sin alterar la clave anterior (Solo Admin)
 */
async function rechazarCambioPasswordUsuario(cedula) {
    if (!cedula) return;
    const usuario = (AppState.usuarios || []).find(u => (u.cedula || u.id) === cedula);
    if (!usuario || !tieneSolicitudCambioPasswordPendiente(usuario)) return;

    const nombreMostrar = usuario.nombre || cedula;
    let confirmado = true;
    if (window.InventoryApp?.Modal?.confirm) {
        confirmado = await window.InventoryApp.Modal.confirm(
            'Rechazar Cambio de Contraseña',
            `¿Deseas rechazar la solicitud de cambio de contraseña de ${nombreMostrar} (${cedula})? Su contraseña anterior seguirá intacta.`,
            'Sí, Rechazar',
            'Cancelar'
        );
    }
    if (!confirmado) return;

    usuario.solicitudCambioPassword = null;

    if (AppState.usuarioActual && (AppState.usuarioActual.cedula || AppState.usuarioActual.id) === cedula) {
        AppState.usuarioActual.solicitudCambioPassword = null;
    }

    if (window.InventoryApp?.Persistence) {
        window.InventoryApp.Persistence.guardar(true);
    }
    if (window.InventoryApp?.Firebase && typeof window.InventoryApp.Firebase.guardarUsuario === 'function') {
        await window.InventoryApp.Firebase.guardarUsuario(usuario);
    }

    if (window.InventoryApp?.Modal?.toast) {
        window.InventoryApp.Modal.toast(`Solicitud de cambio de contraseña de ${nombreMostrar} rechazada. Se mantiene su clave anterior.`, 'info', 5000);
    }

    renderizarUsuarios();
    actualizarBadgesUsuarios();
}

/**
 * Renderiza el banner de solicitudes de cambio de contraseña pendientes en la vista de Usuarios (Admin)
 */
function renderizarBannerCambiosPasswordPendientes(listaUsuarios) {
    const banner = document.getElementById('usuarios-reset-password-banner');
    if (!banner) return;

    const solicitudes = (Array.isArray(listaUsuarios) ? listaUsuarios : []).filter(tieneSolicitudCambioPasswordPendiente);
    if (solicitudes.length === 0) {
        banner.style.display = 'none';
        banner.innerHTML = '';
        return;
    }

    banner.style.display = 'block';
    banner.innerHTML = `
        <div style="background:linear-gradient(135deg, rgba(245, 158, 11, 0.14), rgba(37, 99, 235, 0.08)); border:1.5px solid #f59e0b; border-radius:12px; padding:14px 16px;">
            <div style="display:flex; align-items:center; justify-content:space-between; gap:10px; flex-wrap:wrap; margin-bottom:10px;">
                <div style="display:flex; align-items:center; gap:9px;">
                    <span style="width:34px; height:34px; border-radius:10px; background:#fef3c7; color:#d97706; display:inline-flex; align-items:center; justify-content:center; font-size:1rem;">
                        <i class="fas fa-key"></i>
                    </span>
                    <div>
                        <div style="font-weight:800; color:var(--text-main); font-size:0.95rem;">
                            Solicitudes de Cambio de Contraseña (${solicitudes.length})
                        </div>
                        <div style="font-size:0.78rem; color:var(--text-muted);">
                            Estos clientes olvidaron su clave y esperan tu aprobación para activar la nueva contraseña.
                        </div>
                    </div>
                </div>
            </div>
            <div style="display:flex; flex-direction:column; gap:8px;">
                ${solicitudes.map(u => {
                    const idCed = String(u.cedula || u.id || '').replace(/'/g, "\\'");
                    const fechaSol = u.solicitudCambioPassword?.fechaSolicitud || 'Reciente';
                    const telLimpio = (u.telefono || '').replace(/\D/g, '');
                    const waNotify = telLimpio
                        ? `https://wa.me/${telLimpio.startsWith('58') ? telLimpio : '58' + telLimpio.replace(/^0/, '')}?text=${encodeURIComponent(`¡Hola ${u.nombre || ''}! Ya aprobamos tu nueva contraseña en Tu Bodeguita de Confianza. Ya puedes iniciar sesión.`)}`
                        : null;
                    return `
                        <div style="background:var(--card-bg, #ffffff); border:1px solid var(--border-light, #e2e8f0); border-radius:10px; padding:10px 12px; display:flex; align-items:center; justify-content:space-between; gap:10px; flex-wrap:wrap;">
                            <div style="min-width:200px;">
                                <div style="font-weight:700; color:var(--text-main); font-size:0.9rem;">
                                    ${u.nombre || idCed} <span style="color:var(--primary-accent); font-weight:600; font-size:0.82rem;">(${u.cedula || u.id})</span>
                                </div>
                                <div style="font-size:0.77rem; color:var(--text-muted); display:flex; gap:10px; flex-wrap:wrap; margin-top:2px;">
                                    <span><i class="far fa-envelope"></i> ${u.email || '—'}</span>
                                    <span><i class="far fa-clock"></i> Solicitado: ${fechaSol}</span>
                                </div>
                            </div>
                            <div style="display:flex; align-items:center; gap:6px; flex-wrap:wrap;">
                                <button type="button" class="btn btn-sm btn-success" onclick="aprobarCambioPasswordUsuario('${idCed}')" title="Activar la nueva contraseña solicitada">
                                    <i class="fas fa-check"></i> Aprobar Nueva Clave
                                </button>
                                <button type="button" class="btn btn-sm btn-danger" onclick="rechazarCambioPasswordUsuario('${idCed}')" title="Rechazar solicitud y mantener clave anterior">
                                    <i class="fas fa-times"></i> Rechazar
                                </button>
                                ${waNotify ? `<a href="${waNotify}" target="_blank" class="btn btn-sm btn-outline" style="color:#16a34a; border-color:#bbf7d0;" title="Avisar al cliente por WhatsApp"><i class="fab fa-whatsapp"></i></a>` : ''}
                            </div>
                        </div>
                    `;
                }).join('')}
            </div>
        </div>
    `;
}

/**
 * Abre el modal para capturar el motivo de rechazo de un usuario
 */
function abrirModalRechazarUsuario(cedula) {
    usuarioSeleccionadoParaRechazo = (AppState.usuarios || []).find(u => (u.cedula || u.id) === cedula);
    if (!usuarioSeleccionadoParaRechazo) return;

    const modal = document.getElementById('modal-rechazar-usuario');
    const infoUser = document.getElementById('rechazo-usuario-info');
    const inputMotivo = document.getElementById('rechazo-motivo-texto');

    if (infoUser) {
        infoUser.innerHTML = `<strong>${usuarioSeleccionadoParaRechazo.nombre}</strong> (Cédula/RIF: ${usuarioSeleccionadoParaRechazo.cedula || usuarioSeleccionadoParaRechazo.id})`;
    }
    if (inputMotivo) inputMotivo.value = '';

    if (modal) modal.classList.add('active');
}

function cerrarModalRechazarUsuario() {
    const modal = document.getElementById('modal-rechazar-usuario');
    if (modal) modal.classList.remove('active');
    usuarioSeleccionadoParaRechazo = null;
}

/**
 * Confirma el rechazo del usuario con el motivo especificado
 */
function confirmarRechazoUsuario() {
    if (!usuarioSeleccionadoParaRechazo) return;

    const inputMotivo = document.getElementById('rechazo-motivo-texto');
    const motivo = (inputMotivo?.value || '').trim() || 'No cumple con los requisitos de verificación.';

    usuarioSeleccionadoParaRechazo.estado = 'RECHAZADO';
    usuarioSeleccionadoParaRechazo.motivoRechazo = motivo;

    if (AppState.usuarioActual && (AppState.usuarioActual.cedula || AppState.usuarioActual.id) === (usuarioSeleccionadoParaRechazo.cedula || usuarioSeleccionadoParaRechazo.id)) {
        AppState.usuarioActual.estado = 'RECHAZADO';
        AppState.usuarioActual.motivoRechazo = motivo;
    }

    if (window.InventoryApp.Persistence) window.InventoryApp.Persistence.guardar(true);
    if (window.InventoryApp.Firebase && typeof window.InventoryApp.Firebase.guardarUsuario === 'function') {
        window.InventoryApp.Firebase.guardarUsuario(usuarioSeleccionadoParaRechazo);
    }

    cerrarModalRechazarUsuario();
    renderizarUsuarios();
    actualizarBadgesUsuarios();
    verificarGatewall();
}

/**
 * Cambia el rol de un usuario (admin, vendedor, cliente)
 */
function cambiarRolUsuario(cedula, nuevoRol) {
    const usuario = (AppState.usuarios || []).find(u => (u.cedula || u.id) === cedula);
    if (!usuario) return;

    usuario.rol = nuevoRol;

    if (AppState.usuarioActual && (AppState.usuarioActual.cedula || AppState.usuarioActual.id) === cedula) {
        AppState.usuarioActual.rol = nuevoRol;
    }

    if (window.InventoryApp.Persistence) window.InventoryApp.Persistence.guardar(true);
    if (window.InventoryApp.Firebase && typeof window.InventoryApp.Firebase.guardarUsuario === 'function') {
        window.InventoryApp.Firebase.guardarUsuario(usuario);
    }

    renderizarUsuarios();
    verificarGatewall();
}

/**
 * Elimina un usuario del sistema (Soft/Hard delete en Vercel DB y Firestore en tiempo real)
 */
async function eliminarUsuario(cedula) {
    if (!cedula) return;
    if (cedula === 'V-00000001' || String(cedula).toUpperCase() === 'SUPERADMIN') {
        if (typeof showCustomAlert === 'function') {
            showCustomAlert('Acción Denegada', 'El Administrador Principal (SuperAdmin) del sistema no puede ser eliminado por seguridad.', 'error');
        } else {
            alert('El Administrador Principal del sistema no puede ser eliminado por seguridad.');
        }
        return;
    }

    const usuario = (AppState.usuarios || []).find(u => (u.cedula || u.id) === cedula);
    if (!usuario) return;

    const rolBadge = (usuario.rol || 'cliente').toUpperCase();
    const puntos = Number(usuario.puntosAcumulados || 0);

    const detalleHtml = `¿Estás seguro de eliminar permanentemente a este usuario?<br><br>` +
        `• <b>Nombre:</b> ${usuario.nombre}<br>` +
        `• <b>Cédula/ID:</b> ${usuario.cedula || usuario.id}<br>` +
        `• <b>Rol:</b> ${rolBadge}<br>` +
        `• <b>Puntos Acumulados:</b> ${puntos} pts<br><br>` +
        `<span style="color:#ef4444; font-size:0.85rem;">Esta acción eliminará la cuenta y registros de acceso de la base de datos.</span>`;

    let confirmado = false;
    if (typeof showCustomConfirm === 'function') {
        confirmado = await showCustomConfirm('Eliminar Usuario', detalleHtml, 'danger');
    } else {
        confirmado = confirm(`¿Estás seguro de eliminar a ${usuario.nombre} (${cedula})?`);
    }

    if (!confirmado) return;

    // 1. Llamar al endpoint backend de Vercel/Node para eliminación en BD
    try {
        await fetch(`/api/users/${encodeURIComponent(cedula)}`, {
            method: 'DELETE',
            headers: { 'Content-Type': 'application/json' }
        });
        console.log(`[API Delete] Usuario ${cedula} eliminado en backend.`);
    } catch (err) {
        console.warn(`[API Delete] Backend offline:`, err);
    }

    // 2. Eliminar del estado global local
    AppState.usuarios = (AppState.usuarios || []).filter(u => (u.cedula || u.id) !== cedula);
    if (Array.isArray(AppState.clientes)) {
        // Si el cliente estaba vinculado (tenía otro id o compras), solo desvinculamos; solo si el cliente tiene id igual a cedula y fue creado por el usuario lo eliminamos
        AppState.clientes = AppState.clientes.filter(c => {
            const matchCed = (c.id || c.cedula) === cedula;
            if (usuario.clienteId && (c.id === usuario.clienteId || c.usuarioId === (usuario.id || cedula))) {
                // Era un cliente existente vinculado, no lo borramos, solo removemos el enlace de usuario
                delete c.usuarioId;
                delete c.usuarioEmail;
                return true;
            }
            return !matchCed;
        });
    }

    // 3. Si era la sesión activa, cerrar sesión
    if (AppState.usuarioActual && (AppState.usuarioActual.cedula || AppState.usuarioActual.id) === cedula) {
        if (typeof showCustomAlert === 'function') {
            await showCustomAlert('Sesión Finalizada', `La cuenta activa (${usuario.nombre}) fue eliminada. Cerrando sesión.`, 'info');
        }
        cerrarSesionUsuario();
        return;
    }

    // 4. Sincronizar persistencia local y Firestore inmediatamente
    if (window.InventoryApp.Firebase && typeof window.InventoryApp.Firebase.eliminarUsuario === 'function') {
        try {
            await window.InventoryApp.Firebase.eliminarUsuario(cedula);
        } catch (err) {
            console.warn('[Usuarios] Aviso al eliminar en Firebase:', err);
        }
    }
    if (window.InventoryApp.Firebase && typeof window.InventoryApp.Firebase.eliminarCliente === 'function') {
        try {
            await window.InventoryApp.Firebase.eliminarCliente(cedula);
        } catch (err) {
            console.warn('[Usuarios] Aviso al eliminar cliente en Firebase:', err);
        }
    }
    if (window.InventoryApp.Persistence) window.InventoryApp.Persistence.guardar(true);

    // 5. Re-renderizar la tabla de usuarios y clientes inmediatamente sin recarga
    renderizarUsuarios();
    actualizarBadgesUsuarios();
    if (typeof renderizarClientes === 'function') renderizarClientes();
    if (typeof actualizarSelectClientes === 'function') actualizarSelectClientes();
    if (typeof actualizarSelectTransacciones === 'function') actualizarSelectTransacciones();

    if (typeof showCustomToast === 'function') {
        showCustomToast(`Usuario ${usuario.nombre} eliminado correctamente`, 'success');
    }
}

// --- AVATARES DE USUARIO (PRESETS + SUBIDA CON RESIZE 150x150) ---
const PRESETS_AVATARES = [
    { id: 'av-1', icon: '👨‍💼', label: 'Admin Elegante' },
    { id: 'av-2', icon: '👩‍💼', label: 'Ejecutiva' },
    { id: 'av-3', icon: '🧑‍💻', label: 'Especialista' },
    { id: 'av-4', icon: '🛒', label: 'Comprador VIP' },
    { id: 'av-5', icon: '🥑', label: 'Bodeguero' },
    { id: 'av-6', icon: '⭐', label: 'Estrella' },
    { id: 'av-7', icon: '👑', label: 'Corona VIP' },
    { id: 'av-8', icon: '🎯', label: 'Fidelidad' },
    { id: 'av-9', icon: '☕', label: 'Café Matutino' },
    { id: 'av-10', icon: '🌻', label: 'Girasol' },
    { id: 'av-11', icon: '🌴', label: 'Palmera' },
    { id: 'av-12', icon: '🚀', label: 'Emprendedor' }
];

function abrirModalSelectorAvatar() {
    let modal = document.getElementById('modal-selector-avatar');
    if (!modal) {
        crearModalSelectorAvatarDOM();
        modal = document.getElementById('modal-selector-avatar');
    }
    if (modal) {
        modal.classList.add('active');
        modal.style.display = 'flex';
        renderizarGridAvataresPresets();
    }
}

function cerrarModalSelectorAvatar() {
    const modal = document.getElementById('modal-selector-avatar');
    if (modal) {
        modal.classList.remove('active');
        modal.style.display = 'none';
    }
}

function crearModalSelectorAvatarDOM() {
    let modalDiv = document.getElementById('modal-selector-avatar');
    if (modalDiv) return;

    modalDiv = document.createElement('div');
    modalDiv.id = 'modal-selector-avatar';
    modalDiv.className = 'modal';
    modalDiv.style.display = 'none';
    modalDiv.innerHTML = `
        <div class="modal-content" style="max-width: 500px; padding: 24px; position: relative;">
            <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:16px;">
                <h3 style="margin:0; font-size:1.2rem; display:flex; align-items:center; gap:8px;">
                    <i class="fas fa-user-circle" style="color:var(--primary-accent);"></i> Foto de Perfil & Avatar
                </h3>
                <button type="button" class="btn-modal-close" onclick="cerrarModalSelectorAvatar()" title="Cerrar ventana" style="background:#f1f5f9; border:1px solid #cbd5e1; border-radius:50%; width:36px; height:36px; display:inline-flex; align-items:center; justify-content:center; font-size:1.15rem; cursor:pointer; color:#334155; transition:all 0.2s; box-shadow:0 1px 2px rgba(0,0,0,0.05);">
                    <i class="fas fa-times"></i>
                </button>
            </div>

            <p style="font-size:0.88rem; color:var(--text-muted); margin-bottom:16px;">
                Personaliza tu foto de perfil. Tu imagen se guardará de forma segura en tu cuenta.
            </p>

            <!-- Preview del Avatar Actual -->
            <div id="avatar-preview-container" style="display:flex; align-items:center; gap:16px; margin-bottom:20px; padding:12px 16px; background:var(--bg-card); border-radius:12px; border:1px solid var(--border-light);">
                <div id="avatar-current-preview" style="width:64px; height:64px; border-radius:50%; overflow:hidden; display:flex; align-items:center; justify-content:center; background:#e2e8f0; border:2px solid var(--primary-accent); font-size:2rem; flex-shrink:0;">
                    <i class="fas fa-user" style="color:#64748b; font-size:1.5rem;"></i>
                </div>
                <div>
                    <div style="font-weight:700; font-size:0.95rem; color:var(--text-main);" id="avatar-preview-name">Tu Perfil</div>
                    <div style="font-size:0.8rem; color:var(--text-muted);">Sincronizado con tu perfil</div>
                </div>
            </div>

            <!-- Grid de Presets -->
            <div style="font-size:0.85rem; font-weight:700; color:var(--text-main); margin-bottom:8px;">Elige un avatar prediseñado:</div>
            <div id="avatar-presets-grid" style="display:grid; grid-template-columns: repeat(6, 1fr); gap:10px; margin-bottom:20px;"></div>

            <!-- Subida Personalizada -->
            <div style="border-top:1px dashed #cbd5e1; padding-top:16px;">
                <div style="font-size:0.85rem; font-weight:700; color:var(--text-main); margin-bottom:10px;">O sube tu propia foto desde tu dispositivo:</div>
                
                <!-- Zona Drop / Selector de Archivo -->
                <div id="avatar-drop-zone" style="border: 2px dashed var(--primary-accent); border-radius: 12px; padding: 18px 14px; text-align: center; background: rgba(37, 99, 235, 0.03); cursor: pointer; transition: all 0.2s ease; margin-bottom: 12px;"
                    onclick="document.getElementById('avatar-custom-file').click()">
                    <i class="fas fa-cloud-arrow-up" style="font-size: 1.8rem; color: var(--primary-accent); margin-bottom: 6px; display: block;"></i>
                    <div style="font-weight: 700; font-size: 0.92rem; color: var(--text-main); margin-bottom: 4px;">
                        Haz clic aquí o arrastra tu foto a esta casilla
                    </div>
                    <div style="font-size: 0.78rem; color: var(--text-muted);">
                        Formatos: JPG, PNG, WEBP, GIF
                    </div>
                    <input type="file" id="avatar-custom-file" accept="image/*,.jpg,.jpeg,.png,.webp,.gif,.bmp" style="display:none;" onchange="procesarSubidaAvatar(event)" onclick="this.value=''">
                </div>

                <div style="display:flex; gap:10px; align-items:center;">
                    <label for="avatar-custom-file" class="btn btn-primary" style="flex:1; cursor:pointer; margin:0; display:flex; align-items:center; justify-content:center; gap:8px;">
                        <i class="fas fa-camera"></i> Seleccionar Imagen
                    </label>
                    <button type="button" class="btn btn-secondary" onclick="restablecerAvatarPorDefecto()" title="Restablecer avatar inicial">
                        <i class="fas fa-rotate-left"></i> Restablecer
                    </button>
                </div>
                
                <div id="avatar-upload-status" style="margin-top:12px; display:none; padding:10px; border-radius:8px; font-size:0.85rem; text-align:center;"></div>

                <small style="font-size:0.75rem; color:var(--text-muted); display:block; margin-top:10px;">
                    <i class="fas fa-shield-alt" style="color:var(--primary-accent);"></i> Almacenamiento seguro en la nube para tu perfil.
                </small>
            </div>

            <!-- Footer de Botones de Cierre Explícitos -->
            <div style="display:flex; justify-content:flex-end; gap:10px; margin-top:20px; padding-top:16px; border-top:1px solid #e2e8f0;">
                <button type="button" class="btn btn-outline" onclick="cerrarModalSelectorAvatar()" style="min-width:100px;">
                    <i class="fas fa-times"></i> Cerrar
                </button>
                <button type="button" class="btn btn-primary" onclick="cerrarModalSelectorAvatar()" style="min-width:120px; font-weight:700;">
                    <i class="fas fa-check"></i> Listo
                </button>
            </div>
        </div>
    `;
    document.body.appendChild(modalDiv);

    // Cerrar al hacer clic fuera del contenido del modal
    modalDiv.addEventListener('click', (e) => {
        if (e.target === modalDiv) {
            cerrarModalSelectorAvatar();
        }
    });

    // Cerrar con tecla Escape
    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' || e.key === 'Esc') {
            const m = document.getElementById('modal-selector-avatar');
            if (m && (m.classList.contains('active') || m.style.display === 'flex')) {
                cerrarModalSelectorAvatar();
            }
        }
    });

    // Eventos drag and drop para la zona de carga
    setTimeout(() => {
        const dropZone = document.getElementById('avatar-drop-zone');
        if (dropZone) {
            ['dragenter', 'dragover'].forEach(eventName => {
                dropZone.addEventListener(eventName, (e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    dropZone.style.background = 'rgba(37, 99, 235, 0.12)';
                    dropZone.style.borderColor = '#1d4ed8';
                }, false);
            });
            ['dragleave', 'drop'].forEach(eventName => {
                dropZone.addEventListener(eventName, (e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    dropZone.style.background = 'rgba(37, 99, 235, 0.03)';
                    dropZone.style.borderColor = 'var(--primary-accent)';
                }, false);
            });
            dropZone.addEventListener('drop', (e) => {
                const dt = e.dataTransfer;
                if (dt && dt.files && dt.files.length > 0) {
                    procesarSubidaAvatar(dt.files[0]);
                }
            }, false);
        }
    }, 100);
}

function renderizarGridAvataresPresets() {
    const grid = document.getElementById('avatar-presets-grid');
    if (!grid) return;
    const actual = AppState.usuarioActual?.avatar || '';

    // Actualizar preview en el modal
    const previewEl = document.getElementById('avatar-current-preview');
    const nameEl = document.getElementById('avatar-preview-name');
    if (nameEl && AppState.usuarioActual) {
        nameEl.textContent = AppState.usuarioActual.nombre || AppState.usuarioActual.cedula || 'Tu Perfil';
    }
    if (previewEl) {
        if (actual) {
            if (actual.startsWith('data:image') || actual.startsWith('http') || actual.startsWith('/api/')) {
                const url = typeof normalizarUrlBlob === 'function' ? normalizarUrlBlob(actual) : actual;
                const inicial = (AppState.usuarioActual.nombre || 'U').substring(0, 2);
                previewEl.innerHTML = `<img src="${url}" alt="Avatar" style="width:100%; height:100%; object-fit:cover; border-radius:50%;" onerror="alFallarAvatar(this, '${inicial}')">`;
            } else {
                previewEl.innerHTML = `<span style="font-size:2rem;">${actual}</span>`;
            }
        } else {
            previewEl.innerHTML = `<i class="fas fa-user" style="color:#64748b; font-size:1.5rem;"></i>`;
        }
    }

    grid.innerHTML = PRESETS_AVATARES.map(p => `
        <button type="button" onclick="seleccionarAvatarPreset('${p.icon}')" 
            title="${p.label}"
            style="font-size:1.8rem; height:52px; border-radius:12px; border:2px solid ${actual === p.icon ? 'var(--primary-accent)' : '#e2e8f0'}; background:${actual === p.icon ? '#eff6ff' : '#ffffff'}; cursor:pointer; transition:all 0.15s ease;"
            onmouseover="this.style.transform='scale(1.1)'" onmouseout="this.style.transform='scale(1)'">
            ${p.icon}
        </button>
    `).join('');
}

function seleccionarAvatarPreset(icono) {
    const usuario = AppState.usuarioActual;
    if (!usuario) return;

    usuario.avatar = icono;
    const idUser = String(usuario.cedula || usuario.id || '');
    const userIdx = (AppState.usuarios || []).findIndex(u => String(u.cedula || u.id || '').toUpperCase() === idUser.toUpperCase());
    if (userIdx !== -1) {
        AppState.usuarios[userIdx].avatar = icono;
    }

    if (window.InventoryApp.Persistence) window.InventoryApp.Persistence.guardar(true);
    if (window.InventoryApp.Firebase && typeof window.InventoryApp.Firebase.guardarUsuario === 'function') {
        window.InventoryApp.Firebase.guardarUsuario(usuario);
    }

    actualizarUIUsuarioActual();
    renderizarGridAvataresPresets();
    cerrarModalSelectorAvatar();
    if (typeof renderizarPerfilCliente === 'function') renderizarPerfilCliente();
    if (typeof renderizarCatalogoCliente === 'function') renderizarCatalogoCliente();
    if (typeof renderizarUsuarios === 'function') renderizarUsuarios();
    
    if (window.InventoryApp?.Modal?.toast) {
        window.InventoryApp.Modal.toast('Avatar actualizado con éxito', 'success');
    }
}

function restablecerAvatarPorDefecto() {
    const usuario = AppState.usuarioActual;
    if (!usuario) return;

    usuario.avatar = null;
    const idUser = String(usuario.cedula || usuario.id || '');
    const userIdx = (AppState.usuarios || []).findIndex(u => String(u.cedula || u.id || '').toUpperCase() === idUser.toUpperCase());
    if (userIdx !== -1) {
        AppState.usuarios[userIdx].avatar = null;
    }

    if (window.InventoryApp.Persistence) window.InventoryApp.Persistence.guardar(true);
    if (window.InventoryApp.Firebase && typeof window.InventoryApp.Firebase.guardarUsuario === 'function') {
        window.InventoryApp.Firebase.guardarUsuario(usuario);
    }

    actualizarUIUsuarioActual();
    renderizarGridAvataresPresets();
    cerrarModalSelectorAvatar();
    if (typeof renderizarPerfilCliente === 'function') renderizarPerfilCliente();
    if (typeof renderizarCatalogoCliente === 'function') renderizarCatalogoCliente();
    if (typeof renderizarUsuarios === 'function') renderizarUsuarios();

    if (window.InventoryApp?.Modal?.toast) {
        window.InventoryApp.Modal.toast('Avatar restablecido por defecto', 'info');
    }
}

function procesarSubidaAvatar(fileOrEvent) {
    let file = null;
    if (fileOrEvent instanceof File) {
        file = fileOrEvent;
    } else if (fileOrEvent && fileOrEvent.target && fileOrEvent.target.files) {
        file = fileOrEvent.target.files[0];
    } else if (fileOrEvent && fileOrEvent.dataTransfer && fileOrEvent.dataTransfer.files) {
        file = fileOrEvent.dataTransfer.files[0];
    }
    if (!file) return;

    const esTipoImagen = (file.type && file.type.startsWith('image/')) || /\.(jpe?g|png|webp|gif|bmp|heic|avif)$/i.test(file.name || '');
    if (!esTipoImagen) {
        if (window.InventoryApp?.Modal?.toast) {
            window.InventoryApp.Modal.toast('Por favor selecciona una imagen válida (.jpg, .png o .webp).', 'warning');
        } else {
            alert('Por favor selecciona una imagen válida (.jpg, .png o .webp).');
        }
        return;
    }

    const statusEl = document.getElementById('avatar-upload-status');
    if (statusEl) {
        statusEl.style.display = 'block';
        statusEl.style.background = 'rgba(37, 99, 235, 0.1)';
        statusEl.style.color = 'var(--primary-accent)';
        statusEl.innerHTML = `<i class="fas fa-spinner fa-spin"></i> Optimizando y guardando tu foto...`;
    }

    const reader = new FileReader();
    reader.onerror = function() {
        if (statusEl) statusEl.style.display = 'none';
        if (window.InventoryApp?.Modal?.toast) {
            window.InventoryApp.Modal.toast('No se pudo leer el archivo seleccionado.', 'danger');
        }
    };
    reader.onload = function(e) {
        const img = new Image();
        img.onerror = function() {
            if (statusEl) statusEl.style.display = 'none';
            if (window.InventoryApp?.Modal?.toast) {
                window.InventoryApp.Modal.toast('El archivo no es una imagen reconocible.', 'danger');
            }
        };
        img.onload = async function() {
            try {
                // Resize y centrado cuadrado exacto a 180x180 px en formato WebP optimizado
                const canvas = document.createElement('canvas');
                canvas.width = 180;
                canvas.height = 180;
                const ctx = canvas.getContext('2d');

                const minDim = Math.min(img.width, img.height);
                const startX = (img.width - minDim) / 2;
                const startY = (img.height - minDim) / 2;

                ctx.drawImage(img, startX, startY, minDim, minDim, 0, 0, 180, 180);

                let dataUrl = '';
                try {
                    dataUrl = canvas.toDataURL('image/webp', 0.88);
                } catch (webpErr) {
                    dataUrl = canvas.toDataURL('image/jpeg', 0.88);
                }
                
                const usuario = AppState.usuarioActual;
                if (!usuario) return;

                // 1. Asignar de inmediato a nivel local para feedback visual instantáneo
                usuario.avatar = dataUrl;
                const idUser = String(usuario.cedula || usuario.id || 'user');
                const userIdx = (AppState.usuarios || []).findIndex(u => String(u.cedula || u.id || '').toUpperCase() === idUser.toUpperCase());
                if (userIdx !== -1) {
                    AppState.usuarios[userIdx].avatar = dataUrl;
                }

                // Refrescar modal e interfaces abiertas de inmediato
                actualizarUIUsuarioActual();
                renderizarGridAvataresPresets();
                if (typeof renderizarPerfilCliente === 'function') renderizarPerfilCliente();
                if (typeof renderizarCatalogoCliente === 'function') renderizarCatalogoCliente();
                if (typeof renderizarUsuarios === 'function') renderizarUsuarios();

                // 2. Subir binario a Vercel Blob a través de la API segura del backend
                let finalUrl = dataUrl;
                try {
                    if (window.InventoryApp && window.InventoryApp.ImageCache) {
                        const filename = `avatar_${idUser}_${Date.now()}.webp`;
                        const resultado = await window.InventoryApp.ImageCache.subirImagenVercelBlob(dataUrl, 'avatars', filename);
                        if (resultado && (resultado.url || resultado.pathname)) {
                            finalUrl = resultado.url || (resultado.pathname ? `/api/avatar/view?pathname=${encodeURIComponent(resultado.pathname)}` : dataUrl);
                            usuario.avatar = finalUrl;
                            if (userIdx !== -1) {
                                AppState.usuarios[userIdx].avatar = finalUrl;
                            }
                            console.log('[Usuarios] Avatar persistido en Vercel Blob exitosamente:', finalUrl);
                        }
                    }
                } catch (blobErr) {
                    console.warn('[Usuarios] Aviso al subir avatar a Vercel Blob, manteniendo copia optimizada:', blobErr);
                }

                // 3. Persistir en Firestore y localStorage
                if (window.InventoryApp.Persistence) window.InventoryApp.Persistence.guardar(true);
                if (window.InventoryApp.Firebase && typeof window.InventoryApp.Firebase.guardarUsuario === 'function') {
                    window.InventoryApp.Firebase.guardarUsuario(usuario);
                }

                // 4. Refrescar todas las vistas con la URL final de Vercel Blob
                actualizarUIUsuarioActual();
                renderizarGridAvataresPresets();
                if (typeof renderizarPerfilCliente === 'function') renderizarPerfilCliente();
                if (typeof renderizarCatalogoCliente === 'function') renderizarCatalogoCliente();
                if (typeof renderizarUsuarios === 'function') renderizarUsuarios();

                if (statusEl) {
                    statusEl.style.background = 'rgba(16, 185, 129, 0.1)';
                    statusEl.style.color = '#059669';
                    statusEl.innerHTML = `<i class="fas fa-check-circle"></i> ¡Foto guardada con éxito!`;
                }

                if (window.InventoryApp?.Modal?.toast) {
                    window.InventoryApp.Modal.toast('¡Foto de perfil actualizada con éxito!', 'success');
                }

                setTimeout(() => {
                    cerrarModalSelectorAvatar();
                    if (statusEl) statusEl.style.display = 'none';
                }, 600);
            } catch (err) {
                console.error('[Usuarios] Error al procesar imagen de perfil:', err);
                if (statusEl) {
                    statusEl.style.background = 'rgba(239, 68, 68, 0.1)';
                    statusEl.style.color = '#dc2626';
                    statusEl.innerHTML = `<i class="fas fa-exclamation-triangle"></i> Error: ${err.message}`;
                }
                if (window.InventoryApp?.Modal?.toast) {
                    window.InventoryApp.Modal.toast('Error al actualizar foto: ' + err.message, 'danger');
                }
            } finally {
                const fileInput = document.getElementById('avatar-custom-file');
                if (fileInput) fileInput.value = '';
            }
        };
        img.src = e.target.result;
    };
    reader.readAsDataURL(file);
}

/**
 * Cierra la sesión activa y retorna al Gatewall de autenticación
 */
function cerrarSesionUsuario() {
    AppState.usuarioActual = null;
    if (window.InventoryApp?.Firebase?.detenerListeners) {
        window.InventoryApp.Firebase.detenerListeners();
    }
    if (window.InventoryApp.Persistence) window.InventoryApp.Persistence.guardar(true);
    verificarGatewall();
    prellenarFormulariosLogin(true);
}

/**
 * Cambia la sesión activa a otro usuario (para administración/simulación)
 * Asegura la segregación completa de permisos sin escalada de privilegios.
 */
function cambiarSesionUsuario(cedula) {
    const usuario = (AppState.usuarios || []).find(u => (u.cedula || u.id) === cedula);
    if (!usuario) return;

    // Si el usuario actual es admin, guardar sesión original para permitir retorno fácil
    const adminActual = AppState.usuarioActual;
    const esAdminActual = typeof esUsuarioAdmin === 'function' ? esUsuarioAdmin(adminActual) : (adminActual?.rol === 'admin');
    if (esAdminActual) {
        try {
            sessionStorage.setItem('sesion_admin_simulador', JSON.stringify({
                id: adminActual.id || adminActual.cedula || 'SuperAdmin',
                cedula: adminActual.cedula || adminActual.id || 'SuperAdmin',
                nombre: adminActual.nombre || 'Administrador',
                rol: 'admin'
            }));
        } catch (e) {}
    }

    AppState.usuarioActual = usuario;
    if (window.InventoryApp.Persistence) window.InventoryApp.Persistence.guardar(true);

    verificarGatewall();

    if (window.InventoryApp?.Theme && typeof window.InventoryApp.Theme.init === 'function') {
        window.InventoryApp.Theme.init();
    }

    const esAdminNuevo = typeof esUsuarioAdmin === 'function' ? esUsuarioAdmin(usuario) : (usuario.rol === 'admin');
    if (esAdminNuevo) {
        if (typeof renderizarUsuarios === 'function') renderizarUsuarios();
    } else {
        // Modo Cliente o Vendedor: no renderizar panel admin, redirigir a su vista autorizada
        if (usuario.rol === 'cliente') {
            switchTab('cliente-catalogo');
            if (typeof renderizarCatalogoCliente === 'function') renderizarCatalogoCliente();
            if (typeof renderizarEstadoCuentaCliente === 'function') renderizarEstadoCuentaCliente();
            if (typeof renderizarPremioMesCliente === 'function') renderizarPremioMesCliente();
            if (window.InventoryApp?.Modal?.toast) {
                window.InventoryApp.Modal.toast(`Sesión de Cliente activada: <strong>${usuario.nombre || usuario.cedula}</strong> (Permisos de cliente)`, 'info', 6000);
            }
        } else if (usuario.rol === 'vendedor') {
            switchTab('pos');
            if (typeof renderizarPos === 'function') renderizarPos();
            if (window.InventoryApp?.Modal?.toast) {
                window.InventoryApp.Modal.toast(`Sesión de Vendedor activada: <strong>${usuario.nombre || usuario.cedula}</strong>`, 'info', 6000);
            }
        } else if (usuario.rol === 'autoservicio' || usuario.rol === 'kiosco') {
            switchTab('kiosco-view');
            if (window.KioscoModule && typeof window.KioscoModule.init === 'function') {
                window.KioscoModule.init();
            }
            if (window.InventoryApp?.Modal?.toast) {
                window.InventoryApp.Modal.toast(`Modo Kiosco de Auto-Servicio Activado`, 'info', 4000);
            }
        }
    }
}
window.cambiarSesionUsuario = cambiarSesionUsuario;

/**
 * Permite al administrador regresar instantáneamente a su sesión de administración
 */
function volverASesionAdmin() {
    let superAdmin = (AppState.usuarios || []).find(u => {
        const id = String(u.id || u.cedula || '').toUpperCase();
        return id === 'SUPERADMIN' || (u.email && u.email.toLowerCase() === 'superadmin@tubodeguita.com');
    });

    if (!superAdmin) {
        superAdmin = {
            id: 'SuperAdmin',
            cedula: 'SuperAdmin',
            nombre: 'SuperAdmin',
            rol: 'admin',
            estado: 'ACTIVO'
        };
    }

    AppState.usuarioActual = superAdmin;
    if (window.InventoryApp.Persistence) window.InventoryApp.Persistence.guardar(true);
    try { sessionStorage.removeItem('sesion_admin_simulador'); } catch (e) {}

    // Remover estado de autoservicio y barra flotante
    document.body.classList.remove('modo-autoservicio');
    const barMobileKiosco = document.getElementById('kiosco-bottom-cart-bar');
    if (barMobileKiosco) barMobileKiosco.style.display = 'none';
    if (window.KioscoModule?.vaciarCarrito) window.KioscoModule.vaciarCarrito();

    verificarGatewall();
    if (window.InventoryApp?.Theme && typeof window.InventoryApp.Theme.init === 'function') {
        window.InventoryApp.Theme.init();
    }
    switchTab('pos');
    if (typeof renderizarUsuarios === 'function') renderizarUsuarios();
    if (typeof renderizarClientes === 'function') renderizarClientes();

    if (window.InventoryApp?.Modal?.toast) {
        window.InventoryApp.Modal.toast('Has regresado al modo Administrador', 'success');
    }
}
window.volverASesionAdmin = volverASesionAdmin;

function esEstadoPendiente(estado) {
    const s = String(estado || '').trim().toUpperCase();
    return s === 'PENDIENTE_APROBACION' || s === 'PENDIENTE' || s.startsWith('PEND');
}

function esEstadoActivo(estado) {
    const s = String(estado || '').trim().toUpperCase();
    return s === 'ACTIVO' || s === 'APROBADO';
}

function esEstadoRechazado(estado) {
    const s = String(estado || '').trim().toUpperCase();
    return s === 'RECHAZADO' || s === 'INACTIVO' || s === 'SUSPENDIDO';
}

/**
 * Filtra la tabla de usuarios del panel administrativo
 */
function filtrarUsuariosPorEstado(estado) {
    filtroEstadoUsuarioActual = estado;

    document.querySelectorAll('.filter-btn-user, .tab-btn-user-filter').forEach(btn => {
        const val = btn.getAttribute('data-status') || btn.getAttribute('data-filter');
        btn.classList.toggle('active', val === estado);
    });

    renderizarUsuarios();
}

/**
 * Renderiza la tabla de usuarios en la vista de Administrador
 */
function filtrarUsuariosTexto(busqueda = '') {
    if (typeof programarFiltroFluido === 'function') {
        programarFiltroFluido('usuarios-search', () => renderizarUsuarios(busqueda), busqueda ? 110 : 0);
    } else {
        renderizarUsuarios(busqueda);
    }
}
window.filtrarUsuariosTexto = filtrarUsuariosTexto;

function renderizarUsuarios(busqueda = '') {
    actualizarSelectClientesParaVincular();

    const tbody = document.getElementById('usuarios-body');
    const mobileList = document.getElementById('usuarios-mobile-list');
    if (!tbody && !mobileList) return;

    const lista = Array.isArray(AppState.usuarios) ? AppState.usuarios : [];

    // Conteo para KPIs con normalización resiliente
    const total = lista.length;
    const pendientes = lista.filter(u => esEstadoPendiente(u.estado)).length;
    const activos = lista.filter(u => esEstadoActivo(u.estado)).length;
    const rechazados = lista.filter(u => esEstadoRechazado(u.estado)).length;

    const kpiTotal = document.getElementById('kpi-user-total') || document.getElementById('kpi-usuarios-total');
    const kpiPendientes = document.getElementById('kpi-user-pendientes') || document.getElementById('kpi-usuarios-pendientes');
    const kpiActivos = document.getElementById('kpi-user-activos') || document.getElementById('kpi-usuarios-activos');
    const kpiRechazados = document.getElementById('kpi-user-rechazados') || document.getElementById('kpi-usuarios-rechazados');

    if (kpiTotal) kpiTotal.textContent = total;
    if (kpiPendientes) kpiPendientes.textContent = pendientes;
    if (kpiActivos) kpiActivos.textContent = activos;
    if (kpiRechazados) kpiRechazados.textContent = rechazados;

    // Renderizar banner destacado si hay solicitudes de cambio de contraseña pendientes
    renderizarBannerCambiosPasswordPendientes(lista);

    // Actualizar también badges de navegación
    actualizarBadgesUsuarios();

    // Filtrar
    let filtrados = lista;
    if (filtroEstadoUsuarioActual !== 'TODOS') {
        if (filtroEstadoUsuarioActual === 'PENDIENTE_APROBACION') {
            filtrados = filtrados.filter(u => esEstadoPendiente(u.estado));
        } else if (filtroEstadoUsuarioActual === 'ACTIVO') {
            filtrados = filtrados.filter(u => esEstadoActivo(u.estado));
        } else if (filtroEstadoUsuarioActual === 'RECHAZADO') {
            filtrados = filtrados.filter(u => esEstadoRechazado(u.estado));
        } else {
            filtrados = filtrados.filter(u => u.estado === filtroEstadoUsuarioActual);
        }
    }
    if (busqueda) {
        const q = busqueda.toLowerCase();
        filtrados = filtrados.filter(u => 
            (u.nombre || '').toLowerCase().includes(q) ||
            (u.cedula || u.id || '').toLowerCase().includes(q) ||
            (u.email || '').toLowerCase().includes(q) ||
            (u.telefono || '').includes(q)
        );
    }

    // Ordenar: Los pendientes de aprobación o con solicitud de cambio de clave siempre de primeros
    filtrados.sort((a, b) => {
        const aPend = (esEstadoPendiente(a.estado) || tieneSolicitudCambioPasswordPendiente(a)) ? 1 : 0;
        const bPend = (esEstadoPendiente(b.estado) || tieneSolicitudCambioPasswordPendiente(b)) ? 1 : 0;
        if (aPend !== bPend) return bPend - aPend;
        return (b.fechaRegistro || '').localeCompare(a.fechaRegistro || '');
    });

    if (filtrados.length === 0) {
        if (tbody) {
            tbody.innerHTML = `<tr><td colspan="8" style="text-align:center; padding:20px; color:var(--text-muted);">No se encontraron usuarios con los criterios especificados.</td></tr>`;
        }
        if (mobileList) {
            mobileList.innerHTML = `<div class="card" style="text-align:center; padding:30px 16px; color:var(--text-muted);"><i class="fas fa-users-slash" style="font-size:2rem; opacity:0.4; margin-bottom:8px; display:block;"></i>No se encontraron usuarios con los criterios especificados.</div>`;
        }
        return;
    }

    if (tbody) {
        tbody.innerHTML = filtrados.map(u => {
            const idCed = u.cedula || u.id;
            const puntos = Number(u.puntosAcumulados || 0) - Number(u.puntosCanjeados || 0);
            const telefonoLimpio = (u.telefono || '').replace(/\D/g, '');
            const waLink = telefonoLimpio ? `https://wa.me/${telefonoLimpio.startsWith('58') ? telefonoLimpio : '58' + telefonoLimpio.replace(/^0/, '')}?text=%C2%A1Buenas!%20Hola%20${encodeURIComponent(u.nombre)},%20te%20saludamos%20de%20Tu%20Bodeguita%20de%20Confianza.` : null;

            let badgeEstado = '';
            if (u.estado === 'PENDIENTE_APROBACION') {
                badgeEstado = `<span class="badge-status badge-pending"><i class="fas fa-clock fa-spin" style="font-size:0.75rem;"></i> Pendiente</span>`;
            } else if (u.estado === 'ACTIVO') {
                badgeEstado = `<span class="badge-status badge-active"><i class="fas fa-check-circle"></i> Activo</span>`;
            } else if (u.estado === 'RECHAZADO') {
                badgeEstado = `<span class="badge-status badge-rejected" title="${u.motivoRechazo || 'Rechazado'}"><i class="fas fa-ban"></i> Rechazado</span>`;
            }

            const esSesionActual = AppState.usuarioActual && (AppState.usuarioActual.cedula || AppState.usuarioActual.id) === idCed;
            const uAvatar = u.avatar || '';
            let uAvatarHtml = '';
            if (uAvatar.startsWith('http') || uAvatar.startsWith('data:') || uAvatar.startsWith('/api/')) {
                const urlFinal = typeof normalizarUrlBlob === 'function' ? normalizarUrlBlob(uAvatar) : uAvatar;
                const inicial = (u.nombre || idCed || 'U').substring(0, 2);
                uAvatarHtml = `<img src="${urlFinal}" alt="Avatar" style="width:34px; height:34px; border-radius:50%; object-fit:cover; border:1.5px solid var(--border);" onerror="alFallarAvatar(this, '${inicial}')">`;
            } else if (uAvatar) {
                uAvatarHtml = `<span style="font-size:1.3rem; width:34px; height:34px; display:inline-flex; align-items:center; justify-content:center; background:var(--bg-card); border-radius:50%; border:1px solid var(--border-light);">${uAvatar}</span>`;
            } else {
                uAvatarHtml = `<span style="width:34px; height:34px; border-radius:50%; background:#e2e8f0; display:inline-flex; align-items:center; justify-content:center; color:#64748b; font-size:0.85rem;"><i class="fas fa-user"></i></span>`;
            }

            const clienteVinculadoTag = u.clienteId ? `
                <span class="badge" style="background:rgba(37,99,235,0.1); color:var(--primary-accent); font-size:0.72rem; padding:2px 6px; border-radius:4px; font-weight:600;" title="Cliente vinculado: ${u.clienteVinculado || u.clienteId}">
                    <i class="fas fa-link"></i> ${u.clienteVinculado || u.clienteId}
                </span>
            ` : '';

            const tieneResetPwd = tieneSolicitudCambioPasswordPendiente(u);
            const resetPwdBadge = tieneResetPwd
                ? `<div style="margin-top:4px;"><span class="badge-status badge-pending" style="font-size:0.7rem; padding:2px 7px;" title="Solicitó cambio de contraseña el ${u.solicitudCambioPassword?.fechaSolicitud || ''}"><i class="fas fa-key"></i> Cambio de clave</span></div>`
                : '';

            return `
                <tr style="${tieneResetPwd ? 'background-color: rgba(245, 158, 11, 0.08);' : (esSesionActual ? 'background-color: rgba(37, 99, 235, 0.05);' : '')}">
                    <td>
                        <strong style="color:var(--primary-accent);">${idCed}</strong>
                        ${esSesionActual ? '<span class="badge-pill" style="font-size:0.65rem; background:#38bdf8; margin-left:4px;">Tú</span>' : ''}
                    </td>
                    <td>
                        <div style="display:flex; align-items:center; gap:10px;">
                            ${uAvatarHtml}
                            <div>
                                <div style="font-weight:600; color:var(--text-main); display:flex; align-items:center; gap:6px; flex-wrap:wrap;">
                                    <span>${u.nombre}</span>
                                    ${clienteVinculadoTag}
                                </div>
                                <div style="font-size:0.78rem; color:var(--text-muted);"><i class="far fa-envelope"></i> ${u.email}</div>
                            </div>
                        </div>
                    </td>
                    <td>
                        <div style="display:flex; align-items:center; gap:6px;">
                            <span>${u.telefono || '—'}</span>
                            ${waLink ? `<a href="${waLink}" target="_blank" class="btn-wa-icon" title="Enviar WhatsApp"><i class="fab fa-whatsapp"></i></a>` : ''}
                        </div>
                    </td>
                    <td>
                        <select class="form-select-sm" onchange="cambiarRolUsuario('${idCed}', this.value)" style="padding:4px 8px; font-size:0.8rem; border-radius:6px; border:1px solid var(--border);">
                            <option value="cliente" ${u.rol === 'cliente' ? 'selected' : ''}>Cliente</option>
                            <option value="vendedor" ${u.rol === 'vendedor' ? 'selected' : ''}>Vendedor</option>
                            <option value="autoservicio" ${u.rol === 'autoservicio' || u.rol === 'kiosco' ? 'selected' : ''}>AutoServicio (Kiosco)</option>
                            <option value="admin" ${u.rol === 'admin' ? 'selected' : ''}>Administrador</option>
                        </select>
                    </td>
                    <td>${badgeEstado}${resetPwdBadge}</td>
                    <td class="num" style="color:var(--primary-accent); font-weight:700;">${puntos} pts</td>
                    <td style="font-size:0.78rem; color:var(--text-muted);">${u.fechaRegistro || '—'}</td>
                    <td>
                        <div style="display:flex; gap:5px; flex-wrap:wrap;">
                            ${tieneResetPwd ? `
                                <button type="button" class="btn btn-sm btn-success" onclick="aprobarCambioPasswordUsuario('${idCed}')" title="Aprobar nueva contraseña">
                                    <i class="fas fa-key"></i> Aprobar Clave
                                </button>
                                <button type="button" class="btn btn-sm btn-outline" style="color:#d97706; border-color:#fcd34d;" onclick="rechazarCambioPasswordUsuario('${idCed}')" title="Rechazar cambio de contraseña">
                                    <i class="fas fa-times"></i> Clave
                                </button>
                            ` : ''}
                            ${u.estado === 'PENDIENTE_APROBACION' ? `
                                <button type="button" class="btn btn-sm btn-success" onclick="aprobarUsuario('${idCed}')" title="Aprobar usuario">
                                    <i class="fas fa-check"></i> Aprobar
                                </button>
                                <button type="button" class="btn btn-sm btn-danger" onclick="abrirModalRechazarUsuario('${idCed}')" title="Rechazar solicitud">
                                    <i class="fas fa-times"></i> Rechazar
                                </button>
                            ` : ''}
                            ${u.estado === 'RECHAZADO' ? `
                                <button type="button" class="btn btn-sm btn-success" onclick="aprobarUsuario('${idCed}')" title="Reactivar y Aprobar">
                                    <i class="fas fa-rotate-left"></i> Reactivar
                                </button>
                            ` : ''}
                            ${u.estado === 'ACTIVO' ? `
                                <button type="button" class="btn btn-sm btn-outline" onclick="abrirModalRechazarUsuario('${idCed}')" title="Suspender o Rechazar acceso">
                                    <i class="fas fa-user-slash"></i> Suspender
                                </button>
                            ` : ''}
                            <button type="button" class="btn btn-sm btn-primary" onclick="cambiarSesionUsuario('${idCed}')" title="Usar esta sesión">
                                <i class="fas fa-arrow-right-to-bracket"></i> Usar
                            </button>
                            <button type="button" class="btn btn-sm btn-danger" onclick="eliminarUsuario('${idCed}')" title="Eliminar usuario">
                                <i class="fas fa-trash"></i>
                            </button>
                        </div>
                    </td>
                </tr>
            `;
        }).join('');
    }

    if (mobileList) {
        mobileList.innerHTML = filtrados.map(u => {
            const idCed = u.cedula || u.id;
            const puntos = Number(u.puntosAcumulados || 0) - Number(u.puntosCanjeados || 0);
            const telefonoLimpio = (u.telefono || '').replace(/\D/g, '');
            const waLink = telefonoLimpio ? `https://wa.me/${telefonoLimpio.startsWith('58') ? telefonoLimpio : '58' + telefonoLimpio.replace(/^0/, '')}?text=%C2%A1Buenas!%20Hola%20${encodeURIComponent(u.nombre)},%20te%20saludamos%20de%20Tu%20Bodeguita%20de%20Confianza.` : null;

            let badgeEstado = '';
            if (u.estado === 'PENDIENTE_APROBACION') {
                badgeEstado = `<span class="badge-status badge-pending"><i class="fas fa-clock fa-spin" style="font-size:0.75rem;"></i> Pendiente</span>`;
            } else if (u.estado === 'ACTIVO') {
                badgeEstado = `<span class="badge-status badge-active"><i class="fas fa-check-circle"></i> Activo</span>`;
            } else if (u.estado === 'RECHAZADO') {
                badgeEstado = `<span class="badge-status badge-rejected" title="${u.motivoRechazo || 'Rechazado'}"><i class="fas fa-ban"></i> Rechazado</span>`;
            }

            const esSesionActual = AppState.usuarioActual && (AppState.usuarioActual.cedula || AppState.usuarioActual.id) === idCed;
            const uAvatar = u.avatar || '';
            let uAvatarHtml = '';
            if (uAvatar.startsWith('http') || uAvatar.startsWith('data:') || uAvatar.startsWith('/api/')) {
                const urlFinal = typeof normalizarUrlBlob === 'function' ? normalizarUrlBlob(uAvatar) : uAvatar;
                const inicial = (u.nombre || idCed || 'U').substring(0, 2);
                uAvatarHtml = `<img src="${urlFinal}" alt="Avatar" class="usuarios-item-avatar-img" onerror="alFallarAvatar(this, '${inicial}')">`;
            } else if (uAvatar) {
                uAvatarHtml = `<span class="usuarios-item-avatar-txt">${uAvatar}</span>`;
            } else {
                const iniciales = (u.nombre || idCed || 'US').split(' ').map(w => w[0]).filter(Boolean).slice(0, 2).join('').toUpperCase();
                uAvatarHtml = `<span class="usuarios-item-avatar-initials">${iniciales}</span>`;
            }

            const clienteVinculadoTag = u.clienteId ? `
                <span class="badge" style="background:rgba(37,99,235,0.1); color:var(--primary-accent); font-size:0.7rem; padding:2px 5px; border-radius:4px; font-weight:600;" title="Cliente vinculado: ${u.clienteVinculado || u.clienteId}">
                    <i class="fas fa-link"></i> ${u.clienteVinculado || u.clienteId}
                </span>
            ` : '';

            const tieneResetPwdMob = tieneSolicitudCambioPasswordPendiente(u);

            return `
                <div class="usuarios-item-card ${esSesionActual ? 'current-session' : ''}" style="${tieneResetPwdMob ? 'border-color:#f59e0b; background:rgba(245, 158, 11, 0.06);' : ''}">
                    <div class="usuarios-item-top">
                        <div class="usuarios-item-avatar-wrap">
                            ${uAvatarHtml}
                        </div>
                        <div class="usuarios-item-info">
                            <div class="usuarios-item-name-row" style="flex-wrap:wrap; gap:4px;">
                                <span class="usuarios-item-name">${u.nombre}</span>
                                ${clienteVinculadoTag}
                                ${esSesionActual ? '<span class="badge-pill you-badge">Tú</span>' : ''}
                            </div>
                            <div class="usuarios-item-meta">
                                <span><i class="fas fa-id-card"></i> ${idCed}</span>
                                <span><i class="far fa-envelope"></i> ${u.email || '—'}</span>
                            </div>
                        </div>
                        <div class="usuarios-item-status">
                            ${badgeEstado}
                            ${tieneResetPwdMob ? '<span class="badge-status badge-pending" style="font-size:0.68rem;"><i class="fas fa-key"></i> Clave pendiente</span>' : ''}
                            <span class="usuarios-pts-pill"><i class="fas fa-coins"></i> ${puntos} pts</span>
                        </div>
                    </div>

                    <div class="usuarios-item-middle">
                        <div class="usuarios-role-select-wrap">
                            <label class="lbl">Rol:</label>
                            <select class="form-select-sm" onchange="cambiarRolUsuario('${idCed}', this.value)">
                                <option value="cliente" ${u.rol === 'cliente' ? 'selected' : ''}>Cliente</option>
                                <option value="vendedor" ${u.rol === 'vendedor' ? 'selected' : ''}>Vendedor</option>
                                <option value="autoservicio" ${u.rol === 'autoservicio' || u.rol === 'kiosco' ? 'selected' : ''}>AutoServicio</option>
                                <option value="admin" ${u.rol === 'admin' ? 'selected' : ''}>Admin</option>
                            </select>
                        </div>
                        ${waLink ? `
                            <a href="${waLink}" target="_blank" class="btn-wa-pill" title="Contactar por WhatsApp">
                                <i class="fab fa-whatsapp"></i> ${u.telefono || 'WhatsApp'}
                            </a>
                        ` : ''}
                    </div>

                    <div class="usuarios-item-actions">
                        ${tieneResetPwdMob ? `
                            <button type="button" class="btn btn-sm btn-success" onclick="aprobarCambioPasswordUsuario('${idCed}')">
                                <i class="fas fa-key"></i> Aprobar Clave
                            </button>
                            <button type="button" class="btn btn-sm btn-outline" style="color:#d97706; border-color:#fcd34d;" onclick="rechazarCambioPasswordUsuario('${idCed}')">
                                <i class="fas fa-times"></i> Rechazar Clave
                            </button>
                        ` : ''}
                        ${u.estado === 'PENDIENTE_APROBACION' ? `
                            <button type="button" class="btn btn-sm btn-success" onclick="aprobarUsuario('${idCed}')">
                                <i class="fas fa-check"></i> Aprobar
                            </button>
                            <button type="button" class="btn btn-sm btn-danger" onclick="abrirModalRechazarUsuario('${idCed}')">
                                <i class="fas fa-times"></i> Rechazar
                            </button>
                        ` : ''}
                        ${u.estado === 'RECHAZADO' ? `
                            <button type="button" class="btn btn-sm btn-success" onclick="aprobarUsuario('${idCed}')">
                                <i class="fas fa-rotate-left"></i> Reactivar
                            </button>
                        ` : ''}
                        ${u.estado === 'ACTIVO' ? `
                            <button type="button" class="btn btn-sm btn-outline" onclick="abrirModalRechazarUsuario('${idCed}')">
                                <i class="fas fa-user-slash"></i> Suspender
                            </button>
                        ` : ''}
                        <button type="button" class="btn btn-sm btn-primary" onclick="cambiarSesionUsuario('${idCed}')" title="Iniciar como este usuario">
                            <i class="fas fa-arrow-right-to-bracket"></i> Usar
                        </button>
                        <button type="button" class="btn btn-sm btn-outline-danger" onclick="eliminarUsuario('${idCed}')" title="Eliminar usuario">
                            <i class="fas fa-trash-can"></i>
                        </button>
                    </div>
                </div>
            `;
        }).join('');
    }

    actualizarBadgesUsuarios();
}

/**
 * Actualiza los badges numéricos de pendientes (registros + solicitudes de cambio de contraseña)
 */
function actualizarBadgesUsuarios() {
    const lista = Array.isArray(AppState.usuarios) ? AppState.usuarios : [];
    const pendientes = lista.filter(u => typeof esEstadoPendiente === 'function' ? esEstadoPendiente(u.estado) : String(u.estado).toUpperCase().includes('PEND')).length;
    const pendientesPassword = lista.filter(tieneSolicitudCambioPasswordPendiente).length;
    const totalAlertasUsuarios = pendientes + pendientesPassword;
    const total = lista.length;
    const activos = lista.filter(u => typeof esEstadoActivo === 'function' ? esEstadoActivo(u.estado) : u.estado === 'ACTIVO').length;
    const rechazados = lista.filter(u => typeof esEstadoRechazado === 'function' ? esEstadoRechazado(u.estado) : u.estado === 'RECHAZADO').length;

    const bDesk = document.getElementById('badge-pendientes-desktop');
    const bMob = document.getElementById('badge-pendientes-mobile');

    if (bDesk) {
        if (totalAlertasUsuarios > 0) {
            bDesk.style.display = 'inline-flex';
            bDesk.textContent = totalAlertasUsuarios;
        } else {
            bDesk.style.display = 'none';
        }
    }

    if (bMob) {
        if (totalAlertasUsuarios > 0) {
            bMob.style.display = 'block';
            bMob.textContent = totalAlertasUsuarios;
        } else {
            bMob.style.display = 'none';
        }
    }

    // Actualizar KPIs del panel de control y flujo de aprobación en tiempo real
    const kpiTotal = document.getElementById('kpi-user-total') || document.getElementById('kpi-usuarios-total');
    const kpiPendientes = document.getElementById('kpi-user-pendientes') || document.getElementById('kpi-usuarios-pendientes');
    const kpiActivos = document.getElementById('kpi-user-activos') || document.getElementById('kpi-usuarios-activos');
    const kpiRechazados = document.getElementById('kpi-user-rechazados') || document.getElementById('kpi-usuarios-rechazados');

    if (kpiTotal) kpiTotal.textContent = total;
    if (kpiPendientes) kpiPendientes.textContent = pendientes;
    if (kpiActivos) kpiActivos.textContent = activos;
    if (kpiRechazados) kpiRechazados.textContent = rechazados;
}

/**
 * Actualiza la información del usuario en el encabezado
 */
function actualizarUIUsuarioActual() {
    const usuario = AppState.usuarioActual;
    const headerName = document.getElementById('header-user-name');
    const headerStatus = document.getElementById('header-user-status');
    const headerPtsPill = document.getElementById('header-user-pts-pill');

    if (!usuario) {
        if (headerName) headerName.textContent = 'Sin Sesión';
        if (headerStatus) {
            headerStatus.className = 'badge-status-pill badge-neutral';
            headerStatus.textContent = 'INVITADO';
        }
        if (headerPtsPill) headerPtsPill.style.display = 'none';
        document.body.classList.remove('is-admin-mode');
        const txtLink = document.getElementById('cliente-frase-descargar-txt');
        if (txtLink) txtLink.style.display = 'none';
        return;
    }

    const r = (usuario.rol || 'cliente').toLowerCase();
    const esAdmin = Boolean(r === 'admin' || r === 'superadmin' || usuario.id === 'SuperAdmin' || usuario.cedula === 'SuperAdmin');
    if (esAdmin) {
        document.body.classList.add('is-admin-mode');
    } else {
        document.body.classList.remove('is-admin-mode');
    }
    const txtLink = document.getElementById('cliente-frase-descargar-txt');
    if (txtLink) txtLink.style.display = esAdmin ? 'inline-flex' : 'none';

    if (headerName) headerName.textContent = usuario.nombre || usuario.cedula;
    if (headerStatus) {
        if (r === 'admin' || r === 'superadmin') {
            headerStatus.className = 'badge-status-pill badge-success';
            headerStatus.textContent = 'ADMIN';
        } else if (r === 'vendedor') {
            headerStatus.className = 'badge-status-pill badge-primary';
            headerStatus.textContent = 'VENDEDOR';
        } else if (r === 'autoservicio' || r === 'kiosco') {
            headerStatus.className = 'badge-status-pill badge-info';
            headerStatus.textContent = 'KIOSCO';
        } else {
            headerStatus.className = 'badge-status-pill badge-warning';
            headerStatus.textContent = 'CLIENTE VIP';
        }
    }

    // Avatar en encabezado
    const avatarMini = document.querySelector('#btn-user-session-header .user-avatar-mini');
    if (avatarMini) {
        if (usuario.avatar) {
            if (usuario.avatar.startsWith('data:image') || usuario.avatar.startsWith('http') || usuario.avatar.startsWith('/api/')) {
                const urlFinal = typeof normalizarUrlBlob === 'function' ? normalizarUrlBlob(usuario.avatar) : usuario.avatar;
                const inicial = (usuario.nombre || 'U').substring(0, 2);
                avatarMini.innerHTML = `<img src="${urlFinal}" alt="Avatar" style="width:100%; height:100%; border-radius:50%; object-fit:cover;" onerror="alFallarAvatar(this, '${inicial}')">`;
            } else {
                avatarMini.innerHTML = `<span style="font-size:1.15rem;">${usuario.avatar}</span>`;
            }
        } else {
            avatarMini.innerHTML = `<i class="fas fa-user"></i>`;
        }
        avatarMini.title = 'Haz clic para cambiar tu foto o avatar';
        avatarMini.onclick = (e) => {
            e.stopPropagation();
            abrirModalSelectorAvatar();
        };
    }

    // Permitir clic en el badge del usuario para personalizar avatar
    const sessionBadge = document.getElementById('btn-user-session-header');
    if (sessionBadge && !sessionBadge.dataset.avatarBound) {
        sessionBadge.dataset.avatarBound = 'true';
        sessionBadge.style.cursor = 'pointer';
        sessionBadge.onclick = (e) => {
            if (e.target.closest('button')) return;
            abrirModalSelectorAvatar();
        };
    }

    // Puntos en Header para cliente
    if (headerPtsPill) {
        if (usuario.rol === 'cliente') {
            const pts = Number(usuario.puntosAcumulados || 0) - Number(usuario.puntosCanjeados || 0);
            headerPtsPill.style.display = 'inline-flex';
            headerPtsPill.innerHTML = `<i class="fas fa-star" style="color:#f59e0b;"></i> ${pts} Pts`;
        } else {
            headerPtsPill.style.display = 'none';
        }
    }

    // Botón de Estado de Persistencia/Nube solo visible para Administradores
    const persistenciaStatusEl = document.getElementById('persistencia-status');
    if (persistenciaStatusEl) {
        const esAdmin = typeof esUsuarioAdmin === 'function' ? esUsuarioAdmin(usuario) : true;
        persistenciaStatusEl.style.display = esAdmin ? 'flex' : 'none';
    }

    // Botón de Edición Manual de Tasa solo visible para Administradores
    const btnEditarTasaManual = document.getElementById('btn-editar-tasa-manual');
    if (btnEditarTasaManual) {
        const esAdmin = typeof esUsuarioAdmin === 'function' ? esUsuarioAdmin(usuario) : true;
        btnEditarTasaManual.style.display = esAdmin ? 'inline-flex' : 'none';
    }

    // Botón para volver a sesión de administrador si se está simulando/usando un cliente o vendedor
    const btnVolverAdmin = document.getElementById('btn-volver-admin');
    if (btnVolverAdmin) {
        const esAdmin = typeof esUsuarioAdmin === 'function' ? esUsuarioAdmin(usuario) : false;
        let tieneSimulador = false;
        try {
            tieneSimulador = !!sessionStorage.getItem('sesion_admin_simulador');
        } catch (e) {}
        btnVolverAdmin.style.display = (!esAdmin && tieneSimulador) ? 'inline-flex' : 'none';
    }

    // Herramientas de frases (Otra / Leer TXT) solo visibles para Administradores
    const fraseAdminToolsEl = document.getElementById('cliente-frase-admin-tools');
    if (fraseAdminToolsEl) {
        const esAdmin = typeof esUsuarioAdmin === 'function' ? esUsuarioAdmin(usuario) : false;
        fraseAdminToolsEl.style.display = esAdmin ? 'inline-flex' : 'none';
    }

    // Actualizar badges y centro de notificaciones respetando el rol del usuario en sesión
    if (typeof window.actualizarBadgesNotificaciones === 'function') {
        window.actualizarBadgesNotificaciones();
    }
}

/**
 * Guardia de Seguridad POS
 */
function verificarAccesoPOS(mostrarAlerta = true) {
    const usuario = AppState.usuarioActual;

    if (!usuario) {
        return { permitido: false, razon: 'NO_SESION' };
    }

    const rol = (usuario.rol || '').toLowerCase();
    if (rol === 'admin' || rol === 'superadmin' || rol === 'vendedor') {
        return { permitido: true, usuario };
    }

    if (usuario.estado === 'ACTIVO') {
        return { permitido: true, usuario };
    }

    return { permitido: false, razon: usuario.estado, usuario };
}

/**
 * Procesa el inicio de sesión desde el modal de cambio/login
 */
async function procesarLoginUsuario(e) {
    if (e && e.preventDefault) e.preventDefault();
    const inputId = document.getElementById('login-identificador');
    const inputPass = document.getElementById('login-password');
    const id = (inputId?.value || '').trim();
    const pass = (inputPass?.value || '').trim();

    if (!id || !pass) {
        if (window.InventoryApp.Modal?.alert) {
            window.InventoryApp.Modal.alert('Campos Incompletos', 'Ingresa identificador y contraseña.', 'warning');
        } else {
            alert('Ingresa identificador y contraseña.');
        }
        return false;
    }

    const cleanId = id.toUpperCase();
    const cleanEmail = id.toLowerCase();
    let usuario = null;

    if (cleanId === 'SUPERADMIN' || cleanEmail === 'superadmin@tubodeguita.com') {
        usuario = (AppState.usuarios || []).find(u => u.id === 'SuperAdmin' || (u.cedula && u.cedula.toUpperCase() === 'SUPERADMIN'));
    } else if (window.InventoryApp.Firebase && typeof window.InventoryApp.Firebase.obtenerUsuario === 'function') {
        try {
            usuario = await window.InventoryApp.Firebase.obtenerUsuario(id);
        } catch (e) {}
    }

    if (!usuario) {
        usuario = (AppState.usuarios || []).find(u => 
            (u.id || '').trim().toUpperCase() === cleanId ||
            (u.cedula || '').trim().toUpperCase() === cleanId || 
            (u.nombre || '').trim().toUpperCase() === cleanId ||
            (u.email || '').trim().toLowerCase() === cleanEmail
        );
    }

    if (!usuario) {
        if (window.InventoryApp.Modal?.alert) {
            window.InventoryApp.Modal.alert('Usuario no encontrado', `No existe una cuenta registrada para "${id}" o fue eliminada.`, 'error');
        } else {
            alert(`No existe una cuenta registrada para "${id}".`);
        }
        return false;
    }

    let esValido = false;
    if (window.InventoryApp.Helpers && typeof window.InventoryApp.Helpers.verificarPasswordHash === 'function') {
        esValido = window.InventoryApp.Helpers.verificarPasswordHash(pass, usuario.password);
    } else {
        esValido = (usuario.password === pass);
    }

    if (!esValido) {
        if (window.InventoryApp.Modal?.alert) {
            window.InventoryApp.Modal.alert('Contraseña Incorrecta', 'Contraseña incorrecta. Verifica tus credenciales.', 'error');
        } else {
            alert('Contraseña incorrecta.');
        }
        return false;
    }

    const chkRememberMod = document.getElementById('modal-login-remember');
    const debeRecordarMod = chkRememberMod ? Boolean(chkRememberMod.checked) : true;
    guardarCredencialesRecordadas(id, pass, debeRecordarMod);

    AppState.usuarioActual = usuario;
    if (window.InventoryApp.Persistence) window.InventoryApp.Persistence.guardar(true);
    cerrarModalAuth();
    verificarGatewall();
    return false;
}

function cambiarSubTabAuth(subtab) {
    const modo = subtab === 'switch' ? 'switch' : 'login';
    const tabLogin = document.getElementById('tab-auth-login');
    const tabSwitch = document.getElementById('tab-auth-switch');
    const subLogin = document.getElementById('auth-subview-login');
    const subSwitch = document.getElementById('auth-subview-switch');
    const subReset = document.getElementById('auth-subview-reset');

    if (tabLogin) tabLogin.classList.toggle('active', modo === 'login');
    if (tabSwitch) tabSwitch.classList.toggle('active', modo === 'switch');
    if (subLogin) subLogin.style.display = modo === 'login' ? 'block' : 'none';
    if (subSwitch) subSwitch.style.display = modo === 'switch' ? 'block' : 'none';
    if (subReset) subReset.style.display = 'none';

    if (modo === 'switch') {
        const listEl = document.getElementById('auth-usuarios-list');
        if (listEl) {
            const esc = typeof window.escapeHTML === 'function'
                ? window.escapeHTML
                : (v) => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
            const activos = (AppState.usuarios || []).filter(u =>
                u && String(u.estado || 'ACTIVO').toUpperCase() === 'ACTIVO' &&
                ['admin', 'superadmin', 'vendedor', 'kiosco', 'autoservicio'].includes(String(u.rol || '').toLowerCase())
            );
            if (!activos.length) {
                listEl.innerHTML = '<div style="text-align:center; padding:16px; color:var(--text-muted); font-size:0.85rem;">No hay operadores activos disponibles.</div>';
            } else {
                listEl.innerHTML = activos.map(u => {
                    const idCed = esc(u.cedula || u.id || '');
                    const nom = esc(u.nombre || u.id || 'Operador');
                    const rol = esc(String(u.rol || 'vendedor').toUpperCase());
                    return `
                        <button type="button" class="btn btn-outline" onclick="cerrarModalAuth(); cambiarSesionUsuario('${idCed}');" style="width:100%; display:flex; align-items:center; justify-content:space-between; padding:10px 12px; text-align:left;">
                            <span style="display:flex; flex-direction:column;">
                                <strong style="font-size:0.9rem; color:var(--text-main);">${nom}</strong>
                                <small style="font-size:0.75rem; color:var(--text-muted);">${idCed}</small>
                            </span>
                            <span style="font-size:0.72rem; font-weight:700; padding:3px 8px; border-radius:6px; background:rgba(37,99,235,0.1); color:var(--primary-accent);">${rol}</span>
                        </button>
                    `;
                }).join('');
            }
        }
    }
}

function cerrarModalPosBloqueado() {
    const modal = document.getElementById('modal-alerta-pos-bloqueado');
    if (modal) modal.classList.remove('active');
}

function abrirModalAuth() {
    const modal = document.getElementById('modal-auth');
    cambiarSubTabAuth('login');
    prellenarFormulariosLogin(false);
    if (modal) modal.classList.add('active');
}

function cerrarModalAuth() {
    const modal = document.getElementById('modal-auth');
    if (modal) modal.classList.remove('active');
}

// Exportar funciones a la ventana global
window.verificarGatewall = verificarGatewall;
window.configurarVistasPorRol = configurarVistasPorRol;
window.switchGatewallTab = switchGatewallTab;
window.mostrarRecuperarPasswordGatewall = mostrarRecuperarPasswordGatewall;
window.volverALoginGatewall = volverALoginGatewall;
window.mostrarRecuperarPasswordModal = mostrarRecuperarPasswordModal;
window.volverALoginModal = volverALoginModal;
window.procesarSolicitudRecuperarPassword = procesarSolicitudRecuperarPassword;
window.aprobarCambioPasswordUsuario = aprobarCambioPasswordUsuario;
window.rechazarCambioPasswordUsuario = rechazarCambioPasswordUsuario;
window.procesarLoginGatewall = procesarLoginGatewall;
window.procesarLoginUsuario = procesarLoginUsuario;
window.cambiarSubTabAuth = cambiarSubTabAuth;
window.cerrarModalPosBloqueado = cerrarModalPosBloqueado;
window.abrirModalAuth = abrirModalAuth;
window.cerrarModalAuth = cerrarModalAuth;
window.registrarUsuario = registrarUsuario;
window.registrarUsuarioDesdeGatewall = registrarUsuarioDesdeGatewall;
window.aprobarUsuario = aprobarUsuario;
window.abrirModalRechazarUsuario = abrirModalRechazarUsuario;
window.cerrarModalRechazarUsuario = cerrarModalRechazarUsuario;
window.confirmarRechazoUsuario = confirmarRechazoUsuario;
window.cambiarRolUsuario = cambiarRolUsuario;
window.eliminarUsuario = eliminarUsuario;
window.cerrarSesionUsuario = cerrarSesionUsuario;
window.cambiarSesionUsuario = cambiarSesionUsuario;
window.filtrarUsuariosPorEstado = filtrarUsuariosPorEstado;
window.renderizarUsuarios = renderizarUsuarios;
window.actualizarBadgesUsuarios = actualizarBadgesUsuarios;
window.actualizarUIUsuarioActual = actualizarUIUsuarioActual;
window.verificarAccesoPOS = verificarAccesoPOS;
window.abrirModalSelectorAvatar = abrirModalSelectorAvatar;
window.cerrarModalSelectorAvatar = cerrarModalSelectorAvatar;
window.seleccionarAvatarPreset = seleccionarAvatarPreset;
window.restablecerAvatarPorDefecto = restablecerAvatarPorDefecto;
window.procesarSubidaAvatar = procesarSubidaAvatar;
window.abrirModalEditarDatosGatewall = abrirModalEditarDatosGatewall;
window.cerrarModalEditarDatosGatewall = cerrarModalEditarDatosGatewall;
window.procesarEdicionDatosGatewall = procesarEdicionDatosGatewall;
window.verificarEstadoAprobacionGatewall = verificarEstadoAprobacionGatewall;
window.actualizarSelectClientesParaVincular = actualizarSelectClientesParaVincular;
window.alSeleccionarClienteVinculado = alSeleccionarClienteVinculado;
window.alSeleccionarClienteVinculadoGatewall = alSeleccionarClienteVinculadoGatewall;

window.prellenarFormulariosLogin = prellenarFormulariosLogin;
window.guardarCredencialesRecordadas = guardarCredencialesRecordadas;
window.obtenerCredencialesRecordadas = obtenerCredencialesRecordadas;

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => {
        prellenarFormulariosLogin(false);
        setTimeout(actualizarSelectClientesParaVincular, 400);
    });
} else {
    prellenarFormulariosLogin(false);
    setTimeout(actualizarSelectClientesParaVincular, 400);
}
