import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import * as XLSX from "xlsx";
import JSZip from "jszip";
import "../styles/VistaBackoffice.css";
import { colorDeValor } from "../utils/coloresBackoffice";
import { filtrarRegistrosBackoffice } from "../utils/filtrosBackoffice";
import { getSocketCompartido } from "../utils/socketCompartido";
import TableroRegularizaciones from "../components/regularizaciones/TableroRegularizaciones";
import WaInbox from "./WaInbox";
import ModuloInformeNetlife, { useAlertasInformeNetlife, ModalAlertaRegistro } from "./BackofficeInformeNetlife";

const API = import.meta.env.VITE_API_URL;

let campoDetalleSeleccionado = null;
const recordarCampoDetalle = (campo) => { campoDetalleSeleccionado = campo || null; };
const tomarCampoDetalle = () => {
  const campo = campoDetalleSeleccionado;
  campoDetalleSeleccionado = null;
  return campo;
};

// ── Documentos de respaldo de la venta ───────────────────────────────────────
// Son los CUATRO que carga el asesor en Nueva Venta (sección 8). Antes esta
// pantalla detectaba los documentos con `field.startsWith("foto_")`, y por eso
// "archivo_resumen" — que no empieza por "foto_" — se caía de la lista: en
// Backoffice solo aparecían 3 de los 4 documentos que sí existían en la venta.
// Con una lista explícita el criterio deja de depender del nombre del campo.
const CAMPOS_DOCUMENTO = [
  "foto_cedula_frontal",
  "foto_cedula_trasera",
  "foto_carnet",
  "foto_cartel",
  "archivo_resumen",
  "archivo_planilla",
  "archivo_nombramiento",
  "archivo_registro_mercantil",
  "archivo_ruc",
  // Adjuntos libres que carga Backoffice (Otro 1 – Otro 4).
  "archivo_otro1",
  "archivo_otro2",
  "archivo_otro3",
  "archivo_otro4",
];
const GRUPOS_DOCUMENTOS = [
  {
    titulo: "Identidad",
    campos: ["foto_cedula_frontal", "foto_cedula_trasera", "foto_carnet", "foto_cartel"],
  },
  {
    titulo: "Venta y legal",
    campos: ["archivo_resumen", "archivo_planilla", "archivo_nombramiento", "archivo_registro_mercantil", "archivo_ruc"],
  },
  {
    titulo: "Otros (Backoffice)",
    campos: ["archivo_otro1", "archivo_otro2", "archivo_otro3", "archivo_otro4"],
  },
];
const esCampoDocumento = (field) => CAMPOS_DOCUMENTO.includes(field);

const ESTATUS_NETLIFE = [
  "ACTIVO",
  "ASIGNADO",
  "PREFACTIBILIDAD",
  "VENTA PERDIDA/OTRO ASESOR",
  "EN VERIFICACIÓN",
  "INCORTE",
  "CANCELADO",
  "FISCALIZACIÓN",
  "CRUCE DE VENTA CON OTRO ASESOR",
  "FIN DE GESTIÓN",
  "RECHAZADO",
  "PRESERVICIO",
  "PREPLANIFICADO",
  "ANULADO",
  "DETENIDO",
  "DUPLICADO",
  "FACTIBLE",
  "SIN ESTADO",
  "ZONA PELIGROSA",
  "FUERA DE COBERTURA",
  "DESISTE DEL SERVICIO",
  "ELIMINADO",
  "REPLANIFICADO",
  "LIBERAR EDIFICIO",
  "PENDIENTE POR DEUDA",
  "NO INGRESADO",
  "CONADIS NO SE PAGA",
];

const MENSAJES_FECHA_POR_ESTATUS = {
  ACTIVO: "No se puede guardar el estado ACTIVO sin una Fecha de Activación.",
  ASIGNADO: "No se puede guardar el estado ASIGNADO sin una Fecha de Agenda.",
};

function validarFechaRequeridaPorEstatus(registro) {
  const estatus = String(registro?.netlife_estatus_real || "").trim().toUpperCase();
  if (estatus === "ACTIVO" && !String(registro?.fecha_activacion_netlife || "").trim()) return MENSAJES_FECHA_POR_ESTATUS.ACTIVO;
  if (estatus === "ASIGNADO" && !String(registro?.fecha_agenda || "").trim()) return MENSAJES_FECHA_POR_ESTATUS.ASIGNADO;
  return "";
}

function AvisoFechaEstatus({ mensaje, onCerrar }) {
  useEffect(() => {
    if (!mensaje) return undefined;
    const temporizador = window.setTimeout(onCerrar, 6500);
    return () => window.clearTimeout(temporizador);
  }, [mensaje, onCerrar]);
  if (!mensaje) return null;
  return (
    <div role="alert" aria-live="assertive" style={{ position: "fixed", top: 22, right: 22, zIndex: 10000, width: "min(430px, calc(100vw - 44px))", padding: "15px 16px", borderRadius: 14, background: "#fff7ed", border: "1px solid #fdba74", boxShadow: "0 18px 45px rgba(124,45,18,.22)", color: "#9a3412", display: "flex", alignItems: "flex-start", gap: 12 }}>
      <span aria-hidden="true" style={{ fontSize: 22, lineHeight: 1 }}>⚠️</span>
      <div style={{ flex: 1 }}><div style={{ fontSize: 12, fontWeight: 900, textTransform: "uppercase", letterSpacing: ".05em" }}>Falta una fecha obligatoria</div><div style={{ marginTop: 4, fontSize: 13, fontWeight: 700, lineHeight: 1.45 }}>{mensaje}</div></div>
      <button type="button" onClick={onCerrar} aria-label="Cerrar aviso" style={{ border: 0, background: "transparent", color: "#9a3412", fontSize: 20, lineHeight: 1, cursor: "pointer", padding: 0 }}>×</button>
    </div>
  );
}


const CAMPOS_FECHA = [
  "fecha_nacimiento", "fecha_regularizacion_atc",
  "fecha_recaudada", "fecha_activacion_netlife", "fecha_registro_sistema",
  "fecha_ingreso_telcos", "fecha_auditoria",
];

// Fuente única de columnas para todas las tablas y todas las exportaciones.
// Al agregar o quitar un campo aquí, Preservicios y los demás submódulos se
// mantienen sincronizados automáticamente con el archivo Excel.
const COLUMNAS_TABLA_REGISTROS_ANTERIOR = [
  // Prioridad: IDs, responsable y estado comercial del registro
  "id_bitrix",
  "fecha_registro_sistema",
  "distribuidor_autorizado",
  "codigo_asesor",
  "nombre_atc",
  "netlife_estatus_real",

  "supervisor",
  "origen_venta",
  "venta_nueva_o_reingreso",
  "turno",

  "plan_contratado_final",
  "plan_contratado",
  "velocidad_plan",
  "servicios_digitales",
  "tipo_contrato",

  "forma_pago",
  "banco",
  "tipo_cuenta",
  "detalle_bancario_ahorros",
  "valor_pago",

  "ciclo_facturacion",
  "costo_instalacion",
  "descuento_instalacion",
  "beneficios_adicionales",

  // Cliente y ubicación
  "nombre_cliente_completo",
  "representante_legal",
  "numero_identificacion",
  "tipo_documento",
  "tipo_cliente",
  "genero_cliente",
  "estado_civil",
  "fecha_nacimiento",
  "email_cliente",
  "telf_celular_pin",
  "telf_celular_2",
  "telf_fijo",
  "aplica_descuento_3ra_edad",
  "provincia",
  "ciudad",
  "parroquia_barrio",
  "direccion_calles",
  "direccion_manzana_villa",
  "referencia_ubicacion",
  "coordenadas_gps",
  "tipo_vivienda",
  "regimen_vivienda",

  // Operación / auditoría
  "clausulas",
  "lider_comercial",
  "netlife_login",
  "fecha_ingreso_telcos",
  "fecha_activacion_netlife",
  "novedades_atc",
  "errores_telcos",
  "estado_welcome",
  "fecha_agenda",
  "franja_horaria_agendamiento",
  "estatus_regularizacion",
  "detalle_regularizacion",
  "gestion_atc",
  "auditoria_documentos",
  "auditado_por",
  "fecha_hora_regularizacion",
  "fecha_auditoria",
  "hora_auditoria",
  "fecha_regularizacion_atc",
  "inconsistencia_documental",
  "observacion_auditoria",
  "observacion_venta_original",

  // Documentos
  "links_documentos",
  ...CAMPOS_DOCUMENTO,
];

const COLUMNAS_TABLA_REGISTROS = [
  "id_bitrix",
  "fecha_registro_sistema",
  "distribuidor_autorizado",
  "numero_identificacion",
  "nombre_cliente_completo",
  "aplica_descuento_3ra_edad",
  "netlife_estatus_real",
  "netlife_login",
  "novedades_atc",
  "fecha_ingreso_telcos",
  "fecha_agenda",
  "franja_horaria_agendamiento",
  "fecha_activacion_netlife",
  "plan_contratado",
  "plan_contratado_final",
  "velocidad_plan",
  "servicios_digitales",
  "tipo_contrato",
  "forma_pago",
  "telefonos",
  "email_cliente",
  "coordenadas_gps",
  "referencia_ubicacion",
  "direccion_calles",
  "direccion_manzana_villa",
  "observacion_venta_original",
  "codigo_asesor",
  "nombre_asesor_comercial",
  "supervisor",
  "documentos",
];

const ETIQUETAS_TABLA_REGISTROS = {
  id_bitrix: "ID BITRIX",
  fecha_registro_sistema: "FECHA REGISTRO",
  distribuidor_autorizado: "DISTRIBUIDOR",
  numero_identificacion: "CEDULA / RUC / PASAPORTE",
  nombre_cliente_completo: "NOMBRE CLIENTE",
  aplica_descuento_3ra_edad: "3ERA EDAD",
  netlife_estatus_real: "ESTATUS NETLIFE",
  netlife_login: "LOGIN NETLIFE",
  novedades_atc: "NOVEDADES",
  fecha_ingreso_telcos: "FECHA DE INGRESO TELCOS",
  fecha_agenda: "FECHA DE AGENDAMIENTO",
  franja_horaria_agendamiento: "FRANJA HORARIA DE AGENDAMIENTO",
  fecha_activacion_netlife: "FECHA DE ACTIVACION",
  plan_contratado: "SEGMENTO",
  plan_contratado_final: "PLAN",
  velocidad_plan: "MEGAS",
  servicios_digitales: "EMPAQUETADO",
  tipo_contrato: "SERVICIO ADICIONAL",
  forma_pago: "FORMA DE PAGO",
  telefonos: "TELEFONOS",
  email_cliente: "CORREO",
  coordenadas_gps: "COORDENADAS GPS",
  referencia_ubicacion: "REFERENCIA",
  direccion_calles: "CALLES",
  direccion_manzana_villa: "MANZANA",
  observacion_venta_original: "OBSERVACION DE LA VENTA",
  codigo_asesor: "CODIGO ASESOR",
  nombre_asesor_comercial: "NOMBRE ASESOR",
  supervisor: "SUPERVISOR",
  documentos: "DOCUMENTOS",
};

// Se conserva temporalmente como referencia del formato amplio anterior.
void COLUMNAS_TABLA_REGISTROS_ANTERIOR;

const COLUMNAS_VALIDACION_ESTADO = [
  "id_bitrix", "fecha_registro_sistema", "id_asesor_comercial",
  "netlife_estatus_real", "nombre_cliente_completo", "aplica_descuento_3ra_edad",
  "numero_identificacion", "plan_contratado_final", "plan_contratado", "velocidad_plan", "servicios_digitales", "tipo_contrato",
  "netlife_login", "novedades_atc", "fecha_ingreso_telcos", "fecha_agenda", "franja_horaria_agendamiento",
  "fecha_activacion_netlife", "observacion_venta_original", "forma_pago", "supervisor",
];

const COLUMNAS_VALIDACION_REGULARIZACION = [
  "id_bitrix", "id_asesor_comercial", "fecha_registro_sistema", "numero_identificacion",
  "aplica_descuento_3ra_edad", "nombre_cliente_completo", "plan_contratado_final",
  "servicios_digitales", "tipo_contrato", "forma_pago", "estatus_regularizacion", "gestion_atc",
  "auditoria_documentos",
  // La antigua columna NOVEDADES se reemplazó por DETALLE REG.
  "detalle_regularizacion", "fecha_regularizacion_atc", "auditado_por", "netlife_estatus_real",
  "netlife_login", "supervisor", "documentos",
];

// Cabeceras propias de la tabla de Validación / Regularización.
const ETIQUETAS_TABLA_REGULARIZACION = {
  id_bitrix: "ID BITRIX",
  id_asesor_comercial: "CÓDIGO / NOMBRE ASESOR",
  fecha_registro_sistema: "FECHA INGRESO",
  numero_identificacion: "CI / RUC / PASAPORTE",
  aplica_descuento_3ra_edad: "3RA EDAD SI / NO",
  nombre_cliente_completo: "NOMBRES APELLIDOS",
  plan_contratado_final: "PLAN CONTRATAR FINAL",
  servicios_digitales: "EMPAQUETADOS",
  tipo_contrato: "SERVICIOS ADICIONALES",
  forma_pago: "FORMA DE PAGO",
  estatus_regularizacion: "ESTATUS DE VENTA",
  auditoria_documentos: "AUDITORÍA DOC.",
  detalle_regularizacion: "NOVEDAD ATC / OBSERVACIÓN DE REGULARIZACIÓN",
  fecha_regularizacion_atc: "FECHA QUE PIDE REGULARIZAR",
  auditado_por: "AUDITADO POR",
  netlife_estatus_real: "ESTATUS NETLIFE",
  netlife_login: "LOGIN",
  supervisor: "SUPERVISOR",
  documentos: "ADJUNTOS VISIBLES",
};

// Excel de Validación / Regularización (mismo orden que el formato de reporte).
const COLUMNAS_EXPORTACION_REGULARIZACION = [
  "id_bitrix", "fecha_registro_sistema", "id_asesor_comercial", "supervisor",
  "netlife_login", "netlife_estatus_real", "fecha_activacion_netlife",
  "estatus_regularizacion", "auditoria_documentos", "detalle_regularizacion",
];
const ETIQUETAS_EXPORTACION_REGULARIZACION = {
  id_bitrix: "ID BITRIX",
  fecha_registro_sistema: "FECHA REGISTRO",
  id_asesor_comercial: "CÓDIGO Y NOMBRE DEL ASESOR",
  supervisor: "SUPERVISOR",
  netlife_login: "LOGIN NETLIFE",
  netlife_estatus_real: "ESTATUS NETLIFE",
  fecha_activacion_netlife: "FECHA DE ACTIVACIÓN",
  estatus_regularizacion: "ESTATUS REG.",
  gestion_atc: "GESTIÓN ATC",
  auditoria_documentos: "AUDITORÍA DOC.",
  detalle_regularizacion: "DETALLE REG",
};

const COLUMNAS_MESA_TRABAJO = [
  "id_bitrix", "fecha_registro_sistema", "id_asesor_comercial",
  "netlife_estatus_real", "nombre_cliente_completo", "aplica_descuento_3ra_edad",
  "numero_identificacion", "plan_contratado_final", "plan_contratado", "velocidad_plan", "servicios_digitales", "tipo_contrato",
  "netlife_login", "novedades_atc", "fecha_ingreso_telcos", "fecha_agenda", "franja_horaria_agendamiento",
  "fecha_activacion_netlife", "observacion_venta_original", "forma_pago", "supervisor",
];

// Formato solicitado para la descarga de Mesa de trabajo. Es independiente
// de las columnas visibles para que la tabla conserve todo su detalle.
const COLUMNAS_EXPORTACION_MESA_TRABAJO = [
  "id_bitrix",
  "fecha_registro_sistema",
  "id_asesor_comercial",
  "supervisor",
  "netlife_estatus_real",
  "netlife_login",
  "novedades_atc",
];
const ETIQUETAS_EXPORTACION_MESA_TRABAJO = {
  id_bitrix: "ID BITRIX",
  fecha_registro_sistema: "FECHA DE REGISTRO",
  id_asesor_comercial: "CODIGO ASESOR",
  supervisor: "SUPERVISOR",
  netlife_estatus_real: "ESTATUS NETLIFE",
  netlife_login: "LOGIN NETLIFE",
  novedades_atc: "NOVEDADES",
};

const COLUMNAS_TABLAS_BACKOFFICE = COLUMNAS_TABLA_REGISTROS;

const COLUMNAS_EXPORTACION_BACKOFFICE = COLUMNAS_TABLAS_BACKOFFICE;

// Datos personales y documentos que nunca deben salir en archivos descargables.
// Este filtro se aplica dentro del exportador y protege todos los submódulos,
// incluso si una pantalla intenta enviar una lista de columnas distinta.
const CAMPOS_CLIENTE_NO_EXPORTABLES = new Set([
  "nombre_cliente_completo", "representante_legal", "tipo_documento",
  "numero_identificacion", "tipo_cliente", "genero_cliente", "estado_civil",
  "fecha_nacimiento", "email_cliente", "telf_celular_pin", "telf_celular_2",
  "telf_fijo", "provincia", "ciudad", "parroquia_barrio", "direccion_calles",
  "direccion_manzana_villa", "referencia_ubicacion", "coordenadas_gps",
  "tipo_vivienda", "regimen_vivienda", "banco", "tipo_cuenta",
  "detalle_bancario_ahorros", "valor_pago", "links_documentos", "resumen_venta",
  ...CAMPOS_DOCUMENTO,
]);

const OPCIONES_ESTATUS_REGULARIZACION = [
  { valor: "REGULARIZADO", etiqueta: "Regularizado" },
  { valor: "POR REGULARIZAR", etiqueta: "Por regularizar" },
  { valor: "NO REQUIERE REGULARIZAR", etiqueta: "No requiere regularizar" },
  { valor: "GESTION ATC", etiqueta: "Gestión ATC" },
];
function calcularFranjaAgendamiento(fechaHora) {
  const match = String(fechaHora || "").match(/T(\d{2}):(\d{2})/);
  if (!match) return "";
  const horaFin = String((Number(match[1]) + 2) % 24).padStart(2, "0");
  return `${match[1]}:${match[2]} - ${horaFin}:${match[2]}`;
}
const CAMPOS_AUDITORIA_SOLO_LECTURA = new Set(["fecha_registro_sistema", "id_asesor_comercial", "fecha_hora_regularizacion", "fecha_auditoria", "hora_auditoria", "plan_contratado", "velocidad_plan"]);

const OPCIONES_FORMA_PAGO = ["EFECTIVO", "TARJETA DE CRÉDITO", "CUENTA CORRIENTE", "CUENTA AHORROS"];
const OPCIONES_BANCO = [
  "BANCO PICHINCHA", "BANCO GUAYAQUIL", "BANCO PACÍFICO", "BANCO DE LOJA",
  "BANCO INTERNACIONAL", "BANCO DEL AUSTRO", "BANCO PRODUBANCO", "BANCO BOLÍVAR",
  "BANCO RUMINAHUI", "BANCO MI PUEBLO", "BANCO DE CREDITO", "PRODUCE",
  "PROTO BANCO INTERNACIONAL", "BANCO AMÉRICA", "COOP. ANDALUCÍA", "COOP. JEP",
  "COOP. CREATIVA", "COOP. CHONE", "COOP. 9 DE OCTUBRE", "COOP. SAN FRANCISCO",
  "COOP. TULCÁN", "COOP. MANABÍ", "COOP. SOLIDARIA",
  "COOP. DE AHORRO Y CRÉDITO ANDALUCÍA", "COOP. DE AHORRO Y CRÉDITO JEP",
];
// Catálogo unificado para el detalle de Backoffice (general, Auditoría y
// Welcome) y para la edición en tabla. Conserva los valores históricos y suma
// las denominaciones utilizadas por Netlife.
const OPCIONES_TARJETA = [
  "VISA", "MASTERCARD", "DINERS CLUB", "AMERICAN EXPRESS", "DISCOVER", "VISTA TITANIUM",
  "TARJETA MASTERCARD",
  "TARJETA AMERICAN",
  "TARJETA DINERS",
  "TARJETA VISA",
  "TARJETA DISCOVER",
  "TARJETA CUOTAFACIL / ALIAS SOLIDARIO",
  "TARJETA MASTERCARD TITANIUM",
  "TARJETA UNION PAY - BANKARD",
];
const OPCIONES_CUENTA_BANCARIA = [
  "CUENTA CORRIENTE", "CUENTA AHORROS",
  "CORRIENTE", "AHORRO",
];
const OPCIONES_TIPO_CUENTA = [...OPCIONES_TARJETA, ...OPCIONES_CUENTA_BANCARIA];
const OPCIONES_CICLO_FACTURACION = [
  "CICLO (I) DEL 1 AL 30 - 31 DE CADA MES",
  "CICLO (II) DEL 8 AL 7 DE CADA MES",
  "CICLO (III) DEL 15 AL 14 DE CADA MES",
];
const OPCIONES_AUDITOR = ["KELLY", "CRISTIAN", "MARCOS", "ANDRES", "LILY"];
const OPCIONES_CLAUSULAS = ["FIRMO BIOMETRICO", "FALTA BIOMETRICO"];
const OPCIONES_LIDER_COMERCIAL = ["DANIELA", "ANGÉLICA"];
const LIDER_POR_SUPERVISOR = {
  "ANDRÉS RODRÍGUEZ": "DANIELA",
  "JAVIER NAVARRETE": "DANIELA",
  "ADRIANA SALVATORE": "DANIELA",
  "JONATHAN ZIMBAÑA": "DANIELA",
  "SANTIAGO PINTADO": "DANIELA",
  "MARCELO PIJAL": "DANIELA",
  "ALEXANDRA PACHECO": "ANGÉLICA",
  DARIANA: "ANGÉLICA",
};
const SUPERVISORES_POR_EMPRESA = {
  NOVONET: [
    "ANDRÉS RODRÍGUEZ",
    "JAVIER NAVARRETE",
    "ADRIANA SALVATORE",
    "JONATHAN ZIMBAÑA",
    "SANTIAGO PINTADO",
    "MARCELO PIJAL",
  ],
  VELSA: ["ALEXANDRA PACHECO", "DARIANA"],
  SEMILLERO: ["ADRIANA SALVATORE"],
};
const OPCIONES_AUDITORIA_DOCUMENTOS = [
  "RESUMEN DE VENTA",
  "FOTO CARTEL",
  "DOCUMENTO DE IDENTIDAD",
  "PLANILLA SERVICIO BASICO",
  "RUC",
  "NOMBRAMIENTO",
  "REGISTRO MERCANTIL",
  "PODER INCORRECTO",
  "DOCUMENTOS CORRECTOS",
];

function resultadoBienvenida(json, mensajeBase) {
  const whatsapp = json?.whatsapp_bienvenida;
  if (!whatsapp) return { type: "success", msg: mensajeBase };

  const exitos = [];
  const advertencias = [];

  if (whatsapp?.encolado) {
    exitos.push("WhatsApp de bienvenida en cola por NOTI_BACK");
  } else if (whatsapp?.encolado === false) {
    const motivos = {
      cliente_sin_telefono_valido: "el cliente no tiene un teléfono válido para WhatsApp",
      linea_envio_noti_back_no_encontrada: "no se encontró la línea NOTI_BACK",
      // Compatibilidad con respuestas pendientes de una versión anterior.
      linea_noti_back_no_encontrada: "no se encontró la línea NOTI_BACK",
      error_al_encolar: "no se pudo registrar el WhatsApp de bienvenida",
    };
    advertencias.push(motivos[whatsapp.motivo] || "el WhatsApp no pudo encolarse");
  }

  const detalles = [...exitos, ...advertencias].join("; ");
  return {
    type: advertencias.length ? "error" : "success",
    msg: `${mensajeBase}. ${detalles}.`,
  };
}

/**
 * Exporta un arreglo de registros a un archivo CSV compatible directamente con Excel.
 * @param {Array} data - Lista de objetos/registros a exportar.
 * @param {string} nombreArchivo - Nombre del archivo resultante.
 */
/**
 * Exporta un listado de registros a un libro nativo de Excel (.xlsx) con
 * cabeceras descriptivas, auto-ajuste de anchos de columna y formato limpio.
 */
async function exportarAExcel(data, nombreArchivo = "Reporte", columnas = COLUMNAS_EXPORTACION_BACKOFFICE, etiquetas = {}) {
  if (!data || !data.length) {
    alert("No hay registros disponibles para exportar con los filtros actuales.");
    return;
  }

  // Excel permite máximo 32.767 caracteres por celda.
  // Dejamos un pequeño margen de seguridad.
  const MAX_CARACTERES_EXCEL = 32000;

  /**
   * Limpia cualquier valor antes de mandarlo a Excel.
   */
  const limpiarValorExcel = (valor, columna) => {
    if (valor === null || valor === undefined) return "";

    // Fechas
    if (columna === "fecha_registro_sistema") {
      return formatearFechaHoraEC(valor);
    }
    if (CAMPOS_FECHA.includes(columna)) {
      return String(valor).slice(0, 10);
    }

    let texto;

    // Evita que objetos terminen como [object Object]
    try {
      if (typeof valor === "object") {
        texto = JSON.stringify(valor);
      } else {
        texto = String(valor);
      }
    } catch {
      texto = String(valor);
    }

    /*
     * DOCUMENTOS / IMÁGENES
     *
     * Los documentos deberían contener solamente una ruta o URL.
     * Si por datos antiguos existe un base64 gigantesco, NO lo
     * mandamos completo al Excel.
     */
    if (CAMPOS_DOCUMENTO.includes(columna)) {
      if (
        texto.startsWith("data:image/") ||
        texto.startsWith("data:application/") ||
        texto.length > MAX_CARACTERES_EXCEL
      ) {
        return "[DOCUMENTO ADJUNTO - CONTENIDO OMITIDO]";
      }

      return texto;
    }

    /*
     * Protección general.
     *
     * Ninguna celda puede superar el límite permitido por Excel.
     */
    if (texto.length > MAX_CARACTERES_EXCEL) {
      return `${texto.slice(0, MAX_CARACTERES_EXCEL)}\n[CONTENIDO RECORTADO PARA EXCEL]`;
    }

    return texto;
  };

  const columnasOrdenadas = columnas.filter((col) =>
    !CAMPOS_CLIENTE_NO_EXPORTABLES.has(col) &&
    data.some((row) => Object.prototype.hasOwnProperty.call(row || {}, col))
  );
  if (!columnasOrdenadas.length) {
    alert("No hay campos exportables después de aplicar la protección de datos personales.");
    return;
  }

  // Preparar los registros.
  const filasFormateadas = data.map((row) => {
    const objetoFila = {};

    columnasOrdenadas.forEach((col) => {
      const cabecera =
        etiquetas[col] || FIELD_LABELS[col] ||
        col.replace(/_/g, " ").toUpperCase();

      objetoFila[cabecera] = limpiarValorExcel(
        col === "id_asesor_comercial"
          ? [row?.id_asesor_comercial, row?.nombre_asesor_comercial].filter(Boolean).join(" · ")
          : row?.[col],
        col
      );
    });

    return objetoFila;
  });

  // Crear hoja.
  const worksheet =
    XLSX.utils.json_to_sheet(filasFormateadas);

  /*
   * Anchos de columnas.
   *
   * Se calculan sobre filasFormateadas porque ahí las claves
   * ya son los nombres descriptivos de las cabeceras.
   */
  const encabezados = Object.keys(
    filasFormateadas[0] || {}
  );

  worksheet["!cols"] = encabezados.map((key) => {
    const longitudCabecera = key.length;

    const longitudMaximaDatos = filasFormateadas.reduce(
      (max, row) => {
        const valor = row[key] ?? "";

        const primeraLinea =
          String(valor).split("\n")[0];

        return Math.max(
          max,
          Math.min(primeraLinea.length, 33)
        );
      },
      0
    );

    return {
      wch: Math.max(
        12,
        Math.min(
          35,
          Math.max(
            longitudCabecera + 2,
            longitudMaximaDatos + 2
          )
        )
      ),
    };
  });

  // Filtro en las cabeceras y una altura cómoda para textos de varias líneas.
  worksheet["!autofilter"] = { ref: worksheet["!ref"] };
  worksheet["!rows"] = [
    { hpx: 28 },
    ...filasFormateadas.map((row) => {
      const lineas = Math.max(
        1,
        ...encabezados.map((key) => String(row[key] ?? "").split("\n").length)
      );
      return { hpt: Math.min(60, 18 * lineas) };
    }),
  ];

  // Identificadores como texto explícito: conserva ceros a la izquierda y
  // evita que Excel los convierta a notación científica.
  const columnasTexto = new Set(["numero_identificacion", "id_bitrix", "codigo_asesor"]);
  columnasOrdenadas.forEach((columna, indice) => {
    if (!columnasTexto.has(columna)) return;
    for (let fila = 2; fila <= filasFormateadas.length + 1; fila += 1) {
      const celda = worksheet[XLSX.utils.encode_cell({ r: fila - 1, c: indice })];
      if (celda) { celda.t = "s"; celda.z = "@"; celda.v = String(celda.v ?? ""); }
    }
  });

  // Crear libro.
  const workbook = XLSX.utils.book_new();

  XLSX.utils.book_append_sheet(
    workbook,
    worksheet,
    "Registros"
  );

  // Nombre seguro del archivo.
  const fechaHoy = new Date()
    .toISOString()
    .slice(0, 10);

  const nombreSeguro = String(nombreArchivo)
    .replace(/[\\/:*?"<>|]/g, "_")
    .trim();

  try {
    const contenido = XLSX.write(workbook, {
      bookType: "xlsx",
      type: "array",
    });

    // SheetJS Community no escribe estilos. Como JSZip ya forma parte del
    // proyecto, incorporamos al XLSX dos estilos simples: cabecera y cuerpo.
    const zip = await JSZip.loadAsync(contenido);
    const rutaHoja = "xl/worksheets/sheet1.xml";
    const hojaXml = await zip.file(rutaHoja)?.async("string");

    if (hojaXml) {
      const hojaConEstilos = hojaXml.replace(
        /<c\b([^>]*\br="([A-Z]+)(\d+)"[^>]*)>/g,
        (celda, atributos, _columna, fila) => {
          const sinEstilo = atributos.replace(/\s+s="[^"]*"/g, "");
          return `<c${sinEstilo} s="${fila === "1" ? 1 : 2}">`;
        }
      );
      zip.file(rutaHoja, hojaConEstilos);

      zip.file("xl/styles.xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <fonts count="2"><font><sz val="11"/><name val="Calibri"/><family val="2"/></font><font><b/><color rgb="FF1F2937"/><sz val="11"/><name val="Calibri"/><family val="2"/></font></fonts>
  <fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFF2F4F7"/><bgColor indexed="64"/></patternFill></fill></fills>
  <borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border><left style="thin"><color rgb="FFD1D5DB"/></left><right style="thin"><color rgb="FFD1D5DB"/></right><top style="thin"><color rgb="FFD1D5DB"/></top><bottom style="thin"><color rgb="FFD1D5DB"/></bottom><diagonal/></border></borders>
  <cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
  <cellXfs count="3"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf><xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf></cellXfs>
  <cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`);
    }

    const archivo = await zip.generateAsync({
      type: "blob",
      mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    });
    const url = URL.createObjectURL(archivo);
    const enlace = document.createElement("a");
    enlace.href = url;
    enlace.download = `${nombreSeguro}_${fechaHoy}.xlsx`;
    document.body.appendChild(enlace);
    enlace.click();
    enlace.remove();
    URL.revokeObjectURL(url);
  } catch (error) {
    console.error(
      "[EXCEL] Error exportando archivo:",
      error
    );

    alert(
      `No se pudo generar el archivo Excel.\n\n${error.message || "Error desconocido"}`
    );
  }
}

function BotonDescargaExcel({
  onClick,
  color = "#059669",
  fondo = "#ecfdf5",
  borde = "#a7f3d0",
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      title="Descargar datos actuales en Excel"
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: 6,
        padding: "9px 14px",
        borderRadius: 10,
        border: `1px solid ${borde}`,
        background: fondo,
        color,
        fontWeight: 700,
        fontSize: 12.5,
        cursor: "pointer",
        transition: "all .15s",
        whiteSpace: "nowrap",
      }}
    >
      <span>📥</span>
      Descargar Excel
    </button>
  );
}

/**
 * Reporte Excel de Validación / Regularización:
 *  1) Registros CON fecha_regularizacion_atc, contados por esa fecha.
 *  2) Registros SIN fecha_regularizacion_atc (faltan por auditar),
 *     contados por día de creación (fecha_registro_sistema).
 */
function exportarReporteFechaRegularizacion(rows, nombreArchivo = "Reporte_Fecha_Regularizacion") {
  if (!rows?.length) {
    alert("No hay registros disponibles para exportar con los filtros actuales.");
    return;
  }
  const conFecha = {};
  const pendientes = {};
  rows.forEach((row) => {
    const fReg = fechaCalendarioEC(row.fecha_regularizacion_atc);
    if (fReg) {
      conFecha[fReg] = (conFecha[fReg] || 0) + 1;
    } else {
      const fCre = fechaCalendarioEC(row.fecha_registro_sistema) || "SIN FECHA";
      pendientes[fCre] = (pendientes[fCre] || 0) + 1;
    }
  });
  const ordenar = (obj) => Object.entries(obj).sort(([a], [b]) => a.localeCompare(b));
  const filasCon = ordenar(conFecha);
  const filasPend = ordenar(pendientes);
  const totalCon = filasCon.reduce((acc, [, n]) => acc + n, 0);
  const totalPend = filasPend.reduce((acc, [, n]) => acc + n, 0);

  const aoa = [
    ["REGISTROS CON FECHA REGULARIZACIÓN ATC"],
    ["FECHA REGULARIZACIÓN ATC", "CANTIDAD"],
    ...filasCon,
    ["TOTAL", totalCon],
    [],
    [],
    ["FALTAN POR AUDITAR (SIN FECHA REGULARIZACIÓN ATC) POR DÍA DE CREACIÓN"],
    ["FECHA DE CREACIÓN", "CANTIDAD"],
    ...filasPend,
    ["TOTAL", totalPend],
    [],
    ["TOTAL GENERAL", totalCon + totalPend],
  ];

  try {
    const ws = XLSX.utils.aoa_to_sheet(aoa);
    ws["!cols"] = [{ wch: 70 }, { wch: 12 }];
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Fecha Regularizacion");
    const fechaHoy = fmtFechaEC.format(new Date());
    XLSX.writeFile(wb, `${nombreArchivo.replace(/[^\w-]+/g, "_")}_${fechaHoy}.xlsx`);
  } catch (error) {
    console.error("[REPORTE-FECHA-REGULARIZACION]", error);
    alert(`No se pudo generar el archivo Excel.\n\n${error.message || "Error desconocido"}`);
  }
}

function CargandoBackoffice({ filas = 4 }) {
  return (
    <div aria-label="Cargando registros" aria-busy="true" style={{ display: "grid", gap: 9 }}>
      {Array.from({ length: filas }, (_, i) => (
        <div key={i} className="bo-skeleton" />
      ))}
    </div>
  );
}

// ── Carga de un documento protegido ──────────────────────────────────────────
// En la base de datos el documento se guarda como una RUTA interna
// ("/api/envios-ventas/archivo/<carpeta>/<archivo>"), no como una imagen. Esa
// ruta exige cabecera Authorization, y una etiqueta <img src="..."> NO envía el
// token — por eso las fotos aquí salían rotas: el navegador pedía la imagen sin
// credenciales y recibía un 401.
//
// La forma correcta es traerla con fetch() + token, convertirla en blob y usar
// una object URL. El blob se libera al desmontar para no fugar memoria.
function useDocumentoProtegido(ruta) {
  const [estado, setEstado] = useState({ cargando: false, url: null, error: null, esPdf: false });

  useEffect(() => {
    if (!ruta) {
      setEstado({ cargando: false, url: null, error: null, esPdf: false });
      return;
    }
    // Valores que ya son directamente mostrables (recién subido en esta sesión,
    // o registros antiguos que guardaron una URL absoluta).
    if (/^(data:|blob:|https?:)/i.test(ruta)) {
      setEstado({ cargando: false, url: ruta, error: null, esPdf: /pdf/i.test(ruta.slice(0, 60)) });
      return;
    }

    let cancelado = false;
    let objectUrl = null;
    setEstado({ cargando: true, url: null, error: null, esPdf: false });

    (async () => {
      try {
        const token = localStorage.getItem("token");
        const r = await fetch(`${API}${ruta}`, { headers: { Authorization: `Bearer ${token}` } });
        if (!r.ok) {
          const detalle = await r.json().catch(() => ({}));
          throw new Error(
            r.status === 404 ? "El documento ya no está en el servidor de archivos."
              : r.status === 503 ? "El servidor de documentos no está disponible ahora mismo."
                : detalle.error || `No se pudo cargar el documento (HTTP ${r.status}).`
          );
        }
        const blob = await r.blob();
        if (cancelado) return;
        objectUrl = URL.createObjectURL(blob);
        setEstado({ cargando: false, url: objectUrl, error: null, esPdf: blob.type === "application/pdf" });
      } catch (e) {
        if (!cancelado) setEstado({ cargando: false, url: null, error: e.message, esPdf: false });
      }
    })();

    return () => {
      cancelado = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [ruta]);

  return estado;
}

// ── Visor a pantalla completa ────────────────────────────────────────────────
// La miniatura usaba objectFit:"cover" dentro de un marco 16/9: recortaba la
// foto por los lados, que en una cédula es justo donde está el número. Ahora la
// miniatura usa "contain" (se ve entera) y al hacer clic se abre esto, que
// permite acercar, rotar y descargar.
function VisorDocumento({ url, titulo, esPdf, onCerrar, onDescargar }) {
  const [zoom, setZoom] = useState(1);
  const [giro, setGiro] = useState(0);

  useEffect(() => {
    const onTecla = (e) => {
      if (e.key === "Escape") onCerrar();
      if (e.key === "+" || e.key === "=") setZoom((z) => Math.min(z + 0.25, 6));
      if (e.key === "-") setZoom((z) => Math.max(z - 0.25, 0.25));
      if (e.key.toLowerCase() === "r") setGiro((g) => (g + 90) % 360);
    };
    window.addEventListener("keydown", onTecla);
    // Bloquea el scroll del fondo mientras el visor está abierto.
    const overflowPrevio = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onTecla);
      document.body.style.overflow = overflowPrevio;
    };
  }, [onCerrar]);

  const btn = {
    background: "rgba(255,255,255,.12)", border: "1px solid rgba(255,255,255,.25)",
    color: "#fff", borderRadius: 8, padding: "7px 12px", fontSize: 13,
    fontWeight: 700, cursor: "pointer", lineHeight: 1,
  };

  return (
    <div
      onClick={onCerrar}
      style={{
        position: "fixed", inset: 0, zIndex: 4000, background: "rgba(2,6,23,.94)",
        display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center",
      }}
    >
      {/* Barra de herramientas */}
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          position: "absolute", top: 0, left: 0, right: 0, padding: "12px 16px",
          display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap",
          background: "linear-gradient(rgba(2,6,23,.85), transparent)",
        }}
      >
        <span style={{ color: "#fff", fontWeight: 800, fontSize: 13, marginRight: "auto" }}>{titulo}</span>

        {!esPdf && (
          <>
            <button style={btn} onClick={() => setZoom((z) => Math.max(z - 0.25, 0.25))} title="Alejar (tecla -)">－</button>
            <span style={{ color: "#cbd5e1", fontSize: 12, minWidth: 46, textAlign: "center" }}>
              {Math.round(zoom * 100)}%
            </span>
            <button style={btn} onClick={() => setZoom((z) => Math.min(z + 0.25, 6))} title="Acercar (tecla +)">＋</button>
            <button style={btn} onClick={() => { setZoom(1); setGiro(0); }} title="Restablecer">Ajustar</button>
            <button style={btn} onClick={() => setGiro((g) => (g + 90) % 360)} title="Rotar (tecla R)">⟳ Rotar</button>
          </>
        )}

        <button type="button" style={btn} onClick={(e) => { e.stopPropagation(); onDescargar?.(); }}>
          ⭳ Descargar
        </button>
        <a href={url} target="_blank" rel="noopener noreferrer" style={{ ...btn, textDecoration: "none" }} onClick={(e) => e.stopPropagation()}>
          ⧉ Nueva pestaña
        </a>
        <button style={{ ...btn, background: "rgba(239,68,68,.85)", borderColor: "transparent" }} onClick={onCerrar}>
          ✕ Cerrar
        </button>
      </div>

      {/* Contenido */}
      <div
        onClick={(e) => e.stopPropagation()}
        style={{ maxWidth: "94vw", maxHeight: "82vh", overflow: "auto", marginTop: 40 }}
      >
        {esPdf ? (
          <iframe
            title={titulo}
            src={url}
            style={{ width: "88vw", height: "80vh", border: "none", borderRadius: 10, background: "#fff" }}
          />
        ) : (
          <img
            src={url}
            alt={titulo}
            style={{
              display: "block",
              maxWidth: zoom === 1 ? "94vw" : "none",
              maxHeight: zoom === 1 ? "80vh" : "none",
              transform: `scale(${zoom}) rotate(${giro}deg)`,
              transformOrigin: "center center",
              transition: "transform .15s ease-out",
              // "contain" real: nunca recorta la imagen.
              objectFit: "contain",
            }}
          />
        )}
      </div>

      <div style={{ position: "absolute", bottom: 14, color: "#94a3b8", fontSize: 11 }}>
        Esc para cerrar · + / − para acercar · R para rotar
      </div>
    </div>
  );
}

// ── Campo de documento dentro del detalle ────────────────────────────────────
const EXTENSIONES_MULTIMEDIA = "mp3|mp4|aac|m4a|ogg|opus|wav|webm|amr";
const MIME_MULTIMEDIA = new Set([
  "audio/mpeg", "audio/aac", "audio/mp4", "audio/ogg", "audio/opus",
  "audio/wav", "audio/x-wav", "audio/webm", "audio/amr", "video/mp4", "video/webm",
]);

function CampoDocumento({ registroId, field, etiqueta, valor, numeroIdentificacion, onCambio, onAlert, onHistorialActualizado, editable = true, mensajeExito }) {
  const { cargando, url, error, esPdf } = useDocumentoProtegido(valor);
  const extensionMultimedia = String(valor || '').match(new RegExp(`\\.(${EXTENSIONES_MULTIMEDIA})(?:$|[?#])`, "i"))?.[1]?.toLowerCase() || '';
  const esMultimedia = Boolean(extensionMultimedia);
  const [abierto, setAbierto] = useState(false);
  const [subiendo, setSubiendo] = useState(false);
  const [eliminando, setEliminando] = useState(false);
  const [descargando, setDescargando] = useState(false);
  const inputRef = useRef(null);

  const MAX_MB_DOCUMENTO = 15;
  const MAX_MB_MULTIMEDIA = 50;

  const subir = async (file) => {
    if (!editable || !file) return;
    const esArchivoMultimedia = MIME_MULTIMEDIA.has(file.type) || new RegExp(`\\.(${EXTENSIONES_MULTIMEDIA})$`, "i").test(file.name);
    const maxMb = esArchivoMultimedia ? MAX_MB_MULTIMEDIA : MAX_MB_DOCUMENTO;
    if (file.size > maxMb * 1024 * 1024) {
      onAlert({ type: "error", msg: `El archivo pesa ${(file.size / 1048576).toFixed(1)} MB y el máximo es ${maxMb} MB.` });
      return;
    }
    setSubiendo(true);
    try {
      // ANTES: el archivo se leía con FileReader y se guardaba como data URL
      // (base64) DENTRO de la columna de la tabla. Eso hinchaba la fila hasta
      // varios MB por registro, dejaba documentos de identidad sueltos en la
      // base de datos y se saltaba por completo el servidor de almacenamiento
      // — es decir, el documento del Backoffice terminaba en un sitio distinto
      // al del asesor. Ahora usa el mismo endpoint que Nueva Venta y guarda
      // únicamente la ruta.
      const token = localStorage.getItem("token");
      const fd = new FormData();
      fd.append("archivo", file);
      fd.append("numero_identificacion", numeroIdentificacion || "");

      const r = await fetch(`${API}/api/envios-ventas/upload`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
        body: fd,
      });
      const d = await r.json().catch(() => ({}));

      if (r.ok && d.success) {
        const guardado = await onCambio(d.url);
        if (guardado === false) {
          onAlert({ type: "error", msg: "El archivo se subió, pero no se pudo guardar en el registro. Intenta de nuevo." });
        } else {
          onAlert({ type: "success", msg: mensajeExito || "Documento reemplazado. Recuerda pulsar GUARDAR." });
        }
      } else {
        onAlert({ type: "error", msg: d.error || `No se pudo subir el documento (HTTP ${r.status}).` });
      }
    } catch {
      onAlert({ type: "error", msg: "Error de conexión al subir el documento." });
    } finally {
      setSubiendo(false);
      if (inputRef.current) inputRef.current.value = "";
    }
  };

  const eliminar = async () => {
    if (!editable || !valor || eliminando) return;
    if (!window.confirm(`¿Eliminar el documento de “${etiqueta}”?`)) return;
    setEliminando(true);
    try {
      const guardado = await onCambio("");
      if (guardado === false) {
        onAlert({ type: "error", msg: "No se pudo eliminar el documento del registro." });
      } else {
        setAbierto(false);
        onAlert({
          type: "success",
          msg: guardado === true
            ? "Documento eliminado correctamente."
            : "Documento retirado. Recuerda pulsar GUARDAR para confirmar el cambio.",
        });
      }
    } catch {
      onAlert({ type: "error", msg: "Error de conexión al eliminar el documento." });
    } finally {
      setEliminando(false);
    }
  };

  const descargar = async () => {
    if (!registroId || !field || !url || descargando) return;
    setDescargando(true);
    try {
      const token = localStorage.getItem("token");
      const respuesta = await fetch(`${API}/api/backoffice/${registroId}/documentos/${encodeURIComponent(field)}/descarga`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
      });
      const resultado = await respuesta.json().catch(() => ({}));
      if (!respuesta.ok || !resultado.success) {
        throw new Error(resultado.error || `No se pudo auditar la descarga (HTTP ${respuesta.status}).`);
      }
      const enlace = document.createElement("a");
      enlace.href = url;
      enlace.download = esMultimedia ? `${etiqueta}.${extensionMultimedia}` : etiqueta;
      document.body.appendChild(enlace);
      enlace.click();
      enlace.remove();
      onHistorialActualizado?.(resultado.historial);
      onAlert?.({ type: "success", msg: "Descarga registrada en el historial de cambios." });
    } catch (errorDescarga) {
      onAlert?.({ type: "error", msg: errorDescarga.message || "No se pudo registrar la descarga." });
    } finally {
      setDescargando(false);
    }
  };

  const marco = {
    borderRadius: 8, border: "1px solid #dbe4f0", background: "#f8fafc",
    height: 150, display: "flex", alignItems: "center", justifyContent: "center",
    overflow: "hidden", position: "relative",
  };

  const botonAccionBase = {
    fontSize: 11, fontWeight: 700, borderRadius: 6, padding: "5px 10px", cursor: editable ? "pointer" : "default",
    color: editable ? "#475569" : "#94a3b8", background: editable ? "#fff" : "#f8fafc", border: `1px solid ${editable ? "#dbe4f0" : "#e2e8f0"}`,
    opacity: editable ? 1 : 0.8,
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
      {valor ? (
        <div style={marco}>
          {cargando && <span style={{ fontSize: 11, color: "#64748b" }}>Cargando documento…</span>}

          {!cargando && error && (
            <span style={{ fontSize: 11, color: "#b91c1c", padding: 10, textAlign: "center" }}>{error}</span>
          )}

          {!cargando && url && esPdf && (
            <button
              type="button"
              onClick={() => setAbierto(true)}
              style={{ background: "none", border: "none", cursor: "pointer", textAlign: "center", color: "#0ea5e9", fontWeight: 800, fontSize: 12 }}
            >
              <div style={{ fontSize: 34 }}>📄</div>
              Ver PDF completo
            </button>
          )}

          {!cargando && url && esMultimedia && (
            <div style={{ textAlign: "center", color: "#475569", fontWeight: 800, fontSize: 12 }}>
              <div style={{ fontSize: 34 }}>{extensionMultimedia === 'mp4' ? '🎬' : '🎵'}</div>
              Archivo {extensionMultimedia.toUpperCase()}
            </div>
          )}

          {!cargando && url && !esPdf && !esMultimedia && (
            <img
              src={url}
              alt={etiqueta}
              onClick={() => setAbierto(true)}
              title="Clic para ver completa"
              style={{
                width: "100%", height: "100%",
                objectFit: "contain",
                cursor: "zoom-in", background: "#fff",
              }}
            />
          )}
        </div>
      ) : (
        <div style={{ ...marco, borderStyle: "dashed" }}>
          <span style={{ fontSize: 11, color: "#94a3b8" }}>Sin documento cargado</span>
        </div>
      )}

      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        {valor && url && !esMultimedia && (
          <button
            type="button"
            onClick={() => setAbierto(true)}
            style={{ ...botonAccionBase, fontWeight: 800, color: "#0369a1", background: "#e0f2fe", border: "1px solid #bae6fd" }}
          >
            🔍 Ver completo
          </button>
        )}
        {valor && url && esMultimedia && (
          <button
            type="button"
            disabled={descargando}
            onClick={descargar}
            style={{ ...botonAccionBase, fontWeight: 800, color: "#0369a1", background: "#e0f2fe", border: "1px solid #bae6fd", textDecoration: "none" }}
          >
            {descargando ? "Registrando…" : `⬇ Descargar ${extensionMultimedia.toUpperCase()}`}
          </button>
        )}
        {editable && (
          <button
            type="button"
            disabled={subiendo}
            onClick={() => inputRef.current?.click()}
            style={{ ...botonAccionBase, background: "#fff" }}
          >
            {subiendo ? "Subiendo…" : valor ? "Reemplazar" : "Subir documento"}
          </button>
        )}
        {editable && valor && (
          <button
            type="button"
            disabled={subiendo || eliminando}
            onClick={eliminar}
            style={{ ...botonAccionBase, color: "#b91c1c", background: "#fef2f2", border: "1px solid #fecaca" }}
          >
            {eliminando ? "Eliminando…" : "Eliminar"}
          </button>
        )}
      </div>

      {editable && (
        <input
          ref={inputRef}
          type="file"
          accept="image/*,application/pdf,audio/*,video/mp4,video/webm,.mp3,.aac,.m4a,.ogg,.opus,.wav,.webm,.amr,.mp4"
          style={{ display: "none" }}
          onChange={(e) => subir(e.target.files?.[0])}
        />
      )}

      {abierto && url && !esMultimedia && (
        <VisorDocumento url={url} titulo={etiqueta} esPdf={esPdf} onCerrar={() => setAbierto(false)} onDescargar={descargar} />
      )}
    </div>
  );
}

function MiniaturaDocumento({ valor, etiqueta }) {
  const { cargando, url, error, esPdf } = useDocumentoProtegido(valor);
  const extensionMultimedia = String(valor || '').match(new RegExp(`\\.(${EXTENSIONES_MULTIMEDIA})(?:$|[?#])`, "i"))?.[1]?.toLowerCase() || '';

  if (!valor) {
    return (
      <div style={{ width: "100%", height: 84, borderRadius: 10, border: "1px dashed #cbd5e1", background: "#f8fafc", display: "flex", alignItems: "center", justifyContent: "center", color: "#94a3b8", fontSize: 10, fontWeight: 700, textAlign: "center", padding: 8 }}>
        Sin doc
      </div>
    );
  }

  if (cargando) {
    return <div style={{ width: "100%", height: 84, borderRadius: 10, background: "#f1f5f9", display: "flex", alignItems: "center", justifyContent: "center", color: "#64748b", fontSize: 10, fontWeight: 700 }}>Cargando…</div>;
  }

  if (error || !url) {
    return <div style={{ width: "100%", height: 84, borderRadius: 10, background: "#fef2f2", border: "1px solid #fecaca", display: "flex", alignItems: "center", justifyContent: "center", color: "#b91c1c", fontSize: 10, fontWeight: 700, padding: 6, textAlign: "center" }}>Sin vista</div>;
  }

  if (esPdf) {
    return (
      <div style={{ width: "100%", height: 84, borderRadius: 10, background: "#f0f9ff", border: "1px solid #bae6fd", display: "flex", alignItems: "center", justifyContent: "center", color: "#0369a1", fontWeight: 900, fontSize: 28 }}>
        📄
      </div>
    );
  }

  if (extensionMultimedia) {
    return (
      <div style={{ width: "100%", height: 84, borderRadius: 10, background: "#f8fafc", border: "1px solid #cbd5e1", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", color: "#475569", fontWeight: 900, fontSize: 11 }}>
        <span style={{ fontSize: 26 }}>{extensionMultimedia === 'mp4' ? '🎬' : '🎵'}</span>
        {extensionMultimedia.toUpperCase()}
      </div>
    );
  }

  return (
    <img
      src={url}
      alt={etiqueta}
      style={{ width: "100%", height: 84, objectFit: "cover", borderRadius: 10, display: "block", background: "#fff" }}
    />
  );
}

function CampoDocumentosCompacto({ detail, numeroIdentificacion, onCambio, onAlert, onHistorialActualizado, puedeEditar = false }) {
  const [abierto, setAbierto] = useState(false);

  const documentos = useMemo(
    () => GRUPOS_DOCUMENTOS.flatMap((grupo) =>
      grupo.campos.map((field) => ({
        field,
        grupo: grupo.titulo,
        etiqueta: FIELD_LABELS[field] || field,
        valor: detail?.[field] || "",
      }))
    ).filter((doc) => doc.valor),
    [detail]
  );

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
      <div style={{ border: "1px solid #dbe4f0", borderRadius: 10, background: "#f8fafc", padding: 10 }}>
        {documentos.length ? (
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(76px, 1fr))", gap: 8 }}>
            {documentos.map((doc) => (
              <button
                key={`${doc.grupo}-${doc.field}`}
                type="button"
                onClick={() => setAbierto(true)}
                title={`${doc.etiqueta} — ${doc.grupo}`}
                style={{ background: "transparent", border: "none", padding: 0, cursor: "pointer", textAlign: "left" }}
              >
                <MiniaturaDocumento valor={doc.valor} etiqueta={doc.etiqueta} />
              </button>
            ))}
          </div>
        ) : (
          <div style={{ border: "1px dashed #cbd5e1", borderRadius: 8, background: "#fff", color: "#94a3b8", fontSize: 11, fontWeight: 700, padding: "18px 12px", textAlign: "center" }}>
            Sin documentos cargados
          </div>
        )}
      </div>

      <button
        type="button"
        onClick={() => setAbierto(true)}
        style={{ alignSelf: "flex-start", background: "#e0f2fe", color: "#0369a1", border: "1px solid #bae6fd", borderRadius: 6, padding: "6px 10px", fontSize: 11, fontWeight: 800, cursor: "pointer" }}
      >
        {documentos.length ? `Ver galería (${documentos.length})` : "Abrir galería"}
      </button>

      {abierto && (
        <div style={{ position: "fixed", inset: 0, background: "rgba(15,23,42,0.72)", display: "flex", alignItems: "center", justifyContent: "center", zIndex: 1100 }} onClick={() => setAbierto(false)}>
          <div style={{ background: "#fff", borderRadius: 16, maxWidth: 1100, width: "94%", maxHeight: "88vh", overflow: "auto", boxShadow: "0 20px 60px rgba(0,0,0,0.3)", padding: 20 }} onClick={(e) => e.stopPropagation()}>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 18, gap: 12 }}>
              <div>
                <div style={{ fontSize: 12, fontWeight: 800, color: "#94a3b8", textTransform: "uppercase", letterSpacing: ".08em" }}>Galería de documentos</div>
                <h3 style={{ margin: "4px 0 0", fontSize: 18, fontWeight: 900, color: "#0f172a" }}>Imágenes y archivos del registro</h3>
              </div>
              <button type="button" onClick={() => setAbierto(false)} style={{ background: "transparent", border: "none", fontSize: 22, color: "#64748b", cursor: "pointer" }}>✕</button>
            </div>

            <div style={{ display: "grid", gap: 18 }}>
              {GRUPOS_DOCUMENTOS.map((grupo) => {
                const items = grupo.campos.map((field) => ({
                  field,
                  etiqueta: FIELD_LABELS[field] || field,
                  valor: detail?.[field] || "",
                  // Otro 1–4 se muestran vacíos para que Backoffice pueda subirlos.
                })).filter((item) => item.valor || (puedeEditar && item.field.startsWith("archivo_otro")));

                if (!items.length) return null;

                return (
                  <section key={grupo.titulo} style={{ background: "#f8fafc", border: "1px solid #e5e7eb", borderRadius: 12, padding: 14 }}>
                    <div style={{ fontSize: 12, fontWeight: 900, color: "#0f172a", marginBottom: 12, textTransform: "uppercase", letterSpacing: ".06em" }}>{grupo.titulo}</div>
                    <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: 14 }}>
                      {items.map((item) => (
                        <div key={`${grupo.titulo}-${item.field}`} style={{ border: "1px solid #e2e8f0", borderRadius: 10, background: "#fff", padding: 10 }}>
                          <div style={{ fontSize: 11, fontWeight: 800, color: "#64748b", marginBottom: 8, textTransform: "uppercase", letterSpacing: ".06em" }}>{item.etiqueta}</div>
                          <CampoDocumento
                            registroId={detail?.id}
                            field={item.field}
                            etiqueta={item.etiqueta}
                            valor={item.valor}
                            numeroIdentificacion={numeroIdentificacion}
                            onCambio={(nuevaRuta) => {
                              onCambio(item.field, nuevaRuta);
                              setAbierto(false);
                            }}
                            onAlert={onAlert}
                            onHistorialActualizado={onHistorialActualizado}
                            editable={puedeEditar}
                          />
                        </div>
                      ))}
                    </div>
                  </section>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ── Documentos en la tabla de Registros ──────────────────────────────────────
// Detecta cuándo un elemento entra en pantalla para cargar su miniatura recién
// entonces. La tabla puede tener miles de filas y cada miniatura es una
// petición autenticada; sin esto se dispararían todas al abrir el módulo.
function useEnVista(ref, margen = "250px") {
  const [visto, setVisto] = useState(false);
  useEffect(() => {
    if (visto) return undefined;
    const el = ref.current;
    if (!el) return undefined;
    if (typeof IntersectionObserver === "undefined") { setVisto(true); return undefined; }
    const obs = new IntersectionObserver((entradas) => {
      if (entradas.some((e) => e.isIntersecting)) { setVisto(true); obs.disconnect(); }
    }, { rootMargin: margen });
    obs.observe(el);
    return () => obs.disconnect();
  }, [visto, ref, margen]);
  return visto;
}

function MiniaturaCelda({ valor, etiqueta }) {
  const ref = useRef(null);
  const visto = useEnVista(ref);
  const { cargando, url, error, esPdf } = useDocumentoProtegido(visto ? valor : null);
  const caja = {
    width: 36, height: 36, borderRadius: 6, border: "1px solid #dbe4f0", background: "#f8fafc",
    overflow: "hidden", flex: "none", display: "flex", alignItems: "center", justifyContent: "center",
    fontSize: 15, color: "#94a3b8",
  };
  return (
    <span ref={ref} title={etiqueta} style={caja}>
      {!visto || cargando ? "…" : error || !url ? "⚠" : esPdf ? "📄" : (
        <img src={url} alt={etiqueta} style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }} />
      )}
    </span>
  );
}

// Celda única "DOCUMENTOS": miniaturas pequeñas; el clic abre la galería.
function CeldaDocumentos({ row, onAbrir }) {
  const MAX = 3;
  // Si el listado no trae las columnas de documentos, no se puede saber si hay
  // o no: se ofrece abrir la galería, que consulta el registro completo.
  const claveConocida = CAMPOS_DOCUMENTO.some((c) => Object.prototype.hasOwnProperty.call(row || {}, c));
  const docs = CAMPOS_DOCUMENTO
    .filter((c) => row?.[c])
    .map((c) => ({ field: c, etiqueta: FIELD_LABELS[c] || c, valor: row[c] }));

  return (
    <button
      type="button"
      onClick={(e) => { e.stopPropagation(); onAbrir(row.id); }}
      title="Clic para ver y gestionar los documentos"
      style={{ display: "flex", alignItems: "center", gap: 4, background: "transparent", border: "none", padding: 0, cursor: "pointer", textAlign: "left" }}
    >
      {!claveConocida ? (
        <span style={{ fontSize: 11, fontWeight: 800, color: "#0369a1" }}>📎 Ver documentos</span>
      ) : docs.length === 0 ? (
        <span style={{ fontSize: 11, fontWeight: 700, color: "#94a3b8" }}>📎 Sin documentos</span>
      ) : (
        <>
          {docs.slice(0, MAX).map((d, index) => <MiniaturaCelda key={`${d.field}-${index}`} valor={d.valor} etiqueta={d.etiqueta} />)}
          {docs.length > MAX && (
            <span style={{ fontSize: 11, fontWeight: 900, color: "#0369a1", background: "#e0f2fe", border: "1px solid #bae6fd", borderRadius: 999, padding: "3px 7px" }}>
              +{docs.length - MAX}
            </span>
          )}
        </>
      )}
    </button>
  );
}

// Qué documentos corresponden a este cliente (mismas reglas del detalle).
// Si ya existe un archivo, siempre se muestra aunque la regla no lo pida.
function camposDocumentoAplicables(d) {
  const empresa = d?.tipo_documento === "RUC EMPRESA";
  const juridico = d?.tipo_cliente === "JURÍDICO";
  const pyme = normalizarEstado(d?.plan_contratado) === "PYME"
    || normalizarEstado(d?.plan_contratado_final).startsWith("PYME");
  return CAMPOS_DOCUMENTO.filter((f) => {
    if (d?.[f]) return true;
    if (["archivo_nombramiento", "archivo_registro_mercantil"].includes(f)) return pyme || (juridico && empresa);
    if (f === "archivo_ruc") return pyme || (juridico && ["RUC PERSONAL", "RUC EMPRESA"].includes(d?.tipo_documento));
    if (f === "foto_cartel") return pyme;
    if (f === "archivo_planilla") return /^(SÍ|SI)(\s|$)/.test(d?.aplica_descuento_3ra_edad || "");
    return true;
  });
}

// Modal con los documentos del registro, por secciones. Consulta el registro
// completo al abrirse, así que siempre muestra el valor real y actual.
function GaleriaDocumentosRegistro({ registroId, puedeEditar, onGuardarDocumento, onCerrar }) {
  const [detalle, setDetalle] = useState(null);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState(null);
  const [aviso, setAviso] = useState(null);
  const token = localStorage.getItem("token");

  useEffect(() => {
    let cancelado = false;
    (async () => {
      try {
        setCargando(true);
        setError(null);
        const res = await fetch(`${API}/api/backoffice/${registroId}`, { headers: { Authorization: `Bearer ${token}` } });
        const json = await res.json();
        if (!json.success) throw new Error(json.error || "No se pudo cargar el registro");
        if (!cancelado) setDetalle(normalizarRegistro(json.data));
      } catch (e) {
        if (!cancelado) setError(e.message || "Error de conexión");
      } finally {
        if (!cancelado) setCargando(false);
      }
    })();
    return () => { cancelado = true; };
  }, [registroId, token]);

  useEffect(() => {
    const previo = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { document.body.style.overflow = previo; };
  }, []);

  const aplicables = detalle ? camposDocumentoAplicables(detalle) : [];
  const secciones = GRUPOS_DOCUMENTOS
    .map((g) => ({ titulo: g.titulo, campos: g.campos.filter((c) => aplicables.includes(c)) }))
    .filter((s) => s.campos.length);
  const cargados = detalle ? CAMPOS_DOCUMENTO.filter((c) => detalle[c]).length : 0;

  return (
    <div
      style={{ position: "fixed", inset: 0, background: "rgba(15,23,42,0.72)", display: "flex", alignItems: "center", justifyContent: "center", zIndex: 1100 }}
      onClick={onCerrar}
    >
      <div
        style={{ background: "#fff", borderRadius: 16, maxWidth: 1100, width: "94%", maxHeight: "88vh", overflow: "auto", boxShadow: "0 20px 60px rgba(0,0,0,0.3)", padding: 20 }}
        onClick={(e) => e.stopPropagation()}
      >
        <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 12, marginBottom: 14 }}>
          <div>
            <div style={{ fontSize: 12, fontWeight: 800, color: "#94a3b8", textTransform: "uppercase", letterSpacing: ".08em" }}>
              Documentos del registro #{registroId}
            </div>
            <h3 style={{ margin: "4px 0 0", fontSize: 18, fontWeight: 900, color: "#0f172a" }}>
              {detalle?.nombre_cliente_completo || "Cargando…"}
            </h3>
            {detalle && (
              <div style={{ marginTop: 4, fontSize: 12, color: "#64748b" }}>
                CI/RUC {detalle.numero_identificacion || "—"} · {cargados} documento{cargados === 1 ? "" : "s"} cargado{cargados === 1 ? "" : "s"}
              </div>
            )}
          </div>
          <button type="button" onClick={onCerrar} style={{ background: "transparent", border: "none", fontSize: 22, color: "#64748b", cursor: "pointer" }}>✕</button>
        </div>

        <div style={{ marginBottom: 14, padding: "9px 12px", borderRadius: 10, fontSize: 12, fontWeight: 700, background: puedeEditar ? "#ecfdf5" : "#eff6ff", color: puedeEditar ? "#047857" : "#1e40af", border: `1px solid ${puedeEditar ? "#a7f3d0" : "#bfdbfe"}` }}>
          {puedeEditar
            ? "✏️ Puedes subir, reemplazar o eliminar documentos. Cada cambio se guarda al instante."
            : "👁 Solo lectura: puedes ver los documentos, pero no modificarlos."}
        </div>

        {aviso && (
          <div style={{ marginBottom: 14, padding: "9px 12px", borderRadius: 10, fontSize: 12, fontWeight: 700, background: aviso.type === "success" ? "#ecfdf5" : "#fef2f2", color: aviso.type === "success" ? "#066b4f" : "#b91c1c", border: `1px solid ${aviso.type === "success" ? "#bbf7d0" : "#fecaca"}` }}>
            {aviso.msg}
          </div>
        )}

        {cargando && <p style={{ fontSize: 13, color: "#94a3b8", margin: 0 }}>Cargando documentos…</p>}
        {error && <div style={{ padding: "10px 12px", borderRadius: 10, background: "#fef2f2", border: "1px solid #fecaca", fontSize: 12.5, fontWeight: 700, color: "#b91c1c" }}>{error}</div>}

        {detalle && (
          <div style={{ display: "grid", gap: 18 }}>
            {secciones.map((sec) => (
              <section key={sec.titulo} style={{ background: "#f8fafc", border: "1px solid #e5e7eb", borderRadius: 12, padding: 14 }}>
                <div style={{ fontSize: 12, fontWeight: 900, color: "#0f172a", marginBottom: 12, textTransform: "uppercase", letterSpacing: ".06em" }}>
                  {sec.titulo}
                </div>
                <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: 14 }}>
                  {sec.campos.map((field, idx) => (
                    <div key={`${sec.titulo}-${field}-${idx}`} style={{ border: "1px solid #e2e8f0", borderRadius: 10, background: "#fff", padding: 10 }}>
                      <div style={{ fontSize: 11, fontWeight: 800, color: "#64748b", marginBottom: 8, textTransform: "uppercase", letterSpacing: ".06em" }}>
                        {FIELD_LABELS[field] || field}
                      </div>
                      <CampoDocumento
                        registroId={registroId}
                        field={field}
                        etiqueta={FIELD_LABELS[field] || field}
                        valor={detalle[field] || ""}
                        numeroIdentificacion={detalle.numero_identificacion}
                        editable={puedeEditar}
                        mensajeExito="Documento guardado correctamente."
                        onAlert={setAviso}
                        onHistorialActualizado={(historial) => setDetalle((prev) => ({ ...prev, hist_cambio_estatus: historial }))}
                        onCambio={async (nuevaRuta) => {
                          const ok = await onGuardarDocumento(registroId, field, nuevaRuta);
                          if (ok) setDetalle((prev) => ({ ...prev, [field]: nuevaRuta }));
                          return ok;
                        }}
                      />
                    </div>
                  ))}
                </div>
              </section>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function normalizarRegistro(row) {
  const out = {};
  for (const [k, v] of Object.entries(row || {})) {
    if (v === null || v === undefined) { out[k] = ""; continue; }
    if (k === "hist_cambio_estatus") {
      // PostgreSQL entrega JSONB como arreglo/objeto real. Debe conservarse:
      // String(v) lo convertirÃ­a en "[object Object]" y perderÃ­a el historial.
      out[k] = v;
    } else if (k === "fecha_agenda") {
      const texto = String(v);
      const coincidencia = texto.match(/^(\d{4}-\d{2}-\d{2})(?:[T\s](\d{2}:\d{2}))?/);
      const horaAgenda = String(row?.hora_agenda || "").slice(0, 5);
      out[k] = coincidencia ? `${coincidencia[1]}T${coincidencia[2] || horaAgenda || "00:00"}` : texto;
    } else if (k === "fecha_registro_sistema") {
      out[k] = formatearFechaHoraInputEC(v);
    } else {
      out[k] = CAMPOS_FECHA.includes(k) ? String(v).slice(0, 10) : String(v);
    }
  }
  // Algunas cargas históricas/exportaciones pueden entregar el encabezado
  // con otro nombre. El Backoffice trabaja con el nombre canónico de
  // envios_ventas y debe conservar el valor aunque el catálogo no lo conozca.
  if (!out.servicios_digitales) {
    out.servicios_digitales = String(
      row?.servicio_empaquetado ?? row?.EMPAQUETADO ?? ""
    ).trim();
  } else {
    out.servicios_digitales = String(out.servicios_digitales).trim();
  }
  // Compatibilidad inmediata con auditorías anteriores a las columnas
  // separadas: se muestran fecha y hora a partir del sello exacto existente.
  if ((!out.fecha_auditoria || !out.hora_auditoria) && row?.fecha_hora_regularizacion) {
    const sello = new Date(row.fecha_hora_regularizacion);
    if (!Number.isNaN(sello.getTime())) {
      if (!out.fecha_auditoria) {
        out.fecha_auditoria = new Intl.DateTimeFormat("en-CA", {
          timeZone: "America/Guayaquil", year: "numeric", month: "2-digit", day: "2-digit",
        }).format(sello);
      }
      if (!out.hora_auditoria) {
        out.hora_auditoria = new Intl.DateTimeFormat("en-GB", {
          timeZone: "America/Guayaquil", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false,
        }).format(sello);
      }
    }
  }
  return out;
}

const FIELD_LABELS = {
  id: "ID REGISTRO",
  estatus_envio: "ESTATUS ENVÍO",
  ip_origen: "IP ORIGEN",
  fecha_registro_sistema: "FECHA REGISTRO",
  mes_registro_sistema: "MES REGISTRO",
  dia_abc_registro_sistema: "DÍA REGISTRO",
  codigo_asesor: "CÓDIGO ASESOR",
  id_asesor_comercial: "CÓDIGO ASESOR",
  nombre_asesor_comercial: "NOMBRE ASESOR",
  id_bitrix: "ID BITRIX",
  distribuidor_autorizado: "DISTRIBUIDOR",
  supervisor: "SUPERVISOR",
  origen_venta: "ORIGEN VENTA",
  venta_nueva_o_reingreso: "TIPO VENTA",
  turno: "TURNO",
  nombre_atc: "NOMBRE ASESOR",
  clausulas: "FIRMA BIOMÉTRICA",
  lider_comercial: "LÍDER COMERCIAL",
  tipo_cliente: "TIPO CLIENTE",
  genero_cliente: "GÉNERO",
  tipo_documento: "TIPO DOCUMENTO",
  numero_identificacion: "CÉDULA / RUC / PASAPORTE",
  nombre_cliente_completo: "CLIENTE",
  representante_legal: "REPRESENTANTE LEGAL",
  estado_civil: "ESTADO CIVIL",
  fecha_nacimiento: "FECHA NAC.",
  mes_nacimiento: "MES NAC.",
  dia_abc_nacimiento: "DÍA NAC.",
  email_cliente: "EMAIL",
  aplica_descuento_3ra_edad: "3RA EDAD",
  telf_celular_pin: "TELÉFONO",
  telf_celular_2: "TEL. INSTALACIÓN",
  telf_fijo: "TEL. FIJO",
  telefonos: "TELÃ‰FONOS",
  provincia: "PROVINCIA",
  ciudad: "CIUDAD",
  parroquia_barrio: "PARROQUIA",
  direccion_calles: "CALLES",
  direccion_manzana_villa: "MANZANA/VILLA",
  referencia_ubicacion: "REFERENCIA",
  coordenadas_gps: "GPS",
  tipo_vivienda: "TIPO VIVIENDA",
  regimen_vivienda: "REGIMEN VIVIENDA",
  plan_contratado_final: "PLAN",
  plan_contratado: "SEGMENTO",
  velocidad_plan: "MEGAS",
  servicios_digitales: "EMPAQUETADO",
  forma_pago: "FORMA PAGO",
  tipo_cuenta: "TIPO DE CUENTA O TARJETA",
  detalle_bancario_ahorros: "DETALLE BANCARIO",
  valor_pago: "VALOR PAGO",
  tipo_contrato: "SERVICIOS ADICIONALES",
  links_documentos: "LINKS",
  estado_recaudacion: "ESTADO RECAUDACIÓN",
  fecha_recaudada: "FECHA RECAUDADA",
  mes_recaudada: "MES RECAUDADA",
  dia_abc_recaudada: "DÍA RECAUDADA",
  netlife_login: "LOGIN NETLIFE",
  netlife_estatus_real: "ESTATUS NETLIFE",
  fecha_activacion_netlife: "FECHA ACTIVACIÓN",
  mes_activacion_netlife: "MES ACTIVACIÓN",
  dia_abc_activacion_netlife: "DÍA ACTIVACIÓN",
  calidad_venta_analista: "CALIDAD VENTA",
  novedades_atc: "NOVEDADES",
  estado_welcome: "ESTADO WELCOME",
  fecha_notificacion_welcome: "FECHA NOTIFICACIÓN WELCOME",
  venta_efectiva: "VENTA EFECTIVA",
  auditoria_documentos: "AUDITORÍA DOC.",
  auditado_por: "AUDITADO POR",
  fecha_hora_regularizacion: "FECHA Y HORA EXACTA DE REGULARIZACIÓN",
  fecha_auditoria: "FECHA AUDITORÍA",
  hora_auditoria: "HORA AUDITORÍA",
  inconsistencia_documental: "INCONSISTENCIA",
  observacion_auditoria: "OBS. AUDITORÍA",
  errores_telcos: "OBSERVACIÓN TELCOS",
  estatus_regularizacion: "ESTATUS REG.",
  detalle_regularizacion: "DETALLE REG.",
  fecha_regularizacion_atc: "FECHA REGULARIZACIÓN ATC",
  mes_regularizacion_atc: "MES REG. ATC",
  dia_abc_regularizacion_atc: "DÍA REG. ATC",
  mes_regularizacion: "MES REGULARIZACIÓN",
  observacion_venta_original: "OBSERVACIÓN DE LA VENTA",
  observacion_gestion_cobranza: "OBS. COBRANZA",
  turno_agendado: "TURNO AGENDADO",
  fecha_agenda: "FECHA AGENDAMIENTO",
  franja_horaria_agendamiento: "FRANJA HORARIA DE AGENDAMIENTO",
  mes_agenda: "MES AGENDA",
  dia_abc_agenda: "DÍA AGENDA",
  banco: "BANCO",
  ciclo_facturacion: "CICLO FACTURACIÓN",
  costo_instalacion: "COSTO INSTALACIÓN",
  descuento_instalacion: "DESCUENTO INSTALACIÓN",
  beneficios_adicionales: "BENEFICIOS",
  beneficios_de_ley: "BENEFICIOS DE LEY",
  plazo_contrato_meses: "PLAZO CONTRATO",
  resumen_venta: "RESUMEN VENTA",
  foto_cedula_frontal: "FOTO CÉDULA FRONTAL",
  foto_cedula_trasera: "FOTO CÉDULA TRASERA",
  foto_carnet: "FOTO CARNET",
  foto_cartel: "FOTO CARTEL",
  archivo_resumen: "ARCHIVO RESUMEN",
  archivo_planilla: "PLANILLA",
  archivo_nombramiento: "NOMBRAMIENTO",
  archivo_registro_mercantil: "REGISTRO MERCANTIL",
  archivo_ruc: "RUC",
  archivo_otro1: "OTRO 1",
  archivo_otro2: "OTRO 2",
  archivo_otro3: "OTRO 3",
  archivo_otro4: "OTRO 4",
  fecha_ingreso_telcos: "FECHA INGRESO TELCOS",
  gestion_atc: "GESTIÓN ATC",
};

const TABLE_COLUMNS = [
  "ip_origen", "fecha_registro_sistema", "mes_registro_sistema", "dia_abc_registro_sistema",
  "codigo_asesor", "id_bitrix", "distribuidor_autorizado", "supervisor", "origen_venta", "venta_nueva_o_reingreso", "turno",
  "nombre_atc", "clausulas", "lider_comercial", "tipo_cliente", "genero_cliente", "tipo_documento", "numero_identificacion",
  "nombre_cliente_completo", "estado_civil", "fecha_nacimiento", "mes_nacimiento", "dia_abc_nacimiento", "email_cliente",
  "aplica_descuento_3ra_edad", "telf_celular_pin", "telf_celular_2", "telf_fijo", "provincia", "ciudad", "parroquia_barrio",
  "direccion_calles", "direccion_manzana_villa", "referencia_ubicacion", "coordenadas_gps", "tipo_vivienda", "regimen_vivienda",
  "plan_contratado_final", "plan_contratado", "velocidad_plan", "servicios_digitales", "forma_pago", "detalle_bancario_ahorros", "valor_pago", "tipo_contrato",
  "links_documentos", "estado_recaudacion", "fecha_recaudada", "mes_recaudada", "dia_abc_recaudada", "netlife_login", "netlife_estatus_real",
  "fecha_activacion_netlife", "fecha_ingreso_telcos", "mes_activacion_netlife", "dia_abc_activacion_netlife", "calidad_venta_analista", "novedades_atc", "estado_welcome", "fecha_notificacion_welcome",
  "venta_efectiva", "auditoria_documentos", "auditado_por", "inconsistencia_documental", "observacion_auditoria", "errores_telcos",
  "estatus_regularizacion", "detalle_regularizacion", "gestion_atc", "fecha_regularizacion_atc", "mes_regularizacion_atc", "dia_abc_regularizacion_atc",
  "mes_regularizacion", "observacion_venta_original", "observacion_gestion_cobranza", "fecha_agenda", "franja_horaria_agendamiento",
  "banco", "ciclo_facturacion", "costo_instalacion", "descuento_instalacion", "beneficios_adicionales",
  "beneficios_de_ley", "plazo_contrato_meses", "resumen_venta", ...CAMPOS_DOCUMENTO
];

const initialDetail = {
  id: "",
  estatus_envio: "",
  codigo_asesor: "",
  id_bitrix: "",
  distribuidor_autorizado: "",
  supervisor: "",
  origen_venta: "",
  nombre_cliente_completo: "",
  numero_identificacion: "",
  tipo_cliente: "",
  genero_cliente: "",
  fecha_nacimiento: "",
  email_cliente: "",
  provincia: "",
  ciudad: "",
  parroquia_barrio: "",
  telf_celular_pin: "",
  telf_celular_2: "",
  direccion_calles: "",
  referencia_ubicacion: "",
  plan_contratado_final: "",
  plan_contratado: "",
  velocidad_plan: "",
  servicios_digitales: "",
  forma_pago: "",
  banco: "",
  tipo_cuenta: "",
  ciclo_facturacion: "",
  costo_instalacion: "",
  descuento_instalacion: "",
  beneficios_adicionales: "",
  beneficios_de_ley: "",
  plazo_contrato_meses: "",
  resumen_venta: "",
  observacion_venta_original: "",
  observacion_gestion_cobranza: "",
  estado_recaudacion: "",
  netlife_login: "",
  netlife_estatus_real: "",
  calidad_venta_analista: "",
  venta_efectiva: "",
  auditoria_documentos: "",
  auditado_por: "",
  fecha_hora_regularizacion: "",
  fecha_auditoria: "",
  hora_auditoria: "",
  inconsistencia_documental: "",
  observacion_auditoria: "",
  errores_telcos: "",
  estatus_regularizacion: "",
  detalle_regularizacion: "",
  fecha_regularizacion_atc: "",
  mes_regularizacion: "",
  novedades_atc: "",
  estado_welcome: "SIN_NOTIFICAR",
  fecha_notificacion_welcome: "",
  foto_cedula_frontal: "",
  foto_cedula_trasera: "",
  foto_carnet: "",
  foto_cartel: "",
  archivo_resumen: "",
  archivo_planilla: "",
  archivo_nombramiento: "",
  archivo_registro_mercantil: "",
  archivo_ruc: "",
  archivo_otro1: "",
  archivo_otro2: "",
  archivo_otro3: "",
  archivo_otro4: "",
  fecha_activacion_netlife: "",
  fecha_agenda: "",
  franja_horaria_agendamiento: "",
  fecha_ingreso_telcos: "",
  gestion_atc: "",
  tipo_documento: "",
};

function valueForField(row, key) {
  const v = key === "telefonos"
    ? [row?.telf_celular_pin, row?.telf_celular_2, row?.telf_fijo].filter(Boolean).join(" / ")
    : row?.[key];
  if (v === null || v === undefined || v === "") return "—";
  return String(v);
}

// Campo del detalle: si el valor tiene color (igual que en las tablas), el
// input/select se pinta con ese color. Sigue siendo editable.
function estiloCampoColor(campo, valor) {
  const color = colorDeValor(campo, valor);
  if (!color) return {};
  return { background: color.fondo, color: color.texto, borderColor: color.fondo, fontWeight: 700 };
}

// Las fechas sin hora (p. ej. fecha_ingreso_telcos) llegan del API como
// "2026-09-22T00:00:00.000Z". En la tabla se muestra solo "2026-09-22".
// Se recorta el texto (no se convierte de zona horaria) para no mover el día.
function soloFechaSiEsMedianoche(texto) {
  return /^\d{4}-\d{2}-\d{2}T00:00:00(\.0+)?Z$/.test(texto) ? texto.slice(0, 10) : texto;
}

function formatearFechaHoraEC(valor) {
  const texto = String(valor ?? "").trim();
  if (!texto) return "";

  const fecha = new Date(texto);
  if (Number.isNaN(fecha.getTime())) {
    return texto;
  }

  const partes = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Guayaquil",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).formatToParts(fecha);

  const mapa = Object.fromEntries(partes.map((part) => [part.type, part.value]));
  return `${mapa.year}-${mapa.month}-${mapa.day} ${mapa.hour}:${mapa.minute}:${mapa.second}`;
}

function formatearFechaHoraInputEC(valor) {
  const texto = String(valor ?? "").trim();
  if (!texto) return "";

  const fecha = new Date(texto);
  if (Number.isNaN(fecha.getTime())) {
    const match = texto.match(/^(\d{4})-(\d{2})-(\d{2})[T\s](\d{2}):(\d{2})(?::(\d{2}))?/);
    if (match) {
      return `${match[1]}-${match[2]}-${match[3]}T${match[4]}:${match[5]}`;
    }
    return texto.slice(0, 16);
  }

  const partes = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Guayaquil",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(fecha);

  const mapa = Object.fromEntries(partes.map((part) => [part.type, part.value]));
  return `${mapa.year}-${mapa.month}-${mapa.day}T${mapa.hour}:${mapa.minute}`;
}

function normalizarValorFechaHoraGuardar(campo, valor) {
  if (campo !== "fecha_registro_sistema" || !valor) return valor;
  const texto = String(valor).trim();
  const match = texto.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/);
  if (!match) return valor;
  const [, anio, mes, dia, hora, minuto, segundo] = match;
  return `${anio}-${mes}-${dia}T${hora}:${minuto}:${segundo || "00"}-05:00`;
}

// Celda de tabla: los campos de opciones/estado se pintan como pastilla de
// color (igual que en Jotform); el resto se muestra como texto normal.
function CeldaValor({ campo, valor, textoVacio }) {
  const vacio = valor === null || valor === undefined || valor === "";
  const texto = vacio
    ? (textoVacio ?? "—")
    : campo === "fecha_registro_sistema"
      ? formatearFechaHoraEC(valor)
      : soloFechaSiEsMedianoche(String(valor));
  const color = colorDeValor(campo, texto);
  if (!color) return texto;
  return (
    <span className="bo-chip" style={{ background: color.fondo, color: color.texto }}>
      {texto}
    </span>
  );
}

function valoresSeleccionMultiple(valor) {
  if (Array.isArray(valor)) return valor.map(String).map((v) => v.trim()).filter(Boolean);
  const texto = String(valor || "").trim();
  if (texto.startsWith("[") && texto.endsWith("]")) {
    try {
      const parsed = JSON.parse(texto);
      if (Array.isArray(parsed)) {
        return parsed.map(String).map((v) => v.trim()).filter(Boolean);
      }
    } catch { /* compatibilidad con valores históricos que no son JSON válido */ }
  }
  return texto
    .split(/\s*(?:,|\||\n)\s*/)
    .map((v) => v.trim())
    .filter(Boolean);
}

function valorVisibleHistorial(campo, valor) {
  if (esCampoDocumento(campo)) return valor || "Sin documento";
  if (campo !== "auditoria_documentos") {
    const texto = String(valor ?? "").trim();
    if (!texto) return "Sin información";
    return texto.length > 500 ? `${texto.slice(0, 500)}…` : texto;
  }
  const valores = valoresSeleccionMultiple(valor);
  if (!valores.length) return "Sin documentos";
  return valores.map((item) => /^\{[^}]+\}$/.test(item)
    ? "Referencia documental heredada"
    : item).join(", ");
}

function cambioVisibleHistorial(cambio) {
  if (cambio?.campo !== "auditoria_documentos") return true;
  const normalizar = (valor) => valoresSeleccionMultiple(valor)
    .map((item) => item.toLocaleUpperCase("es"))
    .sort()
    .join("|");
  return normalizar(cambio?.anterior) !== normalizar(cambio?.nuevo);
}

// La tabla puede contener miles de filas y decenas de columnas. Mantenerla
// memoizada evita reconstruir todas esas celdas mientras el usuario solamente
// escribe en el buscador o cambia un filtro todavía no aplicado.
const CAMPOS_TABLA_SOLO_LECTURA = new Set([
  "documentos",
  "telefonos",
  "id_asesor_comercial", "nombre_asesor_comercial", "fecha_registro_sistema",
  "fecha_hora_regularizacion", "fecha_auditoria", "hora_auditoria",
  "plan_contratado", "velocidad_plan",
  "franja_horaria_agendamiento",
]);

function tipoEditorCelda(campo) {
  if (campo === "fecha_agenda" || campo === "fecha_registro_sistema") return "datetime-local";
  if (CAMPOS_FECHA.includes(campo)) return "date";
  if (["email_cliente"].includes(campo)) return "email";
  return "text";
}

function opcionesEditorCelda(campo, row) {
  const opciones = {
    distribuidor_autorizado: ["NOVONET", "VELSA", "SEMILLERO"],
    netlife_estatus_real: ESTATUS_NETLIFE,
    estatus_regularizacion: OPCIONES_ESTATUS_REGULARIZACION.map((item) => item.valor === "__SIN_REVISAR__" ? "SIN REVISAR" : item.valor),
    forma_pago: OPCIONES_FORMA_PAGO,
    banco: OPCIONES_BANCO,
    tipo_cuenta: OPCIONES_TIPO_CUENTA,
    ciclo_facturacion: OPCIONES_CICLO_FACTURACION,
    auditado_por: OPCIONES_AUDITOR,
    clausulas: OPCIONES_CLAUSULAS,
    lider_comercial: OPCIONES_LIDER_COMERCIAL,
    estado_welcome: ["SIN_NOTIFICAR", "PENDIENTE", "NOTIFICADO"],
    aplica_descuento_3ra_edad: ["NO APLICA", "SI", "NO"],
    tipo_cliente: ["NATURAL", "JURÍDICO"],
    tipo_documento: ["CÉDULA DE IDENTIDAD", "NÚMERO DE PASAPORTE", "RUC PERSONAL", "RUC EMPRESA"],
    genero_cliente: ["HOMBRE", "MUJER"],
    estado_civil: ["SOLTERO/A", "CASADO/A", "DIVORCIADO/A", "VIUDO/A", "UNIÓN LIBRE"],
  };
  if (campo === "supervisor") {
    return SUPERVISORES_POR_EMPRESA[String(row?.distribuidor_autorizado || "").trim().toUpperCase()] || [];
  }
  return opciones[campo] || null;
}

const OPCIONES_TAMANO_PAGINA = [50, 100, 200, 500];

const TablaRegistros = memo(function TablaRegistros({ loading, rows, headers, onGuardarCelda, onVerDetalle, puedeEditar = false, fondoFila = null, alertasPorId = null, onVerAlerta = null }) {
  // Paginación en el navegador: solo se pintan las filas de la página actual.
  // Con más de 10.000 registros, pintar todo bloqueaba la pantalla.
  const [pagina, setPagina] = useState(1);
  const [tamanoPagina, setTamanoPagina] = useState(100);
  const totalPaginas = Math.max(1, Math.ceil(rows.length / tamanoPagina));
  const paginaActual = Math.min(pagina, totalPaginas);
  const filasPagina = useMemo(
    // Normalizar solamente la página visible. Normalizar las 50.000+ filas
    // ante cada evento en tiempo real congelaba esta vista.
    () => rows
      .slice((paginaActual - 1) * tamanoPagina, paginaActual * tamanoPagina)
      .map(normalizarRegistro),
    [rows, paginaActual, tamanoPagina]
  );
  // Un cambio remoto o una edición no debe devolver al usuario a la página 1.
  useEffect(() => { setPagina((actual) => Math.min(actual, totalPaginas)); }, [totalPaginas]);
  const [edicion, setEdicion] = useState(null);
  const [guardando, setGuardando] = useState(false);
  const [galeriaId, setGaleriaId] = useState(null);
  const [seleccionadas, setSeleccionadas] = useState(() => new Set());
  const cancelandoRef = useRef(false);
  const guardadoEnCursoRef = useRef(false);
  const ultimoIntentoFallidoRef = useRef(null);

  const scrollSuperiorRef = useRef(null);
  const scrollTablaRef = useRef(null);
  const posicionScrollRef = useRef({ top: 0, left: 0, windowY: 0 });
  const restaurarScrollPendienteRef = useRef(false);

  const recordarPosicion = useCallback(() => {
    restaurarScrollPendienteRef.current = true;
    posicionScrollRef.current = {
      top: scrollTablaRef.current?.scrollTop || 0,
      left: scrollTablaRef.current?.scrollLeft || 0,
      windowY: window.scrollY || 0,
    };
  }, []);

  // Restaura la posición antes del repintado. Así una respuesta del servidor
  // o un evento Socket.IO no mueve la tabla ni la página hacia arriba.
  useLayoutEffect(() => {
    if (!restaurarScrollPendienteRef.current) return;
    restaurarScrollPendienteRef.current = false;
    const posicion = posicionScrollRef.current;
    if (scrollTablaRef.current) {
      scrollTablaRef.current.scrollTop = posicion.top;
      scrollTablaRef.current.scrollLeft = posicion.left;
    }
    if (scrollSuperiorRef.current) scrollSuperiorRef.current.scrollLeft = posicion.left;
    if (Math.abs((window.scrollY || 0) - posicion.windowY) > 1) {
      window.scrollTo({ top: posicion.windowY, behavior: "auto" });
    }
  }, [rows, paginaActual]);
  // Ancho REAL de la tabla: la barra superior debe medir lo mismo que la
  // tabla para poder llegar hasta la última columna (Documentos).
  const [anchoScroll, setAnchoScroll] = useState(Math.max(1800, headers.length * 145));
  useEffect(() => {
    const cont = scrollTablaRef.current;
    if (!cont) return undefined;
    const medir = () => setAnchoScroll(cont.scrollWidth);
    medir();
    const tabla = cont.querySelector("table");
    if (typeof ResizeObserver === "undefined" || !tabla) return undefined;
    const obs = new ResizeObserver(medir);
    obs.observe(tabla);
    obs.observe(cont);
    return () => obs.disconnect();
  });

  const moverDesdeArriba = (e) => {
    if (!scrollTablaRef.current) return;

    scrollTablaRef.current.scrollLeft = e.currentTarget.scrollLeft;
  };

  const guardarEdicionActual = useCallback(async () => {
    if (!edicion || guardadoEnCursoRef.current) return false;
    if (cancelandoRef.current) {
      cancelandoRef.current = false;
      return false;
    }
    // Estatus Netlife admite reafirmaciones (p. ej. ASIGNADO -> ASIGNADO)
    // porque cada gestiÃ³n debe quedar registrada con usuario y fecha/hora.
    if (edicion.valor === edicion.original && edicion.campo !== "netlife_estatus_real") {
      setEdicion(null);
      return true;
    }
    const firmaIntento = `${edicion.id}:${edicion.campo}:${String(edicion.valor)}`;
    // onBlur puede volver a dispararse si React repinta el input para mostrar
    // un error. No repetir indefinidamente el mismo PUT fallido.
    if (ultimoIntentoFallidoRef.current === firmaIntento) return false;

    recordarPosicion();
    guardadoEnCursoRef.current = true;
    setGuardando(true);
    const guardado = await onGuardarCelda(edicion.id, edicion.campo, edicion.valor);
    guardadoEnCursoRef.current = false;
    setGuardando(false);
    if (guardado) {
      ultimoIntentoFallidoRef.current = null;
      setEdicion(null);
    } else {
      ultimoIntentoFallidoRef.current = firmaIntento;
    }
    return guardado;
  }, [edicion, onGuardarCelda, recordarPosicion]);

  const iniciarEdicion = useCallback(async (row, campo) => {
    if (CAMPOS_TABLA_SOLO_LECTURA.has(campo) || guardadoEnCursoRef.current || campo === "__seleccion__" || campo === "__ver__") return;

    if (edicion && (edicion.id !== row.id || edicion.campo !== campo)) {
      const guardado = await guardarEdicionActual();
      if (!guardado) return;
    }
    if (edicion && edicion.id === row.id && edicion.campo === campo) return;

    const valor = row?.[campo] == null ? "" : campo === "fecha_registro_sistema" ? formatearFechaHoraInputEC(row[campo]) : String(row[campo]);
    cancelandoRef.current = false;
    ultimoIntentoFallidoRef.current = null;
    setEdicion({ id: row.id, campo, valor, original: valor, row });
  }, [edicion, guardarEdicionActual]);

  const cancelarEdicion = () => {
    cancelandoRef.current = true;
    setEdicion(null);
  };

  const guardarEdicion = async () => {
    await guardarEdicionActual();
  };

  const abrirDetalleFila = useCallback(async (id) => {
    if (edicion && edicion.valor !== edicion.original) {
      const guardado = await guardarEdicionActual();
      if (!guardado) return;
    }
    onVerDetalle?.(id);
  }, [edicion, guardarEdicionActual, onVerDetalle]);

  const toggleFila = (id) => {
    setSeleccionadas((prev) => {
      const next = new Set(prev);
      const key = String(id);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  return (
    <div>
      <div style={{ minHeight: 42, display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, padding: "7px 12px", background: edicion ? "#fff7ed" : "#f8fafc", borderBottom: "1px solid #e5e7eb" }}>
        <span style={{ fontSize: 11.5, color: edicion ? "#9a3412" : "#64748b", fontWeight: 700 }}>
          {edicion
            ? `Editando ${FIELD_LABELS[edicion.campo] || edicion.campo}. Tab o clic fuera para guardar.`
            : "Haz doble clic sobre una celda editable para modificarla."}
        </span>
        {edicion && (
          <button
            type="button"
            disabled={guardando}
            onMouseDown={(e) => e.preventDefault()}
            onClick={cancelarEdicion}
            style={{ border: "1px solid #fca5a5", background: "#fff", color: "#b91c1c", borderRadius: 8, padding: "6px 12px", fontSize: 11, fontWeight: 800, cursor: guardando ? "wait" : "pointer" }}
          >
            Cancelar edición
          </button>
        )}
      </div>
      {/* SCROLL HORIZONTAL SUPERIOR */}
      <div
        ref={scrollSuperiorRef}
        onScroll={moverDesdeArriba}
        className="bo-table-scroll"
        style={{
          width: "100%",
          overflowX: "auto",
          overflowY: "hidden",
          height: 18,
          background: "#f8fafc",
        }}
      >
        <div
          style={{
            width: anchoScroll,
            height: 1,
          }}
        />
      </div>
      <div
        ref={scrollTablaRef}
        className="bo-scroll-vertical"
        style={{
          overflowX: "hidden",
          overflowY: "auto",
          maxHeight: 700,
        }}
      >
        {loading ? (
          <div style={{ padding: 16 }}><CargandoBackoffice filas={7} /></div>
        ) : (
          <table style={{ width: "100%", minWidth: Math.max(1800, headers.length * 145), borderCollapse: "separate", borderSpacing: 0, fontSize: 12, fontVariantNumeric: "tabular-nums" }}>
            <thead style={{ position: "sticky", top: 0, zIndex: 10 }}>
              <tr style={{ background: "#f8fafc" }}>
                {headers.map((h, i) => {
                  const stickyLeft = h.key === "__ver__" ? 0 : h.key === "__seleccion__" ? 88 : undefined;
                  const width = h.key === "__ver__" ? 88 : h.key === "__seleccion__" ? 52 : undefined;
                  return (
                    <th key={h.key} title={h.key} style={{
                      textAlign: h.key === "__seleccion__" ? "center" : "left", padding: "10px 8px", borderBottom: "1px solid #e5e7eb",
                      fontWeight: 800, color: "#475569", whiteSpace: "nowrap", background: "#f8fafc",
                      position: stickyLeft !== undefined ? "sticky" : "static",
                      left: stickyLeft,
                      zIndex: h.key === "__ver__" ? 12 : 11,
                      ...(i === 0 && !width ? { width: 60 } : {}),
                      ...(width ? { width, minWidth: width } : {}),
                    }}>
                      {h.key === "__ver__"
                        ? ""
                        : h.key === "__seleccion__"
                          ? ""
                          : h.label}
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {filasPagina.map((row) => {
                const filaSeleccionada = seleccionadas.has(String(row.id));
                const alertasFila = alertasPorId?.[row.id] || alertasPorId?.[String(row.id)] || null;
                // Amarillo discreto cuando el informe Netlife no cuadra con el registro.
                const fondoBase = fondoFila?.(row) || (alertasFila?.length ? "#fefce8" : "#fff");
                return (
                  <tr key={row.id} style={{ background: filaSeleccionada ? "#ecfdf5" : fondoBase, boxShadow: filaSeleccionada ? "inset 0 0 0 1px #bbf7d0" : "none" }}>
                    {headers.map((h) => {
                      if (h.key === "__ver__") {
                        return (
                          <td
                            key={`${row.id}-${h.key}`}
                            style={{
                              position: "sticky",
                              left: 0,
                              zIndex: 2,
                              padding: "10px 8px",
                              borderBottom: "1px solid #f1f5f9",
                              background: filaSeleccionada ? "#ecfdf5" : fondoBase,
                              whiteSpace: "nowrap",
                              boxShadow: filaSeleccionada ? "inset 4px 0 0 #22c55e, 1px 0 0 #f1f5f9" : "1px 0 0 #f1f5f9",
                            }}
                          >
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                void abrirDetalleFila(row.id);
                              }}
                              style={{
                                display: "inline-flex",
                                alignItems: "center",
                                gap: 6,
                                background: "#eff6ff",
                                color: "#1d4ed8",
                                border: "1px solid #bfdbfe",
                                borderRadius: 8,
                                padding: "6px 8px",
                                fontSize: 11,
                                fontWeight: 800,
                                cursor: "pointer",
                              }}
                            >
                              <span aria-hidden="true">👁</span>
                              Ver
                            </button>
                            {alertasFila?.length > 0 && onVerAlerta && (
                              <button
                                type="button"
                                title={`${alertasFila.length} alerta(s) del informe Netlife`}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onVerAlerta(row, alertasFila);
                                }}
                                style={{
                                  display: "inline-flex",
                                  alignItems: "center",
                                  gap: 4,
                                  marginLeft: 6,
                                  background: "#fef3c7",
                                  color: "#b45309",
                                  border: "1px solid #fcd34d",
                                  borderRadius: 8,
                                  padding: "6px 8px",
                                  fontSize: 11,
                                  fontWeight: 800,
                                  cursor: "pointer",
                                }}
                              >
                                <span aria-hidden="true">⚠</span>
                                Ver alerta ({alertasFila.length})
                              </button>
                            )}
                          </td>
                        );
                      }

                      if (h.key === "__seleccion__") {
                        return (
                          <td
                            key={`${row.id}-${h.key}`}
                            style={{
                              position: "sticky",
                              left: 88,
                              zIndex: 2,
                              textAlign: "center",
                              padding: "10px 8px",
                              borderBottom: "1px solid #f1f5f9",
                              background: filaSeleccionada ? "#ecfdf5" : fondoBase,
                              boxShadow: "1px 0 0 #f1f5f9",
                            }}
                          >
                            <input
                              type="checkbox"
                              checked={filaSeleccionada}
                              onChange={() => toggleFila(row.id)}
                              aria-label={`Seleccionar fila ${row.id}`}
                              style={{ width: 15, height: 15, accentColor: "#22c55e", cursor: "pointer" }}
                            />
                          </td>
                        );
                      }

                      return (
                        <td
                          key={`${row.id}-${h.key}`}
                          title={h.key === "documentos"
                            ? "Clic para ver y gestionar los documentos"
                            : CAMPOS_TABLA_SOLO_LECTURA.has(h.key)
                              ? `${valueForField(row, h.key)} · Solo lectura`
                              : `${valueForField(row, h.key)} · Doble clic para editar`}
                          onDoubleClick={() => void iniciarEdicion(row, h.key)}
                          style={{
                            padding: "10px 8px", borderBottom: "1px solid #f1f5f9", whiteSpace: "nowrap",
                            maxWidth: edicion?.id === row.id && h.key === "auditoria_documentos" ? 260 : 180,
                            overflow: edicion?.id === row.id && h.key === "auditoria_documentos" ? "visible" : "hidden",
                            textOverflow: "ellipsis",
                            position: edicion?.id === row.id && h.key === "auditoria_documentos" ? "relative" : "static",
                            zIndex: edicion?.id === row.id && h.key === "auditoria_documentos" ? 20 : "auto",
                            background: filaSeleccionada ? "#ecfdf5" : (edicion?.id === row.id && edicion?.campo === h.key ? "#fff7ed" : fondoBase),
                            cursor: CAMPOS_TABLA_SOLO_LECTURA.has(h.key) ? "default" : "cell",
                          }}>
                          {edicion?.id === row.id && edicion?.campo === h.key ? (() => {
                            const opcionesCelda = opcionesEditorCelda(h.key, edicion.row);
                            const propsComunes = {
                              autoFocus: true,
                              value: edicion.valor,
                              disabled: guardando,
                              onFocus: (e) => e.currentTarget.select?.(),
                              onChange: (e) => {
                                ultimoIntentoFallidoRef.current = null;
                                setEdicion((actual) => ({ ...actual, valor: e.target.value }));
                              },
                              onBlur: guardarEdicion,
                              onKeyDown: (e) => {
                                if (e.key === "Escape") {
                                  e.preventDefault();
                                  cancelarEdicion();
                                } else if (e.key === "Enter") {
                                  e.preventDefault();
                                  e.currentTarget.blur();
                                }
                              },
                              style: { width: "100%", minWidth: 150, boxSizing: "border-box", border: "1px solid #f97316", borderRadius: 6, padding: "6px 7px", fontSize: 11, outline: "none", background: "#fff" },
                            };
                            if (h.key === "auditoria_documentos") {
                              const seleccionados = valoresSeleccionMultiple(edicion.valor);
                              const opciones = [...new Set([...OPCIONES_AUDITORIA_DOCUMENTOS, ...seleccionados])];
                              return (
                                <div
                                  style={{ width: 240, minWidth: 240 }}
                                  onBlur={(e) => {
                                    if (!e.currentTarget.contains(e.relatedTarget)) void guardarEdicion();
                                  }}
                                  onKeyDown={(e) => {
                                    if (e.key === "Escape") {
                                      e.preventDefault();
                                      cancelarEdicion();
                                    }
                                  }}
                                >
                                  <SelectMultiple
                                    valores={seleccionados}
                                    opciones={opciones}
                                    disabled={guardando}
                                    onChange={(valores) => {
                                      ultimoIntentoFallidoRef.current = null;
                                      setEdicion((actual) => ({ ...actual, valor: valores.join(", ") }));
                                    }}
                                  />
                                </div>
                              );
                            }
                            return opcionesCelda ? (
                              <select {...propsComunes}>
                                <option value="">Sin valor</option>
                                {opcionesCelda.map((opcion) => <option key={opcion} value={opcion}>{opcion}</option>)}
                              </select>
                            ) : (
                              <input
                                {...propsComunes}
                                type={tipoEditorCelda(h.key)}
                              />
                            );
                          })() : h.key === "documentos"
                            ? <CeldaDocumentos row={row} onAbrir={setGaleriaId} />
                            : <CeldaRegistro row={row} campo={h.key} textoVacio={h.key === "estatus_regularizacion" ? "SIN REVISAR" : undefined} />}
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
      {!loading && rows.length > 0 && (
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, flexWrap: "wrap", padding: "10px 12px", background: "#f8fafc", borderTop: "1px solid #e5e7eb", fontSize: 12, color: "#475569" }}>
          <span style={{ fontWeight: 700 }}>
            Mostrando {(paginaActual - 1) * tamanoPagina + 1}–{Math.min(paginaActual * tamanoPagina, rows.length)} de {rows.length} registros
          </span>
          <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <label style={{ fontWeight: 700 }}>
              Filas:{" "}
              <select value={tamanoPagina} onChange={(e) => { setTamanoPagina(Number(e.target.value)); setPagina(1); }} style={{ padding: "5px 6px", borderRadius: 8, border: "1px solid #dbe4f0", fontSize: 12 }}>
                {OPCIONES_TAMANO_PAGINA.map((n) => <option key={n} value={n}>{n}</option>)}
              </select>
            </label>
            {[
              { txt: "«", ir: 1, off: paginaActual === 1 },
              { txt: "‹ Anterior", ir: paginaActual - 1, off: paginaActual === 1 },
            ].map((b) => (
              <button key={b.txt} type="button" disabled={b.off} onClick={() => setPagina(b.ir)} style={{ padding: "5px 10px", borderRadius: 8, border: "1px solid #dbe4f0", background: b.off ? "#f1f5f9" : "#fff", color: b.off ? "#94a3b8" : "#1d4ed8", fontWeight: 800, cursor: b.off ? "default" : "pointer" }}>{b.txt}</button>
            ))}
            <span style={{ fontWeight: 800, padding: "0 6px" }}>Página {paginaActual} de {totalPaginas}</span>
            {[
              { txt: "Siguiente ›", ir: paginaActual + 1, off: paginaActual === totalPaginas },
              { txt: "»", ir: totalPaginas, off: paginaActual === totalPaginas },
            ].map((b) => (
              <button key={b.txt} type="button" disabled={b.off} onClick={() => setPagina(b.ir)} style={{ padding: "5px 10px", borderRadius: 8, border: "1px solid #dbe4f0", background: b.off ? "#f1f5f9" : "#fff", color: b.off ? "#94a3b8" : "#1d4ed8", fontWeight: 800, cursor: b.off ? "default" : "pointer" }}>{b.txt}</button>
            ))}
          </div>
        </div>
      )}
      {galeriaId && (
        <GaleriaDocumentosRegistro
          registroId={galeriaId}
          puedeEditar={puedeEditar}
          onGuardarDocumento={onGuardarCelda}
          onCerrar={() => setGaleriaId(null)}
        />
      )}
    </div>
  );
}, (anterior, siguiente) =>
  anterior.loading === siguiente.loading &&
  anterior.rows === siguiente.rows &&
  anterior.headers === siguiente.headers &&
  anterior.puedeEditar === siguiente.puedeEditar &&
  anterior.onGuardarCelda === siguiente.onGuardarCelda &&
  anterior.onVerDetalle === siguiente.onVerDetalle &&
  anterior.fondoFila === siguiente.fondoFila &&
  anterior.alertasPorId === siguiente.alertasPorId &&
  anterior.onVerAlerta === siguiente.onVerAlerta
);

// ── Estado inicial de los filtros (las claves son los query params del API) ──
const FILTROS_VACIOS = {
  fechaDesde: "", fechaHasta: "",
  activacionDesde: "", activacionHasta: "",
  agendaDesde: "", agendaHasta: "",
  login: "",
  estatusNetlife: "",
  terceraEdad: "",
  estatusRegularizacion: "",
};

function rangoMesActualEC() {
  const hoy = fechaCalendarioEC(new Date());
  return {
    fechaDesde: hoy ? `${hoy.slice(0, 7)}-01` : "",
    fechaHasta: hoy || "",
  };
}

function filtrosFechaMesActualEC() {
  const rango = rangoMesActualEC();
  return {
    ...rango,
    activacionDesde: rango.fechaDesde,
    activacionHasta: rango.fechaHasta,
  };
}

const estilosFiltro = {
  campo: { display: "flex", flexDirection: "column", gap: 5, minWidth: 0 },
  label: { fontSize: 10, fontWeight: 800, letterSpacing: ".08em", color: "#64748b", textTransform: "uppercase" },
  ctl: { padding: "8px 10px", borderRadius: 10, border: "1px solid #dbe4f0", fontSize: 12, outline: "none", background: "#fff", color: "#0f172a", width: "100%", boxSizing: "border-box" },
  rango: { display: "grid", gridTemplateColumns: "minmax(0, 1fr) auto minmax(0, 1fr)", alignItems: "center", gap: 8, minWidth: 0 },
  guion: { color: "#94a3b8", fontSize: 12 },
};

function CampoSelect({ label, valor, onChange, opciones, placeholder = "Todos" }) {
  return (
    <div style={estilosFiltro.campo}>
      <label style={estilosFiltro.label}>{label}</label>
      <select style={estilosFiltro.ctl} value={valor} onChange={(e) => onChange(e.target.value)}>
        <option value="">{placeholder}</option>
        {opciones.map((o) => <option key={o} value={o}>{o}</option>)}
      </select>
    </div>
  );
}

function SelectMultiple({ valores, opciones, onChange, disabled = false }) {
  const seleccionados = valoresSeleccionMultiple(valores);
  const etiqueta = seleccionados.length
    ? seleccionados.join(", ")
    : "Seleccionar documentos...";

  const alternar = (valor) => {
    const siguiente = seleccionados.includes(valor)
      ? seleccionados.filter((item) => item !== valor)
      : [...seleccionados, valor];
    onChange(siguiente);
  };

  return (
    <details
      style={{ position: "relative", width: "100%" }}
      onClick={(e) => {
        if (disabled) e.preventDefault();
      }}
    >
      <summary
        title={seleccionados.join(", ")}
        style={{
          width: "100%", minHeight: 39, padding: "10px 34px 10px 12px",
          borderRadius: 8, border: "1px solid #dbe4f0", background: disabled ? "#f8fafc" : "#fff",
          color: seleccionados.length ? "#111827" : "#64748b", fontSize: 12,
          cursor: disabled ? "not-allowed" : "pointer", boxSizing: "border-box",
          whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis",
          listStyle: "none", position: "relative",
        }}
      >
        {etiqueta}
        <span aria-hidden="true" style={{ position: "absolute", right: 12, top: 9, color: "#64748b" }}>⌄</span>
      </summary>

      {!disabled && (
        <div style={{
          position: "absolute", zIndex: 30, top: "calc(100% + 5px)", left: 0, right: 0,
          maxHeight: 260, overflowY: "auto", padding: 8, background: "#fff",
          border: "1px solid #dbe4f0", borderRadius: 10,
          boxShadow: "0 14px 32px rgba(15,23,42,.16)",
        }}>
          {opciones.map((valor) => (
            <label
              key={valor}
              style={{
                display: "flex", alignItems: "center", gap: 9, padding: "8px 9px",
                borderRadius: 7, cursor: "pointer", fontSize: 12, color: "#334155",
                background: seleccionados.includes(valor) ? "#eff6ff" : "transparent",
              }}
            >
              <input
                type="checkbox"
                checked={seleccionados.includes(valor)}
                onChange={() => alternar(valor)}
                style={{ width: 15, height: 15, accentColor: "#0ea5e9" }}
              />
              <span>{valor}</span>
            </label>
          ))}
        </div>
      )}
    </details>
  );
}

function CampoRangoFecha({ label, desde, hasta, onDesde, onHasta }) {
  return (
    <div style={estilosFiltro.campo}>
      <label style={estilosFiltro.label}>{label}</label>
      <div style={estilosFiltro.rango}>
        <input type="date" aria-label={`${label} desde`} style={{ ...estilosFiltro.ctl, minWidth: 0 }} value={desde} onChange={(e) => onDesde(e.target.value)} />
        <span style={estilosFiltro.guion}>–</span>
        <input type="date" aria-label={`${label} hasta`} style={{ ...estilosFiltro.ctl, minWidth: 0 }} value={hasta} onChange={(e) => onHasta(e.target.value)} />
      </div>
    </div>
  );
}

function HistorialCambiosEstado({ valor }) {
  const eventos = useMemo(() => {
    let lista = [];
    if (Array.isArray(valor)) lista = valor;
    else if (valor) {
      try {
        const parsed = JSON.parse(valor);
        lista = Array.isArray(parsed) ? parsed : [];
      } catch {
        lista = [];
      }
    }

    // Compatibilidad con el historial anterior, que guardaba un cambio simple
    // como { fecha, estatus_anterior, estatus_nuevo }.
    return lista.map((evento) => {
      if (Array.isArray(evento?.cambios)) return evento;
      if (Object.prototype.hasOwnProperty.call(evento || {}, "estatus_nuevo")) {
        return {
          ...evento,
          fecha_hora: evento.fecha_hora || evento.fecha,
          cambios: [{
            campo: evento.campo || "netlife_estatus_real",
            anterior: evento.estatus_anterior ?? null,
            nuevo: evento.estatus_nuevo ?? null,
          }],
        };
      }
      return { ...evento, cambios: [] };
    });
  }, [valor]);

  const formatearMomento = (fecha) => {
    if (!fecha) return "Fecha no disponible";
    const d = new Date(fecha);
    if (Number.isNaN(d.getTime())) return String(fecha);
    return new Intl.DateTimeFormat("es-EC", {
      timeZone: "America/Guayaquil",
      dateStyle: "medium",
      timeStyle: "medium",
    }).format(d);
  };

  return (
    <section style={{ background: "#fff", border: "1px solid #dbeafe", borderRadius: 14, padding: 18, marginBottom: 14 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 14, paddingBottom: 10, borderBottom: "1px solid #eff6ff" }}>
        <span aria-hidden="true" style={{ width: 28, height: 28, borderRadius: 8, display: "grid", placeItems: "center", background: "#eff6ff", color: "#2563eb" }}>↺</span>
        <div>
          <h4 style={{ margin: 0, fontSize: 13, fontWeight: 900, color: "#0f172a" }}>Historial de cambios</h4>
          <div style={{ marginTop: 2, fontSize: 11, color: "#64748b" }}>Solo lectura - generado automaticamente por el sistema</div>
        </div>
        <span style={{ marginLeft: "auto", fontSize: 11, fontWeight: 800, color: "#1d4ed8", background: "#eff6ff", borderRadius: 999, padding: "3px 9px" }}>{eventos.length}</span>
      </div>

      {eventos.length === 0 ? (
        <div style={{ padding: "14px 16px", borderRadius: 10, background: "#f8fafc", color: "#64748b", fontSize: 12 }}>
          Este registro todavía no tiene cambios auditados.
        </div>
      ) : (
        <div style={{ display: "grid", gap: 10 }}>
          {[...eventos].reverse().map((evento, indice) => {
            const cambios = Array.isArray(evento?.cambios)
              ? evento.cambios.filter(cambioVisibleHistorial)
              : [];
            const usuarioEvento = evento?.usuario || evento?.username || evento?.login_usuario || evento?.modificado_por || "";
            const nombre = evento?.nombre_usuario || evento?.usuario_nombre || evento?.nombreUsuario || usuarioEvento || (evento?.usuario_id ? `Usuario #${evento.usuario_id}` : "Historial anterior — usuario no registrado");
            const login = usuarioEvento && usuarioEvento !== nombre ? `@${usuarioEvento}` : "";
            const meta = [login, evento?.perfil_usuario, evento?.empresa_usuario].filter(Boolean).join(" · ");
            return (
              <article key={`${evento?.fecha_hora || "sin-fecha"}-${indice}`} style={{ border: "1px solid #e2e8f0", borderRadius: 12, padding: 13, background: "#fcfdff" }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 12, flexWrap: "wrap" }}>
                  <div>
                    <div style={{ fontSize: 12.5, fontWeight: 900, color: "#0f172a" }}>{nombre}</div>
                    {meta && <div style={{ marginTop: 2, fontSize: 10.5, color: "#64748b" }}>{meta}</div>}
                  </div>
                  <time style={{ fontSize: 11, fontWeight: 700, color: "#475569", background: "#f1f5f9", borderRadius: 8, padding: "4px 8px" }}>
                    {formatearMomento(evento?.fecha_hora)}
                  </time>
                </div>
                <div style={{ display: "grid", gap: 7, marginTop: 11 }}>
                  {cambios.map((cambio, cambioIndice) => (
                    <div key={`${cambio?.campo || "estado"}-${cambioIndice}`} style={{ display: "grid", gridTemplateColumns: "minmax(130px, .8fr) minmax(0, 1fr) auto minmax(0, 1fr)", alignItems: "center", gap: 8, fontSize: 11.5 }}>
                      <strong style={{ color: "#334155" }}>
                        {FIELD_LABELS[cambio?.campo] || String(cambio?.campo || "Estado").replace(/_/g, " ").toUpperCase()}
                        {cambio?.accion ? ` · ${cambio.accion}` : cambio?.reafirmacion ? " · REAFIRMACIÓN" : ""}
                      </strong>
                      <span style={{ padding: "5px 8px", borderRadius: 7, background: "#fef2f2", color: "#991b1b", whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{valorVisibleHistorial(cambio?.campo, cambio?.anterior)}</span>
                      <span aria-hidden="true" style={{ color: "#94a3b8", fontWeight: 900 }}>→</span>
                      <span style={{ padding: "5px 8px", borderRadius: 7, background: "#ecfdf5", color: "#065f46", fontWeight: 800, whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{valorVisibleHistorial(cambio?.campo, cambio?.nuevo)}</span>
                    </div>
                  ))}
                </div>
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}

function PanelRegistros({ onVolver, idInicial, fechaFija, sinFiltroFechaInicial = false, etiquetaContexto, soloDetalle = false, empresa, onCambiarEmpresa, puedeEditar = false, camposEditablesPermitidos = null, modoDetalle = "general" }) {
  const [rows, setRows] = useState([]);
  const [catalogoPlanes, setCatalogoPlanes] = useState([]);
  const [segmentoPlanDetalle, setSegmentoPlanDetalle] = useState("");
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [selectedId, setSelectedId] = useState(null);
  const [detail, setDetail] = useState(initialDetail);
  const [saving, setSaving] = useState(false);
  const [alert, setAlert] = useState(null);
  const [avisoFechaEstatus, setAvisoFechaEstatus] = useState("");
  const [campoFechaConError, setCampoFechaConError] = useState("");
  const [showModal, setShowModal] = useState(false);
  const [detailOriginal, setDetailOriginal] = useState({});
  const [reafirmarEstadoNetlife, setReafirmarEstadoNetlife] = useState(false);
  const [paginaTabla, setPaginaTabla] = useState(1);
  // Alertas del informe diario Netlife (cruce por login).
  const { alertas: alertasInforme, biometrico: biometricoInforme, carga: cargaInforme } = useAlertasInformeNetlife();
  const [filtroAlertas, setFiltroAlertas] = useState("");
  // Biométrico según el informe Netlife: SI / NO / - (sin dato).
  const [filtroBiometrico, setFiltroBiometrico] = useState("");
  const [alertaAbierta, setAlertaAbierta] = useState(null);
  const verAlerta = useCallback((row, lista) => setAlertaAbierta({ row, lista }), []);
  const solicitudDetalleRef = useRef(0);
  const campoDetallePendienteRef = useRef(null);
  const FILAS_POR_PAGINA = 200;

  // ── FILTROS ────────────────────────────────────────────────────────────
  // El buscador de texto se mantiene igual; estos se suman.
  // Cuando se entra desde el explorador de fechas (Año → Mes → Día), el día
  // elegido llega como `fechaFija` y se precarga en el filtro de rango. El
  // backend ya sabe filtrar por fechaDesde/fechaHasta, así que no hace falta
  // filtrar en el navegador ni traer registros de más.
  const filtrosIniciales = fechaFija
    ? { ...FILTROS_VACIOS, fechaDesde: fechaFija, fechaHasta: fechaFija }
    : sinFiltroFechaInicial
      ? FILTROS_VACIOS
      : { ...FILTROS_VACIOS, ...filtrosFechaMesActualEC() };
  // `filtros` contiene lo que el usuario está editando. La consulta solamente
  // usa la copia aplicada al pulsar el botón Consultar.
  const [filtros, setFiltros] = useState(filtrosIniciales);
  const [filtrosAplicados, setFiltrosAplicados] = useState(filtrosIniciales);
  const [searchAplicada, setSearchAplicada] = useState("");
  const [opciones, setOpciones] = useState({ estatusNetlife: [], estatusRegularizacion: [], terceraEdad: [] });
  const llevarACampoConError = useCallback((campo) => {
    setCampoFechaConError(campo);
    window.setTimeout(() => {
      const contenedor = document.querySelector(`[data-detail-field="${CSS.escape(campo)}"]`);
      if (!contenedor) return;
      contenedor.scrollIntoView({ behavior: "smooth", block: "center" });
      contenedor.querySelector("input, select, textarea, button")?.focus({ preventScroll: true });
    }, 80);
  }, []);
  useEffect(() => {
    if (!campoFechaConError) return undefined;
    const timer = window.setTimeout(() => setCampoFechaConError(""), 5000);
    return () => window.clearTimeout(timer);
  }, [campoFechaConError]);
  const setFiltro = (k, v) => setFiltros((f) => ({ ...f, [k]: v }));
  const limpiarFiltros = () => {
    setSearch("");
    setSearchAplicada("");
    setFiltros(FILTROS_VACIOS);
    setFiltrosAplicados(FILTROS_VACIOS);
    setPaginaTabla(1);
  };
  const filtrosActivos = Object.values(filtros).filter(Boolean).length + (search.trim() ? 1 : 0);
  const consultar = () => {
    setSearchAplicada(search.trim());
    setFiltrosAplicados({ ...filtros });
    setPaginaTabla(1);
  };

  const token = localStorage.getItem("token");

  // Mismo catálogo mensual utilizado por NuevaVenta. El valor que se guarda
  // conserva el formato "TIPO — PLAN" que ya usa ese formulario.
  useEffect(() => {
    (async () => {
      try {
        const res = await fetch(`${API}/api/planes-catalogo`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        const json = await res.json();
        if (json.success && Array.isArray(json.data)) setCatalogoPlanes(json.data);
      } catch {
        // Los valores históricos permanecen visibles si falla el catálogo.
      }
    })();
  }, [token]);

  const opcionesPlanDetalle = useMemo(() => {
    const unicos = new Map();
    for (const item of catalogoPlanes) {
      const tipo = String(item?.tipo_plan || "").trim();
      const plan = String(item?.plan_base || "").trim();
      if (!tipo || !plan) continue;
      if (segmentoPlanDetalle && tipo.toUpperCase() !== segmentoPlanDetalle.toUpperCase()) continue;
      const valor = `${tipo} — ${plan}`;
      const matchVelocidad = plan.match(/(\d+(?:[.,]\d+)?)\s*(MBPS?|MEGAS?|GBPS?)/i);
      const velocidadCatalogo = String(item?.velocidad || "").trim();
      const velocidad = matchVelocidad
        ? `${matchVelocidad[1]} ${matchVelocidad[2]}`
        : (/\d/.test(velocidadCatalogo) ? velocidadCatalogo : "");
      if (!unicos.has(valor.toUpperCase())) unicos.set(valor.toUpperCase(), { valor, plan, velocidad, etiqueta: velocidad ? `${plan} · ${velocidad}` : plan });
    }
    const actual = String(detail?.plan_contratado_final || "").trim();
    if (actual && !unicos.has(actual.toUpperCase())) unicos.set(actual.toUpperCase(), { valor: actual, etiqueta: actual.split(" — ").slice(1).join(" — ") || actual });
    return [...unicos.values()];
  }, [catalogoPlanes, detail?.plan_contratado_final, segmentoPlanDetalle]);

  const segmentosPlanDetalle = useMemo(() => [...new Set(catalogoPlanes.map((item) => String(item?.tipo_plan || "").trim()).filter(Boolean))], [catalogoPlanes]);

  useEffect(() => {
    const valorGuardado = String(detail?.plan_contratado_final || "").trim();
    const normalizar = (valor) => String(valor || "")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/\s+/g, " ")
      .trim()
      .toUpperCase();

    // Formato nuevo: "SEGMENTO — PLAN".
    const tipoGuardado = valorGuardado.split(" — ")[0].trim();
    const segmentoDirecto = segmentosPlanDetalle.find(
      (tipo) => normalizar(tipo) === normalizar(tipoGuardado),
    );
    if (segmentoDirecto) {
      setSegmentoPlanDetalle(segmentoDirecto);
      return;
    }

    // Compatibilidad histórica: antes se guardaba únicamente plan_base.
    const coincidenciaCatalogo = catalogoPlanes.find(
      (item) => normalizar(item?.plan_base) === normalizar(valorGuardado),
    );
    setSegmentoPlanDetalle(String(coincidenciaCatalogo?.tipo_plan || "").trim());
    if (coincidenciaCatalogo) {
      setDetail((prev) => ({
        ...prev,
        plan_contratado: prev.plan_contratado || String(coincidenciaCatalogo.tipo_plan || "").trim(),
        velocidad_plan: prev.velocidad_plan || (() => {
          const plan = String(coincidenciaCatalogo.plan_base || "");
          const match = plan.match(/(\d+(?:[.,]\d+)?)\s*(MBPS?|MEGAS?|GBPS?)/i);
          const catalogo = String(coincidenciaCatalogo.velocidad || "").trim();
          return match ? `${match[1]} ${match[2]}` : (/\d/.test(catalogo) ? catalogo : "");
        })(),
      }));
    }
  }, [selectedId, detail?.plan_contratado_final, segmentosPlanDetalle, catalogoPlanes]);

  const opcionesEmpaquetadoDetalle = useMemo(() => {
    const planActual = String(detail?.plan_contratado_final || "").trim().toUpperCase();
    const unicos = new Map();
    for (const item of catalogoPlanes) {
      const tipo = String(item?.tipo_plan || "").trim();
      const plan = String(item?.plan_base || "").trim();
      const valorPlan = `${tipo} — ${plan}`.toUpperCase();
      // Compatibilidad con registros antiguos que guardaron solo plan_base.
      if (planActual !== valorPlan && planActual !== plan.toUpperCase()) continue;
      const empaquetado = String(item?.empaquetado || "").trim();
      if (empaquetado && !unicos.has(empaquetado.toUpperCase())) {
        unicos.set(empaquetado.toUpperCase(), empaquetado);
      }
    }
    const actual = String(detail?.servicios_digitales || "").trim();
    if (actual && !unicos.has(actual.toUpperCase())) unicos.set(actual.toUpperCase(), actual);
    return [...unicos.values()];
  }, [catalogoPlanes, detail?.plan_contratado_final, detail?.servicios_digitales]);

  // Igual que NuevaVenta: cuando un plan solo admite un empaquetado, se
  // selecciona automáticamente para evitar una elección redundante.
  useEffect(() => {
    if (detail?.plan_contratado_final && !detail?.servicios_digitales && opcionesEmpaquetadoDetalle.length === 1) {
      setDetail((prev) => ({ ...prev, servicios_digitales: opcionesEmpaquetadoDetalle[0] }));
    }
  }, [detail?.plan_contratado_final, detail?.servicios_digitales, opcionesEmpaquetadoDetalle]);

  const fetchRows = async (q = "", f = filtros) => {
    try {
      setLoading(true);
      const p = new URLSearchParams();
      if (q) p.set("buscar", q);
      p.set("limit", "sin_limite");
      p.set("vista", "lista");
      // Este panel muestra rows.length y no consume el total de otra consulta.
      p.set("includeTotal", "false");
      Object.entries(f || {}).forEach(([k, v]) => { if (v) p.set(k, v); });
      if (empresa && empresa !== "TODOS") p.set("empresa", empresa);   // ← NUEVO
      const qs = p.toString() ? `?${p.toString()}` : "";
      const res = await fetch(`${API}/api/backoffice${qs}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const json = await res.json();
      if (!json.success) throw new Error(json.error || "Error al cargar registros");
      setRows((json.data || []).map(normalizarRegistro));
      if ((json.data || []).length) {
        // Conserva el registro que el usuario ya seleccionó aunque esta
        // petición de listado haya comenzado antes de hacer clic en él.
        setSelectedId((actual) => actual ?? json.data[0].id);
      }
    } catch (e) {
      setAlert({ type: "error", msg: e.message || "Error al cargar la vista" });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchRows(searchAplicada, filtrosAplicados);
    // Los filtros editables no son dependencias: cambiar un campo no consulta.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchAplicada, filtrosAplicados, empresa]);

  const guardarCelda = useCallback(async (id, campo, valor) => {
    try {
      setAlert(null);
      const registroActual = rows.find((row) => String(row.id) === String(id)) || {};
      const registroPropuesto = { ...registroActual, [campo]: valor };
      const mensajeValidacion = validarFechaRequeridaPorEstatus(registroPropuesto);
      if (mensajeValidacion) {
        setAvisoFechaEstatus(mensajeValidacion);
        const campoRequerido = String(registroPropuesto.netlife_estatus_real || "").trim().toUpperCase() === "ACTIVO"
          ? "fecha_activacion_netlife"
          : "fecha_agenda";
        fetchDetail(id, campoRequerido);
        return false;
      }
      const valorEnviar = campo === "estatus_regularizacion" && valor === "SIN REVISAR"
        ? ""
        : normalizarValorFechaHoraGuardar(campo, valor);
      const res = await fetch(`${API}/api/backoffice/${id}`, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ [campo]: valorEnviar }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) {
        throw new Error(json.error || `No se pudo guardar ${FIELD_LABELS[campo] || campo}`);
      }

      const actualizado = normalizarRegistro(json.data);
      setRows((actuales) => actuales.map((row) => (
        String(row.id) === String(id) ? { ...row, ...actualizado } : row
      )));
      setAlert(resultadoBienvenida(json, `${FIELD_LABELS[campo] || campo} actualizado correctamente`));
      return true;
    } catch (error) {
      setAlert({ type: "error", msg: error.message || "No se pudo guardar el cambio" });
      return false;
    }
  }, [token, rows]);

  // Opciones reales de los combos (una sola vez al montar)
  useEffect(() => {
    (async () => {
      try {
        const res = await fetch(`${API}/api/backoffice/opciones`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        const json = await res.json();
        if (json.success) setOpciones(json.data);
      } catch { /* si falla, los combos quedan vacíos y se puede filtrar igual por fecha/login */ }
    })();
  }, []);

  const fetchDetail = async (id, campo = null) => {
    const solicitudActual = ++solicitudDetalleRef.current;
    campoDetallePendienteRef.current = campo;
    setSelectedId(Number(id));
    try {
      const res = await fetch(`${API}/api/backoffice/${id}`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      const json = await res.json();
      // Una respuesta anterior nunca debe reemplazar un detalle abierto después.
      if (solicitudActual !== solicitudDetalleRef.current) return;
      if (json.success) {
        const normalizado = normalizarRegistro(json.data);
        setDetail(normalizado);
        setDetailOriginal(normalizado); // Copia original para comparar
        setReafirmarEstadoNetlife(false);
        setShowModal(true);
      } else {
        setAlert({ type: "error", msg: json.error || "No se pudo cargar el registro" });
      }
    } catch (e) {
      console.error(e);
      setAlert({ type: "error", msg: "Error al cargar el registro" });
    }
  };

  useEffect(() => {
    if (!showModal || !detail || !campoDetallePendienteRef.current) return;
    const campo = campoDetallePendienteRef.current;
    campoDetallePendienteRef.current = null;
    setCampoFechaConError(campo);
    const timer = setTimeout(() => {
      const contenedor = document.querySelector(`[data-detail-field="${CSS.escape(campo)}"]`);
      if (!contenedor) return;
      contenedor.scrollIntoView({ behavior: "smooth", block: "center" });
      const control = contenedor.querySelector("input, select, textarea, button");
      control?.focus({ preventScroll: true });
    }, 80);
    return () => clearTimeout(timer);
  }, [showModal, detail]);

  const closeModal = () => {
    solicitudDetalleRef.current += 1;
    setShowModal(false);
    setSelectedId(null);
    setDetail(null);
    setDetailOriginal({});
    setReafirmarEstadoNetlife(false);
    setAlert(null);

    // En Validación/Welcome el detalle vive dentro del tablero.
    // Al cerrar debemos desmontar PanelRegistros para que el tablero
    // vuelva a quedar totalmente clickeable y el mismo registro pueda
    // abrirse nuevamente todas las veces que sea necesario.
    if (soloDetalle) {
      onVolver?.();
    }
  };

  // Cuando se abre el detalle desde un módulo mediante idInicial,
  // el detalle de ese registro se abre solo. Se ejecuta una única vez por id
  // para no reabrir el modal cada vez que el componente se vuelve a renderizar.
  const idAbiertoRef = useRef(null);
  useEffect(() => {
    if (!idInicial) return;
    if (idAbiertoRef.current === idInicial) return;
    idAbiertoRef.current = idInicial;
    setSelectedId(Number(idInicial));
    fetchDetail(idInicial, tomarCampoDetalle());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [idInicial]);

  // Columnas de la tabla. "completa" = todas las de envios_ventas.
  // Se arma sobre las claves que REALMENTE vienen del backend, para que si
  // mañana se agrega una columna a la tabla aparezca sola, sin tocar código.
  const tableHeaders = useMemo(() => {
    const columnas = [];
    let documentosAgregado = false;
    COLUMNAS_TABLAS_BACKOFFICE.forEach((key) => {
      if (esCampoDocumento(key)) {
        // Las 8 columnas de documentos se juntan en una sola.
        if (!documentosAgregado) {
          columnas.push({ key: "documentos", label: "DOCUMENTOS" });
          documentosAgregado = true;
        }
        return;
      }
      columnas.push({ key, label: ETIQUETAS_TABLA_REGISTROS[key] || FIELD_LABELS[key] || key.replace(/_/g, " ").toUpperCase() });
    });
    columnas.unshift({ key: "__ver__", label: "" }, { key: "__seleccion__", label: "SELECCIÓN" });
    return columnas;
  }, []);

  const editableFields = useMemo(() => [
    // Venta
    "codigo_asesor", "nombre_asesor_comercial", "fecha_registro_sistema", "id_bitrix", "distribuidor_autorizado",
    "supervisor", "origen_venta", "venta_nueva_o_reingreso", "turno",
    "nombre_atc", "clausulas", "lider_comercial",
    // Cliente
    "nombre_cliente_completo", "representante_legal", "numero_identificacion", "tipo_documento", "tipo_cliente", "genero_cliente",
    "estado_civil", "fecha_nacimiento", "email_cliente", "telf_celular_pin",
    "telf_celular_2", "telf_fijo", "aplica_descuento_3ra_edad",
    // Dirección / vivienda
    "provincia", "ciudad", "parroquia_barrio", "direccion_calles",
    "direccion_manzana_villa", "referencia_ubicacion", "coordenadas_gps",
    "tipo_vivienda", "regimen_vivienda",
    // Plan y servicios
    "plan_contratado_final", "plan_contratado", "velocidad_plan", "servicios_digitales", "tipo_contrato", "observacion_venta_original",
    // Pago y facturación
    "forma_pago", "banco", "tipo_cuenta", "detalle_bancario_ahorros", "valor_pago", "ciclo_facturacion",
    "costo_instalacion", "descuento_instalacion", "beneficios_adicionales",
    // Auditoría / regularización
    "estatus_regularizacion", "detalle_regularizacion", "gestion_atc", "fecha_regularizacion_atc",
    // Netlife
    "netlife_login", "netlife_estatus_real", "fecha_ingreso_telcos",
    "fecha_activacion_netlife", "novedades_atc", "errores_telcos", "estado_welcome",
    // Agendamiento
    "fecha_agenda", "franja_horaria_agendamiento",
    "auditoria_documentos", "auditado_por", "fecha_hora_regularizacion", "fecha_auditoria", "hora_auditoria", "inconsistencia_documental", "observacion_auditoria",
    // Documentos
    "links_documentos",
    ...CAMPOS_DOCUMENTO,
  ], []);

  // ── Agrupación del detalle en secciones ────────────────────────────────
  // Antes eran ~50 inputs seguidos en dos columnas, sin ningún corte: había
  // que leer etiqueta por etiqueta para encontrar un campo. Agrupados por
  // tema se ubican de un vistazo (Ley de proximidad).
  //
  // La sección "Otros datos" se calcula sola con lo que no quedó asignado,
  // así que si mañana se agrega un campo a editableFields NO desaparece del
  // formulario: aparece ahí hasta que se lo ubique en su grupo.
  const seccionesDetalle = useMemo(() => {
    const gruposGenerales = [
      {
        titulo: "Documentos",
        campos: ["links_documentos", ...CAMPOS_DOCUMENTO],
      },
      {
        titulo: "Pago y facturación",
        campos: [
          "forma_pago", "banco", "tipo_cuenta", "detalle_bancario_ahorros", "valor_pago",
          "ciclo_facturacion", "costo_instalacion", "descuento_instalacion", "beneficios_adicionales",
        ],
      },
      {
        titulo: "Plan y servicios",
        campos: [
          "plan_contratado_final", "plan_contratado", "velocidad_plan", "servicios_digitales", "tipo_contrato",
          "aplica_descuento_3ra_edad", "observacion_venta_original",
        ],
      },
      {
        titulo: "Cliente",
        campos: [
          "nombre_cliente_completo", "representante_legal", "tipo_documento",
          "numero_identificacion", "tipo_cliente", "genero_cliente", "estado_civil",
          "fecha_nacimiento", "email_cliente", "telf_celular_pin", "telf_celular_2",
          "telf_fijo", "aplica_descuento_3ra_edad",
        ],
      },
      {
        titulo: "Dirección y vivienda",
        campos: [
          "provincia", "ciudad", "parroquia_barrio", "direccion_calles",
          "direccion_manzana_villa", "referencia_ubicacion", "coordenadas_gps",
          "tipo_vivienda", "regimen_vivienda",
        ],
      },
      {
        titulo: "Netlife",
        campos: [
          "netlife_login", "netlife_estatus_real", "fecha_ingreso_telcos",
          "fecha_activacion_netlife", "novedades_atc", "estado_welcome",
        ],
      },
      {
        titulo: "Agendamiento",
        campos: ["fecha_agenda", "franja_horaria_agendamiento"],
      },
      {
        titulo: "Venta",
        campos: [
          "codigo_asesor", "nombre_asesor_comercial", "fecha_registro_sistema", "id_bitrix", "distribuidor_autorizado",
          "supervisor", "origen_venta", "venta_nueva_o_reingreso", "turno",
          "nombre_atc", "clausulas", "lider_comercial",
        ],
      },
      {
        titulo: "Auditoría y regularización",
        campos: [
          "estatus_regularizacion", "auditoria_documentos", "detalle_regularizacion",
          "auditado_por", "fecha_hora_regularizacion", "fecha_auditoria", "hora_auditoria", "fecha_regularizacion_atc", "gestion_atc",
        ],
      },
    ];

    const gruposPorModo = {
      agendamiento: [
        {
          titulo: "Netlife",
          campos: [
            "netlife_login", "netlife_estatus_real", "fecha_ingreso_telcos",
            "fecha_activacion_netlife", "novedades_atc", "estado_welcome",
          ],
        },
        {
          titulo: "Agendamiento",
          campos: ["fecha_agenda", "franja_horaria_agendamiento"],
        },
      ],
      auditoria: [
        {
          titulo: "Documentos y datos de contraste",
          campos: [
            ...CAMPOS_DOCUMENTO, "links_documentos", "coordenadas_gps", "id_bitrix",
            "codigo_asesor", "nombre_asesor_comercial", "lider_comercial",
            "nombre_cliente_completo", "tipo_documento",
            "numero_identificacion", "netlife_login",
          ],
        },
        {
          titulo: "Plan y servicios contratados",
          campos: [
            "plan_contratado_final", "plan_contratado", "velocidad_plan", "servicios_digitales", "tipo_contrato", "valor_pago",
            "ciclo_facturacion", "costo_instalacion", "descuento_instalacion",
            "aplica_descuento_3ra_edad", "observacion_venta_original",
          ],
        },
        {
          titulo: "Pago y facturación",
          campos: [
            "forma_pago", "banco", "tipo_cuenta", "detalle_bancario_ahorros",
            "beneficios_adicionales",
          ],
        },
        {
          titulo: "Auditoría y regularización",
          campos: [
            "estatus_regularizacion", "auditoria_documentos", "detalle_regularizacion",
            "auditado_por", "fecha_hora_regularizacion", "fecha_auditoria", "hora_auditoria", "fecha_regularizacion_atc", "gestion_atc",
          ],
        },
        { titulo: "Agendamiento", campos: ["fecha_agenda", "franja_horaria_agendamiento"] },
      ],
      welcome: [
        {
          titulo: "Cliente y servicio activo",
          campos: [
            "id_bitrix", "codigo_asesor", "nombre_cliente_completo", "numero_identificacion",
            "telf_celular_pin", "email_cliente", "netlife_login", "netlife_estatus_real",
            "fecha_activacion_netlife",
          ],
        },
        {
          titulo: "Plan y pago",
          campos: [
            "plan_contratado_final", "plan_contratado", "velocidad_plan", "servicios_digitales", "tipo_contrato", "forma_pago",
            "banco", "tipo_cuenta", "valor_pago", "ciclo_facturacion",
          ],
        },
        { titulo: "Resultado de Welcome", campos: ["estado_welcome", "novedades_atc", "observacion_venta_original"] },
        { titulo: "Agendamiento", campos: ["fecha_agenda", "franja_horaria_agendamiento"] },
      ],
      mesa: [
        { titulo: "Observación de seguimiento", campos: ["novedades_atc", "observacion_venta_original"] },
        {
          titulo: "Cliente y estado técnico",
          campos: [
            "id_bitrix", "codigo_asesor", "nombre_asesor_comercial", "nombre_cliente_completo", "numero_identificacion",
            "telf_celular_pin", "netlife_login", "netlife_estatus_real", "fecha_ingreso_telcos",
            "fecha_agenda", "franja_horaria_agendamiento", "fecha_activacion_netlife",
          ],
        },
        {
          titulo: "Plan y ubicación",
          campos: [
            "plan_contratado_final", "plan_contratado", "velocidad_plan", "servicios_digitales", "tipo_contrato", "provincia",
            "ciudad", "direccion_calles", "referencia_ubicacion", "coordenadas_gps",
          ],
        },
      ],
    };

    const grupos = gruposPorModo[modoDetalle] || gruposGenerales;

    return grupos
      .map((g) => ({
        ...g,
        campos: g.campos.filter((f) => {
          if (!editableFields.includes(f)) return false;
          const empresa = detail?.tipo_documento === "RUC EMPRESA";
          const juridico = detail?.tipo_cliente === "JURÍDICO";
          const pyme = normalizarEstado(detail?.plan_contratado) === "PYME"
            || normalizarEstado(detail?.plan_contratado_final).startsWith("PYME");
          if (f === "representante_legal") return empresa;
          if (["genero_cliente", "estado_civil"].includes(f)) return !empresa;
          if (["archivo_nombramiento", "archivo_registro_mercantil"].includes(f)) return pyme || (juridico && empresa);
          if (f === "archivo_ruc") return pyme || (juridico && ["RUC PERSONAL", "RUC EMPRESA"].includes(detail?.tipo_documento));
          if (f === "foto_cartel") return pyme;
          if (f === "archivo_planilla") return /^(SÍ|SI)(\s|$)/.test(detail?.aplica_descuento_3ra_edad || "");
          return true;
        }),
      }))
      .filter((g) => g.campos.length);
  }, [editableFields, detail?.tipo_documento, detail?.tipo_cliente, detail?.aplica_descuento_3ra_edad, detail?.plan_contratado, detail?.plan_contratado_final, modoDetalle]);

  const handleSave = async () => {
    if (!selectedId || !puedeEditar) return;

    const mensajeValidacion = validarFechaRequeridaPorEstatus(detail);
    if (mensajeValidacion) {
      setAvisoFechaEstatus(mensajeValidacion);
      llevarACampoConError(String(detail?.netlife_estatus_real || "").trim().toUpperCase() === "ACTIVO"
        ? "fecha_activacion_netlife"
        : "fecha_agenda");
      return;
    }

    setSaving(true);
    setAlert(null);

    try {
      const payload = {};

      const camposGuardables = camposEditablesPermitidos || editableFields;
      for (const campo of camposGuardables) {
        if (campo === "nombre_asesor_comercial") continue;
        let nuevo = detail?.[campo] ?? "";
        let viejo = detailOriginal?.[campo] ?? "";

        /*
         * Las fechas NO se convierten a mayúsculas.
         *
         * Ejemplo:
         * fecha_agenda = "2026-08-17"
         */
        if (
          typeof nuevo === "string" &&
          campo !== "auditoria_documentos" &&
          !esCampoDocumento(campo) &&
          !CAMPOS_FECHA.includes(campo)
        ) {
          nuevo = nuevo.toUpperCase();
        }

        // Los registros históricos pueden conservar mayúsculas/minúsculas de
        // Jotform. Aplicar la misma normalización al original evita reportar
        // como editados campos que el usuario nunca tocó.
        if (
          typeof viejo === "string" &&
          campo !== "auditoria_documentos" &&
          !esCampoDocumento(campo) &&
          !CAMPOS_FECHA.includes(campo)
        ) {
          viejo = viejo.toUpperCase();
        }

        if (campo === "estatus_regularizacion" && nuevo === "SIN REVISAR") {
          nuevo = "";
        }
        if (campo === "estatus_regularizacion" && viejo === "SIN REVISAR") {
          viejo = "";
        }

        if (nuevo !== viejo) {
          payload[campo] = nuevo;
        }
      }

      /*
       * ============================================================
       * AGENDAMIENTO
       * ============================================================
       *
       * Nos aseguramos de que fecha_agenda se envíe cuando realmente
       * fue modificada, incluso si en algún cambio futuro alguien
       * olvida agregarla a editableFields.
       */
      const fechaAgendaNueva = detail?.fecha_agenda ?? "";
      const fechaAgendaVieja = detailOriginal?.fecha_agenda ?? "";

      if (fechaAgendaNueva !== fechaAgendaVieja) {
        payload.fecha_agenda = fechaAgendaNueva;
      }

      const turnoNuevo = detail?.turno_agendado ?? "";
      const turnoViejo = detailOriginal?.turno_agendado ?? "";

      if (turnoNuevo !== turnoViejo) {
        payload.turno_agendado = turnoNuevo;
      }

      // Una reafirmación solo se envía cuando el usuario la solicita desde
      // el control de Estatus Netlife. Así DETENIDO -> DETENIDO queda en el
      // historial, pero editar otro campo no genera movimientos falsos.
      if (reafirmarEstadoNetlife && detail?.netlife_estatus_real) {
        payload.netlife_estatus_real = detail.netlife_estatus_real;
      }
      /*
       * Si no hay cambios, no hacemos PUT.
       */
      if (Object.keys(payload).length === 0) {
        setAlert({
          type: "success",
          msg: "No hay cambios que guardar",
        });

        setSaving(false);
        return;
      }

      /*
       * DEBUG:
       * Puedes ver exactamente qué está enviando el frontend.
       */
      console.log(
        "[BACKOFFICE] PUT payload:",
        JSON.stringify(payload, null, 2)
      );

      const res = await fetch(
        `${API}/api/backoffice/${selectedId}`,
        {
          method: "PUT",

          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
          },

          body: JSON.stringify(payload),
        }
      );

      /*
       * Intentamos leer JSON.
       */
      let json;

      try {
        json = await res.json();
      } catch {
        throw new Error(
          `El servidor respondió ${res.status} pero no devolvió JSON`
        );
      }

      console.log(
        "[BACKOFFICE] PUT response:",
        res.status,
        json
      );

      /*
       * IMPORTANTE:
       * Si el backend devuelve 400, ahora veremos el mensaje real.
       */
      if (!res.ok || !json.success) {
        throw new Error(
          json.error ||
          `Error ${res.status} al actualizar el registro`
        );
      }

      /*
       * Actualización correcta.
       */
      setAlert(resultadoBienvenida(json, "Registro actualizado correctamente"));

      /*
       * Recargamos ambos.
       */
      const registroActualizado = normalizarRegistro(json.data);
      setDetail(registroActualizado);
      setDetailOriginal(registroActualizado);
      setReafirmarEstadoNetlife(false);
      // No recargar la lista completa: conserva la posiciÃ³n vertical y
      // horizontal aunque el registro editado estÃ© al final de la tabla.
      setRows((actuales) => actuales.map((row) => (
        String(row.id) === String(selectedId) ? { ...row, ...registroActualizado } : row
      )));

    } catch (e) {

      console.error(
        "[BACKOFFICE] Error actualizando registro:",
        e
      );

      setAlert({
        type: "error",
        msg: e.message || "Error al guardar",
      });

    } finally {
      setSaving(false);
    }
  };

  // Todos los registros permanecen disponibles para exportar y actualizar,
  // pero React solo construye 200 filas a la vez. Esto evita montar decenas
  // de miles de nodos DOM y mantiene fluido el scroll y la ediciÃ³n.
  const rowsVista = useMemo(() => {
    if (!filtroAlertas && !filtroBiometrico) return rows;
    const conAlerta = (r) => (alertasInforme[r.id] || alertasInforme[String(r.id)] || []).length > 0;
    return rows.filter((r) => {
      if (filtroAlertas && (filtroAlertas === "SI" ? !conAlerta(r) : conAlerta(r))) return false;
      if (filtroBiometrico && (biometricoInforme[r.id] || biometricoInforme[String(r.id)]) !== filtroBiometrico) return false;
      return true;
    });
  }, [rows, filtroAlertas, filtroBiometrico, alertasInforme, biometricoInforme]);
  const totalPaginasTabla = Math.max(1, Math.ceil(rowsVista.length / FILAS_POR_PAGINA));
  const rowsPagina = useMemo(() => {
    const inicio = (paginaTabla - 1) * FILAS_POR_PAGINA;
    return rowsVista.slice(inicio, inicio + FILAS_POR_PAGINA);
  }, [rowsVista, paginaTabla]);

  useEffect(() => {
    setPaginaTabla((pagina) => Math.min(pagina, totalPaginasTabla));
  }, [totalPaginasTabla]);

  return (
    <div className="bo-page" style={{ padding: 18, background: "#f3f4f6", minHeight: "100vh", color: "#0f172a" }}>
      <AvisoFechaEstatus mensaje={avisoFechaEstatus} onCerrar={() => setAvisoFechaEstatus("")} />
      <div className="bo-shell" style={{ background: "#fff", borderRadius: 16, boxShadow: "0 12px 40px rgba(15, 23, 42, 0.08)", overflow: "hidden" }}>
        {!soloDetalle && (
          <>
            <div className="bo-header" style={{ padding: 18, borderBottom: "1px solid #e5e7eb", background: "linear-gradient(135deg,#f8fafc,#eef2ff)" }}>
              <div className="bo-toolbar" style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
                <div>
                  <button
                    onClick={onVolver}
                    style={{ display: "inline-flex", alignItems: "center", gap: 6, marginBottom: 10, background: "#fff", border: "1px solid #dbe4f0", borderRadius: 999, padding: "6px 14px", fontSize: 12, fontWeight: 800, color: "#4f46e5", cursor: "pointer" }}
                  >
                    ← Volver a Backoffice
                  </button>
                  <div style={{ fontSize: 11, fontWeight: 800, letterSpacing: "0.18em", color: "#4f46e5", textTransform: "uppercase" }}>Backoffice · Registros</div>
                  <h2 style={{ margin: "8px 0 0", fontSize: 26, fontWeight: 900, color: "#111827" }}>
                    {etiquetaContexto || "Todos los registros"}
                  </h2>
                </div>
                {onCambiarEmpresa && <FiltroEmpresa valor={empresa} onCambiar={onCambiarEmpresa} />}
                <div style={{ background: "#eff6ff", border: "1px solid #bfdbfe", borderRadius: 999, padding: "8px 14px", fontSize: 12, fontWeight: 700, color: "#1d4ed8" }}>
                  {rows.length} registros
                </div>
              </div>
            </div>

            <div style={{ display: "flex", gap: 18, padding: 18, minHeight: 760 }}>
              <div style={{ flex: 1, border: "1px solid #e5e7eb", borderRadius: 14, overflow: "hidden", background: "#fff" }}>
                <div className="bo-filter-row" style={{ display: "flex", alignItems: "center", gap: 10, padding: 14, background: "#f8fafc", borderBottom: "1px solid #e5e7eb", flexWrap: "wrap" }}>
                  <input
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Buscar por asesor, cliente, ID, CI..."
                    style={{ flex: 1, padding: "10px 12px", borderRadius: 10, border: "1px solid #dbe4f0", fontSize: 13, outline: "none" }}
                  />
                  <BotonDescargaExcel
                    onClick={() => exportarAExcel(rows, `Reporte_Registros_${empresa || "Todos"}`)}
                    color="#0284c7" fondo="#f0f9ff" borde="#bae6fd"
                  />
                  <button
                    onClick={() => fetchRows(searchAplicada, filtrosAplicados)}
                    style={{ padding: "10px 14px", borderRadius: 10, border: "1px solid #c7d2fe", background: "#eef2ff", color: "#3730a3", fontWeight: 700, cursor: "pointer" }}
                  >
                    Refrescar
                  </button>
                </div>

                {/* ── FILTROS ──────────────────────────────────────────────── */}
                <div style={{ padding: 14, background: "#fff", borderBottom: "1px solid #e5e7eb" }}>
                  <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(190px, 1fr))", gap: 12 }}>
                    <CampoRangoFecha
                      label="Fecha de registro"
                      desde={filtros.fechaDesde} hasta={filtros.fechaHasta}
                      onDesde={(v) => setFiltro("fechaDesde", v)} onHasta={(v) => setFiltro("fechaHasta", v)}
                    />
                    <CampoRangoFecha
                      label="Fecha de activación"
                      desde={filtros.activacionDesde} hasta={filtros.activacionHasta}
                      onDesde={(v) => setFiltro("activacionDesde", v)} onHasta={(v) => setFiltro("activacionHasta", v)}
                    />
                    <CampoRangoFecha
                      label="Fecha de agendamiento"
                      desde={filtros.agendaDesde} hasta={filtros.agendaHasta}
                      onDesde={(v) => setFiltro("agendaDesde", v)} onHasta={(v) => setFiltro("agendaHasta", v)}
                    />
                    <div style={estilosFiltro.campo}>
                      <label style={estilosFiltro.label}>Login Netlife</label>
                      <input
                        style={estilosFiltro.ctl}
                        value={filtros.login}
                        onChange={(e) => setFiltro("login", e.target.value)}
                        placeholder="Login o parte del login"
                      />
                    </div>
                    <CampoSelect
                      label="Estatus Netlife"
                      valor={filtros.estatusNetlife}
                      onChange={(v) => setFiltro("estatusNetlife", v)}
                      opciones={ESTATUS_NETLIFE}
                    />
                    <CampoSelect
                      label="Estatus regularización"
                      valor={filtros.estatusRegularizacion}
                      onChange={(v) => setFiltro("estatusRegularizacion", v)}
                      opciones={opciones.estatusRegularizacion}
                    />
                    <CampoSelect
                      label="Tercera edad"
                      valor={filtros.terceraEdad}
                      onChange={(v) => setFiltro("terceraEdad", v)}
                      opciones={opciones.terceraEdad}
                    />
                    <CampoSelect
                      label={`Alertas${cargaInforme ? ` (informe ${cargaInforme.fecha_corte})` : ""}`}
                      valor={filtroAlertas}
                      onChange={(v) => { setFiltroAlertas(v); setPaginaTabla(1); }}
                      opciones={["SI", "NO"]}
                    />
                    <CampoSelect
                      label="Biométrico Netlife"
                      valor={filtroBiometrico}
                      onChange={(v) => { setFiltroBiometrico(v); setPaginaTabla(1); }}
                      opciones={["SI", "NO", "-"]}
                    />
                  </div>

                  <div style={{ marginTop: 12, display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
                    <button
                      type="button"
                      onClick={consultar}
                      disabled={loading}
                      style={{ padding: "8px 18px", borderRadius: 10, border: "1px solid #2563eb", background: loading ? "#93c5fd" : "#2563eb", color: "#fff", fontWeight: 800, fontSize: 12, cursor: loading ? "wait" : "pointer" }}
                    >
                      {loading ? "Consultando..." : "🔍 Consultar"}
                    </button>
                    {filtrosActivos > 0 && (
                      <>
                        <span style={{ fontSize: 12, fontWeight: 700, color: "#1d4ed8", background: "#eff6ff", border: "1px solid #bfdbfe", borderRadius: 999, padding: "4px 12px" }}>
                          {filtrosActivos} filtro{filtrosActivos > 1 ? "s" : ""} seleccionado{filtrosActivos > 1 ? "s" : ""}
                        </span>
                        <button
                          onClick={limpiarFiltros}
                          style={{ padding: "6px 12px", borderRadius: 10, border: "1px solid #e5e7eb", background: "#fff", color: "#475569", fontWeight: 700, fontSize: 12, cursor: "pointer" }}
                        >
                          Limpiar filtros
                        </button>
                      </>
                    )}
                  </div>
                </div>

                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, padding: "10px 14px", background: "#fff", borderBottom: "1px solid #e5e7eb" }}>
                  <span style={{ fontSize: 12, color: "#64748b", fontWeight: 600 }}>
                    {tableHeaders.length} columnas · {rowsVista.length} registros
                    <span style={{ color: "#94a3b8" }}> · desplázate horizontalmente para ver el resto</span>
                  </span>
                </div>

                {alert && (
                  <div style={{ margin: "10px 14px 0", padding: "10px 12px", borderRadius: 8, background: alert.type === "success" ? "#ecfdf5" : "#fef2f2", color: alert.type === "success" ? "#066b4f" : "#b91c1c", border: `1px solid ${alert.type === "success" ? "#bbf7d0" : "#fecaca"}`, fontSize: 12, fontWeight: 700 }}>
                    {alert.msg}
                  </div>
                )}

                <TablaRegistros
                  loading={loading}
                  rows={rowsPagina}
                  headers={tableHeaders}
                  onGuardarCelda={guardarCelda}
                  onVerDetalle={fetchDetail}
                  puedeEditar={puedeEditar}
                  alertasPorId={alertasInforme}
                  onVerAlerta={verAlerta}
                />
                {alertaAbierta && (
                  <ModalAlertaRegistro
                    row={alertaAbierta.row}
                    alertas={alertaAbierta.lista}
                    carga={cargaInforme}
                    onCerrar={() => setAlertaAbierta(null)}
                  />
                )}
                {!loading && rowsVista.length > FILAS_POR_PAGINA && (
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 10, padding: 12, borderTop: "1px solid #e5e7eb", background: "#f8fafc" }}>
                    <button type="button" disabled={paginaTabla <= 1} onClick={() => setPaginaTabla((p) => Math.max(1, p - 1))} style={{ padding: "7px 12px", borderRadius: 8, border: "1px solid #cbd5e1", background: "#fff", cursor: paginaTabla <= 1 ? "not-allowed" : "pointer" }}>
                      Anterior
                    </button>
                    <span style={{ fontSize: 12, fontWeight: 800, color: "#475569" }}>
                      PÃ¡gina {paginaTabla} de {totalPaginasTabla} Â· {rows.length} registros
                    </span>
                    <button type="button" disabled={paginaTabla >= totalPaginasTabla} onClick={() => setPaginaTabla((p) => Math.min(totalPaginasTabla, p + 1))} style={{ padding: "7px 12px", borderRadius: 8, border: "1px solid #cbd5e1", background: "#fff", cursor: paginaTabla >= totalPaginasTabla ? "not-allowed" : "pointer" }}>
                      Siguiente
                    </button>
                  </div>
                )}
              </div>
            </div>

          </>
        )}

        {/* ─── MODAL DETALLE ─────────────────────────────────────────────────────────────── */}
        {showModal && (
          <div style={{ position: "fixed", inset: 0, background: "rgba(15,23,42,0.72)", display: "flex", alignItems: "center", justifyContent: "center", zIndex: 1000 }}>
            <div style={{ background: "#fff", borderRadius: 16, boxShadow: "0 20px 60px rgba(0,0,0,0.3)", maxWidth: 1100, width: "94%", maxHeight: "90vh", display: "flex", flexDirection: "column", overflow: "hidden" }}>
              {/* Header del modal — fijo, no se va con el scroll */}
              <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", padding: 20, borderBottom: "1px solid #e5e7eb", background: "#fff", flex: "none" }}>
                <div style={{ display: "flex", alignItems: "center", gap: 16 }}>
                  <div style={{ width: 56, height: 56, borderRadius: "50%", background: "#0ea5e9", display: "flex", alignItems: "center", justifyContent: "center", color: "#fff", fontWeight: 900, fontSize: 20 }}>
                    {(detail?.nombre_cliente_completo || "?").split(" ").map(w => w[0]).slice(0, 2).join("")}
                  </div>
                  <div>
                    <h3 style={{ margin: 0, fontSize: 16, fontWeight: 900, color: "#111827" }}>
                      {detail?.nombre_cliente_completo || "Registro"}
                    </h3>
                    <div style={{ fontSize: 12, color: "#64748b", marginTop: 4 }}>
                      {detail?.codigo_asesor || ""}
                    </div>
                  </div>
                </div>
                <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
                  <button
                    onClick={closeModal}
                    style={{ background: "none", border: "none", fontSize: 20, cursor: "pointer", color: "#64748b" }}
                  >
                    ✕
                  </button>
                </div>
              </div>

              {/* Contenido: Grid 2 columnas */}
              <div style={{ padding: 20, maxHeight: "calc(90vh - 170px)", overflow: "auto", background: "#f8fafc" }}>
                {!puedeEditar && (
                  <div style={{ marginBottom: 14, padding: "10px 13px", borderRadius: 10, background: "#eff6ff", border: "1px solid #bfdbfe", color: "#1e40af", fontSize: 12, fontWeight: 700 }}>
                    Vista informativa. Los cambios se realizan desde el flujo operativo correspondiente.
                  </div>
                )}
                <div>
                  {seccionesDetalle.map((sec) => (
                    <section key={sec.titulo} style={{ background: "#fff", border: "1px solid #e5e7eb", borderRadius: 14, padding: 18, marginBottom: 14 }}>
                      <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 16, paddingBottom: 10, borderBottom: "1px solid #f1f5f9" }}>
                        <span style={{ width: 4, height: 16, borderRadius: 4, background: "#0ea5e9", flex: "none" }} />
                        <h4 style={{ margin: 0, fontSize: 13, fontWeight: 800, color: "#0f172a", letterSpacing: ".01em" }}>{sec.titulo}</h4>
                        <span style={{ fontSize: 11, fontWeight: 700, color: "#94a3b8", background: "#f1f5f9", borderRadius: 999, padding: "2px 8px" }}>{sec.campos.length}</span>
                      </div>
                      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(230px, 1fr))", gap: 16 }}>
                        {sec.campos.some((field) => CAMPOS_DOCUMENTO.includes(field)) && (
                          <div key="documentos_compactos" style={{ gridColumn: "1 / -1" }} data-detail-field="documentos_compactos">
                            <label style={{ fontSize: 12, fontWeight: 800, color: "#94a3b8", textTransform: "uppercase", letterSpacing: "0.08em", display: "block", marginBottom: 8 }}>
                              IMÁGENES Y DOCUMENTOS
                            </label>
                            <fieldset
                              disabled={!puedeEditar}
                              style={{ margin: 0, padding: 0, border: 0, minWidth: 0 }}
                            >
                              <CampoDocumentosCompacto
                                detail={detail}
                                numeroIdentificacion={detail?.numero_identificacion}
                                onCambio={(campo, nuevaRuta) => setDetail((prev) => ({ ...prev, [campo]: nuevaRuta }))}
                                onAlert={setAlert}
                                onHistorialActualizado={(historial) => setDetail((prev) => ({ ...prev, hist_cambio_estatus: historial }))}
                                puedeEditar={puedeEditar}
                              />
                            </fieldset>
                          </div>
                        )}

                        {sec.campos.filter((field) => !CAMPOS_DOCUMENTO.includes(field)).map((field) => (
                          <div
                            key={`${sec.titulo}-${field}`}
                            data-detail-field={field}
                            style={{
                              ...((["detalle_regularizacion", "novedades_atc"].includes(field)) ? { gridColumn: "span 3" } : {}),
                              ...(campoFechaConError === field ? { padding: 10, margin: -10, borderRadius: 10, background: "#fff7ed", outline: "2px solid #f97316", boxShadow: "0 0 0 5px rgba(249,115,22,.12)" } : {}),
                              transition: "background .2s, outline-color .2s, box-shadow .2s",
                            }}
                          >
                            <label style={{ fontSize: 12, fontWeight: 800, color: "#94a3b8", textTransform: "uppercase", letterSpacing: "0.08em", display: "block", marginBottom: 8 }}>
                              {field === "nombre_cliente_completo" && detail?.tipo_documento === "RUC EMPRESA"
                                ? "NOMBRE DE LA EMPRESA"
                                : modoDetalle === "welcome" && field === "novedades_atc"
                                  ? "OBSERVACIÓN DE WELCOME"
                                  : modoDetalle === "mesa" && field === "novedades_atc"
                                    ? "OBSERVACIÓN DE SEGUIMIENTO"
                                    : FIELD_LABELS[field] || field}
                            </label>

                            <fieldset
                              disabled={!puedeEditar || field === "nombre_asesor_comercial" || CAMPOS_AUDITORIA_SOLO_LECTURA.has(field) || (camposEditablesPermitidos && !camposEditablesPermitidos.includes(field))}
                              style={{ margin: 0, padding: 0, border: 0, minWidth: 0 }}
                            >

                              {esCampoDocumento(field) ? (
                                <CampoDocumento
                                  registroId={detail?.id || selectedId}
                                  field={field}
                                  etiqueta={FIELD_LABELS[field] || field}
                                  valor={detail?.[field] || ""}
                                  numeroIdentificacion={detail?.numero_identificacion}
                                  onCambio={(nuevaRuta) => setDetail((prev) => ({ ...prev, [field]: nuevaRuta }))}
                                  onAlert={setAlert}
                                  onHistorialActualizado={(historial) => setDetail((prev) => ({ ...prev, hist_cambio_estatus: historial }))}
                                />
                              ) : field === "plan_contratado_final" ? (
                                <div style={{ display: "grid", gap: 8 }}>
                                  <select
                                    value={segmentoPlanDetalle}
                                    onChange={(e) => {
                                      const nuevoSegmento = e.target.value;
                                      // Nunca vaciar el bloque por elegir el placeholder.
                                      if (!nuevoSegmento) return;

                                      const primerPlan = catalogoPlanes.find((item) => (
                                        String(item?.tipo_plan || "").trim().toUpperCase() === nuevoSegmento.toUpperCase()
                                        && String(item?.plan_base || "").trim()
                                      ));
                                      if (!primerPlan) return;

                                      const planBase = String(primerPlan.plan_base || "").trim();
                                      const valorPlan = `${nuevoSegmento} — ${planBase}`;
                                      const matchVelocidad = planBase.match(/(\d+(?:[.,]\d+)?)\s*(MBPS?|MEGAS?|GBPS?)/i);
                                      const velocidadCatalogo = String(primerPlan.velocidad || "").trim();
                                      const velocidad = matchVelocidad
                                        ? `${matchVelocidad[1]} ${matchVelocidad[2]}`
                                        : (/\d/.test(velocidadCatalogo) ? velocidadCatalogo : "");
                                      const primerEmpaquetado = String(primerPlan.empaquetado || "").trim();

                                      setSegmentoPlanDetalle(nuevoSegmento);
                                      setDetail((prev) => ({
                                        ...prev,
                                        plan_contratado_final: valorPlan,
                                        plan_contratado: nuevoSegmento,
                                        velocidad_plan: velocidad,
                                        servicios_digitales: primerEmpaquetado,
                                      }));
                                    }}
                                    style={{ width: "100%", padding: "10px 12px", borderRadius: 8, border: "1px solid #dbe4f0", fontSize: 12, background: "#fff" }}
                                  >
                                    <option value="">Seleccionar segmento...</option>
                                    {segmentosPlanDetalle.map((segmento) => <option key={segmento} value={segmento}>{segmento}</option>)}
                                  </select>
                                  <select
                                    value={detail?.plan_contratado_final || ""}
                                    disabled={!segmentoPlanDetalle}
                                    onChange={(e) => {
                                      const nuevoPlan = e.target.value;
                                      // El placeholder es solo informativo; no debe borrar una
                                      // selección que ya está completa.
                                      if (!nuevoPlan) return;
                                      const seleccion = opcionesPlanDetalle.find((plan) => plan.valor === nuevoPlan);
                                      const empaquetados = catalogoPlanes
                                        .filter((item) => {
                                          const tipo = String(item?.tipo_plan || "").trim();
                                          const plan = String(item?.plan_base || "").trim();
                                          return `${tipo} — ${plan}` === nuevoPlan;
                                        })
                                        .map((item) => String(item?.empaquetado || "").trim())
                                        .filter(Boolean);
                                      const empaquetadosUnicos = [...new Map(
                                        empaquetados.map((valor) => [valor.toUpperCase(), valor])
                                      ).values()];
                                      setDetail((prev) => ({
                                        ...prev,
                                        plan_contratado_final: nuevoPlan,
                                        plan_contratado: segmentoPlanDetalle || "",
                                        velocidad_plan: seleccion?.velocidad || "",
                                        // Al cambiar de plan dejamos el bloque completo. Si hay
                                        // varias alternativas se carga la primera y el usuario
                                        // puede cambiarla inmediatamente en EMPAQUETADO.
                                        servicios_digitales: empaquetadosUnicos[0] || prev.servicios_digitales || "",
                                      }));
                                    }}
                                    style={{ width: "100%", padding: "10px 12px", borderRadius: 8, border: "1px solid #dbe4f0", fontSize: 12, background: "#fff", cursor: segmentoPlanDetalle ? "pointer" : "not-allowed" }}
                                  >
                                    <option value="">{segmentoPlanDetalle ? "Seleccionar plan y velocidad..." : "Primero selecciona el segmento"}</option>
                                    {opcionesPlanDetalle.map((plan) => (
                                      <option key={plan.valor} value={plan.valor}>{plan.etiqueta}</option>
                                    ))}
                                  </select>
                                </div>
                              ) : field === "servicios_digitales" ? (
                                (() => {
                                  // El select debe reflejar el estado editable real. Usar el
                                  // original como fallback mostraba un valor que ya estaba vacío
                                  // en `detail`, por lo que al guardar se eliminaba silenciosamente.
                                  const empaquetadoActual = String(detail?.servicios_digitales || "").trim();
                                  const opcionesVisibles = opcionesEmpaquetadoDetalle.some(
                                    // El navegador compara el value del option
                                    // exactamente (incluida la capitalización).
                                    // No basta con considerar iguales dos textos
                                    // que solo coinciden en mayúsculas/minúsculas.
                                    (opcion) => opcion === empaquetadoActual
                                  ) || !empaquetadoActual
                                    ? opcionesEmpaquetadoDetalle
                                    : [empaquetadoActual, ...opcionesEmpaquetadoDetalle];
                                  return <select
                                  value={empaquetadoActual}
                                  onChange={(e) => setDetail((prev) => ({ ...prev, servicios_digitales: e.target.value }))}
                                  disabled={!detail?.plan_contratado_final}
                                  style={{ width: "100%", padding: "10px 12px", borderRadius: 8, border: "1px solid #dbe4f0", fontSize: 12, background: "#fff", cursor: detail?.plan_contratado_final ? "pointer" : "not-allowed" }}
                                >
                                  <option value="">
                                    {detail?.plan_contratado_final ? "Seleccionar empaquetado..." : "Primero selecciona el plan"}
                                  </option>
                                  {opcionesVisibles.map((empaquetado) => (
                                    <option key={empaquetado} value={empaquetado}>{empaquetado}</option>
                                  ))}
                                </select>
                                })()
                              ) : field === "fecha_agenda" ? (
                                <input
                                  type="datetime-local"
                                  value={detail?.fecha_agenda || ""}
                                  onChange={(e) => {
                                    const fechaAgenda = e.target.value;
                                    setDetail((prev) => ({
                                      ...prev,
                                      fecha_agenda: fechaAgenda,
                                      franja_horaria_agendamiento: calcularFranjaAgendamiento(fechaAgenda),
                                    }));
                                  }}
                                  step="60"
                                  style={{ width: "100%", padding: "10px 12px", borderRadius: 8, border: "1px solid #dbe4f0", fontSize: 12, background: "#fff" }}
                                />
                              ) : field === "franja_horaria_agendamiento" ? (
                                <input
                                  type="text"
                                  value={detail?.[field] || ""}
                                  readOnly
                                  placeholder="Se calcula con la fecha y hora"
                                  style={{ width: "100%", padding: "10px 12px", borderRadius: 8, border: "1px solid #dbe4f0", fontSize: 12, background: "#f8fafc", color: "#334155" }}
                                />
                              ) : field === "auditoria_documentos" ? (() => {
                                const seleccionados = valoresSeleccionMultiple(detail?.[field]);
                                const opciones = [...new Set([...OPCIONES_AUDITORIA_DOCUMENTOS, ...seleccionados])];
                                return (
                                  <SelectMultiple
                                    valores={seleccionados}
                                    opciones={opciones}
                                    disabled={!puedeEditar || (camposEditablesPermitidos && !camposEditablesPermitidos.includes(field))}
                                    onChange={(valores) => setDetail((prev) => ({ ...prev, [field]: valores.join(", ") }))}
                                  />
                                );
                              })() : field === "banco" && modoDetalle === "auditoria" ? (
                                <>
                                  <input
                                    type="search"
                                    list={`bancos-backoffice-${selectedId}`}
                                    value={detail?.banco || ""}
                                    onChange={(e) => setDetail((prev) => ({ ...prev, banco: e.target.value }))}
                                    placeholder="Buscar banco…"
                                    style={{ width: "100%", padding: "10px 12px", borderRadius: 8, border: "1px solid #dbe4f0", fontSize: 12, outline: "none", color: "#111827", background: "#fff" }}
                                  />
                                  <datalist id={`bancos-backoffice-${selectedId}`}>
                                    {OPCIONES_BANCO.map((valor) => <option key={valor} value={valor} />)}
                                  </datalist>
                                </>
                              ) : [
                                "netlife_estatus_real", "forma_pago", "banco", "tipo_cuenta",
                                "ciclo_facturacion", "auditado_por", "clausulas", "lider_comercial",
                              ].includes(field) ? (() => {
                                const opcionesPorCampo = {
                                  netlife_estatus_real: ESTATUS_NETLIFE,
                                  forma_pago: OPCIONES_FORMA_PAGO,
                                  banco: OPCIONES_BANCO,
                                  tipo_cuenta: detail?.forma_pago === "TARJETA DE CRÉDITO"
                                    ? OPCIONES_TARJETA
                                    : detail?.forma_pago === "EFECTIVO"
                                      ? []
                                      : OPCIONES_CUENTA_BANCARIA,
                                  ciclo_facturacion: OPCIONES_CICLO_FACTURACION,
                                  auditado_por: OPCIONES_AUDITOR,
                                  clausulas: OPCIONES_CLAUSULAS,
                                  lider_comercial: OPCIONES_LIDER_COMERCIAL,
                                };
                                const valorActual = String(detail?.[field] || "");
                                const opciones = opcionesPorCampo[field];
                                const lista = valorActual && !opciones.includes(valorActual)
                                  ? [valorActual, ...opciones]
                                  : opciones;
                                return (
                                  <>
                                    <select
                                      value={valorActual}
                                      onChange={(e) => {
                                        const nuevoAuditor = e.target.value;
                                        if (field === "netlife_estatus_real") setReafirmarEstadoNetlife(false);
                                        setDetail((prev) => {
                                          const actualizacion = { ...prev, [field]: nuevoAuditor };
                                          if (field === "auditado_por" && nuevoAuditor) {
                                            const ahora = new Date();
                                            // Fecha calendario Ecuador YYYY-MM-DD
                                            const hoyIso = new Intl.DateTimeFormat("en-CA", {
                                              timeZone: "America/Guayaquil",
                                              year: "numeric",
                                              month: "2-digit",
                                              day: "2-digit",
                                            }).format(ahora);

                                            if (!prev.fecha_hora_regularizacion) {
                                              actualizacion.fecha_hora_regularizacion = ahora.toLocaleString("es-EC", {
                                                timeZone: "America/Guayaquil",
                                              });
                                            }
                                            if (!prev.fecha_auditoria) actualizacion.fecha_auditoria = hoyIso;
                                            if (!prev.hora_auditoria) {
                                              actualizacion.hora_auditoria = new Intl.DateTimeFormat("en-GB", {
                                                timeZone: "America/Guayaquil",
                                                hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false,
                                              }).format(ahora);
                                            }
                                            if (!prev.fecha_regularizacion_atc) {
                                              actualizacion.fecha_regularizacion_atc = hoyIso;
                                            }
                                          }
                                          return actualizacion;
                                        });
                                      }}
                                      disabled={field === "tipo_cuenta" && detail?.forma_pago === "EFECTIVO"}
                                      style={{ width: "100%", padding: "10px 12px", borderRadius: 8, border: "1px solid #dbe4f0", fontSize: 12, outline: "none", color: "#111827", background: "#fff", cursor: "pointer" }}
                                    >
                                      <option value="">Seleccionar...</option>
                                      {lista.map((valor) => <option key={valor} value={valor}>{valor}</option>)}
                                    </select>
                                    {field === "netlife_estatus_real" && valorActual && valorActual === String(detailOriginal?.netlife_estatus_real || "") && (
                                      <button
                                        type="button"
                                        onClick={() => setReafirmarEstadoNetlife((valor) => !valor)}
                                        style={{ marginTop: 7, width: "100%", padding: "7px 9px", borderRadius: 8, border: `1px solid ${reafirmarEstadoNetlife ? "#22c55e" : "#cbd5e1"}`, background: reafirmarEstadoNetlife ? "#ecfdf5" : "#f8fafc", color: reafirmarEstadoNetlife ? "#047857" : "#475569", fontSize: 11, fontWeight: 800, cursor: "pointer" }}
                                      >
                                        {reafirmarEstadoNetlife
                                          ? `✓ Se registrará nuevamente ${valorActual} al guardar`
                                          : `Reafirmar estado actual: ${valorActual}`}
                                      </button>
                                    )}
                                  </>
                                );
                              })() : field === "supervisor" ? (() => {
                                const empresaRegistro = String(detail?.distribuidor_autorizado || "").trim().toUpperCase();
                                const actual = String(detail?.supervisor || "").trim();
                                const base = SUPERVISORES_POR_EMPRESA[empresaRegistro] || Object.values(SUPERVISORES_POR_EMPRESA).flat();
                                const opciones = actual && !base.includes(actual) ? [actual, ...base] : base;
                                return (
                                  <select
                                    value={actual}
                                    onChange={(e) => {
                                      const supervisor = e.target.value;
                                      setDetail((prev) => ({ ...prev, supervisor, lider_comercial: LIDER_POR_SUPERVISOR[supervisor] || "" }));
                                    }}
                                    style={{ width: "100%", padding: "10px 12px", borderRadius: 8, border: "1px solid #dbe4f0", fontSize: 12, background: "#fff" }}
                                  >
                                    <option value="">Seleccionar supervisor...</option>
                                    {opciones.map((valor) => <option key={valor} value={valor}>{valor}</option>)}
                                  </select>
                                );
                              })() : field === "regimen_vivienda" ? (() => {
                                const opcionesRegimen = [
                                  "ABIERTO", "CASA NO REQUIERE LIBERAR", "EDIFICIO", "CONJUNTO",
                                  "PARA LIBERAR EDIFICIO", "PARA LIBERAR CONJUNTO", "HAY QUE ATAR CAJA",
                                ];
                                const actual = String(detail?.[field] || "");
                                const opciones = actual && !opcionesRegimen.includes(actual)
                                  ? [actual, ...opcionesRegimen]
                                  : opcionesRegimen;
                                return (
                                  <select
                                    value={actual}
                                    onChange={(e) => setDetail((prev) => ({ ...prev, [field]: e.target.value }))}
                                    style={{ width: "100%", padding: "10px 12px", borderRadius: 8, border: "1px solid #dbe4f0", fontSize: 12, background: "#fff" }}
                                  >
                                    <option value="">Seleccionar...</option>
                                    {opciones.map((valor) => <option key={valor} value={valor}>{valor}</option>)}
                                  </select>
                                );
                              })() : ["tipo_documento", "tipo_cliente"].includes(field) ? (() => {
                                const valorActual = String(detail?.[field] || "").trim().toUpperCase();
                                const opcionesBase = field === "tipo_documento"
                                  ? [
                                    "CÉDULA DE IDENTIDAD", "CEDULA DE IDENTIDAD",
                                    "NÚMERO DE PASAPORTE", "PASAPORTE",
                                    "RUC PERSONAL", "RUC EMPRESA", "RUC DE LA EMPRESA"
                                  ]
                                  : ["NATURAL", "JURÍDICO", "JURIDICO"];

                                // Si el valor de la BD no está en la lista estándar, se agrega para que no quede en blanco
                                const listaOpciones = valorActual && !opcionesBase.includes(valorActual)
                                  ? [valorActual, ...opcionesBase]
                                  : opcionesBase;

                                return (
                                  <select
                                    value={valorActual}
                                    onChange={(e) =>
                                      setDetail((prev) => ({
                                        ...prev,
                                        [field]: e.target.value,
                                        ...(field === "tipo_documento" && !e.target.value.includes("EMPRESA")
                                          ? { representante_legal: "" }
                                          : {}),
                                      }))
                                    }
                                    className="bo-campo-color"
                                    style={{
                                      width: "100%",
                                      padding: "10px 12px",
                                      borderRadius: 8,
                                      border: "1px solid #dbe4f0",
                                      fontSize: 12,
                                      background: "#fff",
                                      ...estiloCampoColor(field, detail?.[field]),
                                    }}
                                  >
                                    <option value="">Seleccionar...</option>
                                    {listaOpciones.map((opcion) => (
                                      <option key={opcion} value={opcion}>
                                        {opcion}
                                      </option>
                                    ))}
                                  </select>
                                );
                              })() : field === "estatus_regularizacion" ? (() => {
                                const estadoActual = String(detail?.[field] ?? "").trim().toUpperCase();
                                const valorSeleccionado = estadoActual === "SIN REVISAR" ? "" : estadoActual;
                                const esValorConocido = OPCIONES_ESTATUS_REGULARIZACION.some(
                                  (opcion) => opcion.valor === valorSeleccionado
                                );

                                return (
                                  <select
                                    value={valorSeleccionado}
                                    onChange={(e) => {
                                      const valor = e.target.value.toUpperCase();
                                      setDetail((prev) => ({ ...prev, [field]: valor }));
                                    }}
                                    className="bo-campo-color"
                                    style={{
                                      width: "100%",
                                      padding: "10px 12px",
                                      borderRadius: 8,
                                      border: "1px solid #dbe4f0",
                                      fontSize: 12,
                                      outline: "none",
                                      color: "#111827",
                                      background: "#fff",
                                      cursor: "pointer",
                                      ...estiloCampoColor(field, estadoActual || "SIN REVISAR"),
                                    }}
                                  >
                                    {!estadoActual && <option value="" disabled>Seleccione un estado...</option>}
                                    {estadoActual && !esValorConocido && (
                                      <option value={valorSeleccionado} disabled>
                                        Estado actual: {estadoActual}
                                      </option>
                                    )}
                                    {OPCIONES_ESTATUS_REGULARIZACION.map((opcion) => (
                                      <option key={opcion.valor} value={opcion.valor}>
                                        {opcion.etiqueta}
                                      </option>
                                    ))}
                                  </select>
                                );
                              })() : field === "aplica_descuento_3ra_edad" ? (
                                <select
                                  value={(() => {
                                    const valor = String(detail?.[field] ?? "").trim().toUpperCase();
                                    if (valor === "NO") return "NO";
                                    if (valor.startsWith("SI") || valor.startsWith("SÍ")) return "SI";
                                    return "NO APLICA";
                                  })()}
                                  onChange={(e) =>
                                    setDetail((prev) => ({ ...prev, [field]: e.target.value }))
                                  }
                                  className="bo-campo-color"
                                  style={{
                                    width: "100%",
                                    padding: "10px 12px",
                                    borderRadius: 8,
                                    border: "1px solid #dbe4f0",
                                    fontSize: 12,
                                    outline: "none",
                                    color: "#111827",
                                    background: "#fff",
                                    cursor: "pointer",
                                    ...estiloCampoColor(field, detail?.[field]),
                                  }}
                                >
                                  <option value="NO APLICA">NO APLICA</option>
                                  <option value="SI">SI</option>
                                  <option value="NO">NO</option>
                                </select>
                              ) : field === "estado_welcome" ? (
                                <select
                                  value={detail?.estado_welcome || "SIN_NOTIFICAR"}
                                  onChange={(e) => setDetail((prev) => ({ ...prev, estado_welcome: e.target.value }))}
                                  style={{ width: "100%", padding: "10px 12px", borderRadius: 8, border: "1px solid #dbe4f0", fontSize: 12, outline: "none", color: "#111827", background: "#fff", cursor: "pointer" }}
                                >
                                  <option value="SIN_NOTIFICAR">Sin notificar</option>
                                  <option value="PENDIENTE">Pendiente</option>
                                  <option value="NOTIFICADO">Notificado</option>
                                </select>
                              ) : ["detalle_regularizacion", "novedades_atc"].includes(field) ? (
                                <textarea
                                  value={detail?.[field] ?? ""}
                                  onChange={(e) =>
                                    setDetail((prev) => ({ ...prev, [field]: e.target.value }))
                                  }
                                  rows={field === "detalle_regularizacion" ? 6 : 4}
                                  placeholder={field === "detalle_regularizacion"
                                    ? "Escribe el detalle de la regularización…"
                                    : "Escribe libremente las novedades ATC…"}
                                  style={{
                                    width: "100%",
                                    minHeight: field === "detalle_regularizacion" ? 140 : 100,
                                    padding: "10px 12px",
                                    borderRadius: 8,
                                    border: "1px solid #dbe4f0",
                                    fontSize: 12,
                                    lineHeight: 1.5,
                                    resize: "vertical",
                                    outline: "none",
                                    color: "#111827",
                                    background: "#fff",
                                    boxSizing: "border-box",
                                  }}
                                />
                              ) : field === "gestion_atc" ? (
                                /* 📋 SELECT: GESTIÓN ATC */
                                <select
                                  value={detail?.[field] ?? ""}
                                  onChange={(e) =>
                                    setDetail((prev) => ({ ...prev, [field]: e.target.value }))
                                  }
                                  style={{
                                    width: "100%",
                                    padding: "10px 12px",
                                    borderRadius: 8,
                                    border: "1px solid #dbe4f0",
                                    fontSize: 12,
                                    outline: "none",
                                    color: "#111827",
                                    background: "#fff",
                                    cursor: "pointer",
                                    ...estiloCampoColor(field, detail?.[field]),
                                  }}
                                  className="bo-campo-color"
                                >
                                  <option value="">Seleccionar gestión...</option>
                                  <option value="ANALFABETO">Analfabeto</option>
                                  <option value="DESCUENTO CONADIS">Descuento conadis</option>
                                  <option value="DESCUENTO 3RA EDAD">Descuento 3ra edad</option>
                                  <option value="PLAN NACP">Plan NACP</option>
                                  <option value="NO APLICA">No aplica</option>
                                </select>
                              ) : field === "tipo_contrato" ? (
                                <textarea
                                  value={detail?.[field] ?? ""}
                                  onChange={(e) => setDetail((prev) => ({ ...prev, [field]: e.target.value }))}
                                  rows={3}
                                  placeholder="Puedes registrar varios servicios y su cantidad. Ej.: 2 NETLIFE CAM, 1 DEFENSE"
                                  style={{ width: "100%", minHeight: 82, padding: "10px 12px", borderRadius: 8, border: "1px solid #dbe4f0", fontSize: 12, lineHeight: 1.5, resize: "vertical", outline: "none", color: "#111827", background: "#fff", boxSizing: "border-box" }}
                                />
                              ) : ["observacion_venta_original", "observacion_auditoria", "errores_telcos", "resumen_venta"].includes(field) ? (
                                <textarea
                                  value={detail?.[field] ?? ""}
                                  onChange={(e) => setDetail((prev) => ({ ...prev, [field]: e.target.value }))}
                                  rows={field === "resumen_venta" ? 9 : 5}
                                  style={{ width: "100%", minHeight: field === "resumen_venta" ? 190 : 115, padding: "10px 12px", borderRadius: 8, border: "1px solid #dbe4f0", fontSize: 12, lineHeight: 1.5, resize: "vertical", outline: "none", color: "#111827", background: "#fff", boxSizing: "border-box" }}
                                />
                              ) : (
                                <input
                                  type={CAMPOS_FECHA.includes(field) ? "date" : "text"}
                                  value={detail?.[field] ?? ""}
                                  onChange={(e) => setDetail((prev) => ({ ...prev, [field]: e.target.value }))}
                                  style={{ width: "100%", padding: "10px 12px", borderRadius: 8, border: "1px solid #dbe4f0", fontSize: 12, outline: "none", color: "#111827", background: "#fff", ...estiloCampoColor(field, detail?.[field]) }}
                                />
                              )}
                            </fieldset>
                          </div>
                        ))}
                      </div>
                    </section>
                  ))}
                  <HistorialCambiosEstado valor={detail?.hist_cambio_estatus} />
                </div>
              </div>

              {/* Footer con alerta y botones — fijo abajo */}
              <div style={{ padding: 16, borderTop: "1px solid #e5e7eb", background: "#fff", flex: "none" }}>
                {alert && (
                  <div style={{ marginBottom: 12, padding: "10px 12px", borderRadius: 8, background: alert.type === "success" ? "#ecfdf5" : "#fef2f2", color: alert.type === "success" ? "#066b4f" : "#b91c1c", border: `1px solid ${alert.type === "success" ? "#bbf7d0" : "#fecaca"}`, fontSize: 12, fontWeight: 700 }}>
                    {alert.msg}
                  </div>
                )}
                <div style={{ display: "flex", justifyContent: "flex-end", gap: 10 }}>
                  <button
                    onClick={closeModal}
                    style={{ padding: "10px 16px", borderRadius: 10, border: "1px solid #dbe4f0", background: "#fff", color: "#475569", fontWeight: 700, cursor: "pointer" }}
                  >
                    CERRAR
                  </button>
                  {puedeEditar && (
                    <button
                      onClick={handleSave}
                      disabled={saving}
                      style={{ padding: "10px 20px", borderRadius: 10, border: "none", background: "#0ea5e9", color: "#fff", fontWeight: 800, cursor: "pointer" }}
                    >
                      {saving ? "Guardando..." : "GUARDAR"}
                    </button>
                  )}
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

// ═══════════════════════════════════════════════════════════════════════════
// HUB DE BACKOFFICE
// ═══════════════════════════════════════════════════════════════════════════
// Backoffice dejó de ser una sola pantalla: ahora es un menú de tarjetas y cada
// una abre su propio submódulo a pantalla completa.
//
// El submódulo activo vive en la URL (?m=registros), no en un useState. Eso
// permite compartir el enlace de un submódulo, recargar la página sin perder
// dónde estabas, y que el botón "atrás" del navegador funcione como se espera.
//
// PARA AGREGAR UN SUBMÓDULO NUEVO: se añade una entrada a SUBMODULOS y, cuando
// su pantalla exista, se enchufa en el switch de abajo. No hay que tocar nada
// más — ni el menú lateral, ni las rutas de App.jsx.
//
// NOTA SOBRE LAS DOS EMPRESAS: hoy el hub es común. Cuando definas cómo separar
// NOVONET y VELSA, el punto de corte natural es aquí: o un selector de empresa
// en la cabecera del hub que se pase como prop a cada submódulo, o duplicar la
// tarjeta por empresa. Se dejó `empresaUsuario` leído y disponible para eso.
const SUBMODULOS = [
  {
    id: "registros",
    nombre: "Registros",
    icono: "🗂️",
    descripcion: "Todas las ventas ingresadas, con filtros, detalle editable y documentos de respaldo.",
    color: "#0ea5e9",
    fondo: "#e0f2fe",
    listo: true,
  },
  {
    id: "validacion-estado",
    nombre: "Validación de Estado",
    icono: "🔎",
    descripcion: "Control y consulta de los estados Netlife con contadores y detalle editable.",
    color: "#ea580c",
    fondo: "#fff7ed",
    listo: true,
  },
  {
    id: "validacion",
    nombre: "Validación / Regularización",
    icono: "✅",
    descripcion: "Tablero de ventas por estado de regularización, de la más reciente a la más antigua.",
    color: "#7c3aed",
    fondo: "#ede9fe",
    listo: true,
  },
  {
    id: "respuestas-regularizacion",
    nombre: "Respuestas de regularización",
    icono: "💬",
    descripcion: "Chat con los asesores por cada venta por regularizar, de la más antigua a la más nueva.",
    color: "#1d4ed8",
    fondo: "#dbeafe",
    listo: true,
  },
  {
    id: "welcome",
    nombre: "Welcome",
    icono: "👋",
    descripcion: "Gestión de la llamada de bienvenida al cliente tras la activación.",
    color: "#059669",
    fondo: "#d1fae5",
    listo: true,
  },
  {
    id: "agendamientos",
    nombre: "Agendamientos",
    icono: "📅",
    descripcion: "Programación y control de las visitas de instalación.",
    color: "#ea580c",
    fondo: "#ffedd5",
    listo: true,
  },
  {
    id: "preservicios",
    nombre: "Mesa de trabajo",
    icono: "🔧",
    descripcion: "Seguimiento operativo de casos técnicos previos a la instalación.",
    color: "#0891b2",
    fondo: "#cffafe",
    listo: true,
  },
  {
    id: "informe-netlife",
    nombre: "Informe Netlife",
    icono: "📥",
    descripcion: "Carga diaria del informe de ventas Netlife: alertas por login y reporte de cartera en mora.",
    color: "#d97706",
    fondo: "#fef3c7",
    listo: true,
  },
  {
    id: "reporte-gestion",
    nombre: "Reporte de gestión ATC",
    icono: "📊",
    descripcion: "Historial de cambios por usuario, fecha y estatus, con exportación detallada a Excel.",
    color: "#2563eb",
    fondo: "#dbeafe",
    listo: true,
  },
];

function TarjetaSubmodulo({ sub, onAbrir }) {
  const [hover, setHover] = useState(false);

  return (
    <button
      type="button"
      onClick={() => onAbrir(sub.id)}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      style={{
        textAlign: "left",
        background: "#fff",
        border: `1px solid ${hover ? sub.color : "#e5e7eb"}`,
        borderRadius: 18,
        padding: 22,
        cursor: "pointer",
        display: "flex",
        flexDirection: "column",
        gap: 12,
        minHeight: 190,
        boxShadow: hover ? `0 16px 36px ${sub.color}22` : "0 6px 18px rgba(15,23,42,.06)",
        transform: hover ? "translateY(-3px)" : "none",
        transition: "all .18s ease-out",
        position: "relative",
      }}
    >
      {!sub.listo && (
        <span style={{ position: "absolute", top: 16, right: 16, fontSize: 12, fontWeight: 800, letterSpacing: ".08em", color: "#92400e", background: "#fef3c7", border: "1px solid #fde68a", borderRadius: 999, padding: "3px 9px" }}>
          EN DESARROLLO
        </span>
      )}

      <div style={{ width: 52, height: 52, borderRadius: 14, background: sub.fondo, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 26, flex: "none" }}>
        {sub.icono}
      </div>

      <div>
        <h3 style={{ margin: 0, fontSize: 17, fontWeight: 900, color: "#0f172a", lineHeight: 1.25 }}>{sub.nombre}</h3>
        <p style={{ margin: "7px 0 0", fontSize: 12.5, lineHeight: 1.5, color: "#64748b" }}>{sub.descripcion}</p>
      </div>

      <span style={{ marginTop: "auto", fontSize: 12, fontWeight: 800, color: sub.color, display: "inline-flex", alignItems: "center", gap: 6 }}>
        Abrir <span style={{ transform: hover ? "translateX(3px)" : "none", transition: "transform .18s" }}>→</span>
      </span>
    </button>
  );
}

function HubBackoffice({ onAbrir, empresa, onCambiarEmpresa }) {
  return (
    <div style={{ padding: 18, background: "#f3f4f6", minHeight: "100vh", color: "#0f172a" }}>
      <div style={{ background: "#fff", borderRadius: 16, boxShadow: "0 12px 40px rgba(15,23,42,.08)", overflow: "hidden" }}>
        <div style={{ padding: 22, borderBottom: "1px solid #e5e7eb", background: "linear-gradient(135deg,#f8fafc,#eef2ff)" }}>
          <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 16, flexWrap: "wrap" }}>
            <div>
              <div style={{ fontSize: 11, fontWeight: 800, letterSpacing: ".18em", color: "#4f46e5", textTransform: "uppercase" }}>
                Backoffice
              </div>
              <h2 style={{ margin: "8px 0 0", fontSize: 26, fontWeight: 900, color: "#111827" }}>
                ¿Qué quieres gestionar?
              </h2>
              <p style={{ margin: "6px 0 0", fontSize: 13, color: "#64748b" }}>
                Elige un módulo para entrar.
              </p>
            </div>
            <div>
              <div style={{ fontSize: 12, fontWeight: 800, letterSpacing: ".08em", color: "#94a3b8", textTransform: "uppercase", marginBottom: 6, textAlign: "right" }}>
                Empresa
              </div>
              <FiltroEmpresa valor={empresa} onCambiar={onCambiarEmpresa} />
            </div>
          </div>
        </div>

        <div
          style={{
            padding: 22,
            display: "grid",
            gridTemplateColumns: "repeat(auto-fill, minmax(280px, 1fr))",
            gap: 18,
          }}
        >
          {SUBMODULOS.map((sub) => (
            <TarjetaSubmodulo key={sub.id} sub={sub} onAbrir={onAbrir} />
          ))}
        </div>
      </div>
    </div>
  );
}

function EnConstruccion({ sub, onVolver }) {
  return (
    <div style={{ padding: 18, background: "#f3f4f6", minHeight: "100vh", color: "#0f172a" }}>
      <div style={{ background: "#fff", borderRadius: 16, boxShadow: "0 12px 40px rgba(15,23,42,.08)", overflow: "hidden" }}>
        <div style={{ padding: 18, borderBottom: "1px solid #e5e7eb", background: "linear-gradient(135deg,#f8fafc,#eef2ff)" }}>
          <button
            onClick={onVolver}
            style={{ display: "inline-flex", alignItems: "center", gap: 6, marginBottom: 10, background: "#fff", border: "1px solid #dbe4f0", borderRadius: 999, padding: "6px 14px", fontSize: 12, fontWeight: 800, color: "#4f46e5", cursor: "pointer" }}
          >
            ← Volver a Backoffice
          </button>
          <div style={{ fontSize: 11, fontWeight: 800, letterSpacing: ".18em", color: "#4f46e5", textTransform: "uppercase" }}>
            Backoffice
          </div>
          <h2 style={{ margin: "8px 0 0", fontSize: 26, fontWeight: 900, color: "#111827" }}>{sub.nombre}</h2>
        </div>

        <div style={{ padding: "70px 24px", textAlign: "center" }}>
          <div style={{ width: 88, height: 88, borderRadius: 24, background: sub.fondo, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 42, margin: "0 auto 20px" }}>
            {sub.icono}
          </div>
          <h3 style={{ margin: 0, fontSize: 20, fontWeight: 900, color: "#0f172a" }}>Módulo en desarrollo</h3>
          <p style={{ margin: "10px auto 0", maxWidth: 460, fontSize: 13.5, lineHeight: 1.6, color: "#64748b" }}>
            {sub.descripcion}
          </p>
          <p style={{ margin: "18px auto 0", maxWidth: 460, fontSize: 12.5, lineHeight: 1.6, color: "#94a3b8" }}>
            La pantalla todavía no está construida. La navegación ya quedó lista, así que
            cuando definamos qué debe mostrar solo se enchufa aquí.
          </p>
        </div>
      </div>
    </div>
  );
}

const EMPRESAS_FILTRO = [
  { id: "TODOS", label: "Todos" },
  { id: "NOVONET", label: "Novonet" },
  { id: "VELSA", label: "Velsa" },
  { id: "SEMILLERO", label: "Semillero" },
];

function FiltroEmpresa({ valor, onCambiar }) {
  // El backend ya limita los registros a la empresa del token: un usuario que
  // no sea ADMINISTRADOR no puede ver la otra empresa aunque pulse el botón
  // (recibiría un 403). Mostrarle el selector solo genera un error confuso,
  // así que se le enseña su empresa como etiqueta fija.
  return (
    <div style={{ display: "inline-flex", background: "#f1f5f9", border: "1px solid #e2e8f0", borderRadius: 999, padding: 4, gap: 4 }}>
      {EMPRESAS_FILTRO.map((e) => {
        const activo = (valor || "TODOS") === e.id;
        return (
          <button
            key={e.id}
            type="button"
            onClick={() => onCambiar(e.id)}
            style={{
              padding: "7px 16px",
              borderRadius: 999,
              border: "none",
              background: activo ? "#4f46e5" : "transparent",
              color: activo ? "#fff" : "#475569",
              fontWeight: 800,
              fontSize: 12.5,
              cursor: "pointer",
              transition: "all .15s",
              whiteSpace: "nowrap",
            }}
          >
            {e.label}
          </button>
        );
      })}
    </div>
  );
}

// ═══════════════════════════════════════════════════════════════════════════
// EXPLORADOR DE FECHAS  ·  Año → Mes → Día → registros
// ═══════════════════════════════════════════════════════════════════════════
// Navegación común a TODOS los submódulos de Backoffice. Se agrupa por
// FECHA REGISTRO (`fecha_registro_sistema`), que es cuándo se cargó la venta.
//
// ⚠️ ZONA HORARIA — esto importa de verdad aquí.
// La columna es un timestamp guardado en UTC. Una venta cargada el 15/08 a las
// 20:30 en Ecuador (UTC-5) se almacena como 16/08 01:30 UTC. Si se agrupara
// cortando el texto de la fecha, esa venta aparecería en el día equivocado y
// los conteos diarios no cuadrarían con lo que vio el asesor.
// Por eso la fecha calendario se calcula siempre en America/Guayaquil, igual
// que hace el módulo de Jotform en SQL con `- INTERVAL '5 hours'`.
const MESES_ES = ["Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio", "Julio", "Agosto", "Septiembre", "Octubre", "Noviembre", "Diciembre"];
const DIAS_ES = ["Domingo", "Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado"];

const fmtFechaEC = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/Guayaquil", year: "numeric", month: "2-digit", day: "2-digit",
});

/** Devuelve la fecha calendario en Ecuador como "YYYY-MM-DD", o null. */
function fechaCalendarioEC(valor) {
  if (!valor) return null;
  const s = String(valor).trim();
  // Solo fechas SIN hora ("2026-10-06") se toman tal cual; un timestamp UTC se convierte a hora Ecuador.
  const match = s.match(/^(\d{4}-\d{2}-\d{2})$/);
  if (match) return match[1];

  const d = new Date(s);
  if (Number.isNaN(d.getTime())) return null;
  return fmtFechaEC.format(d);
}

/** "2026-01-01" → "Martes 01/01/2026" */
function etiquetaDia(iso) {
  const [a, m, d] = iso.split("-");
  // Mediodía para que ningún desfase horario cambie el día de la semana.
  const fecha = new Date(`${iso}T12:00:00`);
  return `${DIAS_ES[fecha.getDay()]} ${d}/${m}/${a}`;
}

const ETAPAS_JOTFORM_RESUMEN = [
  "ACTIVO",
  "PREPLANIFICADO",
  "ASIGNADO",
  "PRESERVICIO",
  "FACTIBLE",
  "EN VERIFICACIÓN",
  "INCORTE",
  "CANCELADO",
  "FISCALIZACIÓN",
  "CRUCE DE VENTA CON OTRO ASESOR",
  "REGULARIZACION",
  "REPLANIFICADO",
  "DETENIDO",
];

function crearContadoresEtapas() {
  return Object.fromEntries(
    ETAPAS_JOTFORM_RESUMEN.map((etapa) => [etapa, 0])
  );
}

function sumarEtapa(contadores, row) {
  const norm = (v) =>
    String(v || "")
      .trim()
      .toUpperCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "");

  // Priorizamos netlife_estatus_real (v2); si viene vacío, usamos estatus_envio (v1)
  const v2 = norm(row?.netlife_estatus_real);
  const v1 = norm(row?.estatus_envio);
  const val = v2 || v1;

  if (!val) return;

  const check = (valor, target) => {
    // 1. Coincidencia exacta
    if (valor === target) return true;

    // 2. Coincidencias flexibles / parciales específicas por etapa
    if (target === "PREPLANIFICADO") {
      return (valor.includes("PLANIF") || valor.includes("PALNIF")) && !(valor.includes("REPLANIFIC") && !valor.includes("PREPLANIFIC"));
    }
    if (target === "PRESERVICIO") {
      return valor.includes("PRESERV") || valor.includes("PRESE");
    }
    if (target === "FACTIBLE") {
      return valor.includes("FACTIB");
    }
    if (target === "ASIGNADO") {
      return valor.includes("ASIGN");
    }
    if (target === "ACTIVO") {
      // Evita falsos positivos con "INACTIVO" o "DESACTIVADO"
      return valor.includes("ACTIV") && !valor.includes("INACTIV") && !valor.includes("DESACTIV");
    }
    if (target === "REGULARIZACION") {
      return valor.includes("REGULARIZ");
    }
    if (target === "REPLANIFICADO") {
      return valor.includes("REPLANIFIC") && !valor.includes("PREPLANIFIC");
    }
    if (target === "DETENIDO") {
      return valor.includes("DETENID");
    }

    return valor.includes(target);
  };

  for (const s of ETAPAS_JOTFORM_RESUMEN) {
    const sNorm = norm(s);
    if (check(val, sNorm)) {
      contadores[s]++;
      return; // Suma en la primera etapa que coincida y sale
    }
  }
}

/**
 * Agrupa registros en años → meses → días, cada nivel con su cantidad.
 * Los registros sin fecha válida no se pierden: se juntan en un grupo aparte
 * para que nadie desaparezca del sistema sin que se note.
 */
function agruparPorFecha(rows, campo = "fecha_registro_sistema") {
  const anios = new Map();
  const sinFecha = [];

  for (const row of rows) {
    const iso = fechaCalendarioEC(row?.[campo]);

    if (!iso) {
      sinFecha.push(row);
      continue;
    }

    const [a, m] = iso.split("-");

    // ─────────────────────────────────────────────
    // AÑO
    // ─────────────────────────────────────────────
    if (!anios.has(a)) {
      anios.set(a, {
        anio: a,
        cantidad: 0,
        etapas: crearContadoresEtapas(),
        meses: new Map(),
      });
    }

    const anio = anios.get(a);

    anio.cantidad++;
    sumarEtapa(anio.etapas, row);

    // ─────────────────────────────────────────────
    // MES
    // ─────────────────────────────────────────────
    if (!anio.meses.has(m)) {
      anio.meses.set(m, {
        mes: m,
        cantidad: 0,
        etapas: crearContadoresEtapas(),
        dias: new Map(),
      });
    }

    const mes = anio.meses.get(m);

    mes.cantidad++;
    sumarEtapa(mes.etapas, row);

    // ─────────────────────────────────────────────
    // DÍA
    // ─────────────────────────────────────────────
    if (!mes.dias.has(iso)) {
      mes.dias.set(iso, {
        iso,
        cantidad: 0,
        etapas: crearContadoresEtapas(),
      });
    }

    const dia = mes.dias.get(iso);

    dia.cantidad++;
    sumarEtapa(dia.etapas, row);
  }

  const lista = [...anios.values()]
    .map((a) => ({
      ...a,

      meses: [...a.meses.values()]
        .map((m) => ({
          ...m,

          dias: [...m.dias.values()]
            .sort((x, y) => (x.iso < y.iso ? 1 : -1)),
        }))
        .sort((x, y) => Number(y.mes) - Number(x.mes)),
    }))
    .sort((x, y) => Number(y.anio) - Number(x.anio));

  return {
    anios: lista,
    sinFecha,
  };
}

function BotonNivel({
  titulo,
  cantidad,
  etapas,
  color,
  fondo,
  borde,
  onClick,
  ancho = 240,
  mostrarEtapas = false,
}) {
  const [hover, setHover] = useState(false);

  return (
    <button
      type="button"
      onClick={onClick}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      style={{
        textAlign: "left",
        background: "#fff",
        border: `1px solid ${hover ? color : borde}`,
        borderRadius: 10,
        padding: "11px 14px",
        cursor: "pointer",
        boxSizing: "border-box",

        width: mostrarEtapas ? "100%" : ancho,
        minWidth: mostrarEtapas ? 340 : ancho,

        display: mostrarEtapas ? "grid" : "flex",
        gridTemplateColumns: mostrarEtapas ? "240px minmax(0, 1fr)" : undefined,
        alignItems: "center",
        justifyContent: "space-between",
        gap: 18,

        boxShadow: hover
          ? `0 8px 18px ${color}22`
          : "0 3px 10px rgba(15,23,42,.04)",

        transform: hover ? "translateY(-1px)" : "none",
        transition: "all .16s ease-out",
      }}
    >
      {/* IZQUIERDA */}
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "minmax(0, 1fr) auto",
          alignItems: "center",
          gap: 10,
          width: mostrarEtapas ? 240 : "auto",
          minWidth: 0,
          flex: mostrarEtapas ? "0 0 240px" : "1 1 auto",
        }}
      >
        <span
          style={{
            fontSize: 14,
            fontWeight: 900,
            color: "#0f172a",
          }}
        >
          {titulo}
        </span>

        <span
          style={{
            fontSize: 11,
            fontWeight: 800,
            color,
            background: fondo,
            border: `1px solid ${borde}`,
            borderRadius: 999,
            padding: "3px 9px",
            whiteSpace: "nowrap",
          }}
        >
          {cantidad} {cantidad === 1 ? "registro" : "registros"}
        </span>
      </div>

      {/* DERECHA — ETAPAS */}
      {mostrarEtapas && (
        <div
          style={{
            display: "grid",
            // Antes: repeat(5, ...) — fijo a las 5 etapas originales.
            // Ahora se calcula solo, así si mañana se agregan o quitan
            // etapas en ETAPAS_JOTFORM_RESUMEN, la grilla se ajusta sin
            // tener que tocar este número a mano.
            gridTemplateColumns: `repeat(${ETAPAS_JOTFORM_RESUMEN.length}, minmax(100px, 1fr))`,
            alignItems: "center",
            gap: 6,
            width: "100%",
          }}
        >
          {ETAPAS_JOTFORM_RESUMEN.map((etapa) => (
            <div
              key={etapa}
              style={{
                display: "flex",
                flexDirection: "column",
                alignItems: "center",
                justifyContent: "center",
                minWidth: 100,
                minHeight: 48,
                padding: "5px 6px",
                borderRadius: 8,
                background: "#f8fafc",
                border: "1px solid #e5e7eb",
              }}
              title={`${etapa}: ${etapas?.[etapa] ?? 0}`}
            >
              <span
                style={{
                  fontSize: 11,
                  fontWeight: 800,
                  color: "#64748b",
                  textAlign: "center",
                  lineHeight: 1.1,
                  width: "100%",
                  minHeight: 24,
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  overflowWrap: "anywhere",
                }}
              >
                {etapa}
              </span>

              <span
                style={{
                  marginTop: 3,
                  fontSize: 14,
                  fontWeight: 900,
                  color: "#2563eb",
                }}
              >
                {etapas?.[etapa] ?? 0}
              </span>
            </div>
          ))}
        </div>
      )}
    </button>
  );
}

/**
 * Pantalla de navegación por fechas. Se muestra ANTES del contenido de cada
 * submódulo: primero se elige el día (o «Ver todos») y recién ahí aparecen los
 * registros. El nivel actual vive en la URL, así que el botón atrás del
 * navegador retrocede de día → mes → año como uno espera.
 */
function ExploradorFechas({
  rows, cargando, error, tituloModulo, migaModulo,
  color = "#4f46e5", fondo = "#eef2ff", borde = "#c7d2fe",
  nav, navegar, onVolver, onRecargar,
  empresa, onCambiarEmpresa,
  onAbrirRegistro,
}) {
  const { anios, sinFecha } = useMemo(() => agruparPorFecha(rows), [rows]);

  const anioSel = nav.anio ? anios.find((a) => a.anio === nav.anio) : null;
  const mesSel = anioSel && nav.mes ? anioSel.meses.find((m) => m.mes === nav.mes) : null;

  const nivel = mesSel ? "dias" : anioSel ? "meses" : "anios";

  const miga = [
    { texto: "Años", accion: () => navegar.aAnios(), activo: nivel === "anios" },
    ...(anioSel ? [{ texto: anioSel.anio, accion: () => navegar.aMeses(anioSel.anio), activo: nivel === "meses" }] : []),
    ...(mesSel ? [{ texto: MESES_ES[Number(mesSel.mes) - 1], accion: () => navegar.aDias(anioSel.anio, mesSel.mes), activo: nivel === "dias" }] : []),
  ];

  const total = rows.length;

  return (
    <div className="bo-page" style={{ padding: 18, background: "#f3f4f6", minHeight: "100vh", color: "#0f172a" }}>
      <div className="bo-shell" style={{ background: "#fff", borderRadius: 16, boxShadow: "0 12px 40px rgba(15,23,42,.08)", overflow: "hidden" }}>
        <div className="bo-header" style={{ padding: 18, borderBottom: "1px solid #e5e7eb", background: "linear-gradient(135deg,#f8fafc,#eef2ff)" }}>
          <button
            onClick={onVolver}
            style={{ display: "inline-flex", alignItems: "center", gap: 6, marginBottom: 10, background: "#fff", border: "1px solid #dbe4f0", borderRadius: 999, padding: "6px 14px", fontSize: 12, fontWeight: 800, color: "#4f46e5", cursor: "pointer" }}
          >
            ← Volver a Backoffice
          </button>
          <div style={{ fontSize: 11, fontWeight: 800, letterSpacing: ".18em", color, textTransform: "uppercase" }}>
            {migaModulo}
          </div>

          <div className="bo-toolbar" style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
            <h2 style={{ margin: 0, fontSize: 26, fontWeight: 900, color: "#111827" }}>{tituloModulo}</h2>
            <div className="bo-actions" style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
              {onCambiarEmpresa && <FiltroEmpresa valor={empresa} onCambiar={onCambiarEmpresa} />}
              <button
                onClick={() => navegar.aTodos()}
                style={{ padding: "9px 16px", borderRadius: 10, border: `1px solid ${borde}`, background: fondo, color, fontWeight: 800, fontSize: 12.5, cursor: "pointer" }}
              >
                Ver todos ({total})
              </button>
              {onRecargar && (
                <button
                  onClick={onRecargar}
                  style={{ padding: "9px 14px", borderRadius: 10, border: "1px solid #e5e7eb", background: "#fff", color: "#475569", fontWeight: 700, fontSize: 12.5, cursor: "pointer" }}
                >
                  Refrescar
                </button>
              )}
            </div>
          </div>

          {/* Miga de pan: Años › 2026 › Enero */}
          <div style={{ display: "flex", alignItems: "center", gap: 7, marginTop: 12, flexWrap: "wrap" }}>
            {miga.map((p, i) => (
              <span key={p.texto} style={{ display: "inline-flex", alignItems: "center", gap: 7 }}>
                {i > 0 && <span style={{ color: "#cbd5e1", fontSize: 13 }}>›</span>}
                <button
                  onClick={p.accion}
                  disabled={p.activo}
                  style={{
                    background: p.activo ? fondo : "transparent",
                    border: `1px solid ${p.activo ? borde : "transparent"}`,
                    borderRadius: 8, padding: "4px 11px", fontSize: 12.5,
                    fontWeight: 800, color: p.activo ? color : "#64748b",
                    cursor: p.activo ? "default" : "pointer",
                  }}
                >
                  {p.texto}
                </button>
              </span>
            ))}
          </div>
        </div>

        <div style={{ padding: 22 }}>
          {cargando && <p style={{ fontSize: 13, color: "#94a3b8", margin: 0 }}>Cargando registros…</p>}

          {error && (
            <div style={{ padding: "10px 14px", borderRadius: 10, background: "#fef2f2", border: "1px solid #fecaca", fontSize: 12.5, fontWeight: 700, color: "#b91c1c" }}>
              {error}
            </div>
          )}

          {!cargando && !error && anios.length === 0 && (
            <p style={{ fontSize: 13, color: "#94a3b8", margin: 0 }}>Todavía no hay registros con fecha para agrupar.</p>
          )}

          {!cargando && !error && (
            <div style={{ display: "flex", flexDirection: "column", gap: 10, alignItems: nivel === "anios" ? "flex-start" : "stretch", overflowX: "auto", paddingBottom: 2 }}>
              {nivel === "anios" && anios.map((a) => (
                <BotonNivel
                  key={a.anio} titulo={a.anio} cantidad={a.cantidad}
                  color={color} fondo={fondo} borde={borde}
                  onClick={() => navegar.aMeses(a.anio)}
                  ancho={200}
                />
              ))}

              {nivel === "meses" && anioSel.meses.map((m) => (
                <BotonNivel
                  key={m.mes}
                  titulo={MESES_ES[Number(m.mes) - 1]}
                  cantidad={m.cantidad}
                  etapas={m.etapas}
                  color={color}
                  fondo={fondo}
                  borde={borde}
                  onClick={() => navegar.aDias(anioSel.anio, m.mes)}
                  ancho={520}
                  mostrarEtapas={true}
                />
              ))}

              {nivel === "dias" && mesSel.dias.map((d) => (
                <BotonNivel
                  key={d.iso}
                  titulo={etiquetaDia(d.iso)}
                  cantidad={d.cantidad}
                  etapas={d.etapas}
                  color={color}
                  fondo={fondo}
                  borde={borde}
                  ancho={520}
                  mostrarEtapas={true}
                  onClick={() =>
                    navegar.aDia(
                      anioSel.anio,
                      mesSel.mes,
                      d.iso
                    )
                  }
                />
              ))}
            </div>
          )}

          {!cargando && !error && nivel === "anios" && sinFecha.length > 0 && (
            <div style={{ marginTop: 18, padding: "10px 14px", borderRadius: 10, background: "#fffbeb", border: "1px solid #fde68a", fontSize: 12.5, color: "#92400e", fontWeight: 700 }}>
              ⚠ {sinFecha.length} registro{sinFecha.length > 1 ? "s" : ""} sin fecha de registro válida. No aparece{sinFecha.length > 1 ? "n" : ""} en ningún año — usa «Ver todos» para encontrarlo{sinFecha.length > 1 ? "s" : ""}.
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

// CachÃ© breve compartida: al cambiar de submÃ³dulo no se vuelven a descargar
// decenas de miles de filas que ya estÃ¡n en memoria. El refresco manual omite
// esta cachÃ© y las ediciones en tiempo real actualizan tambiÃ©n su contenido.
const cacheRegistrosBackoffice = new Map();
const peticionesRegistrosBackoffice = new Map();
const CACHE_REGISTROS_MS = 60_000;
const FECHA_MINIMA_BACKOFFICE = "2026-06-01";

// Segunda barrera en el navegador: durante un despliegue gradual o si existe
// una respuesta antigua en caché, jamás se muestran filas previas al corte.
const limitarPeriodoBackoffice = (filas = []) => filas.filter((row) => {
  const fecha = fechaCalendarioEC(row?.fecha_registro_sistema);
  return fecha && fecha >= FECHA_MINIMA_BACKOFFICE;
});

/** Carga compartida de registros para el explorador y el tablero. */
function useRegistrosBackoffice(limite = "sin_limite", empresa = "TODOS", filtrosServidor = null) {
  const [rows, setRows] = useState([]);
  const [total, setTotal] = useState(0);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState(null);
  const token = localStorage.getItem("token");
  const buscarServidor = filtrosServidor?.buscar || "";
  const fechaDesdeServidor = filtrosServidor?.fechaDesde || "";
  const fechaHastaServidor = filtrosServidor?.fechaHasta || "";
  const cacheKey = `desde-${FECHA_MINIMA_BACKOFFICE}:${empresa || "TODOS"}:${limite}:${buscarServidor}:${fechaDesdeServidor}:${fechaHastaServidor}`;

  const cargar = useCallback(async (forzar = false) => {
    const cache = cacheRegistrosBackoffice.get(cacheKey);
    if (!forzar && cache && Date.now() - cache.guardadoEn < CACHE_REGISTROS_MS) {
      const filasPermitidas = limitarPeriodoBackoffice(cache.rows);
      setRows(filasPermitidas);
      setTotal(filasPermitidas.length);
      setCargando(false);
      setError(null);
      return;
    }
    setCargando(true);
    setError(null);
    try {
      let peticion = !forzar ? peticionesRegistrosBackoffice.get(cacheKey) : null;
      if (!peticion) {
        const qs = new URLSearchParams({ limit: String(limite) });
        qs.set("vista", "lista");
        if (String(limite) === "sin_limite") qs.set("includeTotal", "false");
        if (empresa && empresa !== "TODOS") qs.set("empresa", empresa);
        if (buscarServidor) qs.set("buscar", buscarServidor);
        if (fechaDesdeServidor) qs.set("fechaDesde", fechaDesdeServidor);
        if (fechaHastaServidor) qs.set("fechaHasta", fechaHastaServidor);
        peticion = fetch(`${API}/api/backoffice?${qs.toString()}`, {
          headers: { Authorization: `Bearer ${token}` },
        }).then(async (respuesta) => {
          const json = await respuesta.json().catch(() => ({}));
          if (!respuesta.ok || !json.success) throw new Error(json.error || `No se pudieron cargar los registros (HTTP ${respuesta.status})`);
          return json;
        });
        peticionesRegistrosBackoffice.set(cacheKey, peticion);
        peticion.finally(() => {
          if (peticionesRegistrosBackoffice.get(cacheKey) === peticion) peticionesRegistrosBackoffice.delete(cacheKey);
        }).catch(() => {});
      }
      const j = await peticion;
      if (!j.success) throw new Error(j.error || "No se pudieron cargar los registros");
      const filasPermitidas = limitarPeriodoBackoffice(j.data || []);
      setRows(filasPermitidas);
      setTotal(filasPermitidas.length);
      cacheRegistrosBackoffice.set(cacheKey, {
        rows: filasPermitidas,
        total: filasPermitidas.length,
        guardadoEn: Date.now(),
      });
    } catch (e) {
      setError(e.message || "Error de conexión");
    } finally {
      setCargando(false);
    }
  }, [token, limite, empresa, cacheKey, buscarServidor, fechaDesdeServidor, fechaHastaServidor]);

  useEffect(() => { cargar(false); }, [cargar]);

  useEffect(() => {
    const socket = getSocketCompartido();
    const actualizar = (evento = {}) => {
      if (!evento.registro) return;
      // El servidor emite el registro completo, pero este listado fue pedido
      // como vista liviana. Mezclar historial y documentos en cada evento
      // hacía crecer la memoria y volvía cada vez más lenta la pantalla.
      const actualizarLista = (actuales) => {
        let huboCambio = false;
        const siguientes = actuales.map((row) => {
          if (String(row.id) !== String(evento.registro.id)) return row;
          const parche = {};
          Object.keys(row).forEach((campo) => {
            if (Object.prototype.hasOwnProperty.call(evento.registro, campo)) {
              parche[campo] = evento.registro[campo];
            }
          });
          const cambioReal = Object.keys(parche).some((campo) => parche[campo] !== row[campo]);
          if (!cambioReal) return row;
          huboCambio = true;
          return { ...row, ...parche };
        });
        return huboCambio ? siguientes : actuales;
      };
      setRows(actualizarLista);
      const cache = cacheRegistrosBackoffice.get(cacheKey);
      if (cache) {
        const rowsActualizadas = actualizarLista(cache.rows);
        if (rowsActualizadas === cache.rows) return;
        cacheRegistrosBackoffice.set(cacheKey, {
          ...cache,
          rows: rowsActualizadas,
        });
      }
    };
    socket.on("backoffice:registro-actualizado", actualizar);
    return () => socket.off("backoffice:registro-actualizado", actualizar);
  }, [cacheKey]);

  return { rows, total, cargando, error, recargar: () => cargar(true) };
}

function CeldaRegistro({ row, campo, textoVacio }) {
  const valor = campo === "id_asesor_comercial"
    ? [row?.id_asesor_comercial, row?.nombre_asesor_comercial].filter(Boolean).join(" · ")
    : campo === "telefonos"
      ? [row?.telf_celular_pin, row?.telf_celular_2, row?.telf_fijo].filter(Boolean).join(" / ")
      : row?.[campo];
  return <CeldaValor campo={campo} valor={valor} textoVacio={textoVacio} />;
}


// ═══════════════════════════════════════════════════════════════════════════
// SUBMÓDULO: WELCOME
// ═══════════════════════════════════════════════════════════════════════════
// Solo entran registros con `netlife_estatus_real = ACTIVO`.
// Se ordenan por `fecha_activacion_netlife` de la más antigua a la más reciente,
// para dar prioridad a las activaciones que llevan más tiempo esperando.
// `estado_welcome` controla este flujo sin modificar las novedades de ATC.
const BLOQUES_WELCOME = [
  { id: "SIN_NOTIFICAR", titulo: "Sin notificar", color: "#b45309", fondo: "#fffbeb", borde: "#fcd34d", valorBD: "SIN_NOTIFICAR" },
  { id: "PENDIENTES", titulo: "Pendiente", color: "#1d4ed8", fondo: "#eff6ff", borde: "#93c5fd", valorBD: "PENDIENTE" },
  { id: "NOTIFICADOS", titulo: "Notificados", color: "#047857", fondo: "#f0fdf4", borde: "#86efac", valorBD: "NOTIFICADO" },
];

function estadoWelcome(row) {
  const v = normalizarEstado(row?.estado_welcome);
  if (v === "PENDIENTE") return "PENDIENTES";
  return v === "NOTIFICADO" ? "NOTIFICADOS" : "SIN_NOTIFICAR";
}

function ordenarWelcome(rows) {
  return [...rows].sort((a, b) => {
    const fa = String(a?.fecha_activacion_netlife || "");
    const fb = String(b?.fecha_activacion_netlife || "");

    // Los que sí tienen fecha siempre van primero; dentro de ellos,
    // la fecha más antigua tiene prioridad.
    if (fa && fb && fa !== fb) return fa < fb ? -1 : 1;
    if (fa && !fb) return -1;
    if (!fa && fb) return 1;

    // Desempate estable por ID.
    return (Number(a?.id) || 0) - (Number(b?.id) || 0);
  });
}

function valorFechaHoraLocal(fecha) {
  const d = fecha instanceof Date ? fecha : new Date(fecha);
  if (Number.isNaN(d.getTime())) return "";
  const local = new Date(d.getTime() - d.getTimezoneOffset() * 60000);
  return local.toISOString().slice(0, 16);
}

function mostrarFechaHoraWelcome(fecha) {
  if (!fecha) return "Sin horario";
  return new Intl.DateTimeFormat("es-EC", {
    timeZone: "America/Guayaquil",
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(fecha));
}

function TarjetaWelcome({
  row, onAbrir, onArrastrar, arrastrando, moviendo,
  seleccionable = false, seleccionado = false, onSeleccionar,
  tituloSeleccion = "Seleccionar para programar",
  bloquearArrastre = false,
  onEditarCampo,
  notificacionWelcome = null,
  onAbrirChatWelcome,
}) {
  const estaMoviendose = moviendo === row.id;
  const [edicion, setEdicion] = useState(null);
  const [guardando, setGuardando] = useState(false);
  const cancelarRef = useRef(false);

  const iniciarEdicion = (campo, etiqueta, valor) => {
    if (guardando) return;
    cancelarRef.current = false;
    setEdicion({ campo, etiqueta, valor: String(valor ?? ""), original: String(valor ?? "") });
  };

  const cancelarEdicion = () => {
    cancelarRef.current = true;
    setEdicion(null);
  };

  const guardarEdicion = async () => {
    if (!edicion || guardando || cancelarRef.current) return;
    const actual = edicion;
    const valor = actual.valor.trim();
    if (valor === actual.original.trim()) {
      setEdicion(null);
      return;
    }
    setGuardando(true);
    const guardado = await onEditarCampo?.(row, actual.campo, actual.etiqueta, valor);
    setGuardando(false);
    if (guardado !== false) setEdicion(null);
  };

  const campoEditable = (campo, etiqueta, valor, prefijo = "", tipo = "text") => {
    if (edicion?.campo === campo) {
      const opciones = opcionesEditorCelda(campo, row);
      const props = {
        autoFocus: true,
        value: edicion.valor,
        disabled: guardando,
        onClick: (e) => e.stopPropagation(),
        onDoubleClick: (e) => e.stopPropagation(),
        onChange: (e) => setEdicion((actual) => ({ ...actual, valor: e.target.value })),
        onBlur: () => void guardarEdicion(),
        onKeyDown: (e) => {
          e.stopPropagation();
          if (e.key === "Enter") e.currentTarget.blur();
          if (e.key === "Escape") cancelarEdicion();
        },
        style: {
          width: "100%", boxSizing: "border-box", padding: "5px 7px", borderRadius: 7,
          border: "1px solid #38bdf8", background: "#fff", color: "#0f172a", fontSize: 11.5,
          outline: "2px solid rgba(56,189,248,.15)",
        },
      };
      return opciones ? (
        <select {...props}>
          <option value="">Seleccionar...</option>
          {!opciones.includes(edicion.valor) && edicion.valor && <option value={edicion.valor}>{edicion.valor}</option>}
          {opciones.map((opcion) => <option key={opcion} value={opcion}>{opcion}</option>)}
        </select>
      ) : <input {...props} type={tipo} />;
    }
    return (
      <div
        title={`${etiqueta}: doble clic para editar`}
        onDoubleClick={(e) => { e.stopPropagation(); iniciarEdicion(campo, etiqueta, valor); }}
        style={{ cursor: "text", borderRadius: 5, padding: "1px 3px", margin: "0 -3px" }}
      >
        {prefijo}{valor || "—"}
      </div>
    );
  };

  return (
    <div
      draggable={!estaMoviendose && !bloquearArrastre && !edicion}
      onDragStart={(e) => {
        e.dataTransfer.effectAllowed = "move";
        e.dataTransfer.setData("text/plain", String(row.id));
        onArrastrar(row.id);
      }}
      onDragEnd={() => {
        onArrastrar(null);
      }}
      title="Doble clic sobre un dato para editar · arrastra para cambiar de bloque"
      style={{
        width: "100%",
        boxSizing: "border-box",
        textAlign: "left",
        background: arrastrando === row.id ? "#f8fafc" : "#fff",
        border: `1px solid ${arrastrando === row.id ? "#10b981" : "#e5e7eb"}`,
        borderRadius: 12,
        padding: 13,
        paddingRight: 108,
        position: "relative",
        cursor: estaMoviendose ? "wait" : bloquearArrastre || edicion ? "default" : "grab",
        opacity: estaMoviendose ? 0.6 : 1,
        boxShadow: "0 2px 8px rgba(15,23,42,.05)",
        display: "flex",
        flexDirection: "column",
        gap: 7,
        userSelect: "none",
      }}
    >
      <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 8 }}>
        <div style={{ flex: 1, minWidth: 0, fontSize: 13.5, fontWeight: 900, color: "#0f172a", lineHeight: 1.3 }}>
          {campoEditable("nombre_cliente_completo", "Nombre del cliente", row.nombre_cliente_completo)}
        </div>
        <div style={{ position: "absolute", top: 12, right: 22, width: 66, display: "flex", flexDirection: "column", alignItems: "center", gap: 22, zIndex: 1 }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 7 }}>
            <span style={{ fontSize: 11.5, fontWeight: 800, color: "#94a3b8" }}>#{row.id}</span>
            {seleccionable && (
              <input
                type="checkbox"
                checked={seleccionado}
                aria-label={`Seleccionar registro ${row.id}`}
                title={tituloSeleccion}
                onClick={(e) => e.stopPropagation()}
                onChange={(e) => onSeleccionar?.(row.id, e.target.checked)}
                style={{ width: 19, height: 19, accentColor: "#0ea5e9", cursor: "pointer", flex: "none" }}
              />
            )}
          </div>
          <button
            type="button"
            onClick={(e) => { e.stopPropagation(); onAbrir?.(row.id); }}
            title="Abrir detalle completo"
            style={{ padding: "5px 12px", borderRadius: 8, border: "1px solid #bfdbfe", background: "#eff6ff", color: "#1d4ed8", fontSize: 10.5, fontWeight: 900, cursor: "pointer" }}
          >
            👁 Ver
          </button>
        </div>
      </div>

      <div style={{ fontSize: 11.5, color: "#64748b", lineHeight: 1.6 }}>
        <div style={{ fontSize: 11, fontWeight: 800, color: "#475569" }}>
          {campoEditable("fecha_activacion_netlife", "Fecha de activación", row.fecha_activacion_netlife ? String(row.fecha_activacion_netlife).slice(0, 10) : "", "📅 Activación: ", "date")}
        </div>
        {campoEditable("numero_identificacion", "Cédula", row.numero_identificacion, "CI: ")}
        {campoEditable("netlife_login", "Login", row.netlife_login, "Login: ")}
        {campoEditable("plan_contratado_final", "Plan contratado", row.plan_contratado_final || row.plan_contratado, "Plan: ")}
        {campoEditable("forma_pago", "Forma de pago", row.forma_pago, "Pago: ")}
        {campoEditable("ciclo_facturacion", "Ciclo de facturación", row.ciclo_facturacion, "Ciclo: ")}
        {row.codigo_asesor && <div>Asesor: {row.codigo_asesor}</div>}
        {edicion && <div style={{ marginTop: 4, color: guardando ? "#0369a1" : "#64748b", fontSize: 10.5, fontWeight: 700 }}>{guardando ? "Guardando…" : "Enter o clic fuera para guardar · Esc para cancelar"}</div>}
      </div>

      {notificacionWelcome && (
        <button
          type="button"
          className="bo-welcome-chat-button"
          disabled={!notificacionWelcome.conversation_id}
          title={notificacionWelcome.conversation_id ? "Abrir conversación del cliente" : "La conversación todavía no está disponible"}
          onClick={(e) => {
            e.stopPropagation();
            onAbrirChatWelcome?.(notificacionWelcome);
          }}
        >
          💬 {notificacionWelcome.conversation_id ? "Ver chat" : "Chat no disponible"}
        </button>
      )}
    </div>
  );
}

function BloqueWelcome({
  bloque, rows, onAbrir, onMarcarNotificado,
  onArrastrar, onSoltar, arrastrando, sobreBloque, onSobreBloque, moviendo,
}) {
  const activo = sobreBloque === bloque.id;

  return (
    <div
      onDragOver={(e) => {
        e.preventDefault();
        e.dataTransfer.dropEffect = "move";
        if (sobreBloque !== bloque.id) onSobreBloque?.(bloque.id);
      }}
      onDragLeave={() => {
        onSobreBloque?.((b) => (b === bloque.id ? null : b));
      }}
      onDrop={(e) => {
        e.preventDefault();
        onSoltar(bloque.id, e);
      }}
      style={{
        background: activo ? bloque.fondo : "#fafbfc",
        border: `2px ${activo ? "dashed" : "solid"} ${activo ? bloque.color : "#e5e7eb"}`,
        borderRadius: 14,
        padding: 14,
        minHeight: 360,
        transition: "background .15s, border-color .15s",
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: 9, marginBottom: 14 }}>
        <span style={{ width: 4, height: 18, borderRadius: 4, background: bloque.color, flex: "none" }} />
        <h3 style={{ margin: 0, fontSize: 14, fontWeight: 900, color: bloque.color, textTransform: "uppercase", letterSpacing: ".04em" }}>
          {bloque.titulo}
        </h3>
        <span
          style={{
            marginLeft: "auto",
            fontSize: 11.5,
            fontWeight: 800,
            color: bloque.color,
            background: bloque.fondo,
            border: `1px solid ${bloque.borde}`,
            borderRadius: 999,
            padding: "2px 10px",
          }}
        >
          {rows.length}
        </span>
      </div>

      <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        {rows.length === 0 ? (
          <div
            style={{
              padding: "30px 12px",
              textAlign: "center",
              fontSize: 12,
              color: "#94a3b8",
              border: "1px dashed #e2e8f0",
              borderRadius: 10,
            }}
          >
            No hay registros en este bloque.
          </div>
        ) : (
          rows.map((row) => (
            <div key={row.id} style={{ display: "flex", flexDirection: "column", gap: 7 }}>
              <TarjetaWelcome
                row={row}
                onAbrir={onAbrir}
                onArrastrar={onArrastrar}
                arrastrando={arrastrando}
                moviendo={moviendo}
              />
              {bloque.id === "SIN_NOTIFICAR" && (
                <button
                  type="button"
                  onClick={() => onMarcarNotificado(row.id)}
                  style={{
                    alignSelf: "stretch",
                    padding: "8px 10px",
                    borderRadius: 9,
                    border: "1px solid #bbf7d0",
                    background: "#f0fdf4",
                    color: "#166534",
                    fontSize: 11,
                    fontWeight: 800,
                    cursor: "pointer",
                  }}
                >
                  ✓ Marcar como notificado
                </button>
              )}
            </div>
          ))
        )}
      </div>
    </div>
  );
}

function TableroWelcome({ onVolver, onAbrirRegistro, empresa, onCambiarEmpresa }) {
  const { rows: todas, cargando, error, recargar } = useRegistrosBackoffice("sin_limite", empresa);
  const [rows, setRows] = useState([]);
  const [detalleId, setDetalleId] = useState(null);
  const [busqueda, setBusqueda] = useState("");
  const [aviso, setAviso] = useState(null);
  const [fechaDesdeWelcome, setFechaDesdeWelcome] = useState(() => rangoMesActualEC().fechaDesde);
  const [fechaHastaWelcome, setFechaHastaWelcome] = useState(() => rangoMesActualEC().fechaHasta);
  const [filtrosWelcome, setFiltrosWelcome] = useState(() => ({ busqueda: "", ...rangoMesActualEC() }));
  const [arrastrando, setArrastrando] = useState(null);
  const [sobreBloque, setSobreBloque] = useState(null);
  const [moviendo, setMoviendo] = useState(null);
  const [seleccionados, setSeleccionados] = useState(() => new Set());
  const [modoExportacion, setModoExportacion] = useState(false);
  const [seleccionadosExportacion, setSeleccionadosExportacion] = useState(() => new Set());
  const [inicioEnvio, setInicioEnvio] = useState(() => valorFechaHoraLocal(new Date(Date.now() + 5 * 60 * 1000)));
  const [programaciones, setProgramaciones] = useState({});
  const [programando, setProgramando] = useState(false);
  const [cancelandoId, setCancelandoId] = useState(null);
  const [seleccionadosPendientes, setSeleccionadosPendientes] = useState(() => new Set());
  const [cancelandoPendientes, setCancelandoPendientes] = useState(false);
  const [configWelcome, setConfigWelcome] = useState(null);
  const [respuestasWelcome, setRespuestasWelcome] = useState([]);
  const [mostrarChatWelcome, setMostrarChatWelcome] = useState(false);
  const [chatConversacionId, setChatConversacionId] = useState(null);
  const [chatClienteWelcome, setChatClienteWelcome] = useState("");
  const [chatRespuestaWelcome, setChatRespuestaWelcome] = useState(null);
  const [filtrarRespondieron, setFiltrarRespondieron] = useState(false);
  const [filtrarPositivas, setFiltrarPositivas] = useState(false);
  const [alertasWelcomeCerradas, setAlertasWelcomeCerradas] = useState(() => new Set());
  const token = localStorage.getItem("token");
  const puedeConfirmarRespuestaWelcome = useMemo(() => {
    try {
      const perfil = String(JSON.parse(localStorage.getItem("userProfile") || "{}").perfil || "").trim().toUpperCase();
      return ["ATC", "ADMINISTRADOR"].includes(perfil);
    } catch {
      return false;
    }
  }, []);

  const cargarOperacionWelcome = useCallback(async () => {
    try {
      const [rc, rr] = await Promise.all([
        fetch(`${API}/api/backoffice/welcome/config`, { headers: { Authorization: `Bearer ${token}` } }),
        fetch(`${API}/api/backoffice/welcome/respuestas`, { headers: { Authorization: `Bearer ${token}` } }),
      ]);
      const [jc, jr] = await Promise.all([rc.json(), rr.json()]);
      if (jc.success) setConfigWelcome({ ...jc.data, variantes: jc.variantes || [] });
      if (jr.success) setRespuestasWelcome(jr.data || []);
    } catch (e) { console.error("[WELCOME] Operación:", e); }
  }, [token]);

  const cargarProgramaciones = useCallback(async () => {
    try {
      const respuesta = await fetch(`${API}/api/backoffice/welcome/programaciones`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const json = await respuesta.json();
      if (!respuesta.ok || !json.success) throw new Error(json.error || "No se pudieron cargar los horarios");
      const mapa = {};
      (json.data || []).forEach((item) => { mapa[String(item.registro_id)] = item; });
      setProgramaciones(mapa);
    } catch (errorProgramaciones) {
      console.error("[WELCOME] Programaciones:", errorProgramaciones);
    }
  }, [token]);

  useEffect(() => {
    // Welcome solo trabaja con ventas ACTIVAS que ya están REGULARIZADAS.
    const activasRegularizadas = (todas || []).filter(
      (r) => normalizarEstado(r?.netlife_estatus_real) === "ACTIVO"
        && bloqueDeRegistro(r) === "REGULARIZADO"
    );
    setRows(ordenarWelcome(activasRegularizadas));
  }, [todas]);

  useEffect(() => {
    const disponibles = new Set(
      rows.filter((row) => estadoWelcome(row) === "SIN_NOTIFICAR").map((row) => String(row.id))
    );
    setSeleccionados((actuales) => new Set([...actuales].filter((id) => disponibles.has(id))));
  }, [rows]);

  useEffect(() => {
    const disponibles = new Set(
      rows.filter((row) => estadoWelcome(row) === "PENDIENTES" && programaciones[String(row.id)])
        .map((row) => String(row.id))
    );
    setSeleccionadosPendientes((actuales) => new Set(
      [...actuales].filter((id) => disponibles.has(id))
    ));
  }, [rows, programaciones]);

  useEffect(() => { cargarProgramaciones(); cargarOperacionWelcome(); }, [cargarProgramaciones, cargarOperacionWelcome]);

  // Refleja una respuesta entrante sin obligar al usuario a esperar el refresco
  // periódico. El endpoint sigue siendo la fuente de verdad de texto, fecha y chat.
  useEffect(() => {
    const socket = getSocketCompartido();
    const actualizarRespuestas = () => cargarOperacionWelcome();
    socket.on("welcome:respuesta", actualizarRespuestas);
    return () => socket.off("welcome:respuesta", actualizarRespuestas);
  }, [cargarOperacionWelcome]);

  useEffect(() => {
    if (!mostrarChatWelcome) return undefined;
    const overflowAnterior = document.body.style.overflow;
    const cerrarConEscape = (evento) => {
      if (evento.key === "Escape") setMostrarChatWelcome(false);
    };
    document.body.style.overflow = "hidden";
    window.addEventListener("keydown", cerrarConEscape);
    return () => {
      document.body.style.overflow = overflowAnterior;
      window.removeEventListener("keydown", cerrarConEscape);
    };
  }, [mostrarChatWelcome]);

  // El worker cambia PENDIENTE → NOTIFICADO sin depender del navegador.
  // Esta actualización periódica refleja esos cambios en el Kanban abierto.
  useEffect(() => {
    const intervalo = setInterval(() => {
      recargar();
      cargarProgramaciones();
      cargarOperacionWelcome();
    }, 30000);
    return () => clearInterval(intervalo);
  }, [recargar, cargarProgramaciones, cargarOperacionWelcome]);

  const editarCampoWelcome = async (row, campo, etiqueta, valor) => {
    try {
      const respuesta = await fetch(`${API}/api/backoffice/${row.id}`, { method:"PUT", headers:{"Content-Type":"application/json",Authorization:`Bearer ${token}`}, body:JSON.stringify({[campo]:valor.trim()}) });
      const json = await respuesta.json().catch(() => ({}));
      if (!respuesta.ok || !json.success) throw new Error(json.error || "No se pudo guardar");
      setRows((actuales) => actuales.map((r) => String(r.id) === String(row.id) ? {...r,[campo]:valor.trim()} : r));
      return true;
    } catch (e) {
      setAviso(`❌ No se pudo actualizar ${etiqueta}: ${e.message}`);
      return false;
    }
  };

  const cambiarPausaWelcome = async () => {
    const accion = configWelcome?.paused ? "reanudar" : "pausar";
    try {
      const respuesta = await fetch(`${API}/api/backoffice/welcome/${accion}`, {method:"POST",headers:{Authorization:`Bearer ${token}`}});
      const json = await respuesta.json();
      if (!respuesta.ok || !json.success) throw new Error(json.error || "No se pudo actualizar la cola");
      await cargarOperacionWelcome(); await cargarProgramaciones();
      setAviso(`✅ Envíos ${accion === "pausar" ? "pausados" : "reanudados"}.`);
    } catch (e) { setAviso(`❌ ${e.message}`); }
  };

  const notificacionPorRegistro = useMemo(() => {
    const mapa = new Map();
    for (const notificacion of respuestasWelcome) {
      const clave = String(notificacion.registro_id);
      // El endpoint llega del más reciente al más antiguo.
      if (!mapa.has(clave)) mapa.set(clave, notificacion);
    }
    return mapa;
  }, [respuestasWelcome]);

  const respuestaPorRegistro = useMemo(() => {
    const mapa = new Map();
    for (const [registroId, notificacion] of notificacionPorRegistro) {
      if (notificacion.response_status === "DUDA" && !notificacion.attended) mapa.set(registroId, notificacion);
    }
    return mapa;
  }, [notificacionPorRegistro]);

  const abrirChatRespuestaWelcome = async (respuesta) => {
    if (!respuesta.conversation_id) {
      setAviso("⚠️ La conversación de este cliente todavía no está disponible.");
      return;
    }
    setChatConversacionId(respuesta.conversation_id);
    setChatClienteWelcome(respuesta.nombre_cliente_completo || "Cliente");
    setChatRespuestaWelcome(respuesta);
    setMostrarChatWelcome(true);
  };

  const marcarRespuestaPositiva = async (respuesta) => {
    try {
      const resultado = await fetch(`${API}/api/backoffice/welcome/respuestas/${respuesta.id}/positiva`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
      });
      const json = await resultado.json().catch(() => ({}));
      if (!resultado.ok || !json.success) throw new Error(json.error || "No se pudo confirmar la respuesta");
      setRespuestasWelcome((actuales) => actuales.map((item) =>
        String(item.id) === String(respuesta.id) ? { ...item, response_status: "POSITIVA" } : item
      ));
      setChatRespuestaWelcome((actual) => actual && String(actual.id) === String(respuesta.id)
        ? { ...actual, response_status: "POSITIVA" }
        : actual);
      setAviso(`✅ Respuesta positiva confirmada para ${respuesta.nombre_cliente_completo || "el cliente"}.`);
    } catch (errorPositiva) {
      setAviso(`❌ ${errorPositiva.message}`);
    }
  };

  const consultarWelcome = () => setFiltrosWelcome({ busqueda, fechaDesde: fechaDesdeWelcome, fechaHasta: fechaHastaWelcome });
  const limpiarFiltrosWelcome = () => {
    setBusqueda("");
    setFechaDesdeWelcome("");
    setFechaHastaWelcome("");
    setFiltrosWelcome({ busqueda: "", fechaDesde: "", fechaHasta: "" });
  };

  const filtradas = (() => {
    return filtrarRegistrosBackoffice(rows, filtrosWelcome.busqueda).filter((r) => {
      const fecha = fechaCalendarioEC(r.fecha_registro_sistema);
      if (filtrosWelcome.fechaDesde && (!fecha || fecha < filtrosWelcome.fechaDesde)) return false;
      if (filtrosWelcome.fechaHasta && (!fecha || fecha > filtrosWelcome.fechaHasta)) return false;
      return true;
    });
  })();

  const porBloque = { SIN_NOTIFICAR: [], PENDIENTES: [], NOTIFICADOS: [] };
  for (const row of filtradas) {
    porBloque[estadoWelcome(row)].push(row);
  }
  const respuestasNotificados = porBloque.NOTIFICADOS
    .map((row) => notificacionPorRegistro.get(String(row.id)))
    .filter((respuesta) => Boolean(respuesta?.response_status));
  const positivas = respuestasNotificados.filter((respuesta) => respuesta.response_status === "POSITIVA").length;
  const dudas = respuestasNotificados.filter((respuesta) => respuesta.response_status === "DUDA");
  const respuestasPendientes = dudas.filter((respuesta) => !respuesta.attended);
  const respondieron = respuestasPendientes.length;
  const sinAtender = respuestasPendientes.length;
  const claveAlertaWelcome = (respuesta) => `${respuesta.id}:${respuesta.responded_at || "sin-fecha"}`;
  const dudasVisibles = dudas.filter(
    (respuesta) => !respuesta.attended && !alertasWelcomeCerradas.has(claveAlertaWelcome(respuesta))
  );
  const porBloqueVisible = {
    ...porBloque,
    NOTIFICADOS: filtrarPositivas
      ? porBloque.NOTIFICADOS.filter((row) => notificacionPorRegistro.get(String(row.id))?.response_status === "POSITIVA")
      : filtrarRespondieron
        ? porBloque.NOTIFICADOS.filter((row) => respuestaPorRegistro.has(String(row.id)))
        : porBloque.NOTIFICADOS,
  };

  const filtroRespuestasActivo = filtrarRespondieron || filtrarPositivas;
  const bloquesWelcomeVisibles = filtroRespuestasActivo
    ? BLOQUES_WELCOME.filter((bloque) => bloque.id === "NOTIFICADOS")
    : BLOQUES_WELCOME;

  const cambiarSeleccion = (id, marcado) => {
    setSeleccionados((actuales) => {
      const siguientes = new Set(actuales);
      const clave = String(id);
      if (marcado) siguientes.add(clave);
      else siguientes.delete(clave);
      return siguientes;
    });
  };

  const seleccionarTodosSinNotificar = (marcado) => {
    setSeleccionados(marcado
      ? new Set(porBloque.SIN_NOTIFICAR.map((row) => String(row.id)))
      : new Set());
  };

  const seleccionarSiguienteLoteWelcome = () => {
    const siguienteLote = porBloque.SIN_NOTIFICAR
      .filter((row) => !seleccionados.has(String(row.id)))
      .slice(0, 10)
      .map((row) => String(row.id));

    if (!siguienteLote.length) {
      setAviso("Todos los registros visibles sin notificar ya están seleccionados.");
      return;
    }

    setSeleccionados((actuales) => new Set([...actuales, ...siguienteLote]));
    const totalSeleccionados = seleccionados.size + siguienteLote.length;
    setAviso(`Lote agregado: ${siguienteLote.length}. Total preparado: ${totalSeleccionados} registros.`);
  };

  const programarSeleccionados = async () => {
    const ordenados = rows
      .filter((row) => estadoWelcome(row) === "SIN_NOTIFICAR")
      .filter((row) => seleccionados.has(String(row.id)))
      .map((row) => row.id);
    if (!ordenados.length) {
      setAviso("⚠️ Selecciona al menos un registro de Sin notificar.");
      return;
    }
    const inicio = new Date(inicioEnvio);
    if (!inicioEnvio || Number.isNaN(inicio.getTime())) {
      setAviso("⚠️ Selecciona una fecha y hora de inicio válida.");
      return;
    }

    setProgramando(true);
    setAviso(null);
    try {
      const respuesta = await fetch(`${API}/api/backoffice/welcome/programar`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ registro_ids: ordenados, inicio: inicio.toISOString() }),
      });
      const json = await respuesta.json().catch(() => ({}));
      if (!respuesta.ok || !json.success) throw new Error(json.error || "No se pudo crear la programación");

      const mapaNuevo = {};
      (json.data || []).forEach((item) => { mapaNuevo[String(item.registro_id)] = item; });
      setProgramaciones((actuales) => ({ ...actuales, ...mapaNuevo }));
      setSeleccionados(new Set());
      await recargar();
      const ultima = json.data?.[json.data.length - 1]?.scheduled_at;
      setAviso(`✅ ${ordenados.length} notificación${ordenados.length === 1 ? "" : "es"} programada${ordenados.length === 1 ? "" : "s"} con intervalos aleatorios de 5 a 7 minutos${ultima ? `, hasta ${mostrarFechaHoraWelcome(ultima)}` : ""}.`);
    } catch (errorProgramar) {
      setAviso(`❌ ${errorProgramar.message}`);
    } finally {
      setProgramando(false);
    }
  };

  const cancelarProgramacion = async (registroId) => {
    setCancelandoId(String(registroId));
    setAviso(null);
    try {
      const respuesta = await fetch(`${API}/api/backoffice/welcome/programaciones/${registroId}/cancelar`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
      });
      const json = await respuesta.json().catch(() => ({}));
      if (!respuesta.ok || !json.success) throw new Error(json.error || "No se pudo cancelar");
      setProgramaciones((actuales) => {
        const siguientes = { ...actuales };
        delete siguientes[String(registroId)];
        return siguientes;
      });
      await recargar();
      setAviso(`✅ Programación de #${registroId} cancelada; el registro volvió a Sin notificar.`);
    } catch (errorCancelar) {
      setAviso(`❌ ${errorCancelar.message}`);
      await cargarProgramaciones();
      await recargar();
    } finally {
      setCancelandoId(null);
    }
  };

  const cambiarSeleccionPendiente = (id, marcado) => {
    setSeleccionadosPendientes((actuales) => {
      const siguientes = new Set(actuales);
      const clave = String(id);
      if (marcado) siguientes.add(clave);
      else siguientes.delete(clave);
      return siguientes;
    });
  };

  const cancelarProgramaciones = async ({ todas = false } = {}) => {
    const ids = todas ? [] : [...seleccionadosPendientes];
    if (!todas && !ids.length) {
      setAviso("Selecciona al menos un envio pendiente para cancelar.");
      return;
    }
    const cantidadEsperada = todas ? Object.keys(programaciones).length : ids.length;
    if (!cantidadEsperada) {
      setAviso("No hay envios pendientes para cancelar.");
      return;
    }
    const mensaje = todas
      ? `Se cancelaran los ${cantidadEsperada} envios Welcome pendientes y volveran a Sin notificar. ¿Continuar?`
      : `Se cancelaran ${ids.length} envios seleccionados y volveran a Sin notificar. ¿Continuar?`;
    if (!window.confirm(mensaje)) return;

    setCancelandoPendientes(true);
    setAviso(null);
    try {
      const respuesta = await fetch(`${API}/api/backoffice/welcome/programaciones/cancelar`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify(todas ? { todas: true } : { registro_ids: ids }),
      });
      const json = await respuesta.json().catch(() => ({}));
      if (!respuesta.ok || !json.success) throw new Error(json.error || "No se pudieron cancelar los envios");
      setSeleccionadosPendientes(new Set());
      await Promise.all([recargar(), cargarProgramaciones()]);
      setAviso(`Se cancelaron ${json.canceladas || 0} envio${json.canceladas === 1 ? "" : "s"}; volvieron a Sin notificar.`);
    } catch (errorCancelar) {
      setAviso(`No se pudieron cancelar los envios: ${errorCancelar.message}`);
      await Promise.all([cargarProgramaciones(), recargar()]);
    } finally {
      setCancelandoPendientes(false);
    }
  };

  const soltarWelcome = async (bloqueDestino, e) => {
    e.preventDefault();
    setSobreBloque(null);

    const idStr = e.dataTransfer.getData("text/plain");

    setArrastrando(null);
    if (!idStr) {
      setAviso("❌ No se pudo identificar el registro arrastrado.");
      return;
    }

    // Comparación como string: evita el mismatch number vs string
    // que ocurre si `id` en la BD es BIGINT (Postgres lo devuelve como string).
    const row = rows.find((r) => String(r.id) === idStr);
    if (!row) return;

    const id = row.id; // usamos el id tal como viene en el row (string o number)

    const bloqueActual = estadoWelcome(row);
    if (bloqueActual === bloqueDestino) return;

    const destino = BLOQUES_WELCOME.find((b) => b.id === bloqueDestino);
    if (!destino) return;

    const valorPrevio = row.estado_welcome ?? "SIN_NOTIFICAR";

    setRows((prev) =>
      prev.map((r) => (String(r.id) === idStr ? { ...r, estado_welcome: destino.valorBD } : r))
    );
    setMoviendo(id);
    setAviso(null);

    try {
      const r = await fetch(`${API}/api/backoffice/${id}`, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ estado_welcome: destino.valorBD }),
      });

      const j = await r.json().catch(() => ({}));
      if (!r.ok || !j.success) {
        throw new Error(j.error || `No se pudo guardar (HTTP ${r.status})`);
      }

      await recargar();
      const resultado = resultadoBienvenida(j, `#${id} movido a «${destino.titulo}»`);
      setAviso(`${resultado.type === "error" ? "⚠️" : "✅"} ${resultado.msg}`);
    } catch (e) {
      setRows((prev) =>
        prev.map((r) => (String(r.id) === idStr ? { ...r, estado_welcome: valorPrevio } : r))
      );
      setAviso(`❌ No se pudo mover #${id}: ${e.message}. La tarjeta volvió a su bloque.`);
    } finally {
      setMoviendo(null);
    }
  };

  const marcarNotificado = async (id) => {
    setAviso(null);

    // Actualización optimista: el registro pasa inmediatamente al bloque
    // "Notificados"; si el servidor falla, vuelve a "Sin notificar".
    const anterior = rows;
    setRows((prev) =>
      prev.map((r) => (r.id === id ? { ...r, estado_welcome: "NOTIFICADO" } : r))
    );

    try {
      const r = await fetch(`${API}/api/backoffice/${id}`, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ estado_welcome: "NOTIFICADO" }),
      });

      const j = await r.json().catch(() => ({}));
      if (!r.ok || !j.success) {
        throw new Error(j.error || `No se pudo guardar (HTTP ${r.status})`);
      }

      await recargar();
      const resultado = resultadoBienvenida(j, `#${id} marcado como NOTIFICADO`);
      setAviso(`${resultado.type === "error" ? "⚠️" : "✅"} ${resultado.msg}`);
    } catch (e) {
      setRows(anterior);
      setAviso(`❌ No se pudo marcar #${id}: ${e.message}`);
    }
  };

  const cambiarSeleccionExportacion = (id, marcado) => {
    setSeleccionadosExportacion((actuales) => {
      const siguientes = new Set(actuales);
      const clave = String(id);
      if (marcado) siguientes.add(clave);
      else siguientes.delete(clave);
      return siguientes;
    });
  };

  const seleccionarBloqueParaExportar = (bloqueId, marcado) => {
    const idsBloque = porBloque[bloqueId].map((row) => String(row.id));
    setSeleccionadosExportacion((actuales) => {
      const siguientes = new Set(actuales);
      idsBloque.forEach((id) => marcado ? siguientes.add(id) : siguientes.delete(id));
      return siguientes;
    });
  };

  const exportarWelcome = () => {
    if (!seleccionadosExportacion.size) {
      setAviso("⚠️ Selecciona al menos un registro para exportar.");
      return;
    }
    const respuestasPorRegistro = new Map(respuestasWelcome.map((r) => [String(r.registro_id), r]));
    const registrosExportar = filtradas.filter((row) => seleccionadosExportacion.has(String(row.id))).map((row) => {
      const gestion = respuestasPorRegistro.get(String(row.id)) || programaciones[String(row.id)] || {};
      return {
        ...row,
        variante_welcome: gestion.variante || "",
        hora_programada_welcome: gestion.scheduled_at || "",
        estado_entrega_welcome: gestion.delivery_status || gestion.status || "",
        respuesta_chatbot: gestion.response_status || "SIN RESPUESTA",
        texto_respuesta: gestion.response_text || "",
        fecha_respuesta: gestion.responded_at || "",
        atendido_welcome: gestion.attended ? "SI" : "NO",
        intentos_welcome: gestion.attempts ?? "",
        error_welcome: gestion.last_error || "",
      };
    });
    exportarAExcel(registrosExportar, `Reporte_Welcome_${empresa || "Todos"}`);
    setModoExportacion(false);
    setSeleccionadosExportacion(new Set());
  };

  const total = filtradas.length;
  const sinNotificar = porBloque.SIN_NOTIFICAR.length;
  const pendientes = porBloque.PENDIENTES.length;
  const notificados = porBloque.NOTIFICADOS.length;

  return (
    <div className="bo-page" style={{ padding: 18, background: "#f3f4f6", minHeight: "100vh", color: "#0f172a" }}>
      <div className="bo-shell" style={{ background: "#fff", borderRadius: 16, boxShadow: "0 12px 40px rgba(15,23,42,.08)", overflow: "hidden" }}>
        <div className="bo-header" style={{ padding: "18px 18px 86px", position: "relative", borderBottom: "1px solid #e5e7eb", background: "linear-gradient(135deg,#f8fafc,#ecfdf5)" }}>
          <button
            onClick={onVolver}
            style={{ display: "inline-flex", alignItems: "center", gap: 6, marginBottom: 10, background: "#fff", border: "1px solid #dbe4f0", borderRadius: 999, padding: "6px 14px", fontSize: 12, fontWeight: 800, color: "#047857", cursor: "pointer" }}
          >
            ← Volver a Backoffice
          </button>

          <div style={{ fontSize: 11, fontWeight: 800, letterSpacing: ".18em", color: "#059669", textTransform: "uppercase" }}>
            Backoffice · Welcome
          </div>

          <div className="bo-toolbar" style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, flexWrap: "wrap", marginTop: 8 }}>
            <div>
              <h2 style={{ margin: 0, fontSize: 26, fontWeight: 900, color: "#111827" }}>
                Welcome
              </h2>
              <p style={{ margin: "7px 0 0", fontSize: 12.5, color: "#64748b" }}>
                Solo registros con <b>Estatus Netlife = ACTIVO</b> y <b>Estado de regularización = REGULARIZADO</b>, ordenados del más antiguo al más reciente.
              </p>
            </div>

            <div className="bo-actions" style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
              <div className="bo-filter-row bo-floating-filters" style={{ position: "absolute", left: 18, bottom: 18, display: "flex", gap: 10, alignItems: "flex-end", flexWrap: "wrap" }}>
                <input
                  value={busqueda}
                  onChange={(e) => setBusqueda(e.target.value)}
                  onKeyDown={(e) => { if (e.key === "Enter") consultarWelcome(); }}
                  placeholder="Buscar cliente, CI, login, asesor…"
                  style={{ padding: "9px 12px", borderRadius: 10, border: "1px solid #dbe4f0", fontSize: 13, outline: "none", minWidth: 250 }}
                />
                <CampoRangoFecha label="Fecha de registro" desde={fechaDesdeWelcome} hasta={fechaHastaWelcome} onDesde={setFechaDesdeWelcome} onHasta={setFechaHastaWelcome} />
                <button type="button" onClick={consultarWelcome} disabled={cargando} style={{ padding: "9px 14px", borderRadius: 10, border: "1px solid #047857", background: "#047857", color: "#fff", fontWeight: 800, cursor: cargando ? "wait" : "pointer" }}>
                  🔍 Consultar
                </button>
                <button type="button" onClick={limpiarFiltrosWelcome} style={{ padding: "9px 12px", borderRadius: 10, border: "1px solid #e5e7eb", background: "#fff", color: "#475569", fontWeight: 700, fontSize: 12, cursor: "pointer" }}>
                  Limpiar filtros
                </button>
                <BotonDescargaExcel
                  onClick={() => {
                    setModoExportacion(true);
                    setSeleccionadosExportacion(new Set());
                    setAviso("Selecciona los registros que deseas incluir o usa “Seleccionar todos” en cada columna.");
                  }}
                  color="#047857" fondo="#f0fdf4" borde="#a7f3d0"
                />
              </div>
              <div className="bo-company-actions">
                {onCambiarEmpresa && <FiltroEmpresa valor={empresa} onCambiar={onCambiarEmpresa} />}
                <button
                  onClick={recargar}
                  style={{ padding: "9px 14px", borderRadius: 10, border: "1px solid #a7f3d0", background: "#ecfdf5", color: "#047857", fontWeight: 700, cursor: "pointer" }}
                >
                  Refrescar
                </button>
                <button type="button" onClick={cambiarPausaWelcome} style={{ padding:"9px 14px",borderRadius:10,border:"1px solid #f59e0b",background:configWelcome?.paused?"#ecfdf5":"#fffbeb",color:configWelcome?.paused?"#047857":"#b45309",fontWeight:800,cursor:"pointer" }}>
                  {configWelcome?.paused ? "▶ Reanudar envíos" : "⏸ Pausar envíos"}
                </button>
              </div>
            </div>
          </div>
        </div>

        {aviso && (
          <div style={{ margin: "14px 18px 0", padding: "10px 14px", borderRadius: 10, background: "#f8fafc", border: "1px solid #e2e8f0", fontSize: 12.5, fontWeight: 700, color: "#334155" }}>
            {aviso}
          </div>
        )}

        {error && (
          <div style={{ margin: "14px 18px 0", padding: "10px 14px", borderRadius: 10, background: "#fef2f2", border: "1px solid #fecaca", fontSize: 12.5, fontWeight: 700, color: "#b91c1c" }}>
            {error}
          </div>
        )}

        {/* Resumen de los estados de Welcome */}
        <div className="bo-summary-grid" style={{ padding: 18, display: "grid", gridTemplateColumns: "repeat(6, minmax(0, 1fr))", gap: 16 }}>
          <div style={{ padding: 18, borderRadius: 14, background: "#f0fdf4", border: "1px solid #bbf7d0" }}>
            <div style={{ fontSize: 11, fontWeight: 800, color: "#047857", textTransform: "uppercase", letterSpacing: ".08em" }}>
              Registros totales
            </div>
            <div style={{ marginTop: 8, fontSize: 32, lineHeight: 1, fontWeight: 900, color: "#065f46" }}>
              {total}
            </div>
            <div style={{ marginTop: 7, fontSize: 11.5, color: "#64748b" }}>
              Activaciones con Status NetLife activo
            </div>
          </div>

          <div style={{ padding: 18, borderRadius: 14, background: "#fffbeb", border: "1px solid #fde68a" }}>
            <div style={{ fontSize: 11, fontWeight: 800, color: "#b45309", textTransform: "uppercase", letterSpacing: ".08em" }}>
              Sin notificar
            </div>
            <div style={{ marginTop: 8, fontSize: 32, lineHeight: 1, fontWeight: 900, color: "#92400e" }}>
              {sinNotificar}
            </div>
            <div style={{ marginTop: 7, fontSize: 11.5, color: "#64748b" }}>
              Estado Welcome = SIN NOTIFICAR
            </div>
          </div>

          <div style={{ padding: 18, borderRadius: 14, background: "#eff6ff", border: "1px solid #93c5fd" }}>
            <div style={{ fontSize: 11, fontWeight: 800, color: "#1d4ed8", textTransform: "uppercase", letterSpacing: ".08em" }}>
              Pendientes
            </div>
            <div style={{ marginTop: 8, fontSize: 32, lineHeight: 1, fontWeight: 900, color: "#1e40af" }}>
              {pendientes}
            </div>
            <div style={{ marginTop: 7, fontSize: 11.5, color: "#64748b" }}>
              Estado Welcome = PENDIENTE
            </div>
          </div>

          <div style={{ padding: 18, borderRadius: 14, background: "#f0fdf4", border: "1px solid #86efac" }}>
            <div style={{ fontSize: 11, fontWeight: 800, color: "#047857", textTransform: "uppercase", letterSpacing: ".08em" }}>
              Notificados
            </div>
            <div style={{ marginTop: 8, fontSize: 32, lineHeight: 1, fontWeight: 900, color: "#166534" }}>
              {notificados}
            </div>
            <div style={{ marginTop: 7, fontSize: 11.5, color: "#64748b" }}>
              Estado Welcome = NOTIFICADO
            </div>
          </div>
          <button
            type="button"
            className={`bo-welcome-response-filter ${filtrarPositivas ? "is-active" : ""}`}
            aria-pressed={filtrarPositivas}
            onClick={() => {
              setFiltrarPositivas((activo) => !activo);
              setFiltrarRespondieron(false);
            }}
            title={filtrarPositivas ? "Volver al tablero completo" : "Filtrar respuestas positivas"}
            style={{ padding: 18, borderRadius: 14, background: "#ecfdf5", border: `1px solid ${filtrarPositivas ? "#047857" : "#6ee7b7"}`, color: "inherit" }}
          >
            <div style={{ fontSize:11,fontWeight:800,color:"#047857",textTransform:"uppercase" }}>Respuesta positiva</div>
            <div style={{ marginTop:8,fontSize:32,lineHeight:1,fontWeight:900,color:"#047857" }}>{positivas}</div>
            <div style={{ marginTop:7,fontSize:11.5,color:"#64748b" }}>
              {filtrarPositivas ? "Filtro activo · clic para mostrar todos" : "Clic para ver las confirmadas"}
            </div>
          </button>
          <button
            type="button"
            className={`bo-welcome-response-filter ${filtrarRespondieron ? "is-active" : ""}`}
            aria-pressed={filtrarRespondieron}
            onClick={() => {
              setFiltrarRespondieron((activo) => !activo);
              setFiltrarPositivas(false);
            }}
            title={filtrarRespondieron ? "Volver al tablero completo" : "Abrir bandeja de clientes que respondieron"}
          >
            <div className="bo-welcome-response-filter__label">
              <span>Clientes que respondieron</span>
              {sinAtender > 0 && <span className="bo-welcome-response-filter__badge">{sinAtender} nuevo{sinAtender === 1 ? "" : "s"}</span>}
            </div>
            <div className="bo-welcome-response-filter__count">{respondieron}</div>
            <div className="bo-welcome-response-filter__hint">
              {respondieron === 0
                ? "Clic para abrir la bandeja"
                : filtrarRespondieron ? "Filtro activo · clic para mostrar todos" : "Clic para filtrar Notificados"}
            </div>
          </button>
        </div>

        <div style={{ margin:"0 18px 18px",padding:"10px 14px",borderRadius:12,border:"1px solid #e2e8f0",background:"#f8fafc",display:"flex",gap:18,alignItems:"center",flexWrap:"wrap",fontSize:12 }}>
          <b>Línea base: {configWelcome?.line_name || "NOTI_BACK"}</b>
          <span>Estado: <b style={{color:configWelcome?.line_status === "connected"?"#047857":"#b91c1c"}}>{configWelcome?.line_status || "sin vincular"}</b></span>
          <span>Número: <b>{configWelcome?.phone_number || "Vincular desde WaBot › Líneas"}</b></span>
          <span>Horario: <b>{String(configWelcome?.send_start || "08:30").slice(0,5)} a {String(configWelcome?.send_end || "20:00").slice(0,5)}</b></span>
          <span>Variantes activas: <b>{configWelcome?.variantes?.filter((v) => v.active).length || 0}</b></span>
          <button type="button" onClick={() => { window.location.href = "/whatsapp/lineas"; }} style={{marginLeft:"auto",padding:"7px 11px",borderRadius:8,border:"1px solid #86efac",background:"#ecfdf5",color:"#047857",fontWeight:800,cursor:"pointer"}}>
            Vincular número por QR
          </button>
        </div>

        {mostrarChatWelcome && (
          <div
            className="bo-welcome-chat-backdrop"
            role="presentation"
            onMouseDown={() => setMostrarChatWelcome(false)}
          >
            <section
              className="bo-welcome-chat-modal"
              role="dialog"
              aria-modal="true"
              aria-labelledby="bo-welcome-chat-title"
              onMouseDown={(evento) => evento.stopPropagation()}
            >
              <header className="bo-welcome-chat-modal__header">
                <div style={{ minWidth: 0 }}>
                  <div className="bo-welcome-chat-modal__eyebrow">Inbox · {configWelcome?.line_name || "NOTI_BACK"}</div>
                  <h3 id="bo-welcome-chat-title">Chat de {chatClienteWelcome || "cliente"}</h3>
                </div>
                <div style={{display:"flex",alignItems:"center",gap:10}}>
                  {puedeConfirmarRespuestaWelcome && chatRespuestaWelcome?.response_status && chatRespuestaWelcome.response_status !== "POSITIVA" && (
                    <button
                      type="button"
                      onClick={() => marcarRespuestaPositiva(chatRespuestaWelcome)}
                      style={{padding:"8px 12px",borderRadius:9,border:"1px solid #86efac",background:"#f0fdf4",color:"#166534",fontSize:11.5,fontWeight:900,cursor:"pointer",whiteSpace:"nowrap"}}
                    >
                      ✓ Marcar respuesta positiva
                    </button>
                  )}
                  {puedeConfirmarRespuestaWelcome && chatRespuestaWelcome?.response_status === "POSITIVA" && (
                    <span style={{padding:"7px 11px",borderRadius:9,border:"1px solid #86efac",background:"#f0fdf4",color:"#166534",fontSize:11.5,fontWeight:900,whiteSpace:"nowrap"}}>
                      ✓ Respuesta positiva
                    </span>
                  )}
                  <button
                    type="button"
                    className="bo-welcome-chat-modal__close"
                    aria-label="Cerrar chat"
                    title="Cerrar (Esc)"
                    autoFocus
                    onClick={() => setMostrarChatWelcome(false)}
                  >
                    ×
                  </button>
                </div>
              </header>
              <div className="bo-welcome-chat-modal__body">
                <WaInbox
                  key={chatConversacionId}
                  fixedLineName={configWelcome?.line_name || "NOTI_BACK"}
                  initialConversationId={chatConversacionId}
                />
              </div>
            </section>
          </div>
        )}

        {filtroRespuestasActivo && (
          <div className="bo-welcome-active-filter" role="status">
            <div>
              <b>Filtro activo:</b> mostrando {porBloqueVisible.NOTIFICADOS.length} cliente{porBloqueVisible.NOTIFICADOS.length === 1 ? "" : "s"} {filtrarPositivas ? "con respuesta positiva" : "que respondieron"} en Notificados.
            </div>
            <button type="button" onClick={() => { setFiltrarRespondieron(false); setFiltrarPositivas(false); }}>Mostrar todos</button>
          </div>
        )}

        {!modoExportacion && (
          <div style={{ margin: "0 18px 18px", padding: 16, borderRadius: 14, border: "1px solid #bae6fd", background: "#f0f9ff", display: "flex", alignItems: "flex-end", gap: 14, flexWrap: "wrap" }}>
            <label style={{ display: "flex", alignItems: "center", gap: 8, alignSelf: "center", fontSize: 12, fontWeight: 800, color: "#075985", cursor: "pointer" }}>
              <input
                type="checkbox"
                checked={porBloque.SIN_NOTIFICAR.length > 0 && seleccionados.size === porBloque.SIN_NOTIFICAR.length}
                onChange={(e) => seleccionarTodosSinNotificar(e.target.checked)}
                style={{ width: 18, height: 18, accentColor: "#0284c7" }}
              />
              Seleccionar todos
            </label>

            <button
              type="button"
              onClick={seleccionarSiguienteLoteWelcome}
              disabled={programando || porBloque.SIN_NOTIFICAR.length === 0}
              style={{ padding: "9px 13px", borderRadius: 9, border: "1px solid #7dd3fc", background: "#fff", color: "#0369a1", fontSize: 12, fontWeight: 900, cursor: programando || porBloque.SIN_NOTIFICAR.length === 0 ? "not-allowed" : "pointer" }}
            >
              Seleccionar lote de 10
            </button>

            <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              <label style={{ fontSize: 10, fontWeight: 900, color: "#0369a1", letterSpacing: ".08em", textTransform: "uppercase" }}>
                Fecha y hora de envío inicial
              </label>
              <input
                type="datetime-local"
                value={inicioEnvio}
                min={valorFechaHoraLocal(new Date())}
                onChange={(e) => setInicioEnvio(e.target.value)}
                style={{ padding: "9px 11px", borderRadius: 9, border: "1px solid #7dd3fc", background: "#fff", color: "#0f172a", fontSize: 12 }}
              />
            </div>

            <button
              type="button"
              disabled={programando || seleccionados.size === 0 || !inicioEnvio}
              onClick={programarSeleccionados}
              style={{ padding: "10px 16px", borderRadius: 10, border: "none", background: programando || seleccionados.size === 0 ? "#94a3b8" : "#0284c7", color: "#fff", fontSize: 12, fontWeight: 900, cursor: programando || seleccionados.size === 0 ? "not-allowed" : "pointer" }}
            >
              {programando ? "Programando…" : `Enviar a pendiente (${seleccionados.size})`}
            </button>

            <button
              type="button"
              disabled={cancelandoPendientes || Object.keys(programaciones).length === 0}
              onClick={() => cancelarProgramaciones({ todas: true })}
              style={{ padding: "10px 16px", borderRadius: 10, border: "1px solid #dc2626", background: cancelandoPendientes || Object.keys(programaciones).length === 0 ? "#fecaca" : "#dc2626", color: "#fff", fontSize: 12, fontWeight: 900, cursor: cancelandoPendientes || Object.keys(programaciones).length === 0 ? "not-allowed" : "pointer" }}
            >
              {cancelandoPendientes ? "Cancelando..." : "Cancelar todos"}
            </button>

            <button
              type="button"
              disabled={cancelandoPendientes || seleccionadosPendientes.size === 0}
              onClick={() => cancelarProgramaciones()}
              style={{ padding: "10px 16px", borderRadius: 10, border: "1px solid #ef4444", background: "#fff", color: seleccionadosPendientes.size ? "#b91c1c" : "#94a3b8", fontSize: 12, fontWeight: 900, cursor: cancelandoPendientes || seleccionadosPendientes.size === 0 ? "not-allowed" : "pointer" }}
            >
              Cancelar seleccionados ({seleccionadosPendientes.size})
            </button>

            <div style={{ marginLeft: "auto", maxWidth: 360, fontSize: 11.5, lineHeight: 1.55, color: "#475569" }}>
              El primer envío usará la hora elegida. Los siguientes se programarán con intervalos aleatorios de <b>5, 6 o 7 minutos</b>.
            </div>
          </div>
        )}

        {modoExportacion && (
          <div style={{ margin: "0 18px 18px", padding: "14px 16px", borderRadius: 14, border: "1px solid #a7f3d0", background: "linear-gradient(135deg,#ecfdf5,#f0fdf4)", display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap", boxShadow: "0 4px 14px rgba(4,120,87,.08)" }}>
            <div style={{ marginRight: "auto" }}>
              <div style={{ fontSize: 13, fontWeight: 900, color: "#065f46" }}>Exportación de Welcome</div>
              <div style={{ marginTop: 3, fontSize: 11.5, color: "#64748b" }}>
                Marca registros individualmente o selecciona una columna completa.
              </div>
            </div>
            <span style={{ padding: "6px 11px", borderRadius: 999, background: "#fff", border: "1px solid #a7f3d0", color: "#047857", fontSize: 12, fontWeight: 900 }}>
              {seleccionadosExportacion.size} seleccionados
            </span>
            <button type="button" onClick={exportarWelcome} style={{ padding: "9px 14px", borderRadius: 10, border: "1px solid #047857", background: "#047857", color: "#fff", fontSize: 12, fontWeight: 900, cursor: "pointer" }}>
              📥 Exportar Excel
            </button>
            <button type="button" onClick={() => { setModoExportacion(false); setSeleccionadosExportacion(new Set()); setAviso(null); }} style={{ padding: "9px 13px", borderRadius: 10, border: "1px solid #cbd5e1", background: "#fff", color: "#475569", fontSize: 12, fontWeight: 800, cursor: "pointer" }}>
              Cancelar
            </button>
          </div>
        )}

        <div style={{ padding: "0 18px 18px" }}>
          <div className={`bo-kanban-grid ${filtroRespuestasActivo ? "bo-kanban-grid--responses" : ""}`} style={{ display: "grid", gridTemplateColumns: filtroRespuestasActivo ? "minmax(0, 1fr)" : "repeat(3, minmax(0, 1fr))", gap: 16 }}>
            {bloquesWelcomeVisibles.map((bloque) => {
              const activo = sobreBloque === bloque.id;
              const listaBloque = porBloqueVisible[bloque.id];

              return (
                <div
                  key={bloque.id}
                  onDragOver={(e) => { e.preventDefault(); setSobreBloque(bloque.id); }}
                  onDragLeave={() => setSobreBloque((b) => (b === bloque.id ? null : b))}
                  onDrop={(e) => soltarWelcome(bloque.id, e)}
                  style={{
                    background: activo ? bloque.fondo : "#fafbfc",
                    border: `2px ${activo ? "dashed" : "solid"} ${activo ? bloque.color : "#e5e7eb"}`,
                    borderRadius: 14,
                    padding: 14,
                    minHeight: 360,
                    transition: "background .15s, border-color .15s",
                  }}
                >
                  <div style={{ marginBottom: 14 }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 9 }}>
                      <span style={{ width: 4, height: 18, borderRadius: 4, background: bloque.color, flex: "none" }} />
                      <h3 style={{ margin: 0, fontSize: 14, fontWeight: 900, color: bloque.color, textTransform: "uppercase", letterSpacing: ".04em" }}>
                        {bloque.titulo}
                      </h3>
                      <span style={{ marginLeft: "auto", fontSize: 11.5, fontWeight: 800, color: bloque.color, background: bloque.fondo, border: `1px solid ${bloque.borde}`, borderRadius: 999, padding: "2px 10px" }}>
                        {listaBloque.length}
                      </span>
                    </div>
                    {modoExportacion && (
                      <label style={{ marginTop: 10, padding: "8px 10px", borderRadius: 9, border: `1px solid ${bloque.borde}`, background: bloque.fondo, display: "flex", alignItems: "center", gap: 8, color: bloque.color, fontSize: 11.5, fontWeight: 900, cursor: listaBloque.length ? "pointer" : "not-allowed" }}>
                        <input
                          type="checkbox"
                          disabled={listaBloque.length === 0}
                          checked={listaBloque.length > 0 && listaBloque.every((row) => seleccionadosExportacion.has(String(row.id)))}
                          onChange={(e) => seleccionarBloqueParaExportar(bloque.id, e.target.checked)}
                          style={{ width: 17, height: 17, accentColor: bloque.color }}
                        />
                        Seleccionar todos
                      </label>
                    )}
                  </div>

                  <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                    {listaBloque.length === 0 ? (
                      <div style={{ padding: "30px 12px", textAlign: "center", fontSize: 12, color: "#94a3b8", border: "1px dashed #e2e8f0", borderRadius: 10 }}>
                        {arrastrando
                          ? "Suelta aquí"
                          : filtroRespuestasActivo && bloque.id === "NOTIFICADOS"
                            ? filtrarPositivas ? "Todavía no hay respuestas positivas confirmadas." : "Todavía ningún cliente ha respondido el mensaje Welcome."
                            : "No hay registros en este bloque."}
                      </div>
                    ) : (
                      listaBloque.map((row) => (
                        <div key={row.id} style={{ display: "flex", flexDirection: "column", gap: 7 }}>
                          <TarjetaWelcome
                            row={row}
                            onAbrir={onAbrirRegistro || ((id) => setDetalleId(id))}
                            onArrastrar={setArrastrando}
                            arrastrando={arrastrando}
                            moviendo={moviendo}
                            seleccionable={modoExportacion || bloque.id === "SIN_NOTIFICAR" || (bloque.id === "PENDIENTES" && Boolean(programaciones[String(row.id)]))}
                            seleccionado={modoExportacion
                              ? seleccionadosExportacion.has(String(row.id))
                              : bloque.id === "PENDIENTES"
                                ? seleccionadosPendientes.has(String(row.id))
                                : seleccionados.has(String(row.id))}
                            onSeleccionar={modoExportacion
                              ? cambiarSeleccionExportacion
                              : bloque.id === "PENDIENTES" ? cambiarSeleccionPendiente : cambiarSeleccion}
                            tituloSeleccion={modoExportacion
                              ? "Seleccionar para exportar"
                              : bloque.id === "PENDIENTES" ? "Seleccionar para cancelar" : "Seleccionar para programar"}
                            bloquearArrastre={modoExportacion}
                            onEditarCampo={editarCampoWelcome}
                            notificacionWelcome={bloque.id === "NOTIFICADOS" ? notificacionPorRegistro.get(String(row.id)) : null}
                            onAbrirChatWelcome={abrirChatRespuestaWelcome}
                          />
                          {bloque.id === "SIN_NOTIFICAR" && (
                            <button
                              type="button"
                              onClick={() => marcarNotificado(row.id)}
                              style={{
                                alignSelf: "stretch", padding: "8px 10px", borderRadius: 9,
                                border: "1px solid #bbf7d0", background: "#f0fdf4", color: "#166534",
                                fontSize: 11, fontWeight: 800, cursor: "pointer",
                              }}
                            >
                              ✓ Marcar como notificado
                            </button>
                          )}
                          {bloque.id === "PENDIENTES" && programaciones[String(row.id)] && (
                            <div style={{ padding: "9px 10px", borderRadius: 9, background: programaciones[String(row.id)].status === "failed" ? "#fef2f2" : "#eff6ff", border: `1px solid ${programaciones[String(row.id)].status === "failed" ? "#fecaca" : "#bfdbfe"}`, display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                              <div style={{ flex: 1, minWidth: 170 }}>
                                <div style={{ fontSize: 9.5, fontWeight: 900, color: "#64748b", textTransform: "uppercase", letterSpacing: ".06em" }}>
                                  Fecha y hora de notificación
                                </div>
                                <div style={{ marginTop: 3, fontSize: 11.5, fontWeight: 800, color: programaciones[String(row.id)].status === "failed" ? "#b91c1c" : "#1e40af" }}>
                                  {mostrarFechaHoraWelcome(programaciones[String(row.id)].scheduled_at)}
                                  {programaciones[String(row.id)].status === "failed" && " · Reintento pendiente"}
                                </div>
                              </div>
                              <button
                                type="button"
                                disabled={cancelandoId === String(row.id)}
                                onClick={() => cancelarProgramacion(row.id)}
                                style={{ padding: "7px 10px", borderRadius: 8, border: "1px solid #fecaca", background: "#fff", color: "#b91c1c", fontSize: 10.5, fontWeight: 900, cursor: "pointer" }}
                              >
                                {cancelandoId === String(row.id) ? "Cancelando…" : "Cancelar"}
                              </button>
                            </div>
                          )}
                        </div>
                      ))
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          <div style={{ marginTop: 12, padding: "10px 12px", borderRadius: 10, background: "#f8fafc", border: "1px solid #e2e8f0", fontSize: 11.5, color: "#64748b" }}>
            <b>Prioridad:</b> los registros de Welcome están ordenados por <b>Fecha de activación</b>, del más antiguo al más reciente.
            <br />
            <b>Drag &amp; drop:</b> arrastra cualquier tarjeta entre «Sin notificar», «Pendiente» y «Notificados». El cambio actualiza <b>ESTADO WELCOME</b> automáticamente; también puedes cambiarlo desde el select del detalle.
          </div>
        </div>
        {detalleId && (
          <PanelRegistros
            soloDetalle
            puedeEditar
            idInicial={detalleId}
            etiquetaContexto="Detalle de Welcome"
            modoDetalle="welcome"
            onVolver={() => setDetalleId(null)}
          />
        )}
        {dudasVisibles.length > 0 && (
          <div style={{position:"fixed",right:82,bottom:96,zIndex:80,width:360,maxHeight:"min(520px, calc(100vh - 150px))",overflowY:"auto",display:"flex",flexDirection:"column",gap:10,padding:4}}>
            {dudasVisibles.map((duda) => (
              <div key={claveAlertaWelcome(duda)} style={{position:"relative",flex:"none",padding:"14px 42px 12px 16px",borderRadius:14,border:"1px solid #fb923c",background:"#fff7ed",boxShadow:"0 12px 30px rgba(124,45,18,.2)",color:"#7c2d12"}}>
                {String(duda.response_text || "").startsWith("Reaccionó ") ? (
                  <>
                    <div style={{fontWeight:900}}>⚠️ Cliente reaccionó</div>
                    <div style={{marginTop:4,fontSize:12}}>
                      {duda.nombre_cliente_completo || "Cliente"} reaccionó al mensaje con {String(duda.response_text).slice("Reaccionó ".length) || "un emoji"}.
                    </div>
                  </>
                ) : (
                  <>
                    <div style={{fontWeight:900}}>⚠️ Cliente con duda</div>
                    <div style={{marginTop:4,fontSize:12}}>{duda.nombre_cliente_completo || "Cliente"} respondió: {duda.response_text || "Solicita ayuda"}</div>
                  </>
                )}
                <div style={{display:"flex",gap:8,marginTop:10,flexWrap:"wrap"}}>
                  <button
                    type="button"
                    onClick={() => abrirChatRespuestaWelcome(duda)}
                    style={{padding:"7px 10px",borderRadius:8,border:"1px solid #fb923c",background:"#fff",color:"#9a3412",fontSize:11,fontWeight:900,cursor:"pointer"}}
                  >
                    Abrir chat →
                  </button>
                </div>
                <button
                  type="button"
                  aria-label={`Cerrar alerta de ${duda.nombre_cliente_completo || "cliente"}`}
                  title="Cerrar notificación"
                  onClick={() => setAlertasWelcomeCerradas((actuales) => new Set([...actuales, claveAlertaWelcome(duda)]))}
                  style={{position:"absolute",top:9,right:9,width:26,height:26,borderRadius:999,border:"1px solid #fdba74",background:"#fff",color:"#9a3412",fontSize:16,fontWeight:900,lineHeight:1,cursor:"pointer"}}
                >
                  ×
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}


// ═══════════════════════════════════════════════════════════════════════════
// SUBMÓDULO: AGENDAMIENTOS  ·  Año → Mes → Calendario → detalle del día
// ═══════════════════════════════════════════════════════════════════════════
// Se agrupa por `fecha_agenda` (cuándo se le prometió al cliente la
// instalación), no por fecha de registro. Año y mes se navegan con la misma
// lista de botones que ya usa Registros; el último nivel es un calendario de
// verdad — cada día muestra su cantidad entre paréntesis — para que de un
// vistazo se vea la carga de trabajo de la semana.

const DIAS_CORTOS_ES = ["Dom", "Lun", "Mar", "Mié", "Jue", "Vie", "Sáb"];

/** Cantidad de días que tiene un mes (anio: "2026", mes: "08" o 8). */
function diasEnMes(anio, mes) {
  return new Date(Number(anio), Number(mes), 0).getDate();
}

/** Día de la semana (0=domingo) del día 1 de ese mes, calculado a mediodía
 *  para que ningún desfase horario lo mueva al día anterior/siguiente. */
function primerDiaSemanaMes(anio, mes) {
  const mesStr = String(mes).padStart(2, "0");
  return new Date(`${anio}-${mesStr}-01T12:00:00`).getDay();
}

function CalendarioMes({ anio, mes, mapaDias, mapaRezagos = new Map(), color, fondo, borde, onDiaClick }) {
  const totalDias = diasEnMes(anio, mes);
  const offset = primerDiaSemanaMes(anio, mes);
  const mesStr = String(mes).padStart(2, "0");
  const hoyIso = fechaCalendarioEC(new Date());

  const celdas = [];
  for (let i = 0; i < offset; i++) celdas.push(null);
  for (let d = 1; d <= totalDias; d++) celdas.push(d);

  return (
    <div style={{ background: "#fff", borderRadius: 16, border: "1px solid #e2e8f0", padding: 18, boxShadow: "0 4px 20px rgba(15,23,42,0.03)" }}>
      {/* Cabecera de días de la semana */}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(7, 1fr)", gap: 10, marginBottom: 10 }}>
        {DIAS_CORTOS_ES.map((d, idx) => (
          <div
            key={d}
            style={{
              textAlign: "center",
              fontSize: 12,
              fontWeight: 800,
              color: idx === 0 || idx === 6 ? "#ea580c" : "#64748b",
              textTransform: "uppercase",
              letterSpacing: ".06em",
              padding: "6px 0",
              background: "#f8fafc",
              borderRadius: 8,
            }}
          >
            {d}
          </div>
        ))}
      </div>

      {/* Cuadrícula de Días */}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(7, 1fr)", gap: 10 }}>
        {celdas.map((d, i) => {
          if (d === null) {
            return (
              <div
                key={`vacio-${i}`}
                style={{
                  minHeight: 82,
                  background: "#f8fafc",
                  borderRadius: 12,
                  border: "1px dashed #e2e8f0",
                  opacity: 0.45,
                }}
              />
            );
          }

          const iso = `${anio}-${mesStr}-${String(d).padStart(2, "0")}`;
          const cantidad = mapaDias.get(iso) || 0;
          const rezagados = mapaRezagos.get(iso) || 0;
          const esHoy = iso === hoyIso;
          const tieneAgendamientos = cantidad > 0;

          return (
            <button
              key={iso}
              type="button"
              onClick={() => tieneAgendamientos && onDiaClick(iso)}
              disabled={!tieneAgendamientos}
              style={{
                minHeight: 84,
                borderRadius: 14,
                border: rezagados
                  ? "2px solid #dc2626"
                  : esHoy
                    ? `2px solid ${color}`
                    : tieneAgendamientos
                      ? `1px solid ${borde}`
                      : "1px solid #edf2f7",
                background: tieneAgendamientos ? "#ffffff" : "#fbfcfe",
                display: "flex",
                flexDirection: "column",
                alignItems: "flex-start",
                justifyContent: "space-between",
                padding: "10px 12px",
                cursor: tieneAgendamientos ? "pointer" : "default",
                transition: "all .18s ease-out",
                boxShadow: tieneAgendamientos
                  ? "0 4px 14px rgba(234, 88, 12, 0.08)"
                  : "none",
                position: "relative",
              }}
              onMouseEnter={(e) => {
                if (tieneAgendamientos) {
                  e.currentTarget.style.transform = "translateY(-2px)";
                  e.currentTarget.style.borderColor = color;
                }
              }}
              onMouseLeave={(e) => {
                if (tieneAgendamientos) {
                  e.currentTarget.style.transform = "none";
                  e.currentTarget.style.borderColor = borde;
                }
              }}
            >
              {/* Encabezado de la celda: Número grande + Indicador Hoy */}
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", width: "100%" }}>
                <span
                  style={{
                    fontSize: 22,
                    fontWeight: 900,
                    lineHeight: 1,
                    color: esHoy ? color : tieneAgendamientos ? "#0f172a" : "#94a3b8",
                  }}
                >
                  {d}
                </span>

                {esHoy && (
                  <span
                    style={{
                      fontSize: 11,
                      fontWeight: 900,
                      color: "#fff",
                      background: color,
                      borderRadius: 999,
                      padding: "2px 7px",
                      textTransform: "uppercase",
                      letterSpacing: ".04em",
                    }}
                  >
                    Hoy
                  </span>
                )}
              </div>

              {/* Conteo / Citas agendadas */}
              {tieneAgendamientos ? (
                <div
                  style={{
                    width: "100%",
                    marginTop: 6,
                    padding: "5px 8px",
                    background: fondo,
                    borderRadius: 8,
                    border: `1px solid ${borde}`,
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 8,
                  }}
                >
                  <span style={{ fontSize: 11, fontWeight: 800, color: "#9a3412" }}>
                    Agendamientos
                  </span>
                  <span
                    style={{
                      fontSize: 13,
                      fontWeight: 900,
                      color,
                    }}
                  >
                    {cantidad}
                  </span>
                </div>
              ) : (
                <span style={{ fontSize: 11, color: "#cbd5e1", fontWeight: 600, marginTop: "auto" }}>
                  —
                </span>
              )}
              {rezagados > 0 && (
                <span style={{ marginTop: 6, color: "#b91c1c", background: "#fef2f2", border: "1px solid #fecaca", borderRadius: 7, padding: "3px 7px", fontSize: 10.5, fontWeight: 900 }}>
                  ⚠ {rezagados} pendiente{rezagados === 1 ? "" : "s"} de reagendar
                </span>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}

/** Modal que lista los agendamientos de un día. Cada fila abre el detalle
 *  completo del registro (reutilizando PanelRegistros). */
function ModalDiaAgendamientos({ iso, registros, onCerrar, onAbrirRegistro, color }) {
  const registrosOrdenados = [...registros].sort((a, b) => {
    const fa = String(a.fecha_ingreso_telcos || "");
    const fb = String(b.fecha_ingreso_telcos || "");
    if (fa && fb && fa !== fb) return fa < fb ? -1 : 1;
    if (fa && !fb) return -1;
    if (!fa && fb) return 1;
    return 0;
  });

  return (

    <div
      onClick={onCerrar}
      style={{
        position: "fixed",
        inset: 0,
        background: "rgba(15,23,42,0.72)",
        backdropFilter: "blur(4px)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        zIndex: 1200,
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          background: "#fff",
          borderRadius: 18,
          boxShadow: "0 25px 50px -12px rgba(0,0,0,0.25)",
          maxWidth: 620,
          width: "94%",
          maxHeight: "85vh",
          display: "flex",
          flexDirection: "column",
          overflow: "hidden",
        }}
      >
        <div style={{ padding: "18px 22px", borderBottom: "1px solid #e5e7eb", display: "flex", alignItems: "center", justifyContent: "space-between", background: "#f8fafc" }}>
          <div>
            <div style={{ fontSize: 11, fontWeight: 800, letterSpacing: ".1em", color, textTransform: "uppercase" }}>
              Agenda de Instalación
            </div>
            <h3 style={{ margin: "4px 0 0", fontSize: 18, fontWeight: 900, color: "#0f172a" }}>
              {etiquetaDia(iso)}
            </h3>
          </div>
          <button
            onClick={onCerrar}
            style={{
              width: 32,
              height: 32,
              borderRadius: "50%",
              background: "#fff",
              border: "1px solid #e2e8f0",
              fontSize: 14,
              cursor: "pointer",
              color: "#64748b",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            ✕
          </button>
        </div>

        <div style={{ padding: 18, overflow: "auto", display: "flex", flexDirection: "column", gap: 10 }}>
          {registros.length === 0 && (
            <p style={{ fontSize: 13, color: "#94a3b8", textAlign: "center", padding: "20px 0" }}>
              No hay agendamientos para este día.
            </p>
          )}
          {registrosOrdenados.map((row) => (

            <button
              key={row.id}
              type="button"
              onClick={() => onAbrirRegistro(row.id)}
              style={{
                textAlign: "left",
                background: "#ffffff",
                border: "1px solid #e5e7eb",
                borderRadius: 14,
                padding: "14px 16px",
                cursor: "pointer",
                display: "flex",
                flexDirection: "column",
                gap: 6,
                boxShadow: "0 2px 8px rgba(15,23,42,.04)",
                transition: "border-color .15s, transform .15s",
              }}
              onMouseEnter={(e) => {
                e.currentTarget.style.borderColor = color;
                e.currentTarget.style.transform = "translateY(-1px)";
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.borderColor = "#e5e7eb";
                e.currentTarget.style.transform = "none";
              }}
            >
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                <span style={{ fontSize: 14, fontWeight: 900, color: "#0f172a" }}>
                  {row.nombre_cliente_completo || "Sin nombre"}
                </span>
              </div>

              <div style={{ display: "flex", alignItems: "center", gap: 12, fontSize: 12, color: "#475569", flexWrap: "wrap", marginTop: 2 }}>
                <span><b>CI:</b> {row.numero_identificacion || "—"}</span>
                {row.fecha_ingreso_telcos && (
                  <span style={{ color: "#0891b2", fontWeight: 700 }}>
                    📥 Telcos: {String(row.fecha_ingreso_telcos).slice(0, 10)}
                  </span>
                )}
                {row.turno_agendado && (

                  <span style={{ background: "#f1f5f9", padding: "2px 8px", borderRadius: 6, fontWeight: 800, color: "#334155" }}>
                    🕒 Turno: {row.turno_agendado}
                  </span>
                )}
                {(row.codigo_asesor || row.nombre_asesor_comercial) && (
                  <span style={{ color: "#64748b" }}>
                    Asesor: {[row.codigo_asesor, row.nombre_asesor_comercial].filter(Boolean).join(" · ")}
                  </span>
                )}
              </div>

              {row.direccion_calles && (
                <div style={{ fontSize: 12, color: "#64748b", marginTop: 2 }}>
                  📍 {row.direccion_calles}
                </div>
              )}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

function TableroAgendamientos({ onVolver, nav, navegar, empresa, onCambiarEmpresa }) {
  const { rows: todas, cargando, error, recargar } = useRegistrosBackoffice("sin_limite", empresa);
  const [diaModal, setDiaModal] = useState(null);
  const [detalleId, setDetalleId] = useState(null);

  const color = "#ea580c", fondo = "#fff7ed", borde = "#fed7aa";

  // ── FILTRO ESTRICTO: Solo registros con estado "ASIGNADO" ──────────────────
  const rows = useMemo(() => {
    return (todas || []).filter((r) => {
      const v2 = normalizarEstado(r?.netlife_estatus_real);
      const v1 = normalizarEstado(r?.estatus_envio);
      const estado = v2 || v1;
      return estado.includes("ASIGN");
    });
  }, [todas]);

  const { anios, sinFecha } = useMemo(() => agruparPorFecha(rows, "fecha_agenda"), [rows]);

  const anioSel = nav.anio ? anios.find((a) => a.anio === nav.anio) : null;
  const mesSel = anioSel && nav.mes ? anioSel.meses.find((m) => m.mes === nav.mes) : null;

  const mapaDias = useMemo(() => {
    if (!mesSel) return new Map();
    return new Map(mesSel.dias.map((d) => [d.iso, d.cantidad]));
  }, [mesSel]);

  const mapaRezagos = useMemo(() => {
    const hoy = fechaCalendarioEC(new Date());
    const conteos = new Map();
    for (const row of rows) {
      const fecha = fechaCalendarioEC(row.fecha_agenda);
      if (fecha && fecha < hoy) conteos.set(fecha, (conteos.get(fecha) || 0) + 1);
    }
    return conteos;
  }, [rows]);

  const registrosDelDia = useMemo(() => {
    if (!diaModal) return [];
    return rows.filter((r) => fechaCalendarioEC(r.fecha_agenda) === diaModal);
  }, [diaModal, rows]);

  const nivel = mesSel ? "calendario" : anioSel ? "meses" : "anios";
  const total = useMemo(() => rows.filter((r) => fechaCalendarioEC(r.fecha_agenda)).length, [rows]);

  // Exporta exactamente el conjunto que representa la vista actual: día
  // abierto, mes/año seleccionado o todos los agendamientos.
  const rowsExportar = useMemo(() => {
    if (diaModal) return registrosDelDia;
    if (mesSel) {
      const prefijoMes = `${anioSel.anio}-${mesSel.mes}`;
      return rows.filter((r) => fechaCalendarioEC(r.fecha_agenda)?.startsWith(prefijoMes));
    }
    if (anioSel) {
      return rows.filter((r) => fechaCalendarioEC(r.fecha_agenda)?.startsWith(`${anioSel.anio}-`));
    }
    return rows;
  }, [diaModal, registrosDelDia, mesSel, anioSel, rows]);

  const miga = [
    { texto: "Años", accion: () => navegar.aAnios(), activo: nivel === "anios" },
    ...(anioSel ? [{ texto: anioSel.anio, accion: () => navegar.aMeses(anioSel.anio), activo: nivel === "meses" }] : []),
    ...(mesSel ? [{ texto: MESES_ES[Number(mesSel.mes) - 1], accion: () => { }, activo: nivel === "calendario" }] : []),
  ];

  return (
    <div className="bo-page" style={{ padding: 18, background: "#f3f4f6", minHeight: "100vh", color: "#0f172a" }}>
      <div className="bo-shell" style={{ background: "#fff", borderRadius: 16, boxShadow: "0 12px 40px rgba(15,23,42,.08)", overflow: "hidden" }}>
        <div className="bo-header" style={{ padding: 18, borderBottom: "1px solid #e5e7eb", background: "linear-gradient(135deg,#f8fafc,#fff7ed)" }}>
          <button
            onClick={onVolver}
            style={{ display: "inline-flex", alignItems: "center", gap: 6, marginBottom: 10, background: "#fff", border: "1px solid #dbe4f0", borderRadius: 999, padding: "6px 14px", fontSize: 12, fontWeight: 800, color, cursor: "pointer" }}
          >
            ← Volver a Backoffice
          </button>
          <div style={{ fontSize: 11, fontWeight: 800, letterSpacing: ".18em", color, textTransform: "uppercase" }}>
            Backoffice · Agendamientos
          </div>

          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, flexWrap: "wrap", marginTop: 8 }}>
            <div>
              <h2 style={{ margin: 0, fontSize: 26, fontWeight: 900, color: "#111827" }}>
                {mesSel ? `Agendamientos · ${MESES_ES[Number(mesSel.mes) - 1]} ${anioSel.anio}` : "Agendamientos"}
              </h2>
              <p style={{ margin: "4px 0 0", fontSize: 12.5, color: "#64748b" }}>
                Instalaciones con estado <b>ASIGNADO</b> organizadas por fecha de visita.
              </p>
            </div>
            <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
              {onCambiarEmpresa && <FiltroEmpresa valor={empresa} onCambiar={onCambiarEmpresa} />}
              <button
                onClick={recargar}
                style={{ padding: "9px 14px", borderRadius: 10, border: "1px solid #e5e7eb", background: "#fff", color: "#475569", fontWeight: 700, fontSize: 12.5, cursor: "pointer" }}
              >
                Refrescar
              </button>
            </div>
          </div>

          {/* Miga de Pan */}
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, marginTop: 12, flexWrap: "wrap" }}>
            <div style={{ display: "flex", alignItems: "center", gap: 7, flexWrap: "wrap" }}>
              {miga.map((p, i) => (
                <span key={p.texto} style={{ display: "inline-flex", alignItems: "center", gap: 7 }}>
                  {i > 0 && <span style={{ color: "#cbd5e1", fontSize: 13 }}>›</span>}
                  <button
                    onClick={p.accion}
                    disabled={p.activo}
                    style={{
                      background: p.activo ? fondo : "transparent",
                      border: `1px solid ${p.activo ? borde : "transparent"}`,
                      borderRadius: 8, padding: "4px 11px", fontSize: 12.5,
                      fontWeight: 800, color: p.activo ? color : "#64748b",
                      cursor: p.activo ? "default" : "pointer",
                    }}
                  >
                    {p.texto}
                  </button>
                </span>
              ))}
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
              <div style={{ background: fondo, border: `1px solid ${borde}`, borderRadius: 999, padding: "8px 14px", fontSize: 12, fontWeight: 800, color }}>
                {total} asignados
              </div>
              <BotonDescargaExcel
                onClick={() => exportarAExcel(rowsExportar, `Reporte_Agendamientos_${empresa || "Todos"}`)}
                color="#ea580c" fondo="#fff7ed" borde="#fed7aa"
              />
            </div>
          </div>
        </div>

        <div className="bo-main" style={{ padding: 20 }}>
          {cargando && <CargandoBackoffice filas={5} />}

          {error && (
            <div style={{ padding: "10px 14px", borderRadius: 10, background: "#fef2f2", border: "1px solid #fecaca", fontSize: 12.5, fontWeight: 700, color: "#b91c1c" }}>
              {error}
            </div>
          )}

          {!cargando && !error && rows.length === 0 && (
            <div className="bo-empty-state">
              <strong>No hay agendamientos disponibles</strong>
              No existen registros con estado ASIGNADO y una fecha de agenda válida.
            </div>
          )}

          {!cargando && !error && nivel === "anios" && anios.length > 0 && (
            <div style={{ display: "flex", flexDirection: "column", gap: 10, alignItems: "flex-start" }}>
              {anios.map((a) => (
                <BotonNivel
                  key={a.anio} titulo={a.anio} cantidad={a.cantidad}
                  color={color} fondo={fondo} borde={borde}
                  onClick={() => navegar.aMeses(a.anio)}
                  ancho={240}
                />
              ))}
            </div>
          )}

          {!cargando && !error && nivel === "meses" && anioSel && (
            <div style={{ display: "flex", flexDirection: "column", gap: 10, alignItems: "flex-start" }}>
              {anioSel.meses.map((m) => (
                <BotonNivel
                  key={m.mes} titulo={MESES_ES[Number(m.mes) - 1]} cantidad={m.cantidad}
                  color={color} fondo={fondo} borde={borde}
                  onClick={() => navegar.aDias(anioSel.anio, m.mes)}
                  ancho={240}
                />
              ))}
            </div>
          )}

          {!cargando && !error && nivel === "calendario" && mesSel && (
            <CalendarioMes
              anio={anioSel.anio}
              mes={mesSel.mes}
              mapaDias={mapaDias}
              mapaRezagos={mapaRezagos}
              color={color} fondo={fondo} borde={borde}
              onDiaClick={(iso) => setDiaModal(iso)}
            />
          )}

          {!cargando && !error && nivel === "anios" && sinFecha.length > 0 && (
            <div style={{ marginTop: 18, padding: "10px 14px", borderRadius: 10, background: "#fffbeb", border: "1px solid #fde68a", fontSize: 12.5, color: "#92400e", fontWeight: 700 }}>
              ⚠ {sinFecha.length} registro{sinFecha.length > 1 ? "s" : ""} asignado{sinFecha.length > 1 ? "s" : ""} sin fecha de agenda válida.
            </div>
          )}
        </div>
      </div>

      {diaModal && (
        <ModalDiaAgendamientos
          iso={diaModal}
          registros={registrosDelDia}
          color={color}
          onCerrar={() => setDiaModal(null)}
          onAbrirRegistro={(id) => { setDiaModal(null); setDetalleId(id); }}
        />
      )}

      {detalleId && (
        <PanelRegistros
          soloDetalle
          puedeEditar
          modoDetalle="agendamiento"
          idInicial={detalleId}
          etiquetaContexto="Detalle de Agendamiento"
          onVolver={() => setDetalleId(null)}
        />
      )}
    </div>
  );
}

// ═══════════════════════════════════════════════════════════════════════════
// SUBMÓDULO: PRESERVICIOS  ·  Cards de estado + tabla filtrada a la derecha
// ═══════════════════════════════════════════════════════════════════════════
const ESTADOS_PRESERVICIOS = [
  { id: "SIN_ESTADO", titulo: "Sin revisar / Sin estado", color: "#475569", fondo: "#f1f5f9", borde: "#cbd5e1", match: (v) => !v || v === "SIN ESTADO" || v === "SIN REVISAR" },
  { id: "PRESERVICIO", titulo: "Preservicios", color: "#0891b2", fondo: "#ecfeff", borde: "#a5f3fc", match: (v) => v.includes("PRESERV") || v.includes("PRESE") },
  { id: "FACTIBLE", titulo: "Factible", color: "#7c3aed", fondo: "#ede9fe", borde: "#ddd6fe", match: (v) => v.includes("FACTIB") },
  { id: "REPLANIFICADO", titulo: "Replanificados", color: "#b45309", fondo: "#fffbeb", borde: "#fcd34d", match: (v) => v.includes("REPLANIFIC") && !v.includes("PREPLANIFIC") },
  { id: "PREPLANIFICADO", titulo: "Preplanificados", color: "#2563eb", fondo: "#eff6ff", borde: "#bfdbfe", match: (v) => v.includes("PREPLANIFIC") },
  { id: "ASIGNADO", titulo: "Asignados", color: "#059669", fondo: "#ecfdf5", borde: "#a7f3d0", match: (v) => v.includes("ASIGNAD") },
  { id: "DETENIDO", titulo: "Detenidos", color: "#dc2626", fondo: "#fef2f2", borde: "#fecaca", match: (v) => v.includes("DETENID") },
  { id: "PENDIENTE_POR_DEUDA", titulo: "Pendiente por deuda", color: "#be123c", fondo: "#fff1f2", borde: "#fecdd3", match: (v) => v.includes("PENDIENTE POR DEUDA") },
  { id: "NO_INGRESADO", titulo: "No Ingresado", color: "#c2410c", fondo: "#fff7ed", borde: "#fdba74", match: (v) => v.includes("NO INGRESAD") },
  { id: "EN_VERIFICACION", titulo: "En Verificación", color: "#4f46e5", fondo: "#eef2ff", borde: "#c7d2fe", match: (v) => v.includes("EN VERIFICACION") },
];

/** Determina a qué estado pertenece basándose EXCLUSIVAMENTE en netlife_estatus_real */
function clasificarPreservicio(row) {
  const v = normalizarEstado(row?.netlife_estatus_real);
  for (const e of ESTADOS_PRESERVICIOS) {
    if (e.match(v)) return e.id;
  }
  return null;
}

function CardEstadoPreservicio({ estado, cantidad, activo, onClick }) {
  return (
    <button
      type="button"
      onClick={onClick}
      style={{
        textAlign: "left", width: "100%", cursor: "pointer",
        background: activo ? estado.color : "#fff",
        border: `1.5px solid ${activo ? estado.color : estado.borde}`,
        borderRadius: 14, padding: "14px 16px",
        display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10,
        boxShadow: activo ? `0 8px 20px ${estado.color}33` : "0 2px 8px rgba(15,23,42,.04)",
        transition: "all .15s",
      }}
    >
      <span style={{ fontSize: 14, fontWeight: 900, color: activo ? "#fff" : "#0f172a" }}>
        {estado.titulo}
      </span>
      <span
        style={{
          fontSize: 13, fontWeight: 900, minWidth: 30, textAlign: "center",
          color: activo ? "#fff" : estado.color,
          background: activo ? "rgba(255,255,255,.22)" : estado.fondo,
          border: `1px solid ${activo ? "transparent" : estado.borde}`,
          borderRadius: 999, padding: "3px 10px",
        }}
      >
        {cantidad}
      </span>
    </button>
  );
}

/** Tabla de registros filtrados por estado, mismo estilo visual que la tabla
 *  de Registros (columnas fijas a la izquierda, scroll horizontal). */
const COLUMNAS_TABLA_PRESERVICIOS = COLUMNAS_MESA_TRABAJO;

function TablaPreservicios({ rows, onAbrirRegistro, onGuardarCelda, loading = false, filtrosActivos = false, editable = true }) {
  const headers = COLUMNAS_TABLA_PRESERVICIOS.map((key) => ({
    key,
    label: FIELD_LABELS[key] || key.replace(/_/g, " ").toUpperCase(),
  }));

  if (editable) {
    const headersEditables = [
      { key: "__ver__", label: "" },
      { key: "__seleccion__", label: "SELECCIÓN" },
      ...headers,
    ];
    return (
      <div style={{ border: "1px solid #e5e7eb", borderRadius: 14, overflow: "hidden", background: "#fff" }}>
        <TablaRegistros
          loading={loading}
          rows={rows}
          headers={headersEditables}
          onGuardarCelda={onGuardarCelda}
          onVerDetalle={onAbrirRegistro}
          puedeEditar
        />
      </div>
    );
  }

  return (
    <div style={{ border: "1px solid #e5e7eb", borderRadius: 14, overflow: "hidden", background: "#fff" }}>
      <div
        style={{
          padding: "10px 14px",
          borderBottom: "1px solid #e5e7eb",
          background: "#f8fafc",
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 10,
        }}
      >
        <span
          style={{
            fontSize: 12,
            color: "#64748b",
            fontWeight: 700,
          }}
        >
          {rows.length} registro{rows.length !== 1 ? "s" : ""}
        </span>

        <span
          style={{
            fontSize: 11,
            color: "#94a3b8",
          }}
        >
          Haz clic en un registro para ver el detalle
        </span>
      </div>
      <div className="bo-table-scroll" style={{ overflow: "auto", maxHeight: "min(640px, calc(100vh - 390px))" }}>
        <table style={{ width: "100%", minWidth: Math.max(1800, headers.length * 145), borderCollapse: "separate", borderSpacing: 0, fontSize: 12, fontVariantNumeric: "tabular-nums" }}>
          <thead style={{ position: "sticky", top: 0, zIndex: 3 }}>
            <tr style={{ background: "#f8fafc" }}>
              {headers.map((h, i) => (
                <th
                  key={h.key}
                  title={h.key}
                  style={{
                    textAlign: "left",
                    padding: "11px 12px",
                    borderBottom: "1px solid #e5e7eb",
                    fontWeight: 800,
                    color: "#475569",
                    whiteSpace: "nowrap",
                    background: "#f8fafc",
                    fontSize: 12.5,
                    letterSpacing: ".04em",
                  }}
                >
                  {h.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr>
                <td colSpan={headers.length} className="bo-empty-state">
                  <strong>Sin registros para mostrar</strong>
                  {filtrosActivos
                    ? "No hay coincidencias con la búsqueda o el rango de fechas actual. Prueba con Limpiar filtros."
                    : "No existen registros con este estado."}
                </td>
              </tr>
            )}
            {rows.map((row) => (
              <tr
                key={row.id}
                onClick={() => onAbrirRegistro(row.id)}
                style={{ cursor: "pointer" }}
                onMouseEnter={(e) => (e.currentTarget.style.background = "#eff6ff")}
                onMouseLeave={(e) => (e.currentTarget.style.background = "#fff")}
              >
                {headers.map((h, i) => (
                  <td
                    key={`${row.id}-${h.key}`}
                    title={valueForField(row, h.key)}
                    onClick={() => recordarCampoDetalle(h.key)}
                    style={{
                      padding: "10px 12px",
                      borderBottom: "1px solid #f1f5f9",
                      whiteSpace: "nowrap",
                      maxWidth: h.key === "nombre_cliente_completo" ? 230 : 180,
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                      background: "#fff",
                      color: "#334155",
                      fontSize: 11.5,
                    }}
                  >
                    {h.key === "dias_pendientes"
                      ? (() => {
                        const dias = diasDesde(row.fecha_ingreso_telcos);

                        return (
                          <span
                            style={{
                              display: "inline-flex",
                              alignItems: "center",
                              padding: "4px 9px",
                              borderRadius: 999,
                              background:
                                dias === 0
                                  ? "#ecfdf5"
                                  : "#fff7ed",
                              color:
                                dias === 0
                                  ? "#047857"
                                  : "#c2410c",
                              fontWeight: 900,
                              fontSize: 11,
                            }}
                          >
                            {dias} {dias === 1 ? "día" : "días"}
                          </span>
                        );
                      })()
                      : <CeldaRegistro row={row} campo={h.key} />}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function TableroPreservicios({ onVolver, empresa, onCambiarEmpresa }) {
  const { rows: todas, cargando, error, recargar } = useRegistrosBackoffice("sin_limite", empresa);
  const [estadoActivo, setEstadoActivo] = useState("PRESERVICIO");
  const [detalleId, setDetalleId] = useState(null);
  const [busqueda, setBusqueda] = useState("");
  const [fechaDesde, setFechaDesde] = useState(() => rangoMesActualEC().fechaDesde);
  const [fechaHasta, setFechaHasta] = useState(() => rangoMesActualEC().fechaHasta);
  const [cambios, setCambios] = useState({});
  const [alerta, setAlerta] = useState(null);
  const token = localStorage.getItem("token");

  const color = "#0891b2";

  const todasConCambios = useMemo(
    () => (todas || []).map((row) => (cambios[row.id] ? { ...row, ...cambios[row.id] } : row)),
    [todas, cambios]
  );

  const guardarCelda = useCallback(async (id, campo, valor) => {
    try {
      setAlerta(null);
      const valorEnviar = campo === "estatus_regularizacion" && valor === "SIN REVISAR"
        ? ""
        : normalizarValorFechaHoraGuardar(campo, valor);
      const res = await fetch(`${API}/api/backoffice/${id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ [campo]: valorEnviar }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) throw new Error(json.error || `No se pudo guardar ${FIELD_LABELS[campo] || campo}`);
      setCambios((prev) => ({ ...prev, [id]: { ...(prev[id] || {}), ...(json.data || { [campo]: valorEnviar }) } }));
      setAlerta(resultadoBienvenida(json, `${FIELD_LABELS[campo] || campo} actualizado correctamente`));
      return true;
    } catch (err) {
      setAlerta({ type: "error", msg: err.message || "No se pudo guardar el cambio" });
      return false;
    }
  }, [token]);

  // Solo entran los registros que caen en alguno de los estados operativos definidos.
  const rowsClasificadas = useMemo(
    () => todasConCambios.filter((r) => clasificarPreservicio(r) !== null),
    [todasConCambios]
  );

  const rowsConFiltros = useMemo(() => {
    return filtrarRegistrosBackoffice(rowsClasificadas, busqueda).filter((r) => {
      const iso = fechaCalendarioEC(r.fecha_registro_sistema);
      if (fechaDesde && (!iso || iso < fechaDesde)) return false;
      if (fechaHasta && (!iso || iso > fechaHasta)) return false;
      return true;
    });
  }, [rowsClasificadas, busqueda, fechaDesde, fechaHasta]);

  const conteos = useMemo(() => {
    const acc = Object.fromEntries(ESTADOS_PRESERVICIOS.map((estado) => [estado.id, 0]));
    for (const r of rowsConFiltros) {
      const e = clasificarPreservicio(r);
      if (e) acc[e]++;
    }
    return acc;
  }, [rowsConFiltros]);

  // Filtro final: estado seleccionado + búsqueda + rango de fecha_registro_sistema
  const rowsFiltradas = useMemo(() => {
    return rowsConFiltros.filter((r) => {
      if (clasificarPreservicio(r) !== estadoActivo) return false;
      return true;
    });
  }, [rowsConFiltros, estadoActivo]);

  const estadoObj = ESTADOS_PRESERVICIOS.find((e) => e.id === estadoActivo);

  return (
    <div className="bo-page" style={{ padding: 18, background: "#f3f4f6", minHeight: "100vh", color: "#0f172a" }}>
      <div className="bo-shell" style={{ background: "#fff", borderRadius: 16, boxShadow: "0 12px 40px rgba(15,23,42,.08)", overflow: "hidden" }}>
        <div className="bo-header" style={{ padding: 18, borderBottom: "1px solid #e5e7eb", background: "linear-gradient(135deg,#f8fafc,#ecfeff)" }}>
          <button
            onClick={onVolver}
            style={{ display: "inline-flex", alignItems: "center", gap: 6, marginBottom: 10, background: "#fff", border: "1px solid #dbe4f0", borderRadius: 999, padding: "6px 14px", fontSize: 12, fontWeight: 800, color, cursor: "pointer" }}
          >
            ← Volver a Backoffice
          </button>
          <div style={{ fontSize: 11, fontWeight: 800, letterSpacing: ".18em", color, textTransform: "uppercase" }}>
            Backoffice · Mesa de trabajo
          </div>
          <div className="bo-toolbar" style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, flexWrap: "wrap", marginTop: 8 }}>
            <h2 style={{ margin: 0, fontSize: 26, fontWeight: 900, color: "#111827" }}>Mesa de trabajo</h2>
            <div className="bo-actions" style={{ display: "flex", gap: 10, alignItems: "center" }}>
              {onCambiarEmpresa && <FiltroEmpresa valor={empresa} onCambiar={onCambiarEmpresa} />}
              <BotonDescargaExcel
                onClick={() => exportarAExcel(rowsFiltradas, `Reporte_Mesa_Trabajo_${empresa || "Todos"}`, COLUMNAS_EXPORTACION_MESA_TRABAJO, ETIQUETAS_EXPORTACION_MESA_TRABAJO)}
                color="#0891b2" fondo="#ecfeff" borde="#a5f3fc"
              />
              <button
                onClick={recargar}
                style={{ padding: "9px 14px", borderRadius: 10, border: "1px solid #a5f3fc", background: "#ecfeff", color, fontWeight: 700, cursor: "pointer" }}
              >
                Refrescar
              </button>
            </div>
          </div>
        </div>

        {error && (
          <div style={{ margin: "14px 18px 0", padding: "10px 14px", borderRadius: 10, background: "#fef2f2", border: "1px solid #fecaca", fontSize: 12.5, fontWeight: 700, color: "#b91c1c" }}>
            {error}
          </div>
        )}

        <div className="bo-main bo-two-column" style={{ padding: 18, display: "grid", gridTemplateColumns: "260px minmax(0, 1fr)", gap: 18, alignItems: "start" }}>
          {/* ── IZQUIERDA: cards de estado, en columna ────────────────── */}
          <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            {cargando && <span style={{ fontSize: 12, color: "#94a3b8" }}>Cargando…</span>}
            {ESTADOS_PRESERVICIOS.map((e) => (
              <CardEstadoPreservicio
                key={e.id}
                estado={e}
                cantidad={conteos[e.id]}
                activo={estadoActivo === e.id}
                onClick={() => setEstadoActivo(e.id)}
              />
            ))}
          </div>

          {/* ── DERECHA: filtros + tabla ──────────────────────────────── */}
          <div className="bo-content-column" style={{ display: "flex", flexDirection: "column", gap: 14, minWidth: 0 }}>
            <div className="bo-filter-row" style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
              <h3 style={{ margin: 0, fontSize: 16, fontWeight: 900, color: estadoObj?.color }}>
                {estadoObj?.titulo}
              </h3>
              <input
                value={busqueda}
                onChange={(e) => setBusqueda(e.target.value)}
                placeholder="Buscar cliente, CI, login, asesor…"
                style={{ padding: "9px 12px", borderRadius: 10, border: "1px solid #dbe4f0", fontSize: 13, outline: "none", minWidth: 230 }}
              />
              <div style={estilosFiltro.campo}>
                <label style={estilosFiltro.label}>Fecha de registro</label>
                <div style={estilosFiltro.rango}>
                  <input
                    type="date" style={estilosFiltro.ctl}
                    value={fechaDesde} onChange={(e) => setFechaDesde(e.target.value)}
                  />
                  <span style={estilosFiltro.guion}>–</span>
                  <input
                    type="date" style={estilosFiltro.ctl}
                    value={fechaHasta} onChange={(e) => setFechaHasta(e.target.value)}
                  />
                </div>
              </div>
              {(fechaDesde || fechaHasta || busqueda) && (
                <button
                  onClick={() => { setFechaDesde(""); setFechaHasta(""); setBusqueda(""); }}
                  style={{ padding: "6px 12px", borderRadius: 10, border: "1px solid #e5e7eb", background: "#fff", color: "#475569", fontWeight: 700, fontSize: 12, cursor: "pointer", alignSelf: "flex-end" }}
                >
                  Limpiar filtros
                </button>
              )}
            </div>

            <span className="bo-scroll-hint" aria-hidden="true">↔ Desliza horizontalmente para ver todas las columnas</span>
            {alerta && (
              <div style={{ padding: "10px 12px", borderRadius: 8, background: alerta.type === "success" ? "#ecfdf5" : "#fef2f2", color: alerta.type === "success" ? "#066b4f" : "#b91c1c", border: `1px solid ${alerta.type === "success" ? "#bbf7d0" : "#fecaca"}`, fontSize: 12, fontWeight: 700 }}>
                {alerta.msg}
              </div>
            )}
            {cargando ? (
              <CargandoBackoffice filas={6} />
            ) : (
              <TablaPreservicios
                rows={rowsFiltradas}
                filtrosActivos={Boolean(fechaDesde || fechaHasta || busqueda)}
                onAbrirRegistro={(id) => setDetalleId(id)}
                onGuardarCelda={guardarCelda}
              />
            )}
          </div>
        </div>
      </div>

      {detalleId && (
        <PanelRegistros
          soloDetalle
          puedeEditar
          idInicial={detalleId}
          etiquetaContexto="Detalle de Mesa de trabajo"
          modoDetalle="mesa"
          onVolver={() => setDetalleId(null)}
        />
      )}
    </div>
  );
}

// ═══════════════════════════════════════════════════════════════════════════
// SUBMÓDULO: VALIDACIÓN DE ESTADO
// ═══════════════════════════════════════════════════════════════════════════
function estadoNetlifeDe(row) {
  const v = normalizarEstado(row?.netlife_estatus_real);
  if (!v) return "SIN ESTADO";
  return ESTATUS_NETLIFE.find((estado) => normalizarEstado(estado) === v) || v;
}

function TableroValidacionEstado({ onVolver, empresa, onCambiarEmpresa }) {
  const { rows: todas, total, cargando, error, recargar } = useRegistrosBackoffice("sin_limite", empresa);
  const [estadoActivo, setEstadoActivo] = useState("ACTIVO");
  const [detalleId, setDetalleId] = useState(null);
  const [busqueda, setBusqueda] = useState("");
  const [fechaDesde, setFechaDesde] = useState(() => rangoMesActualEC().fechaDesde);
  const [fechaHasta, setFechaHasta] = useState(() => rangoMesActualEC().fechaHasta);
  const [activacionDesde, setActivacionDesde] = useState("");
  const [activacionHasta, setActivacionHasta] = useState("");

  const [filtrosAplicados, setFiltrosAplicados] = useState(() => ({
    busqueda: "", ...rangoMesActualEC(), activacionDesde: "", activacionHasta: "",
  }));

  const consultar = () => setFiltrosAplicados({ busqueda, fechaDesde, fechaHasta, activacionDesde, activacionHasta });

  const limpiarFiltros = () => {
    setBusqueda("");
    setFechaDesde("");
    setFechaHasta("");
    setActivacionDesde("");
    setActivacionHasta("");
    setFiltrosAplicados({ busqueda: "", fechaDesde: "", fechaHasta: "", activacionDesde: "", activacionHasta: "" });
  };

  const rowsConFiltros = useMemo(() => {
    return filtrarRegistrosBackoffice(todas, filtrosAplicados.busqueda).filter((r) => {
      const iso = fechaCalendarioEC(r.fecha_registro_sistema);
      if (filtrosAplicados.fechaDesde && (!iso || iso < filtrosAplicados.fechaDesde)) return false;
      if (filtrosAplicados.fechaHasta && (!iso || iso > filtrosAplicados.fechaHasta)) return false;
      const activacion = fechaCalendarioEC(r.fecha_activacion_netlife);
      if (filtrosAplicados.activacionDesde && (!activacion || activacion < filtrosAplicados.activacionDesde)) return false;
      if (filtrosAplicados.activacionHasta && (!activacion || activacion > filtrosAplicados.activacionHasta)) return false;
      return true;
    });
  }, [todas, filtrosAplicados]);

  // CatÃ¡logo oficial completo mÃ¡s estados histÃ³ricos que existan en los datos.
  const estadosDisponibles = useMemo(() => {
    const estados = new Map(ESTATUS_NETLIFE.map((estado) => [normalizarEstado(estado), estado]));
    for (const row of todas || []) {
      const estado = estadoNetlifeDe(row);
      if (estado && !estados.has(normalizarEstado(estado))) {
        estados.set(normalizarEstado(estado), estado);
      }
    }
    return [...estados.values()];
  }, [todas]);

  const conteos = useMemo(() => {
    const acc = Object.fromEntries(estadosDisponibles.map((e) => [e, 0]));
    for (const row of rowsConFiltros) {
      const estado = estadoNetlifeDe(row);
      if (Object.prototype.hasOwnProperty.call(acc, estado)) acc[estado] += 1;
    }
    return acc;
  }, [rowsConFiltros, estadosDisponibles]);

  const rowsFiltradas = useMemo(() => {
    return rowsConFiltros
      .filter((r) => estadoActivo === "TODOS" || estadoNetlifeDe(r) === estadoActivo)
      .sort((a, b) =>
        String(b.fecha_registro_sistema || "").localeCompare(
          String(a.fecha_registro_sistema || "")
        )
      );
  }, [rowsConFiltros, estadoActivo]);

  const columnas = COLUMNAS_VALIDACION_ESTADO;

  return (
    <div
      className="bo-page"
      style={{
        padding: 18,
        background: "#f3f4f6",
        minHeight: "100vh",
        color: "#0f172a",
      }}
    >
      <div
        style={{
          background: "#fff",
          borderRadius: 16,
          boxShadow: "0 12px 40px rgba(15,23,42,.08)",
          overflow: "hidden",
        }}
      >
        <div
          className="bo-header"
          style={{
            padding: "18px 18px 86px",
            position: "relative",
            borderBottom: "1px solid #e5e7eb",
            background: "linear-gradient(135deg,#f8fafc,#fff7ed)",
          }}
        >
          <button
            onClick={onVolver}
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 6,
              marginBottom: 10,
              background: "#fff",
              border: "1px solid #dbe4f0",
              borderRadius: 999,
              padding: "6px 14px",
              fontSize: 12,
              fontWeight: 800,
              color: "#ea580c",
              cursor: "pointer",
            }}
          >
            ← Volver a Backoffice
          </button>

          <div
            className="bo-toolbar"
            style={{
              fontSize: 11,
              fontWeight: 800,
              letterSpacing: ".18em",
              color: "#ea580c",
              textTransform: "uppercase",
            }}
          >
            Backoffice · Validación de Estado
          </div>

          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 12,
              flexWrap: "wrap",
              marginTop: 8,
            }}
          >
            <div>
              <h2
                style={{
                  margin: 0,
                  fontSize: 26,
                  fontWeight: 900,
                  color: "#111827",
                }}
              >
                Validación de Estado
              </h2>

              <p
                style={{
                  margin: "7px 0 0",
                  color: "#64748b",
                  fontSize: 12.5,
                }}
              >
                Control por <b>ESTATUS NETLIFE</b>. Selecciona una tarjeta para
                desplegar los registros de ese estado.
              </p>
            </div>

            <div className="bo-actions" style={{ display: "flex", gap: 10, alignItems: "center", justifyContent: "flex-end" }}>
              <div className="bo-filter-row bo-floating-filters" style={{ position: "absolute", left: 18, bottom: 18, display: "flex", gap: 10, alignItems: "flex-end", flexWrap: "wrap" }}>
                <input
                  value={busqueda}
                  onChange={(e) => setBusqueda(e.target.value)}
                  onKeyDown={(e) => { if (e.key === "Enter") consultar(); }}
                  placeholder="Buscar cliente, CI, login, asesor…"
                  style={{ padding: "9px 12px", borderRadius: 10, border: "1px solid #dbe4f0", fontSize: 12, minWidth: 240 }}
                />

                <CampoRangoFecha
                  label="Fecha de registro"
                  desde={fechaDesde}
                  hasta={fechaHasta}
                  onDesde={setFechaDesde}
                  onHasta={setFechaHasta}
                />

                <CampoRangoFecha
                  label="Fecha de activación"
                  desde={activacionDesde}
                  hasta={activacionHasta}
                  onDesde={setActivacionDesde}
                  onHasta={setActivacionHasta}
                />

                <button
                  type="button"
                  onClick={consultar}
                  disabled={cargando}
                  style={{ padding: "9px 14px", borderRadius: 10, border: "1px solid #ea580c", background: "#ea580c", color: "#fff", fontWeight: 800, cursor: cargando ? "wait" : "pointer" }}
                >
                  🔍 Consultar
                </button>

                <button
                  type="button"
                  onClick={limpiarFiltros}
                  style={{ padding: "9px 12px", borderRadius: 10, border: "1px solid #e5e7eb", background: "#fff", color: "#475569", fontWeight: 700, fontSize: 12, cursor: "pointer" }}
                >
                  Limpiar filtros
                </button>
              </div>

              <div className="bo-company-actions" style={{ display: "flex", gap: 10, alignItems: "center" }}>
                {onCambiarEmpresa && (
                  <FiltroEmpresa
                    valor={empresa}
                    onCambiar={onCambiarEmpresa}
                  />
                )}

                <button
                  onClick={recargar}
                  style={{
                    padding: "9px 14px",
                    borderRadius: 10,
                    border: "1px solid #fed7aa",
                    background: "#fff7ed",
                    color: "#c2410c",
                    fontWeight: 700,
                    cursor: "pointer",
                  }}
                >
                  Refrescar
                </button>
              </div>
            </div>
          </div>
        </div>

        {error && (
          <div
            style={{
              margin: "14px 18px 0",
              padding: "10px 14px",
              borderRadius: 10,
              background: "#fef2f2",
              border: "1px solid #fecaca",
              fontSize: 12.5,
              fontWeight: 700,
              color: "#b91c1c",
            }}
          >
            {error}
          </div>
        )}

        {total > (todas || []).length && (todas || []).length > 0 && (
          <div
            style={{
              margin: "14px 18px 0",
              padding: "10px 14px",
              borderRadius: 10,
              background: "#fffbeb",
              border: "1px solid #fde68a",
              fontSize: 12,
              color: "#92400e",
              fontWeight: 700,
            }}
          >
            Mostrando {(todas || []).length} de {total} registros por el límite
            actual de carga.
          </div>
        )}

        <div
          style={{
            padding: 18,
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(205px, 1fr))",
            gap: 12,
          }}
        >
          {["TODOS", ...estadosDisponibles].map((estado) => {
            const activo = estadoActivo === estado;

            return (
              <button
                key={estado}
                type="button"
                onClick={() => setEstadoActivo(estado)}
                style={{
                  width: "100%",
                  minHeight: 54,
                  padding: "10px 12px",
                  borderRadius: 12,
                  border: `1.5px solid ${activo ? "#ea580c" : "#e5e7eb"}`,
                  background: activo ? "#fff7ed" : "#fff",
                  cursor: "pointer",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 10,
                  boxShadow: activo
                    ? "0 5px 16px rgba(234,88,12,.12)"
                    : "none",
                }}
              >
                <span
                  style={{
                    fontSize: 11.5,
                    fontWeight: 900,
                    color: "#334155",
                    textAlign: "left",
                  }}
                >
                  {estado}
                </span>

                <span
                  style={{
                    minWidth: 34,
                    padding: "4px 9px",
                    borderRadius: 10,
                    background: "#fff7ed",
                    color: "#ea580c",
                    fontSize: 13,
                    fontWeight: 900,
                    textAlign: "center",
                  }}
                >
                  {cargando ? (
                    <span
                      className="bo-skeleton"
                      aria-label="Cargando cantidad"
                      style={{ display: "inline-block", width: 24, height: 16, borderRadius: 6, verticalAlign: "middle" }}
                    />
                  ) : estado === "TODOS" ? rowsConFiltros.length : (conteos[estado] || 0)}
                </span>
              </button>
            );
          })}
        </div>

        <div style={{ padding: "0 18px 18px" }}>
          <div
            style={{
              display: "flex",
              alignItems: "flex-end",
              gap: 10,
              flexWrap: "wrap",
              marginBottom: 14,
            }}
          >
            <div style={{ marginRight: "auto" }}>
              <div
                style={{
                  fontSize: 10,
                  fontWeight: 800,
                  color: "#94a3b8",
                  textTransform: "uppercase",
                  letterSpacing: ".08em",
                }}
              >
                Estado seleccionado
              </div>

              <h3
                style={{
                  margin: "4px 0 0",
                  fontSize: 18,
                  color: "#c2410c",
                }}
              >
                {estadoActivo} · {rowsFiltradas.length}
              </h3>
            </div>

            <BotonDescargaExcel
              onClick={() => exportarAExcel(rowsFiltradas, `Reporte_Validacion_Estado_${estadoActivo}_${empresa || "Todos"}`, COLUMNAS_VALIDACION_ESTADO)}
              color="#ea580c"
              fondo="#fff7ed"
              borde="#fed7aa"
            />
          </div>

          <div
            style={{
              border: "1px solid #e5e7eb",
              borderRadius: 14,
              overflow: "hidden",
              background: "#fff",
            }}
          >
            <div className="bo-table-scroll" style={{ overflow: "auto", maxHeight: 590 }}>
              <table
                style={{
                  width: "100%",
                  minWidth: Math.max(1800, columnas.length * 145),
                  borderCollapse: "separate",
                  borderSpacing: 0,
                  fontSize: 11,
                }}
              >
                <thead style={{ position: "sticky", top: 0, zIndex: 2 }}>
                  <tr>
                    {columnas.map((key) => (
                      <th
                        key={key}
                        style={{
                          textAlign: "left",
                          padding: "11px 12px",
                          borderBottom: "1px solid #e5e7eb",
                          whiteSpace: "nowrap",
                          background: "#f8fafc",
                          color: "#475569",
                          fontSize: 10.5,
                          fontWeight: 800,
                        }}
                      >
                        {FIELD_LABELS[key] ||
                          key.replace(/_/g, " ").toUpperCase()}
                      </th>
                    ))}
                  </tr>
                </thead>

                <tbody>
                  {!cargando && rowsFiltradas.length === 0 && (
                    <tr>
                      <td
                        colSpan={columnas.length}
                        style={{
                          padding: 30,
                          textAlign: "center",
                          color: "#94a3b8",
                        }}
                      >
                        Sin registros para {estadoActivo}.
                      </td>
                    </tr>
                  )}

                  {cargando && (
                    <tr>
                      <td
                        colSpan={columnas.length}
                        style={{
                          padding: 30,
                          textAlign: "center",
                          color: "#94a3b8",
                        }}
                      >
                        Cargando…
                      </td>
                    </tr>
                  )}

                  {!cargando &&
                    rowsFiltradas.map((row) => (
                      <tr
                        key={row.id}
                        onClick={() => setDetalleId(row.id)}
                        style={{ cursor: "pointer" }}
                      >
                        {columnas.map((key) => (
                          <td
                            key={`${row.id}-${key}`}
                            title={valueForField(row, key)}
                            onClick={() => recordarCampoDetalle(key)}
                            style={{
                              padding: "10px 12px",
                              borderBottom: "1px solid #f1f5f9",
                              whiteSpace: "nowrap",
                              maxWidth: 220,
                              overflow: "hidden",
                              textOverflow: "ellipsis",
                              color: "#334155",
                            }}
                          >
                            <CeldaRegistro
                              row={row}
                              campo={key}
                              textoVacio={key === "netlife_estatus_real" ? "SIN ESTADO" : undefined}
                            />
                          </td>
                        ))}
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </div>

      {detalleId && (
        <PanelRegistros
          soloDetalle
          puedeEditar
          idInicial={detalleId}
          etiquetaContexto="Detalle de Validación de Estado"
          onVolver={() => setDetalleId(null)}
        />
      )}
    </div>
  );
}

// ═══════════════════════════════════════════════════════════════════════════
// SUBMÓDULO: VALIDACIÓN / REGULARIZACIÓN  (tablero kanban)
// ═══════════════════════════════════════════════════════════════════════════
// Tres bloques alimentados por la columna `estatus_regularizacion`:
//
//   (vacío)                        → SIN REVISAR
//   "POR REGULARIZAR"              → POR REGULARIZAR
//   "REGULARIZADO"                 → REGULARIZADO
//   "NO NECESITA REGULARIZACIÓN"   → REGULARIZADO
//
// Las tarjetas se ordenan de la MÁS ANTIGUA a la más reciente: lo que lleva más
// tiempo sin resolverse queda arriba de todo, que es donde tiene que mirar
// primero quien valida.
const BLOQUES_VALIDACION = [
  { id: "SIN_REVISAR", titulo: "Sin revisar", color: "#475569", fondo: "#f1f5f9", borde: "#cbd5e1", valorBD: "" },
  { id: "POR_REGULARIZAR", titulo: "Por regularizar", color: "#b45309", fondo: "#fffbeb", borde: "#fcd34d", valorBD: "POR REGULARIZAR" },
  { id: "NO_REQUIERE", titulo: "No requiere regularizar", color: "#6d28d9", fondo: "#f5f3ff", borde: "#c4b5fd", valorBD: "NO REQUIERE REGULARIZAR" },
  { id: "REGULARIZADO", titulo: "Regularizado", color: "#047857", fondo: "#f0fdf4", borde: "#86efac", valorBD: "REGULARIZADO" },
  { id: "GESTION_ATC", titulo: "Gestión ATC", color: "#e11d48", fondo: "#fff1f2", borde: "#fecdd3", valorBD: "GESTION ATC" },
];

// Normaliza para comparar: sin tildes, sin espacios sobrantes, en mayúsculas.
// Así "Regularizado", "REGULARIZADO " y "regularizado" caen en el mismo sitio.
const normalizarEstado = (txt) =>
  String(txt ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").trim().toUpperCase();

function bloqueDeRegistro(row) {
  const gestionAtc = normalizarEstado(row?.gestion_atc);
  if (["ANALFABETO", "DESCUENTO CONADIS", "DESCUENTO 3RA EDAD", "PLAN NACP"].includes(gestionAtc)) {
    return "GESTION_ATC";
  }
  const v = normalizarEstado(row?.estatus_regularizacion);
  if (!v) return "SIN_REVISAR";
  if (v.includes("NO NECESITA") || v.includes("NO REQUIERE")) return "NO_REQUIERE";
  if (v.startsWith("REGULARIZAD")) return "REGULARIZADO";
  if (v.includes("GESTION") && v.includes("ATC")) return "GESTION_ATC";
  if (v.includes("REGULARIZAR")) return "POR_REGULARIZAR";
  return "SIN_REVISAR";
}

function diasDesde(fecha) {
  if (!fecha) return null;
  const d = new Date(String(fecha).slice(0, 10) + "T00:00:00");
  if (Number.isNaN(d.getTime())) return null;
  return Math.max(0, Math.floor((Date.now() - d.getTime()) / 86400000));
}

function TarjetaCliente({ row, onAbrir, onArrastrar, moviendo, bloqueActual }) {
  const dias = diasDesde(row.fecha_registro_sistema);
  const estadoCrudo = String(row.estatus_regularizacion ?? "").trim();
  const esperado = BLOQUES_VALIDACION.find((b) => b.id === bloqueActual)?.valorBD ?? "";
  const estadoInesperado = estadoCrudo && normalizarEstado(estadoCrudo) !== normalizarEstado(esperado);
  const colorAntiguedad = dias == null ? "#94a3b8" : dias >= 15 ? "#b91c1c" : dias >= 7 ? "#b45309" : "#64748b";

  return (
    <div
      draggable={!moviendo}
      onDragStart={(e) => {
        e.dataTransfer.setData("text/plain", String(row.id));
        e.dataTransfer.effectAllowed = "move";
        onArrastrar(row.id);
      }}
      onDragEnd={() => onArrastrar(null)}
      onClick={() => onAbrir(row.id)}
      title="Clic para abrir el detalle · arrastra para cambiar de bloque"
      style={{
        background: "#fff",
        border: "1px solid #e5e7eb",
        borderRadius: 12,
        padding: 13,
        cursor: moviendo ? "wait" : "grab",
        boxShadow: "0 2px 8px rgba(15,23,42,.05)",
        opacity: moviendo ? 0.55 : 1,
        display: "flex",
        flexDirection: "column",
        gap: 7,
      }}
    >
      <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 8 }}>
        <span style={{ fontSize: 13.5, fontWeight: 900, color: "#0f172a", lineHeight: 1.3 }}>
          {row.nombre_cliente_completo || "Sin nombre"}
        </span>
        <div style={{ display: "flex", alignItems: "center", gap: 6, flexShrink: 0 }}>
          {/* Indicador rojo a la derecha si está en Por regularizar */}
          {bloqueActual === "POR_REGULARIZAR" && (
            <span
              title={row.gestion_atc ? `Gestión ATC: ${row.gestion_atc}` : "Sin Gestión ATC asignada"}
              style={{
                fontSize: 10,
                fontWeight: 900,
                color: "#991b1b",
                background: "#fee2e2",
                border: "1px solid #fca5a5",
                borderRadius: 6,
                padding: "2px 6px",
                display: "inline-flex",
                alignItems: "center",
                gap: 3,
                maxWidth: 130,
                overflow: "hidden",
                textOverflow: "ellipsis",
                whiteSpace: "nowrap",
              }}
            >
              ⚠️ {row.gestion_atc ? row.gestion_atc : "PEND. ATC"}
            </span>
          )}
          <span style={{ fontSize: 10, fontWeight: 800, color: "#94a3b8" }}>#{row.id}</span>
        </div>
      </div>

      <div style={{ fontSize: 11.5, color: "#64748b", lineHeight: 1.6 }}>
        <div style={{ fontSize: 11, fontWeight: 700, color: "#475569", marginBottom: 2, display: "flex", alignItems: "center", gap: 4 }}>
          <span>📅</span> {row.fecha_registro_sistema ? String(row.fecha_registro_sistema).slice(0, 10) : "Sin fecha"}
        </div>
        <div>CI {row.numero_identificacion || "—"}</div>
        {row.plan_contratado_final && <div>{row.plan_contratado_final}</div>}
        <div>Asesor: {row.codigo_asesor || "—"}</div>
      </div>

      <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap", marginTop: 2 }}>
        <span style={{ fontSize: 12.5, fontWeight: 800, color: colorAntiguedad, background: "#f8fafc", border: "1px solid #e2e8f0", borderRadius: 999, padding: "2px 8px" }}>
          {dias == null ? "sin fecha" : dias === 0 ? "hoy" : `${dias} día${dias > 1 ? "s" : ""}`}
        </span>
        {row.estatus_envio && (
          <span style={{ fontSize: 12.5, fontWeight: 700, color: "#475569", background: "#f1f5f9", borderRadius: 999, padding: "2px 8px" }}>
            {row.estatus_envio}
          </span>
        )}
        {estadoInesperado && (
          <span title="Valor no reconocido en estatus_regularizacion" style={{ fontSize: 12, fontWeight: 800, color: "#7c2d12", background: "#ffedd5", border: "1px solid #fed7aa", borderRadius: 999, padding: "2px 8px" }}>
            ⚠ {estadoCrudo}
          </span>
        )}
      </div>
    </div>
  );
}

// ── Filtro de fecha propio de cada bloque ────────────────────────────────────
// Cada columna del kanban filtra por su cuenta: se puede estar viendo «Sin
// revisar» de todo 2026 mientras «Por regularizar» muestra solo el 15/08. Las
// opciones de cada selector se calculan con los registros de ESA columna, así
// que nunca aparece un mes que en esa columna no tiene nada.
const FILTRO_FECHA_VACIO = { anio: "", mes: "", dia: "" };

function opcionesFechaDe(rows, f, campoFecha = "fecha_registro_sistema") {
  const anios = new Map(), meses = new Map(), dias = new Map();
  for (const r of rows) {
    const iso = fechaCalendarioEC(r[campoFecha]);
    if (!iso) continue;
    const [a, m] = iso.split("-");
    anios.set(a, (anios.get(a) || 0) + 1);
    if (f.anio && a !== f.anio) continue;
    meses.set(m, (meses.get(m) || 0) + 1);
    if (f.mes && m !== f.mes) continue;
    dias.set(iso, (dias.get(iso) || 0) + 1);
  }
  const orden = (mapa, desc = true) =>
    [...mapa.entries()].sort((x, y) => (desc ? String(y[0]).localeCompare(String(x[0])) : String(x[0]).localeCompare(String(y[0]))));
  return { anios: orden(anios), meses: orden(meses), dias: orden(dias) };
}

function aplicarFiltroFecha(rows, f, campoFecha = "fecha_registro_sistema") {
  if (!f.anio && !f.mes && !f.dia) return rows;
  return rows.filter((r) => {
    const iso = fechaCalendarioEC(r[campoFecha]);
    if (!iso) return false;
    const [a, m] = iso.split("-");
    if (f.anio && a !== f.anio) return false;
    if (f.mes && m !== f.mes) return false;
    if (f.dia && iso !== f.dia) return false;
    return true;
  });
}

function BotonFiltroCard({ titulo, cantidad, color, fondo, borde, onClick }) {
  const [hover, setHover] = useState(false);
  return (
    <button
      type="button"
      onClick={onClick}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      style={{
        textAlign: "left", background: "#fff",
        border: `1px solid ${hover ? color : borde}`,
        borderRadius: 10, padding: "10px 12px", cursor: "pointer",
        display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10,
        boxShadow: hover ? `0 4px 12px ${color}15` : "none",
        transition: "all .15s",
        width: "100%"
      }}
    >
      <span style={{ fontSize: 13, fontWeight: 800, color: "#1e293b", flex: 1, minWidth: 0, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
        {titulo}
      </span>
      <span style={{ fontSize: 11, fontWeight: 800, color, background: fondo, border: `1px solid ${borde}`, borderRadius: 999, padding: "2px 8px", flex: "none" }}>
        ({cantidad})
      </span>
    </button>
  );
}

function FiltroFechaBloque({ rows, filtro, onCambiar, color, fondo, borde, campoFecha = "fecha_registro_sistema" }) {
  const op = opcionesFechaDe(rows, filtro, campoFecha);
  const activo = Boolean(filtro.anio || filtro.mes || filtro.dia);
  const nivel = filtro.dia ? "dia" : filtro.mes ? "mes" : filtro.anio ? "anio" : "inicio";

  return (
    <div style={{ marginBottom: 16, padding: 12, borderRadius: 12, background: activo ? fondo : "#f8fafc", border: `1px solid ${activo ? borde : "#eef2f7"}` }}>
      <div style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 10 }}>
        <span style={{ fontSize: 12, fontWeight: 800, letterSpacing: ".06em", color: activo ? color : "#94a3b8", textTransform: "uppercase" }}>
          📅 Navegar fechas
        </span>
        {activo && (
          <button
            onClick={() => onCambiar(FILTRO_FECHA_VACIO)}
            style={{ marginLeft: "auto", background: "none", border: "none", fontSize: 12, fontWeight: 800, color, cursor: "pointer", textDecoration: "underline" }}
          >
            limpiar
          </button>
        )}
      </div>

      {nivel !== "inicio" && (
        <div style={{ marginBottom: 10, display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
          <button
            onClick={() => {
              if (nivel === "dia") onCambiar({ ...filtro, dia: "" });
              else if (nivel === "mes") onCambiar({ ...filtro, mes: "" });
              else if (nivel === "anio") onCambiar(FILTRO_FECHA_VACIO);
            }}
            style={{ background: "#fff", border: `1px solid ${borde}`, borderRadius: 6, padding: "3px 8px", fontSize: 12, fontWeight: 800, color, cursor: "pointer" }}
          >
            ← Volver
          </button>
          <span style={{ fontSize: 11, fontWeight: 700, color: "#64748b" }}>
            {filtro.anio}{filtro.mes && ` / ${MESES_ES[Number(filtro.mes) - 1]}`}{filtro.dia && ` / ${filtro.dia.split("-")[2]}`}
          </span>
        </div>
      )}

      <div style={{ display: "flex", flexDirection: "column", gap: 8, maxHeight: 300, overflowY: "auto", paddingRight: 4 }}>
        {nivel === "inicio" && op.anios.map(([a, n]) => (
          <BotonFiltroCard key={a} titulo={a} cantidad={n} color={color} fondo={fondo} borde={borde} onClick={() => onCambiar({ anio: a, mes: "", dia: "" })} />
        ))}

        {nivel === "anio" && op.meses.map(([m, n]) => (
          <BotonFiltroCard key={m} titulo={MESES_ES[Number(m) - 1]} cantidad={n} color={color} fondo={fondo} borde={borde} onClick={() => onCambiar({ ...filtro, mes: m, dia: "" })} />
        ))}

        {nivel === "mes" && op.dias.map(([iso, n]) => (
          <BotonFiltroCard key={iso} titulo={etiquetaDia(iso)} cantidad={n} color={color} fondo={fondo} borde={borde} onClick={() => onCambiar({ ...filtro, dia: iso })} />
        ))}

        {nivel === "dia" && (
          <div style={{ padding: "10px", textAlign: "center", background: "#fff", border: `1px solid ${borde}`, borderRadius: 10, fontSize: 12, fontWeight: 700, color: "#1e293b" }}>
            Filtrando día: {etiquetaDia(filtro.dia)}
          </div>
        )}
      </div>
    </div>
  );
}

function TableroValidacion({ onVolver, onAbrirRegistro, empresa, onCambiarEmpresa }) {
  const { rows: todas, total, cargando, error, recargar } = useRegistrosBackoffice("sin_limite", empresa);
  const [rows, setRows] = useState([]);
  const [detalleId, setDetalleId] = useState(null);
  const [busqueda, setBusqueda] = useState("");
  const [arrastrando, setArrastrando] = useState(null);
  const [sobreBloque, setSobreBloque] = useState(null);
  const [moviendo, setMoviendo] = useState(null);
  const [aviso, setAviso] = useState(null);
  const [filtrosFecha, setFiltrosFecha] = useState(() =>
    Object.fromEntries(BLOQUES_VALIDACION.map((bloque) => [bloque.id, FILTRO_FECHA_VACIO]))
  );

  const token = localStorage.getItem("token");
  const cambiarFiltro = (bloqueId, nuevo) =>
    setFiltrosFecha((prev) => ({ ...prev, [bloqueId]: { ...FILTRO_FECHA_VACIO, ...nuevo } }));

  useEffect(() => { setRows(todas); }, [todas]);

  const ordenadas = (() => {
    const filtradas = filtrarRegistrosBackoffice(rows, busqueda);
    return [...filtradas].sort((a, b) => {
      const fa = String(a.fecha_registro_sistema || "");
      const fb = String(b.fecha_registro_sistema || "");
      if (fa && fb && fa !== fb) return fa > fb ? -1 : 1;
      return (b.id ?? 0) - (a.id ?? 0);
    });
  })();

  const porBloque = Object.fromEntries(BLOQUES_VALIDACION.map((bloque) => [bloque.id, []]));
  for (const r of ordenadas) {
    const b = bloqueDeRegistro(r);
    if (porBloque[b]) porBloque[b].push(r);
  }

  // ... (el resto de funciones y renderizado iteran automáticamente sobre BLOQUES_VALIDACION mostrando las 4 columnas)

  const soltarEn = async (bloqueDestino, e) => {
    e.preventDefault();
    setSobreBloque(null);

    const idStr = e.dataTransfer.getData("text/plain");
    setArrastrando(null);
    if (!idStr) return;

    // Comparación como string: evita el mismatch number vs string
    // que ocurre si `id` en la BD es BIGINT (Postgres lo devuelve como string).
    const row = rows.find((r) => String(r.id) === idStr);
    if (!row) return;

    const id = row.id; // usamos el id tal como viene en el row (string o number)

    if (bloqueDeRegistro(row) === bloqueDestino) return; // no se movió de bloque

    const destino = BLOQUES_VALIDACION.find((b) => b.id === bloqueDestino);
    const valorPrevio = row.estatus_regularizacion;

    // Actualización optimista: la tarjeta salta al instante y, si el guardado
    // falla, vuelve a su sitio. Sin esto el kanban se siente lento.
    setRows((prev) =>
      prev.map((r) => (String(r.id) === idStr ? { ...r, estatus_regularizacion: destino.valorBD } : r))
    );
    setMoviendo(id);
    setAviso(null);

    try {
      const r = await fetch(`${API}/api/backoffice/${id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ estatus_regularizacion: destino.valorBD }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok || !j.success) throw new Error(j.error || `No se pudo guardar (HTTP ${r.status})`);
      setAviso(`✅ #${id} movido a «${destino.titulo}».`);
    } catch (err) {
      setRows((prev) =>
        prev.map((x) => (String(x.id) === idStr ? { ...x, estatus_regularizacion: valorPrevio } : x))
      );
      setAviso(`❌ No se pudo mover #${id}: ${err.message}. La tarjeta volvió a su bloque.`);
    } finally {
      setMoviendo(null);
    }
  };

  return (
    <div className="bo-page" style={{ padding: 18, background: "#f3f4f6", minHeight: "100vh", color: "#0f172a" }}>
      <div style={{ background: "#fff", borderRadius: 16, boxShadow: "0 12px 40px rgba(15,23,42,.08)", overflow: "hidden" }}>
        <div style={{ padding: 18, borderBottom: "1px solid #e5e7eb", background: "linear-gradient(135deg,#f8fafc,#eef2ff)" }}>
          <button
            onClick={onVolver}
            style={{ display: "inline-flex", alignItems: "center", gap: 6, marginBottom: 10, background: "#fff", border: "1px solid #dbe4f0", borderRadius: 999, padding: "6px 14px", fontSize: 12, fontWeight: 800, color: "#4f46e5", cursor: "pointer" }}
          >
            ← Volver a Backoffice
          </button>
          <div style={{ fontSize: 11, fontWeight: 800, letterSpacing: ".18em", color: "#4f46e5", textTransform: "uppercase" }}>
            Backoffice · Validación
          </div>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, flexWrap: "wrap", marginTop: 8 }}>
            <h2 style={{ margin: 0, fontSize: 26, fontWeight: 900, color: "#111827" }}>Validación / Regularización</h2>
            <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
              {onCambiarEmpresa && <FiltroEmpresa valor={empresa} onCambiar={onCambiarEmpresa} />}
              <input
                value={busqueda}
                onChange={(e) => setBusqueda(e.target.value)}
                placeholder="Buscar cliente, CI, asesor…"
                style={{ padding: "9px 12px", borderRadius: 10, border: "1px solid #dbe4f0", fontSize: 13, outline: "none", minWidth: 240 }}
              />
              <BotonDescargaExcel
                onClick={() => exportarAExcel(ordenadas, `Reporte_Regularizacion_${empresa || "Todos"}`, COLUMNAS_EXPORTACION_REGULARIZACION, ETIQUETAS_EXPORTACION_REGULARIZACION)}
                color="#4f46e5" fondo="#eef2ff" borde="#c7d2fe"
              />
              <button
                onClick={recargar}
                style={{ padding: "9px 14px", borderRadius: 10, border: "1px solid #c7d2fe", background: "#eef2ff", color: "#3730a3", fontWeight: 700, cursor: "pointer" }}
              >
                Refrescar
              </button>
            </div>
          </div>
          <p style={{ margin: "8px 0 0", fontSize: 12.5, color: "#64748b" }}>
            Ordenadas de la más reciente a la más antigua. Arrastra una tarjeta a otro bloque para cambiar su estado, o haz clic para abrir el detalle.
            <br />
            Cada bloque tiene <b>su propio filtro de fecha</b>: puedes ver «Sin revisar» de todo el año mientras «Por regularizar» muestra un solo día.
            Los <b>contadores se actualizan automáticamente</b> con la búsqueda y los filtros seleccionados.
          </p>
        </div>

        {aviso && (
          <div style={{ margin: "14px 18px 0", padding: "10px 14px", borderRadius: 10, background: "#f8fafc", border: "1px solid #e2e8f0", fontSize: 12.5, fontWeight: 700, color: "#334155" }}>
            {aviso}
          </div>
        )}

        {error && (
          <div style={{ margin: "14px 18px 0", padding: "10px 14px", borderRadius: 10, background: "#fef2f2", border: "1px solid #fecaca", fontSize: 12.5, fontWeight: 700, color: "#b91c1c" }}>
            {error}
          </div>
        )}

        {/* ── CONTADORES DINÁMICOS ─────────────────────────────────────────
            Los contadores usan exactamente las listas que se muestran en cada
            columna después de aplicar búsqueda + filtro de fecha. Por eso se
            actualizan inmediatamente cada vez que cambia cualquier filtro.
        */}
        {(() => {
          const conteosVisibles = BLOQUES_VALIDACION.map((bloque) => {
            const todasDelBloque = porBloque[bloque.id] || [];
            const filtro = filtrosFecha[bloque.id];
            return aplicarFiltroFecha(todasDelBloque, filtro).length;
          });

          const totalVisible = conteosVisibles.reduce((sum, n) => sum + n, 0);

          const contadorCards = [
            {
              titulo: "Registros totales",
              cantidad: totalVisible,
              color: "#047857",
              fondo: "#f0fdf4",
              borde: "#86efac",
              detalle: "Registros visibles según los filtros",
            },
            {
              titulo: "Sin revisar",
              cantidad: conteosVisibles[0],
              color: "#475569",
              fondo: "#f1f5f9",
              borde: "#cbd5e1",
              detalle: "Pendientes de revisión",
            },
            {
              titulo: "Por regularizar",
              cantidad: conteosVisibles[1],
              color: "#b45309",
              fondo: "#fffbeb",
              borde: "#fcd34d",
              detalle: "Requieren regularización",
            },
            {
              titulo: "No requiere regularizar",
              cantidad: conteosVisibles[2],
              color: "#6d28d9",
              fondo: "#f5f3ff",
              borde: "#c4b5fd",
              detalle: "Casos validados sin corrección",
            },
            {
              titulo: "Regularizados",
              cantidad: conteosVisibles[3],
              color: "#047857",
              fondo: "#f0fdf4",
              borde: "#86efac",
              detalle: "Ya regularizados",
            },

            {
              titulo: "Gestión ATC",
              cantidad: conteosVisibles[4],
              color: "#0369a1",
              fondo: "#f0f9ff",
              borde: "#7dd3fc",
              detalle: "Registros en gestión por ATC",
            },
          ];

          return (
            <div
              style={{
                padding: "0 18px 18px",
                display: "grid",
                gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))",
                gap: 16,
              }}
            >
              {contadorCards.map((card) => (
                <div
                  key={card.titulo}
                  style={{
                    padding: 18,
                    borderRadius: 14,
                    background: card.fondo,
                    border: `1px solid ${card.borde}`,
                  }}
                >
                  <div
                    style={{
                      fontSize: 11,
                      fontWeight: 800,
                      color: card.color,
                      textTransform: "uppercase",
                      letterSpacing: ".08em",
                    }}
                  >
                    {card.titulo}
                  </div>

                  <div
                    style={{
                      marginTop: 8,
                      fontSize: 32,
                      lineHeight: 1,
                      fontWeight: 900,
                      color: card.color,
                    }}
                  >
                    {card.cantidad}
                  </div>

                  <div
                    style={{
                      marginTop: 7,
                      fontSize: 11.5,
                      color: "#64748b",
                    }}
                  >
                    {card.detalle}
                  </div>
                </div>
              ))}
            </div>
          );
        })()}

        <div style={{ padding: 18, display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(300px, 1fr))", gap: 16, alignItems: "start" }}>
          {BLOQUES_VALIDACION.map((bloque) => {
            const todasDelBloque = porBloque[bloque.id] || [];
            const filtro = filtrosFecha[bloque.id];
            const lista = aplicarFiltroFecha(todasDelBloque, filtro);
            const hayFiltro = Boolean(filtro.anio || filtro.mes || filtro.dia);
            const activo = sobreBloque === bloque.id;
            return (
              <div
                key={bloque.id}
                onDragOver={(e) => { e.preventDefault(); setSobreBloque(bloque.id); }}
                onDragLeave={() => setSobreBloque((b) => (b === bloque.id ? null : b))}
                onDrop={(e) => soltarEn(bloque.id, e)}
                style={{
                  background: activo ? bloque.fondo : "#fafbfc",
                  border: `2px ${activo ? "dashed" : "solid"} ${activo ? bloque.color : "#e5e7eb"}`,
                  borderRadius: 14,
                  padding: 14,
                  minHeight: 300,
                  transition: "background .15s, border-color .15s",
                }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: 9, marginBottom: 12 }}>
                  <span style={{ width: 4, height: 18, borderRadius: 4, background: bloque.color, flex: "none" }} />
                  <h3 style={{ margin: 0, fontSize: 14, fontWeight: 900, color: bloque.color, textTransform: "uppercase", letterSpacing: ".04em" }}>
                    {bloque.titulo}
                  </h3>
                  <span
                    title={hayFiltro ? `${lista.length} de ${todasDelBloque.length} en total` : `${lista.length} en total`}
                    style={{ marginLeft: "auto", fontSize: 11.5, fontWeight: 800, color: bloque.color, background: bloque.fondo, border: `1px solid ${bloque.borde}`, borderRadius: 999, padding: "2px 10px" }}
                  >
                    {hayFiltro ? `${lista.length} / ${todasDelBloque.length}` : lista.length}
                  </span>
                </div>

                {/* Filtro de fecha propio de esta columna */}
                <FiltroFechaBloque
                  rows={todasDelBloque}
                  filtro={filtro}
                  onCambiar={(nuevo) => cambiarFiltro(bloque.id, nuevo)}
                  color={bloque.color}
                  fondo={bloque.fondo}
                  borde={bloque.borde}
                />

                <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                  {cargando && <span style={{ fontSize: 12, color: "#94a3b8" }}>Cargando…</span>}

                  {!cargando && lista.length === 0 && (
                    <div style={{ padding: "26px 12px", textAlign: "center", fontSize: 12, color: "#94a3b8", border: "1px dashed #e2e8f0", borderRadius: 10 }}>
                      {arrastrando
                        ? "Suelta aquí"
                        : hayFiltro
                          ? `Sin ventas con ese filtro (hay ${todasDelBloque.length} en el bloque)`
                          : "Sin ventas en este bloque"}
                    </div>
                  )}

                  {lista.map((row) => (
                    <TarjetaCliente
                      key={row.id}
                      row={row}
                      bloqueActual={bloque.id}
                      moviendo={moviendo === row.id}
                      onArrastrar={setArrastrando}
                      onAbrir={(id) => setDetalleId(id)}
                    />
                  ))}
                </div>
              </div>
            );
          })}
        </div>
        {detalleId && (
          <PanelRegistros
            soloDetalle
            puedeEditar
            idInicial={detalleId}
            etiquetaContexto="Detalle de Validación / Regularización"
            modoDetalle="auditoria"
            onVolver={() => setDetalleId(null)}
          />
        )}
      </div>
    </div>
  );
}

function TablaValidacionRegularizacion({ onVolver, empresa, onCambiarEmpresa }) {
  const [estadoActivo, setEstadoActivo] = useState("TODOS");
  const [detalleId, setDetalleId] = useState(null);
  const [busqueda, setBusqueda] = useState("");
  const [fechaDesde, setFechaDesde] = useState(() => rangoMesActualEC().fechaDesde);
  const [fechaHasta, setFechaHasta] = useState(() => rangoMesActualEC().fechaHasta);
  const [filtrosAplicados, setFiltrosAplicados] = useState(() => ({ busqueda: "", ...rangoMesActualEC() }));
  // Filtrar en PostgreSQL antes de transferir datos. Antes esta vista pedía
  // los 50.000+ registros y recién después aplicaba el rango en el navegador,
  // lo que podía agotar el timeout/memoria del servicio y devolver HTTP 500.
  const filtrosServidor = useMemo(() => ({
    buscar: filtrosAplicados.busqueda,
    fechaDesde: filtrosAplicados.fechaDesde,
    fechaHasta: filtrosAplicados.fechaHasta,
  }), [filtrosAplicados.busqueda, filtrosAplicados.fechaDesde, filtrosAplicados.fechaHasta]);
  const { rows: todas, total, cargando, error, recargar } = useRegistrosBackoffice("sin_limite", empresa, filtrosServidor);
  // Cambios guardados desde la tabla (edición en línea). Se aplican encima de
  // lo que trae el servidor hasta la próxima recarga.
  const [cambios, setCambios] = useState({});
  const [alerta, setAlerta] = useState(null);
  const token = localStorage.getItem("token");
  useEffect(() => { setCambios({}); }, [todas]);

  const todasConCambios = useMemo(
    () => (todas || []).map((row) => (cambios[row.id] ? { ...row, ...cambios[row.id] } : row)),
    [todas, cambios]
  );

  const guardarCelda = useCallback(async (id, campo, valor) => {
    try {
      setAlerta(null);
      const valorEnviar = campo === "estatus_regularizacion" && valor === "SIN REVISAR"
        ? ""
        : normalizarValorFechaHoraGuardar(campo, valor);
      const res = await fetch(`${API}/api/backoffice/${id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ [campo]: valorEnviar }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) {
        throw new Error(json.error || `No se pudo guardar ${FIELD_LABELS[campo] || campo}`);
      }
      setCambios((prev) => ({ ...prev, [id]: { ...(prev[id] || {}), ...(json.data || { [campo]: valorEnviar }) } }));
      setAlerta(resultadoBienvenida(json, `${ETIQUETAS_TABLA_REGULARIZACION[campo] || FIELD_LABELS[campo] || campo} actualizado correctamente`));
      return true;
    } catch (error) {
      setAlerta({ type: "error", msg: error.message || "No se pudo guardar el cambio" });
      return false;
    }
  }, [token]);

  const consultar = () => setFiltrosAplicados({ busqueda, fechaDesde, fechaHasta });
  const limpiarFiltros = () => {
    setBusqueda("");
    setFechaDesde("");
    setFechaHasta("");
    setFiltrosAplicados({ busqueda: "", fechaDesde: "", fechaHasta: "" });
  };

  const rowsConFiltros = useMemo(() => {
    return filtrarRegistrosBackoffice(todasConCambios, filtrosAplicados.busqueda).filter((row) => {
      const fecha = fechaCalendarioEC(row.fecha_registro_sistema);
      if (filtrosAplicados.fechaDesde && (!fecha || fecha < filtrosAplicados.fechaDesde)) return false;
      if (filtrosAplicados.fechaHasta && (!fecha || fecha > filtrosAplicados.fechaHasta)) return false;
      return true;
    });
  }, [todasConCambios, filtrosAplicados]);

  const conteos = useMemo(() => {
    const resultado = Object.fromEntries(BLOQUES_VALIDACION.map((bloque) => [bloque.id, 0]));
    rowsConFiltros.forEach((row) => { resultado[bloqueDeRegistro(row)] += 1; });
    return resultado;
  }, [rowsConFiltros]);

  const rowsFiltradas = useMemo(() => rowsConFiltros
    .filter((row) => estadoActivo === "TODOS" || bloqueDeRegistro(row) === estadoActivo)
    .sort((a, b) => String(b.fecha_registro_sistema || "").localeCompare(String(a.fecha_registro_sistema || ""))),
    [rowsConFiltros, estadoActivo]);

  const estadoSeleccionado = estadoActivo === "TODOS"
    ? "TODOS"
    : BLOQUES_VALIDACION.find((bloque) => bloque.id === estadoActivo)?.titulo || estadoActivo;

  // Encabezados para la tabla compartida con Registros: botón Ver + check
  // de selección a la izquierda, luego las columnas del submódulo.
  const headersTabla = useMemo(() => [
    { key: "__ver__", label: "" },
    { key: "__seleccion__", label: "SELECCIÓN" },
    ...COLUMNAS_VALIDACION_REGULARIZACION.map((key) => ({
      key,
      label: ETIQUETAS_TABLA_REGULARIZACION[key] || FIELD_LABELS[key] || key.replace(/_/g, " ").toUpperCase(),
    })),
  ], []);

  // TablaRegistros normaliza únicamente la página visible; evita procesar
  // decenas de miles de filas por cada edición de otro usuario.
  const rowsTabla = rowsFiltradas;

  // Resaltado amarillo de gestiones especiales en «Por regularizar».
  const fondoFila = useCallback((row) => (
    estadoActivo === "POR_REGULARIZAR" &&
    ["ANALFABETO", "DESCUENTO CONADIS", "DESCUENTO 3RA EDAD", "PLAN NACP"].includes(normalizarEstado(row.gestion_atc))
      ? "#fef9c3"
      : null
  ), [estadoActivo]);

  const verDetalle = useCallback((id) => setDetalleId(id), []);

  return (
    <div className="bo-page" style={{ padding: 18, background: "#f3f4f6", minHeight: "100vh", color: "#0f172a" }}>
      <div style={{ background: "#fff", borderRadius: 16, boxShadow: "0 12px 40px rgba(15,23,42,.08)", overflow: "hidden" }}>
        <div style={{ padding: "18px 18px 86px", position: "relative", borderBottom: "1px solid #e5e7eb", background: "linear-gradient(135deg,#f8fafc,#eef2ff)" }}>
          <button onClick={onVolver} style={{ display: "inline-flex", alignItems: "center", gap: 6, marginBottom: 10, background: "#fff", border: "1px solid #dbe4f0", borderRadius: 999, padding: "6px 14px", fontSize: 12, fontWeight: 800, color: "#4f46e5", cursor: "pointer" }}>
            ← Volver a Backoffice
          </button>
          <div style={{ fontSize: 11, fontWeight: 800, letterSpacing: ".18em", color: "#4f46e5", textTransform: "uppercase" }}>
            Backoffice · Validación / Regularización
          </div>

          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, marginTop: 8 }}>
            <div>
              <h2 style={{ margin: 0, fontSize: 26, fontWeight: 900, color: "#111827" }}>Validación / Regularización</h2>
              <p style={{ margin: "7px 0 0", color: "#64748b", fontSize: 12.5 }}>
                Selecciona una tarjeta para consultar los registros de ese estado.
              </p>
            </div>
            <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
              {onCambiarEmpresa && <FiltroEmpresa valor={empresa} onCambiar={onCambiarEmpresa} />}
              <button onClick={recargar} style={{ padding: "9px 14px", borderRadius: 10, border: "1px solid #c7d2fe", background: "#eef2ff", color: "#3730a3", fontWeight: 700, cursor: "pointer" }}>
                Refrescar
              </button>
            </div>
          </div>

          <div style={{ position: "absolute", left: 18, bottom: 18, display: "flex", gap: 10, alignItems: "flex-end", flexWrap: "wrap" }}>
            <input value={busqueda} onChange={(e) => setBusqueda(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") consultar(); }} placeholder="Buscar cliente, CI, asesor…" style={{ padding: "9px 12px", borderRadius: 10, border: "1px solid #dbe4f0", fontSize: 12, minWidth: 240 }} />
            <CampoRangoFecha label="Fecha de registro" desde={fechaDesde} hasta={fechaHasta} onDesde={setFechaDesde} onHasta={setFechaHasta} />
            <button type="button" onClick={consultar} disabled={cargando} style={{ padding: "9px 14px", borderRadius: 10, border: "1px solid #4f46e5", background: "#4f46e5", color: "#fff", fontWeight: 800, cursor: cargando ? "wait" : "pointer" }}>🔍 Consultar</button>
            <button type="button" onClick={limpiarFiltros} style={{ padding: "9px 12px", borderRadius: 10, border: "1px solid #e5e7eb", background: "#fff", color: "#475569", fontWeight: 700, fontSize: 12, cursor: "pointer" }}>Limpiar filtros</button>
          </div>
        </div>

        {error && <div style={{ margin: "14px 18px 0", padding: "10px 14px", borderRadius: 10, background: "#fef2f2", border: "1px solid #fecaca", fontSize: 12.5, fontWeight: 700, color: "#b91c1c" }}>{error}</div>}
        {total > (todas || []).length && (todas || []).length > 0 && (
          <div style={{ margin: "14px 18px 0", padding: "10px 14px", borderRadius: 10, background: "#fffbeb", border: "1px solid #fde68a", fontSize: 12, color: "#92400e", fontWeight: 700 }}>
            Mostrando {(todas || []).length} de {total} registros por el límite actual de carga.
          </div>
        )}

        <div style={{ padding: 18, display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(205px, 1fr))", gap: 12 }}>
          {[{ id: "TODOS", titulo: "Todos" }, ...BLOQUES_VALIDACION].map((bloque) => {
            const activo = estadoActivo === bloque.id;
            const cantidad = bloque.id === "TODOS" ? rowsConFiltros.length : conteos[bloque.id] || 0;
            return (
              <button key={bloque.id} type="button" onClick={() => setEstadoActivo(bloque.id)} style={{ width: "100%", minHeight: 54, padding: "10px 12px", borderRadius: 12, border: `1.5px solid ${activo ? "#4f46e5" : "#e5e7eb"}`, background: activo ? "#eef2ff" : "#fff", cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, boxShadow: activo ? "0 5px 16px rgba(79,70,229,.12)" : "none" }}>
                <span style={{ fontSize: 11.5, fontWeight: 900, color: "#334155", textAlign: "left", textTransform: "uppercase" }}>{bloque.titulo}</span>
                <span style={{ minWidth: 34, padding: "4px 9px", borderRadius: 10, background: "#eef2ff", color: "#4f46e5", fontSize: 13, fontWeight: 900, textAlign: "center" }}>{cantidad}</span>
              </button>
            );
          })}
        </div>

        <div style={{ padding: "0 18px 18px" }}>
          <div style={{ display: "flex", alignItems: "flex-end", gap: 10, marginBottom: 14 }}>
            <div style={{ marginRight: "auto" }}>
              <div style={{ fontSize: 10, fontWeight: 800, color: "#94a3b8", textTransform: "uppercase", letterSpacing: ".08em" }}>Estado seleccionado</div>
              <h3 style={{ margin: "4px 0 0", fontSize: 18, color: "#4338ca", textTransform: "uppercase" }}>{estadoSeleccionado} · {rowsFiltradas.length}</h3>
            </div>
            <BotonDescargaExcel onClick={() => exportarAExcel(rowsFiltradas, `Reporte_Regularizacion_${empresa || "Todos"}`, COLUMNAS_EXPORTACION_REGULARIZACION, ETIQUETAS_EXPORTACION_REGULARIZACION)} color="#4f46e5" fondo="#eef2ff" borde="#c7d2fe" />
            <button
              type="button"
              onClick={() => exportarReporteFechaRegularizacion(rowsConFiltros, `Reporte_Fecha_Regularizacion_${empresa || "Todos"}`)}
              title="Conteo por fecha de regularización ATC y pendientes por auditar por día de creación"
              style={{ display: "inline-flex", alignItems: "center", gap: 6, padding: "9px 14px", borderRadius: 10, border: "1px solid #fcd34d", background: "#fffbeb", color: "#b45309", fontWeight: 700, fontSize: 12.5, cursor: "pointer", whiteSpace: "nowrap" }}
            >
              <span>📊</span>
              Reporte Fecha Regularización
            </button>
          </div>

          {alerta && (
            <div style={{ marginBottom: 10, padding: "10px 12px", borderRadius: 8, background: alerta.type === "success" ? "#ecfdf5" : "#fef2f2", color: alerta.type === "success" ? "#066b4f" : "#b91c1c", border: `1px solid ${alerta.type === "success" ? "#bbf7d0" : "#fecaca"}`, fontSize: 12, fontWeight: 700 }}>
              {alerta.msg}
            </div>
          )}

          <div style={{ border: "1px solid #e5e7eb", borderRadius: 14, overflow: "hidden", background: "#fff" }}>
            {!cargando && rowsTabla.length === 0 ? (
              <div style={{ padding: 30, textAlign: "center", color: "#94a3b8", fontSize: 12 }}>Sin registros para {estadoSeleccionado}.</div>
            ) : (
              <TablaRegistros
                loading={cargando}
                rows={rowsTabla}
                headers={headersTabla}
                onGuardarCelda={guardarCelda}
                onVerDetalle={verDetalle}
                puedeEditar
                fondoFila={fondoFila}
              />
            )}
          </div>
        </div>
      </div>

      {detalleId && <PanelRegistros soloDetalle puedeEditar modoDetalle="auditoria" idInicial={detalleId} etiquetaContexto="Detalle de Validación / Regularización" onVolver={() => setDetalleId(null)} />}
    </div>
  );
}

/**
 * Registros = explorador de fechas + tabla completa.
 * La tabla no filtra en el navegador: recibe el día elegido y deja que el
 * backend haga el filtro con fechaDesde/fechaHasta, que ya existía.
 */
function ModuloRegistros({ onVolver, idInicial, nav, navegar, empresa, onCambiarEmpresa, onAbrirRegistro }) {
  const { rows, cargando, error, recargar } = useRegistrosBackoffice("sin_limite", empresa);

  if (!idInicial && !nav.dia && !nav.todos) {
    return (
      <ExploradorFechas
        rows={rows} cargando={cargando} error={error}
        tituloModulo="Registros"
        migaModulo="Backoffice · Registros"
        color="#0284c7" fondo="#e0f2fe" borde="#bae6fd"
        nav={nav} navegar={navegar} onVolver={onVolver} onRecargar={recargar}
        empresa={empresa} onCambiarEmpresa={onCambiarEmpresa}
        onAbrirRegistro={onAbrirRegistro}
      />
    );
  }

  return (
    <PanelRegistros
      puedeEditar
      onVolver={onVolver}
      idInicial={idInicial}
      fechaFija={nav.dia || undefined}
      sinFiltroFechaInicial={nav.todos}
      etiquetaContexto={nav.dia ? etiquetaDia(nav.dia) : "Todos los registros"}
      empresa={empresa}
      onCambiarEmpresa={onCambiarEmpresa}
    />
  );
}

function ReporteGestionAtc({ onVolver, empresa, onCambiarEmpresa }) {
  const hoy = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Guayaquil", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
  const usuarioSesion = useMemo(() => {
    try { return JSON.parse(localStorage.getItem("userProfile") || "{}"); }
    catch { return {}; }
  }, []);
  const puedeElegirUsuario = String(usuarioSesion.perfil || "").trim().toUpperCase() === "ADMINISTRADOR"
    || String(usuarioSesion.usuario || "").trim().toLowerCase() === "arengel";
  const usuarioInicial = puedeElegirUsuario ? "" : String(usuarioSesion.id || usuarioSesion.usuario || "");
  const [filtros, setFiltros] = useState({ desde: `${hoy.slice(0, 7)}-01`, hasta: hoy, usuario: usuarioInicial, campo: "" });
  const [data, setData] = useState({ detalle: [], resumenDiario: [], resumenEstatus: [], usuarios: [], campos: [] });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const cargar = useCallback(async () => {
    setLoading(true); setError("");
    try {
      const query = new URLSearchParams({ ...filtros, empresa: empresa || "TODOS" });
      const token = localStorage.getItem("token");
      const respuesta = await fetch(`${API}/api/backoffice/reporte-gestion?${query}`, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
      const json = await respuesta.json().catch(() => ({}));
      if (!respuesta.ok || !json.success) throw new Error(json.error || "No se pudo cargar el reporte");
      const siguiente = json.data || { detalle: [], resumenDiario: [], resumenEstatus: [], usuarios: [], campos: [] };
      setData(siguiente);
      if (!puedeElegirUsuario) {
        const propio = (siguiente.usuarios || []).find(u =>
          String(u.id) === String(usuarioSesion.id)
          || String(u.login || "").trim().toLowerCase() === String(usuarioSesion.usuario || "").trim().toLowerCase()
        );
        if (propio && String(filtros.usuario) !== String(propio.id)) {
          setFiltros(actual => ({ ...actual, usuario: String(propio.id) }));
        }
      }
    } catch (e) { setError(e.message || "No se pudo cargar el reporte"); }
    finally { setLoading(false); }
  }, [filtros, empresa, puedeElegirUsuario, usuarioSesion.id, usuarioSesion.usuario]);

  useEffect(() => { cargar(); }, [cargar]);

  const exportarExcel = () => {
    const libro = XLSX.utils.book_new();
    const diario = data.resumenDiario.map(f => ({ FECHA: f.fecha, USUARIO: f.nombre_usuario, LOGIN: f.usuario, EMPRESA: f.empresa, "TOTAL CAMBIOS": f.cantidad }));
    const estatus = data.resumenEstatus.map(f => ({ USUARIO: f.nombre_usuario, LOGIN: f.usuario, EMPRESA: f.empresa, CAMPO: FIELD_LABELS[f.campo] || f.campo, ESTATUS: f.estatus, CANTIDAD: f.cantidad }));
    const detalle = data.detalle.map(f => ({ "FECHA Y HORA": f.fecha_hora, USUARIO: f.nombre_usuario, LOGIN: f.usuario, "EMPRESA USUARIO": f.empresa_usuario, EMPRESA: f.empresa, "ID REGISTRO": f.registro_id, "ID BITRIX": f.id_bitrix, CLIENTE: f.cliente, IDENTIFICACIÓN: f.identificacion, "LOGIN NETLIFE": f.login_netlife, CAMPO: FIELD_LABELS[f.campo] || f.campo, ANTERIOR: f.anterior, NUEVO: f.nuevo, ACCIÓN: f.accion }));
    XLSX.utils.book_append_sheet(libro, XLSX.utils.json_to_sheet(diario), "Resumen diario");
    XLSX.utils.book_append_sheet(libro, XLSX.utils.json_to_sheet(estatus), "Resumen por estatus");
    XLSX.utils.book_append_sheet(libro, XLSX.utils.json_to_sheet(detalle), "Detalle de cambios");
    XLSX.writeFile(libro, `Reporte_Gestion_ATC_${filtros.desde}_${filtros.hasta}.xlsx`);
  };

  const inputStyle = { border: "1px solid #cbd5e1", borderRadius: 10, padding: "9px 11px", fontSize: 12, color: "#334155", background: "#fff" };
  return (
    <div style={{ padding: 18, minHeight: "100vh", background: "#f3f4f6", color: "#0f172a" }}>
      <div style={{ maxWidth: 1500, margin: "0 auto" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap", marginBottom: 16 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
            <button type="button" onClick={onVolver} style={{ border: "1px solid #cbd5e1", background: "#fff", borderRadius: 10, padding: "9px 13px", cursor: "pointer", fontWeight: 800 }}>← Volver</button>
            <div><h2 style={{ margin: 0, fontSize: 23, fontWeight: 900 }}>Reporte de gestión ATC</h2><p style={{ margin: "4px 0 0", color: "#64748b", fontSize: 12 }}>Historial real de cambios realizados por cada usuario.</p></div>
          </div>
          <button type="button" onClick={exportarExcel} disabled={!data.detalle.length || loading} style={{ border: 0, borderRadius: 10, padding: "10px 16px", color: "#fff", background: "#16a34a", fontWeight: 900, cursor: data.detalle.length ? "pointer" : "not-allowed", opacity: data.detalle.length ? 1 : .5 }}>↓ EXCEL</button>
        </div>

        <div style={{ background: "#fff", border: "1px solid #e2e8f0", borderRadius: 16, padding: 16, marginBottom: 16, display: "flex", gap: 12, flexWrap: "wrap", alignItems: "end" }}>
          <label style={{ display: "grid", gap: 5, fontSize: 10, fontWeight: 900 }}>EMPRESA<select value={empresa} onChange={e => onCambiarEmpresa(e.target.value)} style={inputStyle}><option value="TODOS">TODAS</option><option value="NOVONET">NOVONET</option><option value="VELSA">VELSA</option><option value="SEMILLERO">SEMILLERO</option></select></label>
          <label style={{ display: "grid", gap: 5, fontSize: 10, fontWeight: 900 }}>DESDE<input type="date" value={filtros.desde} max={filtros.hasta} onChange={e => setFiltros(f => ({ ...f, desde: e.target.value }))} style={inputStyle} /></label>
          <label style={{ display: "grid", gap: 5, fontSize: 10, fontWeight: 900 }}>HASTA<input type="date" value={filtros.hasta} min={filtros.desde} onChange={e => setFiltros(f => ({ ...f, hasta: e.target.value }))} style={inputStyle} /></label>
          <label style={{ display: "grid", gap: 5, fontSize: 10, fontWeight: 900, minWidth: 250 }}>USUARIO<select value={filtros.usuario} disabled={!puedeElegirUsuario} onChange={e => setFiltros(f => ({ ...f, usuario: e.target.value }))} style={{ ...inputStyle, cursor: puedeElegirUsuario ? "pointer" : "not-allowed", background: puedeElegirUsuario ? "#fff" : "#f1f5f9", opacity: puedeElegirUsuario ? 1 : .85 }}>{puedeElegirUsuario && <option value="">TODOS</option>}{data.usuarios.map(u => <option key={u.id} value={u.id}>{u.nombre}{u.login ? ` (@${u.login})` : ""}</option>)}</select></label>
          <label style={{ display: "grid", gap: 5, fontSize: 10, fontWeight: 900, minWidth: 220 }}>CAMPO<select value={filtros.campo} onChange={e => setFiltros(f => ({ ...f, campo: e.target.value }))} style={inputStyle}><option value="">TODOS LOS CAMBIOS</option>{data.campos.map(c => <option key={c} value={c}>{FIELD_LABELS[c] || c.replaceAll("_", " ").toUpperCase()}</option>)}</select></label>
        </div>
        {error && <div style={{ padding: 12, borderRadius: 10, background: "#fef2f2", border: "1px solid #fecaca", color: "#b91c1c", marginBottom: 14 }}>{error}</div>}

        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(220px,1fr))", gap: 12, marginBottom: 16 }}>
          {[['Eventos de cambio', data.detalle.length, '#2563eb'], ['Días con gestión', new Set(data.resumenDiario.map(f => f.fecha)).size, '#7c3aed'], ['Usuarios', new Set(data.detalle.map(f => f.usuario_id || f.usuario)).size, '#0891b2'], ['Cambios de estatus', data.resumenEstatus.reduce((s, f) => s + Number(f.cantidad || 0), 0), '#059669']].map(([label, valor, color]) => <div key={label} style={{ background: "#fff", border: "1px solid #e2e8f0", borderRadius: 14, padding: 16 }}><div style={{ color: "#64748b", fontSize: 10, fontWeight: 900 }}>{label.toUpperCase()}</div><div style={{ marginTop: 7, color, fontSize: 26, fontWeight: 900 }}>{loading ? "…" : valor}</div></div>)}
        </div>

        <div style={{ background: "#fff", border: "1px solid #e2e8f0", borderRadius: 16, overflow: "hidden" }}>
          <div style={{ padding: "15px 18px", borderBottom: "1px solid #e2e8f0", fontWeight: 900 }}>Detalle de cambios · {data.detalle.length}{data.detalle.length > 1000 ? " (se muestran los 1.000 más recientes; el Excel incluye todos)" : ""}</div>
          <div style={{ overflow: "auto", maxHeight: "calc(100vh - 390px)" }}><table style={{ width: "100%", minWidth: 1250, borderCollapse: "collapse", fontSize: 11 }}><thead style={{ position: "sticky", top: 0, background: "#f8fafc", zIndex: 1 }}><tr>{["Fecha y hora", "Usuario", "Empresa", "ID Bitrix", "Cliente", "Campo", "Anterior", "Nuevo", "Acción"].map(h => <th key={h} style={{ padding: 11, textAlign: "left", borderBottom: "1px solid #cbd5e1", color: "#475569" }}>{h}</th>)}</tr></thead><tbody>
            {data.detalle.slice(0, 1000).map((f, i) => <tr key={`${f.registro_id}-${f.fecha_hora}-${f.campo}-${i}`}><td style={{ padding: 10, borderBottom: "1px solid #f1f5f9", whiteSpace: "nowrap" }}>{f.fecha_hora ? new Date(f.fecha_hora).toLocaleString("es-EC", { timeZone: "America/Guayaquil" }) : "—"}</td><td style={{ padding: 10, borderBottom: "1px solid #f1f5f9" }}><b>{f.nombre_usuario}</b><br/><span style={{ color: "#64748b" }}>{f.usuario ? `@${f.usuario}` : ""}</span></td><td style={{ padding: 10, borderBottom: "1px solid #f1f5f9" }}>{f.empresa}</td><td style={{ padding: 10, borderBottom: "1px solid #f1f5f9" }}>{f.id_bitrix || "—"}</td><td style={{ padding: 10, borderBottom: "1px solid #f1f5f9" }}>{f.cliente || "—"}</td><td style={{ padding: 10, borderBottom: "1px solid #f1f5f9", fontWeight: 800 }}>{FIELD_LABELS[f.campo] || f.campo}</td><td style={{ padding: 10, borderBottom: "1px solid #f1f5f9", color: "#991b1b" }}>{String(f.anterior ?? "") || "—"}</td><td style={{ padding: 10, borderBottom: "1px solid #f1f5f9", color: "#047857", fontWeight: 800 }}>{String(f.nuevo ?? "") || "—"}</td><td style={{ padding: 10, borderBottom: "1px solid #f1f5f9" }}>{f.accion}</td></tr>)}
            {!loading && !data.detalle.length && <tr><td colSpan={9} style={{ padding: 35, textAlign: "center", color: "#94a3b8" }}>No existen cambios para los filtros seleccionados.</td></tr>}
          </tbody></table></div>
        </div>
      </div>
    </div>
  );
}

export default function VistaBackoffice() {
  const [params, setParams] = useSearchParams();
  const idActivo = params.get("m");
  const sub = SUBMODULOS.find((s) => s.id === idActivo);

  // Filtro de empresa: vive en un state simple (no en la URL) para no tener
  // que arrastrarlo en cada setParams de la navegación por fechas. Se
  // mantiene mientras la persona navega entre submódulos porque
  // VistaBackoffice nunca se desmonta; se resetea a "Todos" al recargar la página.
  const [empresa, setEmpresa] = useState("TODOS");

  const nav = {
    anio: params.get("a"),
    mes: params.get("me"),
    dia: params.get("d"),
    todos: params.get("todos") === "1",
  };

  const navegar = useMemo(() => ({
    aAnios: () => setParams({ m: idActivo }),
    aMeses: (a) => setParams({ m: idActivo, a }),
    aDias: (a, me) => setParams({ m: idActivo, a, me }),
    aDia: (a, me, d) => setParams({ m: idActivo, a, me, d }),
    aTodos: () => setParams({ m: idActivo, todos: "1" }),
  }), [idActivo, setParams]);

  const abrir = useCallback((id) => setParams({ m: id }), [setParams]);
  const volver = useCallback(() => setParams({}), [setParams]);
  const abrirRegistro = useCallback((id) => setParams({ m: "registros", id: String(id) }), [setParams]);

  if (!sub) return <HubBackoffice onAbrir={abrir} empresa={empresa} onCambiarEmpresa={setEmpresa} />;

  if (sub.id === "registros") {
    return (
      <ModuloRegistros
        onVolver={volver} idInicial={params.get("id")} nav={nav} navegar={navegar}
        empresa={empresa} onCambiarEmpresa={setEmpresa}
        onAbrirRegistro={abrirRegistro}
      />
    );
  }

  if (sub.id === "validacion-estado") {
    return (
      <TableroValidacionEstado
        onVolver={volver}
        empresa={empresa}
        onCambiarEmpresa={setEmpresa}
      />
    );
  }

  if (sub.id === "validacion") {
    return <TablaValidacionRegularizacion onVolver={volver} empresa={empresa} onCambiarEmpresa={setEmpresa} />;
  }

  if (sub.id === "respuestas-regularizacion") {
    return (
      <TableroRegularizaciones
        onVolver={volver} empresa={empresa}
        filtroEmpresa={<FiltroEmpresa valor={empresa} onCambiar={setEmpresa} />}
      />
    );
  }

  if (sub.id === "welcome") {
    return <TableroWelcome onVolver={volver} empresa={empresa} onCambiarEmpresa={setEmpresa} />;
  }

  if (sub.id === "agendamientos") {
    return (
      <TableroAgendamientos
        onVolver={volver} nav={nav} navegar={navegar}
        empresa={empresa} onCambiarEmpresa={setEmpresa}
      />
    );
  }

  if (sub.id === "preservicios") {
    return (
      <TableroPreservicios
        onVolver={volver}
        empresa={empresa} onCambiarEmpresa={setEmpresa}
      />
    );
  }

  if (sub.id === "informe-netlife") {
    return <ModuloInformeNetlife onVolver={volver} />;
  }

  if (sub.id === "reporte-gestion") {
    return <ReporteGestionAtc onVolver={volver} empresa={empresa} onCambiarEmpresa={setEmpresa} />;
  }

  return <EnConstruccion sub={sub} onVolver={volver} />;
}
