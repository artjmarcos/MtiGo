# 🔔 Avisos cerca de ti y notificaciones push

## Cómo funciona
- Quien activa **Avisos cerca de ti** (Perfil) guarda su zona **aproximada** (redondeada a ~100 m). La zona se actualiza sola cuando abre la app, si ya dio permiso de ubicación. Nunca se usa ubicación en segundo plano.
- Al publicarse una solicitud, el servidor avisa a quienes están dentro de su radio (1, 3, 5, 10 o 20 km). Quien no tiene zona recibe los avisos de su ciudad.
- Límites: máximo 30 avisos de solicitudes nuevas por persona al día y 300 por solicitud. Se respetan bloqueos y avisos apagados.
- Todo aviso (solicitud cercana, aceptada, evidencia entregada, aprobada, etc.) aparece en la campana 🔔 y, si Firebase está configurado, **también llega al celular con la app cerrada**.

## Qué hay que configurar (una sola vez, ~15 min, mejor desde el PC)

### 1. Base de datos
Supabase → SQL Editor → pegar `supabase/ACTUALIZAR_3.sql` → Run → "Success".

### 2. Firebase (gratis)
1. https://console.firebase.google.com → **Crear proyecto** → nombre `MtiGo` → sin Google Analytics.
2. En el proyecto: ícono **Android** → nombre del paquete `io.artjmarcos.mtigo` → Registrar → **Descargar google-services.json**.
3. ⚙️ **Configuración del proyecto → Cuentas de servicio → Generar nueva clave privada** → se descarga un `.json`. Es secreto: no lo compartas.

### 3. Secretos en GitHub (Settings → Secrets and variables → Actions → New repository secret)
| Nombre | Valor |
|---|---|
| `GOOGLE_SERVICES_JSON` | Todo el contenido de `google-services.json` |
| `FIREBASE_SERVICE_ACCOUNT` | Todo el contenido de la clave privada (.json) |
| `SUPABASE_ACCESS_TOKEN` | Supabase → tu avatar → **Account preferences → Access Tokens → Generate new token** |

### 4. Ejecutar
1. Actions → **Supabase — función de notificaciones push** → Run workflow (debe quedar ✅).
2. Actions → **Android (AAB + APK)** → Run workflow → instalar el APK nuevo.
3. En la app: Perfil → **Activar notificaciones en este celular**.

## Prueba con dos celulares
Celular 1 activa avisos y notificaciones, cierra la app. Celular 2 publica una solicitud con "Estoy aquí" cerca. Al celular 1 le llega "📍 A 400 m de ti · $500".

## Seguridad
- La función `push-send` no recibe datos: solo envía lo que el servidor ya dejó en la cola. Llamarla de más no hace daño.
- La cola y los tokens no son legibles desde la app (solo `service_role`).
- La clave de Firebase vive solo en los secretos de Supabase y GitHub, nunca en la app.
