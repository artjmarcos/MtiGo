# DESIGN.md — Sistema de diseño de MtiGo!

Guía para que la app, la web, los correos, las redes y cualquier pieza futura se sientan parte de lo mismo.
Si algo nuevo no encaja en estas reglas, se discute antes de inventar una excepción.

## 1. La idea

MtiGo! nació para que una persona pueda **salir sin incertidumbre**. Todo en la marca debe transmitir
**calma, cercanía y confianza**: nada estridente, nada que apure, nada que confunda.

> Una comunidad que presta sus ojos a otros.

## 2. Logotipo — "Dos que se ayudan"

Dos pins de ubicación que se inclinan uno hacia el otro y forman un corazón. El verde es quien pregunta, el
naranja es quien ayuda y el punto blanco es el lugar donde se encuentran.

| Archivo | Uso |
|---|---|
| `resources/symbol.svg` | Símbolo solo (fuente de verdad) |
| `resources/icon.svg` | Icono de la app (símbolo sobre crema) |
| `resources/logo-horizontal.svg` | Símbolo + nombre, para documentos y web |
| `src/lib/logo.ts` | Logo dentro de la app |

- El nombre siempre se escribe **MtiGo!**: "Mti" en tinta, "Go" en turquesa y "!" en naranja.
- Espacio libre alrededor del logo: al menos la mitad del ancho del símbolo.
- No se rota, no se cambia de color, no se le agregan sombras fuertes ni contornos, no se separan los pins.
- Sobre fondos de color intenso, el símbolo va dentro de una insignia crema redondeada.

## 3. Color

| Nombre | Hex | Uso |
|---|---|---|
| Crema | `#FFF8F0` | Fondo principal, barras superiores, icono, pantalla de carga |
| Tinta | `#263238` | Texto principal y títulos |
| Verde | `#43A047` (oscuro `#2E7D32`) | Acción principal: Publicar, Aprobar, Ingresar. "Quien pregunta" |
| Naranja | `#FF8A00` (oscuro `#E65100`) | Recompensa, el botón ＋ Pedir, acentos. "Quien ayuda" |
| Turquesa | `#00897B` (oscuro `#00695C`) | Estados en curso, enlaces, selección |
| Rojo | `#F44336` (oscuro `#C62828`) | Solo errores, rechazo y acciones destructivas |
| Gris texto | `#5F6B66` | Texto secundario |

Reglas:
- El rojo nunca decora: si aparece, algo salió mal o es irreversible.
- Una pantalla tiene **una sola** acción verde principal.
- Contraste mínimo AA (4,5:1) en todo texto; el naranja nunca va como texto pequeño sobre blanco (usar `#E65100`).

## 4. Tipografía

- **Poppins** (700/800) para títulos, el nombre de la marca y los botones del video. Va incluida en la app (sin internet).
- **Fuente del sistema** para el texto de lectura (más legible en teléfonos económicos).
- Tamaños: texto base 16 px; títulos de pantalla 20 px; títulos de tarjeta 17 px; texto secundario 14 px.
- Frases en minúscula inicial ("Publicar solicitud", no "PUBLICAR SOLICITUD"). Sin mayúsculas sostenidas.

## 5. Componentes

| Componente | Regla |
|---|---|
| Botón principal | Verde, 56 px de alto, radio 12, texto en negrita que dice lo que pasa ("Publicar solicitud") |
| Botón secundario | Blanco con borde verde |
| Botón destructivo | Rojo, siempre con confirmación |
| Tarjeta de solicitud | Blanca, radio 16; arriba la categoría y el estado; abajo la recompensa en naranja |
| Estado | Píldora de color suave: verde disponible/aprobada, turquesa en curso, naranja por revisar, rojo rechazada, gris vencida/cancelada |
| Barra superior | Crema, título en Poppins, sin sombra |
| Navegación inferior | 5 pestañas; ＋ Pedir al centro en naranja |
| Avisos | Mensajes breves que dicen qué pasó y qué hacer |

Áreas táctiles de al menos 44×44 px. Todo es usable con lector de pantalla y con el teclado.

## 6. Movimiento

- **Un solo momento al abrir**: los dos pins se juntan y forman el corazón (bienvenida).
- **Celebración al aprobar**: el corazón late y salen corazones verdes y naranjos. Es el momento emotivo de la app.
- Todo lo demás responde a una acción (abrir, confirmar) y dura menos de 300 ms.
- Si el teléfono pide "reducir movimiento", no se anima nada.
- Nada de animaciones de entrada en cada tarjeta: cansan y se ven mal en las capturas.

## 7. Tono de voz

- Cercano, claro y tranquilo, de tú, en español de Chile neutral.
- Los botones dicen exactamente lo que hacen, y el aviso repite la misma palabra ("Publicar" → "Solicitud publicada").
- Los errores explican qué pasó y cómo seguir, sin pedir disculpas ni culpar.
- Las pantallas vacías invitan a actuar ("¡Publica la primera!").
- Pagos: siempre "recompensa referencial" mientras no estén habilitados.
- La historia de Mati se cuenta con respeto: por lo que necesita (saber antes de salir), nunca por un diagnóstico.

## 8. Fotos e ilustraciones

- Las fotos de evidencia son reales, con la marca de agua de MtiGo! (franja inferior oscura con borde naranja).
- En piezas de marketing se usan ilustraciones planas con la paleta de la marca (como el video), nunca fotos de personas reales sin permiso.

## 9. Piezas existentes

| Pieza | Archivo |
|---|---|
| Video promocional vertical (22 s) | `promo/MtiGo-promo-vertical.mp4` |
| Gráfico destacado de Google Play | `store/play-feature-1024x500.png` |
| Icono de Google Play | `store/play-icon-512.png` |
| Capturas de la app | `screenshots/` |
| Correos | `supabase/email-templates/` |
