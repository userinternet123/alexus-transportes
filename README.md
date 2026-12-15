# ALEXUS Transportes

Sistema de control para empresas de transporte pesado: **cabezales, remolques, pilotos, viajes, combustible, llantas, mantenimiento y finanzas**. Derivado de la plataforma SPVI 2.0 de ALEXUS: conserva su seguridad (usuarios, roles, permisos, auditoría), la **licencia emitida desde ALEXUS Central**, los reportes con exportación a Excel, RRHH con planilla y el instalador para Windows; cambia el dominio de punto de venta por el de una flota.

| Carpeta | Qué es | Stack |
|---|---|---|
| `api/` | API REST | NestJS 11 · Prisma 6 · PostgreSQL · Zod · Argon2 |
| `src/` (raíz) | Portal web | React 19 · Vite · Tailwind · pantallas por JSON |
| `movil/` | App del piloto (Android) | Expo · React Native, funciona sin señal ([detalle](movil/README.md)) |
| `instalador/` | Instalador de Windows con servicio | Inno Setup · PowerShell (pendiente de renombrar) |
| `docs/base-spvi/` | Documentación heredada de SPVI, solo como referencia | |

**Central** (panel del proveedor, licencias, soporte, versiones) es compartida entre SPVI y Transportes y vive en el repositorio `alexus-SPVI` (`central/`). Allí hay que agregar el producto `TRANSPORTES` con su catálogo de módulos (`api/src/modules/licencia/modulos.ts`) y límites por **cabezales, pilotos y usuarios**.

## Correr en desarrollo

```bash
# API
cd api && cp .env.example .env     # DATABASE_URL, JWT_ACCESS_SECRET…
npm install
npx prisma migrate deploy         # crea o actualiza las tablas con las migraciones del repositorio
SEED_ADMIN_PASSWORD='CambiarAhora2026' npm run db:seed   # permisos, roles, sede, planes de mantenimiento
npm run db:demo                   # (opcional) 5 cabezales, 5 pilotos, viajes y taller ficticios
npm run dev                       # http://localhost:3000/api/docs

# Portal
cd .. && cp env.example .env       # VITE_API_URL
npm install && npm run dev
```

Entre con `admin` y la contraseña del seed (pide cambiarla). El API trae la clave pública de licencias de ALEXUS, así que necesita una licencia emitida desde Central (o con `npm run licencia:emitir`, que requiere la llave privada). Solo si `CLAVE_PUBLICA_LICENCIAS` queda vacía el API corre en **modo abierto** (todos los módulos), y eso no debe subirse al repositorio.

> Si ya había creado las tablas con `prisma migrate dev --name inicial` antes de que existieran las migraciones del repositorio, vacíe la base de desarrollo y corra `migrate deploy`, o marque la inicial como aplicada: `npx prisma migrate resolve --applied 20261120000000_inicial`.

## Módulos (licencia)

| Módulo | Qué incluye | Fase |
|---|---|---|
| Núcleo (siempre) | Seguridad, sedes, clientes, proveedores, talleres, flota (cabezales, remolques, documentos con vencimiento), inspección pre viaje, casos y requerimientos | 0-1 |
| `viajes` | Programación, anticipos, costos por viaje, km vacíos, liquidación, cotizador por condiciones de ruta, cotizaciones, tarifas por cliente | 1 |
| `combustible` | Cargas con foto, rendimiento km/gal, alertas de consumo | 1 |
| `pilotos` | Licencias con vencimiento, pago por viaje, viáticos, scorecard | 1 |
| `mantenimiento` | Planes por km o fecha, órdenes de trabajo, servicios mayores, repuestos por marca, alertas | 2 |
| `llantas` | Vida por posición, rotaciones, labrado, reencauches, costo por km por marca | 2 |
| `incidentes` | Multas, accidentes, robos y daños: costo, seguro, descuento al piloto y alertas de pago | 2 |
| `gps` | Rastreo: ubicación en vivo, recorrido con paradas y excesos de velocidad, unidades sin señal | 4 |
| `finanzas` | Gastos de operación, costo por km, rentabilidad por viaje, cliente, ruta, cabezal y piloto | 1-2 |
| `reportes` · `tablero` | Centro de reportes y tablero de gerencia | 0-3 |
| `rrhh` · `multisede` · `sinmarca` | Planilla, varias sedes, marca blanca | |

## Estado del proyecto

- **Fase 0:** plataforma limpia, esquema de datos de transporte, permisos y roles (gerente, despachador, piloto, taller, contador, RRHH), 17 catálogos, 10 reportes SQL, gastos de operación, datos de prueba y migración inicial.
- **Fase 1 (esta versión):**
  - **Viajes**: programar (tarifa automática), iniciar con inspección, finalizar con km y km vacíos, anticipos, costos con recibo, liquidación con saldo del piloto y ganancia real; cancelar con motivo.
  - **Cotizador**: precio por distancia, ida y vuelta, terreno, subida, tráfico, esperas y extras, con el costo por km del historial; cotizaciones guardadas con vigencia que se convierten en viaje.
  - **Combustible**: cargas con rendimiento tanque a tanque, alerta de consumo, rendimiento por cabezal.
  - **Inspección pre viaje**: 24 puntos (8 críticos) más hallazgos libres; cada falla abre un **caso** con prioridad y plazo, y las mecánicas una orden de taller. Una falla crítica deja la unidad fuera de servicio.
  - **Casos y requerimientos** con prioridad, responsable, seguimiento y avisos de vencidos en la campana.
  - **Rentabilidad**: viajes, clientes, rutas, cabezales y pilotos que mejor pagan y más ganan.
  - **Reporte en vivo**: bitácora del viaje (salida, colas, aduana, entrega, incidentes) con hora, ubicación y fotos; un incidente abre un caso. Panel «En ruta ahora» con el último reporte de cada unidad. Fotos de evidencia también en casos e inspecciones. Preparado para el móvil sin señal: cada reporte lleva su hora y un identificador, y al reenviarse no se duplica.
  - **Cargas laborales opcionales**: IGSS patronal, IRTRA, INTECAP y prestaciones, cada una con «se paga hoy» (planilla) e «incluir en costos» (costo por km, cotizador y ganancia). Sin planillas, los sueldos se estiman con los empleados activos.
  - **Depreciación configurable** (Finanzas › Depreciación): reglas por tipo de unidad, marca, tipo de remolque y año del modelo, con método línea recta, suma de dígitos, saldo decreciente, tabla de % por año o por km, y valor residual. Cada cabezal o remolque puede tener los suyos y una fecha de baja. Valor en libros, cuota del año, tabla año por año y la fiscal (ISR art. 28: 20 % anual) como referencia. La del período entra al costo por km si `costos.incluir_depreciacion` está activo. Tras actualizar, ejecute `npm run db:seed` (permisos y reglas generales).
- **Fase 2 ✅ (en revisión):**
  - **Cuentas por cobrar** (Finanzas › Cuentas por cobrar): facturar viajes terminados (uno o varios por factura, con serie, número y autorización FEL), plazo de 30, 60, 90 días o el del cliente; abonos con pagos, retenciones de IVA o ISR y descuentos; seguimiento con promesas de pago; antigüedad de saldos por tramos configurables (`cobros.tramos`), días promedio de cobro y viajes sin facturar. Recordatorio al cliente listo para WhatsApp o correo. La campana avisa lo que vence, lo vencido (se repite cada `cobros.repetir_aviso_dias`), promesas incumplidas y viajes sin facturar. Al programar un viaje avisa si el cliente pasa su límite o tiene cuentas vencidas; con `cobros.bloquear_mora_dias` > 0 lo impide.
  - **Taller** (Taller › Órdenes y mantenimiento): órdenes de trabajo con repuestos por marca y mano de obra; dejar la unidad en taller hasta cerrar; al cerrar se resuelven sus casos y la unidad vuelve a estar disponible. Alertas de mantenimiento por km o días (lo que ocurra primero) por unidad y plan, con registro de servicios ya hechos. Duración y costo por km de cada marca de repuesto.
  - **Incidentes y multas** (Incidentes y multas › Accidentes, multas y daños): accidentes, multas, robos y daños con responsable, gravedad, fotos y seguimiento. Multas con autoridad, boleta, fecha límite y quién la pagó; se pueden cargar como gasto de un viaje (o ligarse al que ya existe) sin contarlas dos veces. Reclamo al seguro, recuperado y descuento al piloto, en cuotas por planilla con tope `incidentes.max_cuota_piloto` (o marcado a mano); el costo neto entra al costo por km sin repetir lo que ya está en el taller. No se cierra con la multa sin pagar ni con el reclamo abierto. Se registran desde un caso reportado por el piloto en la app. Indicadores por piloto, cabezal, tipo y autoridad. La campana avisa multas por vencer o vencidas, reclamos sin movimiento, descuentos por aplicar e incidentes graves.
  - **Sueldos y horas extra** (Recursos humanos › Sueldos y horas extra): horas del día por persona (los pilotos en ruta no marcan entrada y salida) y planilla mensual o quincenal con salario, horas extra, pago por viajes, bonificación, IGSS, ISR y descuentos por incidentes; aprobarla marca esas cuotas como descontadas.
  - **Inicio**: viajes en ruta, unidades en taller, mantenimiento vencido o próximo y lo que requiere atención (multas, llantas, cobros, casos).
  - Al actualizar: `npx prisma migrate deploy` y `npm run db:seed` (permisos y parámetros nuevos).
- **App del piloto (Android)** ✅: «Mi día», reportar en vivo con cámara y GPS (*Salí* inicia el viaje), inspección pre viaje, combustible y gastos con foto, problemas con prioridad, todo cifrado en el teléfono, sin señal y sin duplicar al reenviar.
- **Fase 3 (en revisión):**
  - **Llantas** (Llantas › Mapa, vidas y costo por km): mapa de cada cabezal y remolque por eje y posición (dirección sencilla, ejes traseros duales) con el labrado en colores; montar, rotar o intercambiar, medir labrado y presión, retirar con motivo y destino, enviar a reencauche y registrar el regreso con su costo, desechar. Cada llanta lleva **km y costo por km por vida** (nueva y cada reencauche); el km de un remolque sale de sus viajes. Rendimiento por marca y medida: el costo por km definitivo sale de las desechadas y el parcial de las que siguen en uso. Aviso si una llanta gastada se monta en la dirección. La campana avisa labrado cerca del mínimo o en el mínimo y reencauches que tardan. Parámetros `llantas.profundidad_aviso_mm`, `llantas.profundidad_retiro_mm`, `llantas.max_reencauches`, `llantas.dias_reencauche_aviso`. Los reencauches entran al costo por km.
  - **Gerencia** (menú Gerencia):
    - **Tablero de la flota**: ingresos, costo total, utilidad y margen; costo e ingreso por km; utilización (días con viaje ÷ días disponibles), km vacíos, entregas a tiempo, disponibilidad (unidades fuera de taller), por cobrar y vencido, multas sin pagar; tendencia de 6 meses y en qué se va el dinero.
    - **Costo total por cabezal (TCO)**: todo lo que cuesta cada unidad en el período: combustible, costos de sus viajes, piloto (bono por viaje y sueldo repartido por los km que manejó en cada cabezal, de la planilla aprobada o estimado), taller, llantas (km × costo por km esperado de las montadas), incidentes (neto), depreciación, seguros y documentos (prorrateados por días) y su parte de los gastos generales (por km). Utilidad, margen y costo por km de cada cabezal. Solo con `finanzas.costos`.
    - **Scorecard de pilotos**: puntaje de 0 a 100 con puntualidad (30 %), rendimiento de combustible contra lo esperado del cabezal (25 %), seguridad (30 %: accidentes, multas e incidentes de los que fue responsable) e inspecciones pre viaje (15 %); si falta un dato su peso se reparte. Avisa licencias por vencer.
    - **Presupuesto de mantenimiento** (también en Taller): monto mensual para la flota y por cabezal (permiso `mantenimiento.presupuesto`), contra órdenes cerradas, llantas compradas y reencauches; sugerido con el promedio de los meses con gasto. La campana avisa al 90 % y al pasarlo.
  - Al actualizar: `npx prisma migrate deploy` y `npm run db:seed` (permiso nuevo).
- **Fase 4: cumplimiento y control en ruta (en revisión):**
  - **Horas de servicio y descanso** (Pilotos › Horas de servicio y descanso): por piloto, horas en las últimas 24 h y 7 días, jornada en curso (viajes seguidos sin el descanso mínimo entre ellos) y horas de descanso desde su última llegada; si puede salir ya, cuántas horas le quedan de jornada o en cuántas horas podrá salir. **Un viaje no inicia** si el piloto terminó una jornada completa sin descansar o pasó sus horas de la semana (`DESCANSO_INSUFICIENTE`, `HORAS_EXCEDIDAS`); un supervisor (permiso de liquidar) puede autorizarlo y queda en la bitácora. Parámetros `pilotos.max_horas_dia` (12), `pilotos.max_horas_semana` (60), `pilotos.descanso_min_horas` (8) y `pilotos.exigir_descanso`. Valide los límites con su asesor laboral.
  - **Documentos al día** (Flota › Documentos al día): por cabezal y remolque, cada documento obligatorio vigente, por vencer, vencido o sin registrar, y el % de cumplimiento de la flota. Obligatorios en `cumplimiento.docs_cabezal` y `cumplimiento.docs_remolque`; anticipación en `flota.aviso_documentos_dias`. La campana avisa documentos y licencias vencidos o por vencer y pilotos pasados de horas.
  - **Rastreo GPS** (Viajes › Rastreo GPS, módulo `gps`): dónde está cada cabezal (GPS o, si no tiene, el último reporte del piloto con ubicación), su viaje y hace cuánto se reportó; recorrido de hasta 7 días con km, velocidad máxima, **excesos de velocidad** y **paradas**, en un croquis con enlaces al mapa. Las posiciones entran por `POST /gps/posiciones` en lotes de hasta 500 (por id o placa del cabezal, sin duplicar), desde la integración con el proveedor de GPS o la app del piloto (permiso `gps.registrar`). La campana avisa excesos de las últimas 24 h y unidades en ruta sin señal. Parámetros `gps.velocidad_max` (80), `gps.parada_min` (20) y `gps.sin_senal_horas` (3).
  - **Conectar cualquier GPS sin programar** (Rastreo GPS › Conectar GPS, permiso `gps.configurar`): cada proveedor tiene su dirección `POST /gps/entrada/:id` y un token (encabezado `X-Token`, `Authorization: Bearer` o `?token=`; se guarda solo su huella SHA-256 y se muestra una vez). Formatos: **Traccar** (reenvío JSON; cubre Teltonika, Queclink, Concox, Coban y la mayoría de equipos), **flespi** (stream HTTP) y **genérico** (cualquier webhook JSON indicando en qué campo viene cada dato). Proveedor recomendado: uno compatible con Traccar; guía paso a paso en [docs/gps-traccar.md](docs/gps-traccar.md). Se prueba con un mensaje de ejemplo antes de guardar, se anota el IMEI de cada cabezal (si no, se liga por placa) y se ven recibidas, descartadas y el último aviso. Una integración pausada o sin el módulo `gps` en la licencia no recibe nada.
  - **Geocercas** (Rastreo GPS › Geocercas): círculos en clientes, predio, puertos, aduanas, talleres, gasolineras y zonas de riesgo (coordenadas pegadas de Google Maps o la ubicación actual de una unidad). De las posiciones salen las **visitas** (entrada, salida, tiempo), la **estadía** en cliente, puerto o aduana sobre el tiempo libre (`gps.estadia_libre_horas`, 3 h) para cobrarla, si la unidad **llegó a tiempo** al cliente del viaje (geocerca ligada al cliente contra la hora comprometida) y las entradas a **zonas de riesgo**. Se calculan al consultar, así cuentan también las posiciones que llegan tarde; pasar de largo (menos de `gps.geocerca_min_minutos`, 5) no es visita salvo en zonas de riesgo. La campana avisa zonas de riesgo (24 h) y unidades en estadía.
  - **App del piloto con ruta continua**: mientras el viaje está *En ruta* el teléfono guarda un punto cada 30 s / 150 m (descarta lecturas con más de 150 m de error), los manda en lotes y los guarda cifrados si no hay señal. En Android pide «Permitir todo el tiempo» y muestra una notificación fija mientras rastrea; si el piloto no lo da, rastrea solo con la app abierta y «Mi día» le avisa. El servidor acepta solo el cabezal de sus viajes y solo dentro del tiempo del viaje (salida real hasta 30 min después de la llegada), así los puntos sin señal se aceptan aunque el viaje ya haya terminado.
  - Al actualizar: `npx prisma migrate deploy` y `npm run db:seed` (permisos y parámetros nuevos). Central debe tener el producto TRANSPORTES con el módulo `gps` (alexus-SPVI, PR #1).

## Agregar un catálogo nuevo
1. Modelo en `api/prisma/schema.prisma` con campo `activo` → `npx prisma migrate dev`.
2. Una entrada en `api/src/modules/catalogos/catalogos.definiciones.ts` (CRUD genérico).
3. Una entrada en `scripts/generar-configs.mjs` → `node scripts/generar-configs.mjs` (genera lista y formulario).
4. Una línea en el menú `src/components/layout/sidebar/config/sidebarMenu.js`.
