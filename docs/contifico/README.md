# Integración Contífico — consumo financiero y facturación

Fecha de revisión: 30 de noviembre de 2026.

## 1. Acceso

- Base URL: `https://api.contifico.com/sistema/api/v1`
- Autenticación: header `Authorization: <API_KEY>`.
- La API key debe solicitarse a soporte de Contífico.
- Para operaciones de creación también se requiere el token de POS (`pos`), diferente de la API key.
- Formato de fechas documentado: `DD/MM/YYYY`.

Documentación oficial: [introducción y endpoints](https://contifico.github.io/).

## 2. Objetivos financieros

### Ingresos y cuentas por cobrar

Consultar documentos de clientes:

```http
GET /registro/documento/?tipo_registro=CLI&tipo=FAC&fecha_inicial=01/11/2026&fecha_final=30/11/2026
```

Campos principales:

- `total`: ingreso facturado bruto.
- `subtotal_0`, `subtotal_12`, `iva`: composición tributaria.
- `saldo`: cuenta por cobrar pendiente.
- `estado`: `P` pendiente, `C` cobrado, `G` pagado, `A` anulado, `E` generado, `F` facturado.
- `anulado`: excluir del ingreso operativo cuando sea `true`.
- `cobros`: efectivo, cheque, tarjeta o transferencia aplicados.
- `documento`: número completo `establecimiento-puntoEmision-secuencial`.

Referencia: [consulta de documentos](https://contifico.github.io/registro/documento/).

### Gastos, compras y cuentas por pagar

Consultar documentos de proveedores:

```http
GET /registro/documento/?tipo_registro=PRO&tipo=FAC&fecha_inicial=01/11/2026&fecha_final=30/11/2026
```

Interpretación:

- `total`: compra o gasto registrado.
- `saldo`: cuenta por pagar pendiente.
- `persona_id`: proveedor.
- `fecha_vencimiento`: antigüedad y vencimiento de deuda.
- `detalles`: productos/servicios y bases tributarias.

Para antigüedad de cartera, calcular días entre `fecha_vencimiento` y la fecha de corte y agrupar: vigente, 1–30, 31–60, 61–90 y más de 90 días.

### Caja y bancos

```http
GET /banco/cuenta/
GET /banco/movimiento/?fecha_inicial=01/11/2026&fecha_final=30/11/2026
```

En movimientos bancarios, `tipo_registro=I` representa ingreso y `E` egreso. El detalle trae `monto`, `cuenta_id` y `centro_costo_id`. Referencias: [cuentas bancarias](https://contifico.github.io/banco/cuentas/) y [movimientos](https://contifico.github.io/banco/movimientos/).

### Activos, pasivos y resultados

La documentación pública no expone un endpoint directo de Balance General ni Estado de Resultados. Se puede consumir:

```http
GET /contabilidad/cuenta-contable/
GET /contabilidad/centro-costo/
GET /contabilidad/asiento/{ID}/
```

Para obtener activos, pasivos, patrimonio, ingresos y gastos se necesita reconstruir saldos desde el plan contable y asientos, o solicitar a Contífico un endpoint/reporte adicional habilitado para la cuenta. No conviene inferir un balance únicamente sumando facturas: faltarían asientos, depreciaciones, provisiones, impuestos y reclasificaciones.

## 3. Facturación electrónica

### Crear factura

```http
POST /documento/
```

Requisitos esenciales:

- `pos`: token del POS.
- `fecha_emision`.
- `tipo_documento: "FAC"`.
- `documento`: número `001-001-000000001`.
- `electronico: true`.
- `autorizacion: ""` para documentos electrónicos.
- Datos del cliente.
- Totales y detalles con un `producto_id` válido de Contífico.

El ejemplo público de Contífico todavía muestra IVA del 12 %. Antes de emitir una factura real se debe confirmar en la cuenta el porcentaje vigente y aceptado por el producto; la colección reproduce el ejemplo oficial y no constituye una parametrización tributaria para producción.

Contífico exige el número con patrón `NNN-NNN-NNNNNNNNN`; la aplicación integradora debe controlar el secuencial para evitar duplicados. Referencia: [documentos electrónicos](https://contifico.github.io/registro/documentoelectronico/).

### Enviar al SRI

```http
PUT /documento/{ID}/sri/
```

No lleva nuevamente el JSON de la factura. Contífico también documenta un proceso automático para enviar pendientes al SRI aproximadamente cada hora.

### Consultar autorización

```http
GET /documento/{ID}/estado/
```

Estados documentados: `No Firmado`, `Firmado`, `Enviado SRI`, `Autorizado`.

### Recuperar datos de la factura

```http
GET /documento/{ID}/
```

La respuesta documentada incluye:

- `id`: ID interno de Contífico.
- `documento`: número de factura.
- `autorizacion`: número/clave de autorización disponible.
- `url_ride`: enlace al PDF/RIDE.
- `url_xml`: enlace al XML.
- `firmado`, `electronico`, `estado`, `anulado`.
- Totales, cliente, detalles, cobros y saldo.

Importante: el `POST /documento/` devuelve el objeto creado y su `id`; debe guardarse ese ID para consultar SRI, PDF, XML y cobros.

### Cobros

```http
GET  /documento/{ID}/cobro/
POST /documento/{ID}/cobro/
```

Formas documentadas: `EF`, `CQ`, `TC`, `TRA`. Contífico advierte que el endpoint de cobro solo aplica a documentos creados mediante API. Referencia: [cobros](https://contifico.github.io/registro/cobros/).

## 4. Orden recomendado de implementación

1. Solicitar API key y token POS de pruebas.
2. Ejecutar en Postman únicamente los folders `Catálogos` y `Lectura financiera`.
3. Validar que los totales coincidan con un mes cerrado en Contífico.
4. Definir reglas contables para anulaciones, notas de crédito y documentos pendientes.
5. Probar facturación con un producto, cliente y secuencial exclusivos de pruebas.
6. Guardar `id`, `documento`, `autorizacion`, `url_ride`, `url_xml` y estado SRI.
7. No ejecutar `Crear factura electrónica` en producción hasta validar el secuencial con Contífico.

## 5. Colección Postman

Importar `Contifico_API.postman_collection.json` y completar:

- `api_key`
- `pos_token`
- `document_id`
- `product_id`
- `invoice_number`
- fechas y datos del cliente

Las solicitudes de escritura están separadas en el folder `Facturación — escritura` para evitar ejecutarlas accidentalmente.
