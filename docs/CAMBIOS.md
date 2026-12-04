# Registro de cambios

## 0.1.0 — 20-11-2026 (MVP para prueba cerrada)

### Diagnóstico del proyecto anterior (Fase 1)
- El repositorio tenía 3 archivos: `README.md`, `index.html` (prototipo "Modo Demo") e `Index` (prototipo conectado a Supabase, sin extensión `.html`).
- Problemas encontrados:
  - Sin autenticación: el usuario se elegía por un teléfono fijo en el código (`+56912345678`).
  - Billetera simulada: el saldo se descontaba desde el teléfono del usuario (manipulable).
  - Sin esquema SQL versionado; dos proyectos Supabase distintos en cada archivo.
  - Sin aceptación atómica, sin fotos reales, sin historial, sin proyecto Android.
- Los prototipos se **conservan** en `legacy/` (no se borró nada).

### Qué se conservó del prototipo
- Tecnología web + Supabase (empaquetada ahora con Capacitor en lugar de migrar a Flutter/Firebase).
- Pantalla de bienvenida, mapa (Leaflet/OpenStreetMap), creación de solicitudes con monto, respuesta con foto, chat entre solicitante y colaborador, uso de geolocalización.

### Qué se eliminó por exigencia del documento
- Billetera, saldo y descuentos simulados (regla innegociable de pagos).
- Pines de demostración presentados como solicitudes reales.
- Avatares de terceros (dicebear) cargados desde internet.

### Nuevo
- `supabase/migrations/…_mtigo_mvp.sql`: esquema completo con RLS, funciones de servidor, Storage privado, historial, avisos, reportes, bloqueos, eliminación de cuenta.
- App completa en `src/` (ver README).
- Proyecto Android `android/` (`io.artjmarcos.mtigo`), icono, splash, permisos mínimos, firma por variables de entorno.
- Workflows de GitHub Actions: AAB/APK firmados, publicación web/legal, pruebas.
- Pruebas: 21 unitarias, 37 de integración con PostgreSQL real, 31 verificaciones extremo a extremo.
- Documentos legales y guía de Google Play.

### Commits
1. Esquema PostgreSQL/Supabase + 35 pruebas de integración.
2. App móvil, legales, pruebas unitarias, contrato y E2E.
3. Proyecto Android y workflows.
4. Documentación e informe.

## 0.8.0 — Pedir en 3 toques
- Pedir: una sola pregunta ("¿Qué quieres saber?"); el título y el tema salen solos. Ideas rápidas (¿Hay fila?, ¿Está abierto?…).
- Lugar: dirección o punto en el mapa (con "Estoy aquí" basta).
- Recompensa con botones (💚 Gratis, $200, $500, $1.000, Otro monto).
- Tema, tipo de respuesta y vencimiento quedan en "Más opciones" con valores por defecto (2 h, foto + texto).
- Se quitaron las confirmaciones de Publicar, Aceptar ("Lo hago yo") y Enviar evidencia. Aprobar sigue pidiendo confirmación porque es definitivo.
- Al aceptar, la pantalla baja directo a "Tomar foto". El historial queda plegado.

## 0.9.0 — Avisos cerca de ti (como Uber)
- Avisos de solicitudes nuevas según tu zona y distancia (1–20 km), con "📍 A 400 m de ti · $500".
- Notificaciones push al celular (Firebase) para todos los avisos: cercanas, aceptada, evidencia, aprobada…
- Perfil: sección "Avisos cerca de ti" (activar, distancia, zona, notificaciones del celular). Explorar invita a activarlos.
- Zona aproximada (~100 m), solo con la app abierta; se puede olvidar. Token se borra al cerrar sesión.
- Requiere `ACTUALIZAR_3.sql` y la configuración de docs/NOTIFICACIONES.md.

## 0.9.2 — Navegación más simple
- Botones "← Atrás" y "Adelante →" en todas las pantallas, como un navegador. "Atrás" sin historial vuelve al inicio (Explorar).
- Botón atrás de Android: retrocede; en el inicio minimiza la app en vez de cerrarla.
- Explorar: se quitó la fila de categorías (la búsqueda sigue encontrando por texto).

## 0.10.0 — Pago directo (Etapa 1)
- Perfil: "💸 Cómo te pagan" (link de pago https opcional + nota).
- Al aprobar una solicitud con recompensa: "Paga $X a Benja" con botón al link de pago (o coordinar por chat).
- "Ya pagué" (solicitante) y "Recibí el pago" (colaborador), con avisos y celebración.
- Reputación de pago del solicitante visible para colaboradores (pagos confirmados / sin confirmar tras 48 h).
- MtiGo! no cobra ni mueve dinero. Requiere ACTUALIZAR_4.sql.

## 0.11.0 — "Aprobar y pagar" con Mercado Pago (modo prueba)
- Perfil: "Conectar Mercado Pago" (OAuth) para recibir pagos.
- Solicitud: "✅ Aprobar y pagar $X" → Checkout Pro a nombre del colaborador, con comisión de MtiGo! (marketplace_fee 10%).
- La solicitud se aprueba sola cuando Mercado Pago confirma el pago (webhook + regreso verificados contra la API).
- Sin Mercado Pago conectado sigue el pago directo. Requiere ACTUALIZAR_5.sql y docs/MERCADOPAGO.md.

## 0.12.0 — Estilo Sereno, voz y menos pasos
- Nuevo estilo "Sereno" (crema cálido, verde salvia, coral, bordes redondeados) y modo oscuro automático según el sistema.
- 🎤 Pedir hablando: dictar la pregunta (y la respuesta del colaborador).
- ✨ La app entiende lo que escribes: completa lugar, plazo y tema ("antes de las 12", "en una hora", "farmacia de la plaza").
- ⚡ Respuestas rápidas en 2 toques para el colaborador (Poca gente, Mucha fila, Cerrado…).
- Aviso de pagos acorde a Mercado Pago (modo prueba).
