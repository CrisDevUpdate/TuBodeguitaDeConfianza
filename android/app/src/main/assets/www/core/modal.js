/**
 * core/modal.js
 * Sistema Centralizado de Modales y Notificaciones Personalizadas
 * "Protocolo Cero-Alert": Reemplaza completamente window.alert, window.confirm y window.prompt
 * con modales interactivos y fluidos construidos directamente en el DOM.
 */

window.InventoryApp = window.InventoryApp || {};

(function() {
    // Inyectar contenedor de modales y toasts en el DOM
    function inicializarDOMModales() {
        if (!document.getElementById('custom-modal-backdrop')) {
            const backdrop = document.createElement('div');
            backdrop.id = 'custom-modal-backdrop';
            backdrop.className = 'custom-modal-backdrop';
            backdrop.style.zIndex = '100000';
            backdrop.innerHTML = `
                <div class="custom-modal-card" id="custom-modal-card">
                    <div class="custom-modal-icon-wrapper" id="custom-modal-icon-wrapper">
                        <i class="fas fa-info" id="custom-modal-icon"></i>
                    </div>
                    <h3 class="custom-modal-title" id="custom-modal-title">Título</h3>
                    <div class="custom-modal-body" id="custom-modal-body">Mensaje</div>
                    <div class="custom-modal-actions" id="custom-modal-actions">
                        <button type="button" class="btn btn-primary" id="custom-modal-btn-confirm">Aceptar</button>
                    </div>
                </div>
            `;
            document.body.appendChild(backdrop);
        }

        if (!document.getElementById('custom-toast-container')) {
            const toastContainer = document.createElement('div');
            toastContainer.id = 'custom-toast-container';
            toastContainer.className = 'custom-toast-container';
            document.body.appendChild(toastContainer);
        }
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', inicializarDOMModales);
    } else {
        inicializarDOMModales();
    }

    // =========================================================================
    // COLA SECUENCIAL DE NOTIFICACIONES TOAST (1 a la vez, con pausa y límite)
    // Evita avalanchas de avisos al abrir la app y protege el rendimiento móvil.
    // =========================================================================
    const TOAST_MAX_QUEUE = 8;
    const TOAST_GAP_MS = 450;
    const TOAST_DEDUP_WINDOW_MS = 3000;
    const toastQueue = [];
    const recentToastMap = new Map();
    let toastActivoEl = null;
    let toastActivoTimer = null;
    let toastGapTimer = null;
    let toastOverflowCount = 0;

    function normalizarClaveToast(mensaje) {
        return String(mensaje || '')
            .replace(/<[^>]*>/g, ' ')
            .replace(/\s+/g, ' ')
            .trim()
            .toLowerCase();
    }

    function descartarTodasLasNotificacionesCola() {
        toastQueue.length = 0;
        toastOverflowCount = 0;
        if (toastGapTimer) {
            clearTimeout(toastGapTimer);
            toastGapTimer = null;
        }
        cerrarToastActual(false);
    }

    function cerrarToastActual(avanzarCola = true) {
        if (toastActivoTimer) {
            clearTimeout(toastActivoTimer);
            toastActivoTimer = null;
        }
        const el = toastActivoEl;
        toastActivoEl = null;

        const programarSiguiente = () => {
            if (!avanzarCola) return;
            if (toastGapTimer) clearTimeout(toastGapTimer);
            toastGapTimer = setTimeout(() => {
                toastGapTimer = null;
                procesarSiguienteToast();
            }, TOAST_GAP_MS);
        };

        if (el && el.parentNode) {
            el.classList.add('toast-fade-out');
            setTimeout(() => {
                if (el.parentNode) el.remove();
                programarSiguiente();
            }, 260);
        } else {
            programarSiguiente();
        }
    }

    function actualizarBadgeColaEnToastActivo() {
        if (!toastActivoEl) return;
        const pendientes = toastQueue.length + toastOverflowCount;
        let meta = toastActivoEl.querySelector('.toast-queue-meta');
        if (pendientes <= 0) {
            if (meta) meta.remove();
            return;
        }
        if (!meta) {
            meta = document.createElement('div');
            meta.className = 'toast-queue-meta';
            toastActivoEl.appendChild(meta);
        }
        meta.innerHTML = `
            <span class="toast-queue-count">+${pendientes} aviso${pendientes === 1 ? '' : 's'} en espera</span>
            <button type="button" class="toast-queue-skip">Omitir todo</button>
        `;
        const skipBtn = meta.querySelector('.toast-queue-skip');
        if (skipBtn) {
            skipBtn.onclick = (e) => {
                e.stopPropagation();
                descartarTodasLasNotificacionesCola();
            };
        }
    }

    function procesarSiguienteToast() {
        if (toastActivoEl || toastGapTimer) return;

        if (toastQueue.length === 0) {
            if (toastOverflowCount > 0) {
                const extra = toastOverflowCount;
                toastOverflowCount = 0;
                toastQueue.push({
                    mensaje: `🔔 Tienes <strong>${extra}</strong> notificación${extra === 1 ? '' : 'es'} adicional${extra === 1 ? '' : 'es'} en tu bandeja.`,
                    tipo: 'info',
                    duracionMs: 4000
                });
            } else {
                return;
            }
        }

        inicializarDOMModales();
        const container = document.getElementById('custom-toast-container');
        if (!container) {
            toastQueue.length = 0;
            toastOverflowCount = 0;
            return;
        }

        const item = toastQueue.shift();
        const hayMasEnCola = (toastQueue.length + toastOverflowCount) > 0;

        // Si hay más avisos esperando, dar un tiempo ágil y cómodo (3.2s - 4.5s) para que fluyan sin atascar
        const rawMs = Number(item.duracionMs) || 3500;
        const duracionEfectiva = hayMasEnCola
            ? Math.min(Math.max(rawMs, 2600), 4500)
            : Math.min(Math.max(rawMs, 2200), 7500);

        const toast = document.createElement('div');
        toast.className = `custom-toast-item toast-${item.tipo || 'info'}`;

        let iconHtml = '<i class="fas fa-info-circle"></i>';
        if (item.tipo === 'success') iconHtml = '<i class="fas fa-check-circle"></i>';
        if (item.tipo === 'warning') iconHtml = '<i class="fas fa-triangle-exclamation"></i>';
        if (item.tipo === 'error' || item.tipo === 'danger') iconHtml = '<i class="fas fa-circle-xmark"></i>';

        toast.innerHTML = `
            <div class="toast-main-row">
                <div class="toast-icon">${iconHtml}</div>
                <div class="toast-text">${item.mensaje}</div>
                <button type="button" class="toast-close" aria-label="Cerrar">&times;</button>
            </div>
            <div class="toast-progress-track">
                <div class="toast-progress-bar" style="animation-duration:${duracionEfectiva}ms;"></div>
            </div>
        `;

        const closeBtn = toast.querySelector('.toast-close');
        if (closeBtn) {
            closeBtn.onclick = (e) => {
                e.stopPropagation();
                cerrarToastActual(true);
            };
        }

        // Si el usuario hace clic en un botón de acción dentro del toast (ej. "Verificar" / "Ver"), cerrarlo suavemente
        toast.addEventListener('click', (e) => {
            if (e.target && e.target.closest('button:not(.toast-close):not(.toast-queue-skip)')) {
                setTimeout(() => cerrarToastActual(true), 120);
            }
        });

        container.innerHTML = '';
        container.appendChild(toast);
        toastActivoEl = toast;
        actualizarBadgeColaEnToastActivo();

        toastActivoTimer = setTimeout(() => {
            cerrarToastActual(true);
        }, duracionEfectiva);
    }

    /**
     * Encola un Toast no bloqueante para mostrarse uno por uno con su propio tiempo
     */
    function showToast(mensaje, tipo = 'info', duracionMs = 3500) {
        if (!mensaje) return;
        const clave = normalizarClaveToast(mensaje);
        const ahora = Date.now();

        // Limpiar entradas vencidas del mapa de deduplicación
        if (recentToastMap.size > 40) {
            for (const [k, ts] of recentToastMap.entries()) {
                if (ahora - ts > TOAST_DEDUP_WINDOW_MS) recentToastMap.delete(k);
            }
        }

        // Deduplicar mensajes idénticos en ráfaga (misma notificación disparada 2 veces)
        if (clave) {
            const ultimoTs = recentToastMap.get(clave);
            if (ultimoTs && (ahora - ultimoTs) < TOAST_DEDUP_WINDOW_MS) {
                return;
            }
            const yaEnCola = toastQueue.some(q => q.clave === clave);
            if (yaEnCola) return;
            recentToastMap.set(clave, ahora);
        }

        if (toastQueue.length >= TOAST_MAX_QUEUE) {
            toastOverflowCount++;
            actualizarBadgeColaEnToastActivo();
            return;
        }

        toastQueue.push({ mensaje, tipo, duracionMs, clave });

        if (!toastActivoEl && !toastGapTimer) {
            procesarSiguienteToast();
        } else {
            actualizarBadgeColaEnToastActivo();
        }
    }

    // Cola secuencial para showAlert (evita que dos alertas modales se pisen entre sí)
    let alertQueuePromise = Promise.resolve();

    /**
     * Muestra un Modal de Alerta personalizado (sustituto de window.alert)
     */
    function showAlert(titulo, mensaje, tipo = 'info') {
        const ejecutar = () => new Promise((resolve) => {
            inicializarDOMModales();
            const backdrop = document.getElementById('custom-modal-backdrop');
            const card = document.getElementById('custom-modal-card');
            const titleEl = document.getElementById('custom-modal-title');
            const bodyEl = document.getElementById('custom-modal-body');
            const iconWrapper = document.getElementById('custom-modal-icon-wrapper');
            const iconEl = document.getElementById('custom-modal-icon');
            const actionsEl = document.getElementById('custom-modal-actions');

            if (!backdrop) {
                console.log(`[Alert: ${tipo}] ${titulo}: ${mensaje}`);
                resolve();
                return;
            }

            // Configurar tipo e ícono
            iconWrapper.className = `custom-modal-icon-wrapper icon-${tipo}`;
            if (tipo === 'success') {
                iconEl.className = 'fas fa-check';
            } else if (tipo === 'warning') {
                iconEl.className = 'fas fa-triangle-exclamation';
            } else if (tipo === 'error' || tipo === 'danger') {
                iconEl.className = 'fas fa-circle-xmark';
            } else {
                iconEl.className = 'fas fa-info';
            }

            titleEl.textContent = titulo || 'Notificación';
            bodyEl.innerHTML = typeof mensaje === 'string' ? mensaje.replace(/\n/g, '<br>') : mensaje;

            actionsEl.innerHTML = `
                <button type="button" class="btn btn-primary" id="custom-modal-btn-confirm" style="min-width: 140px;">
                    Entendido
                </button>
            `;

            const btnConfirm = document.getElementById('custom-modal-btn-confirm');
            const cerrar = () => {
                backdrop.classList.remove('active');
                card.classList.remove('active');
                btnConfirm.removeEventListener('click', cerrar);
                setTimeout(resolve, 180);
            };

            btnConfirm.addEventListener('click', cerrar);
            backdrop.classList.add('active');
            card.classList.add('active');
            btnConfirm.focus();
        });

        alertQueuePromise = alertQueuePromise.then(ejecutar, ejecutar);
        return alertQueuePromise;
    }

    /**
     * Muestra un Modal de Confirmación personalizado (sustituto de window.confirm)
     */
    function showConfirm(titulo, mensaje, opciones = {}) {
        let opts = opciones;
        if (typeof opciones === 'string') {
            opts = { tipo: opciones, isDanger: opciones === 'danger' };
        } else if (typeof opciones !== 'object' || opciones === null) {
            opts = {};
        }

        const {
            confirmText = 'Confirmar',
            cancelText = 'Cancelar',
            isDanger = (opts.tipo === 'danger'),
            tipo = isDanger ? 'danger' : (opts.tipo || 'info')
        } = opts;

        return new Promise((resolve) => {
            inicializarDOMModales();
            const backdrop = document.getElementById('custom-modal-backdrop');
            const card = document.getElementById('custom-modal-card');
            const titleEl = document.getElementById('custom-modal-title');
            const bodyEl = document.getElementById('custom-modal-body');
            const iconWrapper = document.getElementById('custom-modal-icon-wrapper');
            const iconEl = document.getElementById('custom-modal-icon');
            const actionsEl = document.getElementById('custom-modal-actions');

            if (!backdrop) {
                resolve(false);
                return;
            }

            iconWrapper.className = `custom-modal-icon-wrapper icon-${tipo}`;
            if (tipo === 'danger' || isDanger) {
                iconEl.className = 'fas fa-trash-can';
            } else if (tipo === 'warning') {
                iconEl.className = 'fas fa-triangle-exclamation';
            } else {
                iconEl.className = 'fas fa-question';
            }

            titleEl.textContent = titulo || 'Confirmación requerida';
            bodyEl.innerHTML = typeof mensaje === 'string' ? mensaje.replace(/\n/g, '<br>') : mensaje;

            actionsEl.innerHTML = `
                <button type="button" class="btn btn-outline" id="custom-modal-btn-cancel" style="min-width: 120px;">
                    ${cancelText}
                </button>
                <button type="button" class="btn ${isDanger ? 'btn-danger' : 'btn-primary'}" id="custom-modal-btn-confirm" style="min-width: 140px;">
                    ${confirmText}
                </button>
            `;

            const btnCancel = document.getElementById('custom-modal-btn-cancel');
            const btnConfirm = document.getElementById('custom-modal-btn-confirm');

            const handleCancel = () => {
                backdrop.classList.remove('active');
                card.classList.remove('active');
                resolve(false);
            };

            const handleConfirm = () => {
                backdrop.classList.remove('active');
                card.classList.remove('active');
                resolve(true);
            };

            btnCancel.onclick = handleCancel;
            btnConfirm.onclick = handleConfirm;

            backdrop.classList.add('active');
            card.classList.add('active');
            btnConfirm.focus();
        });
    }

    /**
     * Muestra un Modal de Entrada personalizado (sustituto de window.prompt)
     */
    function showPrompt(titulo, mensaje, valorInicial = '', opciones = {}) {
        const {
            placeholder = 'Escribe aquí...',
            inputType = 'text',
            confirmText = 'Aceptar',
            cancelText = 'Cancelar',
            isPassword = false
        } = opciones;

        return new Promise((resolve) => {
            inicializarDOMModales();
            const backdrop = document.getElementById('custom-modal-backdrop');
            const card = document.getElementById('custom-modal-card');
            const titleEl = document.getElementById('custom-modal-title');
            const bodyEl = document.getElementById('custom-modal-body');
            const iconWrapper = document.getElementById('custom-modal-icon-wrapper');
            const iconEl = document.getElementById('custom-modal-icon');
            const actionsEl = document.getElementById('custom-modal-actions');

            if (!backdrop) {
                resolve(null);
                return;
            }

            iconWrapper.className = 'custom-modal-icon-wrapper icon-info';
            iconEl.className = 'fas fa-pen-to-square';

            titleEl.textContent = titulo || 'Ingreso de Información';
            
            const sanitizedMsg = typeof mensaje === 'string' ? mensaje.replace(/\n/g, '<br>') : mensaje;
            bodyEl.innerHTML = `
                <div style="margin-bottom:12px;">${sanitizedMsg}</div>
                <input type="${isPassword ? 'password' : inputType}" id="custom-modal-prompt-input" class="form-control" value="${valorInicial}" placeholder="${placeholder}" style="width:100%; padding:10px 14px; font-size:1rem; border:1px solid var(--border); border-radius:8px; outline:none;" autocomplete="off" />
            `;

            actionsEl.innerHTML = `
                <button type="button" class="btn btn-outline" id="custom-modal-prompt-cancel" style="min-width: 110px;">
                    ${cancelText}
                </button>
                <button type="button" class="btn btn-primary" id="custom-modal-prompt-confirm" style="min-width: 130px;">
                    ${confirmText}
                </button>
            `;

            const inputEl = document.getElementById('custom-modal-prompt-input');
            const btnCancel = document.getElementById('custom-modal-prompt-cancel');
            const btnConfirm = document.getElementById('custom-modal-prompt-confirm');

            const handleCancel = () => {
                backdrop.classList.remove('active');
                card.classList.remove('active');
                resolve(null);
            };

            const handleConfirm = () => {
                const val = inputEl ? inputEl.value : '';
                backdrop.classList.remove('active');
                card.classList.remove('active');
                resolve(val);
            };

            btnCancel.onclick = handleCancel;
            btnConfirm.onclick = handleConfirm;
            inputEl.onkeydown = (e) => {
                if (e.key === 'Enter') handleConfirm();
                if (e.key === 'Escape') handleCancel();
            };

            backdrop.classList.add('active');
            card.classList.add('active');
            setTimeout(() => inputEl && inputEl.focus(), 50);
        });
    }

    // Exponer API en namespace global y de aplicación
    window.InventoryApp.Modal = {
        alert: showAlert,
        confirm: showConfirm,
        prompt: showPrompt,
        toast: showToast
    };

    window.showCustomAlert = showAlert;
    window.showCustomConfirm = showConfirm;
    window.showCustomPrompt = showPrompt;
    window.showCustomToast = showToast;

    // Aliases globales
    window.showToast = showToast;
    window.showAlert = showAlert;
    window.showConfirm = showConfirm;
    window.showPrompt = showPrompt;

    // Graceful overrides de primitivas nativas del navegador para evitar popups nativos
    window.alert = function(msg) {
        let title = 'Notificación del Sistema';
        let tipo = 'info';
        const strMsg = String(msg || '');
        if (strMsg.includes('correctamente') || strMsg.includes('éxito') || strMsg.includes('exitosamente') || strMsg.includes('🎉') || strMsg.includes('🏆') || strMsg.includes('✅')) {
            tipo = 'success';
            title = '¡Operación Exitosa!';
        } else if (strMsg.includes('insuficiente') || strMsg.includes('error') || strMsg.includes('Error') || strMsg.includes('cancelad') || strMsg.includes('⚠️') || strMsg.includes('ATENCIÓN')) {
            tipo = 'warning';
            title = 'Atención Requerida';
        }
        showAlert(title, strMsg, tipo);
    };

    window.confirm = function(msg) {
        console.warn('[Zero-Alert Protocol] Interceptada llamada nativa a window.confirm. Usa window.showCustomConfirm().');
        return false;
    };

    window.prompt = function(msg, def) {
        console.warn('[Zero-Alert Protocol] Interceptada llamada nativa a window.prompt. Usa window.showCustomPrompt().');
        return def || null;
    };

})();
