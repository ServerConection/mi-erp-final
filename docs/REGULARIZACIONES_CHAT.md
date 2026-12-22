# Chat de regularizaciones (Backoffice - asesor)

**Para qué:** reemplazar el correo entre ATC y asesores cuando una venta está POR REGULARIZAR.

- **Vista Asesor (NOVONET, VELSA, SEMILLERO):** el bloque "Por regularizar" lista todos los pendientes, del más antiguo al más nuevo, con número rojo. Clic = chat. El asesor responde y adjunta (3 archivos de 10 MB, imagen o PDF). Si el servicio falla, se muestra la tabla anterior.
- **Backoffice > Respuestas de regularización:** Respuesta de asesor / Sigue por regularizar / Regularizado.
- **Estado de la venta:** solo ATC y ADMINISTRADOR, con el mismo `PUT /api/backoffice/:id` de siempre. El módulo del chat no escribe en `envios_ventas`.
- **Permisos:** asesor = sus ventas; SUPERVISOR, GERENCIA, GERENTE y ANALISTA = solo lectura.
- **Alcance:** ventas registradas desde 2026-06-01, igual que Backoffice.
- **Tablas nuevas:** `reg_mensajes`, `reg_adjuntos`, `reg_lecturas` (las crea el backend solo).
- **En vivo:** Socket.IO avisa con el id de la venta; respaldo cada 60 s.
- **Transmisión de Backoffice:** `backoffice:registro-actualizado` sale solo a la sala `backoffice:atc`.

**Despliegue:** primero el backend (`erp-backend-v1` y, si atiende sockets aparte, el servicio wabot con el mismo código); después el frontend.

**Alternativas descartadas:** modificar las consultas de indicadores (riesgo de mover mediciones) y agregar columnas a `envios_ventas` (tabla compartida con comisiones).
