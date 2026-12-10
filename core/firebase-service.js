/**
 * core/firebase-service.js
 * Servicio de Persistencia y Base de Datos en la Nube con Firebase Firestore (100% Gratuito)
 * 
 * - Sincronización en tiempo real (Cloud Firestore)
 * - Manejo robusto de errores y reconexión automática
 * - Soporte Offline con caché local y conciliación
 * - Operaciones CRUD completas y atómicas para Productos, Ventas, Clientes, Pagos y Auditoría
 */

window.InventoryApp = window.InventoryApp || {};

(function () {
    // Configuración predeterminada de Firebase del proyecto del usuario
    const DEFAULT_FIREBASE_CONFIG = {
        apiKey: "AIzaSyD0_dbHio6HBwmUJZnjRT6yg40SVvkHsfA",
        authDomain: "tubodeguitadeconfianza.firebaseapp.com",
        projectId: "tubodeguitadeconfianza",
        storageBucket: "tubodeguitadeconfianza.firebasestorage.app",
        messagingSenderId: "851659747065",
        appId: "1:851659747065:web:ec596f7ad5abd2dcaf7c28",
        measurementId: "G-EXJDWDC9KQ",
        firestoreDatabaseId: "ai-studio-tubodeguitadecon-7145ac79-a848-43d7-8106-96fe7a2467f8"
    };

    let db = null;
    let auth = null;
    let inicializado = false;
    let syncListeners = [];
    let listenersActivosKey = null;
    let isSaving = false;
    let cloudStatus = 'iniciando'; // 'conectado', 'sincronizando', 'offline', 'error'
    let lastCloudSync = null;
    let isQuotaExhausted = false;
    let quotaCooldownTimer = null;
    let lastSyncAttempt = 0;
    let syncInProgress = false;

    /**
     * Comprueba si un usuario corresponde a un Administrador activo del sistema
     */
    function esUsuarioAdminActivo(usuario) {
        if (!usuario) {
            return false;
        }

        const rol = String(usuario.rol || '').trim().toLowerCase();
        const id = String(usuario.id || usuario.cedula || '').trim().toLowerCase();
        const email = String(usuario.email || '').trim().toLowerCase();
        const estado = String(usuario.estado || 'ACTIVO').trim().toUpperCase();

        const esAdmin = (
            rol === 'admin' ||
            rol === 'superadmin' ||
            rol === 'administrador' ||
            id === 'superadmin' ||
            email === 'superadmin@tubodeguita.com'
        );
        const esActivo = (estado === 'ACTIVO' || !usuario.estado);
        return Boolean(esAdmin && esActivo);
    }

    function esUsuarioVendedorActivo(usuario) {
        if (!usuario) return false;
        const rol = String(usuario.rol || '').trim().toLowerCase();
        const estado = String(usuario.estado || 'ACTIVO').trim().toUpperCase();
        return Boolean((rol === 'vendedor' || rol === 'cajero') && (estado === 'ACTIVO' || !usuario.estado));
    }

    /**
     * Indica si los listeners en tiempo real están activos y conectados para la sesión actual
     */
    function tieneListenersActivos() {
        return Boolean(db && !isQuotaExhausted && syncListeners.length > 0 && listenersActivosKey);
    }

    let audioCtxSingleton = null;
    let audioChimeDataUriSingleton = null;
    let ultimoSonidoTimestamp = 0;

    function getAudioContext() {
        if (!audioCtxSingleton) {
            const AudioCtx = window.AudioContext || window.webkitAudioContext;
            if (AudioCtx) {
                audioCtxSingleton = new AudioCtx();
            }
        }
        return audioCtxSingleton;
    }

    /**
     * Genera un Data URI base64 de un archivo WAV PCM con una campana de dos tonos de alta fidelidad.
     * Funciona como fallback 100% autónomo sin depender de APIs externas ni URLs temporales.
     */
    function getAudioChimeDataUri() {
        if (audioChimeDataUriSingleton) return audioChimeDataUriSingleton;
        try {
            const sampleRate = 22050;
            const duration = 0.58;
            const numSamples = Math.floor(sampleRate * duration);
            const buffer = new ArrayBuffer(44 + numSamples * 2);
            const view = new DataView(buffer);

            const writeString = (offset, str) => {
                for (let i = 0; i < str.length; i++) view.setUint8(offset + i, str.charCodeAt(i));
            };

            writeString(0, 'RIFF');
            view.setUint32(4, 36 + numSamples * 2, true);
            writeString(8, 'WAVE');
            writeString(12, 'fmt ');
            view.setUint32(16, 16, true);
            view.setUint16(20, 1, true); // PCM
            view.setUint16(22, 1, true); // Mono
            view.setUint32(24, sampleRate, true);
            view.setUint32(28, sampleRate * 2, true);
            view.setUint16(32, 2, true);
            view.setUint16(34, 16, true);
            writeString(36, 'data');
            view.setUint32(40, numSamples * 2, true);

            for (let i = 0; i < numSamples; i++) {
                const t = i / sampleRate;
                let sample = 0;
                // Tono 1 (0 a 0.35s): Campana 784 Hz (Sol5) + armónico 1568 Hz
                if (t < 0.35) {
                    sample += 0.55 * Math.sin(2 * Math.PI * 784 * t) * Math.exp(-t * 9);
                    sample += 0.28 * Math.sin(2 * Math.PI * 1568 * t) * Math.exp(-t * 12);
                }
                // Tono 2 (0.12 a 0.58s): Campana de caja registradora 1046.5 Hz (Do6) + armónico 2093 Hz
                if (t >= 0.12) {
                    const t2 = t - 0.12;
                    sample += 0.65 * Math.sin(2 * Math.PI * 1046.5 * t2) * Math.exp(-t2 * 8);
                    sample += 0.32 * Math.sin(2 * Math.PI * 2093 * t2) * Math.exp(-t2 * 11);
                }
                const val = Math.max(-1, Math.min(1, sample));
                view.setInt16(44 + i * 2, Math.round(val * 32767), true);
            }

            const bytes = new Uint8Array(buffer);
            let binary = '';
            const len = bytes.byteLength;
            for (let i = 0; i < len; i++) {
                binary += String.fromCharCode(bytes[i]);
            }
            audioChimeDataUriSingleton = 'data:audio/wav;base64,' + (typeof btoa === 'function' ? btoa(binary) : '');
        } catch (e) {
            console.warn('[Audio] Error al generar Chime Data URI:', e);
        }
        return audioChimeDataUriSingleton;
    }

    // Desbloquear audio automáticamente con cualquier clic, toque o teclado en la ventana
    if (typeof window !== 'undefined') {
        const desbloquearAudio = () => {
            try {
                const ctx = getAudioContext();
                if (ctx && ctx.state === 'suspended') {
                    ctx.resume().catch(() => {});
                }
            } catch (e) {}
        };
        ['click', 'touchstart', 'touchend', 'keydown', 'mousedown', 'pointerdown'].forEach(evt => {
            window.addEventListener(evt, desbloquearAudio, { passive: true, capture: true });
        });
    }

    /**
     * Reproduce el sonido de notificación de campana de dos tonos.
     * REGLA ESTRICTA: Se reproduce EXCLUSIVAMENTE para el Administrador activo.
     */
    function reproducirSonidoNotificacion(forzar = false) {
        // 1. Verificación estricta: Solo el Administrador activo puede escuchar el sonido
        const usuarioSesion = window.AppState?.usuarioActual;
        if (!forzar && !esUsuarioAdminActivo(usuarioSesion)) {
            return;
        }

        // 2. Anti-rebote / throttling (evita ráfagas o campanas simultáneas al abrir la app)
        const ahora = Date.now();
        if (ahora - ultimoSonidoTimestamp < 2500) {
            return;
        }
        ultimoSonidoTimestamp = ahora;

        let sonidoReproducidoWebAudio = false;

        // 3. Método Primario: Síntesis de Alta Fidelidad mediante Web Audio API
        try {
            const ctx = getAudioContext();
            if (ctx) {
                if (ctx.state === 'suspended') {
                    ctx.resume().catch(() => {});
                }

                if (ctx.state === 'running') {
                    const now = ctx.currentTime || 0;
                    const masterGain = ctx.createGain();
                    masterGain.gain.setValueAtTime(0.8, now);
                    masterGain.connect(ctx.destination);

                    // Tono 1: Sol5 (784 Hz)
                    const osc1 = ctx.createOscillator();
                    const gain1 = ctx.createGain();
                    osc1.type = 'sine';
                    osc1.frequency.setValueAtTime(784, now);
                    gain1.gain.setValueAtTime(0.7, now);
                    gain1.gain.exponentialRampToValueAtTime(0.001, now + 0.35);
                    osc1.connect(gain1);
                    gain1.connect(masterGain);
                    osc1.start(now);
                    osc1.stop(now + 0.35);

                    // Armónico tono 1: 1568 Hz
                    const osc1b = ctx.createOscillator();
                    const gain1b = ctx.createGain();
                    osc1b.type = 'sine';
                    osc1b.frequency.setValueAtTime(1568, now);
                    gain1b.gain.setValueAtTime(0.35, now);
                    gain1b.gain.exponentialRampToValueAtTime(0.001, now + 0.3);
                    osc1b.connect(gain1b);
                    gain1b.connect(masterGain);
                    osc1b.start(now);
                    osc1b.stop(now + 0.3);

                    // Tono 2: Do6 (1046.5 Hz) a los 120ms
                    const t2 = now + 0.12;
                    const osc2 = ctx.createOscillator();
                    const gain2 = ctx.createGain();
                    osc2.type = 'sine';
                    osc2.frequency.setValueAtTime(1046.5, t2);
                    gain2.gain.setValueAtTime(0.85, t2);
                    gain2.gain.exponentialRampToValueAtTime(0.001, t2 + 0.55);
                    osc2.connect(gain2);
                    gain2.connect(masterGain);
                    osc2.start(t2);
                    osc2.stop(t2 + 0.55);

                    // Armónico tono 2: 2093 Hz
                    const osc2b = ctx.createOscillator();
                    const gain2b = ctx.createGain();
                    osc2b.type = 'sine';
                    osc2b.frequency.setValueAtTime(2093, t2);
                    gain2b.gain.setValueAtTime(0.4, t2);
                    gain2b.gain.exponentialRampToValueAtTime(0.001, t2 + 0.45);
                    osc2b.connect(gain2b);
                    gain2b.connect(masterGain);
                    osc2b.start(t2);
                    osc2b.stop(t2 + 0.45);

                    sonidoReproducidoWebAudio = true;
                }
            }
        } catch (eWebAudio) {
            console.warn('[Audio] Aviso en WebAudio API:', eWebAudio);
        }

        // 4. Respaldo directo e infalible vía HTML5 Audio Element con WAV Data URI
        if (!sonidoReproducidoWebAudio) {
            try {
                const dataUri = getAudioChimeDataUri();
                if (dataUri) {
                    const audio = new Audio(dataUri);
                    audio.volume = 1.0;
                    const playPromise = audio.play();
                    if (playPromise && typeof playPromise.then === 'function') {
                        playPromise.catch(ePlay => {
                            console.warn('[Audio] Fallback HTML5 Audio play aviso:', ePlay);
                        });
                    }
                }
            } catch (eFallback) {
                console.warn('[Audio] Fallback HTML5 Audio error:', eFallback);
            }
        }
    }

    if (typeof window !== 'undefined') {
        window.reproducirSonidoNotificacion = reproducirSonidoNotificacion;
    }

    /**
     * Calcula la marca de tiempo exacta del próximo reinicio de cuotas gratuitas de Google Firebase (Spark).
     * Las cuotas diarias de Firestore (20,000 escrituras / 50,000 lecturas) se reinician todos los días
     * a medianoche hora del Pacífico (00:00 PST/PDT = 07:00 UTC = 03:00 AM hora de Venezuela).
     */
    function calcularSiguienteReinicioCuota() {
        const ahora = new Date();
        const reinicio = new Date(Date.UTC(ahora.getUTCFullYear(), ahora.getUTCMonth(), ahora.getUTCDate(), 7, 0, 0, 0));
        if (ahora.getTime() >= reinicio.getTime()) {
            reinicio.setUTCDate(reinicio.getUTCDate() + 1);
        }
        return reinicio.getTime();
    }

    /**
     * Comprueba si el límite de cuota sigue vigente de forma persistente en localStorage.
     * Si ya pasaron las 3:00 AM (07:00 UTC), se reactiva automáticamente.
     */
    function verificarEstadoCuotaPersistente() {
        try {
            const reinicioTimestamp = Number(localStorage.getItem('bodeguita_quota_exhausted_until') || 0);
            if (reinicioTimestamp > 0) {
                if (Date.now() < reinicioTimestamp) {
                    isQuotaExhausted = true;
                    return true;
                } else {
                    localStorage.removeItem('bodeguita_quota_exhausted_until');
                    if (typeof sessionStorage !== 'undefined') {
                        sessionStorage.removeItem('bodeguita_quota_exhausted');
                    }
                    isQuotaExhausted = false;
                    return false;
                }
            }
        } catch (e) {}
        return false;
    }

    /**
     * Detecta si un error corresponde al límite de cuota gratuita diaria de Firestore
     */
    function esErrorDeCuota(error) {
        if (!error) return false;
        const code = String(error.code || '');
        const msg = String(error.message || '').toLowerCase();
        return code === 'resource-exhausted' ||
               code.includes('resource-exhausted') ||
               msg.includes('quota exceeded') ||
               msg.includes('resource-exhausted') ||
               msg.includes('quota_exceeded') ||
               msg.includes('maximum backoff');
    }

    /**
     * Maneja el estado de cuota agotada pausando temporalmente las peticiones recurrentes a la nube
     */
    function manejarErrorCuota() {
        const siguienteReinicio = calcularSiguienteReinicioCuota();
        isQuotaExhausted = true;

        try {
            localStorage.setItem('bodeguita_quota_exhausted_until', String(siguienteReinicio));
            if (typeof sessionStorage !== 'undefined') {
                sessionStorage.setItem('bodeguita_quota_exhausted', 'true');
            }
        } catch (e) {}

        console.warn('[Firebase] Cuota diaria de Firestore alcanzada. Desconectando red y operando con persistencia local/IndexedDB protegida. Se reiniciará a las 3:00 AM (07:00 UTC).');
        detenerListenersTiempoReal();
        if (db && typeof db.disableNetwork === 'function') {
            db.disableNetwork().catch(() => {});
        }
        actualizarUIEstadoNube('offline', 'Modo Local (Cuota Firestore protegida - Se reinicia a las 3:00 AM)');

        if (quotaCooldownTimer) clearTimeout(quotaCooldownTimer);
        const msHastaReinicio = Math.max(10000, siguienteReinicio - Date.now());
        quotaCooldownTimer = setTimeout(async () => {
            console.log('[Firebase] ¡Hora de reinicio de cuota alcanzada! Restableciendo conexión a Firestore...');
            try {
                localStorage.removeItem('bodeguita_quota_exhausted_until');
                if (typeof sessionStorage !== 'undefined') {
                    sessionStorage.removeItem('bodeguita_quota_exhausted');
                }
            } catch (e) {}
            isQuotaExhausted = false;
            if (db && typeof db.enableNetwork === 'function') {
                try {
                    await db.enableNetwork();
                    const usuarioSesion = window.AppState?.usuarioActual;
                    if (esUsuarioAdminActivo(usuarioSesion)) {
                        iniciarListenersTiempoReal();
                    }
                } catch (e) {}
            }
        }, msHastaReinicio);
    }

    /**
     * Detiene los listeners en tiempo real para evitar loops de reconexión y sobrecarga del SDK
     */
    function detenerListenersTiempoReal() {
        syncListeners.forEach(unsub => {
            try {
                if (typeof unsub === 'function') unsub();
            } catch (e) {}
        });
        syncListeners = [];
        listenersActivosKey = null;
    }

    /**
     * Elimina propiedades undefined o funciones no serializables para evitar
     * que Firestore rechace escrituras con "Unsupported field value: undefined"
     */
    function sanitizarObjetoParaFirestore(obj) {
        if (obj === null || obj === undefined) return null;
        if (typeof obj !== 'object') return obj;

        if (Array.isArray(obj)) {
            return obj
                .filter(item => item !== undefined)
                .map(item => sanitizarObjetoParaFirestore(item));
        }

        // Si NO es un objeto plano simple (ej: es instancia de FieldValue, Timestamp, Date, etc.)
        // NUNCA deconstruir con Object.entries() porque rompe los centinelas internos del SDK de Firestore
        const esObjetoPlano = Boolean(
            obj && typeof obj === 'object' && !Array.isArray(obj) &&
            (obj.constructor === Object || !obj.constructor)
        );

        if (!esObjetoPlano) {
            return obj;
        }

        const limpio = {};
        for (const [k, v] of Object.entries(obj)) {
            if (v === undefined || typeof v === 'function') {
                continue;
            }
            if (v !== null && typeof v === 'object') {
                limpio[k] = sanitizarObjetoParaFirestore(v);
            } else {
                limpio[k] = v;
            }
        }
        return limpio;
    }

    // Colecciones de Firestore
    const COLLECTIONS = {
        PRODUCTOS: 'productos',
        CLIENTES: 'clientes',
        VENTAS: 'ventas',
        ABONOS: 'abonos',
        TRANSACCIONES: 'transacciones',
        AUDITORIAS: 'auditorias',
        SESIONES_CONTEO: 'sesiones_conteo',
        ELIMINACIONES: 'eliminaciones',
        CLIENTES_ELIMINADOS: 'clientesEliminados',
        CLIENTES_FUSIONADOS: 'clientesFusionados',
        USUARIOS: 'usuarios',
        CANJES: 'canjesPremios',
        CONFIG: 'config',
        PAGOS_POR_VERIFICAR: 'PagosPorVerificar',
        FACTURAS: 'facturas_compras',
        KARDEX: 'kardex_inventario',
        PROVEEDORES: 'proveedores',
        NOTIFICACIONES: 'notifications',
        TURNOS: 'cajas_turnos',
        EGRESOS: 'egresos_caja',
        RESENAS_SUGERENCIAS: 'resenas_sugerencias',
        PEDIDOS_ADELANTADOS: 'pedidos_adelantados'
    };

    /**
     * Obtiene la configuración activa de Firebase (de localStorage o predeterminada)
     */
    function obtenerConfiguracion() {
        try {
            const guardada = localStorage.getItem('bodeguita_firebase_custom_config');
            if (guardada) {
                const parsed = JSON.parse(guardada);
                if (parsed && parsed.apiKey && parsed.projectId) {
                    if (!parsed.firestoreDatabaseId || parsed.firestoreDatabaseId === '(default)') {
                        parsed.firestoreDatabaseId = DEFAULT_FIREBASE_CONFIG.firestoreDatabaseId;
                    }
                    if (!parsed.appId || parsed.appId === '1:851659747065:web:175908dcd4bb4c68af7c28') {
                        parsed.appId = DEFAULT_FIREBASE_CONFIG.appId;
                    }
                    return parsed;
                }
            }
        } catch (e) {
            console.warn('[Firebase] Error leyendo configuración personalizada:', e);
        }
        return DEFAULT_FIREBASE_CONFIG;
    }

    /**
     * Actualiza el indicador visual de estado de la nube en el encabezado
     */
    function actualizarUIEstadoNube(estado, mensajePersonalizado = null) {
        cloudStatus = estado;
        const statusEl = document.getElementById('persistencia-status');
        const badgeEl = document.getElementById('cloud-status-badge');
        const modalBadgeEl = document.getElementById('modal-cloud-status-badge');

        let icono = 'fa-cloud';
        let texto = 'Conectado a la nube (Firestore)';
        let clase = 'cloud-online';
        let modalColorBg = '#dcfce7';
        let modalColorTxt = '#15803d';

        switch (estado) {
            case 'conectado':
                icono = 'fa-cloud-check';
                texto = mensajePersonalizado || 'Nube Conectada (Firestore)';
                clase = 'cloud-online';
                modalColorBg = '#dcfce7';
                modalColorTxt = '#15803d';
                break;
            case 'sincronizando':
                icono = 'fa-rotate fa-spin';
                texto = mensajePersonalizado || 'Guardando en la nube...';
                clase = 'cloud-syncing';
                modalColorBg = '#e0f2fe';
                modalColorTxt = '#0369a1';
                break;
            case 'offline':
                icono = 'fa-cloud-slash';
                texto = mensajePersonalizado || 'Modo Offline (Guardado local)';
                clase = 'cloud-offline';
                modalColorBg = '#f1f5f9';
                modalColorTxt = '#475569';
                break;
            case 'error':
                icono = 'fa-triangle-exclamation';
                texto = mensajePersonalizado || 'Error de conexión Firestore';
                clase = 'cloud-error';
                modalColorBg = '#fee2e2';
                modalColorTxt = '#b91c1c';
                break;
            case 'iniciando':
                icono = 'fa-cloud-arrow-up fa-fade';
                texto = 'Conectando a Firebase...';
                clase = 'cloud-syncing';
                modalColorBg = '#e0f2fe';
                modalColorTxt = '#0369a1';
                break;
        }

        const htmlContent = `<i class="fas ${icono}"></i> <span>${texto}</span>`;

        if (statusEl) {
            statusEl.innerHTML = htmlContent;
            statusEl.className = `persistence-status ${clase}`;
        }
        if (badgeEl) {
            badgeEl.innerHTML = htmlContent;
            badgeEl.className = `cloud-badge ${clase}`;
        }
        if (modalBadgeEl) {
            modalBadgeEl.innerHTML = `<i class="fas ${icono}"></i> ${texto}`;
            modalBadgeEl.style.backgroundColor = modalColorBg;
            modalBadgeEl.style.color = modalColorTxt;
        }
    }

    /**
     * Inicializa el SDK de Firebase y Firestore
     */
    async function inicializarFirebase() {
        if (inicializado && db) return true;

        actualizarUIEstadoNube('iniciando');

        const config = obtenerConfiguracion();

        try {
            if (typeof firebase === 'undefined') {
                console.warn('[Firebase] SDK de Firebase no cargado en window. Intentando modo diferido...');
                actualizarUIEstadoNube('offline', 'SDK Firebase no disponible');
                return false;
            }

            // Inicializar App de Firebase si aún no existe
            let app;
            if (!firebase.apps.length) {
                app = firebase.initializeApp(config);
            } else {
                app = firebase.apps[0];
            }

            // Conectar a la base de datos de Firestore
            try {
                const targetDbId = config.firestoreDatabaseId || DEFAULT_FIREBASE_CONFIG.firestoreDatabaseId;
                if (targetDbId && targetDbId !== '(default)' && typeof app.firestore === 'function') {
                    try {
                        db = app.firestore(targetDbId);
                    } catch (idErr) {
                        console.warn('[Firebase] Aviso al conectar con databaseId:', idErr.message);
                        db = firebase.firestore();
                    }
                } else if (typeof firebase.firestore === 'function') {
                    db = firebase.firestore();
                }
            } catch (dbErr) {
                console.warn('[Firebase] Falló con ID de base de datos específica, usando default:', dbErr.message);
                if (typeof firebase.firestore === 'function') {
                    db = firebase.firestore();
                }
            }

            if (!db && typeof firebase.firestore === 'function') {
                db = firebase.firestore();
            }

            // Autenticación anónima para reglas de seguridad
            if (typeof firebase.auth === 'function') {
                try {
                    auth = firebase.auth();
                    if (!auth.currentUser) {
                        auth.signInAnonymously().catch(authErr => {
                            console.info('[Firebase] Auth anónimo:', authErr.message);
                        });
                    }
                } catch (e) {}
            }

            // Inicializar Firebase Analytics si está disponible y configurado
            if (typeof firebase.analytics === 'function' && config.measurementId) {
                try {
                    firebase.analytics();
                    console.log('[Firebase] Google Analytics inicializado exitosamente (' + config.measurementId + ')');
                } catch (analyticsErr) {
                    console.info('[Firebase] Analytics diferido:', analyticsErr.message);
                }
            }

            // Configurar nivel de log silencioso para evitar mensajes repetitivos de reintento en cuota
            try {
                if (typeof firebase.firestore.setLogLevel === 'function') {
                    firebase.firestore.setLogLevel('silent');
                }
            } catch (e) {}

            // Habilitar persistencia de caché offline si está soportada
            try {
                await db.enablePersistence({ synchronizeTabs: true });
                console.log('[Firebase] Persistencia offline de Firestore habilitada.');
            } catch (persistErr) {
                if (persistErr.code === 'failed-precondition') {
                    console.warn('[Firebase] Múltiples pestañas abiertas, persistencia en pestaña única.');
                } else if (persistErr.code === 'unimplemented') {
                    console.warn('[Firebase] El navegador no soporta persistencia offline.');
                }
            }

            inicializado = true;

            // Comprobar si la cuota ya fue agotada para evitar bombardeo de peticiones fallidas
            if (verificarEstadoCuotaPersistente()) {
                isQuotaExhausted = true;
                if (db && typeof db.disableNetwork === 'function') {
                    db.disableNetwork().catch(() => {});
                }
                actualizarUIEstadoNube('offline', 'Modo Local (Cuota diaria alcanzada - Se reactivará a las 3:00 AM)');
                console.warn('[Firebase] Cuota diaria agotada en sesión previa. Operando con caché local protegida.');
                return true;
            }

            actualizarUIEstadoNube('conectado', 'Nube Conectada (Firestore)');
            console.log('[Firebase] Firestore inicializado exitosamente. Proyecto:', config.projectId);

            // Estrategia anti-duplicación de lecturas (protección de cuota gratuita Spark):
            // - Si hay usuario en sesión, arrancamos directamente los listeners en tiempo real (evitando
            //   hacer un .get() completo justo antes de suscribir onSnapshot sobre las mismas colecciones).
            // - Si es visitante público sin sesión, usamos sincronizarTodoDesdeNube() con caché de 6h (solo catálogo y config).
            const usuarioSesionInit = window.AppState?.usuarioActual;
            if (usuarioSesionInit) {
                iniciarListenersTiempoReal();
                // Turnos y Egresos solo se cargan si el Admin activó el módulo opcional de Caja
                if (esUsuarioAdminActivo(usuarioSesionInit) && AppState.moduloCajaActivo) {
                    Promise.all([
                        obtenerColeccionSegura(COLLECTIONS.TURNOS),
                        obtenerColeccionSegura(COLLECTIONS.EGRESOS)
                    ]).then(([snapTurnos, snapEgresos]) => {
                        if (snapTurnos && !snapTurnos.empty) {
                            AppState.turnosCaja = snapTurnos.docs.map(doc => ({ id: doc.id, ...doc.data() }));
                        }
                        if (snapEgresos && !snapEgresos.empty) {
                            AppState.egresosCaja = snapEgresos.docs.map(doc => ({ id: doc.id, ...doc.data() }));
                        }
                    }).catch(() => {});
                }
            } else {
                await sincronizarTodoDesdeNube();
            }

            // Re-validación ligera al volver a la pestaña:
            // Si los listeners en tiempo real ya están activos, Firestore entrega los cambios automáticamente
            // sin necesidad de re-descargar colecciones enteras cada 20 segundos.
            let lastFocusSync = 0;
            const revalidarEnFoco = () => {
                if (isQuotaExhausted) return;
                const usuarioSesion = window.AppState?.usuarioActual;
                if (!usuarioSesion) return; // Visitantes sin login no revalidan
                if (tieneListenersActivos()) return; // Los listeners en tiempo real ya mantienen todo al día (0 lecturas extra)
                const now = Date.now();
                if (now - lastFocusSync < 300000) return; // Mínimo 5 minutos si no había listeners activos
                lastFocusSync = now;
                iniciarListenersTiempoReal();
            };
            window.addEventListener('focus', revalidarEnFoco);
            document.addEventListener('visibilitychange', () => {
                if (document.visibilityState === 'visible') {
                    revalidarEnFoco();
                }
            });

            // Escuchar cambios de conectividad de red
            window.addEventListener('online', () => {
                if (isQuotaExhausted) return;
                if (tieneListenersActivos()) {
                    // El SDK de Firestore reconecta los listeners activos y descarga solo los cambios (deltas)
                    actualizarUIEstadoNube('conectado', 'Sincronizado en tiempo real');
                    return;
                }
                console.log('[Firebase] Conexión a internet reanudada. Sincronizando con Firestore...');
                actualizarUIEstadoNube('sincronizando', 'Reconectando con la nube...');
                sincronizarTodoDesdeNube().then(() => {
                    actualizarUIEstadoNube('conectado', 'Sincronizado en tiempo real');
                });
            });

            window.addEventListener('offline', () => {
                actualizarUIEstadoNube('offline', 'Modo Offline (Guardado local)');
            });

            return true;
        } catch (error) {
            if (esErrorDeCuota(error)) {
                manejarErrorCuota();
            } else {
                console.error('[Firebase] Error al inicializar Firebase:', error);
                actualizarUIEstadoNube('offline', 'Modo Offline (Base local)');
            }
            return false;
        }
    }

    /**
     * Obtiene una colección de Firestore con respaldo de caché y captura de estado offline
     */
    async function obtenerColeccionSegura(nombreColeccion) {
        if (!db) return null;
        if (isQuotaExhausted) {
            try {
                return await db.collection(nombreColeccion).get({ source: 'cache' });
            } catch (cacheErr) {
                return null;
            }
        }
        try {
            return await db.collection(nombreColeccion).get();
        } catch (err) {
            if (esErrorDeCuota(err)) {
                manejarErrorCuota();
                try {
                    return await db.collection(nombreColeccion).get({ source: 'cache' });
                } catch (cacheErr) {
                    return null;
                }
            }

            const esOffline = err && (
                err.code === 'unavailable' ||
                err.code === 'failed-precondition' ||
                (err.message && (err.message.includes('offline') || err.message.includes('network')))
            );

            if (esOffline) {
                try {
                    return await db.collection(nombreColeccion).get({ source: 'cache' });
                } catch (cacheErr) {
                    return null;
                }
            }
            console.warn(`[Firebase] Aviso al consultar colección "${nombreColeccion}":`, err.message || err);
            return null;
        }
    }

    /**
     * Obtiene un documento de Firestore de forma segura
     */
    async function obtenerDocSeguro(nombreColeccion, docId) {
        if (!db) return null;
        if (isQuotaExhausted) {
            try {
                return await db.collection(nombreColeccion).doc(docId).get({ source: 'cache' });
            } catch (cacheErr) {
                return null;
            }
        }
        try {
            return await db.collection(nombreColeccion).doc(docId).get();
        } catch (err) {
            if (esErrorDeCuota(err)) {
                manejarErrorCuota();
            }
            try {
                return await db.collection(nombreColeccion).doc(docId).get({ source: 'cache' });
            } catch (cacheErr) {
                return null;
            }
        }
    }

    /**
     * Sincroniza todos los datos desde Firestore a la memoria local de la app
     * Implementa estrategia Cache-First para clientes y elimina escrituras automáticas innecesarias
     */
    async function sincronizarTodoDesdeNube(forzar = false) {
        if (!db) return false;

        // Comprobar si la cuota ya fue agotada
        if (isQuotaExhausted || (typeof sessionStorage !== 'undefined' && sessionStorage.getItem('bodeguita_quota_exhausted') === 'true')) {
            isQuotaExhausted = true;
            actualizarUIEstadoNube('offline', 'Modo Local (Cuota Firestore protegida)');
            return true;
        }

        const now = Date.now();
        const usuarioSesion = window.AppState?.usuarioActual;
        const esAdmin = esUsuarioAdminActivo(usuarioSesion);

        if (syncInProgress) {
            return true;
        }

        // Anti-ráfaga general: mínimo 30s entre sincronizaciones salvo que sea forzada por usuario (mínimo 6s)
        if (!forzar && (now - lastSyncAttempt < 30000)) {
            return true;
        }
        if (forzar && (now - lastSyncAttempt < 6000)) {
            return true;
        }
        lastSyncAttempt = now;
        syncInProgress = true;

        // 🛡️ ESTRATEGIA PARA VISITANTES PÚBLICOS SIN SESIÓN
        // Si no hay usuario logueado en la app, únicamente se requiere catálogo y config
        if (!forzar && !usuarioSesion) {
            // Intentar restaurar desde caché persistente si la memoria está vacía
            if (!Array.isArray(AppState.productos) || AppState.productos.length === 0) {
                try {
                    const rawP = localStorage.getItem('bodeguita_client_cache_prods_v2');
                    if (rawP) {
                        const parsedP = JSON.parse(rawP);
                        if (Array.isArray(parsedP) && parsedP.length > 0) AppState.productos = parsedP;
                    }
                    const rawC = localStorage.getItem('bodeguita_client_cache_config_v2');
                    if (rawC) {
                        const parsedC = JSON.parse(rawC);
                        if (parsedC && typeof parsedC === 'object') {
                            if (parsedC.premioMes) AppState.premioMes = parsedC.premioMes;
                            const winterCache = typeof parsedC.temporadaInviernoActiva === 'boolean'
                                ? parsedC.temporadaInviernoActiva
                                : (typeof parsedC.isWinterMode === 'boolean' ? parsedC.isWinterMode : null);
                            if (winterCache !== null) {
                                if (typeof window.aplicarEstadoModoInvierno === 'function') window.aplicarEstadoModoInvierno(winterCache);
                                else { AppState.temporadaInviernoActiva = winterCache; AppState.isWinterMode = winterCache; }
                            }
                            if (typeof parsedC.moduloResenasActivo === 'boolean') {
                                AppState.moduloResenasActivo = parsedC.moduloResenasActivo;
                                try { localStorage.setItem('bodeguita_modulo_resenas_activo', String(parsedC.moduloResenasActivo)); } catch (_) {}
                            }
                            if (Array.isArray(parsedC.cuentasBancarias)) AppState.cuentasBancarias = parsedC.cuentasBancarias;
                            if (parsedC.telefonoWhatsApp) AppState.telefonoWhatsApp = parsedC.telefonoWhatsApp;
                        }
                    }
                    if (typeof window.aplicarVisibilidadModuloResenas === 'function') {
                        window.aplicarVisibilidadModuloResenas();
                    }
                } catch (e) {}
            }

            const lastClientSync = Number(localStorage.getItem('bodeguita_last_client_sync') || 0);
            const prodsCargados = Array.isArray(AppState.productos) && AppState.productos.length > 0;
            if (prodsCargados && (isQuotaExhausted || (now - lastClientSync < 6 * 60 * 60 * 1000))) {
                actualizarUIEstadoNube('conectado', 'Catálogo cargado (Caché local)');
                refrescarTodasLasVistas();
                syncInProgress = false;
                return true;
            }
        }

        // Si es visitante público sin sesión que descarga por primera vez: SOLO lee PRODUCTOS y CONFIG
        if (!usuarioSesion) {
            actualizarUIEstadoNube('sincronizando', 'Cargando catálogo...');
            try {
                const [snapProds, snapConfig] = await Promise.all([
                    obtenerColeccionSegura(COLLECTIONS.PRODUCTOS),
                    obtenerDocSeguro(COLLECTIONS.CONFIG, 'global')
                ]);

                if (snapProds && !snapProds.empty) {
                    AppState.productos = snapProds.docs.map(doc => {
                        const data = doc.data() || {};
                        const id = doc.id;
                        const prodLocal = (AppState.productos || []).find(p => p.id === id);
                        const stockVal = Number(data.stock) || 0;
                        const rawImg = data.imagen || prodLocal?.imagen || '';
                        const imgFinal = (typeof normalizarUrlBlob === 'function' && rawImg) ? normalizarUrlBlob(rawImg) : rawImg;
                        return { id, ...data, stock: stockVal, imagen: imgFinal };
                    });
                    try {
                        localStorage.setItem('bodeguita_client_cache_prods_v2', JSON.stringify(AppState.productos));
                    } catch (e) {}
                }
                if (snapConfig && snapConfig.exists) {
                    const cfg = snapConfig.data() || {};
                    if (cfg.premioMes) AppState.premioMes = cfg.premioMes;
                    const winterPub = typeof cfg.temporadaInviernoActiva === 'boolean'
                        ? cfg.temporadaInviernoActiva
                        : (typeof cfg.isWinterMode === 'boolean'
                            ? cfg.isWinterMode
                            : (cfg.premioMes ? (cfg.premioMes.estado === 'INVIERNO' || cfg.premioMes.temporadaActiva === false) : null));
                    if (winterPub !== null) {
                        if (typeof window.aplicarEstadoModoInvierno === 'function') window.aplicarEstadoModoInvierno(winterPub);
                        else { AppState.temporadaInviernoActiva = winterPub; AppState.isWinterMode = winterPub; }
                    }
                    if (typeof cfg.exigirTurnoVendedor === 'boolean') AppState.exigirTurnoVendedor = cfg.exigirTurnoVendedor;
                    if (typeof cfg.moduloCajaActivo === 'boolean') {
                        AppState.moduloCajaActivo = cfg.moduloCajaActivo;
                        try { localStorage.setItem('bodeguita_modulo_caja_activo', String(cfg.moduloCajaActivo)); } catch (_) {}
                    }
                    if (typeof cfg.moduloResenasActivo === 'boolean') {
                        AppState.moduloResenasActivo = cfg.moduloResenasActivo;
                        try { localStorage.setItem('bodeguita_modulo_resenas_activo', String(cfg.moduloResenasActivo)); } catch (_) {}
                    } else {
                        AppState.moduloResenasActivo = false;
                        try { localStorage.setItem('bodeguita_modulo_resenas_activo', 'false'); } catch (_) {}
                    }
                    if (typeof window.aplicarVisibilidadModuloResenas === 'function') {
                        window.aplicarVisibilidadModuloResenas();
                    }
                    if (window.InventoryApp?.CajaTurnos?.actualizarBadgesTurno) {
                        window.InventoryApp.CajaTurnos.actualizarBadgesTurno();
                    }
                    if (Array.isArray(cfg.cuentasBancarias)) AppState.cuentasBancarias = cfg.cuentasBancarias;
                    if (cfg.telefonoWhatsApp) AppState.telefonoWhatsApp = cfg.telefonoWhatsApp;
                    if (Array.isArray(cfg.categoriasPersonalizadas)) AppState.categoriasPersonalizadas = cfg.categoriasPersonalizadas;
                    try {
                        localStorage.setItem('bodeguita_client_cache_config_v2', JSON.stringify(cfg));
                    } catch (e) {}
                }

                localStorage.setItem('bodeguita_last_client_sync', String(now));
                if (window.InventoryApp && window.InventoryApp.Persistence) {
                    window.InventoryApp.Persistence.guardar(false);
                }
                refrescarTodasLasVistas();
                actualizarUIEstadoNube('conectado', 'Catálogo actualizado');
                syncInProgress = false;
                return true;
            } catch (cliErr) {
                if (esErrorDeCuota(cliErr)) manejarErrorCuota();
                syncInProgress = false;
                return true;
            }
        }

        actualizarUIEstadoNube('sincronizando', 'Sincronizando con la nube...');

        try {
            const cajaActiva = Boolean(AppState.moduloCajaActivo);
            const promesas = [
                obtenerColeccionSegura(COLLECTIONS.PRODUCTOS),
                obtenerColeccionSegura(COLLECTIONS.CLIENTES),
                obtenerColeccionSegura(COLLECTIONS.VENTAS),
                obtenerColeccionSegura(COLLECTIONS.ABONOS),
                esAdmin ? obtenerColeccionSegura(COLLECTIONS.USUARIOS) : Promise.resolve(null),
                obtenerColeccionSegura(COLLECTIONS.CANJES),
                obtenerDocSeguro(COLLECTIONS.CONFIG, 'global'),
                esAdmin ? obtenerColeccionSegura(COLLECTIONS.PAGOS_POR_VERIFICAR) : Promise.resolve(null),
                obtenerColeccionSegura(COLLECTIONS.NOTIFICACIONES),
                obtenerColeccionSegura(COLLECTIONS.RESENAS_SUGERENCIAS)
            ];

            if (esAdmin) {
                promesas.push(
                    obtenerColeccionSegura(COLLECTIONS.TRANSACCIONES),
                    obtenerColeccionSegura(COLLECTIONS.AUDITORIAS),
                    obtenerColeccionSegura(COLLECTIONS.ELIMINACIONES),
                    obtenerColeccionSegura(COLLECTIONS.CLIENTES_ELIMINADOS),
                    obtenerColeccionSegura(COLLECTIONS.FACTURAS),
                    obtenerColeccionSegura(COLLECTIONS.KARDEX),
                    obtenerColeccionSegura(COLLECTIONS.PROVEEDORES),
                    cajaActiva ? obtenerColeccionSegura(COLLECTIONS.TURNOS) : Promise.resolve(null),
                    cajaActiva ? obtenerColeccionSegura(COLLECTIONS.EGRESOS) : Promise.resolve(null),
                    obtenerColeccionSegura(COLLECTIONS.SESIONES_CONTEO)
                );
            }

            const resultados = await Promise.all(promesas);
            const snapProds = resultados[0];
            const snapCli = resultados[1];
            const snapVentas = resultados[2];
            const snapAbonos = resultados[3];
            const snapUsuarios = resultados[4];
            const snapCanjes = resultados[5];
            const snapConfig = resultados[6];
            const snapPagosPorVerificar = resultados[7];
            const snapNotificaciones = resultados[8];
            const snapResenas = resultados[9];

            const snapTx = esAdmin ? resultados[10] : null;
            const snapAud = esAdmin ? resultados[11] : null;
            const snapElim = esAdmin ? resultados[12] : null;
            const snapCliElim = esAdmin ? resultados[13] : null;
            const snapFacturas = esAdmin ? resultados[14] : null;
            const snapKardex = esAdmin ? resultados[15] : null;
            const snapProveedores = esAdmin ? resultados[16] : null;
            const snapTurnos = esAdmin ? resultados[17] : null;
            const snapEgresos = esAdmin ? resultados[18] : null;
            const snapSesionesConteo = esAdmin ? resultados[19] : null;

            // Si no se pudo obtener ninguna respuesta (ej: offline sin caché aún), mantenemos estado local
            const algunoRespondio = snapProds !== null || snapCli !== null || snapVentas !== null || snapAbonos !== null || snapTx !== null || snapUsuarios !== null;
            if (!algunoRespondio) {
                console.info('[Firebase] Firestore en modo sin conexión o conectando en segundo plano. Utilizando datos locales.');
                actualizarUIEstadoNube('offline', 'Modo Offline (Caché local activa)');
                return true;
            }

            // Aplicar de forma fiel y directa los datos de la nube (SIN ESCRITURAS AUTOMÁTICAS EN BUCLE)
            if (snapProds && !snapProds.empty) {
                AppState.productos = snapProds.docs.map(doc => {
                    const data = doc.data() || {};
                    const id = doc.id;
                    const prodLocal = (AppState.productos || []).find(p => p.id === id);
                    const stockVal = Number(data.stock) || 0;
                    const rawImg = data.imagen || prodLocal?.imagen || '';
                    const imgFinal = (typeof normalizarUrlBlob === 'function' && rawImg) ? normalizarUrlBlob(rawImg) : rawImg;
                    return { id, ...data, stock: stockVal, imagen: imgFinal };
                });
            }

            if (snapCliElim && !snapCliElim.empty) {
                AppState.clientesEliminados = snapCliElim.docs.map(doc => ({ id: doc.id, ...doc.data() }));
            }

            if (snapCli && !snapCli.empty) {
                let loadedClients = snapCli.docs.map(doc => ({ id: doc.id, ...doc.data() }));
                // Preservar datos locales esenciales (deudaInicialUSD o clientes locales no sincronizados)
                (Array.isArray(AppState.clientes) ? AppState.clientes : []).forEach(localC => {
                    if (!localC || !localC.id) return;
                    const found = loadedClients.find(c => c.id === localC.id);
                    if (found) {
                        if (typeof localC.deudaInicialUSD === 'number' && typeof found.deudaInicialUSD !== 'number') {
                            found.deudaInicialUSD = localC.deudaInicialUSD;
                        }
                    } else {
                        loadedClients.push(localC);
                    }
                });

                const eliminados = Array.isArray(AppState.clientesEliminados) ? AppState.clientesEliminados : [];
                const checkElim = (typeof window !== 'undefined' && typeof window.esClienteEliminadoOExcluido === 'function')
                    ? window.esClienteEliminadoOExcluido
                    : (typeof esClienteEliminadoOExcluido === 'function'
                        ? esClienteEliminadoOExcluido
                        : (c, list) => {
                            const idClean = String(c?.id || c?.cedula || '').trim().toUpperCase();
                            const nomClean = String(c?.nombre || '').trim().toLowerCase();
                            return (list || []).some(e => {
                                const eIdClean = String(e?.id || e?.cedula || '').trim().toUpperCase();
                                const eNom = String(e?.nombre || '').trim().toLowerCase();
                                return (idClean && eIdClean && idClean === eIdClean) || (nomClean && eNom && nomClean === eNom);
                            });
                        });

                // Purgar de loadedClients cualquier cliente que haya sido eliminado
                loadedClients = loadedClients.filter(c => !checkElim(c, eliminados));

                if (typeof CLIENTES_OFICIALES !== 'undefined' && Array.isArray(CLIENTES_OFICIALES)) {
                    CLIENTES_OFICIALES.forEach(co => {
                        if (checkElim(co, eliminados)) return;

                        const idCoUpper = String(co.id || '').toUpperCase();
                        const fueAbsorbido = loadedClients.some(c => 
                            (c.id === '27611440' && (idCoUpper === 'CLI-025' || co.cedula === '27611440')) ||
                            (Array.isArray(c.codigosAnteriores) && c.codigosAnteriores.map(x => String(x).toUpperCase()).includes(idCoUpper)) ||
                            (c.codigoOficial && String(c.codigoOficial).toUpperCase() === idCoUpper)
                        );
                        if (fueAbsorbido) return;

                        const found = loadedClients.find(c => 
                            c.id === co.id || 
                            (co.cedula && (c.cedula === co.cedula || c.id === co.cedula)) ||
                            (c.codigoOficial && co.id && c.codigoOficial === co.id) ||
                            (c.nombre && c.nombre.trim().toLowerCase() === co.nombre.trim().toLowerCase())
                        );
                        if (!found) {
                            loadedClients.push(JSON.parse(JSON.stringify(co)));
                        } else if (co.deudaUSD > 0 && found.deudaUSD === undefined && found.deudaInicialUSD === undefined) {
                            found.deudaUSD = co.deudaUSD;
                            found.deudaInicialUSD = co.deudaInicialUSD;
                        }
                    });
                }
                AppState.clientes = loadedClients;
                if (window.InventoryApp && window.InventoryApp.Persistence) {
                    window.InventoryApp.Persistence.guardar(false);
                }
            }

            if (snapVentas && !snapVentas.empty) {
                const cloudVentas = snapVentas.docs
                    .map(doc => ({ id: doc.id, ...doc.data() }))
                    .filter(v => v.id && v.id !== 'PagosPorVerificar' && v.id !== 'app_state' && v.id !== 'config');
                const cloudIds = new Set(cloudVentas.map(v => String(v.id)));

                // Conservar cargos manuales y ventas locales que aún no hayan impactado en la nube
                const localExtras = (Array.isArray(AppState.ventas) ? AppState.ventas : [])
                    .filter(v => v && v.id && !cloudIds.has(String(v.id)));

                AppState.ventas = [...cloudVentas, ...localExtras];
                if (typeof window.normalizarTodasLasVentas === 'function') {
                    window.normalizarTodasLasVentas();
                }
                if (typeof VENTAS_INICIALES_FIADOS !== 'undefined' && Array.isArray(VENTAS_INICIALES_FIADOS)) {
                    VENTAS_INICIALES_FIADOS.forEach(vf => {
                        const exists = AppState.ventas.some(v => v.id === vf.id || (v.clienteId === vf.clienteId && (String(v.id).startsWith('V_FIADO_') || (Array.isArray(v.items) && v.items.some(i => i.productoId === 'SALDO_INICIAL')))));
                        if (!exists) {
                            AppState.ventas.push(JSON.parse(JSON.stringify(vf)));
                        }
                    });
                }
                if (window.InventoryApp && window.InventoryApp.Persistence) {
                    window.InventoryApp.Persistence.guardar(false);
                }
            }

            if (snapAbonos && !snapAbonos.empty) {
                AppState.abonos = snapAbonos.docs.map(doc => ({ id: doc.id, ...doc.data() }));
            }

            if (snapTx && !snapTx.empty) {
                AppState.transacciones = snapTx.docs.map(doc => ({ id: doc.id, ...doc.data() }));
            }

            if (snapAud && !snapAud.empty) {
                AppState.auditorias = snapAud.docs.map(doc => ({ id: doc.id, ...doc.data() }));
            }

            if (snapSesionesConteo) {
                const cloudSesiones = snapSesionesConteo.docs.map(doc => ({ id: doc.id, ...doc.data(), sincronizadoNube: true }));
                const mapSes = new Map();
                cloudSesiones.forEach(s => { if (s && s.id) mapSes.set(String(s.id), s); });
                // Preservar sesiones locales aún pendientes de subir y subirlas automáticamente
                let localesSes = Array.isArray(AppState.sesionesConteo) ? AppState.sesionesConteo : [];
                if (localesSes.length === 0) {
                    try {
                        const rawSC = localStorage.getItem('bodeguita_sesiones_conteo_v1');
                        if (rawSC) {
                            const parsedSC = JSON.parse(rawSC);
                            if (Array.isArray(parsedSC)) localesSes = parsedSC;
                        }
                    } catch (_) {}
                }
                localesSes.forEach(localS => {
                    if (localS && localS.id && !mapSes.has(String(localS.id)) && localS.sincronizadoNube !== true) {
                        mapSes.set(String(localS.id), localS);
                        guardarSesionConteoCloud(localS).catch(() => {});
                    }
                });
                AppState.sesionesConteo = Array.from(mapSes.values()).sort((a, b) => {
                    const ta = new Date(a.fechaCreacion || a.fecha || 0).getTime() || 0;
                    const tb = new Date(b.fechaCreacion || b.fecha || 0).getTime() || 0;
                    return tb - ta;
                });
                try {
                    localStorage.setItem('bodeguita_sesiones_conteo_v1', JSON.stringify(AppState.sesionesConteo));
                } catch (_) {}
            }

            if (snapElim && !snapElim.empty) {
                AppState.eliminaciones = snapElim.docs.map(doc => ({ id: doc.id, ...doc.data() }));
            }

            if (snapCliElim && !snapCliElim.empty) {
                AppState.clientesEliminados = snapCliElim.docs.map(doc => ({ id: doc.id, ...doc.data() }));
            }

            if (snapFacturas && !snapFacturas.empty) {
                AppState.facturasCompras = snapFacturas.docs.map(doc => ({ id: doc.id, ...doc.data() }));
            }

            if (snapKardex && !snapKardex.empty) {
                AppState.kardex = snapKardex.docs.map(doc => ({ id: doc.id, ...doc.data() }));
            }

            if (snapProveedores && !snapProveedores.empty) {
                AppState.proveedores = snapProveedores.docs.map(doc => ({ id: doc.id, ...doc.data() }));
                if (!Array.isArray(AppState.proveedoresFrecuentes)) AppState.proveedoresFrecuentes = [];
                AppState.proveedores.forEach(p => {
                    if (p && p.nombre && !AppState.proveedoresFrecuentes.includes(p.nombre)) {
                        AppState.proveedoresFrecuentes.push(p.nombre);
                    }
                });
            }

            if (snapTurnos && !snapTurnos.empty) {
                AppState.turnosCaja = snapTurnos.docs.map(doc => ({ id: doc.id, ...doc.data() }));
                const activo = AppState.turnosCaja.find(t => t.estado === 'ABIERTO');
                if (activo) AppState.turnoActivo = activo;
            }

            if (snapEgresos && !snapEgresos.empty) {
                AppState.egresosCaja = snapEgresos.docs.map(doc => ({ id: doc.id, ...doc.data() }));
            }

            if (snapUsuarios && !snapUsuarios.empty) {
                const cloudUsuarios = snapUsuarios.docs.map(doc => ({ id: doc.id, ...doc.data() }));
                const mapUsuarios = new Map();
                cloudUsuarios.forEach(u => mapUsuarios.set(String(u.id || u.cedula).toUpperCase(), u));
                (AppState.usuarios || []).forEach(localU => {
                    const k = String(localU.id || localU.cedula).toUpperCase();
                    if (!mapUsuarios.has(k)) {
                        mapUsuarios.set(k, localU);
                    }
                });
                AppState.usuarios = Array.from(mapUsuarios.values());
            }

            // Sincronizar regla de negocio: Cada usuario creado es automáticamente un cliente
            if (typeof asegurarSincronizacionUsuariosAClientes === 'function') {
                asegurarSincronizacionUsuariosAClientes(false);
            }

            if (snapCanjes && !snapCanjes.empty) {
                AppState.canjesPremios = snapCanjes.docs.map(doc => ({ id: doc.id, ...doc.data() }));
            }

            if (snapConfig && snapConfig.exists) {
                const cfg = snapConfig.data() || {};
                if (cfg.nextProductSequence) AppState.nextProductSequence = cfg.nextProductSequence;
                if (cfg.premioMes) AppState.premioMes = cfg.premioMes;
                if (Array.isArray(cfg.ciclosRecuperacion)) AppState.ciclosRecuperacion = cfg.ciclosRecuperacion;
                if (cfg.cicloRecuperacionActual) AppState.cicloRecuperacionActual = cfg.cicloRecuperacionActual;
                const winterFull = typeof cfg.temporadaInviernoActiva === 'boolean'
                    ? cfg.temporadaInviernoActiva
                    : (typeof cfg.isWinterMode === 'boolean'
                        ? cfg.isWinterMode
                        : (cfg.premioMes ? (cfg.premioMes.estado === 'INVIERNO' || cfg.premioMes.temporadaActiva === false) : null));
                if (winterFull !== null) {
                    if (typeof window.aplicarEstadoModoInvierno === 'function') window.aplicarEstadoModoInvierno(winterFull);
                    else { AppState.temporadaInviernoActiva = winterFull; AppState.isWinterMode = winterFull; }
                }
                if (typeof cfg.exigirTurnoVendedor === 'boolean') AppState.exigirTurnoVendedor = cfg.exigirTurnoVendedor;
                if (typeof cfg.moduloCajaActivo === 'boolean') {
                    AppState.moduloCajaActivo = cfg.moduloCajaActivo;
                    try { localStorage.setItem('bodeguita_modulo_caja_activo', String(cfg.moduloCajaActivo)); } catch (_) {}
                }
                if (typeof cfg.moduloResenasActivo === 'boolean') {
                    AppState.moduloResenasActivo = cfg.moduloResenasActivo;
                    try { localStorage.setItem('bodeguita_modulo_resenas_activo', String(cfg.moduloResenasActivo)); } catch (_) {}
                } else {
                    AppState.moduloResenasActivo = false;
                    try { localStorage.setItem('bodeguita_modulo_resenas_activo', 'false'); } catch (_) {}
                }
                if (typeof window.aplicarVisibilidadModuloResenas === 'function') {
                    window.aplicarVisibilidadModuloResenas();
                }
                if (window.InventoryApp?.CajaTurnos?.actualizarBadgesTurno) {
                    window.InventoryApp.CajaTurnos.actualizarBadgesTurno();
                }
                if (cfg.treeProgress) AppState.treeProgress = cfg.treeProgress;
                if (Array.isArray(cfg.cuentasBancarias)) AppState.cuentasBancarias = cfg.cuentasBancarias;
                if (cfg.telefonoWhatsApp) AppState.telefonoWhatsApp = cfg.telefonoWhatsApp;
                if (Array.isArray(cfg.categoriasPersonalizadas)) AppState.categoriasPersonalizadas = cfg.categoriasPersonalizadas;
            }

            if (snapPagosPorVerificar && !snapPagosPorVerificar.empty) {
                const pagos = [];
                snapPagosPorVerificar.docs.forEach(doc => {
                    const data = doc.data() || {};
                    if (Array.isArray(data.pagos)) {
                        data.pagos.forEach(p => { if (p && p.id) pagos.push(p); });
                    }
                    pagos.push({ id: doc.id, ...data });
                });
                AppState.pagosPorVerificar = pagos;
            }

            if (snapNotificaciones && !snapNotificaciones.empty) {
                const cloudNotifs = snapNotificaciones.docs.map(doc => ({ id: doc.id, ...doc.data() }));
                const mapNotifs = new Map();
                (AppState.notificaciones || []).forEach(n => { if (n && n.id) mapNotifs.set(n.id, n); });
                cloudNotifs.forEach(cn => {
                    mapNotifs.set(cn.id, { ...(mapNotifs.get(cn.id) || {}), ...cn });
                });
                AppState.notificaciones = Array.from(mapNotifs.values()).sort((a,b) => (b.timestamp || 0) - (a.timestamp || 0));
                if (typeof actualizarBadgesNotificaciones === 'function') {
                    actualizarBadgesNotificaciones();
                }
            }

            if (snapResenas && !snapResenas.empty) {
                const cloudResenas = snapResenas.docs.map(doc => ({ id: doc.id, ...doc.data(), sincronizadoNube: true }));
                const mapRes = new Map();
                cloudResenas.forEach(r => { if (r && r.id) mapRes.set(r.id, r); });
                // Preservar reseñas locales aún pendientes de subir y subirlas automáticamente
                (AppState.resenasSugerencias || []).forEach(localR => {
                    if (localR && localR.id && !mapRes.has(localR.id) && localR.sincronizadoNube === false) {
                        mapRes.set(localR.id, localR);
                        guardarResenaSugerenciaCloud(localR).catch(() => {});
                    }
                });
                AppState.resenasSugerencias = Array.from(mapRes.values()).sort((a, b) => Number(b.timestamp || 0) - Number(a.timestamp || 0));
                try {
                    localStorage.setItem('bodeguita_cache_resenas_v1', JSON.stringify(AppState.resenasSugerencias));
                } catch (_) {}
                if (typeof actualizarBadgeResenasAdmin === 'function') {
                    actualizarBadgeResenasAdmin();
                }
            }

            if (window.InventoryApp.Persistence && typeof window.InventoryApp.Persistence.asegurarUsuarioAdminInicial === 'function') {
                window.InventoryApp.Persistence.asegurarUsuarioAdminInicial();
            }

            // Si la colección de usuarios en Firestore no tiene SuperAdmin, solo guardar SuperAdmin si el usuario activo es administrador
            if (snapUsuarios && snapUsuarios.empty && db && esAdmin) {
                const superAdmin = (AppState.usuarios || []).find(u => u.id === 'SuperAdmin');
                if (superAdmin) {
                    db.collection(COLLECTIONS.USUARIOS).doc('SuperAdmin').set(superAdmin, { merge: true }).catch(() => {});
                }
            }

            // Validar si el usuario en sesión activa actual todavía existe en la base de datos (solo si descargamos usuarios)
            if (snapUsuarios && !snapUsuarios.empty && AppState.usuarioActual) {
                const idActual = AppState.usuarioActual.cedula || AppState.usuarioActual.id;
                const esSuperAdmin = idActual === 'SuperAdmin' || (AppState.usuarioActual.email || '').toLowerCase() === 'superadmin@tubodeguita.com';
                const existeEnNube = (AppState.usuarios || []).some(u => (u.cedula || u.id) === idActual || (u.email && u.email.toLowerCase() === (AppState.usuarioActual.email || '').toLowerCase()));
                if (!existeEnNube && !esSuperAdmin) {
                    console.warn('[Sync Nube] El usuario de la sesión actual no existe en Firestore. Cerrando sesión.');
                    AppState.usuarioActual = null;
                }
            }

            // Guardar respaldo en localStorage
            if (window.InventoryApp && window.InventoryApp.Persistence) {
                window.InventoryApp.Persistence.guardar(true);
            }

            // Precarga inteligente en caché local (IndexedDB) de URLs de imágenes
            if (window.InventoryApp && window.InventoryApp.ImageCache) {
                const urlsAPrecargar = [];
                (AppState.productos || []).forEach(p => { if (p.imagen) urlsAPrecargar.push(p.imagen); });
                (AppState.usuarios || []).forEach(u => { if (u.avatar) urlsAPrecargar.push(u.avatar); });
                window.InventoryApp.ImageCache.precargarImagenes(urlsAPrecargar);
            }

            refrescarTodasLasVistas();
            lastCloudSync = new Date();
            actualizarUIEstadoNube('conectado', 'Sincronizado con Firestore');
            return true;
        } catch (error) {
            if (esErrorDeCuota(error)) {
                manejarErrorCuota();
            } else {
                const esOffline = error && error.message && error.message.includes('offline');
                if (esOffline) {
                    console.info('[Firebase] Firestore en modo sin conexión. Continuando con almacenamiento local.');
                    actualizarUIEstadoNube('offline', 'Modo Offline (Caché local activa)');
                } else {
                    console.warn('[Firebase] Aviso de sincronización desde Firestore:', error.message || error);
                    actualizarUIEstadoNube('offline', 'Modo local activo');
                }
            }
            return false;
        } finally {
            syncInProgress = false;
        }
    }

    /**
     * Sube todos los datos locales actuales a Firestore en lote (batch)
     */
    async function subirTodoALaNube(opciones = {}) {
        if (!db || isQuotaExhausted) return false;
        const incluirStock = Boolean(opciones && opciones.incluirStock === true);

        actualizarUIEstadoNube('sincronizando', 'Subiendo datos a Firestore...');

        try {
            const batch = db.batch();

            // Productos
            AppState.productos.forEach(p => {
                const ref = db.collection(COLLECTIONS.PRODUCTOS).doc(String(p.id));
                // Conservar la imagen optimizada (solo omitir si fuera una cadena excesivamente pesada > 400KB)
                let safeImagen = p.imagen || '';
                if (safeImagen.startsWith('data:') && safeImagen.length > 400000) {
                    safeImagen = '';
                }
                const esComboP = (typeof esProductoCombo === 'function')
                    ? esProductoCombo(p)
                    : Boolean((Array.isArray(p.items) && p.items.length > 0) || String(p.categoria || '').toLowerCase().includes('combo'));
                const prodPayload = {
                    codigo: p.codigo || '',
                    codigoBarras: String(p.codigoBarras || p.barcode || p.ean || '').trim(),
                    nombre: p.nombre || '',
                    categoria: p.categoria || 'General',
                    costo: Number(p.costo) || 0,
                    ganancia: Number(p.ganancia) || 0,
                    precio: Number(p.precio) || 0,
                    descripcion: p.descripcion || '',
                    contenido: p.contenido || '',
                    imagen: safeImagen,
                    esCombo: esComboP,
                    tipo: p.tipo || (esComboP ? 'combo' : 'producto'),
                    isCombo: esComboP,
                    items: Array.isArray(p.items) ? p.items : [],
                    puntosCombo: Number(p.puntosCombo || p.points_given || 0),
                    badge: p.badge || '',
                    es_pesable: Boolean(p.es_pesable || p.esPesable),
                    esPesable: Boolean(p.es_pesable || p.esPesable),
                    unidad_medida: p.unidad_medida || p.unidadMedida || ((p.es_pesable || p.esPesable) ? 'kg' : 'und'),
                    unidadMedida: p.unidad_medida || p.unidadMedida || ((p.es_pesable || p.esPesable) ? 'kg' : 'und'),
                    tiene_empaque_multiple: Boolean(p.tiene_empaque_multiple || p.tieneEmpaqueMultiple),
                    tieneEmpaqueMultiple: Boolean(p.tiene_empaque_multiple || p.tieneEmpaqueMultiple),
                    empaque_nombre: p.empaque_nombre || p.empaqueNombre || 'Fardo',
                    empaqueNombre: p.empaque_nombre || p.empaqueNombre || 'Fardo',
                    empaque_contenido: Number(p.empaque_contenido || p.empaqueContenido || 0),
                    empaqueContenido: Number(p.empaque_contenido || p.empaqueContenido || 0),
                    empaque_precio: Number(p.empaque_precio || p.empaquePrecio || 0),
                    empaquePrecio: Number(p.empaque_precio || p.empaquePrecio || 0),
                    empaque_costo: Number(p.empaque_costo || p.empaqueCosto || 0),
                    empaqueCosto: Number(p.empaque_costo || p.empaqueCosto || 0),
                    enOferta: Boolean(p.enOferta),
                    precioOferta: Number(p.precioOferta || 0),
                    etiquetaOferta: String(p.etiquetaOferta || '').trim(),
                    updatedAt: firebase.firestore.FieldValue.serverTimestamp()
                };
                // Seguridad de integridad: syncToCloud nunca sobrescribe stocks en la nube salvo restauración explícita
                if (incluirStock) {
                    const stVal = Math.max(0, Number(p.stock) || 0);
                    prodPayload.stock = stVal;
                    Object.assign(prodPayload, construirRastroStock('RESTAURACION_MASIVA', null, stVal, 'Sincronización completa autorizada'));
                }
                batch.set(ref, prodPayload, { merge: true });
            });

            // Clientes
            AppState.clientes.forEach(c => {
                const ref = db.collection(COLLECTIONS.CLIENTES).doc(String(c.id));
                batch.set(ref, {
                    id: String(c.id),
                    nombre: c.nombre || '',
                    telefono: c.telefono || '',
                    email: c.email || '',
                    deudaUSD: Number(c.deudaUSD || 0),
                    deudaInicialUSD: Number(c.deudaInicialUSD || 0),
                    updatedAt: firebase.firestore.FieldValue.serverTimestamp()
                }, { merge: true });
            });

            // Ventas
            AppState.ventas.forEach(v => {
                const ref = db.collection(COLLECTIONS.VENTAS).doc(String(v.id));
                const esCredV = v.tipo === 'Crédito' || 
                                v.tipo === 'credito' || 
                                v.tipoPago === 'Crédito' || 
                                v.tipoPago === 'credito' || 
                                v.metodoPago === 'Crédito' || 
                                v.modalidad === 'CREDITO' || 
                                v.esCredito === true || 
                                String(v.id || '').toUpperCase().startsWith('CRE_') || 
                                v.referencia === 'CRÉDITO-REGISTRADO' || 
                                String(v.referencia || '').toLowerCase().includes('crédito') || 
                                String(v.metodoDetalle || '').toLowerCase().includes('crédito');
                batch.set(ref, {
                    clienteId: v.clienteId || '',
                    clienteNombre: v.clienteNombre || '',
                    clienteCedula: v.clienteCedula || '',
                    fecha: v.fecha || '',
                    items: v.items || [],
                    total: Number(v.total) || 0,
                    totalUSD: Number(v.totalUSD || v.total) || 0,
                    tipo: esCredV ? 'Crédito' : (v.tipo || 'Contado'),
                    tipoPago: esCredV ? 'Crédito' : (v.tipoPago || v.tipo || 'Contado'),
                    metodoPago: esCredV ? 'Crédito' : (v.metodoPago || v.tipo || 'Contado'),
                    esCredito: esCredV,
                    modalidad: esCredV ? 'CREDITO' : (v.modalidad || 'CONTADO'),
                    referencia: v.referencia || '',
                    metodoDetalle: v.metodoDetalle || '',
                    subtotalSinDescuento: Number(v.subtotalSinDescuento || v.total || 0),
                    descuentoUSD: Number(v.descuentoUSD || 0),
                    descuentoTipo: v.descuentoTipo || '',
                    descuentoValor: Number(v.descuentoValor || 0),
                    descuentoPorcentaje: Number(v.descuentoPorcentaje || 0),
                    descuentoMotivo: v.descuentoMotivo || '',
                    updatedAt: firebase.firestore.FieldValue.serverTimestamp()
                }, { merge: true });
            });

            // Abonos
            AppState.abonos.forEach((a, idx) => {
                const id = String(a.id || `AB-${idx}-${Date.now()}`);
                const ref = db.collection(COLLECTIONS.ABONOS).doc(id);
                const payload = sanitizarObjetoParaFirestore({ ...a, id }) || {};
                try {
                    payload.updatedAt = firebase.firestore.FieldValue.serverTimestamp();
                } catch (e) {}
                batch.set(ref, payload, { merge: true });
            });

            // Transacciones
            AppState.transacciones.forEach(t => {
                const id = String(t.id);
                const ref = db.collection(COLLECTIONS.TRANSACCIONES).doc(id);
                const payload = sanitizarObjetoParaFirestore({ ...t, id }) || {};
                try {
                    payload.updatedAt = firebase.firestore.FieldValue.serverTimestamp();
                } catch (e) {}
                batch.set(ref, payload, { merge: true });
            });

            // Auditorías
            AppState.auditorias.forEach(a => {
                const id = String(a.id || `AUD-${Date.now()}-${Math.random()}`);
                const ref = db.collection(COLLECTIONS.AUDITORIAS).doc(id);
                const payload = sanitizarObjetoParaFirestore({ ...a, id }) || {};
                batch.set(ref, payload, { merge: true });
            });

            // Sesiones de Conteo Físico (Historial de Conteos)
            (AppState.sesionesConteo || []).forEach(s => {
                const id = String(s.id || `CONTEO-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`);
                const ref = db.collection(COLLECTIONS.SESIONES_CONTEO).doc(id);
                const payload = sanitizarObjetoParaFirestore({ ...s, id, sincronizadoNube: true }) || {};
                payload.updatedAt = new Date().toISOString();
                batch.set(ref, payload, { merge: true });
            });

            // Eliminaciones
            AppState.eliminaciones.forEach(e => {
                const id = String(e.id || `EL-${Date.now()}-${Math.random()}`);
                const ref = db.collection(COLLECTIONS.ELIMINACIONES).doc(id);
                const payload = sanitizarObjetoParaFirestore({ ...e, id }) || {};
                batch.set(ref, payload, { merge: true });
            });

            // Clientes Eliminados
            AppState.clientesEliminados.forEach(c => {
                const id = String(c.id);
                const ref = db.collection(COLLECTIONS.CLIENTES_ELIMINADOS).doc(id);
                const payload = sanitizarObjetoParaFirestore({ ...c, id }) || {};
                batch.set(ref, payload, { merge: true });
            });

            // Usuarios
            (AppState.usuarios || []).forEach(u => {
                const id = String(u.id || u.cedula || '');
                if (id) {
                    const ref = db.collection(COLLECTIONS.USUARIOS).doc(id);
                    const payload = sanitizarObjetoParaFirestore({ ...u, id }) || {};
                    batch.set(ref, payload, { merge: true });
                }
            });

            // PagosPorVerificar
            (AppState.pagosPorVerificar || []).forEach(p => {
                const id = String(p.id || p.pedidoId || `PAGO_${Date.now()}`);
                const ref = db.collection(COLLECTIONS.PAGOS_POR_VERIFICAR).doc(id);
                const payload = sanitizarObjetoParaFirestore({ ...p, id }) || {};
                try {
                    payload.updatedAt = firebase.firestore.FieldValue.serverTimestamp();
                } catch (e) {}
                batch.set(ref, payload, { merge: true });
            });

            // Reseñas y Sugerencias de Clientes
            (AppState.resenasSugerencias || []).forEach(r => {
                const id = String(r.id || `RES_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`);
                const comentarioVal = String(r.comentario || '').trim().slice(0, 600);
                if (comentarioVal.length >= 5) {
                    const ref = db.collection(COLLECTIONS.RESENAS_SUGERENCIAS).doc(id);
                    const payload = sanitizarObjetoParaFirestore({
                        ...r,
                        id,
                        comentario: comentarioVal,
                        calificacion: Math.max(1, Math.min(5, Number(r.calificacion || 5))),
                        sincronizadoNube: true
                    }) || {};
                    payload.updatedAt = new Date().toISOString();
                    batch.set(ref, payload, { merge: true });
                }
            });

            // Configuración
            const configRef = db.collection(COLLECTIONS.CONFIG).doc('global');
            batch.set(configRef, {
                nextProductSequence: AppState.nextProductSequence || 1,
                lastSync: firebase.firestore.FieldValue.serverTimestamp()
            }, { merge: true });

            await batch.commit();
            lastCloudSync = new Date();
            actualizarUIEstadoNube('conectado', 'Sincronizado con Firestore');
            return true;
        } catch (error) {
            if (esErrorDeCuota(error)) {
                manejarErrorCuota();
            } else {
                console.error('[Firebase] Error al subir datos en lote a Firestore:', error);
                actualizarUIEstadoNube('error', 'Error al guardar en Firestore');
            }
            return false;
        }
    }

    // Control de debounce y hashes de carga para evitar bucles infinitos y re-renderizados innecesarios
    let refreshDebounceTimer = null;
    const lastCollectionHashes = {};

    function calcularHashColeccion(data) {
        try {
            if (!data) return '';
            // Ignorar marcas de tiempo volátiles para evitar bucles de renderizado con serverTimestamp
            const replacer = (key, val) => {
                if (key === 'updatedAt' || key === 'createdAt' || key === '_serverTimestamp' || key === 'lastUpdated') return undefined;
                return val;
            };
            return JSON.stringify(data, replacer);
        } catch {
            return '';
        }
    }

    function solicitarRefrescoVistasDebounced() {
        if (refreshDebounceTimer) {
            clearTimeout(refreshDebounceTimer);
        }
        refreshDebounceTimer = setTimeout(() => {
            refrescarTodasLasVistas();
        }, 350);
    }

    /**
     * Inicia listeners en tiempo real para mantener sincronizadas múltiples pestañas y clientes
     */
    function iniciarListenersTiempoReal(forzar = false) {
        if (!db || isQuotaExhausted) return;

        const usuarioSesion = window.AppState?.usuarioActual;
        const esAdmin = esUsuarioAdminActivo(usuarioSesion);
        const esVendedor = esUsuarioVendedorActivo(usuarioSesion);
        const esStaff = esAdmin || esVendedor;
        if (!usuarioSesion) {
            console.info('[Firebase Realtime] Visitante sin sesión activa: No se inician listeners en segundo plano.');
            return;
        }

        const docIdUsuarioSesion = String(usuarioSesion.id || usuarioSesion.cedula || '').trim();
        const cedulaUsuarioSesion = String(usuarioSesion.cedula || usuarioSesion.id || '').trim();
        const targetKey = `${esAdmin ? 'ADMIN' : (esVendedor ? 'VENDEDOR' : 'CLIENTE')}:${docIdUsuarioSesion.toUpperCase()}`;

        // Idempotencia: si los listeners ya están activos para este mismo usuario y rol, no reiniciarlos (0 lecturas extra)
        if (!forzar && syncListeners.length > 0 && listenersActivosKey === targetKey) {
            return;
        }

        // Limpiar listeners previos únicamente al cambiar de usuario/rol o al forzar
        detenerListenersTiempoReal();
        listenersActivosKey = targetKey;

        try {
            // Helper para persistir caché tras actualización en tiempo real
            const guardarCacheLocal = () => {
                if (window.InventoryApp && window.InventoryApp.Persistence) {
                    window.InventoryApp.Persistence.guardar(false);
                }
            };

            const manejarErrorListener = (nombre, err) => {
                if (esErrorDeCuota(err)) {
                    manejarErrorCuota();
                } else {
                    console.warn(`[Firebase] Listener de ${nombre} aviso:`, err ? err.message : err);
                }
            };

            // Ventana de arranque tranquilo (5s): evita ráfagas de toasts individuales cuando Firestore
            // sincroniza la diferencia entre caché offline y servidor recién abierta la app.
            const listenersIniciadosAt = Date.now();
            const STARTUP_GRACE_MS = 5000;
            const enVentanaArranque = () => (Date.now() - listenersIniciadosAt) < STARTUP_GRACE_MS;
            let timerCheckNotifCliente = null;

            // Listener de productos
            const unsubProds = db.collection(COLLECTIONS.PRODUCTOS).onSnapshot(snapshot => {
                if (!snapshot.metadata.hasPendingWrites) {
                    const prevStockMap = new Map();
                    (Array.isArray(AppState.productos) ? AppState.productos : []).forEach(p => {
                        if (p && p.id !== undefined) prevStockMap.set(String(p.id), Number(p.stock || 0));
                    });
                    const newProds = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
                    const hash = calcularHashColeccion(newProds);
                    if (lastCollectionHashes[COLLECTIONS.PRODUCTOS] !== hash) {
                        lastCollectionHashes[COLLECTIONS.PRODUCTOS] = hash;
                        // Si el stock de un producto cambió en la nube (por ej. venta o compra desde otro dispositivo/cliente),
                        // invalidar cualquier borrador viejo en conteosFisicos para evitar que un ajuste masivo posterior
                        // revierta el stock a una cifra anterior.
                        if (AppState.conteosFisicos && typeof AppState.conteosFisicos === 'object') {
                            newProds.forEach(np => {
                                if (!np || np.id === undefined) return;
                                const keyId = String(np.id);
                                if (prevStockMap.has(keyId)) {
                                    const oldSt = prevStockMap.get(keyId);
                                    const newSt = Number(np.stock || 0);
                                    if (Math.abs(oldSt - newSt) > 0.0001) {
                                        delete AppState.conteosFisicos[np.id];
                                        if (np.codigo) delete AppState.conteosFisicos[np.codigo];
                                    }
                                }
                            });
                        }
                        AppState.productos = newProds;
                        if (typeof sanitizarProductosCombos === 'function') sanitizarProductosCombos();
                        guardarCacheLocal();
                        solicitarRefrescoVistasDebounced();
                    }
                }
            }, err => manejarErrorListener('productos', err));
            syncListeners.push(unsubProds);

            // Listener de clientes
            const unsubCli = db.collection(COLLECTIONS.CLIENTES).onSnapshot(snapshot => {
                if (!snapshot.metadata.hasPendingWrites) {
                    let newClientes = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
                    const eliminados = Array.isArray(AppState.clientesEliminados) ? AppState.clientesEliminados : [];
                    const checkElim = (c, list) => {
                        if (typeof window !== 'undefined' && typeof window.esClienteEliminadoOExcluido === 'function') {
                            return window.esClienteEliminadoOExcluido(c, list);
                        }
                        if (typeof esClienteEliminadoOExcluido === 'function') {
                            return esClienteEliminadoOExcluido(c, list);
                        }
                        const idClean = String(c?.id || c?.cedula || '').trim().toUpperCase();
                        const nomClean = String(c?.nombre || '').trim().toLowerCase();
                        if (!idClean && !nomClean) return false;
                        return (list || []).some(e => {
                            const eIdClean = String(e?.id || e?.cedula || '').trim().toUpperCase();
                            const eNom = String(e?.nombre || '').trim().toLowerCase();
                            return (idClean && eIdClean && idClean === eIdClean) || (nomClean && eNom && nomClean === eNom);
                        });
                    };

                    newClientes = newClientes.filter(c => !checkElim(c, eliminados));

                    if (typeof CLIENTES_OFICIALES !== 'undefined' && Array.isArray(CLIENTES_OFICIALES)) {
                        CLIENTES_OFICIALES.forEach(co => {
                            if (checkElim(co, eliminados)) return;

                            const idCoUpper = String(co.id || '').toUpperCase();
                            const fueAbsorbido = newClientes.some(c => 
                                (c.id === '27611440' && (idCoUpper === 'CLI-025' || co.cedula === '27611440')) ||
                                (Array.isArray(c.codigosAnteriores) && c.codigosAnteriores.map(x => String(x).toUpperCase()).includes(idCoUpper)) ||
                                (c.codigoOficial && String(c.codigoOficial).toUpperCase() === idCoUpper)
                            );
                            if (fueAbsorbido) return;

                            const found = newClientes.find(c => 
                                c.id === co.id || 
                                (co.cedula && (c.cedula === co.cedula || c.id === co.cedula)) ||
                                (c.codigoOficial && co.id && c.codigoOficial === co.id) ||
                                (c.nombre && c.nombre.trim().toLowerCase() === co.nombre.trim().toLowerCase())
                            );
                            if (!found) {
                                newClientes.push(JSON.parse(JSON.stringify(co)));
                            } else if (co.deudaUSD > 0 && found.deudaUSD === undefined && found.deudaInicialUSD === undefined) {
                                found.deudaUSD = co.deudaUSD;
                                found.deudaInicialUSD = co.deudaInicialUSD;
                            }
                        });
                    }
                    const hash = calcularHashColeccion(newClientes);
                    if (lastCollectionHashes[COLLECTIONS.CLIENTES] !== hash) {
                        lastCollectionHashes[COLLECTIONS.CLIENTES] = hash;
                        AppState.clientes = newClientes;
                        if (typeof asegurarSincronizacionUsuariosAClientes === 'function') {
                            asegurarSincronizacionUsuariosAClientes(false);
                        }
                        guardarCacheLocal();
                        solicitarRefrescoVistasDebounced();
                    }
                }
            }, err => manejarErrorListener('clientes', err));
            syncListeners.push(unsubCli);

            // Listener de usuarios:
            // - Admin/Vendedor escucha la colección completa (solicitudes de registro, cambios de clave, gestión).
            // - Cliente escucha SOLO su propio documento (1 lectura en lugar de 50+).
            if (esStaff) {
            let primerCargaUsuarios = true;
            const unsubUsu = db.collection(COLLECTIONS.USUARIOS).onSnapshot(snapshot => {
                if (snapshot.metadata && snapshot.metadata.hasPendingWrites) return;
                const newUsuarios = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
                
                // Analizar cambios específicos de documentos
                try {
                    const changes = snapshot.docChanges ? snapshot.docChanges() : [];
                    changes.forEach(change => {
                        const u = { id: change.doc.id, ...change.doc.data() };
                        const idDoc = u.cedula || u.id;

                        if (change.type === 'added') {
                            // Detectar nueva solicitud
                            const existiaAntes = (AppState.usuarios || []).some(prev => (prev.cedula || prev.id) === idDoc);
                            if (!primerCargaUsuarios && !enVentanaArranque() && (!existiaAntes || u.estado === 'PENDIENTE_APROBACION')) {
                                if (u.estado === 'PENDIENTE_APROBACION') {
                                    const usuarioSesion = window.AppState?.usuarioActual;
                                    const esAdminSesion = esUsuarioAdminActivo(usuarioSesion);

                                    // El administrador activo recibe la notificación visual y el sonido de alerta
                                    if (esAdminSesion) {
                                        reproducirSonidoNotificacion();
                                        const nombreUsu = u.nombre || u.cedula || 'Nuevo Usuario';
                                        const notifFn = window.showToast || window.showCustomToast || (window.InventoryApp && window.InventoryApp.Modal && window.InventoryApp.Modal.toast);
                                        if (typeof notifFn === 'function') {
                                            notifFn(`🔔 ¡Nueva solicitud de registro! <strong>${nombreUsu}</strong> (${idDoc}) espera aprobación.`, 'warning', 7000);
                                        }
                                    }
                                }
                            }
                        } else if (change.type === 'modified') {
                            // Detectar nueva solicitud de cambio de contraseña pendiente para alertar al Admin en tiempo real
                            const prevUser = (AppState.usuarios || []).find(prev => (prev.cedula || prev.id) === idDoc);
                            const prevSolTs = prevUser?.solicitudCambioPassword?.estado === 'PENDIENTE' ? (prevUser.solicitudCambioPassword.fechaTs || prevUser.solicitudCambioPassword.fechaSolicitud || '') : '';
                            const currSol = u.solicitudCambioPassword;
                            const currSolTs = currSol && currSol.estado === 'PENDIENTE' ? (currSol.fechaTs || currSol.fechaSolicitud || 'pending') : '';
                            if (!primerCargaUsuarios && !enVentanaArranque() && currSolTs && currSolTs !== prevSolTs) {
                                const usuarioSesion = window.AppState?.usuarioActual;
                                if (esUsuarioAdminActivo(usuarioSesion)) {
                                    reproducirSonidoNotificacion();
                                    const nombreUsu = u.nombre || u.cedula || 'Cliente';
                                    const notifFn = window.showToast || window.showCustomToast || (window.InventoryApp && window.InventoryApp.Modal && window.InventoryApp.Modal.toast);
                                    if (typeof notifFn === 'function') {
                                        notifFn(`🔐 ¡Solicitud de cambio de contraseña! <strong>${nombreUsu}</strong> (${idDoc}) espera aprobación en Usuarios.`, 'warning', 7000);
                                    }
                                }
                            }

                            // Si el usuario actual en sesión fue modificado (ej. Aprobado por el Admin)
                            if (AppState.usuarioActual && (AppState.usuarioActual.cedula || AppState.usuarioActual.id) === idDoc) {
                                const estadoPrevio = AppState.usuarioActual.estado;
                                AppState.usuarioActual = { ...AppState.usuarioActual, ...u };
                                if (estadoPrevio === 'PENDIENTE_APROBACION' && u.estado === 'ACTIVO') {
                                    if (typeof verificarGatewall === 'function') verificarGatewall();
                                    const alertFn = window.showAlert || window.showCustomAlert || (window.InventoryApp && window.InventoryApp.Modal && window.InventoryApp.Modal.alert);
                                    if (typeof alertFn === 'function') {
                                        alertFn('¡Cuenta Aprobada!', '¡Tu cuenta ha sido aprobada por el Administrador! Bienvenido al sistema.', 'success');
                                    }
                                } else if (u.estado === 'RECHAZADO' && estadoPrevio !== 'RECHAZADO') {
                                    if (typeof verificarGatewall === 'function') verificarGatewall();
                                }
                            }
                        } else if (change.type === 'removed') {
                            // Si el usuario actual en sesión fue eliminado en Firestore
                            if (AppState.usuarioActual && (AppState.usuarioActual.cedula || AppState.usuarioActual.id) === idDoc) {
                                if (idDoc !== 'SuperAdmin' && (AppState.usuarioActual.email || '').toLowerCase() !== 'superadmin@tubodeguita.com') {
                                    console.warn(`[Firebase Realtime] La cuenta activa ${idDoc} fue eliminada de Firestore. Cerrando sesión.`);
                                    AppState.usuarioActual = null;
                                    guardarCacheLocal();
                                    if (typeof verificarGatewall === 'function') verificarGatewall();
                                    const alertFn = window.showAlert || window.showCustomAlert || (window.InventoryApp && window.InventoryApp.Modal && window.InventoryApp.Modal.alert);
                                    if (typeof alertFn === 'function') {
                                        alertFn('Sesión Finalizada', 'Tu cuenta fue eliminada de la base de datos por el Administrador.', 'error');
                                    }
                                }
                            }
                        }
                    });
                } catch (chErr) {
                    console.warn('[Firebase] Aviso al procesar docChanges de usuarios:', chErr);
                }

                primerCargaUsuarios = false;
                const hash = calcularHashColeccion(newUsuarios);
                if (lastCollectionHashes[COLLECTIONS.USUARIOS] !== hash) {
                    lastCollectionHashes[COLLECTIONS.USUARIOS] = hash;
                    AppState.usuarios = newUsuarios;
                    if (window.InventoryApp.Persistence && typeof window.InventoryApp.Persistence.asegurarUsuarioAdminInicial === 'function') {
                        window.InventoryApp.Persistence.asegurarUsuarioAdminInicial();
                    }
                    if (typeof asegurarSincronizacionUsuariosAClientes === 'function') {
                        asegurarSincronizacionUsuariosAClientes(false);
                    }
                    if (AppState.usuarioActual) {
                        const curId = String(AppState.usuarioActual.cedula || AppState.usuarioActual.id || '').toUpperCase();
                        const uInCloud = newUsuarios.find(u => String(u.cedula || u.id || '').toUpperCase() === curId);
                        if (uInCloud) {
                            if (uInCloud.avatar && !String(AppState.usuarioActual.avatar || '').startsWith('data:')) {
                                AppState.usuarioActual.avatar = uInCloud.avatar;
                            }
                            if (uInCloud.nombre) AppState.usuarioActual.nombre = uInCloud.nombre;
                            if (uInCloud.rol) AppState.usuarioActual.rol = uInCloud.rol;
                            if (uInCloud.estado) AppState.usuarioActual.estado = uInCloud.estado;
                            if (typeof actualizarUIUsuarioActual === 'function') {
                                actualizarUIUsuarioActual();
                            }
                        }
                    }
                    guardarCacheLocal();
                    if (typeof actualizarBadgesUsuarios === 'function') {
                        actualizarBadgesUsuarios();
                    }
                    if (typeof renderizarUsuarios === 'function') {
                        renderizarUsuarios();
                    }
                    if (typeof renderizarClientes === 'function') {
                        renderizarClientes();
                    }
                    solicitarRefrescoVistasDebounced();
                }
            }, err => manejarErrorListener('usuarios', err));
            syncListeners.push(unsubUsu);
            } else if (docIdUsuarioSesion) {
                let primerCargaUsuarioPropio = true;
                const unsubMiUsuario = db.collection(COLLECTIONS.USUARIOS).doc(docIdUsuarioSesion).onSnapshot(docSnap => {
                    if (docSnap.metadata && docSnap.metadata.hasPendingWrites) return;
                    if (!docSnap.exists) {
                        if (!primerCargaUsuarioPropio && AppState.usuarioActual) {
                            const idDoc = AppState.usuarioActual.cedula || AppState.usuarioActual.id;
                            if (idDoc !== 'SuperAdmin' && (AppState.usuarioActual.email || '').toLowerCase() !== 'superadmin@tubodeguita.com') {
                                AppState.usuarioActual = null;
                                guardarCacheLocal();
                                if (typeof verificarGatewall === 'function') verificarGatewall();
                                const alertFn = window.showAlert || window.showCustomAlert || (window.InventoryApp && window.InventoryApp.Modal && window.InventoryApp.Modal.alert);
                                if (typeof alertFn === 'function') {
                                    alertFn('Sesión Finalizada', 'Tu cuenta fue eliminada de la base de datos por el Administrador.', 'error');
                                }
                            }
                        }
                        primerCargaUsuarioPropio = false;
                        return;
                    }
                    primerCargaUsuarioPropio = false;
                    const u = { id: docSnap.id, ...docSnap.data() };
                    const estadoPrevio = AppState.usuarioActual?.estado;
                    if (AppState.usuarioActual) {
                        const avatarPrevio = AppState.usuarioActual.avatar;
                        AppState.usuarioActual = { ...AppState.usuarioActual, ...u };
                        if (String(avatarPrevio || '').startsWith('data:') && !u.avatar) {
                            AppState.usuarioActual.avatar = avatarPrevio;
                        }
                        if (estadoPrevio === 'PENDIENTE_APROBACION' && u.estado === 'ACTIVO') {
                            if (typeof verificarGatewall === 'function') verificarGatewall();
                            const alertFn = window.showAlert || window.showCustomAlert || (window.InventoryApp && window.InventoryApp.Modal && window.InventoryApp.Modal.alert);
                            if (typeof alertFn === 'function') {
                                alertFn('¡Cuenta Aprobada!', '¡Tu cuenta ha sido aprobada por el Administrador! Bienvenido al sistema.', 'success');
                            }
                        } else if (u.estado === 'RECHAZADO' && estadoPrevio !== 'RECHAZADO') {
                            if (typeof verificarGatewall === 'function') verificarGatewall();
                        }
                    }
                    if (!Array.isArray(AppState.usuarios)) AppState.usuarios = [];
                    const idxU = AppState.usuarios.findIndex(x => x && (x.id === u.id || (u.cedula && x.cedula === u.cedula)));
                    if (idxU !== -1) {
                        AppState.usuarios[idxU] = { ...AppState.usuarios[idxU], ...u };
                    } else {
                        AppState.usuarios.push(u);
                    }
                    if (typeof actualizarUIUsuarioActual === 'function') {
                        actualizarUIUsuarioActual();
                    }
                    guardarCacheLocal();
                    solicitarRefrescoVistasDebounced();
                }, err => manejarErrorListener('usuario_propio', err));
                syncListeners.push(unsubMiUsuario);
            }

            // Listener de ventas
            const unsubVentas = db.collection(COLLECTIONS.VENTAS).onSnapshot(snapshot => {
                let newVentas = snapshot.docs
                    .map(doc => ({ id: doc.id, ...doc.data() }))
                    .filter(v => v.id && v.id !== 'PagosPorVerificar' && v.id !== 'app_state' && v.id !== 'config');
                if (typeof window.normalizarFechaVenta === 'function') {
                    newVentas.forEach(v => {
                        v.fecha = window.normalizarFechaVenta(v);
                    });
                }
                if (typeof VENTAS_INICIALES_FIADOS !== 'undefined' && Array.isArray(VENTAS_INICIALES_FIADOS)) {
                    VENTAS_INICIALES_FIADOS.forEach(vf => {
                        const exists = newVentas.some(v => v.id === vf.id || (v.clienteId === vf.clienteId && (String(v.id).startsWith('V_FIADO_') || (Array.isArray(v.items) && v.items.some(i => i.productoId === 'SALDO_INICIAL')))));
                        if (!exists) {
                            newVentas.push(JSON.parse(JSON.stringify(vf)));
                        }
                    });
                }
                const hash = calcularHashColeccion(newVentas);
                if (lastCollectionHashes[COLLECTIONS.VENTAS] !== hash) {
                    lastCollectionHashes[COLLECTIONS.VENTAS] = hash;
                    AppState.ventas = newVentas;
                    guardarCacheLocal();
                    if (typeof renderizarHistorialVentasAdmin === 'function') renderizarHistorialVentasAdmin();
                    if (typeof actualizarBadgeVentasHoy === 'function') actualizarBadgeVentasHoy();
                    solicitarRefrescoVistasDebounced();
                }
            }, err => manejarErrorListener('ventas', err));
            syncListeners.push(unsubVentas);

            // Listener de abonos en tiempo real con alerta auditiva y visual para el Administrador
            let primerCargaAbonos = true;
            const abonosNotificadosIds = new Set();
            const unsubAbonos = db.collection(COLLECTIONS.ABONOS).onSnapshot(snapshot => {
                if (snapshot.metadata && snapshot.metadata.hasPendingWrites) return;
                const newAbonos = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));

                try {
                    const changes = snapshot.docChanges ? snapshot.docChanges() : [];
                    changes.forEach(change => {
                        const abn = change.doc.data() || {};
                        const idDoc = change.doc.id;

                        if (change.type === 'added') {
                            if (!primerCargaAbonos && !enVentanaArranque()) {
                                const esPendiente = abn.estado === 'PENDIENTE_CONFIRMACION';
                                const esAbonoAgregado = abn.estado === 'Pago agregado' || !abn.estado;
                                
                                if ((esPendiente || esAbonoAgregado) && !abonosNotificadosIds.has(idDoc)) {
                                    abonosNotificadosIds.add(idDoc);

                                    const usuarioSesion = window.AppState?.usuarioActual;
                                    const esAdminSesion = esUsuarioAdminActivo(usuarioSesion);

                                    if (esAdminSesion) {
                                        reproducirSonidoNotificacion();
                                        const clienteNom = abn.clienteNombre || abn.clienteCedula || abn.clienteId || 'Cliente';
                                        const montoFmt = Number(abn.montoUSD || 0).toFixed(2);
                                        const refFmt = abn.referencia ? ` (Ref: ${abn.referencia})` : '';
                                        const notifFn = window.showToast || window.showCustomToast || (window.InventoryApp && window.InventoryApp.Modal && window.InventoryApp.Modal.toast);
                                        if (typeof notifFn === 'function') {
                                            if (esPendiente) {
                                                notifFn(`💰 ¡Nuevo reporte de abono! <strong>${clienteNom}</strong> reportó $${montoFmt}${refFmt}. <button type="button" class="btn btn-sm btn-light" style="padding:2px 8px; margin-left:8px; font-weight:700; font-size:0.75rem; border:1px solid rgba(0,0,0,0.15);" onclick="if(typeof switchTab==='function')switchTab('transacciones')">Verificar</button>`, 'warning', 6500);
                                            } else {
                                                notifFn(`💰 ¡Abono agregado! <strong>${clienteNom}</strong> abonó $${montoFmt}${refFmt}.`, 'success', 5500);
                                            }
                                        }
                                    }
                                }
                            } else {
                                if (abn.estado === 'PENDIENTE_CONFIRMACION') {
                                    abonosNotificadosIds.add(idDoc);
                                }
                            }
                        } else if (change.type === 'modified') {
                            if (!enVentanaArranque() && abn.estado === 'PENDIENTE_CONFIRMACION' && !abonosNotificadosIds.has(idDoc)) {
                                abonosNotificadosIds.add(idDoc);

                                const usuarioSesion = window.AppState?.usuarioActual;
                                const esAdminSesion = esUsuarioAdminActivo(usuarioSesion);

                                if (esAdminSesion) {
                                    reproducirSonidoNotificacion();
                                    const clienteNom = abn.clienteNombre || abn.clienteCedula || abn.clienteId || 'Cliente';
                                    const montoFmt = Number(abn.montoUSD || 0).toFixed(2);
                                    const refFmt = abn.referencia ? ` (Ref: ${abn.referencia})` : '';
                                    const notifFn = window.showToast || window.showCustomToast || (window.InventoryApp && window.InventoryApp.Modal && window.InventoryApp.Modal.toast);
                                    if (typeof notifFn === 'function') {
                                        notifFn(`💰 ¡Nuevo reporte de abono! <strong>${clienteNom}</strong> reportó $${montoFmt}${refFmt}. <button type="button" class="btn btn-sm btn-light" style="padding:2px 8px; margin-left:8px; font-weight:700; font-size:0.75rem; border:1px solid rgba(0,0,0,0.15);" onclick="if(typeof switchTab==='function')switchTab('transacciones')">Verificar</button>`, 'warning', 6500);
                                    }
                                }
                            }

                            // Si el usuario en sesión es el cliente de este abono y cambió de estado
                            const usuarioSesion = window.AppState?.usuarioActual;
                            const normKey = (v) => String(v || '').trim().toUpperCase().replace(/^[VEJGP]-?/i, '');
                            const clavesSesion = new Set(
                                [usuarioSesion?.id, usuarioSesion?.cedula, usuarioSesion?.clienteId]
                                    .filter(Boolean)
                                    .flatMap(v => [String(v).trim().toUpperCase(), normKey(v)])
                            );
                            const abnKeys = [abn.clienteId, abn.clienteCedula, abn.usuarioId, abn.codigoOficial]
                                .filter(Boolean)
                                .flatMap(v => [String(v).trim().toUpperCase(), normKey(v)]);
                            const esAbonoDelUsuario = Boolean(
                                usuarioSesion && (
                                    abnKeys.some(k => clavesSesion.has(k)) ||
                                    (usuarioSesion.nombre && abn.clienteNombre && String(usuarioSesion.nombre).trim().toUpperCase() === String(abn.clienteNombre).trim().toUpperCase())
                                )
                            );
                            const idSesion = String(usuarioSesion?.id || usuarioSesion?.cedula || '').trim();
                            if (esAbonoDelUsuario) {
                                const stAbn = String(abn.estado || '').trim().toLowerCase();
                                if (stAbn === 'pago agregado' || stAbn === 'confirmado' || stAbn === 'aprobado') {
                                    const { montoUSD: usdNotif } = typeof sanitizarAbonoMonedas === 'function'
                                        ? sanitizarAbonoMonedas(abn, AppState.tasaActiva || AppState.tasaUSD_BCV || 0)
                                        : { montoUSD: Number(abn.montoUSD || 0) };
                                    const alertFn = window.showAlert || window.showCustomAlert || (window.InventoryApp && window.InventoryApp.Modal && window.InventoryApp.Modal.alert);
                                    if (typeof alertFn === 'function') {
                                        alertFn('¡Abono Aprobado!', `Tu abono de $${usdNotif.toFixed(2)} ha sido validado y conciliado por el Administrador. Tu saldo ha sido actualizado y tus puntos liberados.`, 'success');
                                    }

                                    // Registrar notificación en el centro de notificaciones del cliente
                                    if (typeof window.registrarNotificacion === 'function') {
                                        const { esDivisa, montoUSD, montoVES } = typeof sanitizarAbonoMonedas === 'function'
                                            ? sanitizarAbonoMonedas(abn, AppState.tasaActiva || AppState.tasaUSD_BCV || 0)
                                            : { esDivisa: String(abn.formaPago || abn.metodo || '').includes('USD'), montoUSD: Number(abn.montoUSD || 0), montoVES: Number(abn.montoVES || 0) };
                                        const bsStr = montoVES.toLocaleString('es-VE', { minimumFractionDigits: 2 });
                                        const usdStr = montoUSD.toFixed(2);
                                        const montoMsg = esDivisa ? `$${usdStr} USD` : `Bs. ${bsStr}`;
                                        const refStr = abn.referencia ? ` (Ref: ${abn.referencia})` : '';

                                        window.registrarNotificacion({
                                            id: 'notif_aprob_abn_' + idDoc,
                                            tipo: 'aprobacion',
                                            subTipo: 'aprobacion_admin',
                                            titulo: 'Transacción Aprobada',
                                            mensaje: `El Administrador aprobó tu abono de ${montoMsg}${refStr}. Tu deuda fue rebajada con éxito.`,
                                            clienteId: abn.clienteId || idSesion,
                                            clienteNombre: usuarioSesion.nombre || abn.clienteNombre,
                                            montoUSD: montoUSD,
                                            montoVES: montoVES,
                                            referenciaId: idDoc,
                                            paraCliente: true,
                                            paraAdmin: false,
                                            omitirPush: true,
                                            destino: {
                                                tab: 'cliente-cuenta',
                                                subAccion: 'verAbono',
                                                idRef: idDoc
                                            }
                                        });
                                    }
                                } else if (abn.estado === 'RECHAZADO') {
                                    const notifFn = window.showToast || window.showCustomToast || (window.InventoryApp && window.InventoryApp.Modal && window.InventoryApp.Modal.toast);
                                    if (typeof notifFn === 'function') {
                                        notifFn(`⚠️ Tu reporte de abono #${idDoc} fue marcado como Rechazado. Por favor verifica tus datos bancarios.`, 'error', 10000);
                                    }
                                }
                            }
                        }
                    });
                } catch (chErr) {
                    console.warn('[Firebase] Aviso al procesar docChanges de abonos:', chErr);
                }

                // Si en la primera carga hay abonos pendientes y el usuario actual es admin, avisar y sonar campana
                if (primerCargaAbonos) {
                    const pendientesIniciales = newAbonos.filter(a => a.estado === 'PENDIENTE_CONFIRMACION');
                    if (pendientesIniciales.length > 0) {
                        const usuarioSesion = window.AppState?.usuarioActual;
                        if (esUsuarioAdminActivo(usuarioSesion)) {
                            setTimeout(() => {
                                reproducirSonidoNotificacion();
                                const notifFn = window.showToast || window.showCustomToast || (window.InventoryApp && window.InventoryApp.Modal && window.InventoryApp.Modal.toast);
                                if (typeof notifFn === 'function') {
                                    notifFn(`🔔 Tienes <strong>${pendientesIniciales.length} reporte(s) de abono</strong> pendiente(s) por verificar. <button type="button" class="btn btn-sm btn-light" style="padding:2px 8px; margin-left:8px; font-weight:700; font-size:0.75rem; border:1px solid rgba(0,0,0,0.15);" onclick="if(typeof switchTab==='function')switchTab('transacciones')">Verificar</button>`, 'warning', 12000);
                                }
                            }, 800);
                        }
                    }
                }

                primerCargaAbonos = false;
                const hash = calcularHashColeccion(newAbonos);
                if (lastCollectionHashes[COLLECTIONS.ABONOS] !== hash) {
                    lastCollectionHashes[COLLECTIONS.ABONOS] = hash;
                    AppState.abonos = newAbonos;
                    guardarCacheLocal();
                    if (typeof actualizarBadgesAbonos === 'function') {
                        actualizarBadgesAbonos();
                    }
                    if (typeof renderizarAbonosPendientesReportados === 'function') {
                        renderizarAbonosPendientesReportados();
                    }
                    if (typeof renderizarEstadoCuentaCliente === 'function') {
                        renderizarEstadoCuentaCliente();
                    }
                    if (typeof renderizarClientes === 'function') {
                        renderizarClientes();
                    }
                    solicitarRefrescoVistasDebounced();
                }
            }, err => manejarErrorListener('abonos', err));
            syncListeners.push(unsubAbonos);

            // Listener en tiempo real de PagosPorVerificar (exclusivo Admin: los clientes reciben aprobaciones vía abonos y notificaciones)
            if (esAdmin) {
            let primerCargaPagosPorVerificar = true;
            const pagosPorVerificarNotificadosIds = new Set();
            const unsubPagosPorVerificar = db.collection(COLLECTIONS.PAGOS_POR_VERIFICAR).onSnapshot(snapshot => {
                if (snapshot.metadata && snapshot.metadata.hasPendingWrites) return;
                const mapPagos = new Map();
                snapshot.docs.forEach(doc => {
                    const data = doc.data() || {};
                    if (Array.isArray(data.pagos)) {
                        data.pagos.forEach(p => { if (p && p.id) mapPagos.set(String(p.id), p); });
                    }
                    if (Array.isArray(data.historial)) {
                        data.historial.forEach(p => { if (p && p.id) mapPagos.set(String(p.id), p); });
                    }
                    if (data.ultimoPago && data.ultimoPago.id) {
                        mapPagos.set(String(data.ultimoPago.id), data.ultimoPago);
                    }
                    if (doc.id !== 'PagosPorVerificar' || (!Array.isArray(data.pagos) && (data.montoUSD || data.totalUSD || data.referencia))) {
                        mapPagos.set(String(doc.id), { id: doc.id, ...data });
                    }
                });
                const newPagos = Array.from(mapPagos.values());

                try {
                    const changes = snapshot.docChanges ? snapshot.docChanges() : [];
                    changes.forEach(change => {
                        const pago = change.doc.data() || {};
                        const idDoc = change.doc.id;

                        if (change.type === 'added' || change.type === 'modified') {
                            const esPendiente = !pago.estado || pago.estado === 'PENDIENTE_VERIFICACION' || pago.estado === 'PENDIENTE_CONFIRMACION' || pago.estado === 'PENDIENTE' || pago.estado === 'POR_VERIFICAR';
                            if (primerCargaPagosPorVerificar || enVentanaArranque()) {
                                if (esPendiente) pagosPorVerificarNotificadosIds.add(idDoc);
                            } else if (esPendiente && !pagosPorVerificarNotificadosIds.has(idDoc)) {
                                pagosPorVerificarNotificadosIds.add(idDoc);

                                const usuarioSesion = window.AppState?.usuarioActual;
                                const esAdminSesion = esUsuarioAdminActivo(usuarioSesion);

                                if (esAdminSesion) {
                                    reproducirSonidoNotificacion();
                                    const clienteNom = pago.clienteNombre || pago.clienteCedula || pago.clienteId || 'Cliente';
                                    const { esDivisa: esDivisaP, montoUSD: usdP, montoVES: vesP } = typeof sanitizarAbonoMonedas === 'function'
                                        ? sanitizarAbonoMonedas(pago, AppState.tasaActiva || AppState.tasaUSD_BCV || 0)
                                        : { esDivisa: String(pago.metodoPago || pago.tipoPago || '').includes('USD'), montoUSD: Number(pago.totalUSD || pago.montoUSD || 0), montoVES: Number(pago.totalVES || pago.montoVES || 0) };
                                    const montoFmt = esDivisaP ? `$${usdP.toFixed(2)} USD` : `Bs. ${vesP.toLocaleString('es-VE', { minimumFractionDigits: 2 })}`;
                                    const metodoNom = pago.metodoPago || pago.tipoPago || pago.tipo || 'Pago';
                                    const refFmt = pago.referencia && pago.referencia !== 'N/A' ? ` (Ref: ${pago.referencia})` : '';
                                    const notifFn = window.showToast || window.showCustomToast || (window.InventoryApp && window.InventoryApp.Modal && window.InventoryApp.Modal.toast);
                                    if (typeof notifFn === 'function') {
                                        notifFn(`🔔 <strong>¡Nuevo Pago por Verificar!</strong> ${clienteNom} registró pago de ${montoFmt} vía <strong>${metodoNom}</strong>${refFmt}. <button type="button" class="btn btn-sm btn-light" style="padding:2px 8px; margin-left:8px; font-weight:700; font-size:0.75rem; border:1px solid rgba(0,0,0,0.15);" onclick="if(typeof switchTab==='function')switchTab('transacciones')">Verificar</button>`, 'warning', 6500);
                                    }
                                }
                            }
                        }

                        // Si es el cliente y el administrador aprobó su transacción de pago
                        if (change.type === 'modified' && (pago.estado === 'APROBADO' || pago.estado === 'Confirmado')) {
                            const usuarioSesion = window.AppState?.usuarioActual;
                            const idSesion = String(usuarioSesion?.id || usuarioSesion?.cedula || '').trim();
                            const pCli = String(pago.clienteId || pago.clienteCedula || '').trim();
                            if (usuarioSesion && (pCli === idSesion || pCli === usuarioSesion.cedula)) {
                                if (typeof window.registrarNotificacion === 'function') {
                                    const { esDivisa, montoUSD, montoVES } = typeof sanitizarAbonoMonedas === 'function'
                                        ? sanitizarAbonoMonedas(pago, AppState.tasaActiva || AppState.tasaUSD_BCV || 0)
                                        : { esDivisa: String(pago.metodoPago || pago.tipoPago || '').includes('USD'), montoUSD: Number(pago.totalUSD || pago.montoUSD || 0), montoVES: Number(pago.totalVES || pago.montoVES || 0) };
                                    const bsStr = montoVES.toLocaleString('es-VE', { minimumFractionDigits: 2 });
                                    const usdStr = montoUSD.toFixed(2);
                                    const montoMsg = esDivisa ? `$${usdStr} USD` : `Bs. ${bsStr}`;
                                    const refStr = pago.referencia && pago.referencia !== 'N/A' ? ` (Ref: ${pago.referencia})` : '';

                                    window.registrarNotificacion({
                                        id: 'notif_aprob_pag_' + idDoc,
                                        tipo: 'aprobacion',
                                        subTipo: 'aprobacion_admin',
                                        titulo: 'Transacción Aprobada',
                                        mensaje: `El Administrador aprobó tu pago de ${montoMsg}${refStr}. Tu transacción ha sido validada con éxito.`,
                                        clienteId: idSesion,
                                        clienteNombre: usuarioSesion.nombre || pago.clienteNombre,
                                        montoUSD: montoUSD,
                                        montoVES: montoVES,
                                        referenciaId: idDoc,
                                        paraCliente: true,
                                        paraAdmin: false,
                                        omitirPush: true,
                                        destino: { tab: 'cliente-cuenta', subAccion: 'verAbono', idRef: idDoc }
                                    });
                                }
                            }
                        }
                    });
                } catch (chErr) {
                    console.warn('[Firebase] Aviso al procesar docChanges de PagosPorVerificar:', chErr);
                }

                if (primerCargaPagosPorVerificar) {
                    const pendientesIniciales = newPagos.filter(p => !p.estado || p.estado === 'PENDIENTE_VERIFICACION' || p.estado === 'PENDIENTE_CONFIRMACION' || p.estado === 'PENDIENTE' || p.estado === 'POR_VERIFICAR');
                    if (pendientesIniciales.length > 0) {
                        const usuarioSesion = window.AppState?.usuarioActual;
                        if (esUsuarioAdminActivo(usuarioSesion)) {
                            setTimeout(() => {
                                reproducirSonidoNotificacion();
                                const notifFn = window.showToast || window.showCustomToast || (window.InventoryApp && window.InventoryApp.Modal && window.InventoryApp.Modal.toast);
                                if (typeof notifFn === 'function') {
                                    notifFn(`🔔 Tienes <strong>${pendientesIniciales.length} pago(s) o venta(s) por verificar</strong>. <button type="button" class="btn btn-sm btn-light" style="padding:2px 8px; margin-left:8px; font-weight:700; font-size:0.75rem; border:1px solid rgba(0,0,0,0.15);" onclick="if(typeof switchTab==='function')switchTab('transacciones')">Verificar</button>`, 'warning', 12000);
                                }
                            }, 1000);
                        }
                    }
                }

                primerCargaPagosPorVerificar = false;
                const hash = calcularHashColeccion(newPagos);
                if (lastCollectionHashes[COLLECTIONS.PAGOS_POR_VERIFICAR] !== hash) {
                    lastCollectionHashes[COLLECTIONS.PAGOS_POR_VERIFICAR] = hash;
                    AppState.pagosPorVerificar = newPagos;
                    guardarCacheLocal();
                    if (typeof renderizarAbonosPendientesReportados === 'function') {
                        renderizarAbonosPendientesReportados();
                    }
                    solicitarRefrescoVistasDebounced();
                }
            }, err => manejarErrorListener('PagosPorVerificar', err));
            syncListeners.push(unsubPagosPorVerificar);

            // Listener redundante por si el documento maestro PagosPorVerificar fue creado en app_state
            try {
                const unsubDocAppStatePagos = db.collection('app_state').doc('PagosPorVerificar').onSnapshot(docSnap => {
                    if (docSnap && docSnap.exists) {
                        const data = docSnap.data() || {};
                        let items = [];
                        if (Array.isArray(data.pagos)) items = data.pagos;
                        else if (data.ultimoPago) items = [data.ultimoPago];
                        if (items.length > 0) {
                            const map = new Map((AppState.pagosPorVerificar || []).map(p => [String(p.id), p]));
                            items.forEach(it => { if (it && it.id) map.set(String(it.id), { ...map.get(String(it.id)), ...it }); });
                            AppState.pagosPorVerificar = Array.from(map.values());
                            guardarCacheLocal();
                            if (typeof renderizarAbonosPendientesReportados === 'function') renderizarAbonosPendientesReportados();
                        }
                    }
                }, () => {});
                syncListeners.push(unsubDocAppStatePagos);
            } catch (e) {}
            } // Fin if (esAdmin) PagosPorVerificar

            // Listeners exclusivos de administración total (Transacciones, Auditorías, Eliminaciones, Clientes Eliminados)
            if (esAdmin) {
                // Listener de transacciones
                const unsubTx = db.collection(COLLECTIONS.TRANSACCIONES).onSnapshot(snapshot => {
                    if (!snapshot.metadata.hasPendingWrites) {
                        const newTx = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
                        const hash = calcularHashColeccion(newTx);
                        if (lastCollectionHashes[COLLECTIONS.TRANSACCIONES] !== hash) {
                            lastCollectionHashes[COLLECTIONS.TRANSACCIONES] = hash;
                            AppState.transacciones = newTx;
                            guardarCacheLocal();
                            solicitarRefrescoVistasDebounced();
                        }
                    }
                }, err => manejarErrorListener('transacciones', err));
                syncListeners.push(unsubTx);

                // Listener de auditorias
                const unsubAud = db.collection(COLLECTIONS.AUDITORIAS).onSnapshot(snapshot => {
                    if (!snapshot.metadata.hasPendingWrites) {
                        const newAud = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
                        const hash = calcularHashColeccion(newAud);
                        if (lastCollectionHashes[COLLECTIONS.AUDITORIAS] !== hash) {
                            lastCollectionHashes[COLLECTIONS.AUDITORIAS] = hash;
                            AppState.auditorias = newAud;
                            guardarCacheLocal();
                            solicitarRefrescoVistasDebounced();
                        }
                    }
                }, err => manejarErrorListener('auditorias', err));
                syncListeners.push(unsubAud);

                // Listener de sesiones de conteo físico (Historial de Conteos - exclusivo Admin)
                const unsubSesionesConteo = db.collection(COLLECTIONS.SESIONES_CONTEO).onSnapshot(snapshot => {
                    if (snapshot.metadata && snapshot.metadata.hasPendingWrites) return;
                    const cloudSesiones = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data(), sincronizadoNube: true }));
                    const mapSes = new Map();
                    cloudSesiones.forEach(s => { if (s && s.id) mapSes.set(String(s.id), s); });
                    // Conservar cualquier sesión local aún no confirmada en nube y subirla
                    (AppState.sesionesConteo || []).forEach(localS => {
                        if (localS && localS.id && !mapSes.has(String(localS.id)) && localS.sincronizadoNube === false) {
                            mapSes.set(String(localS.id), localS);
                            guardarSesionConteoCloud(localS).catch(() => {});
                        }
                    });
                    const mergedSesiones = Array.from(mapSes.values()).sort((a, b) => {
                        const ta = new Date(a.fechaCreacion || a.fecha || 0).getTime() || 0;
                        const tb = new Date(b.fechaCreacion || b.fecha || 0).getTime() || 0;
                        return tb - ta;
                    });
                    const hash = calcularHashColeccion(mergedSesiones);
                    if (lastCollectionHashes[COLLECTIONS.SESIONES_CONTEO] !== hash) {
                        lastCollectionHashes[COLLECTIONS.SESIONES_CONTEO] = hash;
                        AppState.sesionesConteo = mergedSesiones;
                        try {
                            localStorage.setItem('bodeguita_sesiones_conteo_v1', JSON.stringify(mergedSesiones));
                        } catch (_) {}
                        if (typeof renderizarHistorialSesionesConteo === 'function') {
                            renderizarHistorialSesionesConteo();
                        }
                    }
                }, err => manejarErrorListener('sesiones_conteo', err));
                syncListeners.push(unsubSesionesConteo);

                // Listener de eliminaciones
                const unsubElim = db.collection(COLLECTIONS.ELIMINACIONES).onSnapshot(snapshot => {
                    if (!snapshot.metadata.hasPendingWrites) {
                        const newElim = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
                        const hash = calcularHashColeccion(newElim);
                        if (lastCollectionHashes[COLLECTIONS.ELIMINACIONES] !== hash) {
                            lastCollectionHashes[COLLECTIONS.ELIMINACIONES] = hash;
                            AppState.eliminaciones = newElim;
                            guardarCacheLocal();
                            solicitarRefrescoVistasDebounced();
                        }
                    }
                }, err => manejarErrorListener('eliminaciones', err));
                syncListeners.push(unsubElim);

                // Listener de clientes eliminados
                const unsubCliElim = db.collection(COLLECTIONS.CLIENTES_ELIMINADOS).onSnapshot(snapshot => {
                    if (!snapshot.metadata.hasPendingWrites) {
                        const newCliElim = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
                        const hash = calcularHashColeccion(newCliElim);
                        if (lastCollectionHashes[COLLECTIONS.CLIENTES_ELIMINADOS] !== hash) {
                            lastCollectionHashes[COLLECTIONS.CLIENTES_ELIMINADOS] = hash;
                            AppState.clientesEliminados = newCliElim;
                            const checkElim = (typeof window !== 'undefined' && typeof window.esClienteEliminadoOExcluido === 'function')
                                ? window.esClienteEliminadoOExcluido
                                : (typeof esClienteEliminadoOExcluido === 'function'
                                    ? esClienteEliminadoOExcluido
                                    : (c, list) => {
                                        const idClean = String(c?.id || c?.cedula || '').trim().toUpperCase();
                                        const nomClean = String(c?.nombre || '').trim().toLowerCase();
                                        return (list || []).some(e => {
                                            const eIdClean = String(e?.id || e?.cedula || '').trim().toUpperCase();
                                            const eNom = String(e?.nombre || '').trim().toLowerCase();
                                            return (idClean && eIdClean && idClean === eIdClean) || (nomClean && eNom && nomClean === eNom);
                                        });
                                    });
                            if (Array.isArray(AppState.clientes)) {
                                AppState.clientes = AppState.clientes.filter(c => !checkElim(c, newCliElim));
                                if (typeof clientes !== 'undefined') clientes = AppState.clientes;
                            }
                            guardarCacheLocal();
                            solicitarRefrescoVistasDebounced();
                        }
                    }
                }, err => manejarErrorListener('clientes eliminados', err));
                syncListeners.push(unsubCliElim);
            }

            // Listener de canjes de premios (Admin: todos; Cliente: únicamente sus propios canjes)
            const canjesQuery = esAdmin
                ? db.collection(COLLECTIONS.CANJES)
                : db.collection(COLLECTIONS.CANJES).where('clienteCedula', '==', cedulaUsuarioSesion);
            const unsubCanjes = canjesQuery.onSnapshot(snapshot => {
                if (!snapshot.metadata.hasPendingWrites) {
                    const newCanjes = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
                    const hash = calcularHashColeccion(newCanjes);
                    if (lastCollectionHashes[COLLECTIONS.CANJES] !== hash) {
                        lastCollectionHashes[COLLECTIONS.CANJES] = hash;
                        AppState.canjesPremios = newCanjes;
                        guardarCacheLocal();
                        solicitarRefrescoVistasDebounced();
                    }
                }
            }, err => manejarErrorListener('canjes', err));
            syncListeners.push(unsubCanjes);

            // Listener de configuración
            const unsubConfig = db.collection(COLLECTIONS.CONFIG).doc('global').onSnapshot(doc => {
                if (doc.exists && !doc.metadata.hasPendingWrites) {
                    const cfg = doc.data();
                    const hash = calcularHashColeccion(cfg);
                    if (lastCollectionHashes[COLLECTIONS.CONFIG] !== hash) {
                        lastCollectionHashes[COLLECTIONS.CONFIG] = hash;
                        if (cfg.nextProductSequence) AppState.nextProductSequence = cfg.nextProductSequence;
                        if (cfg.premioMes) AppState.premioMes = cfg.premioMes;
                        if (Array.isArray(cfg.ciclosRecuperacion)) AppState.ciclosRecuperacion = cfg.ciclosRecuperacion;
                        if (cfg.cicloRecuperacionActual) AppState.cicloRecuperacionActual = cfg.cicloRecuperacionActual;
                        const winterLive = typeof cfg.temporadaInviernoActiva === 'boolean'
                            ? cfg.temporadaInviernoActiva
                            : (typeof cfg.isWinterMode === 'boolean'
                                ? cfg.isWinterMode
                                : (cfg.premioMes ? (cfg.premioMes.estado === 'INVIERNO' || cfg.premioMes.temporadaActiva === false) : null));
                        if (winterLive !== null) {
                            if (typeof window.aplicarEstadoModoInvierno === 'function') {
                                window.aplicarEstadoModoInvierno(winterLive);
                            } else {
                                AppState.temporadaInviernoActiva = winterLive;
                                AppState.isWinterMode = winterLive;
                            }
                        }
                        if (typeof cfg.moduloCajaActivo === 'boolean') {
                            AppState.moduloCajaActivo = cfg.moduloCajaActivo;
                            try { localStorage.setItem('bodeguita_modulo_caja_activo', String(cfg.moduloCajaActivo)); } catch (_) {}
                            if (window.InventoryApp?.CajaTurnos?.actualizarBadgesTurno) {
                                window.InventoryApp.CajaTurnos.actualizarBadgesTurno();
                            }
                        }
                        if (typeof cfg.moduloResenasActivo === 'boolean') {
                            AppState.moduloResenasActivo = cfg.moduloResenasActivo;
                            try { localStorage.setItem('bodeguita_modulo_resenas_activo', String(cfg.moduloResenasActivo)); } catch (_) {}
                        } else {
                            AppState.moduloResenasActivo = false;
                            try { localStorage.setItem('bodeguita_modulo_resenas_activo', 'false'); } catch (_) {}
                        }
                        if (typeof window.aplicarVisibilidadModuloResenas === 'function') {
                            window.aplicarVisibilidadModuloResenas();
                        }
                        if (cfg.treeProgress) AppState.treeProgress = cfg.treeProgress;
                        if (Array.isArray(cfg.cuentasBancarias)) AppState.cuentasBancarias = cfg.cuentasBancarias;
                        if (cfg.telefonoWhatsApp) AppState.telefonoWhatsApp = cfg.telefonoWhatsApp;
                        if (Array.isArray(cfg.categoriasPersonalizadas)) AppState.categoriasPersonalizadas = cfg.categoriasPersonalizadas;
                        guardarCacheLocal();
                        solicitarRefrescoVistasDebounced();
                    }
                }
            }, err => manejarErrorListener('config', err));
            syncListeners.push(unsubConfig);

            // Listeners de Proveedores, Facturas y Kardex (EXCLUSIVOS DE ADMINISTRACIÓN: los clientes nunca ven estas colecciones)
            if (esAdmin) {
                // Listener de proveedores en tiempo real
                const unsubProv = db.collection(COLLECTIONS.PROVEEDORES).onSnapshot(snapshot => {
                    if (!snapshot.metadata.hasPendingWrites) {
                        const newProv = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
                        const hash = calcularHashColeccion(newProv);
                        if (lastCollectionHashes[COLLECTIONS.PROVEEDORES] !== hash) {
                            lastCollectionHashes[COLLECTIONS.PROVEEDORES] = hash;
                            AppState.proveedores = newProv;
                            if (!Array.isArray(AppState.proveedoresFrecuentes)) AppState.proveedoresFrecuentes = [];
                            newProv.forEach(p => {
                                if (p && p.nombre && !AppState.proveedoresFrecuentes.includes(p.nombre)) {
                                    AppState.proveedoresFrecuentes.push(p.nombre);
                                }
                            });
                            guardarCacheLocal();
                            if (typeof actualizarDatalistProveedores === 'function') {
                                actualizarDatalistProveedores();
                            }
                        }
                    }
                }, err => manejarErrorListener('proveedores', err));
                syncListeners.push(unsubProv);

                // Listener de facturas de compras
                const unsubFacturas = db.collection(COLLECTIONS.FACTURAS).onSnapshot(snapshot => {
                    if (!snapshot.metadata.hasPendingWrites) {
                        const newFac = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
                        const hash = calcularHashColeccion(newFac);
                        if (lastCollectionHashes[COLLECTIONS.FACTURAS] !== hash) {
                            lastCollectionHashes[COLLECTIONS.FACTURAS] = hash;
                            AppState.facturasCompras = newFac;
                            guardarCacheLocal();
                            if (typeof renderizarHistorialFacturas === 'function') {
                                renderizarHistorialFacturas();
                            }
                        }
                    }
                }, err => manejarErrorListener('facturas', err));
                syncListeners.push(unsubFacturas);

                // Listener de kardex
                const unsubKardex = db.collection(COLLECTIONS.KARDEX).onSnapshot(snapshot => {
                    if (!snapshot.metadata.hasPendingWrites) {
                        const newKdx = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
                        const hash = calcularHashColeccion(newKdx);
                        if (lastCollectionHashes[COLLECTIONS.KARDEX] !== hash) {
                            lastCollectionHashes[COLLECTIONS.KARDEX] = hash;
                            AppState.kardex = newKdx;
                            guardarCacheLocal();
                        }
                    }
                }, err => manejarErrorListener('kardex', err));
                syncListeners.push(unsubKardex);
            }

            // Listener en tiempo real de /config/gamification para Modo Invierno (respeta la nube sin sobrescribirla al arrancar)
            try {
                const unsubGamification = db.collection('config').doc('gamification').onSnapshot(doc => {
                    if (doc.exists && !doc.metadata.hasPendingWrites) {
                        const gData = doc.data();
                        const hash = calcularHashColeccion(gData);
                        if (lastCollectionHashes['config_gamification'] !== hash) {
                            lastCollectionHashes['config_gamification'] = hash;
                            const isWinter = typeof gData?.isWinterMode === 'boolean'
                                ? gData.isWinterMode
                                : Boolean(gData?.temporadaInviernoActiva);

                            if (typeof window.aplicarEstadoModoInvierno === 'function') {
                                window.aplicarEstadoModoInvierno(isWinter);
                            } else {
                                AppState.isWinterMode = isWinter;
                                AppState.temporadaInviernoActiva = isWinter;
                                if (AppState.premioMes) {
                                    AppState.premioMes.temporadaActiva = !isWinter;
                                    if (isWinter && AppState.premioMes.estado !== 'ELIMINADO') {
                                        AppState.premioMes.estado = 'INVIERNO';
                                    } else if (!isWinter && (AppState.premioMes.estado === 'INVIERNO' || AppState.premioMes.estado === 'PAUSADO')) {
                                        AppState.premioMes.estado = 'ACTIVO';
                                    }
                                }
                            }
                            solicitarRefrescoVistasDebounced();
                        }
                    }
                }, err => console.warn('[Firebase] gamification config listener fallback:', err?.message));
                syncListeners.push(unsubGamification);
            } catch (gErr) {
                console.warn('[Firebase] No se pudo inicializar listener gamification:', gErr);
            }

            // Listener en tiempo real de Notificaciones
            try {
                const unsubNotifSync = db.collection(COLLECTIONS.NOTIFICACIONES).onSnapshot(snapshot => {
                    if (snapshot.metadata && snapshot.metadata.hasPendingWrites) return;
                    const cloudNotifs = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
                    if (cloudNotifs.length > 0) {
                        const mapNotifs = new Map();
                        (AppState.notificaciones || []).forEach(n => { if (n && n.id) mapNotifs.set(n.id, n); });
                        cloudNotifs.forEach(cn => {
                            mapNotifs.set(cn.id, { ...(mapNotifs.get(cn.id) || {}), ...cn });
                        });
                        AppState.notificaciones = Array.from(mapNotifs.values()).sort((a,b) => (b.timestamp || 0) - (a.timestamp || 0));
                        guardarCacheLocal();
                        if (typeof actualizarBadgesNotificaciones === 'function') {
                            actualizarBadgesNotificaciones();
                        }
                        // Si la sesión activa corresponde a un cliente, verificar notificaciones in-app con pausa suave
                        const usuAct = window.AppState?.usuarioActual;
                        if (usuAct && (usuAct.rol === 'cliente' || (!usuAct.rol && usuAct.cedula !== 'SuperAdmin'))) {
                            if (timerCheckNotifCliente) clearTimeout(timerCheckNotifCliente);
                            timerCheckNotifCliente = setTimeout(() => {
                                if (typeof window.verificarYMostrarNotificacionesPendientesCliente === 'function') {
                                    window.verificarYMostrarNotificacionesPendientesCliente(usuAct);
                                }
                            }, 900);
                        }
                    }
                }, err => console.warn('[Firebase] Aviso en listener de notificaciones:', err?.message));
                syncListeners.push(unsubNotifSync);
            } catch (notifErr) {
                console.warn('[Firebase] No se pudo inicializar listener de notificaciones:', notifErr);
            }

            // Listener en tiempo real de Reseñas y Sugerencias de Clientes
            try {
                const unsubResenasSync = db.collection(COLLECTIONS.RESENAS_SUGERENCIAS).onSnapshot(snapshot => {
                    if (snapshot.metadata && snapshot.metadata.hasPendingWrites) return;
                    const cloudResenas = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data(), sincronizadoNube: true }));
                    AppState.resenasSugerencias = cloudResenas.sort((a, b) => Number(b.timestamp || 0) - Number(a.timestamp || 0));
                    try {
                        localStorage.setItem('bodeguita_cache_resenas_v1', JSON.stringify(AppState.resenasSugerencias));
                    } catch (_) {}
                    if (typeof actualizarBadgeResenasAdmin === 'function') {
                        actualizarBadgeResenasAdmin();
                    }
                    const activeView = document.querySelector('.view-content.active')?.id;
                    if (activeView === 'cliente-resenas' && typeof renderizarVistaResenasCliente === 'function') {
                        renderizarVistaResenasCliente();
                    } else if ((activeView === 'admin-resenas' || activeView === 'configuracion') && typeof renderizarBuzonResenasAdmin === 'function') {
                        renderizarBuzonResenasAdmin();
                    }
                }, err => console.warn('[Firebase] Aviso en listener de reseñas:', err?.message));
                syncListeners.push(unsubResenasSync);
            } catch (resErr) {
                console.warn('[Firebase] No se pudo inicializar listener de reseñas:', resErr);
            }

            // Listener en tiempo real de Pedidos / Encargos por Adelantado (Admin/Vendedor: todos; Cliente: solo los suyos)
            try {
                const rolSesionPed = String(window.AppState?.usuarioActual?.rol || '').toLowerCase();
                const esStaffPedidos = esAdmin || rolSesionPed === 'vendedor';
                const pedidosQuery = esStaffPedidos
                    ? db.collection(COLLECTIONS.PEDIDOS_ADELANTADOS)
                    : db.collection(COLLECTIONS.PEDIDOS_ADELANTADOS).where('clienteCedula', '==', cedulaUsuarioSesion);

                let primerCargaPedidos = true;
                const pedidosNotificadosIds = new Set();

                const unsubPedidosSync = pedidosQuery.onSnapshot(snapshot => {
                    if (snapshot.metadata && snapshot.metadata.hasPendingWrites) return;
                    const cloudPedidos = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data(), sincronizadoNube: true }));

                    if (esStaffPedidos) {
                        snapshot.docChanges().forEach(change => {
                            const ped = { id: change.doc.id, ...change.doc.data() };
                            if (primerCargaPedidos || enVentanaArranque()) {
                                pedidosNotificadosIds.add(ped.id);
                            } else if (change.type === 'added' && String(ped.estado || '').toUpperCase() === 'PENDIENTE' && !pedidosNotificadosIds.has(ped.id)) {
                                pedidosNotificadosIds.add(ped.id);
                                reproducirSonidoNotificacion();
                                const notifFn = window.showToast || window.showCustomToast || (window.InventoryApp && window.InventoryApp.Modal && window.InventoryApp.Modal.toast);
                                if (typeof notifFn === 'function') {
                                    const modTxt = ped.modalidadEntrega === 'DELIVERY' ? '🛵 Delivery' : '🏪 Retiro';
                                    const esPers = String(ped.tipoEncargo || '').toUpperCase() === 'PERSONALIZADO';
                                    const primerProd = Array.isArray(ped.items) && ped.items[0] ? ped.items[0].nombre : 'Encargo especial';
                                    const cuandoTxt = ped.paraCuandoTexto || ped.horaEstimada || '';
                                    const detalleNotif = esPers
                                        ? `pidió <strong>${primerProd}</strong>${cuandoTxt ? ` · 📅 ${cuandoTxt}` : ''}`
                                        : `(${ped.codigoCorto || ped.id}) · ${modTxt} · $${Number(ped.totalUSD || 0).toFixed(2)}`;
                                    notifFn(`🛍️ ¡Nuevo encargo! <strong>${ped.clienteNombre || 'Cliente'}</strong> ${detalleNotif}. <button type="button" class="btn btn-sm btn-light" style="padding:2px 8px; margin-left:8px; font-weight:700; font-size:0.75rem; border:1px solid rgba(0,0,0,0.15);" onclick="if(typeof abrirModalBandejaPedidosPOS==='function')abrirModalBandejaPedidosPOS()">Ver</button>`, 'warning', 6500);
                                }
                            }
                        });
                    } else if (!primerCargaPedidos && !enVentanaArranque()) {
                        snapshot.docChanges().forEach(change => {
                            if (change.type === 'modified') {
                                const ped = { id: change.doc.id, ...change.doc.data() };
                                if (String(ped.estado || '').toUpperCase() === 'LISTO') {
                                    reproducirSonidoNotificacion();
                                    const notifFn = window.showToast || window.showCustomToast || (window.InventoryApp && window.InventoryApp.Modal && window.InventoryApp.Modal.toast);
                                    if (typeof notifFn === 'function') {
                                        const txtListo = ped.modalidadEntrega === 'DELIVERY'
                                            ? `🛵 ¡Tu encargo ${ped.codigoCorto || ''} está listo para salir en delivery!`
                                            : `✅ ¡Tu encargo ${ped.codigoCorto || ''} ya está listo para retirar en tienda!`;
                                        notifFn(txtListo, 'success', 6500);
                                    }
                                }
                            }
                        });
                    }
                    primerCargaPedidos = false;

                    const mapPed = new Map();
                    cloudPedidos.forEach(p => { if (p && p.id) mapPed.set(String(p.id), p); });
                    const ESTADOS_FINALES_PED = new Set(['COMPLETADO', 'CANCELADO']);
                    (AppState.pedidosAdelantados || []).forEach(localP => {
                        if (!localP || !localP.id) return;
                        const key = String(localP.id);
                        const cloudP = mapPed.get(key);
                        if (!cloudP) {
                            if (localP.sincronizadoNube === false) {
                                mapPed.set(key, localP);
                                guardarPedidoAdelantadoCloud(localP).catch(() => {});
                            }
                        } else if (localP.sincronizadoNube === false) {
                            const localTs = Date.parse(localP.updatedAt || '') || 0;
                            const cloudTs = Date.parse(cloudP.updatedAt || '') || 0;
                            const localFinal = ESTADOS_FINALES_PED.has(String(localP.estado || '').toUpperCase());
                            const cloudFinal = ESTADOS_FINALES_PED.has(String(cloudP.estado || '').toUpperCase());
                            if (localTs >= cloudTs || (localFinal && !cloudFinal)) {
                                mapPed.set(key, localP);
                                guardarPedidoAdelantadoCloud(localP).catch(() => {});
                            }
                        }
                    });
                    AppState.pedidosAdelantados = Array.from(mapPed.values()).sort((a, b) => Number(b.timestamp || 0) - Number(a.timestamp || 0));
                    try {
                        localStorage.setItem('bodeguita_pedidos_adelantados_v1', JSON.stringify(AppState.pedidosAdelantados));
                    } catch (_) {}
                    if (window.InventoryApp?.PedidosAdelantados?.refrescarTodasLasVistasPedidos) {
                        window.InventoryApp.PedidosAdelantados.refrescarTodasLasVistasPedidos();
                    }
                }, err => console.warn('[Firebase] Aviso en listener de pedidos adelantados:', err?.message));
                syncListeners.push(unsubPedidosSync);
            } catch (pedErr) {
                console.warn('[Firebase] No se pudo inicializar listener de pedidos adelantados:', pedErr);
            }

        } catch (e) {
            console.warn('[Firebase] Error al iniciar listeners en tiempo real:', e);
        }
    }

    /**
     * Refresca los componentes de la interfaz de usuario de forma optimizada
     * según la vista actualmente visible en pantalla, evitando parpadeos masivos del DOM.
     */
    function refrescarTodasLasVistas() {
        const activeView = document.querySelector('.view-content.active')?.id || 
                           document.querySelector('#main-nav-tabs .nav-btn.active')?.getAttribute('data-tab');

        // Renderizar únicamente la vista activa para proteger el DOM de parpadeos
        if (!activeView || activeView === 'pos') {
            if (typeof renderizarPosProductos === 'function') renderizarPosProductos();
            if (typeof renderizarCarrito === 'function') renderizarCarrito();
        } else if (activeView === 'inventario') {
            if (typeof renderizarInventario === 'function') renderizarInventario();
            if (typeof prepararCodigoNuevoProducto === 'function') prepararCodigoNuevoProducto();
        } else if (activeView === 'clientes') {
            if (typeof renderizarClientes === 'function') renderizarClientes();
            if (typeof renderizarHistorialClientesEliminados === 'function') renderizarHistorialClientesEliminados();
        } else if (activeView === 'transacciones') {
            if (typeof renderizarTransacciones === 'function') renderizarTransacciones();
            if (typeof actualizarSelectTransacciones === 'function') actualizarSelectTransacciones();
        } else if (activeView === 'auditoria') {
            if (typeof renderizarAuditoria === 'function') renderizarAuditoria();
            if (typeof renderizarHistorialSesionesConteo === 'function') renderizarHistorialSesionesConteo();
            if (typeof renderizarHistorialAuditoria === 'function') renderizarHistorialAuditoria();
            if (typeof renderizarResumenPerdidasEconomicas === 'function') renderizarResumenPerdidasEconomicas();
        } else if (activeView === 'usuarios') {
            if (typeof renderizarUsuarios === 'function') renderizarUsuarios();
        } else if (activeView === 'historial-ventas') {
            if (typeof renderizarHistorialVentasAdmin === 'function') renderizarHistorialVentasAdmin();
        } else if (activeView === 'notificaciones') {
            if (typeof renderizarNotificaciones === 'function') renderizarNotificaciones();
        } else if (activeView === 'premio-mes-admin') {
            if (typeof renderizarConfiguradorPremioAdmin === 'function') renderizarConfiguradorPremioAdmin();
        } else if (activeView === 'cliente-catalogo') {
            if (typeof renderizarCatalogoCliente === 'function') renderizarCatalogoCliente();
            if (typeof renderizarCarritoCliente === 'function') renderizarCarritoCliente();
        } else if (activeView === 'cliente-cuenta') {
            if (typeof renderizarEstadoCuentaCliente === 'function') renderizarEstadoCuentaCliente();
        } else if (activeView === 'cliente-premio') {
            if (typeof renderizarPremioMesCliente === 'function') renderizarPremioMesCliente();
        } else if (activeView === 'cliente-resenas') {
            if (typeof renderizarVistaResenasCliente === 'function') renderizarVistaResenasCliente();
        } else if (activeView === 'admin-resenas' || activeView === 'configuracion') {
            if (typeof renderizarBuzonResenasAdmin === 'function') renderizarBuzonResenasAdmin();
        } else if (activeView === 'kiosco-view') {
            if (window.KioscoModule && typeof window.KioscoModule.actualizarVista === 'function') {
                window.KioscoModule.actualizarVista();
            }
        }

        // Siempre actualizar badges, selects y estados livianos globales
        if (typeof actualizarSelectClientes === 'function') actualizarSelectClientes();
        if (typeof actualizarUIUsuarioActual === 'function') actualizarUIUsuarioActual();
        if (typeof renderizarAbonosPendientesReportados === 'function') renderizarAbonosPendientesReportados();
        if (typeof actualizarBadgesAbonos === 'function') actualizarBadgesAbonos();
        if (typeof actualizarBadgeVentasHoy === 'function') actualizarBadgeVentasHoy();
        if (typeof actualizarBadgesNotificaciones === 'function') actualizarBadgesNotificaciones();
        if (typeof actualizarBadgesUsuarios === 'function') actualizarBadgesUsuarios();
        if (typeof actualizarBadgeResenasAdmin === 'function') actualizarBadgeResenasAdmin();
    }

    // =========================================================================
    // OPERACIONES CRUD ASÍNCRONAS CON FIRESTORE
    // =========================================================================

    /**
     * Genera metadatos ligeros de trazabilidad forense de stock (0 escrituras extra en Firestore:
     * se fusionan dentro de la misma escritura del documento del producto).
     */
    function construirRastroStock(origen, stockAntes, stockDespues, detalle = '') {
        const u = (typeof window !== 'undefined' && window.AppState && window.AppState.usuarioActual)
            ? window.AppState.usuarioActual
            : null;
        const usuario = (u && (u.nombre || u.usuario || u.id || u.cedula)) || 'Sistema';
        const antesNum = (stockAntes !== null && stockAntes !== undefined && Number.isFinite(Number(stockAntes)))
            ? Number(Number(stockAntes).toFixed(4))
            : null;
        const despuesNum = (stockDespues !== null && stockDespues !== undefined && Number.isFinite(Number(stockDespues)))
            ? Number(Number(stockDespues).toFixed(4))
            : null;
        const deltaNum = (antesNum !== null && despuesNum !== null)
            ? Number((despuesNum - antesNum).toFixed(4))
            : null;
        return {
            stockUltimoOrigen: String(origen || 'ACTUALIZACION').slice(0, 60),
            stockUltimoAntes: antesNum,
            stockUltimoDespues: despuesNum,
            stockUltimoDelta: deltaNum,
            stockUltimoUsuario: String(usuario).slice(0, 60),
            stockUltimoDetalle: String(detalle || '').slice(0, 140),
            stockUltimaFechaISO: new Date().toISOString()
        };
    }

    /**
     * CRUD: Guardar / Actualizar Producto en Firestore
     */
    async function guardarProductoCloud(producto, opciones = {}) {
        if (!producto || !producto.id) return false;

        const incluirStock = Boolean(opciones && (opciones.incluirStock === true || opciones.esNuevo === true));

        // Persistir siempre localmente primero
        if (window.InventoryApp && window.InventoryApp.Persistence) {
            window.InventoryApp.Persistence.guardar(true);
        }

        if (isQuotaExhausted) {
            actualizarUIEstadoNube('offline', 'Guardado localmente (Cuota Firestore activa)');
            return true;
        }

        actualizarUIEstadoNube('sincronizando', 'Guardando producto en Firestore...');

        try {
            if (!db) {
                await inicializarFirebase();
            }
            if (db) {
                let imagenUrl = producto.imagen || '';
                // Si la imagen está en formato base64/dataURI, asegurar su subida a Vercel Blob y respaldo en Firebase
                if (imagenUrl.startsWith('data:')) {
                    const imagenBase64Original = imagenUrl;
                    try {
                        if (window.InventoryApp && window.InventoryApp.ImageCache) {
                            const resBlob = await window.InventoryApp.ImageCache.subirImagenVercelBlob(imagenUrl, 'productos', `prod_${producto.id || Date.now()}.webp`);
                            if (resBlob && (resBlob.url || resBlob.viewUrl || resBlob.pathname)) {
                                imagenUrl = resBlob.viewUrl || resBlob.url || (resBlob.pathname ? `/api/avatar/view?pathname=${encodeURIComponent(resBlob.pathname)}` : imagenUrl);
                                producto.imagen = imagenUrl;
                                guardarRespaldoImagenProductoCloud(producto.id, imagenBase64Original, {
                                    nombre: producto.nombre || '',
                                    blobPathname: resBlob.pathname || '',
                                    blobUrl: imagenUrl
                                }).catch(() => {});
                            }
                        }
                    } catch (e) {
                        // Siguiendo los principios de la foto de perfil:
                        // No borramos la imagen a vacío (''), sino que conservamos la imagen optimizada
                        // para que Firestore la persista y se visualice en el teléfono.
                        console.warn('[Firebase] Aviso al subir producto a Vercel Blob desde guardarProducto, manteniendo copia optimizada:', e);
                    }
                }

                const docRef = db.collection(COLLECTIONS.PRODUCTOS).doc(String(producto.id));
                const esComboP = (typeof esProductoCombo === 'function')
                    ? esProductoCombo(producto)
                    : Boolean((Array.isArray(producto.items) && producto.items.length > 0) || String(producto.categoria || '').toLowerCase().includes('combo'));
                const payloadProducto = {
                    codigo: producto.codigo || '',
                    codigoBarras: String(producto.codigoBarras || producto.barcode || producto.ean || '').trim(),
                    nombre: producto.nombre || '',
                    categoria: producto.categoria || 'General',
                    costo: Number(producto.costo) || 0,
                    ganancia: Number(producto.ganancia) || 0,
                    precio: Number(producto.precio) || 0,
                    descripcion: producto.descripcion || '',
                    contenido: producto.contenido || '',
                    imagen: imagenUrl,
                    esCombo: esComboP,
                    tipo: producto.tipo || (esComboP ? 'combo' : 'producto'),
                    isCombo: esComboP,
                    items: Array.isArray(producto.items) ? producto.items : [],
                    puntosCombo: Number(producto.puntosCombo || producto.points_given || 0),
                    badge: producto.badge || '',
                    es_pesable: Boolean(producto.es_pesable || producto.esPesable),
                    esPesable: Boolean(producto.es_pesable || producto.esPesable),
                    unidad_medida: producto.unidad_medida || producto.unidadMedida || ((producto.es_pesable || producto.esPesable) ? 'kg' : 'und'),
                    unidadMedida: producto.unidad_medida || producto.unidadMedida || ((producto.es_pesable || producto.esPesable) ? 'kg' : 'und'),
                    tiene_empaque_multiple: Boolean(producto.tiene_empaque_multiple || producto.tieneEmpaqueMultiple),
                    tieneEmpaqueMultiple: Boolean(producto.tiene_empaque_multiple || producto.tieneEmpaqueMultiple),
                    empaque_nombre: producto.empaque_nombre || producto.empaqueNombre || 'Fardo',
                    empaqueNombre: producto.empaque_nombre || producto.empaqueNombre || 'Fardo',
                    empaque_contenido: Number(producto.empaque_contenido || producto.empaqueContenido || 0),
                    empaqueContenido: Number(producto.empaque_contenido || producto.empaqueContenido || 0),
                    empaque_precio: Number(producto.empaque_precio || producto.empaquePrecio || 0),
                    empaquePrecio: Number(producto.empaque_precio || producto.empaquePrecio || 0),
                    empaque_costo: Number(producto.empaque_costo || producto.empaqueCosto || 0),
                    empaqueCosto: Number(producto.empaque_costo || producto.empaqueCosto || 0),
                    enOferta: Boolean(producto.enOferta),
                    precioOferta: Number(producto.precioOferta || 0),
                    etiquetaOferta: String(producto.etiquetaOferta || '').trim(),
                    updatedAt: firebase.firestore.FieldValue.serverTimestamp()
                };
                // Regla de integridad: editar metadatos de un producto existente NUNCA debe sobrescribir el stock
                // en la nube con un valor local posiblemente desactualizado. Solo se escribe stock en creación
                // nueva o cuando el llamador lo autoriza explícitamente.
                if (incluirStock) {
                    const stockVal = Math.max(0, Number(producto.stock) || 0);
                    payloadProducto.stock = stockVal;
                    Object.assign(
                        payloadProducto,
                        construirRastroStock(
                            opciones.origen || (opciones.esNuevo ? 'CREACION_PRODUCTO' : 'EDICION_PRODUCTO'),
                            opciones.esNuevo ? 0 : (opciones.stockAntes ?? null),
                            stockVal,
                            producto.nombre || ''
                        )
                    );
                }
                await docRef.set(payloadProducto, { merge: true });

                // Actualizar secuencia global
                await db.collection(COLLECTIONS.CONFIG).doc('global').set({
                    nextProductSequence: AppState.nextProductSequence || 1
                }, { merge: true });
            }

            actualizarUIEstadoNube('conectado', 'Producto guardado en Firestore');
            return true;
        } catch (error) {
            if (esErrorDeCuota(error)) {
                manejarErrorCuota();
            } else {
                console.error('[Firebase] Error al guardar producto en Firestore:', error);
                actualizarUIEstadoNube('offline', 'Guardado localmente (Offline)');
            }
            return true;
        }
    }

    /**
     * CRUD: Ajuste ATÓMICO relativo de stock (delta +/-) usando transacción de Firestore.
     * Evita que un dispositivo con caché desactualizada sobrescriba el stock real del servidor
     * (por ej. al recibir facturas, devolver stock por rechazo/anulación o registrar mermas).
     */
    async function ajustarStockDeltaCloud(productoId, delta, camposExtra = {}) {
        const deltaNum = Number(delta);
        if (!productoId || !Number.isFinite(deltaNum) || Math.abs(deltaNum) < 0.00001) return false;

        const pidStr = String(productoId).trim();
        const prodLocal = (AppState.productos || []).find(p =>
            String(p.id).trim() === pidStr || String(p.codigo || '').trim() === pidStr
        );
        const docId = prodLocal && prodLocal.id ? String(prodLocal.id) : pidStr;

        if (window.InventoryApp && window.InventoryApp.Persistence) {
            window.InventoryApp.Persistence.guardar(true);
        }

        if (isQuotaExhausted) {
            actualizarUIEstadoNube('offline', 'Stock actualizado localmente (Cuota Firestore activa)');
            return true;
        }

        try {
            if (!db) await inicializarFirebase();
            if (!db) return false;

            const prodRef = db.collection(COLLECTIONS.PRODUCTOS).doc(docId);
            const origenRastro = (camposExtra && camposExtra._origenStock)
                ? String(camposExtra._origenStock)
                : (deltaNum > 0 ? 'INGRESO_O_DEVOLUCION' : 'SALIDA_DELTA');
            const detalleRastro = (camposExtra && camposExtra._detalleStock)
                ? String(camposExtra._detalleStock)
                : `Delta ${deltaNum > 0 ? '+' : ''}${Number(deltaNum.toFixed(4))}`;

            const extraLimpio = (camposExtra && typeof camposExtra === 'object')
                ? (sanitizarObjetoParaFirestore(camposExtra) || {})
                : {};
            delete extraLimpio.stock;
            delete extraLimpio._origenStock;
            delete extraLimpio._detalleStock;

            let stockFinalServidor = null;
            let rastroAplicado = null;
            try {
                await db.runTransaction(async (tx) => {
                    const snap = await tx.get(prodRef);
                    const stockBase = snap.exists
                        ? Number(snap.data()?.stock || 0)
                        : Number(prodLocal?.stock || 0);
                    const nuevoStock = Math.max(0, Number((stockBase + deltaNum).toFixed(4)));
                    stockFinalServidor = nuevoStock;
                    rastroAplicado = construirRastroStock(origenRastro, stockBase, nuevoStock, detalleRastro);
                    tx.set(prodRef, {
                        ...extraLimpio,
                        ...rastroAplicado,
                        stock: nuevoStock,
                        updatedAt: firebase.firestore.FieldValue.serverTimestamp()
                    }, { merge: true });
                });
            } catch (txErr) {
                // Fallback seguro si el dispositivo está temporalmente sin conexión (incremento atómico nativo)
                const msg = String(txErr?.message || '').toLowerCase();
                if (esErrorDeCuota(txErr)) throw txErr;
                if (msg.includes('offline') || msg.includes('unavailable') || msg.includes('network') || txErr?.code === 'unavailable') {
                    rastroAplicado = construirRastroStock(origenRastro + '_OFFLINE', null, null, detalleRastro);
                    rastroAplicado.stockUltimoDelta = Number(deltaNum.toFixed(4));
                    await prodRef.set({
                        ...extraLimpio,
                        ...rastroAplicado,
                        stock: firebase.firestore.FieldValue.increment(Number(deltaNum.toFixed(4))),
                        updatedAt: firebase.firestore.FieldValue.serverTimestamp()
                    }, { merge: true });
                } else {
                    throw txErr;
                }
            }

            if (prodLocal && stockFinalServidor !== null) {
                prodLocal.stock = stockFinalServidor;
                if (rastroAplicado) Object.assign(prodLocal, rastroAplicado);
                if (window.InventoryApp?.Persistence?.guardar) {
                    window.InventoryApp.Persistence.guardar(false);
                }
            }
            return true;
        } catch (error) {
            if (esErrorDeCuota(error)) {
                manejarErrorCuota();
            } else {
                console.error('[Firebase] Error en ajustarStockDeltaCloud:', error);
            }
            return false;
        }
    }

    /**
     * CRUD: Eliminar Producto de Firestore
     */
    async function eliminarProductoCloud(productoId) {
        if (!productoId) return false;

        if (window.InventoryApp && window.InventoryApp.Persistence) {
            window.InventoryApp.Persistence.guardar(true);
        }

        if (isQuotaExhausted) {
            actualizarUIEstadoNube('offline', 'Eliminado localmente (Cuota Firestore activa)');
            return true;
        }

        actualizarUIEstadoNube('sincronizando', 'Actualizando inventario en la nube...');

        try {
            if (db) {
                await db.collection(COLLECTIONS.PRODUCTOS).doc(String(productoId)).delete();
            }
            actualizarUIEstadoNube('conectado', 'Inventario actualizado en Firestore');
            return true;
        } catch (error) {
            if (esErrorDeCuota(error)) {
                manejarErrorCuota();
            } else {
                console.error('[Firebase] Error al eliminar producto en Firestore:', error);
                actualizarUIEstadoNube('offline', 'Modificado localmente (Offline)');
            }
            return true;
        }
    }

    /**
     * CRUD: Procesar Venta Atómica en Firestore (Registrar Venta y Descontar Stock de Productos)
     */
    async function registrarVentaCloud(venta, itemsVendidos) {
        if (!venta || !venta.id) return false;

        if (window.InventoryApp && window.InventoryApp.Persistence) {
            window.InventoryApp.Persistence.guardar(true);
        }

        if (isQuotaExhausted) {
            actualizarUIEstadoNube('offline', 'Venta guardada localmente (Cuota Firestore activa)');
            return true;
        }

        actualizarUIEstadoNube('sincronizando', 'Procesando venta en Firestore...');

        try {
            if (!db) {
                await inicializarFirebase();
            }
            if (db) {
                // 1. Preparar payload limpio de la venta
                const ventaRef = db.collection(COLLECTIONS.VENTAS).doc(String(venta.id));
                const esVentaCredito = Boolean(
                    venta.tipo === 'Crédito' || venta.tipo === 'credito' ||
                    venta.tipoPago === 'Crédito' || venta.tipoPago === 'credito' ||
                    venta.metodoPago === 'Crédito' || venta.metodoPago === 'credito' ||
                    venta.modalidad === 'CREDITO' || venta.esCredito === true ||
                    String(venta.id || '').toUpperCase().startsWith('CRE_') ||
                    venta.referencia === 'CRÉDITO-REGISTRADO' ||
                    String(venta.referencia || '').toLowerCase().includes('crédito') ||
                    String(venta.metodoDetalle || '').toLowerCase().includes('crédito')
                );
                const ventaDataLimpia = sanitizarObjetoParaFirestore({
                    id: String(venta.id),
                    clienteId: venta.clienteId || '',
                    clienteNombre: venta.clienteNombre || '',
                    clienteCedula: venta.clienteCedula || '',
                    clienteTelefono: venta.clienteTelefono || '',
                    codigoOficial: venta.codigoOficial || '',
                    usuarioId: venta.usuarioId ? String(venta.usuarioId) : '',
                    vendedorId: venta.vendedorId || '',
                    vendedorNombre: venta.vendedorNombre || '',
                    turnoId: venta.turnoId || '',
                    fecha: venta.fecha || '',
                    items: Array.isArray(venta.items) ? venta.items : [],
                    total: Number(venta.total) || 0,
                    totalUSD: Number(venta.totalUSD || venta.total) || 0,
                    totalVES: Number(venta.totalVES) || 0,
                    tipo: esVentaCredito ? 'Crédito' : (venta.tipo || 'Contado'),
                    tipoPago: esVentaCredito ? 'Crédito' : (venta.tipoPago || venta.tipo || 'Contado'),
                    metodoPago: esVentaCredito ? 'Crédito' : (venta.metodoPago || venta.tipo || 'Contado'),
                    modalidad: esVentaCredito ? 'CREDITO' : (venta.modalidad || 'CONTADO'),
                    esCredito: esVentaCredito,
                    metodoDetalle: venta.metodoDetalle || '',
                    referencia: venta.referencia || '',
                    motivo: venta.motivo || '',
                    concepto: venta.concepto || '',
                    nota: venta.nota || '',
                    esCargoManual: Boolean(venta.esCargoManual),
                    esPrestamo: Boolean(venta.esPrestamo),
                    esKiosco: Boolean(venta.esKiosco),
                    afectaInventario: venta.afectaInventario !== undefined ? Boolean(venta.afectaInventario) : true,
                    descontadoInventario: venta.descontadoInventario !== undefined ? Boolean(venta.descontadoInventario) : true,
                    confirmada: venta.confirmada !== undefined ? Boolean(venta.confirmada) : (esVentaCredito ? true : (String(venta.estado || '').toUpperCase() !== 'PENDIENTE_CONFIRMACION' && String(venta.estado || '').toUpperCase() !== 'PENDIENTE')),
                    origen: venta.origen || '',
                    estado: venta.estado || (esVentaCredito ? 'CONFIRMADO' : 'CONFIRMADA'),
                    subtotalSinDescuento: Number(venta.subtotalSinDescuento || venta.total || 0),
                    descuentoUSD: Number(venta.descuentoUSD || 0),
                    descuentoTipo: venta.descuentoTipo || '',
                    descuentoValor: Number(venta.descuentoValor || 0),
                    descuentoPorcentaje: Number(venta.descuentoPorcentaje || 0),
                    descuentoMotivo: venta.descuentoMotivo || ''
                }) || {};
                ventaDataLimpia.updatedAt = firebase.firestore.FieldValue.serverTimestamp();
                const esSaldoInicialFiado = String(venta.id || '').toUpperCase().startsWith('V_FIADO_') ||
                    (Array.isArray(venta.items) && venta.items.some(i => i && i.productoId === 'SALDO_INICIAL'));
                if (!venta.createdAt && !esSaldoInicialFiado) {
                    ventaDataLimpia.createdAt = firebase.firestore.FieldValue.serverTimestamp();
                }

                // 2. Calcular consumo neto por documento de producto (respetando factorStock / stockDescontado)
                const debeDescontarStock = Boolean(
                    ventaDataLimpia.afectaInventario !== false &&
                    ventaDataLimpia.descontadoInventario !== false &&
                    !ventaDataLimpia.esCargoManual &&
                    !ventaDataLimpia.esPrestamo &&
                    !esSaldoInicialFiado
                );

                const consumoPorDoc = new Map();
                if (debeDescontarStock && Array.isArray(itemsVendidos) && itemsVendidos.length > 0) {
                    itemsVendidos.forEach(item => {
                        if (!item) return;
                        const pidRaw = item.productoId || item.id;
                        if (!pidRaw) return;
                        const pid = String(pidRaw).trim();
                        if (!pid || pid === 'SALDO_INICIAL' || pid === 'CARGO_MANUAL') return;
                        const factor = Number(item.factorStock || 1);
                        const qty = Number(item.stockDescontado || (Number(item.cantidad || 0) * factor));
                        if (!Number.isFinite(qty) || qty <= 0) return;

                        const prodActual = (AppState.productos || []).find(p =>
                            String(p.id).trim() === pid || String(p.codigo || '').trim() === pid
                        );
                        const docId = prodActual && prodActual.id ? String(prodActual.id) : pid;
                        const prev = consumoPorDoc.get(docId) || { docId, prodActual, consumo: 0 };
                        prev.consumo = Number((prev.consumo + qty).toFixed(4));
                        if (!prev.prodActual && prodActual) prev.prodActual = prodActual;
                        consumoPorDoc.set(docId, prev);
                    });
                }

                // 3. Ejecutar transacción atómica en Firestore:
                //    - Verifica idempotencia (si la venta ya había descontado stock en nube, NO vuelve a descontar)
                //    - Lee el stock REAL del servidor y resta el consumo relativo (NUNCA sobrescribe con caché local vieja)
                const nuevosStocksConfirmados = new Map();
                try {
                    await db.runTransaction(async (tx) => {
                        const ventaSnap = await tx.get(ventaRef);
                        const yaDescontadaEnNube = Boolean(ventaSnap.exists && ventaSnap.data()?.descontadoInventario === true);

                        const lecturasProds = [];
                        if (!yaDescontadaEnNube && consumoPorDoc.size > 0) {
                            for (const entry of consumoPorDoc.values()) {
                                const prodRef = db.collection(COLLECTIONS.PRODUCTOS).doc(entry.docId);
                                const prodSnap = await tx.get(prodRef);
                                lecturasProds.push({ entry, prodRef, prodSnap });
                            }
                        }

                        tx.set(ventaRef, ventaDataLimpia, { merge: true });

                        const origenVentaTag = venta.esKiosco
                            ? 'VENTA_KIOSCO'
                            : (venta.origen ? `VENTA_${String(venta.origen).toUpperCase().replace(/[^A-Z0-9_]/g, '_')}` : 'VENTA_POS');
                        lecturasProds.forEach(({ entry, prodRef, prodSnap }) => {
                            const serverStock = prodSnap.exists
                                ? Number(prodSnap.data()?.stock || 0)
                                : Math.max(0, Number(entry.prodActual?.stock || 0) + entry.consumo);
                            const nuevoStock = Math.max(0, Number((serverStock - entry.consumo).toFixed(4)));
                            const rastroVenta = construirRastroStock(
                                origenVentaTag,
                                serverStock,
                                nuevoStock,
                                `Venta ${venta.id} (${venta.clienteNombre || 'Cliente'})`
                            );
                            nuevosStocksConfirmados.set(entry.docId, { prodActual: entry.prodActual, nuevoStock, rastroVenta });
                            tx.set(prodRef, {
                                ...rastroVenta,
                                stock: nuevoStock,
                                updatedAt: firebase.firestore.FieldValue.serverTimestamp()
                            }, { merge: true });
                        });
                    });

                    // Alinear el stock en memoria local con el stock real recién confirmado en Firestore
                    nuevosStocksConfirmados.forEach(({ prodActual, nuevoStock, rastroVenta }) => {
                        if (prodActual) {
                            prodActual.stock = nuevoStock;
                            if (rastroVenta) Object.assign(prodActual, rastroVenta);
                        }
                    });
                    if (nuevosStocksConfirmados.size > 0 && window.InventoryApp?.Persistence?.guardar) {
                        window.InventoryApp.Persistence.guardar(false);
                    }
                } catch (txError) {
                    if (esErrorDeCuota(txError)) throw txError;
                    const errMsg = String(txError?.message || '').toLowerCase();
                    if (errMsg.includes('offline') || errMsg.includes('unavailable') || errMsg.includes('network') || txError?.code === 'unavailable') {
                        // Fallback offline seguro: decremento atómico relativo (jamás sobrescribir con número absoluto viejo)
                        const batch = db.batch();
                        batch.set(ventaRef, ventaDataLimpia, { merge: true });
                        consumoPorDoc.forEach((entry) => {
                            const prodRef = db.collection(COLLECTIONS.PRODUCTOS).doc(entry.docId);
                            const rastroOff = construirRastroStock('VENTA_OFFLINE', null, null, `Venta ${venta.id}`);
                            rastroOff.stockUltimoDelta = -entry.consumo;
                            batch.set(prodRef, {
                                ...rastroOff,
                                stock: firebase.firestore.FieldValue.increment(-entry.consumo),
                                updatedAt: firebase.firestore.FieldValue.serverTimestamp()
                            }, { merge: true });
                        });
                        await batch.commit();
                    } else {
                        throw txError;
                    }
                }
            }

            actualizarUIEstadoNube('conectado', 'Venta registrada en Firestore');
            return true;
        } catch (error) {
            if (esErrorDeCuota(error)) {
                manejarErrorCuota();
            } else {
                console.error('[Firebase] Error al registrar venta en Firestore:', error);
                actualizarUIEstadoNube('offline', 'Venta guardada localmente (Offline)');
            }
            return false;
        }
    }

    /**
     * CRUD: Actualizar estado de confirmación de una venta en Firestore
     */
    async function guardarVentaEstadoCloud(ventaId, nuevoEstado = 'CONFIRMADO', confirmada = true, camposExtra = {}) {
        if (!ventaId) return false;
        try {
            if (db && !isQuotaExhausted) {
                const docRef = db.collection(COLLECTIONS.VENTAS).doc(String(ventaId));
                const extra = (camposExtra && typeof camposExtra === 'object')
                    ? (sanitizarObjetoParaFirestore(camposExtra) || {})
                    : {};
                await docRef.set({
                    ...extra,
                    estado: nuevoEstado,
                    confirmada: Boolean(confirmada),
                    updatedAt: firebase.firestore.FieldValue.serverTimestamp()
                }, { merge: true });
            }
            return true;
        } catch (err) {
            console.warn('[Firebase] Aviso al actualizar estado de venta:', err);
            return false;
        }
    }

    /**
     * CRUD: Eliminar ventas en Firestore (soporta ID individual o array de IDs)
     */
    async function eliminarVentasCloud(ventasIds) {
        if (!ventasIds) return false;
        const ids = Array.isArray(ventasIds) ? ventasIds : [ventasIds];
        if (ids.length === 0) return true;

        if (window.InventoryApp && window.InventoryApp.Persistence) {
            window.InventoryApp.Persistence.guardar(true);
        }

        if (isQuotaExhausted) {
            actualizarUIEstadoNube('offline', 'Ventas eliminadas localmente (Cuota Firestore activa)');
            return true;
        }

        actualizarUIEstadoNube('sincronizando', 'Limpiando ventas en Firestore...');

        try {
            if (db) {
                const chunkSize = 400;
                for (let i = 0; i < ids.length; i += chunkSize) {
                    const chunk = ids.slice(i, i + chunkSize);
                    const batch = db.batch();
                    chunk.forEach(vid => {
                        const docRef = db.collection(COLLECTIONS.VENTAS).doc(String(vid));
                        batch.delete(docRef);
                    });
                    await batch.commit();
                }
            }
            actualizarUIEstadoNube('conectado', 'Historial de ventas sincronizado en Firestore');
            return true;
        } catch (error) {
            if (esErrorDeCuota(error)) {
                manejarErrorCuota();
            } else {
                console.error('[Firebase] Error al eliminar ventas en Firestore:', error);
                actualizarUIEstadoNube('offline', 'Modificado localmente (Offline)');
            }
            return true;
        }
    }

    // Control de escrituras redundantes de clientes (anti-bucle y anti-ráfaga)
    const _clientesGuardadosHashes = new Map();
    const _clientesUltimoGuardado = new Map();
    const _clientesUltimaDeuda = new Map();

    /**
     * CRUD: Guardar / Registrar Cliente en Firestore
     */
    async function guardarClienteCloud(cliente, options = {}) {
        if (!cliente || !cliente.id) return false;

        const silent = Boolean(options && options.silent);
        const force = Boolean(options && options.force);

        const deudaActualNum = Number(cliente.deudaUSD || 0);
        const deudaPrevia = _clientesUltimaDeuda.get(cliente.id);
        const cambioDeuda = deudaPrevia === undefined || Math.abs(deudaActualNum - deudaPrevia) > 0.004;

        // Dirty-check integral para evitar escrituras redundantes y parpadeo visual en la UI
        const keyHash = `${cliente.id}_${cliente.cedula || ''}_${cliente.usuarioId || ''}_${cliente.codigoOficial || ''}_${cliente.nombre || ''}_${cliente.telefono || ''}_${cliente.email || ''}_${deudaActualNum}_${Number(cliente.deudaInicialUSD || 0)}`;
        
        const now = Date.now();
        const ultimoTimestamp = _clientesUltimoGuardado.get(cliente.id) || 0;

        if (!force && _clientesGuardadosHashes.get(cliente.id) === keyHash) {
            return true;
        }

        // Anti-ráfaga por cliente: mínimo 4s salvo que sea forzado o haya cambiado el saldo deudor
        if (!force && !cambioDeuda && (now - ultimoTimestamp < 4000)) {
            return true;
        }

        // Registrar hash, deuda e timestamp inmediatamente antes de la llamada asíncrona para absorber llamadas en paralelo
        _clientesGuardadosHashes.set(cliente.id, keyHash);
        _clientesUltimoGuardado.set(cliente.id, now);
        _clientesUltimaDeuda.set(cliente.id, deudaActualNum);

        if (window.InventoryApp && window.InventoryApp.Persistence) {
            window.InventoryApp.Persistence.guardar(false);
        }

        if (isQuotaExhausted) {
            if (!silent) actualizarUIEstadoNube('offline', 'Cliente guardado localmente (Cuota Firestore activa)');
            return true;
        }

        if (!silent) {
            actualizarUIEstadoNube('sincronizando', 'Guardando cliente en Firestore...');
        }

        try {
            if (db) {
                const docRef = db.collection(COLLECTIONS.CLIENTES).doc(String(cliente.id));
                const clienteData = {
                    id: String(cliente.id),
                    nombre: cliente.nombre || '',
                    telefono: cliente.telefono || '',
                    email: cliente.email || '',
                    deudaUSD: Number(cliente.deudaUSD || 0),
                    deudaInicialUSD: Number(cliente.deudaInicialUSD || 0),
                    updatedAt: firebase.firestore.FieldValue.serverTimestamp()
                };
                if (cliente.usuarioId) clienteData.usuarioId = String(cliente.usuarioId);
                if (cliente.cedula) clienteData.cedula = String(cliente.cedula);
                if (cliente.codigoOficial) clienteData.codigoOficial = String(cliente.codigoOficial);
                await docRef.set(clienteData, { merge: true });
            }

            if (!silent) {
                actualizarUIEstadoNube('conectado', 'Cliente guardado en Firestore');
            }
            return true;
        } catch (error) {
            if (esErrorDeCuota(error)) {
                manejarErrorCuota();
            } else {
                console.error('[Firebase] Error al guardar cliente en Firestore:', error);
                if (!silent) actualizarUIEstadoNube('offline', 'Cliente guardado localmente (Offline)');
            }
            return true;
        }
    }

    /**
     * CRUD: Eliminar Cliente de Firestore y registrar en ClientesEliminados
     */
    async function eliminarClienteCloud(clienteId, registroEliminado) {
        if (!clienteId) return false;

        // Asegurar que quede registrado en memoria en clientesEliminados
        if (registroEliminado) {
            if (!Array.isArray(AppState.clientesEliminados)) AppState.clientesEliminados = [];
            const yaRegistrado = AppState.clientesEliminados.some(e => e.id === registroEliminado.id || (e.id && String(e.id).toUpperCase() === String(clienteId).toUpperCase()));
            if (!yaRegistrado) {
                AppState.clientesEliminados.push(registroEliminado);
            }
        }

        // Purgar de AppState.clientes y window.clientes inmediatamente
        const norm = s => String(s || '').trim().toUpperCase().replace(/[\s\-_]/g, '').replace(/O/g, '0');
        const targetNorm = norm(clienteId);
        if (Array.isArray(AppState.clientes)) {
            AppState.clientes = AppState.clientes.filter(c => {
                if (!c) return false;
                if (c.id === clienteId || String(c.id).toUpperCase() === String(clienteId).toUpperCase()) return false;
                if (norm(c.id) === targetNorm) return false;
                return true;
            });
            if (typeof clientes !== 'undefined') clientes = AppState.clientes;
        }

        if (window.InventoryApp && window.InventoryApp.Persistence) {
            window.InventoryApp.Persistence.guardar(true);
        }

        if (isQuotaExhausted) {
            actualizarUIEstadoNube('offline', 'Cliente eliminado localmente (Cuota Firestore activa)');
            return true;
        }

        actualizarUIEstadoNube('sincronizando', 'Actualizando clientes en Firestore...');

        try {
            if (db) {
                const batch = db.batch();
                const idsAEliminarDoc = new Set([String(clienteId)]);
                if (registroEliminado) {
                    if (registroEliminado.id) idsAEliminarDoc.add(String(registroEliminado.id));
                    if (registroEliminado.cedula) idsAEliminarDoc.add(String(registroEliminado.cedula));
                    if (Array.isArray(registroEliminado.codigosAnteriores)) {
                        registroEliminado.codigosAnteriores.forEach(c => idsAEliminarDoc.add(String(c)));
                    }
                }
                if (/^CLI-[0O]13$/i.test(clienteId)) {
                    idsAEliminarDoc.add('CLI-013');
                    idsAEliminarDoc.add('cli-o13');
                    idsAEliminarDoc.add('CLI-O13');
                }

                idsAEliminarDoc.forEach(idDoc => {
                    const cliRef = db.collection(COLLECTIONS.CLIENTES).doc(idDoc);
                    batch.delete(cliRef);
                });

                // Guardar en papelera de clientes eliminados
                if (registroEliminado) {
                    const elimRef = db.collection(COLLECTIONS.CLIENTES_ELIMINADOS).doc(String(clienteId));
                    batch.set(elimRef, {
                        ...registroEliminado,
                        deletedAt: firebase.firestore.FieldValue.serverTimestamp()
                    });
                }

                await batch.commit();
            }

            actualizarUIEstadoNube('conectado', 'Cliente actualizado en Firestore');
            return true;
        } catch (error) {
            if (esErrorDeCuota(error)) {
                manejarErrorCuota();
            } else {
                console.error('[Firebase] Error al eliminar cliente en Firestore:', error);
                actualizarUIEstadoNube('offline', 'Cliente eliminado localmente (Offline)');
            }
            return true;
        }
    }

    /**
     * CRUD: Fusionar y Unificar dos clientes en Firestore (Transfiere compras, abonos y deudas)
     */
    async function fusionarClientesCloud(idPrincipal, idSecundario, clientePrincipalData, ventasModificadas = [], abonosModificados = []) {
        if (!idPrincipal || !idSecundario) return false;

        if (window.InventoryApp && window.InventoryApp.Persistence) {
            window.InventoryApp.Persistence.guardar(true);
        }

        if (isQuotaExhausted) {
            actualizarUIEstadoNube('offline', 'Clientes fusionados localmente (Cuota Firestore)');
            return true;
        }

        actualizarUIEstadoNube('sincronizando', 'Unificando clientes y cuentas en Firestore...');

        try {
            if (db) {
                const batch = db.batch();

                // 1. Eliminar cliente secundario de colección activa
                const secRef = db.collection(COLLECTIONS.CLIENTES).doc(String(idSecundario));
                batch.delete(secRef);

                // 2. Guardar registro en clientes fusionados y eliminados
                const fusRef = db.collection(COLLECTIONS.CLIENTES_FUSIONADOS).doc(String(idSecundario));
                batch.set(fusRef, {
                    idOrigen: String(idSecundario),
                    idDestino: String(idPrincipal),
                    fecha: firebase.firestore.FieldValue.serverTimestamp()
                }, { merge: true });

                const elimRef = db.collection(COLLECTIONS.CLIENTES_ELIMINADOS).doc(String(idSecundario));
                const secNom = (AppState.clientes?.find(c => c.id === idSecundario)?.nombre) || 'Cliente Secundario Fusionado';
                batch.set(elimRef, {
                    id: String(idSecundario),
                    nombre: String(idSecundario),
                    nombreOriginal: secNom,
                    motivo: 'FUSIÓN / UNIFICACIÓN',
                    comentario: `Fusionado en el cliente ${idPrincipal} (${clientePrincipalData?.nombre || ''})`,
                    fecha: new Date().toISOString().replace('T', ' ').substring(0, 16),
                    fusionadoEn: String(idPrincipal),
                    idDestino: String(idPrincipal),
                    deletedAt: firebase.firestore.FieldValue.serverTimestamp()
                }, { merge: true });

                // Limpiar posible documento fantasma en `usuarios/{idSecundario}` (sin nombre, email ni rol)
                try {
                    const ghostUserSnap = await db.collection(COLLECTIONS.USUARIOS).doc(String(idSecundario)).get();
                    if (ghostUserSnap.exists) {
                        const gd = ghostUserSnap.data() || {};
                        if (!gd.nombre && !gd.email && !gd.rol && !gd.password) {
                            batch.delete(ghostUserSnap.ref);
                        }
                    }
                } catch (_ghostErr) {}

                // 3. Actualizar cliente principal consolidado
                const prinRef = db.collection(COLLECTIONS.CLIENTES).doc(String(idPrincipal));
                const prinData = sanitizarObjetoParaFirestore({
                    ...clientePrincipalData,
                    id: String(idPrincipal),
                    updatedAt: firebase.firestore.FieldValue.serverTimestamp()
                }) || {};
                batch.set(prinRef, prinData, { merge: true });

                // 4. Actualizar ventas reasignadas
                (ventasModificadas || []).forEach(v => {
                    if (v && v.id) {
                        const vRef = db.collection(COLLECTIONS.VENTAS).doc(String(v.id));
                        batch.set(vRef, sanitizarObjetoParaFirestore(v), { merge: true });
                    }
                });

                // 5. Actualizar abonos reasignados
                (abonosModificados || []).forEach(a => {
                    if (a && a.id) {
                        const aRef = db.collection(COLLECTIONS.ABONOS).doc(String(a.id));
                        batch.set(aRef, sanitizarObjetoParaFirestore(a), { merge: true });
                    }
                });

                await batch.commit();
            }

            actualizarUIEstadoNube('conectado', 'Clientes unificados con éxito en Firestore');
            return true;
        } catch (error) {
            console.warn('[Firebase] Error al fusionar clientes en Firestore:', error);
            actualizarUIEstadoNube('offline', 'Fusión guardada localmente (Offline)');
            return true;
        }
    }

    /**
     * CRUD: Guardar Abono / Pago en Firestore
     */
    async function guardarAbonoCloud(abono) {
        if (!abono) return false;

        if (window.InventoryApp && window.InventoryApp.Persistence) {
            window.InventoryApp.Persistence.guardar(true);
        }

        if (isQuotaExhausted) {
            actualizarUIEstadoNube('offline', 'Pago guardado localmente (Cuota Firestore activa)');
            return true;
        }

        actualizarUIEstadoNube('sincronizando', 'Registrando pago en Firestore...');

        try {
            if (!db) {
                await inicializarFirebase();
            }

            if (db) {
                const id = String(abono.id || `ABN_${Date.now()}`);
                const docRef = db.collection(COLLECTIONS.ABONOS).doc(id);
                const payload = sanitizarObjetoParaFirestore({ ...abono, id }) || {};
                try {
                    if (firebase && firebase.firestore && firebase.firestore.FieldValue) {
                        payload.updatedAt = firebase.firestore.FieldValue.serverTimestamp();
                        if (!payload.createdAt) {
                            payload.createdAt = firebase.firestore.FieldValue.serverTimestamp();
                        }
                    } else {
                        const nowIso = new Date().toISOString();
                        payload.updatedAt = nowIso;
                        if (!payload.createdAt) payload.createdAt = nowIso;
                    }
                } catch (tsErr) {
                    payload.updatedAt = new Date().toISOString();
                }

                await docRef.set(payload, { merge: true });
                console.log('[Firebase] Abono guardado exitosamente en Firestore:', id);
            }

            actualizarUIEstadoNube('conectado', 'Pago registrado en Firestore');
            return true;
        } catch (error) {
            if (esErrorDeCuota(error)) {
                manejarErrorCuota();
            } else {
                console.error('[Firebase] Error al registrar abono en Firestore:', error);
                actualizarUIEstadoNube('offline', 'Pago guardado localmente (Offline)');
            }
            return false;
        }
    }

    /**
     * CRUD: Guardar / Actualizar Transacción Bancaria
     */
    async function guardarTransaccionCloud(tx) {
        if (!tx || !tx.id) return false;

        if (window.InventoryApp && window.InventoryApp.Persistence) {
            window.InventoryApp.Persistence.guardar(true);
        }

        if (isQuotaExhausted) {
            actualizarUIEstadoNube('offline', 'Transacción guardada localmente');
            return true;
        }

        actualizarUIEstadoNube('sincronizando', 'Guardando transacción...');

        try {
            if (!db) {
                await inicializarFirebase();
            }

            if (db) {
                const id = String(tx.id);
                const docRef = db.collection(COLLECTIONS.TRANSACCIONES).doc(id);
                const payload = sanitizarObjetoParaFirestore({ ...tx, id }) || {};
                try {
                    if (firebase && firebase.firestore && firebase.firestore.FieldValue) {
                        payload.updatedAt = firebase.firestore.FieldValue.serverTimestamp();
                    } else {
                        payload.updatedAt = new Date().toISOString();
                    }
                } catch (tsErr) {
                    payload.updatedAt = new Date().toISOString();
                }

                await docRef.set(payload, { merge: true });
                console.log('[Firebase] Transacción guardada exitosamente en Firestore:', id);
            }

            actualizarUIEstadoNube('conectado', 'Transacción guardada');
            return true;
        } catch (error) {
            if (esErrorDeCuota(error)) {
                manejarErrorCuota();
            } else {
                console.error('[Firebase] Error al guardar transacción:', error);
                actualizarUIEstadoNube('offline', 'Transacción guardada localmente (Offline)');
            }
            return false;
        }
    }

    /**
     * CRUD: Eliminar Transacción de Firestore
     */
    async function eliminarTransaccionCloud(txId) {
        if (!txId) return false;
        const id = String(txId);

        if (isQuotaExhausted) {
            actualizarUIEstadoNube('offline', 'Transacción eliminada localmente');
            return true;
        }

        actualizarUIEstadoNube('sincronizando', 'Eliminando transacción de la nube...');

        try {
            if (!db) {
                await inicializarFirebase();
            }

            if (db) {
                await db.collection(COLLECTIONS.TRANSACCIONES).doc(id).delete();
                console.log('[Firebase] Transacción eliminada en Firestore:', id);
            }

            actualizarUIEstadoNube('conectado', 'Transacción eliminada');
            return true;
        } catch (error) {
            if (esErrorDeCuota(error)) {
                manejarErrorCuota();
            } else {
                console.error('[Firebase] Error al eliminar transacción en Firestore:', error);
                actualizarUIEstadoNube('offline', 'Transacción eliminada localmente (Offline)');
            }
            return false;
        }
    }

    /**
     * CRUD: Eliminar Abono de Firestore
     */
    async function eliminarAbonoCloud(abonoId) {
        if (!abonoId) return false;
        const id = String(abonoId);

        if (isQuotaExhausted) return true;

        try {
            if (!db) {
                await inicializarFirebase();
            }
            if (db) {
                await db.collection(COLLECTIONS.ABONOS).doc(id).delete();
                console.log('[Firebase] Abono eliminado en Firestore:', id);
            }
            return true;
        } catch (error) {
            if (esErrorDeCuota(error)) {
                manejarErrorCuota();
            } else {
                console.error('[Firebase] Error al eliminar abono en Firestore:', error);
            }
            return false;
        }
    }

    /**
     * CRUD: Eliminar Lote de Transacciones y Abonos de Firestore
     */
    async function eliminarTransaccionesLoteCloud(txIds = [], abonoIds = []) {
        if (!txIds.length && !abonoIds.length) return true;

        if (isQuotaExhausted) return true;

        actualizarUIEstadoNube('sincronizando', 'Eliminando historial de transacciones...');

        try {
            if (!db) {
                await inicializarFirebase();
            }
            if (db) {
                const batch = db.batch();
                let opCount = 0;

                txIds.forEach(id => {
                    const ref = db.collection(COLLECTIONS.TRANSACCIONES).doc(String(id));
                    batch.delete(ref);
                    opCount++;
                });

                abonoIds.forEach(id => {
                    const ref = db.collection(COLLECTIONS.ABONOS).doc(String(id));
                    batch.delete(ref);
                    opCount++;
                });

                if (opCount > 0) {
                    await batch.commit();
                    console.log(`[Firebase] Lote de ${opCount} registros eliminados en Firestore.`);
                }
            }
            actualizarUIEstadoNube('conectado', 'Historial eliminado');
            return true;
        } catch (error) {
            if (esErrorDeCuota(error)) {
                manejarErrorCuota();
            } else {
                console.error('[Firebase] Error en lote eliminando en Firestore:', error);
                actualizarUIEstadoNube('offline', 'Historial eliminado localmente (Offline)');
            }
            return false;
        }
    }

    /**
     * CRUD: Guardar / Actualizar Notificación en Firestore
     */
    async function guardarNotificacionCloud(notif) {
        if (!notif || !notif.id) return false;
        if (isQuotaExhausted) return true;

        try {
            if (!db) await inicializarFirebase();
            if (db) {
                const id = String(notif.id);
                const docRef = db.collection(COLLECTIONS.NOTIFICACIONES).doc(id);
                const payload = sanitizarObjetoParaFirestore({ ...notif, id }) || {};
                payload.updatedAt = new Date().toISOString();
                await docRef.set(payload, { merge: true });
                console.log('[Firebase] Notificación sincronizada en Firestore:', id);
            }
            return true;
        } catch (error) {
            if (esErrorDeCuota(error)) {
                manejarErrorCuota();
            } else {
                console.error('[Firebase] Error al guardar notificación en Firestore:', error);
            }
            return false;
        }
    }

    /**
     * CRUD: Cargar Reseñas y Sugerencias directamente desde Firestore
     */
    async function cargarResenasSugerenciasCloud() {
        if (isQuotaExhausted) return AppState.resenasSugerencias || [];

        try {
            if (!db) await inicializarFirebase();
            if (!db) return AppState.resenasSugerencias || [];

            const snap = await db.collection(COLLECTIONS.RESENAS_SUGERENCIAS).get();
            const cloudResenas = snap.docs.map(doc => ({ id: doc.id, ...doc.data(), sincronizadoNube: true }));
            const mapRes = new Map();
            cloudResenas.forEach(r => { if (r && r.id) mapRes.set(r.id, r); });

            // Si hay reseñas locales marcadas como pendientes de subir, intentar subirlas ahora
            const pendientes = (AppState.resenasSugerencias || []).filter(r => r && r.id && !mapRes.has(r.id) && r.sincronizadoNube === false);
            for (const p of pendientes) {
                const subido = await guardarResenaSugerenciaCloud(p);
                mapRes.set(p.id, { ...p, sincronizadoNube: Boolean(subido) });
            }

            AppState.resenasSugerencias = Array.from(mapRes.values()).sort((a, b) => Number(b.timestamp || 0) - Number(a.timestamp || 0));
            try {
                localStorage.setItem('bodeguita_cache_resenas_v1', JSON.stringify(AppState.resenasSugerencias));
            } catch (_) {}

            if (typeof actualizarBadgeResenasAdmin === 'function') {
                actualizarBadgeResenasAdmin();
            }
            return AppState.resenasSugerencias;
        } catch (error) {
            if (esErrorDeCuota(error)) {
                manejarErrorCuota();
            } else {
                console.warn('[Firebase] Aviso al cargar reseñas desde Firestore:', error?.message || error);
            }
            return AppState.resenasSugerencias || [];
        }
    }

    /**
     * CRUD: Guardar / Actualizar Reseña o Sugerencia de Cliente en Firestore
     */
    async function guardarResenaSugerenciaCloud(item) {
        if (!item || !item.id) return false;
        if (isQuotaExhausted) return false;

        try {
            if (!db) await inicializarFirebase();
            if (!db) return false;

            const id = String(item.id);
            const comentarioSeguro = String(item.comentario || '').trim().slice(0, 600);
            const calificacionSegura = Math.max(1, Math.min(5, Math.round(Number(item.calificacion || 5))));
            if (comentarioSeguro.length < 5) return false;

            const docRef = db.collection(COLLECTIONS.RESENAS_SUGERENCIAS).doc(id);
            const payload = sanitizarObjetoParaFirestore({
                ...item,
                id,
                comentario: comentarioSeguro,
                calificacion: calificacionSegura,
                sincronizadoNube: true
            }) || {};
            payload.updatedAt = new Date().toISOString();

            await docRef.set(payload, { merge: true });
            item.sincronizadoNube = true;
            console.log('[Firebase] Reseña/sugerencia guardada en Firestore:', id);
            return true;
        } catch (error) {
            if (esErrorDeCuota(error)) {
                manejarErrorCuota();
            } else {
                console.error('[Firebase] Error al guardar reseña/sugerencia en Firestore:', {
                    operationType: 'write',
                    path: `${COLLECTIONS.RESENAS_SUGERENCIAS}/${item?.id}`,
                    error: error?.message || String(error)
                });
            }
            return false;
        }
    }

    /**
     * CRUD: Eliminar Reseña o Sugerencia permanentemente en Firestore
     */
    async function eliminarResenaSugerenciaCloud(id) {
        if (!id) return false;
        if (isQuotaExhausted) return false;

        try {
            if (!db) await inicializarFirebase();
            if (!db) return false;

            const docId = String(id);
            await db.collection(COLLECTIONS.RESENAS_SUGERENCIAS).doc(docId).delete();
            console.log('[Firebase] Reseña/sugerencia eliminada permanentemente de Firestore:', docId);
            return true;
        } catch (error) {
            if (esErrorDeCuota(error)) {
                manejarErrorCuota();
            } else {
                console.error('[Firebase] Error al eliminar reseña/sugerencia en Firestore:', {
                    operationType: 'delete',
                    path: `${COLLECTIONS.RESENAS_SUGERENCIAS}/${id}`,
                    error: error?.message || String(error)
                });
            }
            return false;
        }
    }

    /**
     * CRUD: Guardar / Actualizar Pedido por Adelantado (Encargo) en Firestore
     */
    async function guardarPedidoAdelantadoCloud(pedido) {
        if (!pedido || !pedido.id) return false;
        if (isQuotaExhausted) return false;

        try {
            if (!db) await inicializarFirebase();
            if (!db) return false;

            const id = String(pedido.id);
            const payload = sanitizarObjetoParaFirestore({
                ...pedido,
                id,
                clienteNombre: String(pedido.clienteNombre || 'Cliente').trim().slice(0, 120),
                modalidadEntrega: pedido.modalidadEntrega === 'DELIVERY' ? 'DELIVERY' : 'RETIRO_TIENDA',
                estado: ['PENDIENTE', 'PREPARANDO', 'LISTO', 'COMPLETADO', 'CANCELADO'].includes(String(pedido.estado || '').toUpperCase())
                    ? String(pedido.estado).toUpperCase()
                    : 'PENDIENTE',
                items: Array.isArray(pedido.items) ? pedido.items.slice(0, 100) : [],
                totalUSD: Math.max(0, Number(pedido.totalUSD || 0)),
                sincronizadoNube: true,
                updatedAt: new Date().toISOString()
            }) || {};

            await db.collection(COLLECTIONS.PEDIDOS_ADELANTADOS).doc(id).set(payload, { merge: true });
            pedido.sincronizadoNube = true;
            return true;
        } catch (error) {
            if (esErrorDeCuota(error)) {
                manejarErrorCuota();
            } else {
                console.error('[Firebase] Error al guardar pedido adelantado en Firestore:', {
                    operationType: 'write',
                    path: `${COLLECTIONS.PEDIDOS_ADELANTADOS}/${pedido?.id}`,
                    error: error?.message || String(error)
                });
            }
            return false;
        }
    }

    /**
     * CRUD: Eliminar Pedido por Adelantado en Firestore
     */
    async function eliminarPedidoAdelantadoCloud(id) {
        if (!id || isQuotaExhausted) return false;
        try {
            if (!db) await inicializarFirebase();
            if (!db) return false;

            await db.collection(COLLECTIONS.PEDIDOS_ADELANTADOS).doc(String(id)).delete();
            return true;
        } catch (error) {
            if (esErrorDeCuota(error)) {
                manejarErrorCuota();
            } else {
                console.error('[Firebase] Error al eliminar pedido adelantado:', {
                    operationType: 'delete',
                    path: `${COLLECTIONS.PEDIDOS_ADELANTADOS}/${id}`,
                    error: error?.message || String(error)
                });
            }
            return false;
        }
    }

    /**
     * CRUD: Guardar Lote de Notificaciones en Firestore (Batch write masivo)
     */
    async function guardarNotificacionesLoteCloud(listaNotifs) {
        if (!Array.isArray(listaNotifs) || listaNotifs.length === 0) return true;
        if (isQuotaExhausted) return true;

        try {
            if (!db) await inicializarFirebase();
            if (db) {
                const CHUNK_SIZE = 400;
                for (let i = 0; i < listaNotifs.length; i += CHUNK_SIZE) {
                    const chunk = listaNotifs.slice(i, i + CHUNK_SIZE);
                    const batch = db.batch();
                    chunk.forEach(notif => {
                        if (notif && notif.id) {
                            const id = String(notif.id);
                            const docRef = db.collection(COLLECTIONS.NOTIFICACIONES).doc(id);
                            const payload = sanitizarObjetoParaFirestore({ ...notif, id }) || {};
                            payload.updatedAt = new Date().toISOString();
                            batch.set(docRef, payload, { merge: true });
                        }
                    });
                    await batch.commit();
                }
                console.log(`[Firebase] Lote de ${listaNotifs.length} notificaciones sincronizado en Firestore.`);
            }
            return true;
        } catch (error) {
            if (esErrorDeCuota(error)) {
                manejarErrorCuota();
            } else {
                console.error('[Firebase] Error al guardar lote de notificaciones en Firestore:', error);
            }
            return false;
        }
    }

    /**
     * CRUD: Ocultar Notificación de la App sin borrarla de la Base de Datos
     * En lugar de borrar el documento, lo actualiza con eliminada: true y oculta: true
     */
    async function ocultarNotificacionCloud(notifId) {
        if (!notifId) return false;
        if (isQuotaExhausted) return true;

        try {
            if (!db) await inicializarFirebase();
            if (db) {
                const id = String(notifId);
                const docRef = db.collection(COLLECTIONS.NOTIFICACIONES).doc(id);
                await docRef.set({
                    id,
                    eliminada: true,
                    oculta: true,
                    fechaEliminada: new Date().toISOString(),
                    updatedAt: new Date().toISOString()
                }, { merge: true });
                console.log('[Firebase] Notificación ocultada en la App (conservada en la BD):', id);
            }
            return true;
        } catch (error) {
            if (esErrorDeCuota(error)) {
                manejarErrorCuota();
            } else {
                console.error('[Firebase] Error al ocultar notificación en Firestore:', error);
            }
            return false;
        }
    }

    /**
     * CRUD: Marcar Notificación como Leída en Firestore
     */
    async function marcarNotificacionLeidaCloud(notifId) {
        if (!notifId) return false;
        if (isQuotaExhausted) return true;

        try {
            if (!db) await inicializarFirebase();
            if (db) {
                const id = String(notifId);
                const docRef = db.collection(COLLECTIONS.NOTIFICACIONES).doc(id);
                await docRef.set({
                    id,
                    leida: true,
                    leido: true,
                    updatedAt: new Date().toISOString()
                }, { merge: true });
            }
            return true;
        } catch (error) {
            if (esErrorDeCuota(error)) {
                manejarErrorCuota();
            } else {
                console.error('[Firebase] Error al marcar notificación como leída:', error);
            }
            return false;
        }
    }

    /**
     * CRUD: Consultar Notificaciones In-App Pendientes dirigidas a un Cliente
     */
    async function consultarNotificacionesPendientesClienteCloud(idCliente) {
        if (!idCliente) return [];
        const idStr = String(idCliente).trim();
        const idUpper = idStr.toUpperCase();
        const idLower = idStr.toLowerCase();

        // Si el listener en tiempo real de notificaciones ya está activo, leer desde memoria local (0 lecturas Firestore)
        if (tieneListenersActivos() && Array.isArray(AppState.notificaciones)) {
            return AppState.notificaciones.filter(d => {
                if (!d) return false;
                const docIdCli = String(d.id_cliente || d.clienteId || '').trim();
                const esMio = docIdCli === idStr || docIdCli.toUpperCase() === idUpper || docIdCli.toLowerCase() === idLower;
                const noLeido = d.leido === false || d.leida === false;
                const activo = !d.eliminada && !d.oculta;
                return esMio && noLeido && activo;
            });
        }

        if (isQuotaExhausted) return [];
        try {
            if (!db) await inicializarFirebase();
            if (!db) return [];

            const snap = await db.collection(COLLECTIONS.NOTIFICACIONES).get();
            const notifs = [];
            snap.forEach(doc => {
                const d = doc.data() || {};
                const docIdCli = String(d.id_cliente || d.clienteId || '').trim();
                const esMio = docIdCli === idStr || docIdCli.toUpperCase() === idUpper || docIdCli.toLowerCase() === idLower;
                const noLeido = d.leido === false || d.leida === false;
                const activo = !d.eliminada && !d.oculta;
                if (esMio && noLeido && activo) {
                    notifs.push({ id: doc.id, ...d });
                }
            });
            return notifs;
        } catch (error) {
            console.warn('[Firebase] Aviso al consultar notificaciones pendientes de cliente:', error);
            return [];
        }
    }

    /**
     * CRUD: Guardar o actualizar registro de Pago o Venta en PagosPorVerificar de Firestore
     */
    async function guardarPagoPorVerificarCloud(datosPago) {
        if (!datosPago) return false;

        AppState.pagosPorVerificar = AppState.pagosPorVerificar || [];
        const id = String(datosPago.id || datosPago.pedidoId || `PAGO_${Date.now()}`);
        const idx = AppState.pagosPorVerificar.findIndex(p => p.id === id);
        if (idx >= 0) {
            AppState.pagosPorVerificar[idx] = { ...AppState.pagosPorVerificar[idx], ...datosPago, id };
        } else {
            AppState.pagosPorVerificar.unshift({ ...datosPago, id });
        }

        if (window.InventoryApp && window.InventoryApp.Persistence) {
            window.InventoryApp.Persistence.guardar(true);
        }

        if (isQuotaExhausted) {
            actualizarUIEstadoNube('offline', 'Pago guardado localmente (Cuota activa)');
            return true;
        }

        actualizarUIEstadoNube('sincronizando', 'Guardando en PagosPorVerificar de Firestore...');

        try {
            if (!db) {
                await inicializarFirebase();
            }

            if (db) {
                const docRef = db.collection(COLLECTIONS.PAGOS_POR_VERIFICAR).doc(id);
                const payload = sanitizarObjetoParaFirestore({
                    ...datosPago,
                    id,
                    estado: datosPago.estado || 'PENDIENTE_VERIFICACION'
                }) || {};

                try {
                    if (firebase && firebase.firestore && firebase.firestore.FieldValue) {
                        payload.updatedAt = firebase.firestore.FieldValue.serverTimestamp();
                        if (!payload.createdAt) {
                            payload.createdAt = firebase.firestore.FieldValue.serverTimestamp();
                        }
                    } else {
                        payload.updatedAt = new Date().toISOString();
                        if (!payload.createdAt) payload.createdAt = new Date().toISOString();
                    }
                } catch (tsErr) {
                    payload.updatedAt = new Date().toISOString();
                }

                // 1. Guardar documento individual en la colección PagosPorVerificar
                await docRef.set(payload, { merge: true });
                console.log('[Firebase] Pago guardado con éxito en PagosPorVerificar:', id);

                // 2. Si el usuario creó o espera un documento raíz llamado 'PagosPorVerificar'
                const unionField = (firebase && firebase.firestore && firebase.firestore.FieldValue)
                    ? firebase.firestore.FieldValue.arrayUnion(payload)
                    : [payload];

                try {
                    const docMaestroRef = db.collection(COLLECTIONS.PAGOS_POR_VERIFICAR).doc('PagosPorVerificar');
                    if (id !== 'PagosPorVerificar') {
                        await docMaestroRef.set({
                            ...payload,
                            ultimoPago: payload,
                            pagos: unionField,
                            historial: unionField,
                            totalPendientes: (AppState.pagosPorVerificar || []).filter(p => !p.estado || p.estado === 'PENDIENTE_VERIFICACION' || p.estado === 'PENDIENTE_CONFIRMACION').length,
                            updatedAt: payload.updatedAt
                        }, { merge: true });
                    }
                } catch (maestroErr) {
                    console.warn('[Firebase] Aviso doc maestro PagosPorVerificar:', maestroErr);
                }

                // 3. Documento en app_state/PagosPorVerificar
                try {
                    await db.collection('app_state').doc('PagosPorVerificar').set({
                        ...payload,
                        ultimoPago: payload,
                        pagos: unionField,
                        updatedAt: payload.updatedAt
                    }, { merge: true });
                } catch (appErr) {}

                // Asegurar que no persista documento PagosPorVerificar dentro de la colección ventas
                try {
                    await db.collection('ventas').doc('PagosPorVerificar').delete();
                } catch (vDelErr) {}

                // 4. Documento en transacciones/PagosPorVerificar
                try {
                    await db.collection('transacciones').doc('PagosPorVerificar').set({
                        ...payload,
                        ultimoPago: payload,
                        pagos: unionField,
                        updatedAt: payload.updatedAt
                    }, { merge: true });
                } catch (txErr) {}
            }

            actualizarUIEstadoNube('conectado', 'PagosPorVerificar actualizado');
            return true;
        } catch (error) {
            if (esErrorDeCuota(error)) {
                manejarErrorCuota();
            } else {
                console.error('[Firebase] Error al guardar en PagosPorVerificar:', error);
                actualizarUIEstadoNube('offline', 'Pago guardado localmente (Offline)');
            }
            return false;
        }
    }

    /**
     * CRUD: Actualizar estado de un pago en PagosPorVerificar (APROBADO, RECHAZADO)
     */
    async function actualizarEstadoPagoPorVerificarCloud(id, nuevoEstado, motivo = '') {
        if (!id) return false;
        id = String(id);

        AppState.pagosPorVerificar = AppState.pagosPorVerificar || [];
        const item = AppState.pagosPorVerificar.find(p => p.id === id);
        if (item) {
            item.estado = nuevoEstado;
            if (motivo) item.motivoRechazo = motivo;
            item.fechaRevision = new Date().toISOString();
        }

        if (window.InventoryApp && window.InventoryApp.Persistence) {
            window.InventoryApp.Persistence.guardar(true);
        }

        try {
            if (!db) await inicializarFirebase();
            if (db) {
                const docRef = db.collection(COLLECTIONS.PAGOS_POR_VERIFICAR).doc(id);
                const payload = {
                    estado: nuevoEstado,
                    fechaRevision: new Date().toISOString()
                };
                if (motivo) payload.motivoRechazo = motivo;
                try {
                    if (firebase && firebase.firestore && firebase.firestore.FieldValue) {
                        payload.updatedAt = firebase.firestore.FieldValue.serverTimestamp();
                    }
                } catch (e) {}

                await docRef.set(payload, { merge: true });

                const updateObj = {
                    estado: nuevoEstado,
                    ultimoCambio: { id, estado: nuevoEstado, motivo: motivo || '' },
                    totalPendientes: (AppState.pagosPorVerificar || []).filter(p => !p.estado || p.estado === 'PENDIENTE_VERIFICACION' || p.estado === 'PENDIENTE_CONFIRMACION').length,
                    updatedAt: payload.updatedAt || new Date().toISOString()
                };

                try {
                    await db.collection(COLLECTIONS.PAGOS_POR_VERIFICAR).doc('PagosPorVerificar').set(updateObj, { merge: true });
                } catch (e) {}

                try {
                    await db.collection('app_state').doc('PagosPorVerificar').set(updateObj, { merge: true });
                } catch (e) {}

                try {
                    await db.collection('ventas').doc('PagosPorVerificar').delete();
                } catch (e) {}
            }
            return true;
        } catch (err) {
            console.warn('[Firebase] Error al actualizar estado en PagosPorVerificar:', err);
            return false;
        }
    }

    /**
     * CRUD: Registrar Auditoría y Ajuste de Stock en Firestore
     */
    async function registrarAuditoriaCloud(registroAuditoria, productoId, nuevoStock) {
        if (!registroAuditoria) return false;

        if (window.InventoryApp && window.InventoryApp.Persistence) {
            window.InventoryApp.Persistence.guardar(true);
        }

        if (isQuotaExhausted) {
            actualizarUIEstadoNube('offline', 'Auditoría guardada localmente');
            return true;
        }

        actualizarUIEstadoNube('sincronizando', 'Guardando ajuste de auditoría...');

        try {
            if (!db) {
                await inicializarFirebase();
            }
            if (db) {
                const batch = db.batch();
                const audId = registroAuditoria.id || `AUD-${Date.now()}`;
                const audRef = db.collection(COLLECTIONS.AUDITORIAS).doc(String(audId));
                const audPayload = sanitizarObjetoParaFirestore({
                    ...registroAuditoria,
                    id: audId
                }) || {};
                audPayload.createdAt = firebase.firestore.FieldValue.serverTimestamp();
                batch.set(audRef, audPayload, { merge: true });

                if (productoId && nuevoStock !== undefined) {
                    const prodObj = (AppState.productos || []).find(p => String(p.id).trim() === String(productoId).trim() || String(p.codigo).trim() === String(productoId).trim());
                    const targetId = prodObj ? prodObj.id : productoId;
                    const prodRef = db.collection(COLLECTIONS.PRODUCTOS).doc(String(targetId));
                    const stockFinalAud = Math.max(0, Number(nuevoStock) || 0);
                    const rastroAud = construirRastroStock(
                        'AUDITORIA_AJUSTE',
                        registroAuditoria.stockAnterior ?? registroAuditoria.stockTeorico ?? null,
                        stockFinalAud,
                        registroAuditoria.motivo || 'Ajuste de auditoría física'
                    );
                    batch.set(prodRef, {
                        ...rastroAud,
                        stock: stockFinalAud,
                        updatedAt: firebase.firestore.FieldValue.serverTimestamp()
                    }, { merge: true });

                    if (prodObj) {
                        prodObj.stock = stockFinalAud;
                        Object.assign(prodObj, rastroAud);
                    }
                }

                await batch.commit();
            }

            actualizarUIEstadoNube('conectado', 'Ajuste de inventario guardado');
            return true;
        } catch (error) {
            if (esErrorDeCuota(error)) {
                manejarErrorCuota();
            } else {
                console.error('[Firebase] Error al registrar auditoría:', error);
            }
            return true;
        }
    }

    /**
     * CRUD: Guardar o actualizar Sesión de Conteo / Toma de Inventario en Firestore
     */
    async function guardarSesionConteoCloud(sesion) {
        if (!sesion) return false;
        try {
            if (window.InventoryApp && window.InventoryApp.Persistence) {
                window.InventoryApp.Persistence.guardar(false);
            }
            if (isQuotaExhausted) return false;
            if (!db) await inicializarFirebase();
            if (!db) return false;

            const sid = String(sesion.id || `CONTEO-${Date.now()}`);
            const ref = db.collection(COLLECTIONS.SESIONES_CONTEO).doc(sid);
            const payload = sanitizarObjetoParaFirestore({
                ...sesion,
                id: sid,
                sincronizadoNube: true,
                updatedAt: new Date().toISOString()
            }) || {};
            await ref.set(payload, { merge: true });
            return true;
        } catch (e) {
            if (esErrorDeCuota(e)) {
                manejarErrorCuota();
            } else {
                console.warn('[Firebase] Error guardando sesión de conteo:', e);
            }
            return false;
        }
    }

    /**
     * CRUD: Eliminar Sesión de Conteo / Toma de Inventario de Firestore
     */
    async function eliminarSesionConteoCloud(sesionId) {
        if (!sesionId) return false;
        try {
            if (isQuotaExhausted) return false;
            if (!db) await inicializarFirebase();
            if (!db) return false;

            await db.collection(COLLECTIONS.SESIONES_CONTEO).doc(String(sesionId)).delete();
            return true;
        } catch (e) {
            if (esErrorDeCuota(e)) {
                manejarErrorCuota();
            } else {
                console.warn('[Firebase] Error eliminando sesión de conteo:', e);
            }
            return false;
        }
    }

    /**
     * CRUD: Registrar Factura de Compra y Actualización de Costos en Firestore
     */
    async function guardarFacturaCompraCloud(registroFactura, itemsKardex = []) {
        if (!registroFactura) return false;

        if (window.InventoryApp && window.InventoryApp.Persistence) {
            window.InventoryApp.Persistence.guardar(true);
        }

        if (isQuotaExhausted) {
            actualizarUIEstadoNube('offline', 'Factura guardada localmente');
            return true;
        }

        actualizarUIEstadoNube('sincronizando', 'Guardando factura de compra...');

        try {
            if (db) {
                const batch = db.batch();
                const facId = registroFactura.id || `FAC-${Date.now()}`;
                const facRef = db.collection(COLLECTIONS.FACTURAS).doc(String(facId));
                batch.set(facRef, {
                    ...registroFactura,
                    id: facId,
                    createdAt: firebase.firestore.FieldValue.serverTimestamp()
                });

                if (Array.isArray(itemsKardex)) {
                    itemsKardex.forEach(k => {
                        const kdxId = k.id || `KDX-${Date.now()}-${Math.random().toString(36).substr(2, 4)}`;
                        const kdxRef = db.collection(COLLECTIONS.KARDEX).doc(String(kdxId));
                        batch.set(kdxRef, {
                            ...k,
                            id: kdxId,
                            createdAt: firebase.firestore.FieldValue.serverTimestamp()
                        });
                    });
                }

                await batch.commit();

                // Asegurar que el proveedor quede registrado en la colección de proveedores de Firebase (si no es N/A)
                if (registroFactura && registroFactura.proveedor) {
                    const pNom = String(registroFactura.proveedor).trim().toUpperCase();
                    if (pNom && pNom !== 'N/A' && pNom !== 'NA' && pNom !== 'NO APLICA' && pNom !== 'N / A' && pNom !== 'NINGUNO') {
                        guardarProveedorCloud({ nombre: registroFactura.proveedor }).catch(() => {});
                    }
                }
            }

            actualizarUIEstadoNube('conectado', 'Factura de compra registrada');
            return true;
        } catch (error) {
            if (esErrorDeCuota(error)) {
                manejarErrorCuota();
            } else {
                console.error('[Firebase] Error al guardar factura de compra:', error);
            }
            return true;
        }
    }

    /**
     * Inicializa los proveedores predeterminados en Firestore si la colección está vacía
     */
    async function inicializarProveedoresBaseCloud() {
        if (!db || isQuotaExhausted) return;
        return;
    }

    /**
     * CRUD: Guardar o Actualizar Proveedor en Firestore
     */
    async function guardarProveedorCloud(proveedor) {
        if (!proveedor) return false;
        const nombre = String(proveedor.nombre || '').trim();
        if (!nombre) return false;
        const nUpper = nombre.toUpperCase();
        if (nUpper === 'N/A' || nUpper === 'NA' || nUpper === 'NO APLICA' || nUpper === 'N / A' || nUpper === 'NINGUNO') {
            return false;
        }

        const id = proveedor.id || ('PROV-' + Date.now() + '-' + Math.random().toString(36).substr(2, 4));
        const timestamp = new Date().toISOString();

        const provData = {
            id: String(id),
            nombre: nombre,
            rif: String(proveedor.rif || '').trim().toUpperCase(),
            telefono: String(proveedor.telefono || '').trim(),
            contacto: String(proveedor.contacto || '').trim(),
            direccion: String(proveedor.direccion || '').trim(),
            notas: String(proveedor.notas || '').trim(),
            estado: proveedor.estado || 'ACTIVO',
            fechaRegistro: proveedor.fechaRegistro || timestamp.substring(0, 10)
        };

        // Actualización optimista local inmediata
        if (!Array.isArray(AppState.proveedores)) AppState.proveedores = [];
        const idx = AppState.proveedores.findIndex(p => p.id === provData.id || (p.nombre && p.nombre.toLowerCase() === provData.nombre.toLowerCase()));
        if (idx >= 0) {
            AppState.proveedores[idx] = { ...AppState.proveedores[idx], ...provData };
        } else {
            AppState.proveedores.push(provData);
        }

        if (!Array.isArray(AppState.proveedoresFrecuentes)) AppState.proveedoresFrecuentes = [];
        if (!AppState.proveedoresFrecuentes.includes(provData.nombre)) {
            AppState.proveedoresFrecuentes.push(provData.nombre);
        }

        if (window.InventoryApp && window.InventoryApp.Persistence) {
            window.InventoryApp.Persistence.guardar(true);
        }

        if (typeof actualizarDatalistProveedores === 'function') {
            actualizarDatalistProveedores();
        }

        if (isQuotaExhausted) {
            actualizarUIEstadoNube('offline', 'Proveedor guardado localmente (Cuota)');
            return provData;
        }

        actualizarUIEstadoNube('sincronizando', 'Guardando proveedor en Firebase...');

        try {
            if (db) {
                const docRef = db.collection(COLLECTIONS.PROVEEDORES).doc(String(provData.id));
                await docRef.set({
                    ...provData,
                    updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
                    createdAt: firebase.firestore.FieldValue.serverTimestamp()
                }, { merge: true });
            }
            actualizarUIEstadoNube('conectado', 'Proveedor registrado en Firebase');
            return provData;
        } catch (error) {
            if (esErrorDeCuota(error)) {
                manejarErrorCuota();
            } else {
                console.error('[Firebase] Error al guardar proveedor en Firestore:', error);
                actualizarUIEstadoNube('offline', 'Proveedor guardado localmente (Offline)');
            }
            return provData;
        }
    }

    /**
     * CRUD: Eliminar Proveedor de Firestore
     */
    async function eliminarProveedorCloud(proveedorId) {
        if (!proveedorId) return false;
        if (!Array.isArray(AppState.proveedores)) AppState.proveedores = [];
        AppState.proveedores = AppState.proveedores.filter(p => p.id !== proveedorId);
        if (typeof actualizarDatalistProveedores === 'function') {
            actualizarDatalistProveedores();
        }
        if (window.InventoryApp && window.InventoryApp.Persistence) {
            window.InventoryApp.Persistence.guardar(true);
        }
        try {
            if (db && !isQuotaExhausted) {
                await db.collection(COLLECTIONS.PROVEEDORES).doc(String(proveedorId)).delete();
            }
            return true;
        } catch (e) {
            console.error('[Firebase] Error eliminando proveedor:', e);
            return false;
        }
    }

    /**
     * CRUD: Registrar Retiro / Pérdida de Producto en Firestore
     */
    async function registrarEliminacionCloud(registroEliminacion, productoId, nuevoStock, opciones = {}) {
        if (!registroEliminacion) return false;

        if (window.InventoryApp && window.InventoryApp.Persistence) {
            window.InventoryApp.Persistence.guardar(true);
        }

        if (isQuotaExhausted) {
            actualizarUIEstadoNube('offline', 'Retiro registrado localmente');
            return true;
        }

        actualizarUIEstadoNube('sincronizando', 'Registrando retiro en Firestore...');

        try {
            if (!db) {
                await inicializarFirebase();
            }
            if (db) {
                const id = registroEliminacion.id || `EL-${Date.now()}`;
                const elimRef = db.collection(COLLECTIONS.ELIMINACIONES).doc(String(id));
                const elimPayload = sanitizarObjetoParaFirestore({
                    ...registroEliminacion,
                    id
                }) || {};
                elimPayload.createdAt = firebase.firestore.FieldValue.serverTimestamp();

                const cantRetirada = Math.abs(Number(registroEliminacion.cantidadRetirada || 0));
                const eliminarDocumento = Boolean(
                    opciones?.eliminarDocumento === true ||
                    (opciones?.eliminarDocumento !== false && nuevoStock === 0 && registroEliminacion.tipo === 'Eliminación completa')
                );

                if (productoId && eliminarDocumento) {
                    const batch = db.batch();
                    batch.set(elimRef, elimPayload, { merge: true });
                    batch.delete(db.collection(COLLECTIONS.PRODUCTOS).doc(String(productoId)));
                    await batch.commit();
                } else if (productoId && cantRetirada > 0) {
                    const prodRef = db.collection(COLLECTIONS.PRODUCTOS).doc(String(productoId));
                    let stockResultante = null;
                    let rastroRetiro = null;
                    await db.runTransaction(async (tx) => {
                        const snap = await tx.get(prodRef);
                        const stockBase = snap.exists ? Number(snap.data()?.stock || 0) : Math.max(0, Number(nuevoStock || 0) + cantRetirada);
                        stockResultante = Math.max(0, Number((stockBase - cantRetirada).toFixed(4)));
                        rastroRetiro = construirRastroStock(
                            'MERMA_RETIRO',
                            stockBase,
                            stockResultante,
                            registroEliminacion.motivo || registroEliminacion.tipo || 'Retiro / Merma'
                        );
                        tx.set(elimRef, elimPayload, { merge: true });
                        tx.set(prodRef, {
                            ...rastroRetiro,
                            stock: stockResultante,
                            updatedAt: firebase.firestore.FieldValue.serverTimestamp()
                        }, { merge: true });
                    });
                    const prodLocal = (AppState.productos || []).find(p => String(p.id) === String(productoId));
                    if (prodLocal && stockResultante !== null) {
                        prodLocal.stock = stockResultante;
                        if (rastroRetiro) Object.assign(prodLocal, rastroRetiro);
                    }
                } else {
                    const batch = db.batch();
                    batch.set(elimRef, elimPayload, { merge: true });
                    if (productoId && nuevoStock !== null && nuevoStock !== undefined) {
                        const prodRef = db.collection(COLLECTIONS.PRODUCTOS).doc(String(productoId));
                        const stFinal = Math.max(0, Number(nuevoStock) || 0);
                        const rastroRet = construirRastroStock('MERMA_RETIRO', null, stFinal, registroEliminacion.motivo || 'Retiro / Merma');
                        batch.set(prodRef, {
                            ...rastroRet,
                            stock: stFinal,
                            updatedAt: firebase.firestore.FieldValue.serverTimestamp()
                        }, { merge: true });
                    }
                    await batch.commit();
                }
            }

            actualizarUIEstadoNube('conectado', 'Retiro registrado en Firestore');
            return true;
        } catch (error) {
            if (esErrorDeCuota(error)) {
                manejarErrorCuota();
            } else {
                console.error('[Firebase] Error al registrar retiro:', error);
            }
            return true;
        }
    }

    const _usuariosGuardadosHashes = new Map();

    /**
     * CRUD: Guardar / Actualizar Usuario en Firestore
     */
    async function guardarUsuarioCloud(usuario) {
        if (!usuario || (!usuario.id && !usuario.cedula)) return false;
        const id = usuario.id || usuario.cedula;

        const solPwd = usuario.solicitudCambioPassword || null;
        const solPwdKey = solPwd ? `${solPwd.estado || ''}_${solPwd.fechaTs || ''}_${solPwd.nuevaPasswordHash || ''}` : 'none';
        const uKeyHash = `${id}_${usuario.cedula || ''}_${usuario.nombre || ''}_${usuario.email || ''}_${usuario.telefono || ''}_${usuario.rol || ''}_${usuario.estado || ''}_${usuario.clienteId || ''}_${usuario.clienteVinculado || ''}_${usuario.avatar || ''}_${usuario.password || ''}_${solPwdKey}`;
        if (_usuariosGuardadosHashes.get(String(id)) === uKeyHash) {
            return true;
        }
        _usuariosGuardadosHashes.set(String(id), uKeyHash);

        if (window.InventoryApp && window.InventoryApp.Persistence) {
            window.InventoryApp.Persistence.guardar(false);
        }

        if (isQuotaExhausted) {
            actualizarUIEstadoNube('offline', 'Usuario guardado localmente');
            return true;
        }

        actualizarUIEstadoNube('sincronizando', 'Guardando usuario en Firestore...');

        try {
            if (!db) {
                await inicializarFirebase();
            }

            if (db) {
                let avatarUrl = usuario.avatar || '';
                if (avatarUrl.startsWith('data:')) {
                    try {
                        if (window.InventoryApp && window.InventoryApp.ImageCache) {
                            const resBlob = await window.InventoryApp.ImageCache.subirImagenVercelBlob(avatarUrl, 'avatars', `avatar_${id}_${Date.now()}.webp`);
                            if (resBlob && (resBlob.url || resBlob.pathname)) {
                                avatarUrl = resBlob.url || `/api/avatar/view?pathname=${encodeURIComponent(resBlob.pathname)}`;
                                usuario.avatar = avatarUrl;
                            }
                        }
                    } catch (e) {
                        console.warn('[Firebase] Aviso al subir avatar a Vercel Blob desde guardarUsuario:', e);
                    }
                }

                const docRef = db.collection(COLLECTIONS.USUARIOS).doc(String(id));
                const payload = {
                    ...usuario,
                    avatar: avatarUrl,
                    id: String(id),
                    cedula: usuario.cedula || String(id),
                    solicitudCambioPassword: solPwd,
                    updatedAt: firebase.firestore.FieldValue.serverTimestamp()
                };

                const writePromise = docRef.set(payload, { merge: true });
                const timeoutPromise = new Promise(resolve => setTimeout(() => resolve('timeout'), 2000));
                await Promise.race([writePromise, timeoutPromise]);

                // Regla de Negocio: Todo usuario creado o modificado es automáticamente un cliente en Firestore
                const idStr = String(id).trim();
                if (idStr.toUpperCase() !== 'SUPERADMIN' && (!usuario.email || usuario.email.toLowerCase() !== 'superadmin@tubodeguita.com')) {
                    const cliRef = db.collection(COLLECTIONS.CLIENTES).doc(idStr);
                    cliRef.set({
                        id: idStr,
                        nombre: usuario.nombre || idStr,
                        telefono: usuario.telefono || '',
                        email: usuario.email || '',
                        updatedAt: firebase.firestore.FieldValue.serverTimestamp()
                    }, { merge: true }).catch(() => {});
                }
            }

            actualizarUIEstadoNube('conectado', 'Usuario guardado en Firestore');
            return true;
        } catch (error) {
            if (esErrorDeCuota(error)) {
                manejarErrorCuota();
            } else {
                console.error('[Firebase] Error al guardar usuario en Firestore:', error);
                actualizarUIEstadoNube('error', 'Error al guardar usuario');
            }
            return true;
        }
    }

    /**
     * CRUD: Eliminar Usuario de Firestore
     */
    async function eliminarUsuarioCloud(usuarioId) {
        if (!usuarioId) return false;

        if (window.InventoryApp && window.InventoryApp.Persistence) {
            window.InventoryApp.Persistence.guardar(true);
        }

        if (isQuotaExhausted) {
            actualizarUIEstadoNube('offline', 'Usuario eliminado localmente');
            return true;
        }

        actualizarUIEstadoNube('sincronizando', 'Eliminando usuario de Firestore...');

        try {
            if (!db) {
                await inicializarFirebase();
            }

            if (db) {
                const batch = db.batch();
                const strId = String(usuarioId);

                // 1. Borrar por doc ID directo
                const docRef = db.collection(COLLECTIONS.USUARIOS).doc(strId);
                batch.delete(docRef);

                // Borrar también de la colección de clientes
                try {
                    const cliRef = db.collection(COLLECTIONS.CLIENTES).doc(strId);
                    batch.delete(cliRef);
                } catch (e) {}

                // 2. Buscar por campo 'cedula' y agregarlo al lote
                try {
                    const snapCedula = await db.collection(COLLECTIONS.USUARIOS).where('cedula', '==', strId).get();
                    if (!snapCedula.empty) {
                        snapCedula.docs.forEach(d => batch.delete(d.ref));
                    }
                } catch (e) {}

                // 3. Buscar por campo 'id' y agregarlo al lote
                try {
                    const snapId = await db.collection(COLLECTIONS.USUARIOS).where('id', '==', strId).get();
                    if (!snapId.empty) {
                        snapId.docs.forEach(d => batch.delete(d.ref));
                    }
                } catch (e) {}

                await batch.commit();
                console.log(`[Firebase] Usuario ${strId} eliminado permanentemente de Firestore.`);
            }

            actualizarUIEstadoNube('conectado', 'Usuario eliminado de Firestore');
            return true;
        } catch (error) {
            if (esErrorDeCuota(error)) {
                manejarErrorCuota();
            } else {
                console.error('[Firebase] Error al eliminar usuario en Firestore:', error);
                actualizarUIEstadoNube('error', 'Error al eliminar usuario');
            }
            return true;
        }
    }

    /**
     * Guarda la configuración global (Premio del mes, temporada de puntos, secuencias) en Firestore
     */
    async function guardarConfiguracionGlobalCloud(configData) {
        if (!configData || typeof configData !== 'object') return false;
        try {
            if (!db) await inicializarFirebase();
            if (db) {
                await db.collection(COLLECTIONS.CONFIG).doc('global').set(configData, { merge: true });

                // Sincronizar automáticamente estado de gamificación / modo invierno en todas las colecciones espejo
                const hayInvierno = ('temporadaInviernoActiva' in configData) 
                    ? Boolean(configData.temporadaInviernoActiva)
                    : (('isWinterMode' in configData)
                        ? Boolean(configData.isWinterMode)
                        : (configData.premioMes ? (configData.premioMes.temporadaActiva === false || configData.premioMes.estado === 'INVIERNO' || configData.premioMes.estado === 'ELIMINADO') : null));

                if (hayInvierno !== null) {
                    const gamifPayload = {
                        isWinterMode: hayInvierno,
                        temporadaInviernoActiva: hayInvierno,
                        updatedAt: new Date().toISOString(),
                        updatedBy: 'Sistema (guardarConfiguracionGlobal)'
                    };
                    await Promise.all([
                        db.collection('config').doc('gamification').set(gamifPayload, { merge: true }).catch(() => {}),
                        db.collection('configuracion').doc('gamificacion').set(gamifPayload, { merge: true }).catch(() => {})
                    ]);
                }
            }
            return true;
        } catch (e) {
            console.warn('[Firebase] Error al guardar configuración global en Firestore:', e);
            return false;
        }
    }

    /**
     * Reinicia los puntos a CERO (0) de todos los usuarios y clientes en Firestore
     */
    async function reiniciarPuntosTodosLosUsuariosCloud() {
        try {
            if (!db) await inicializarFirebase();
            if (db) {
                // 1. Resetear puntos en la colección usuarios
                const snapUsuarios = await db.collection(COLLECTIONS.USUARIOS).get();
                if (!snapUsuarios.empty) {
                    let batch = db.batch();
                    let count = 0;
                    for (const doc of snapUsuarios.docs) {
                        batch.update(doc.ref, {
                            puntosAcumulados: 0,
                            puntosCanjeados: 0,
                            puntos: 0,
                            cicloGamificacion: 1,
                            updatedAt: firebase.firestore.FieldValue.serverTimestamp()
                        });
                        count++;
                        if (count % 400 === 0) {
                            await batch.commit();
                            batch = db.batch();
                        }
                    }
                    if (count % 400 !== 0) {
                        await batch.commit();
                    }
                }

                // 2. Resetear en la colección clientes
                try {
                    const snapClientes = await db.collection(COLLECTIONS.CLIENTES).get();
                    if (!snapClientes.empty) {
                        let batchCli = db.batch();
                        let countCli = 0;
                        for (const doc of snapClientes.docs) {
                            batchCli.update(doc.ref, {
                                puntos: 0,
                                puntosAcumulados: 0,
                                puntosCanjeados: 0,
                                updatedAt: firebase.firestore.FieldValue.serverTimestamp()
                            });
                            countCli++;
                            if (countCli % 400 === 0) {
                                await batchCli.commit();
                                batchCli = db.batch();
                            }
                        }
                        if (countCli % 400 !== 0) {
                            await batchCli.commit();
                        }
                    }
                } catch (errCli) {
                    console.warn('[Firebase] Aviso al reiniciar clientes en Firestore:', errCli);
                }
            }
            return true;
        } catch (error) {
            console.error('[Firebase] Error al reiniciar puntos en Firestore:', error);
            return false;
        }
    }

    /**
     * Guarda la lista de cuentas bancarias y métodos de pago en Firestore
     */
    async function guardarCuentasBancariasCloud(cuentas) {
        if (!Array.isArray(cuentas)) return false;
        try {
            if (!db) await inicializarFirebase();
            if (db) {
                await db.collection(COLLECTIONS.CONFIG).doc('global').set({ cuentasBancarias: cuentas }, { merge: true });
            }
            return true;
        } catch (e) {
            console.warn('[Firebase] Error al guardar cuentas bancarias en Firestore:', e);
            return false;
        }
    }

    /**
     * Registra un canje de premio en Firestore
     */
    async function guardarCanjePremioCloud(canje) {
        if (!canje || !canje.id) return false;
        try {
            if (!db) await inicializarFirebase();
            if (db) {
                await db.collection(COLLECTIONS.CANJES).doc(String(canje.id)).set(canje, { merge: true });
            }
            return true;
        } catch (e) {
            console.warn('[Firebase] Error al guardar canje de premio en Firestore:', e);
            return false;
        }
    }

    /**
     * Purgar / Reiniciar base de datos a estado virgen tanto en Firestore como localmente
     */
    async function purgarBaseDeDatosCompletaCloud() {
        actualizarUIEstadoNube('sincronizando', 'Purgando colecciones de la nube...');
        try {
            if (db) {
                // Eliminar documentos de todas las colecciones principales
                const coleccionesAPurgar = [
                    COLLECTIONS.PRODUCTOS,
                    COLLECTIONS.CLIENTES,
                    COLLECTIONS.VENTAS,
                    COLLECTIONS.ABONOS,
                    COLLECTIONS.TRANSACCIONES,
                    COLLECTIONS.AUDITORIAS,
                    COLLECTIONS.ELIMINACIONES,
                    COLLECTIONS.CLIENTES_ELIMINADOS,
                    COLLECTIONS.USUARIOS,
                    COLLECTIONS.CANJES,
                    COLLECTIONS.PAGOS_POR_VERIFICAR,
                    COLLECTIONS.FACTURAS,
                    COLLECTIONS.KARDEX,
                    COLLECTIONS.PROVEEDORES
                ];

                for (const colName of coleccionesAPurgar) {
                    try {
                        const snap = await db.collection(colName).get();
                        if (snap && !snap.empty) {
                            const batch = db.batch();
                            snap.docs.forEach(doc => {
                                batch.delete(doc.ref);
                            });
                            await batch.commit();
                        }
                    } catch (colErr) {
                        console.warn(`[Firebase] Aviso al limpiar colección ${colName}:`, colErr.message);
                    }
                }

                // Restablecer config y usuarios SuperAdmin y Autoservicio en la nube
                const HASH_SUPERADMIN = '1a09807a0e6928a66d91025ed5fccd713c9edb101e72a1bbcb8a01cd9a53cb51';
                const HASH_AUTOSERVICIO_1409 = 'efe8564971192c24d29c7aedb7c5230aeaf13dbac7815bb7bd2206bdcc483350';
                const fechaHoy = new Date().toISOString().replace('T', ' ').substring(0, 16);

                const superAdminDoc = {
                    id: 'SuperAdmin',
                    cedula: 'SuperAdmin',
                    nombre: 'SuperAdmin',
                    telefono: '',
                    email: 'superadmin@tubodeguita.com',
                    password: HASH_SUPERADMIN,
                    rol: 'admin',
                    estado: 'ACTIVO',
                    puntosAcumulados: 0,
                    puntosCanjeados: 0,
                    fechaRegistro: fechaHoy
                };
                const autoServicioDoc = {
                    id: 'Autoservicio',
                    cedula: 'Autoservicio',
                    nombre: 'Auto-servicio de Confianza',
                    telefono: '',
                    email: 'autoservicio@tubodeguita.com',
                    password: HASH_AUTOSERVICIO_1409,
                    rol: 'autoservicio',
                    estado: 'ACTIVO',
                    puntosAcumulados: 0,
                    puntosCanjeados: 0,
                    fechaRegistro: fechaHoy
                };

                await db.collection(COLLECTIONS.USUARIOS).doc('SuperAdmin').set(superAdminDoc);
                await db.collection(COLLECTIONS.USUARIOS).doc('Autoservicio').set(autoServicioDoc);

                await db.collection(COLLECTIONS.CONFIG).doc('global').set({
                    nextProductSequence: 1,
                    cuentasBancarias: [],
                    telefonoWhatsApp: '',
                    ciclosRecuperacion: [],
                    categoriasPersonalizadas: [],
                    lastPurge: firebase.firestore.FieldValue.serverTimestamp()
                });
            }

            actualizarUIEstadoNube('conectado', 'Base de datos en estado virgen');
            return true;
        } catch (error) {
            console.error('[Firebase] Error al purgar Firestore:', error);
            actualizarUIEstadoNube('error', 'Error al purgar la nube');
            return false;
        }
    }

    /**
     * Consulta Firestore directamente para verificar si un usuario existe y obtener sus datos más recientes
     */
    async function obtenerUsuarioCloud(identificador) {
        if (!identificador) return null;

        const rawId = String(identificador).trim();
        const cleanId = rawId.toUpperCase();
        const cleanEmail = rawId.toLowerCase();

        // Si la cuota de Firestore está agotada o el modo offline está activo, buscar en memoria local
        if (isQuotaExhausted) {
            return (AppState.usuarios || []).find(u => 
                (u.id || '').trim().toUpperCase() === cleanId ||
                (u.cedula || '').trim().toUpperCase() === cleanId || 
                (u.nombre || '').trim().toUpperCase() === cleanId ||
                (u.email || '').trim().toLowerCase() === cleanEmail
            ) || null;
        }

        if (!db) {
            try {
                await inicializarFirebase();
            } catch (e) {}
        }
        if (!db) return null;

        try {
            // 1. Doc directo por ID exacto
            const docRef = await db.collection(COLLECTIONS.USUARIOS).doc(rawId).get();
            if (docRef.exists) {
                return { id: docRef.id, ...docRef.data() };
            }

            // 2. Doc directo por ID en mayúsculas
            if (cleanId !== rawId) {
                const docRefUpper = await db.collection(COLLECTIONS.USUARIOS).doc(cleanId).get();
                if (docRefUpper.exists) {
                    return { id: docRefUpper.id, ...docRefUpper.data() };
                }
            }

            // 3. Query por campo 'cedula'
            const snapCedula = await db.collection(COLLECTIONS.USUARIOS).where('cedula', '==', rawId).limit(1).get();
            if (!snapCedula.empty) {
                const doc = snapCedula.docs[0];
                return { id: doc.id, ...doc.data() };
            }
            if (cleanId !== rawId) {
                const snapCedUpper = await db.collection(COLLECTIONS.USUARIOS).where('cedula', '==', cleanId).limit(1).get();
                if (!snapCedUpper.empty) {
                    const doc = snapCedUpper.docs[0];
                    return { id: doc.id, ...doc.data() };
                }
            }

            // 4. Query por campo 'email'
            const snapEmail = await db.collection(COLLECTIONS.USUARIOS).where('email', '==', cleanEmail).limit(1).get();
            if (!snapEmail.empty) {
                const doc = snapEmail.docs[0];
                return { id: doc.id, ...doc.data() };
            }

            // 5. Query por campo 'id'
            const snapId = await db.collection(COLLECTIONS.USUARIOS).where('id', '==', rawId).limit(1).get();
            if (!snapId.empty) {
                const doc = snapId.docs[0];
                return { id: doc.id, ...doc.data() };
            }

            return null; // El usuario NO existe en Firestore (fue eliminado o no existe)
        } catch (err) {
            if (esErrorDeCuota(err)) {
                manejarErrorCuota();
                return (AppState.usuarios || []).find(u => 
                    (u.id || '').trim().toUpperCase() === cleanId ||
                    (u.cedula || '').trim().toUpperCase() === cleanId || 
                    (u.nombre || '').trim().toUpperCase() === cleanId ||
                    (u.email || '').trim().toLowerCase() === cleanEmail
                ) || null;
            }
            console.warn('[Firebase] Error consultando usuario en Firestore:', err);
            return null;
        }
    }

    /**
     * Prueba la conexión en vivo con Firebase realizando una lectura/escritura de comprobación
     */
    async function testConexionFirebase() {
        const t0 = performance.now();
        try {
            if (!db) {
                await inicializarFirebase();
            }
            if (!db) {
                return { ok: false, error: 'No se pudo inicializar la conexión con Firestore.' };
            }
            const cfg = obtenerConfiguracion();
            const testRef = db.collection('config').doc('_diagnostics');
            const nowIso = new Date().toISOString();
            await testRef.set({
                ultimoPing: nowIso,
                clienteTimestamp: firebase.firestore.FieldValue.serverTimestamp(),
                tipoDispositivo: /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent) ? 'Teléfono / Móvil' : 'Computadora (PC/Mac)'
            }, { merge: true });

            const snap = await testRef.get();
            const latency = Math.round(performance.now() - t0);
            return {
                ok: true,
                latency,
                projectId: cfg.projectId,
                docData: snap.data(),
                message: `Conexión con Firestore exitosa (${latency}ms)`
            };
        } catch (err) {
            return {
                ok: false,
                latency: Math.round(performance.now() - t0),
                error: err.message || String(err)
            };
        }
    }

    /**
     * Restablece la configuración de Firebase a los valores predeterminados oficiales
     */
    async function restablecerConfiguracionPredeterminada() {
        localStorage.removeItem('bodeguita_firebase_custom_config');
        detenerListenersTiempoReal();
        inicializado = false;
        db = null;
        await inicializarFirebase();
        await sincronizarTodoDesdeNube();
        refrescarTodasLasVistas();
        return true;
    }

    /**
     * Guarda una configuración personalizada de Firebase
     */
    async function guardarConfiguracionPersonalizada(configObj) {
        if (!configObj || !configObj.projectId || !configObj.apiKey) {
            throw new Error('El ID de Proyecto y la API Key son obligatorios.');
        }
        localStorage.setItem('bodeguita_firebase_custom_config', JSON.stringify(configObj));
        detenerListenersTiempoReal();
        inicializado = false;
        db = null;
        await inicializarFirebase();
        await sincronizarTodoDesdeNube();
        refrescarTodasLasVistas();
        return true;
    }

    let _lastSincronizarEstadoCuenta = 0;

    /**
     * Sincroniza exclusivamente el estado de cuenta y abonos del cliente en tiempo real desde Firestore.
     * Garantiza que pagos aprobados, abonos y deudas estén 100% al día en el portal del cliente sin desfase.
     */
    async function sincronizarEstadoCuentaCliente(identificador) {
        if (!db || isQuotaExhausted) return false;
        // Si los listeners en tiempo real ya están activos, abonos/clientes/ventas ya están 100% al día (0 lecturas extra)
        if (tieneListenersActivos()) {
            return true;
        }
        const now = Date.now();
        // Anti-ráfaga estricto de respaldo: mínimo 5 minutos entre consultas manuales
        if (now - _lastSincronizarEstadoCuenta < 300000) {
            return true;
        }
        _lastSincronizarEstadoCuenta = now;
        try {
            const [snapAbonos, snapCli, snapVentas] = await Promise.all([
                obtenerColeccionSegura(COLLECTIONS.ABONOS),
                obtenerColeccionSegura(COLLECTIONS.CLIENTES),
                obtenerColeccionSegura(COLLECTIONS.VENTAS)
            ]);
            const snapPagos = null;

            if (snapAbonos && !snapAbonos.empty) {
                const cloudAbonos = snapAbonos.docs.map(doc => ({ id: doc.id, ...doc.data() }));
                AppState.abonos = cloudAbonos;
                lastCollectionHashes[COLLECTIONS.ABONOS] = calcularHashColeccion(cloudAbonos);
            }

            if (snapCli && !snapCli.empty) {
                const cloudCli = snapCli.docs.map(doc => ({ id: doc.id, ...doc.data() }));
                const mapCli = new Map((AppState.clientes || []).map(c => [String(c.id).toUpperCase(), c]));
                cloudCli.forEach(c => mapCli.set(String(c.id).toUpperCase(), { ...mapCli.get(String(c.id).toUpperCase()), ...c }));
                AppState.clientes = Array.from(mapCli.values());
                lastCollectionHashes[COLLECTIONS.CLIENTES] = calcularHashColeccion(AppState.clientes);
            }

            if (snapVentas && !snapVentas.empty) {
                const cloudVentas = snapVentas.docs
                    .map(doc => ({ id: doc.id, ...doc.data() }))
                    .filter(v => v.id && v.id !== 'PagosPorVerificar' && v.id !== 'app_state' && v.id !== 'config');
                AppState.ventas = cloudVentas;
                lastCollectionHashes[COLLECTIONS.VENTAS] = calcularHashColeccion(cloudVentas);
            }

            if (snapPagos && !snapPagos.empty) {
                const pagos = [];
                snapPagos.docs.forEach(doc => {
                    const data = doc.data() || {};
                    if (Array.isArray(data.pagos)) {
                        data.pagos.forEach(p => { if (p && p.id) pagos.push(p); });
                    }
                    pagos.push({ id: doc.id, ...data });
                });
                AppState.pagosPorVerificar = pagos;
            }

            if (typeof asegurarSolvenciaRebeca === 'function') {
                asegurarSolvenciaRebeca();
            }

            return true;
        } catch (err) {
            console.warn('[Firebase] Aviso sincronizando estado de cuenta de cliente:', err);
            return false;
        }
    }

    /**
     * CRUD: Guardar o actualizar Turno de Caja en Firestore
     */
    async function guardarTurnoCajaCloud(turno) {
        if (!turno || !turno.id) return false;
        try {
            if (db) {
                const docRef = db.collection(COLLECTIONS.TURNOS).doc(String(turno.id));
                await docRef.set({
                    ...turno,
                    updatedAt: firebase.firestore.FieldValue.serverTimestamp()
                }, { merge: true });
            }
            return true;
        } catch (e) {
            console.warn('[Firebase] Error al guardar turno en la nube:', e);
            return false;
        }
    }

    /**
     * CRUD: Guardar Egreso de Caja Chica en Firestore
     */
    async function guardarEgresoCajaCloud(egreso) {
        if (!egreso || !egreso.id) return false;
        try {
            if (db) {
                const docRef = db.collection(COLLECTIONS.EGRESOS).doc(String(egreso.id));
                await docRef.set({
                    ...egreso,
                    updatedAt: firebase.firestore.FieldValue.serverTimestamp()
                }, { merge: true });
            }
            return true;
        } catch (e) {
            console.warn('[Firebase] Error al guardar egreso en la nube:', e);
            return false;
        }
    }

    async function guardarRespaldoImagenProductoCloud(productoId, imagenBase64, meta = {}) {
        if (!db || isQuotaExhausted || !productoId || !imagenBase64 || !String(imagenBase64).startsWith('data:')) {
            return false;
        }
        try {
            await db.collection('respaldo_imagenes_productos').doc(String(productoId)).set({
                productoId: String(productoId),
                nombre: String(meta.nombre || ''),
                imagenBase64: String(imagenBase64),
                blobPathname: String(meta.blobPathname || ''),
                blobUrl: String(meta.blobUrl || ''),
                respaldadoEn: new Date().toISOString()
            }, { merge: true });
            return true;
        } catch (err) {
            console.warn('[Firebase] Aviso al guardar respaldo de imagen de producto:', err);
            return false;
        }
    }

    // Exportar servicio a la ventana global
    window.InventoryApp.Firebase = {
        init: inicializarFirebase,
        syncFromCloud: sincronizarTodoDesdeNube,
        syncToCloud: subirTodoALaNube,
        sincronizarTodo: sincronizarTodoDesdeNube,
        sincronizarEstadoCuentaCliente: sincronizarEstadoCuentaCliente,
        guardarProducto: guardarProductoCloud,
        ajustarStockDelta: ajustarStockDeltaCloud,
        guardarRespaldoImagenProducto: guardarRespaldoImagenProductoCloud,
        eliminarProducto: eliminarProductoCloud,
        registrarVenta: registrarVentaCloud,
        guardarVenta: registrarVentaCloud,
        guardarVentaEstado: guardarVentaEstadoCloud,
        eliminarVentas: eliminarVentasCloud,
        guardarCliente: guardarClienteCloud,
        eliminarCliente: eliminarClienteCloud,
        fusionarClientes: fusionarClientesCloud,
        guardarAbono: guardarAbonoCloud,
        eliminarAbono: eliminarAbonoCloud,
        guardarTransaccion: guardarTransaccionCloud,
        eliminarTransaccion: eliminarTransaccionCloud,
        eliminarTransaccionesLote: eliminarTransaccionesLoteCloud,
        guardarPagoPorVerificar: guardarPagoPorVerificarCloud,
        actualizarEstadoPagoPorVerificar: actualizarEstadoPagoPorVerificarCloud,
        registrarAuditoria: registrarAuditoriaCloud,
        guardarSesionConteo: guardarSesionConteoCloud,
        eliminarSesionConteo: eliminarSesionConteoCloud,
        guardarFacturaCompra: guardarFacturaCompraCloud,
        guardarProveedor: guardarProveedorCloud,
        eliminarProveedor: eliminarProveedorCloud,
        registrarEliminacion: registrarEliminacionCloud,
        guardarUsuario: guardarUsuarioCloud,
        eliminarUsuario: eliminarUsuarioCloud,
        obtenerUsuario: obtenerUsuarioCloud,
        testConexion: testConexionFirebase,
        restablecerConfiguracionPredeterminada,
        guardarConfiguracionPersonalizada,
        reproducirSonidoNotificacion: reproducirSonidoNotificacion,
        purgarBaseDeDatosCompleta: purgarBaseDeDatosCompletaCloud,
        guardarConfiguracionGlobal: guardarConfiguracionGlobalCloud,
        reiniciarPuntosTodosLosUsuarios: reiniciarPuntosTodosLosUsuariosCloud,
        guardarCuentasBancarias: guardarCuentasBancariasCloud,
        guardarCanjePremio: guardarCanjePremioCloud,
        guardarNotificacion: guardarNotificacionCloud,
        guardarNotificacionesLote: guardarNotificacionesLoteCloud,
        ocultarNotificacion: ocultarNotificacionCloud,
        marcarNotificacionLeida: marcarNotificacionLeidaCloud,
        consultarNotificacionesPendientesCliente: consultarNotificacionesPendientesClienteCloud,
        actualizarUIEstadoNube,
        guardarTurnoCaja: guardarTurnoCajaCloud,
        guardarEgresoCaja: guardarEgresoCajaCloud,
        guardarResenaSugerencia: guardarResenaSugerenciaCloud,
        eliminarResenaSugerencia: eliminarResenaSugerenciaCloud,
        cargarResenasSugerencias: cargarResenasSugerenciasCloud,
        guardarPedidoAdelantado: guardarPedidoAdelantadoCloud,
        eliminarPedidoAdelantado: eliminarPedidoAdelantadoCloud,
        iniciarListeners: iniciarListenersTiempoReal,
        detenerListeners: detenerListenersTiempoReal,
        tieneListenersActivos: tieneListenersActivos,
        getConfig: obtenerConfiguracion
    };
})();
