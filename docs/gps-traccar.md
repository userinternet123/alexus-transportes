# GPS con Traccar

Traccar es un servidor de rastreo de código abierto. Recibe las posiciones de casi cualquier equipo GPS (Teltonika, Queclink, Concox, Coban, Ruptela, Meitrack y más de 200 protocolos) y las reenvía a ALEXUS Transportes. Con Traccar en medio, cambiar de marca de equipo o de proveedor no obliga a tocar el sistema.

```
Equipo GPS en el cabezal ──(datos móviles)──▶ Traccar ──(HTTPS, JSON)──▶ ALEXUS Transportes
                                                                          POST /api/v1/gps/entrada/:id?token=…
```

## 1. Dónde corre Traccar

Hay dos opciones:

- **Proveedor local que ya usa Traccar.** Muchos proveedores de GPS en Guatemala lo usan. Pídales que activen el reenvío (*forwarding*) a la dirección del paso 3. Es la opción más rápida.
- **Traccar propio.** Un servidor pequeño basta para 5 a 50 unidades: 1 vCPU, 1 GB de RAM, Ubuntu y un puerto abierto por cada protocolo de equipo.
  ```bash
  docker run -d --name traccar --restart unless-stopped \
    -p 8082:8082 -p 5000-5150:5000-5150 -p 5000-5150:5000-5150/udp \
    -v /opt/traccar/logs:/opt/traccar/logs \
    -v /opt/traccar/traccar.xml:/opt/traccar/conf/traccar.xml:ro \
    traccar/traccar:latest
  ```
  El panel de Traccar queda en `http://servidor:8082`. Para la producción use una base PostgreSQL o MySQL en lugar de la H2 que trae.

## 2. Equipos

1. En el panel de Traccar, cree un dispositivo por cabezal. En **Identificador** ponga el **IMEI** del equipo.
2. Configure cada equipo (por SMS o con el programa del fabricante) para que reporte a la IP del servidor Traccar, en el puerto de su protocolo. Por ejemplo, Teltonika usa el 5027, Queclink el 5004 y Concox (GT06) el 5023. La lista completa está en la documentación de Traccar, en *Devices*.
3. Intervalo recomendado: cada 30 s en movimiento y cada 5 min detenido.

## 3. Conectar Traccar con ALEXUS Transportes

1. En el portal, vaya a **Viajes › Rastreo GPS › Conectar GPS** (requiere el permiso `gps.configurar`).
2. Haga clic en **Conectar proveedor**, elija el formato **Traccar (recomendado)** y póngale un nombre. Con **Probar con el ejemplo** puede revisar la lectura antes de guardar.
3. Haga clic en **Crear y ver token**. Aparece la **Configuración para Traccar** con la dirección y el token ya puestos. Cópiela: el token no se vuelve a mostrar.
4. Pegue esas líneas dentro de `<properties>` en `conf/traccar.xml` y reinicie Traccar:
   ```xml
   <entry key='forward.enable'>true</entry>
   <entry key='forward.type'>json</entry>
   <entry key='forward.json'>true</entry>
   <entry key='forward.url'>https://SU-SERVIDOR/api/v1/gps/entrada/1?token=EL_TOKEN</entry>
   <entry key='forward.retry.enable'>true</entry>
   ```
   - `forward.type` es la clave de Traccar 6 y `forward.json` la de Traccar 5. Cada versión ignora la que no conoce.
   - Con `forward.retry.enable`, Traccar reintenta si el sistema no responde, así no se pierden posiciones.
5. En **IMEI / id de cada cabezal en el GPS**, anote el mismo IMEI del paso 2 en cada cabezal y guarde.

La dirección tiene que ser **pública y con HTTPS**. No puede ser `localhost`, salvo que Traccar corra en el mismo servidor que la API.

## 4. Comprobar que funciona

- En **Conectar GPS**, el contador de *posiciones recibidas* sube y se actualiza la hora de la *última* recepción.
- En **Dónde están ahora**, la unidad aparece con fuente **GPS**.
- Si llegan posiciones de un IMEI que no está en ningún cabezal, se ve en **Último aviso** (por ejemplo *Unidades sin cabezal (registre su IMEI en el cabezal): 356307042441013*). Anótelo en el cabezal correspondiente.

## Qué datos se toman de Traccar

| Traccar | ALEXUS Transportes |
| --- | --- |
| `device.uniqueId` (IMEI) | se liga con el IMEI del cabezal |
| `device.name` | respaldo: se compara con la placa |
| `position.latitude` / `longitude` | ubicación |
| `position.fixTime` | hora de la posición |
| `position.speed` (nudos) | velocidad en km/h (× 1.852) |
| `position.course` | rumbo |
| `attributes.odometer` o `totalDistance` (metros) | odómetro en km |
| `attributes.ignition` | motor encendido o apagado |

## Problemas comunes

| Síntoma | Causa y solución |
| --- | --- |
| No sube *posiciones recibidas* | Traccar no llega a la dirección. Pruebe desde el servidor de Traccar con `curl -X POST "URL?token=…" -H 'content-type: application/json' -d '{}'`. Debe responder 201 (el mensaje vacío cuenta como descartado), no un error de conexión. |
| Responde 401 | El token no coincide o la integración está pausada. Use **Renovar token** y vuelva a copiar la configuración. |
| Responde 403 | La licencia no incluye el módulo `gps`. Se activa desde Central. |
| Aviso *Unidades sin cabezal* | Falta el IMEI en el cabezal, o en Traccar el identificador no es el IMEI. |
| La velocidad parece muy alta o muy baja | Revise que el formato sea Traccar y no Genérico: Traccar manda la velocidad en nudos. |
| Posiciones con hora futura descartadas | El reloj del equipo está mal. Corrija la zona horaria o la sincronización del equipo. |

## Sin equipo GPS

Mientras una unidad no tenga GPS, la app del piloto manda la ruta del viaje en curso, y el sistema la usa en Rastreo con la fuente *App del piloto*. Cuando el equipo GPS está instalado, las dos fuentes conviven y se ve la más reciente.
