# 💳 "Aprobar y pagar" con Mercado Pago

## Cómo funciona
1. El colaborador conecta su Mercado Pago una vez (Perfil → 💸 Cómo te pagan → **Conectar Mercado Pago**). Es OAuth: MtiGo! recibe una autorización para crear cobros a su nombre, nunca su contraseña.
2. Cuando el solicitante revisa la evidencia, toca **✅ Aprobar y pagar $X** → paga en Mercado Pago (débito, crédito o saldo).
3. El pago se crea **con la cuenta del colaborador** y `marketplace_fee` = comisión de MtiGo! (10% por defecto). Mercado Pago divide el dinero: **MtiGo! nunca lo retiene**.
4. Mercado Pago avisa (webhook `mp-webhook`) y además el regreso (`mp-return`) verifica el pago contra la API. Si está aprobado, en CLP, por el monto exacto y a la cuenta correcta, la solicitud se **aprueba sola**.
5. Si el colaborador no conectó Mercado Pago, sigue funcionando el pago directo (link de pago / coordinar).

Funciones: `mp-link`, `mp-oauth`, `mp-checkout`, `mp-webhook`, `mp-return` (código común en `supabase/functions/_shared/mp.ts`).

## Configuración (modo prueba)
1. Supabase → SQL Editor → `supabase/ACTUALIZAR_5.sql` → Run.
2. Mercado Pago Developers → tu aplicación:
   - Copia **Client ID** y **Client Secret**.
   - En la configuración de la app agrega la **URL de redireccionamiento**:
     `https://vvccxexegswnsmqwllyl.supabase.co/functions/v1/mp-oauth`
3. GitHub → Settings → Secrets → Actions: `MP_CLIENT_ID`, `MP_CLIENT_SECRET`.
   (Opcional, en *Variables*: `MP_MODE` = `test` o `live`; `MP_FEE_PERCENT` = `10`.)
4. Actions → **Supabase — funciones** → Run. Luego **Android (AAB + APK)** → Run.
5. Para probar sin dinero real usa las **cuentas de prueba** de Mercado Pago: el colaborador conecta con la cuenta de prueba *vendedor* y el solicitante paga con la *compradora* (o tarjetas de prueba).

## Pasar a dinero real (Etapa 2)
Requiere estar formalizado (SII / empresa) y la cuenta de Mercado Pago de la empresa. Luego: credenciales de producción, `MP_MODE=live`, actualizar términos y Data Safety. Consultar con un contador/abogado.

## Seguridad
- Tokens de Mercado Pago solo en tablas sin acceso desde la app (`mp_accounts`), usados por funciones del servidor.
- El aviso de Mercado Pago nunca se cree "a ciegas": siempre se consulta el pago en la API con el token del vendedor y se compara monto, moneda, cuenta y referencia.
- Un pago no se cuenta dos veces; no se puede rechazar una evidencia ya pagada.
- `state` de OAuth de un solo uso (15 min).
