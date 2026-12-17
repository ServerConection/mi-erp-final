// src/pages/NuevaVenta.jsx
// Formulario de ingreso de venta — vista ASESOR
// Estilo: lista vertical tipo formulario · Branding Netlife naranja

import { useState, useEffect, useRef, useMemo } from "react";
import { useNavigate } from "react-router-dom";
import FotoCartel from "../components/FotoCartel";
import {
  PROVINCIAS_ECUADOR, CANTONES_POR_PROVINCIA, ALIAS_CANTON,
  normalizarTexto, buscarProvincia, buscarCanton,
} from "../data/ubicacionesEcuador";

const API = import.meta.env.VITE_API_URL;

// ─── Catálogos exactos del proceso comercial ─────────────────────────────────
const DISTRIBUIDORES = ["NOVONET", "VELSA", "SEMILLERO"];
const TIPOS_CLI = ["NATURAL", "JURÍDICO"];
const TIPOS_DOC = ["CÉDULA DE IDENTIDAD", "NÚMERO DE PASAPORTE", "RUC PERSONAL", "RUC EMPRESA"];
const GENEROS = ["HOMBRE", "MUJER"];
const ESTADOS_CIV = ["SOLTERO/A", "CASADO/A", "DIVORCIADO/A", "VIUDO/A", "UNIÓN LIBRE"];
const TIPO_INMUEBLE = ["CASA NO REQUIERE LIBERAR", "EDIFICIO", "CONJUNTO", "PARA LIBERAR EDIFICIO", "PARA LIBERAR CONJUNTO", "HAY QUE ATAR CAJA"];
// Ya no se vende con motivo "discapacidad" — única opción afirmativa es 3ra edad (>=65 años)
const DESCUENTO_3ERA = ["NO", "SÍ — POR 3RA EDAD"];
const TIPO_VIV = ["ARRENDADA", "PROPIA", "DE UN FAMILIAR"];
const FORMAS_PAGO = ["EFECTIVO", "TARJETA DE CRÉDITO", "CUENTA CORRIENTE", "CUENTA AHORROS"];
const FIRMA_BIOMETRICA = ["FIRMO BIOMETRICO", "FALTA BIOMETRICO"];
// Tipos de plan = pestañas del Excel de precios + venta de solo servicio adicional
const SOLO_ADICIONAL = "SOLO SERVICIO ADICIONAL";
const TIPOS_PLAN = ["HOME", "TERCERA EDAD", "GAMER", "PRO", "PYME", SOLO_ADICIONAL];
// Formas de pago que activan cada promoción del catálogo (EFECTIVO no tiene promo)
const PAGO_TC = "TARJETA DE CRÉDITO";
const PAGOS_CTA = ["CUENTA CORRIENTE", "CUENTA AHORROS"];
const ORIGENES_FALLBACK = [
  "BASE 593-995211968", "API 484", "BASE 593-979083368", "BASE 593-992827793",
  "FORMULARIO LANDING 3", "LLAMADA LANDING 3", "WHATSAPP - ECUANET REGISTRO",
  "BASE 593-962881280", "POR RECOMENDACIÓN", "REFERIDO PERSONAL",
  "BASE 593-958993371", "BASE 593-999803743", "BASE 593-995967355",
  "WHATSAPP 593958993371", "BASE 593-987133635", "FORMULARIO LANDING 4",
  "BASE API 593963463480", "LLAMADA LANDING 4", "LLAMADA REMARKETING",
];
const BANCOS = [
  "BANCO PICHINCHA", "BANCO GUAYAQUIL", "BANCO PACÍFICO", "BANCO DE LOJA",
  "BANCO INTERNACIONAL", "BANCO DEL AUSTRO", "BANCO BOLIVARIANO", "BANCO PRODUBANCO",
  "BANCO BOLÍVAR", "BANCO RUMINAHUI", "BANCO MI PUEBLO", "BANCO DE CREDITO",
  "PRODUCE", "PROTO BANCO INTERNACIONAL", "BANCO AMÉRICA", "COOP. ANDALUCÍA",
  "COOP. JEP", "COOP. CREATIVA", "COOP. CHONE", "COOP. 9 DE OCTUBRE",
  "COOP. SAN FRANCISCO", "COOP. TULCÁN", "COOP. MANABÍ", "COOP. SOLIDARIA",
  "COOP. DE AHORRO Y CRÉDITO ANDALUCÍA", "COOP. DE AHORRO Y CRÉDITO JEP",
  "COOP. CPN - POLICÍA NACIONAL"
];
const TIPOS_TARJETA_CREDITO = [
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
const TIPOS_CUENTA_BANCARIA = [
  "CUENTA CORRIENTE", "CUENTA AHORROS",
  "CORRIENTE", "AHORRO",
];
// Provincias y ciudades (cantones) viven en src/data/ubicacionesEcuador.js
const CICLO_FACTURACION_NUEVOS = "CICLO (I) DEL 1 AL 30 - 31 DE CADA MES";
const COSTO_INSTALACION_BASE = "145.00";
const CICLOS_FACT = [
  CICLO_FACTURACION_NUEVOS,
  "CICLO (II) DEL 8 AL 7 DE CADA MES",
  "CICLO (III) DEL 15 AL 14 DE CADA MES",
];
const BENEFICIOS_LEY = ["SI", "NO"];

// Supervisores por distribuidor (filtra el dropdown según Distribuidor seleccionado)
const SUPERVISORES = {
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

// Edad mínima para aplicar descuento de 3ra edad
const EDAD_MINIMA_3RA_EDAD = 65;
const LIDER_COMERCIAL_POR_DISTRIBUIDOR = {
  NOVONET: "DANIELA",
  VELSA: "ANGÉLICA",
};
function calcularEdad(fechaISO) {
  if (!fechaISO) return null;
  const nac = new Date(fechaISO);
  if (Number.isNaN(nac.getTime())) return null;
  const hoy = new Date();
  let edad = hoy.getFullYear() - nac.getFullYear();
  const noHaCumplido = (hoy.getMonth() < nac.getMonth()) ||
    (hoy.getMonth() === nac.getMonth() && hoy.getDate() < nac.getDate());
  if (noHaCumplido) edad--;
  return edad;
}

// ─── Estado inicial ──────────────────────────────────────────────────────────
const INIT = {
  usuario: "", codigo_asesor: "", id_bitrix: "", distribuidor_autorizado: "",
  supervisor: "",
  tipo_cliente: "", tipo_documento: "", numero_identificacion: "",
  apellidos_cliente: "", nombres_cliente: "",
  genero_cliente: "", estado_civil: "", fecha_nacimiento: "",
  tipo_inmueble: "", aplica_descuento_3ra_edad: "", regimen_vivienda: "",
  calle_principal: "", calle_secundaria: "",
  provincia: "", ciudad: "", parroquia_barrio: "",
  manzana_villa: "", referencia_ubicacion: "", coordenadas_gps: "",
  telf_celular_pin: "", telf_instalacion: "", email_cliente: "", tipo_cuenta: "",
  nombre_cliente_completo: "",
  representante_legal: "",
  forma_pago: "",
  tipo_plan: "", plan_contratado_final: "",
  servicios_digitales: "", servicio_adicional: "",
  origen_venta: "",
  clausulas: "",
  observacion_venta: "",
  // ── Datos para el resumen de venta auto-generado ──
  precio_regular_sin_imp: "", precio_regular: "", precio_promocion: "", meses_promocion: "", porcentaje_descuento: "",
  banco: "", ciclo_facturacion: "", costo_instalacion: "", descuento_instalacion: "",
  sector_beneficiado: "NO", detalle_beneficio_sector: "",
  beneficios_adicionales: "", beneficios_de_ley: "NO", plazo_contrato_meses: "36",
  resumen_venta: "",
  // ── Documentos ──
  foto_cedula_frontal: "", foto_cedula_trasera: "", foto_carnet: "", foto_cartel: "", archivo_resumen: "", archivo_planilla: "",
  archivo_nombramiento: "", archivo_registro_mercantil: "", archivo_ruc: "",
};

const PROMOCIONES_ANCHO_BANDA = {
  HOME: {
    150: 600,
    200: 900,
    400: 900,
    750: 1200,
    850: 1300,
  },
  PRO: {
    250: 600,
    550: 900,
    575: 1200,
    800: 1300,
    900: 1500,
    950: 1500,
    1010: 1500,
    1100: 1500,
    1250: 1500,
    1350: 1500,
  },
};

function obtenerPromocionAnchoBanda(form) {
  const tipoPlan = String(form.tipo_plan || "").trim().toUpperCase();
  const promocionesTipo = PROMOCIONES_ANCHO_BANDA[tipoPlan];
  if (!promocionesTipo) return "—";

  const velocidadesPlan = String(form.plan_contratado_final || "")
    .match(/\d+(?:[.,]\d+)?/g)
    ?.map((valor) => Number(valor.replace(",", "."))) || [];
  const velocidadBase = velocidadesPlan.find((velocidad) => promocionesTipo[velocidad]);
  const velocidadPromocional = promocionesTipo[velocidadBase];

  return velocidadPromocional ? `${velocidadPromocional}Mbps x 18 meses` : "—";
}

// ─── Genera el texto del resumen de venta en el formato exacto acordado ──────
function generarResumenVenta(form, user, opcion = null) {
  const trato = form.genero_cliente === "MUJER" ? "Sra" : "Sr";
  const nombreCliente = (form.nombre_cliente_completo && form.tipo_documento === 'RUC EMPRESA')
    ? form.nombre_cliente_completo.trim()
    : `${form.apellidos_cliente} ${form.nombres_cliente}`.trim() || "—";
  const asesor = user.nombre || user.usuario || form.usuario || "—";
  const plan = [form.tipo_plan, form.plan_contratado_final].filter(Boolean).join(" ") || "—";
  const servicios = (form.servicios_digitales || "")
    .split(/[,;\n]/).map(s => s.trim()).filter(Boolean);
  const adicionales = (form.servicio_adicional || "")
    .split(/[,;\n]/).map(s => s.trim()).filter(Boolean);
  const serviciosResumen = [...servicios, ...adicionales]
    .filter((servicio, index, lista) => lista.indexOf(servicio) === index);
  const serviciosTxt = serviciosResumen.length
    ? serviciosResumen.map(s => `-    ${s}`).join("\n")
    : "-    —";
  const promocionAnchoBanda = obtenerPromocionAnchoBanda(form);
  const leySi = form.beneficios_de_ley === "SI" ? "X" : " ";
  const leyNo = form.beneficios_de_ley === "SI" ? " " : "X";
  const plazo = form.plazo_contrato_meses || "36";

  // Lo que muestra "Incluye" (catálogo) + lo que el asesor escriba a mano
  const incluidos = [
    opcion?.velocidad && `Velocidad: ${opcion.velocidad}`,
    opcion?.equipo && `Equipo: ${opcion.equipo}`,
    opcion?.plan_promocion && `Promo del plan: ${opcion.plan_promocion}`,
  ].filter(Boolean);
  const manuales = (form.beneficios_adicionales || "")
    .split(/\n/).map(s => s.trim()).filter(Boolean);
  const beneficios = [...incluidos, ...manuales];
  const beneficiosTxt = (beneficios.length ? beneficios : ["—"])
    .map(s => `•    ${s}`).join("\n");

  return [
    `👤 Cliente: ${trato} ${nombreCliente}`,
    `💻 Asesor: ${asesor}`,
    `⏳Plan contratado: ${plan}`,
    `✅Servicios Empaquetados incluidos:`,
    serviciosTxt,
    `✅Promoción de ancho de banda: ${promocionAnchoBanda}`,
    `✅Precio regular (sin impuestos): $${form.precio_regular_sin_imp || "—"}`,
    `✅Precio regular (con impuestos): $${form.precio_regular || "—"}`,
    `✅Precio con promoción: $${form.precio_promocion || "—"}${form.meses_promocion ? ` durante ${form.meses_promocion} facturas` : ""}`,
    `✅Promoción aplicada: ${form.porcentaje_descuento ? `${form.porcentaje_descuento}% de descuento` : "—"}${form.meses_promocion ? ` por ${form.meses_promocion} facturas` : ""}`,
    `⏳Método de pago: ${form.forma_pago || "—"}`,
    `⏳Ciclo de facturación: ${form.ciclo_facturacion || "—"}`,
    `⏳Costo de instalación: ${form.costo_instalacion ? `$${form.costo_instalacion} + IVA` : "—"}`,
    `⏳Descuento en instalación: ${form.descuento_instalacion || "—"}`,
    `✅Beneficios adicionales:`,
    beneficiosTxt,
    `•    ✍🏼Beneficios de Ley: SI (    ${leySi}    ) NO (    ${leyNo}    )`,
    `⚠️Importante: En caso de cancelación anticipada, se cobrará el proporcional de todas las promociones recibidas por el tiempo que faltase para los ${plazo} meses de su contrato`,
  ].join("\n");
}

// ─── Colores Netlife ──────────────────────────────────────────────────────────
const O = "#FF6B00";
const OL = "#FF8533";
const OP = "#FFF3E8";
const OB = "#FFCBA0";

// ─── Secciones del formulario ────────────────────────────────────────────────
const SECCIONES = [
  { id: "asesor", label: "Datos del asesor", icon: "🧑‍💼", color: "#FF6B00" },
  { id: "cliente", label: "Datos del cliente", icon: "👤", color: "#FF8533" },
  { id: "direccion", label: "Dirección", icon: "📍", color: "#E85D00" },
  { id: "contacto", label: "Contacto", icon: "📞", color: "#FF6B00" },
  { id: "plan", label: "Plan y pago", icon: "📡", color: "#FF8533" },
  { id: "cierre", label: "Cierre y origen", icon: "✅", color: "#E85D00" },
];

// ─── Estilos ─────────────────────────────────────────────────────────────────
const css = `
  * { box-sizing: border-box; }
  .nv-page {
    min-height: 100vh;
    background: #FFF8F3;
    font-family: 'Inter','Segoe UI',sans-serif;
    color: #1C1C2E;
    padding-bottom: 80px;
  }
  /* Header */
  .nv-header {
    background: linear-gradient(135deg, #1C1C2E 0%, #2D1200 60%, #1C1C2E 100%);
    border-bottom: 3px solid ${O};
    padding: 20px 28px;
    display: flex; align-items: center; gap: 16px; position: sticky; top: 0; z-index: 100;
    box-shadow: 0 4px 20px rgba(0,0,0,.3);
  }
  .nv-logo {
    width: 44px; height: 44px; border-radius: 12px;
    background: ${O}; display: flex; align-items: center; justify-content: center;
    font-size: 22px; flex-shrink: 0; box-shadow: 0 4px 14px rgba(255,107,0,.45);
  }
  .nv-title { font-size: 20px; font-weight: 900; color: #fff; margin: 0; }
  .nv-sub   { font-size: 11px; color: #FFB347; margin-top: 2px; font-weight: 600; letter-spacing:.05em; }
  .nv-badge {
    margin-left: auto; background: rgba(255,107,0,.15); border: 1px solid rgba(255,107,0,.4);
    color: #FFB347; border-radius: 20px; padding: 5px 14px; font-size: 11px; font-weight: 700;
    display: flex; align-items: center; gap: 6px;
  }
  /* Progreso lateral */
  .nv-body { max-width: 760px; margin: 0 auto; padding: 28px 20px 0; }
  /* Sección */
  .nv-section {
    background: #fff; border: 1.5px solid #F0E6DD;
    border-radius: 18px; margin-bottom: 16px; overflow: hidden;
    box-shadow: 0 2px 12px rgba(255,107,0,.06);
    transition: box-shadow .2s;
  }
  .nv-section:focus-within { box-shadow: 0 4px 24px rgba(255,107,0,.14); border-color: ${OB}; }
  .nv-sec-header {
    display: flex; align-items: center; gap: 12px;
    padding: 16px 22px; background: ${OP};
    border-bottom: 1.5px solid ${OB};
  }
  .nv-sec-icon {
    width: 36px; height: 36px; border-radius: 10px;
    background: ${O}; display: flex; align-items: center; justify-content: center;
    font-size: 17px; flex-shrink: 0;
  }
  .nv-sec-label { font-size: 13px; font-weight: 800; color: #7C3A00; text-transform: uppercase; letter-spacing:.1em; }
  .nv-sec-num {
    margin-left: auto; width: 26px; height: 26px; border-radius: 50%;
    background: ${O}; color: #fff; font-size: 11px; font-weight: 900;
    display: flex; align-items: center; justify-content: center;
  }
  /* Filas de campos */
  .nv-rows { padding: 6px 0 10px; }
  .nv-row {
    display: flex; align-items: flex-start; gap: 0;
    padding: 0; border-bottom: 1px solid #FEF0E6;
    transition: background .12s;
  }
  .nv-row:last-child { border-bottom: none; }
  .nv-row:focus-within { background: #FFFAF7; }
  .nv-row-label {
    flex-shrink: 0; width: 220px; min-height: 52px;
    display: flex; align-items: center;
    padding: 14px 16px 14px 22px;
    font-size: 12.5px; font-weight: 700; color: #6B3A1F;
    line-height: 1.3;
  }
  .nv-row-label .req { color: ${O}; margin-left: 3px; }
  .nv-row-input {
    flex: 1; padding: 10px 18px 10px 0;
    display: flex; flex-direction: column; justify-content: center; gap: 4px;
  }
  /* Inputs */
  .nv-input {
    width: 100%; border: 1.5px solid #E8D5C8;
    border-radius: 10px; padding: 10px 14px;
    font-size: 13.5px; font-weight: 500; color: #1C1C2E;
    background: #FDFAF8; outline: none;
    transition: border .15s, box-shadow .15s;
    font-family: inherit;
  }
  .nv-input:focus {
    border-color: ${O}; background: #fff;
    box-shadow: 0 0 0 3px rgba(255,107,0,.13);
  }
  .nv-input::placeholder { color: #C4A898; }
  .nv-select {
    width: 100%; border: 1.5px solid #E8D5C8;
    border-radius: 10px; padding: 10px 36px 10px 14px;
    font-size: 13.5px; font-weight: 500; color: #1C1C2E;
    background: #FDFAF8 url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' fill='none' viewBox='0 0 24 24' stroke='%23C4A898' stroke-width='2.5'%3E%3Cpath stroke-linecap='round' stroke-linejoin='round' d='M19 9l-7 7-7-7'/%3E%3C/svg%3E") no-repeat right 10px center / 18px;
    outline: none; appearance: none; cursor: pointer;
    transition: border .15s, box-shadow .15s;
    font-family: inherit;
  }
  .nv-select:focus {
    border-color: ${O}; background-color: #fff;
    box-shadow: 0 0 0 3px rgba(255,107,0,.13);
  }
  .nv-search { position: relative; }
  .nv-search-btn { text-align: left; }
  .nv-search-btn.vacio { color: #C4A898; }
  .nv-search-btn.invalido { border-color: #FDA29B; background-color: #FEF3F2; }
  .nv-search-list {
    position: absolute; z-index: 30; top: calc(100% + 4px); left: 0; right: 0;
    max-height: 240px; overflow-y: auto; margin: 0; padding: 4px; list-style: none;
    background: #fff; border: 1.5px solid #E8D5C8; border-radius: 10px;
    box-shadow: 0 8px 24px rgba(28,28,46,.12);
  }
  .nv-search-opt {
    padding: 8px 10px; border-radius: 7px; cursor: pointer;
    font-size: 13.5px; font-weight: 500; color: #1C1C2E;
  }
  .nv-search-opt.activa { background: #FFF1E6; }
  .nv-search-opt.sel { font-weight: 700; color: ${O}; }
  .nv-search-hint { color: #B09484; font-weight: 400; font-size: 12px; }
  .nv-search-empty { padding: 8px 10px; font-size: 13px; color: #B09484; }
  .nv-textarea {
    width: 100%; border: 1.5px solid #E8D5C8; border-radius: 10px;
    padding: 10px 14px; font-size: 13.5px; font-weight: 500;
    color: #1C1C2E; background: #FDFAF8; outline: none; resize: vertical;
    min-height: 70px; font-family: inherit;
    transition: border .15s, box-shadow .15s;
  }
  .nv-textarea:focus {
    border-color: ${O}; background: #fff;
    box-shadow: 0 0 0 3px rgba(255,107,0,.13);
  }
  .nv-err { font-size: 11px; color: #DC2626; font-weight: 600; margin-top: 2px; }
  /* Chips de plan */
  .nv-chips { display: flex; flex-wrap: wrap; gap: 8px; }
  .nv-chip {
    padding: 7px 16px; border-radius: 20px; font-size: 12px; font-weight: 700;
    cursor: pointer; border: 1.5px solid #E8D5C8; background: #FDFAF8; color: #8B5E3C;
    transition: all .15s;
  }
  .nv-chip.sel {
    background: ${O}; border-color: ${O}; color: #fff;
    box-shadow: 0 2px 8px rgba(255,107,0,.35);
  }
  /* Botón enviar */
  .nv-submit-wrap {
    background: #fff; border: 1.5px solid #F0E6DD; border-radius: 18px;
    padding: 24px 22px; margin-top: 8px;
    box-shadow: 0 2px 12px rgba(255,107,0,.06);
  }
  .nv-btn-submit {
    width: 100%; padding: 15px; border: none; border-radius: 12px;
    background: linear-gradient(135deg, ${O}, ${OL});
    color: #fff; font-size: 15px; font-weight: 900;
    cursor: pointer; display: flex; align-items: center; justify-content: center; gap: 10px;
    box-shadow: 0 6px 24px rgba(255,107,0,.4);
    transition: opacity .15s, transform .1s;
    font-family: inherit; letter-spacing: .02em;
  }
  .nv-btn-submit:active { transform: scale(.99); }
  .nv-btn-submit:disabled { opacity: .65; cursor: not-allowed; }
  .nv-btn-reset {
    width: 100%; padding: 11px; border: 1.5px solid #E8D5C8; border-radius: 12px;
    background: transparent; color: #8B5E3C; font-size: 13px; font-weight: 700;
    cursor: pointer; margin-top: 10px; font-family: inherit;
    transition: background .15s;
  }
  .nv-btn-reset:hover { background: ${OP}; }
  /* Alert */
  .nv-alert {
    border-radius: 12px; padding: 14px 18px; margin-bottom: 16px;
    font-size: 13px; font-weight: 600; display: flex; align-items: flex-start; gap: 10px;
  }
    /* Modal de campos faltantes */
.nv-modal-overlay {
  position: fixed;
  inset: 0;
  background: rgba(0, 0, 0, .55);
  backdrop-filter: blur(3px);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 20px;
  z-index: 9999;
}

.nv-modal {
  width: 100%;
  max-width: 480px;
  background: #fff;
  border-radius: 20px;
  padding: 30px;
  box-shadow: 0 20px 60px rgba(0,0,0,.30);
  animation: nvModalIn .2s ease-out;
}

.nv-modal-icon {
  width: 60px;
  height: 60px;
  border-radius: 50%;
  background: #FFF3E8;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 30px;
  margin: 0 auto 16px;
}

.nv-modal-title {
  margin: 0;
  text-align: center;
  color: #1C1C2E;
  font-size: 20px;
  font-weight: 900;
}

.nv-modal-text {
  margin: 10px 0 18px;
  text-align: center;
  color: #6B3A1F;
  font-size: 13px;
}

.nv-modal-list {
  max-height: 300px;
  overflow-y: auto;
  background: #FEF7F2;
  border: 1px solid #F5D8C2;
  border-radius: 12px;
  padding: 8px;
}

.nv-modal-item {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 9px 10px;
  border-bottom: 1px solid #F5E6DB;
  color: #7C2D12;
  font-size: 13px;
  font-weight: 700;
}

.nv-modal-item:last-child {
  border-bottom: none;
}

.nv-modal-item-dot {
  color: #DC2626;
  font-size: 10px;
}

.nv-modal-btn {
  width: 100%;
  margin-top: 20px;
  padding: 12px;
  border: none;
  border-radius: 10px;
  background: linear-gradient(135deg, #FF6B00, #FF8533);
  color: #fff;
  font-size: 14px;
  font-weight: 800;
  cursor: pointer;
  font-family: inherit;
}

.nv-modal-btn:hover {
  opacity: .92;
}

@keyframes nvModalIn {
  from {
    opacity: 0;
    transform: translateY(-10px) scale(.97);
  }

  to {
    opacity: 1;
    transform: translateY(0) scale(1);
  }
}
  .nv-alert.ok  { background: #ECFDF5; border: 1px solid #6EE7B7; color: #065F46; }
  .nv-alert.err { background: #FEF2F2; border: 1px solid #FCA5A5; color: #991B1B; }
  /* Success */
  .nv-success {
    background: #fff; border: 1.5px solid ${OB}; border-radius: 20px;
    padding: 48px 24px; text-align: center; margin-top: 16px;
  }
  .nv-success-icon {
    width: 76px; height: 76px; border-radius: 50%;
    background: linear-gradient(135deg, ${O}, ${OL});
    display: flex; align-items: center; justify-content: center;
    font-size: 34px; margin: 0 auto 20px;
    box-shadow: 0 8px 28px rgba(255,107,0,.35);
  }
  /* Auto-chip */
  .nv-auto { display: inline-flex; align-items: center; gap: 6px; background: ${OP}; border: 1px solid ${OB}; border-radius: 8px; padding: 5px 12px; font-size: 11px; color: ${O}; font-weight: 700; }
  /* Spinner */
  .nv-spin { width:18px; height:18px; border:2.5px solid rgba(255,255,255,.4); border-top-color:#fff; border-radius:50%; animation: spin .6s linear infinite; }
  @keyframes spin { to { transform: rotate(360deg); } }
  /* Divisor doble columna */
  .nv-row-2 { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
  @media (max-width: 600px) {
    .nv-row-label { width: 100%; min-height: unset; padding: 12px 18px 4px; }
    .nv-row { flex-direction: column; }
    .nv-row-input { padding: 4px 18px 12px; }
    .nv-row-2 { grid-template-columns: 1fr; }
    .nv-badge { display: none; }
  }
`;

// ─── Sub-componentes ──────────────────────────────────────────────────────────
function Row({ label, required, children }) {
  return (
    <div className="nv-row">
      <div className="nv-row-label">
        {label}{required && <span className="req"> *</span>}
      </div>
      <div className="nv-row-input">{children}</div>
    </div>
  );
}

function FIn({ value, onChange, placeholder, type = "text", readOnly = false, list, onBlur, disabled }) {
  const handleChange = (e) => {
    const nextValue = type === "file" ? e.target.files?.[0] : e.target.value;
    onChange?.(typeof nextValue === "string" ? nextValue.toUpperCase() : nextValue);
  };

  return (
    <input
      className="nv-input" type={type}
      value={value} onChange={handleChange}
      onBlur={onBlur} disabled={disabled}
      placeholder={placeholder} readOnly={readOnly}
      list={list}
      style={readOnly ? { background: "#F5EDE6", color: "#B07A5A", cursor: "not-allowed" } : {}}
    />
  );
}

function FSel({ value, onChange, options, placeholder = "Seleccionar…", disabled = false }) {
  return (
    <select
      className="nv-select"
      value={value}
      onChange={onChange}
      disabled={disabled}
      style={disabled ? { background: "#F5EDE6", color: "#9A795F", cursor: "not-allowed" } : {}}
    >
      <option value="">{placeholder}</option>
      {options.map(o => <option key={o} value={o}>{o}</option>)}
    </select>
  );
}

// Select con buscador: solo deja elegir valores de `options` (no acepta texto libre).
// options: [{ value, hint? }] — `hint` se muestra en gris y también entra en la búsqueda.
function FSearch({ value, onChange, options, placeholder = "Seleccionar…", disabled = false, emptyText = "Sin resultados" }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const wrapRef = useRef(null);
  const inputRef = useRef(null);
  const listRef = useRef(null);

  const filtradas = useMemo(() => {
    const q = normalizarTexto(query);
    if (!q) return options;
    return options.filter(o => normalizarTexto(`${o.value} ${o.hint || ""}`).includes(q));
  }, [options, query]);

  const enCatalogo = !value || options.some(o => o.value === value);

  useEffect(() => {
    if (!open) return;
    const cerrar = (e) => { if (!wrapRef.current?.contains(e.target)) setOpen(false); };
    document.addEventListener("mousedown", cerrar);
    return () => document.removeEventListener("mousedown", cerrar);
  }, [open]);

  useEffect(() => { setActive(0); }, [query, open]);

  useEffect(() => {
    if (!open) return;
    listRef.current?.children[active]?.scrollIntoView({ block: "nearest" });
  }, [active, open]);

  const abrir = () => {
    if (disabled) return;
    setQuery("");
    setOpen(true);
    setTimeout(() => inputRef.current?.focus(), 0);
  };

  const elegir = (v) => {
    onChange(v);
    setOpen(false);
    setQuery("");
  };

  const onKeyDown = (e) => {
    if (e.key === "ArrowDown") { e.preventDefault(); setActive(i => Math.min(i + 1, filtradas.length - 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setActive(i => Math.max(i - 1, 0)); }
    else if (e.key === "Enter") { e.preventDefault(); if (filtradas[active]) elegir(filtradas[active].value); }
    else if (e.key === "Escape" || e.key === "Tab") { setOpen(false); }
  };

  return (
    <div className="nv-search" ref={wrapRef}>
      {!open ? (
        <button
          type="button"
          className={`nv-select nv-search-btn${value ? "" : " vacio"}${enCatalogo ? "" : " invalido"}`}
          onClick={abrir}
          onKeyDown={(e) => { if (e.key === "ArrowDown" || e.key === "Enter" || e.key === " ") { e.preventDefault(); abrir(); } }}
          disabled={disabled}
          style={disabled ? { background: "#F5EDE6", color: "#9A795F", cursor: "not-allowed" } : {}}
        >
          {value || placeholder}
        </button>
      ) : (
        <input
          ref={inputRef}
          className="nv-input"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={onKeyDown}
          placeholder="Escribe para buscar…"
          autoComplete="off"
        />
      )}
      {open && (
        <ul className="nv-search-list" ref={listRef} role="listbox">
          {filtradas.length === 0 && <li className="nv-search-empty">{emptyText}</li>}
          {filtradas.map((o, i) => (
            <li
              key={o.value}
              role="option"
              aria-selected={o.value === value}
              className={`nv-search-opt${i === active ? " activa" : ""}${o.value === value ? " sel" : ""}`}
              onMouseEnter={() => setActive(i)}
              onMouseDown={(e) => { e.preventDefault(); elegir(o.value); }}
            >
              {o.value}
              {o.hint && <span className="nv-search-hint"> · {o.hint}</span>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Chips({ value, onChange, options, disabledOptions = [] }) {
  return (
    <div className="nv-chips">
      {options.map(o => {
        const isDisabled = disabledOptions.includes(o);
        return (
          <button
            key={o} type="button"
            className={`nv-chip${value === o ? " sel" : ""}`}
            disabled={isDisabled}
            style={isDisabled ? { opacity: 0.4, cursor: "not-allowed" } : {}}
            onClick={() => !isDisabled && onChange(o === value ? "" : o)}
          >
            {value === o && "✓ "}{o}
          </button>
        );
      })}
    </div>
  );
}

// El archivo ahora vive en el servidor de almacenamiento local, detrás de una
// ruta autenticada — un <a href> normal no envía el token, así que hay que
// pedirlo con fetch() + Authorization y abrir el resultado como blob.
async function verArchivoAutenticado(url) {
  try {
    const token = localStorage.getItem("token");
    const r = await fetch(`${API}${url}`, { headers: { Authorization: `Bearer ${token}` } });
    if (!r.ok) { alert("No se pudo abrir el archivo."); return; }
    const blob = await r.blob();
    const blobUrl = URL.createObjectURL(blob);
    window.open(blobUrl, "_blank", "noopener,noreferrer");
  } catch {
    alert("Error de conexión al abrir el archivo.");
  }
}

function FileUpload({ label, value, uploading, onPick, error, onRetry }) {
  const inputRef = useRef(null);
  return (
    <div>
      <input
        ref={inputRef} type="file" accept="image/*,application/pdf"
        style={{ display: "none" }}
        onChange={(e) => { onPick(e.target.files?.[0]); e.target.value = ""; }}
      />
      <button
        type="button"
        className="nv-btn-reset"
        style={{ marginTop: 0, width: "auto", padding: "9px 18px" }}
        onClick={() => inputRef.current?.click()}
        disabled={uploading}
      >
        {uploading ? "Subiendo…" : value ? "✅ Reemplazar archivo" : `📎 Subir ${label}`}
      </button>
      {value && !uploading && (
        <button
          type="button"
          onClick={() => verArchivoAutenticado(value)}
          style={{ marginLeft: 10, fontSize: 12, color: "#FF6B00", fontWeight: 700, background: "none", border: "none", cursor: "pointer", textDecoration: "underline" }}
        >
          Ver archivo subido
        </button>
      )}

      {/* Si la subida falla, el archivo elegido NO se pierde: queda guardado en
          memoria y se ofrece reintentar. Antes el input se limpiaba y el asesor
          tenía que volver a buscar el archivo en cada intento. */}
      {error && !uploading && (
        <div style={{ marginTop: 8, fontSize: 12, lineHeight: 1.5, color: "#B42318", background: "#FEF3F2", border: "1px solid #FDA29B", borderRadius: 8, padding: "8px 10px" }}>
          <div style={{ fontWeight: 700 }}>No se pudo subir "{error.nombreArchivo}"</div>
          <div>{error.msg}</div>
          {error.ref && (
            <div style={{ opacity: 0.75, marginTop: 2 }}>
              Referencia para soporte: <code>{error.ref}</code>
            </div>
          )}
          {error.puedeReintentar && (
            <button
              type="button"
              onClick={onRetry}
              style={{ marginTop: 6, fontSize: 12, fontWeight: 700, color: "#fff", background: "#B42318", border: "none", borderRadius: 6, padding: "5px 12px", cursor: "pointer" }}
            >
              🔄 Reintentar subida
            </button>
          )}
        </div>
      )}
    </div>
  );
}

function Seccion({ num, icon, label, children }) {
  return (
    <div className="nv-section">
      <div className="nv-sec-header">
        <div className="nv-sec-icon">{icon}</div>
        <span className="nv-sec-label">{label}</span>
        <div className="nv-sec-num">{num}</div>
      </div>
      <div className="nv-rows">{children}</div>
    </div>
  );
}

// ─── Componente principal ────────────────────────────────────────────────────
export default function NuevaVenta() {
  const navigate = useNavigate();
  const [form, setForm] = useState(INIT);
  const [errs, setErrs] = useState({});
  const [loading, setLoad] = useState(null); // null | "CARGAR" | "BORRADOR"
  const [alert, setAlert] = useState(null);
  const [success, setSucc] = useState(null);
  const [uploading, setUploading] = useState({}); // { campo: true }
  const [uploadErr, setUploadErr] = useState({}); // { campo: {nombreArchivo,msg,ref,puedeReintentar} }
  const uploadFilesRef = useRef({});              // { campo: File } — para reintentar sin re-seleccionar
  const [resumenEditado, setResumenEditado] = useState(false);
  const [catalogo, setCatalogo] = useState([]);   // catálogo mensual de planes (Excel cargado por admin)
  const [vigenciaCat, setVigenciaCat] = useState(null);
  const [validandoBitrix, setValidandoBitrix] = useState(false);
  const [bitrixOrigenes, setBitrixOrigenes] = useState([]);
  const [modalCamposFaltantes, setModalCamposFaltantes] = useState([]);
  const [modalError, setModalError] = useState(null);
  const [alertaDescuento, setAlertaDescuento] = useState(null);
  const [refrescando, setRefrescando] = useState(false);
  const [copiado, setCopiado] = useState(false);

  const userRaw = localStorage.getItem("user") || localStorage.getItem("userProfile") || "{}";
  const user = (() => { try { return JSON.parse(userRaw); } catch { return {}; } })();
  const token = localStorage.getItem("token");

  // La URL solo propone un borrador. Se considera editable después de que el
  // backend confirme que todavía sigue en BORRADOR. Así una URL antigua no
  // convierte accidentalmente una venta nueva en una edición.
  const borradorId = new URLSearchParams(window.location.search).get("id");
  const [borradorEditableId, setBorradorEditableId] = useState(null);
  const [resolviendoBorrador, setResolviendoBorrador] = useState(Boolean(borradorId));
  const [origenVentaLocked, setOrigenVentaLocked] = useState(false);

  useEffect(() => {
    setBorradorEditableId(null);
    setResolviendoBorrador(Boolean(borradorId));
    if (!borradorId) return;
    (async () => {
      try {
        const r = await fetch(`${API}/api/envios-ventas/borrador/${borradorId}`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        const d = await r.json();
        if (d.success) {
          setBorradorEditableId(String(d.data.id));
          const data = d.data;
          setForm(f => {
            const next = { ...f };
            Object.keys(INIT).forEach(k => {
              if (data[k] !== undefined && data[k] !== null) next[k] = String(data[k]);
            });
            // Campos cuya columna en la BD tiene un nombre distinto al campo del
            // formulario (por el mapeo hecho en handleSubmit). Sin este segundo
            // paso, estos campos siempre volvían vacíos al continuar un borrador.
            const RENOMBRADOS_DB_A_FORM = {
              tipo_vivienda: 'regimen_vivienda',
              regimen_vivienda: 'tipo_inmueble',
              direccion_manzana_villa: 'manzana_villa',
              telf_celular_2: 'telf_instalacion',
              tipo_contrato: 'servicio_adicional',
              observacion_venta_original: 'observacion_venta',
            };
            Object.entries(RENOMBRADOS_DB_A_FORM).forEach(([dbCol, formKey]) => {
              if (data[dbCol] !== undefined && data[dbCol] !== null) next[formKey] = String(data[dbCol]);
            });
            // El plan se guarda combinado ("HOME — Plan 400 Mbps"); al retomar el
            // borrador lo separamos para que las listas queden re-seleccionadas y
            // los precios se recalculen solos desde el catálogo.
            if (data.plan_contratado_final) {
              const [tp, ...resto] = String(data.plan_contratado_final).split(" — ");
              if (TIPOS_PLAN.includes(tp)) {
                next.tipo_plan = tp;
                next.plan_contratado_final = resto.join(" — ");
              }
            }
            // El nombre se guarda combinado en la BD; al recuperar el borrador lo
            // dejamos completo en "nombres" para que el asesor lo separe si hace falta.
            if (data.nombre_cliente_completo && !next.apellidos_cliente && !next.nombres_cliente) {
              next.nombres_cliente = data.nombre_cliente_completo;
            }
            // direccion_calles también se guarda combinada
            if (data.direccion_calles && !next.calle_principal) {
              next.calle_principal = data.direccion_calles;
            }
            // Borradores antiguos pueden traer provincia/ciudad escritas a mano: si
            // coinciden con el catálogo (sin importar tildes) se ajustan al valor
            // exacto; si no, se dejan y la validación obliga a elegir de la lista.
            const provCatalogo = buscarProvincia(next.provincia);
            if (provCatalogo) {
              next.provincia = provCatalogo;
              next.ciudad = buscarCanton(provCatalogo, next.ciudad) || next.ciudad;
            }
            const descuentoInstalacionGuardado = String(data.descuento_instalacion || "");
            if (descuentoInstalacionGuardado.includes("BENEFICIO ADICIONAL POR SECTOR")) {
              next.sector_beneficiado = "SI";
              next.detalle_beneficio_sector = descuentoInstalacionGuardado.split("BENEFICIO ADICIONAL POR SECTOR:")[1]?.trim() || "";
            }
            return next;
          });
          setResumenEditado(true); // ya tiene resumen guardado, no lo pisamos automáticamente
          setAlert({ tipo: "ok", msg: `Continuando borrador #${borradorId}. Completa los campos faltantes.` });
        } else {
          setAlert({ tipo: "err", msg: d.error || "No se pudo cargar el borrador." });
          // El enlace apunta a un registro inexistente o ya finalizado. Se
          // limpia para que el siguiente envío sea una creación (POST).
          navigate(window.location.pathname, { replace: true });
        }
      } catch {
        setAlert({ tipo: "err", msg: "Error de conexión al cargar el borrador." });
      } finally {
        setResolviendoBorrador(false);
      }
    })();
  }, [borradorId]);

  // ── Catálogo mensual de planes (viene del Excel que carga el admin) ────────
  // ── Catálogo mensual de planes (viene del Excel que carga el admin) ────────
  const cargarCatalogo = async () => {
    try {
      const r = await fetch(`${API}/api/planes-catalogo`, { headers: { Authorization: `Bearer ${token}` } });
      const d = await r.json();
      if (d.success) { setCatalogo(d.data || []); setVigenciaCat(d.vigencia || null); }
    } catch { /* sin catálogo */ }
  };

  useEffect(() => { cargarCatalogo(); }, []);

  useEffect(() => {
    (async () => {
      try {
        const r = await fetch(`${API}/api/bitrix/origenes`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        const d = await r.json();
        if (d.success && Array.isArray(d.data)) {
          const origenesValidos = d.data.filter(Boolean).map(v => String(v).toUpperCase());
          if (origenesValidos.length) setBitrixOrigenes(origenesValidos);
        }
      } catch {
        // si no responde Bitrix, se usa el fallback local
      }
    })();
  }, [token]);

  const hayCatalogo = catalogo.length > 0;
  // Siempre se usa selección por lista (nunca texto libre) para los tipos con catálogo;
  // si el admin aún no carga el Excel del mes, las listas salen vacías con un aviso.
  const usaCatalogo = form.tipo_plan && form.tipo_plan !== SOLO_ADICIONAL;
  const esPlanPyme = String(form.tipo_plan || "").trim().toUpperCase() === "PYME";

  // Planes únicos del tipo seleccionado (ej. HOME → Plan 200 Mbps, Plan 400 Mbps…)
  const planesDelTipo = useMemo(() => {
    const seen = new Set();
    return catalogo
      .filter(c => c.tipo_plan === form.tipo_plan)
      .filter(c => (seen.has(c.plan_base) ? false : (seen.add(c.plan_base), true)))
      .map(c => c.plan_base);
  }, [catalogo, form.tipo_plan]);

  // Empaquetados disponibles para el plan elegido (Sin empaquetado, Paramount+, Netlife Play…)
  const empaquetadosDelPlan = useMemo(() =>
    catalogo
      .filter(c => c.tipo_plan === form.tipo_plan && c.plan_base === form.plan_contratado_final)
      .map(c => c.empaquetado),
    [catalogo, form.tipo_plan, form.plan_contratado_final]);

  // Registro exacto seleccionado (tipo + plan + empaquetado) → de aquí salen los precios
  const opcionSel = useMemo(() =>
    catalogo.find(c =>
      c.tipo_plan === form.tipo_plan &&
      c.plan_base === form.plan_contratado_final &&
      c.empaquetado === form.servicios_digitales
    ) || null,
    [catalogo, form.tipo_plan, form.plan_contratado_final, form.servicios_digitales]);

  // Si el plan tiene un solo empaquetado, se selecciona automáticamente
  useEffect(() => {
    if (usaCatalogo && empaquetadosDelPlan.length === 1 && form.servicios_digitales !== empaquetadosDelPlan[0]) {
      setForm(f => ({ ...f, servicios_digitales: empaquetadosDelPlan[0] }));
    }
  }, [usaCatalogo, empaquetadosDelPlan]);

  // Auto-completar precios según plan + empaquetado + forma de pago
  //   TARJETA DE CRÉDITO → columnas "PROMOCION CON TARJETA DE CREDITO" del Excel
  //   CUENTA CORRIENTE/AHORROS → columnas "PROMOCION CON CUENTA"
  //   EFECTIVO → sin promoción (solo precio regular)
  useEffect(() => {
    if (!usaCatalogo || !opcionSel) return;
    const fmt = v => (v === null || v === undefined || v === "" || isNaN(Number(v))) ? "" : Number(v).toFixed(2);
    let precio_promocion = "", meses_promocion = "", porcentaje_descuento = "";
    if (form.forma_pago === PAGO_TC && opcionSel.tc_pvp != null && Number(opcionSel.tc_dsto) > 0) {
      precio_promocion = fmt(opcionSel.tc_pvp);
      meses_promocion = opcionSel.tc_facturas != null ? String(opcionSel.tc_facturas) : "";
      porcentaje_descuento = String(Math.round(Number(opcionSel.tc_dsto) * 100));
    } else if (PAGOS_CTA.includes(form.forma_pago) && opcionSel.cta_pvp != null && Number(opcionSel.cta_dsto) > 0) {
      precio_promocion = fmt(opcionSel.cta_pvp);
      meses_promocion = opcionSel.cta_facturas != null ? String(opcionSel.cta_facturas) : "";
      porcentaje_descuento = String(Math.round(Number(opcionSel.cta_dsto) * 100));
    }
    setForm(f => ({
      ...f,
      precio_regular_sin_imp: fmt(opcionSel.precio_sin_iva),
      precio_regular: fmt(opcionSel.precio_con_iva),
      precio_promocion, meses_promocion, porcentaje_descuento,
    }));
  }, [opcionSel, form.forma_pago, usaCatalogo]);

  // Distribuidor se deriva del usuario logueado (empresa con la que se le creó la cuenta)
  const distribuidorDelUsuario = (user.empresa || "").toUpperCase();
  const distribuidorLocked = DISTRIBUIDORES.includes(distribuidorDelUsuario);

  // Un reinicio dentro de la misma vista no vuelve a ejecutar el efecto de
  // montaje. Por eso el estado inicial debe incluir también la identidad y la
  // empresa del usuario; de ella depende la lista visible de supervisores.
  const crearFormularioVacioParaUsuario = () => ({
    ...INIT,
    usuario: user.usuario || "",
    nombre_atc: user.nombre || user.usuario || "",
    distribuidor_autorizado: distribuidorLocked ? distribuidorDelUsuario : "",
    supervisor: distribuidorDelUsuario === "SEMILLERO" ? "ADRIANA SALVATORE" : "",
  });

  const reiniciarFormulario = () => {
    setForm(crearFormularioVacioParaUsuario());
    setErrs({});
    setAlert(null);
    setResumenEditado(false);
    setOrigenVentaLocked(false);
    setUploadErr({});
    uploadFilesRef.current = {};
  };

  // Pre-llenar código asesor + distribuidor desde el usuario logueado
  useEffect(() => {
    setForm(f => ({
      ...f,
      usuario: user.usuario || f.usuario || "",
      nombre_atc: f.nombre_atc || user.nombre || user.usuario || "",
      distribuidor_autorizado: distribuidorLocked ? distribuidorDelUsuario : f.distribuidor_autorizado,
      supervisor: distribuidorDelUsuario === "SEMILLERO" ? "ADRIANA SALVATORE" : f.supervisor,
    }));
  }, []);

  const set = (k, { preserveCase = false } = {}) => e => {
    const v = e?.target ? e.target.value : e;
    let normalizedValue;
    if (k === "email_cliente") {
      // Guardar email en minúsculas según pedido
      normalizedValue = typeof v === "string" ? v.toLowerCase() : v;
    } else {
      normalizedValue = typeof v === "string" && !preserveCase ? v.toUpperCase() : v;
    }

    if (k === "id_bitrix") setOrigenVentaLocked(false);
    setForm(f => {
      const next = { ...f, [k]: normalizedValue };
      if (k === "provincia" && normalizedValue !== f.provincia) {
        // La ciudad depende de la provincia: si ya no pertenece, se limpia
        if (!(CANTONES_POR_PROVINCIA[normalizedValue] || []).includes(f.ciudad)) next.ciudad = "";
      }
      if (k === "distribuidor_autorizado" && v !== f.distribuidor_autorizado) {
        const supervisores = SUPERVISORES[normalizedValue] || [];
        next.supervisor = supervisores.length === 1 ? supervisores[0] : "";
      }
      if (k === "tipo_plan" && v !== f.tipo_plan) {
        next.plan_contratado_final = ""; next.servicios_digitales = "";
        next.precio_regular_sin_imp = ""; next.precio_regular = "";
        next.precio_promocion = ""; next.meses_promocion = ""; next.porcentaje_descuento = "";
      }
      if (k === "plan_contratado_final" && v !== f.plan_contratado_final) {
        next.servicios_digitales = "";
        next.precio_regular_sin_imp = ""; next.precio_regular = "";
        next.precio_promocion = ""; next.meses_promocion = ""; next.porcentaje_descuento = "";
      }
      return next;
    });
    setErrs(e => { const n = { ...e }; delete n[k]; return n; });
  };

  // Edad del cliente y regla de descuento 3ra edad: solo aplica con >=65 años,
  // ya no se vende por motivo de discapacidad
  const edadCliente = calcularEdad(form.fecha_nacimiento);
  const calificaPara3raEdad = edadCliente != null && edadCliente >= EDAD_MINIMA_3RA_EDAD;
  const valorDescuento3raEdad = String(form.aplica_descuento_3ra_edad || "").toUpperCase();
  const aplicaDescuento3raEdad = valorDescuento3raEdad.includes("3RA") || valorDescuento3raEdad.includes("TERCERA");

  useEffect(() => {
    const beneficioEsperado = aplicaDescuento3raEdad ? "SI" : "NO";
    setForm((actual) => {
      const debeLimpiarPlanilla = !aplicaDescuento3raEdad && actual.archivo_planilla;
      if (actual.beneficios_de_ley === beneficioEsperado && !debeLimpiarPlanilla) return actual;
      return {
        ...actual,
        beneficios_de_ley: beneficioEsperado,
        archivo_planilla: aplicaDescuento3raEdad ? actual.archivo_planilla : "",
      };
    });

    if (!aplicaDescuento3raEdad) {
      delete uploadFilesRef.current.archivo_planilla;
      setUploadErr((actual) => {
        if (!actual.archivo_planilla) return actual;
        const siguiente = { ...actual };
        delete siguiente.archivo_planilla;
        return siguiente;
      });
    }
  }, [aplicaDescuento3raEdad]);

  useEffect(() => {
    if (!alertaDescuento) return undefined;
    const timeout = setTimeout(() => setAlertaDescuento(null), 5000);
    return () => clearTimeout(timeout);
  }, [alertaDescuento]);

  const cambiarDescuento3raEdad = (valor) => {
    set("aplica_descuento_3ra_edad")(valor);
    if (!valor) {
      setAlertaDescuento(null);
      return;
    }
    const esNo = String(valor).trim().toUpperCase() === "NO";
    setAlertaDescuento(
      `Verifica que la cédula ingresada no corresponda a una persona analfabeta y que no tiene Conadis${esNo ? ", y que tampoco tenga descuento por tercera edad" : ""}.`
    );
  };

  useEffect(() => {
    const extraSector = form.sector_beneficiado === "SI"
      ? ` + BENEFICIO ADICIONAL POR SECTOR${form.detalle_beneficio_sector ? `: ${form.detalle_beneficio_sector}` : ""}`
      : "";

    if (form.sector_beneficiado === "SI") {
      setForm((actual) => ({
        ...actual,
        costo_instalacion: COSTO_INSTALACION_BASE,
        descuento_instalacion: `100%`,
      }));
      return;
    }

    if (form.forma_pago === "EFECTIVO") {
      setForm((actual) => ({
        ...actual,
        banco: "", tipo_cuenta: "",
        costo_instalacion: COSTO_INSTALACION_BASE,
        descuento_instalacion: `97% - EFECTIVO; FACTURA DE INSTALACIÓN $5.00${extraSector}`,
      }));
      setErrs((actual) => {
        const siguiente = { ...actual };
        delete siguiente.banco;
        delete siguiente.tipo_cuenta;
        return siguiente;
      });
    } else if (form.forma_pago === PAGO_TC) {
      setForm((actual) => ({
        ...actual,
        tipo_cuenta: TIPOS_TARJETA_CREDITO.includes(actual.tipo_cuenta) ? actual.tipo_cuenta : "",
        costo_instalacion: COSTO_INSTALACION_BASE,
        descuento_instalacion: `100% - TARJETA DE CRÉDITO${extraSector}`,
      }));
    } else if (PAGOS_CTA.includes(form.forma_pago)) {
      setForm((actual) => ({
        ...actual,
        tipo_cuenta: TIPOS_CUENTA_BANCARIA.includes(actual.tipo_cuenta) ? actual.tipo_cuenta : "",
        costo_instalacion: COSTO_INSTALACION_BASE,
        descuento_instalacion: `97% - CUENTA BANCARIA; FACTURA DE INSTALACIÓN $5.00${extraSector}`,
      }));
    } else {
      setForm((actual) => ({
        ...actual,
        ciclo_facturacion: "",
        costo_instalacion: "",
        descuento_instalacion: "",
      }));
    }
  }, [form.forma_pago, form.sector_beneficiado, form.detalle_beneficio_sector]);

  useEffect(() => {
    if (!calificaPara3raEdad && form.aplica_descuento_3ra_edad !== "NO" && form.aplica_descuento_3ra_edad !== "") {
      setForm(f => ({ ...f, aplica_descuento_3ra_edad: "NO" }));
    }
  }, [calificaPara3raEdad]);

  // El resumen se regenera automáticamente mientras el asesor no lo edite a mano
  const resumenAutomatico = generarResumenVenta(form, user, opcionSel);
  useEffect(() => {
    if (resumenEditado) return;
    setForm(f => f.resumen_venta === resumenAutomatico
      ? f
      : ({ ...f, resumen_venta: resumenAutomatico }));
  }, [resumenAutomatico, resumenEditado]);

  // ── Subida de documentos (cédula frontal/trasera, carnet, resumen firmado) ──
  // El archivo elegido se conserva en memoria (uploadFilesRef) hasta que la
  // subida tenga éxito, para poder reintentar sin volver a buscarlo en el disco.
  const MAX_ARCHIVO_MB = 15;
  const TIPOS_ACEPTADOS = ["image/jpeg", "image/jpg", "image/png", "image/webp", "image/gif", "image/heic", "image/heif", "application/pdf"];

  const subirArchivo = async (campo, file) => {
    if (!file) return;

    // Validación local rápida: evita gastar la subida (y el cupo de intentos)
    // en algo que el servidor va a rechazar de todas formas. La validación que
    // cuenta sigue siendo la del backend — esta es solo comodidad de UX.
    if (file.size > MAX_ARCHIVO_MB * 1024 * 1024) {
      setUploadErr(e => ({
        ...e, [campo]: {
          nombreArchivo: file.name,
          msg: `El archivo pesa ${(file.size / 1024 / 1024).toFixed(1)} MB y el máximo es ${MAX_ARCHIVO_MB} MB. Reduce la resolución o comprime la imagen.`,
          puedeReintentar: false,
        }
      }));
      return;
    }
    if (file.type && !TIPOS_ACEPTADOS.includes(file.type.toLowerCase())) {
      setUploadErr(e => ({
        ...e, [campo]: {
          nombreArchivo: file.name,
          msg: "Formato no admitido. Usa una foto (JPG, PNG, HEIC) o un PDF.",
          puedeReintentar: false,
        }
      }));
      return;
    }

    uploadFilesRef.current[campo] = file;
    setUploadErr(e => ({ ...e, [campo]: null }));
    setUploading(u => ({ ...u, [campo]: true }));

    try {
      const fd = new FormData();
      fd.append("archivo", file);
      // La cédula del cliente decide en qué carpeta queda el archivo en el
      // servidor de almacenamiento local. Si todavía no se llenó ese campo,
      // el backend usa una carpeta temporal por usuario.
      fd.append("numero_identificacion", form.numero_identificacion || "");
      const r = await fetch(`${API}/api/envios-ventas/upload`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
        body: fd,
      });
      const d = await r.json().catch(() => ({}));

      if (r.ok && d.success) {
        setForm(f => ({ ...f, [campo]: d.url }));
        setUploadErr(e => ({ ...e, [campo]: null }));
        delete uploadFilesRef.current[campo];
      } else {
        // 503 = el servidor de almacenamiento está caído (el equipo local o su
        // túnel). Reintentar tiene sentido. 415/400 = el archivo no sirve:
        // reintentar el mismo archivo no va a cambiar nada.
        const puedeReintentar = r.status >= 500 || r.status === 429;
        setUploadErr(e => ({
          ...e, [campo]: {
            nombreArchivo: file.name,
            msg: d.error || `No se pudo subir el archivo (HTTP ${r.status}).`,
            ref: d.ref,
            puedeReintentar,
          }
        }));
      }
    } catch {
      setUploadErr(e => ({
        ...e, [campo]: {
          nombreArchivo: file.name,
          msg: "Error de conexión. Revisa tu internet e intenta de nuevo.",
          puedeReintentar: true,
        }
      }));
    } finally {
      setUploading(u => ({ ...u, [campo]: false }));
    }
  };

  const reintentarSubida = (campo) => {
    const file = uploadFilesRef.current[campo];
    if (file) subirArchivo(campo, file);
  };

  // ── Validación ─────────────────────────────────────────────────────────────
  // accion: "CARGAR" exige todos los obligatorios;
  // "BORRADOR" permite guardar a medias
  const validar = (accion) => {
    if (accion === "BORRADOR") {
      setErrs({});
      return true;
    }

    const e = {};

    // Nombres amigables para mostrar en el modal
    const nombresCampos = {
      distribuidor_autorizado: "Distribuidor autorizado",
      supervisor: "Supervisor",

      tipo_cliente: "Tipo de cliente",
      tipo_documento: "Tipo de documento",
      numero_identificacion: "Número de identificación",
      apellidos_cliente: "Apellidos del cliente",
      nombres_cliente: "Nombres del cliente",
      nombre_cliente_completo: "Nombre de la empresa",
      genero_cliente: "Género",
      estado_civil: "Estado civil",
      fecha_nacimiento: "Fecha de nacimiento",
      tipo_inmueble: "Tipo de inmueble",
      aplica_descuento_3ra_edad: "Descuento de tercera edad",
      regimen_vivienda: "Régimen de vivienda",

      calle_principal: "Calle principal",
      provincia: "Provincia",
      ciudad: "Ciudad",
      parroquia_barrio: "Parroquia / Barrio",

      telf_celular_pin: "Teléfono celular",
      email_cliente: "Correo electrónico",

      forma_pago: "Forma de pago",
      tipo_cuenta: "Tipo de cuenta o tarjeta",
      tipo_plan: "Tipo de plan",
      banco: "Banco",
      ciclo_facturacion: "Ciclo de facturación",
      costo_instalacion: "Costo de instalación",
      descuento_instalacion: "Descuento de instalación",
      beneficios_de_ley: "Beneficios de ley",
      plazo_contrato_meses: "Plazo del contrato",

      origen_venta: "Origen de venta",
      clausulas: "Firma biométrica",
    };

    // ── Campos obligatorios ─────────────────────────────────────────────────

    if (!form.distribuidor_autorizado)
      e.distribuidor_autorizado = "Requerido";

    if (!form.supervisor)
      e.supervisor = "Requerido";

    if (!form.tipo_cliente)
      e.tipo_cliente = "Requerido";

    if (!form.tipo_documento)
      e.tipo_documento = "Requerido";

    // ── Validación de número de identificación según tipo de documento ──
    const numDoc = form.numero_identificacion.trim();

    if (!numDoc) {
      e.numero_identificacion = "Requerido";
    } else {
      switch (form.tipo_documento) {
        case "CÉDULA DE IDENTIDAD":
          if (!/^\d+$/.test(numDoc)) {
            e.numero_identificacion = "La cédula debe contener solo números";
          } else if (numDoc.length < 10) {
            e.numero_identificacion = "La cédula debe tener al menos 10 dígitos";
          }
          break;

        case "RUC PERSONAL":
        case "RUC EMPRESA":
          if (!/^\d+$/.test(numDoc)) {
            e.numero_identificacion = "El RUC debe contener solo números";
          } else if (numDoc.length < 13) {
            e.numero_identificacion = "El RUC debe tener al menos 13 dígitos";
          }
          break;

        case "NÚMERO DE PASAPORTE":
          if (numDoc.length < 6) {
            e.numero_identificacion = "El pasaporte debe tener al menos 6 caracteres";
          }
          break;

        default:
          break;
      }
    }

    if (!form.numero_identificacion.trim())
      e.numero_identificacion = "Requerido";

    // Si el tipo de documento es RUC EMPRESA, pedir nombre de la empresa en lugar de apellidos/nombres
    if (form.tipo_documento === 'RUC EMPRESA') {
      if (!form.nombre_cliente_completo || !form.nombre_cliente_completo.trim()) {
        e.nombre_cliente_completo = 'Requerido';
      }
    } else {
      if (!form.apellidos_cliente.trim())
        e.apellidos_cliente = "Requerido";

      if (!form.nombres_cliente.trim())
        e.nombres_cliente = "Requerido";
    }

    // Género y estado civil no son obligatorios para RUC EMPRESA
    if (form.tipo_documento !== 'RUC EMPRESA') {
      if (!form.genero_cliente)
        e.genero_cliente = "Requerido";

      if (!form.estado_civil)
        e.estado_civil = "Requerido";
    }

    if (!form.fecha_nacimiento)
      e.fecha_nacimiento = "Requerido";

    if (!form.tipo_inmueble)
      e.tipo_inmueble = "Requerido";

    if (!form.aplica_descuento_3ra_edad)
      e.aplica_descuento_3ra_edad = "Requerido";

    if (!form.regimen_vivienda)
      e.regimen_vivienda = "Requerido";

    if (!form.calle_principal.trim())
      e.calle_principal = "Requerido";

    if (!form.provincia.trim())
      e.provincia = "Requerido";
    else if (!PROVINCIAS_ECUADOR.includes(form.provincia))
      e.provincia = "Selecciona una provincia de la lista";

    if (!form.ciudad.trim())
      e.ciudad = "Requerido";
    else if (!(CANTONES_POR_PROVINCIA[form.provincia] || []).includes(form.ciudad))
      e.ciudad = "Selecciona una ciudad de la lista";

    if (!form.parroquia_barrio.trim())
      e.parroquia_barrio = "Requerido";

    if (!form.telf_celular_pin.trim())
      e.telf_celular_pin = "Requerido";

    if (!form.email_cliente.trim())
      e.email_cliente = "Requerido";

    if (!form.forma_pago)
      e.forma_pago = "Requerido";

    if (form.forma_pago !== "EFECTIVO" && !form.tipo_cuenta)
      e.tipo_cuenta = "Requerido";

    if (!form.tipo_plan)
      e.tipo_plan = "Requerido";

    if (form.forma_pago !== "EFECTIVO" && !form.banco)
      e.banco = "Requerido";

    if (!form.ciclo_facturacion)
      e.ciclo_facturacion = "Requerido";

    if (!form.costo_instalacion)
      e.costo_instalacion = "Requerido";

    if (!form.descuento_instalacion)
      e.descuento_instalacion = "Requerido";

    if (!form.beneficios_de_ley)
      e.beneficios_de_ley = "Requerido";

    if (!form.plazo_contrato_meses)
      e.plazo_contrato_meses = "Requerido";

    if (!form.origen_venta)
      e.origen_venta = "Requerido";

    if (!form.clausulas)
      e.clausulas = "Requerido";


    // ── Guardar errores ──────────────────────────────────────────────────────

    setErrs(e);

    const camposFaltantes = Object.keys(e);

    if (camposFaltantes.length > 0) {

      // Convertir nombres técnicos a nombres amigables
      const nombresFaltantes = camposFaltantes.map(
        campo => nombresCampos[campo] || campo
      );

      // Abrir modal
      setModalCamposFaltantes(nombresFaltantes);

      return false;
    }

    return true;
  };

  // ── Validar ID Bitrix ──────────────────────────────────────────────────────
  const validarIdBitrix = async (idBitrix) => {
    const idBitrixNormalizado = String(idBitrix || "").trim();
    if (!idBitrixNormalizado) {
      setOrigenVentaLocked(false);
      return false;
    }

    setValidandoBitrix(true);
    try {
      const res = await fetch(`${API}/api/bitrix/validar-venta/${encodeURIComponent(idBitrixNormalizado)}`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      const data = await res.json();

       if (!res.ok || !data.success || !data.existe) {
        setOrigenVentaLocked(false);
        const mensaje = data.error || `El ID Bitrix #${idBitrixNormalizado} no existe en bitrix_webhook_leads.`;
        setAlert({ tipo: "err", msg: mensaje });
        setModalError({ titulo: "ID Bitrix no válido", mensaje });
        return false;
      } else {
        const origen = (data.data.source || "").toUpperCase();
        setForm(f => ({ ...f, origen_venta: origen || f.origen_venta }));
        setOrigenVentaLocked(!!origen);
        const empresa = String(data.data.empresa || "").toUpperCase();
        const fechaCreacion = data.data.creadoEl ? new Date(data.data.creadoEl).toLocaleDateString() : "sin fecha";
        const mensajeOk = `✓ ID Bitrix verificado (Empresa: ${empresa}, Creado: ${fechaCreacion})${origen ? ` · Origen: ${origen}` : ""}`;
        setAlert({
          tipo: "ok",
          msg: mensajeOk
        });
        return true;
      }
    } catch (error) {
      const mensaje = `Error al validar ID Bitrix: ${error.message}`;
      setAlert({ tipo: "err", msg: mensaje });
      setModalError({ titulo: "No se pudo validar el ID Bitrix", mensaje });
      return false;
    } finally {
      setValidandoBitrix(false);
    }
  };

  // ── Envío ──────────────────────────────────────────────────────────────────
  // accion: "CARGAR" (venta final, ya no editable) o "BORRADOR" (REGISTRAR VENTA, se puede retomar)
  const handleSubmit = async (accion) => {
    setAlert(null);

    if (resolviendoBorrador) {
      setAlert({ tipo: "err", msg: "Espera un momento mientras verificamos el borrador." });
      return;
    }

    if (!validar(accion)) {
      return;
    }

    // La venta final exige que el ID exista en bitrix_webhook_leads.
    if (accion === "CARGAR") {
      const esValido = await validarIdBitrix(form.id_bitrix);
      if (!esValido) {
        return;
      }
    }

    setLoad(accion);
    try {
      // Construir payload mapeado a columnas de envios_ventas
      // Determinar nombre_cliente_completo: si es empresa use el campo unificado, sino apellidos + nombres
      const nombre_cliente_completo = form.tipo_documento === 'RUC EMPRESA'
        ? (form.nombre_cliente_completo || '').trim()
        : `${form.apellidos_cliente.trim()} ${form.nombres_cliente.trim()}`.trim();
      const direccion_calles = [form.calle_principal, form.calle_secundaria].filter(Boolean).join(" y ");
      const resumenFinal = resumenEditado ? form.resumen_venta : generarResumenVenta(form, user, opcionSel);

      // Normalizar el valor de aplica_descuento_3ra_edad al formato que espera la BD
      // (la base histórica usa 'SI POR TERCERA EDAD' / 'NO'). Evita violar el CHECK constraint.
      const _aplica3raw = form.aplica_descuento_3ra_edad || '';
      let _aplica3 = null;
      if (_aplica3raw && String(_aplica3raw).trim() !== '') {
        const u = String(_aplica3raw).toUpperCase();
        if (u.includes('3RA') || u.includes('TERCERA') || u.includes('SÍ') || u.includes('SI')) _aplica3 = 'SI POR TERCERA EDAD';
        else _aplica3 = 'NO';
      }

      const payload = {
        accion,
        // asesor
        usuario: form.usuario || user.usuario || null,
        id_bitrix: form.id_bitrix || null,
        distribuidor_autorizado: form.distribuidor_autorizado || null,
        supervisor: form.supervisor || null,
        nombre_atc: user.nombre || user.usuario || null,
        clausulas: form.clausulas || null,
        lider_comercial: LIDER_COMERCIAL_POR_DISTRIBUIDOR[
          String(form.distribuidor_autorizado || "").trim().toUpperCase()
        ] || null,
        // cliente
        tipo_cliente: form.tipo_cliente || null,
        tipo_documento: form.tipo_documento || null,
        numero_identificacion: form.numero_identificacion || null,
        nombre_cliente_completo,
        representante_legal: form.tipo_documento === "RUC EMPRESA" ? (form.representante_legal || "").trim() || null : null,
        genero_cliente: form.genero_cliente || null,
        estado_civil: form.estado_civil || null,
        fecha_nacimiento: form.fecha_nacimiento || null,
        aplica_descuento_3ra_edad: _aplica3,
        tipo_vivienda: form.regimen_vivienda || null,
        regimen_vivienda: form.tipo_inmueble || null,
        // dirección
        direccion_calles,
        provincia: form.provincia || null,
        ciudad: form.ciudad || null,
        parroquia_barrio: form.parroquia_barrio || null,
        direccion_manzana_villa: form.manzana_villa || null,
        referencia_ubicacion: form.referencia_ubicacion || null,
        coordenadas_gps: form.coordenadas_gps || null,
        // contacto
        telf_celular_pin: form.telf_celular_pin || null,
        telf_celular_2: form.telf_instalacion || null,
        email_cliente: form.email_cliente || null,
        // plan
        forma_pago: form.forma_pago || null,
        plan_contratado_final: [form.tipo_plan, form.plan_contratado_final].filter(Boolean).join(" — ") || null,
        plan_contratado: form.tipo_plan || null,
        velocidad_plan: (() => {
          const match = String(form.plan_contratado_final || "").match(/(\d+(?:[.,]\d+)?)\s*(MBPS?|MEGAS?|GBPS?)/i);
          if (match) return `${match[1]} ${match[2]}`;
          return /\d/.test(String(opcionSel?.velocidad || "")) ? opcionSel.velocidad : null;
        })(),
        servicios_digitales: form.servicios_digitales || null,
        tipo_contrato: form.servicio_adicional || null,
        // resumen de venta
        banco: form.banco || null,
        tipo_cuenta: form.tipo_cuenta || null,
        ciclo_facturacion: form.ciclo_facturacion || null,
        costo_instalacion: form.costo_instalacion || null,
        descuento_instalacion: form.descuento_instalacion || null,
        beneficios_adicionales: form.beneficios_adicionales || null,
        beneficios_de_ley: form.beneficios_de_ley || null,
        plazo_contrato_meses: form.plazo_contrato_meses || null,
        resumen_venta: resumenFinal || null,
        foto_cedula_frontal: form.foto_cedula_frontal || null,
        foto_cedula_trasera: form.foto_cedula_trasera || null,
        foto_carnet: form.foto_carnet || null,
        foto_cartel: esPlanPyme ? (form.foto_cartel || null) : null,
        archivo_resumen: form.archivo_resumen || null,
        archivo_planilla: aplicaDescuento3raEdad ? (form.archivo_planilla || null) : null,
        archivo_nombramiento: form.tipo_cliente === "JURÍDICO" && form.tipo_documento === "RUC EMPRESA" ? (form.archivo_nombramiento || null) : null,
        archivo_registro_mercantil: form.tipo_cliente === "JURÍDICO" && form.tipo_documento === "RUC EMPRESA" ? (form.archivo_registro_mercantil || null) : null,
        archivo_ruc:
          form.tipo_cliente === "NATURAL" &&
            ["RUC PERSONAL", "RUC EMPRESA"].includes(form.tipo_documento)
            ? (form.archivo_ruc || null)
            : null,
        ...(esPlanPyme ? {
          archivo_nombramiento: form.archivo_nombramiento || null,
          archivo_registro_mercantil: form.archivo_registro_mercantil || null,
          archivo_ruc: form.archivo_ruc || null,
        } : {}),
        // cierre
        origen_venta: form.origen_venta || null,
        venta_nueva_o_reingreso: "NUEVA",
        observacion_venta_original: form.observacion_venta || null,
        // Novedades ATC se llena exclusivamente durante la gestiÃ³n de ATC.
        novedades_atc: null,
      };

      const url = borradorEditableId ? `${API}/api/envios-ventas/${borradorEditableId}` : `${API}/api/envios-ventas`;
      const method = borradorEditableId ? "PUT" : "POST";

      const r = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify(payload),
      });
      const d = await r.json();
      if (d.success) {
        if (accion === "BORRADOR") {
          setAlert({ tipo: "ok", msg: `Borrador guardado (#${d.data.id}). Te llevamos a "Mis ventas pendientes".` });
          setTimeout(() => navigate("/mis-ventas-pendientes"), 900);
        } else {
          setSucc({
            id: d.data.id,
            nombre: nombre_cliente_completo,
            plan: payload.plan_contratado_final,
            notificacionCorreo: d.notificacion_correo || null,
          });
          reiniciarFormulario();
          // Si venía de un borrador (?id=...), quitarlo para que la siguiente venta se cree como NUEVA
          if (borradorEditableId) {
            setBorradorEditableId(null);
            navigate(window.location.pathname, { replace: true });
          }
          window.scrollTo({ top: 0, behavior: "smooth" });
        }
      } else {
        const mensaje = d.error || d.mensaje || "Error al registrar la venta.";
        setAlert({ tipo: "err", msg: mensaje });
        setModalError({ titulo: "No se pudo guardar la venta", mensaje });
      }
    } catch {
      const mensaje = "Error de conexión con el servidor.";
      setAlert({ tipo: "err", msg: mensaje });
      setModalError({ titulo: "No se pudo guardar la venta", mensaje });
    } finally { setLoad(null); }
  };

  const opcionesProvincia = useMemo(() => PROVINCIAS_ECUADOR.map(p => ({ value: p })), []);
  const opcionesCiudad = useMemo(
    () => (CANTONES_POR_PROVINCIA[form.provincia] || []).map(c => ({ value: c, hint: ALIAS_CANTON[c] })),
    [form.provincia]
  );

  const err = k => errs[k]
    ? <span className="nv-err">⚠ {errs[k]}</span>
    : null;

  const refrescarResumen = async () => {
    setRefrescando(true);
    await cargarCatalogo();
    setResumenEditado(false); // el efecto regenera el resumen con los datos actuales
    setRefrescando(false);
  };

  const copiarResumen = async () => {
    const texto = form.resumen_venta || "";
    try {
      await navigator.clipboard.writeText(texto);
    } catch {
      // Respaldo para navegadores sin permiso de portapapeles
      const ta = document.createElement("textarea");
      ta.value = texto;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      ta.remove();
    }
    setCopiado(true);
    setTimeout(() => setCopiado(false), 2000);
  };

  // ── Success screen ────────────────────────────────────────────────────────
  if (success) return (
    <>
      <style>{css}</style>
      <div className="nv-page">
        <div className="nv-header">
          <div className="nv-logo">📡</div>
          <div>
            <p className="nv-title">Ingreso de Venta · Netlife</p>
            <p className="nv-sub">Distribuidor autorizado</p>
          </div>
        </div>
        <div className="nv-body">
          <div className="nv-success">
            <div className="nv-success-icon">✅</div>
            <h2 style={{ fontSize: 22, fontWeight: 900, color: "#1C1C2E", margin: "0 0 8px" }}>
              ¡Venta registrada!
            </h2>
            <p style={{ color: "#8B5E3C", marginBottom: 4, fontWeight: 700 }}>{success.nombre}</p>
            <p style={{ color: O, fontWeight: 800, fontSize: 15, marginBottom: 4 }}>{success.plan}</p>
            <p style={{ color: "#A07850", fontSize: 13, marginBottom: 28 }}>ID interno #{success.id} · Estado: <strong>PENDIENTE</strong></p>
            <p style={{ fontSize: 13, color: "#8B5E3C", marginBottom: 28, maxWidth: 340, margin: "0 auto 28px" }}>
              La venta quedará en revisión del equipo de backoffice. ¡Bien hecho! 🎉
            </p>
            {success.notificacionCorreo?.enviado && success.notificacionCorreo?.errores_adjuntos?.length ? (
              <p style={{ fontSize: 12, color: "#92400e", background: "#fffbeb", border: "1px solid #fde68a", borderRadius: 10, padding: "10px 14px", maxWidth: 420, margin: "0 auto 22px" }}>
                El correo fue enviado, pero uno o más archivos no pudieron adjuntarse. Informa a soporte para revisar el almacenamiento.
              </p>
            ) : success.notificacionCorreo?.enviado ? (
              <p style={{ fontSize: 12, color: "#166534", background: "#ecfdf5", border: "1px solid #a7f3d0", borderRadius: 10, padding: "10px 14px", maxWidth: 420, margin: "0 auto 22px" }}>
                ✓ Notificación enviada al equipo de ATC con {success.notificacionCorreo.adjuntos || 0} archivo(s) adjunto(s).
              </p>
            ) : success.notificacionCorreo?.error ? (
              <p style={{ fontSize: 12, color: "#92400e", background: "#fffbeb", border: "1px solid #fde68a", borderRadius: 10, padding: "10px 14px", maxWidth: 420, margin: "0 auto 22px" }}>
                La venta quedó guardada, pero el correo de aviso no pudo enviarse. Informa a soporte para revisar el servicio de correo.
              </p>
            ) : null}
            <button className="nv-btn-submit" style={{ maxWidth: 280, margin: "0 auto" }} onClick={() => setSucc(null)}>
              ➕ Ingresar otra venta
            </button>
          </div>
        </div>
      </div>
    </>
  );

  // ── Formulario ────────────────────────────────────────────────────────────
  return (
    <>
      <style>{css}</style>
      <div className="nv-page">

        {/* ── Modal de campos faltantes ─────────────────────────────────────── */}
        {modalCamposFaltantes.length > 0 && (
          <div
            className="nv-modal-overlay"
            onClick={(e) => {
              // Permite cerrar solamente haciendo clic fuera del modal
              if (e.target === e.currentTarget) {
                setModalCamposFaltantes([]);
              }
            }}
          >
            <div className="nv-modal">

              <div className="nv-modal-icon">
                ⚠️
              </div>

              <h2 className="nv-modal-title">
                No se puede cargar la venta
              </h2>

              <p className="nv-modal-text">
                Debes completar los siguientes campos obligatorios:
              </p>

              <div className="nv-modal-list">
                {modalCamposFaltantes.map((campo, index) => (
                  <div
                    key={`${campo}-${index}`}
                    className="nv-modal-item"
                  >
                    <span className="nv-modal-item-dot">
                      ●
                    </span>

                    {campo}
                  </div>
                ))}
              </div>

              <button
                type="button"
                className="nv-modal-btn"
                onClick={() => {
                  setModalCamposFaltantes([]);

                  // Llevar al primer campo faltante
                  setTimeout(() => {
                    const firstErrEl = document.querySelector(".nv-err");

                    firstErrEl?.scrollIntoView({
                      behavior: "smooth",
                      block: "center"
                    });
                  }, 100);
                }}
              >
                Entendido
              </button>

            </div>
          </div>
        )}

        {modalError && (
          <div
            className="nv-modal-overlay"
            role="dialog"
            aria-modal="true"
            aria-labelledby="titulo-error-venta"
            onClick={(e) => {
              if (e.target === e.currentTarget) setModalError(null);
            }}
          >
            <div className="nv-modal" style={{ position: "relative", maxWidth: 520 }}>
              <button
                type="button"
                onClick={() => setModalError(null)}
                aria-label="Cerrar alerta"
                style={{ position: "absolute", top: 14, right: 16, width: 32, height: 32, border: 0, borderRadius: "50%", background: "#fef2f2", color: "#b91c1c", fontSize: 21, fontWeight: 900, lineHeight: 1, cursor: "pointer" }}
              >
                ×
              </button>
              <div className="nv-modal-icon">⚠️</div>
              <h2 id="titulo-error-venta" className="nv-modal-title">{modalError.titulo}</h2>
              <p className="nv-modal-text" style={{ whiteSpace: "pre-line" }}>{modalError.mensaje}</p>
              <button type="button" className="nv-modal-btn" onClick={() => setModalError(null)}>
                Entendido
              </button>
            </div>
          </div>
        )}

        {alertaDescuento && (
          <div
            className="nv-modal-overlay"
            role="dialog"
            aria-modal="true"
            aria-labelledby="titulo-alerta-descuento"
            onClick={(e) => {
              if (e.target === e.currentTarget) setAlertaDescuento(null);
            }}
          >
            <div className="nv-modal" style={{ position: "relative", maxWidth: 520, border: "1px solid #fcd34d" }}>
              <button
                type="button"
                onClick={() => setAlertaDescuento(null)}
                aria-label="Cerrar alerta"
                style={{ position: "absolute", top: 14, right: 16, width: 32, height: 32, border: 0, borderRadius: "50%", background: "#fffbeb", color: "#92400e", fontSize: 21, fontWeight: 900, lineHeight: 1, cursor: "pointer" }}
              >
                ×
              </button>
              <div className="nv-modal-icon" style={{ background: "#fffbeb" }}>⚠️</div>
              <h2 id="titulo-alerta-descuento" className="nv-modal-title">Verifica la cédula</h2>
              <p className="nv-modal-text" style={{ marginBottom: 0, lineHeight: 1.6, color: "#92400e", fontWeight: 700 }}>
                {alertaDescuento}
              </p>
            </div>
          </div>
        )}

        {/* Header */}
        <div className="nv-header">
          <div className="nv-logo">📡</div>
          <div>
            <p className="nv-title">Ingreso de Venta · Netlife</p>
            <p className="nv-sub">Distribuidor autorizado · {user.nombre || user.usuario || "Asesor"}</p>
          </div>
          <div className="nv-badge">🟠 NUEVA VENTA</div>
        </div>

        <div className="nv-body">

          {alert && (
            <div className={`nv-alert ${alert.tipo}`}>
              <span style={{ fontSize: 18, flexShrink: 0 }}>{alert.tipo === "ok" ? "✅" : "❌"}</span>
              {alert.msg}
            </div>
          )}

          {/* ── 1. Datos del asesor ── */}
          <Seccion num={1} icon="🧑‍💼" label="Datos del asesor">
            <Row label="Usuario">
              <FIn value={form.usuario} disabled placeholder="Usuario ERP" />
            </Row>
            <Row label="ID Bitrix">
              <FIn
                value={form.id_bitrix}
                onChange={set("id_bitrix")}
                onBlur={() => validarIdBitrix(form.id_bitrix)}
                placeholder="Ej: 12345"
                disabled={validandoBitrix}
              />
            </Row>
            <Row label="Distribuidor" required>
              {distribuidorLocked ? (
                <div className="nv-auto">
                  🔒 {form.distribuidor_autorizado}
                  <span style={{ fontWeight: 400, marginLeft: 4 }}>(según tu usuario)</span>
                </div>
              ) : (
                <Chips value={form.distribuidor_autorizado} onChange={set("distribuidor_autorizado")} options={DISTRIBUIDORES} />
              )}
              {err("distribuidor_autorizado")}
            </Row>
            <Row label="Supervisor" required>
              <FSel
                value={form.supervisor}
                onChange={set("supervisor")}
                options={SUPERVISORES[form.distribuidor_autorizado] || []}
                placeholder={form.distribuidor_autorizado ? "Selecciona supervisor…" : "Primero selecciona el distribuidor"}
              />
              {err("supervisor")}
            </Row>
          </Seccion>

          {/* ── 2. Datos del cliente ── */}
          <Seccion num={2} icon="👤" label="Datos del cliente">
            <Row label="Tipo de cliente" required>
              <Chips value={form.tipo_cliente} onChange={set("tipo_cliente")} options={TIPOS_CLI} />
              {err("tipo_cliente")}
            </Row>
            <Row label="Documento de identidad" required>
              <FSel value={form.tipo_documento} onChange={set("tipo_documento")} options={TIPOS_DOC} />
              {err("tipo_documento")}
            </Row>
            <Row label={(form.tipo_documento === 'RUC EMPRESA' || form.tipo_documento === 'RUC PERSONAL') ? "RUC" : "Número de identificación"} required>
              <FIn value={form.numero_identificacion} onChange={set("numero_identificacion")} placeholder="Ej: 1712345678" />
              {err("numero_identificacion")}
            </Row>
            {form.tipo_documento === 'RUC EMPRESA' ? (
              <>
                <Row label="Nombre de la empresa" required>
                  <FIn value={form.nombre_cliente_completo} onChange={set("nombre_cliente_completo", { preserveCase: true })} placeholder="Escribe el nombre de la empresa" />
                  {err("nombre_cliente_completo")}
                </Row>
                <Row label="Representante legal">
                  <FIn value={form.representante_legal} onChange={set("representante_legal")}
                    placeholder="Nombres y apellidos completos del representante legal" />
                </Row>
              </>
            ) : (
              <>
                <Row label="Apellidos completos" required>
                  <FIn value={form.apellidos_cliente} onChange={set("apellidos_cliente")} placeholder="Primer y segundo apellido" />
                  {err("apellidos_cliente")}
                </Row>
                <Row label="Nombres completos" required>
                  <FIn value={form.nombres_cliente} onChange={set("nombres_cliente")} placeholder="Primer y segundo nombre" />
                  {err("nombres_cliente")}
                </Row>
              </>
            )}
            {form.tipo_documento !== 'RUC EMPRESA' && (
              <Row label="Género" required>
                <Chips value={form.genero_cliente} onChange={set("genero_cliente")} options={GENEROS} />
                {err("genero_cliente")}
              </Row>
            )}
            {form.tipo_documento !== 'RUC EMPRESA' && (
              <Row label="Estado civil" required>
                <FSel value={form.estado_civil} onChange={set("estado_civil")} options={ESTADOS_CIV} />
                {err("estado_civil")}
              </Row>
            )}
            <Row label="Fecha de nacimiento" required>
              <FIn type="date" value={form.fecha_nacimiento} onChange={set("fecha_nacimiento")} />
              {err("fecha_nacimiento")}
              {edadCliente != null && (
                <span style={{ fontSize: 11, color: calificaPara3raEdad ? "#15803d" : "#7C3A00", marginLeft: 8 }}>
                  {edadCliente} años{calificaPara3raEdad ? " · califica para 3ra edad" : ""}
                </span>
              )}
            </Row>
            <Row label="El cliente vive en" required>
              <FSel value={form.tipo_inmueble} onChange={set("tipo_inmueble")} options={TIPO_INMUEBLE} />
              {err("tipo_inmueble")}
            </Row>
            <Row label="Descuento 3ra edad" required>
              <Chips
                value={form.aplica_descuento_3ra_edad}
                onChange={cambiarDescuento3raEdad}
                options={DESCUENTO_3ERA}
                disabledOptions={calificaPara3raEdad ? [] : ["SÍ — POR 3RA EDAD"]}
              />
              {err("aplica_descuento_3ra_edad")}
              {!calificaPara3raEdad && (
                <div style={{ fontSize: 11, color: "#999", marginTop: 4 }}>
                  Solo se habilita con fecha de nacimiento que indique 65 años o más.
                </div>
              )}
            </Row>
            <Row label="Tipo de vivienda" required>
              <Chips value={form.regimen_vivienda} onChange={set("regimen_vivienda")} options={TIPO_VIV} />
              {err("regimen_vivienda")}
            </Row>
          </Seccion>

          {/* ── 3. Dirección ── */}
          <Seccion num={3} icon="📍" label="Dirección de instalación">
            <Row label="Calle principal" required>
              <FIn value={form.calle_principal} onChange={set("calle_principal")} placeholder="Ej: Av. 10 de Agosto" />
              {err("calle_principal")}
            </Row>
            <Row label="Calle secundaria">
              <FIn value={form.calle_secundaria} onChange={set("calle_secundaria")} placeholder="Ej: Calle Colón" />
            </Row>
            <Row label="Provincia" required>
              <FSearch
                value={form.provincia}
                onChange={set("provincia")}
                options={opcionesProvincia}
                placeholder="Selecciona la provincia"
              />
              {err("provincia")}
            </Row>
            <Row label="Ciudad" required>
              <FSearch
                value={form.ciudad}
                onChange={set("ciudad")}
                options={opcionesCiudad}
                placeholder={form.provincia ? "Selecciona la ciudad" : "Primero elige la provincia"}
                disabled={!opcionesCiudad.length}
              />
              {err("ciudad")}
            </Row>
            <Row label="Parroquia / Barrio" required>
              <FIn value={form.parroquia_barrio} onChange={set("parroquia_barrio")} placeholder="Ej: LA MARISCAL" />
              {err("parroquia_barrio")}
            </Row>
            <Row label="Manzana / Villa / Lote / Bloque">
              <FIn value={form.manzana_villa} onChange={set("manzana_villa")} placeholder="Ej: Mz. 4 Villa 12" />
            </Row>
            <Row label="Referencia de cómo llegar">
              <textarea
                className="nv-textarea"
                value={form.referencia_ubicacion}
                onChange={set("referencia_ubicacion")}
                placeholder="Ej: Frente al parque, casa amarilla con reja negra…"
                rows={2}
              />
            </Row>
            <Row label="Coordenadas GPS">
              <textarea
                className="nv-textarea"
                value={form.coordenadas_gps}
                onChange={set("coordenadas_gps", { preserveCase: true })}
                placeholder="Escribe coordenadas, un enlace de Google Maps o cualquier referencia GPS"
                rows={2}
              />
            </Row>
          </Seccion>

          {/* ── 4. Contacto ── */}
          <Seccion num={4} icon="📞" label="Contacto">
            <Row label="Teléfono celular" required>
              <FIn type="tel" value={form.telf_celular_pin} onChange={set("telf_celular_pin")} placeholder="09XXXXXXXX" />
              {err("telf_celular_pin")}
            </Row>
            <Row label="Celular para instalación">
              <FIn type="tel" value={form.telf_instalacion} onChange={set("telf_instalacion")} placeholder="09XXXXXXXX (puede ser diferente)" />
            </Row>
            <Row label="Correo electrónico" required>
              <FIn type="email" value={form.email_cliente} onChange={set("email_cliente")} placeholder="CORREO@EJEMPLO.COM" />
              {err("email_cliente")}
            </Row>
          </Seccion>

          {/* ── 5. Plan y pago ── */}
          <Seccion num={5} icon="📡" label="Plan y forma de pago">
            {hayCatalogo && vigenciaCat && (
              <Row label="Lista de precios vigente">
                <div className="nv-auto">📅 {vigenciaCat}</div>
              </Row>
            )}
            {!hayCatalogo && (
              <Row label="Lista de precios">
                <div style={{ fontSize: 12, color: "#991B1B", fontWeight: 700, background: "#FEF2F2", border: "1px solid #FCA5A5", borderRadius: 8, padding: "8px 12px" }}>
                  ⚠️ Aún no se ha cargado la lista de precios del mes. Pide al administrador subir el Excel en "Catálogo de planes" para poder seleccionar planes y precios.
                </div>
              </Row>
            )}
            <Row label="Forma de pago" required>
              <FSel value={form.forma_pago} onChange={set("forma_pago")} options={FORMAS_PAGO} />
              {form.forma_pago === "EFECTIVO" && (
                <span style={{ fontSize: 11, color: "#A07850", fontWeight: 600 }}>
                  ℹ️ Con EFECTIVO no aplica precio promocional (solo tarjeta de crédito o cuenta).
                </span>
              )}
              {err("forma_pago")}
            </Row>
            <Row label="Tipo de plan" required>
              <Chips value={form.tipo_plan} onChange={set("tipo_plan")} options={TIPOS_PLAN} />
              {err("tipo_plan")}
            </Row>

            {form.tipo_plan === SOLO_ADICIONAL ? (
              /* Venta de solo servicio adicional: el asesor describe lo que pide el cliente */
              <>
                <Row label="Servicio adicional solicitado" required>
                  <FIn value={form.servicio_adicional} onChange={set("servicio_adicional")}
                    placeholder="Ej: Netlife Defense, Assistance PRO, Extender Dual Band…" />
                </Row>
                <Row label="Detalle / observación del servicio">
                  <FIn value={form.plan_contratado_final} onChange={set("plan_contratado_final")}
                    placeholder="Ej: se añade a plan existente del cliente" />
                </Row>
                <Row label="Precio regular (sin impuestos)">
                  <FIn value={form.precio_regular_sin_imp} onChange={set("precio_regular_sin_imp")} placeholder="Ej: 4,99" />
                </Row>
                <Row label="Precio regular (con impuestos)">
                  <FIn value={form.precio_regular} onChange={set("precio_regular")} placeholder="Ej: 5,74" />
                </Row>
              </>
            ) : (
              <>
                <Row label="Plan contratado (detalle)">
                  <FSel value={form.plan_contratado_final} onChange={set("plan_contratado_final", { preserveCase: true })}
                    options={planesDelTipo}
                    placeholder={!form.tipo_plan ? "Primero elige el tipo de plan"
                      : planesDelTipo.length ? "Selecciona el plan…" : "Sin planes cargados (falta el Excel del mes)"} />
                </Row>
                <Row label="Servicio empaquetado">
                  <FSel value={form.servicios_digitales} onChange={set("servicios_digitales", { preserveCase: true })}
                    options={empaquetadosDelPlan}
                    placeholder={!form.plan_contratado_final ? "Primero selecciona el plan"
                      : empaquetadosDelPlan.length ? "Selecciona el empaquetado…" : "Sin opciones cargadas"} />
                </Row>
                {opcionSel && (opcionSel.velocidad || opcionSel.equipo || opcionSel.plan_promocion) && (
                  <Row label="Incluye">
                    <div style={{ fontSize: 12, color: "#8B5E3C", fontWeight: 600, lineHeight: 1.6 }}>
                      {opcionSel.velocidad && <div>⚡ Velocidad: {opcionSel.velocidad}</div>}
                      {opcionSel.equipo && <div>📶 Equipo: {opcionSel.equipo}</div>}
                      {opcionSel.plan_promocion && <div>🎁 Promo del plan: {opcionSel.plan_promocion}</div>}
                    </div>
                  </Row>
                )}
                <Row label="Servicio adicional (Facturados)">
                  <FIn value={form.servicio_adicional} onChange={set("servicio_adicional")}
                    placeholder="Ej: Netlife Defense, Assistance PRO…" />
                </Row>
                <Row label="Precio regular (sin impuestos)">
                  <FIn value={form.precio_regular_sin_imp} onChange={set("precio_regular_sin_imp")}
                    placeholder="Se llena automático al elegir el plan" readOnly />
                </Row>
                <Row label="Precio regular (con impuestos)">
                  <FIn value={form.precio_regular} onChange={set("precio_regular")}
                    placeholder="Se llena automático al elegir el plan" readOnly />
                </Row>
                <Row label="Precio con promoción">
                  <FIn value={form.precio_promocion} onChange={set("precio_promocion")}
                    placeholder={form.forma_pago === "EFECTIVO" ? "No aplica con EFECTIVO" : "Se llena automático según forma de pago"}
                    readOnly />
                </Row>
                <Row label="Meses con promoción">
                  <FIn value={form.meses_promocion} onChange={set("meses_promocion")}
                    placeholder="Automático (facturas con promoción)" readOnly />
                </Row>
                <Row label="% Descuento aplicado">
                  <FIn value={form.porcentaje_descuento} onChange={set("porcentaje_descuento")}
                    placeholder="Automático según forma de pago" readOnly />
                </Row>
              </>
            )}
          </Seccion>

          {/* ── 6. Cierre y origen ── */}
          <Seccion num={6} icon="✅" label="Cierre y origen de la venta">
            <Row label="Firma biométrica" required>
              <Chips
                value={form.clausulas}
                onChange={set("clausulas")}
                options={FIRMA_BIOMETRICA}
              />
              {err("clausulas")}
            </Row>
            <Row label="Origen de la venta" required>
              {origenVentaLocked ? (
                <div className="nv-auto">
                  🔒 {form.origen_venta}
                  <span style={{ fontWeight: 400, marginLeft: 4 }}>(autocompletado desde Bitrix)</span>
                </div>
              ) : (
                <FSel
                  value={form.origen_venta}
                  onChange={set("origen_venta")}
                  options={(bitrixOrigenes.length ? bitrixOrigenes : ORIGENES_FALLBACK).sort((a, b) => a.localeCompare(b))}
                  placeholder="Selecciona el origen de Bitrix"
                />
              )}
              {err("origen_venta")}
            </Row>
            <Row label="Observación de la venta">
              <textarea
                className="nv-textarea"
                value={form.observacion_venta}
                onChange={(e) => set("observacion_venta")({ target: { value: e.target.value.toUpperCase() } })}
                placeholder="NOTAS IMPORTANTES SOBRE ESTA VENTA, ACUERDOS ESPECIALES, PENDIENTES…"
                rows={3}
              />
            </Row>
          </Seccion>

          {/* ── 7. Resumen de venta (se genera automáticamente, antes de subir documentos) ── */}
          <Seccion num={7} icon="📝" label="Banco, facturación y resumen de venta">
            <Row label="Banco" required={form.forma_pago !== "EFECTIVO"}>
              <FSel
                value={form.banco}
                onChange={set("banco")}
                options={BANCOS}
                disabled={form.forma_pago === "EFECTIVO"}
                placeholder={form.forma_pago === "EFECTIVO" ? "No aplica con efectivo" : "Selecciona el banco principal"}
              />
              {err("banco")}
            </Row>
            <Row label="Tipo de cuenta" required={form.forma_pago !== "EFECTIVO"}>
              <FSel
                value={form.tipo_cuenta}
                onChange={set("tipo_cuenta")}
                options={form.forma_pago === PAGO_TC ? TIPOS_TARJETA_CREDITO : TIPOS_CUENTA_BANCARIA}
                disabled={form.forma_pago === "EFECTIVO"}
                placeholder={form.forma_pago === "EFECTIVO" ? "No aplica con efectivo" : form.forma_pago === PAGO_TC ? "Selecciona el tipo de tarjeta" : !form.banco ? "Primero selecciona el banco" : "Selecciona tipo de cuenta"}
              />
              {err("tipo_cuenta")}
              {form.forma_pago === PAGO_TC && (
                <div style={{ marginTop: 8, padding: "9px 12px", borderRadius: 8, background: "#FFF7ED", border: "1px solid #FED7AA", color: "#9A3412", fontSize: 11.5, lineHeight: 1.6 }}>
                  <strong>Guía por inicio de tarjeta:</strong> 37 American Express · 4 Visa · 5 Mastercard · 36 Diners · 65 Discover · 22 Vista Titanium.
                </div>
              )}
            </Row>
            <Row label="Ciclo de facturación" required>
              <FSel value={form.ciclo_facturacion} onChange={set("ciclo_facturacion", { preserveCase: true })} options={CICLOS_FACT} placeholder="Selecciona el ciclo de facturación" />
              <div style={{ fontSize: 11, color: "#7C3A00", marginTop: 4 }}>
                Ciclo I: del 1 al 30-31 · Ciclo II: del 8 al 7 · Ciclo III: del 15 al 14.
              </div>
              {err("ciclo_facturacion")}
            </Row>
            <Row label="Sector beneficiado">
              <Chips value={form.sector_beneficiado} onChange={set("sector_beneficiado")} options={["SI", "NO"]} />
              {form.sector_beneficiado === "SI" && (
                <FIn value={form.detalle_beneficio_sector} onChange={set("detalle_beneficio_sector")} placeholder="DETALLE DEL BENEFICIO ADICIONAL DEL SECTOR" />
              )}
              <div style={{ fontSize: 11, color: "#7C3A00", marginTop: 4 }}>
                Este beneficio es adicional e independiente de la forma de pago.
              </div>
            </Row>
            <Row label="Costo de instalación" required>
              <FIn value={form.costo_instalacion} onChange={set("costo_instalacion")} placeholder="Precio base: $145.00 + IVA" readOnly />
              {err("costo_instalacion")}
            </Row>
            <Row label="Descuento en instalación" required>
              <FIn value={form.descuento_instalacion} onChange={set("descuento_instalacion")} placeholder="Automático según forma de pago" readOnly />
              {err("descuento_instalacion")}
            </Row>
            <Row label="Beneficios adicionales">
              <textarea
                className="nv-textarea"
                value={form.beneficios_adicionales}
                onChange={(e) => set("beneficios_adicionales")({ target: { value: e.target.value.toUpperCase() } })}
                placeholder={"UN BENEFICIO POR LÍNEA, EJ:\n3 DISPOSITIVOS CON LICENCIA KASPERSKY SIN COSTO"}
                rows={2}
              />
            </Row>
            <Row label="Beneficios de Ley" required>
              <Chips value={aplicaDescuento3raEdad ? "SI" : "NO"} onChange={() => { }} options={BENEFICIOS_LEY} disabledOptions={BENEFICIOS_LEY} />
              <div style={{ fontSize: 11, color: "#7C3A00", marginTop: 4 }}>
                Se define automáticamente según el descuento de tercera edad.
              </div>
              {err("beneficios_de_ley")}
            </Row>
            <Row label="Plazo del contrato (meses)" required>
              <FIn value={form.plazo_contrato_meses} onChange={set("plazo_contrato_meses")} placeholder="36" />
              {err("plazo_contrato_meses")}
            </Row>
            <Row label="Resumen de venta (auto-generado)">
              <textarea
                className="nv-textarea"
                value={form.resumen_venta}
                onChange={(e) => { setResumenEditado(true); set("resumen_venta")(e); }}
                rows={10}
                style={{ fontFamily: "monospace", fontSize: 12 }}
              />
              <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginTop: 8 }}>
                <button
                  type="button"
                  className="nv-btn-reset"
                  style={{ marginTop: 0, width: "auto", padding: "8px 16px" }}
                  onClick={() => {
                    setForm(f => ({ ...f, resumen_venta: generarResumenVenta(f, user, opcionSel) }));
                    setResumenEditado(false);
                  }}
                >
                  🔄 Regenerar automáticamente
                </button>
                <button
                  type="button"
                  className="nv-btn-reset"
                  style={{ marginTop: 0, width: "auto", padding: "8px 16px" }}
                  onClick={refrescarResumen}
                  disabled={refrescando}
                >
                  {refrescando ? "Refrescando…" : "♻️ Refrescar"}
                </button>
                <button
                  type="button"
                  className="nv-btn-reset"
                  style={{ marginTop: 0, width: "auto", padding: "8px 16px" }}
                  onClick={copiarResumen}
                >
                  {copiado ? "✅ Copiado" : "📋 Copiar"}
                </button>
              </div>
            </Row>
            <Row label="Foto cartel">
              <FotoCartel form={form} />
            </Row>
          </Seccion>

          {/* ── 8. Documentos ── */}
          <Seccion num={8} icon="📎" label="Documentos de respaldo">
            <Row label="Cédula (frontal) · opcional">
              <FileUpload label="cédula frontal" value={form.foto_cedula_frontal} uploading={uploading.foto_cedula_frontal}
                error={uploadErr.foto_cedula_frontal} onRetry={() => reintentarSubida("foto_cedula_frontal")}
                onPick={(file) => subirArchivo("foto_cedula_frontal", file)} />
            </Row>
            <Row label="Cédula (trasera) · opcional">
              <FileUpload label="cédula trasera" value={form.foto_cedula_trasera} uploading={uploading.foto_cedula_trasera}
                error={uploadErr.foto_cedula_trasera} onRetry={() => reintentarSubida("foto_cedula_trasera")}
                onPick={(file) => subirArchivo("foto_cedula_trasera", file)} />
            </Row>
            <Row label="Foto carnet · opcional">
              <FileUpload label="foto carnet" value={form.foto_carnet} uploading={uploading.foto_carnet}
                error={uploadErr.foto_carnet} onRetry={() => reintentarSubida("foto_carnet")}
                onPick={(file) => subirArchivo("foto_carnet", file)} />
            </Row>
            <Row label="Resumen firmado / foto resumen · opcional">
              <FileUpload label="resumen" value={form.archivo_resumen} uploading={uploading.archivo_resumen}
                error={uploadErr.archivo_resumen} onRetry={() => reintentarSubida("archivo_resumen")}
                onPick={(file) => subirArchivo("archivo_resumen", file)} />
            </Row>
            {aplicaDescuento3raEdad && (
              <Row label="Planilla · opcional">
                <FileUpload label="planilla" value={form.archivo_planilla} uploading={uploading.archivo_planilla}
                  error={uploadErr.archivo_planilla} onRetry={() => reintentarSubida("archivo_planilla")}
                  onPick={(file) => subirArchivo("archivo_planilla", file)} />
              </Row>
            )}
            {form.tipo_cliente === "JURÍDICO" && form.tipo_documento === "RUC EMPRESA" && (
              <>
                <Row label="Nombramiento · opcional">
                  <FileUpload label="nombramiento" value={form.archivo_nombramiento} uploading={uploading.archivo_nombramiento}
                    error={uploadErr.archivo_nombramiento} onRetry={() => reintentarSubida("archivo_nombramiento")}
                    onPick={(file) => subirArchivo("archivo_nombramiento", file)} />
                </Row>
                <Row label="Registro mercantil · opcional">
                  <FileUpload label="registro mercantil" value={form.archivo_registro_mercantil} uploading={uploading.archivo_registro_mercantil}
                    error={uploadErr.archivo_registro_mercantil} onRetry={() => reintentarSubida("archivo_registro_mercantil")}
                    onPick={(file) => subirArchivo("archivo_registro_mercantil", file)} />
                </Row>
              </>
            )}
            {form.tipo_cliente === "NATURAL" &&
              ["RUC PERSONAL", "RUC EMPRESA"].includes(form.tipo_documento) && (
                <Row label="RUC · opcional">
                  <FileUpload
                    label="RUC"
                    value={form.archivo_ruc}
                    uploading={uploading.archivo_ruc}
                    error={uploadErr.archivo_ruc}
                    onRetry={() => reintentarSubida("archivo_ruc")}
                    onPick={(file) => subirArchivo("archivo_ruc", file)}
                  />
                </Row>
              )}
            {esPlanPyme && (
              <>
                <div style={{ padding: "10px 18px", background: "#eff6ff", color: "#1e40af", fontSize: 12, fontWeight: 700 }}>
                  Documentos PYME: la cedula frontal corresponde al representante legal.
                </div>
                <Row label="RUC - opcional">
                  <FileUpload label="RUC" value={form.archivo_ruc} uploading={uploading.archivo_ruc}
                    error={uploadErr.archivo_ruc} onRetry={() => reintentarSubida("archivo_ruc")}
                    onPick={(file) => subirArchivo("archivo_ruc", file)} />
                </Row>
                <Row label="Nombramiento - opcional">
                  <FileUpload label="nombramiento" value={form.archivo_nombramiento} uploading={uploading.archivo_nombramiento}
                    error={uploadErr.archivo_nombramiento} onRetry={() => reintentarSubida("archivo_nombramiento")}
                    onPick={(file) => subirArchivo("archivo_nombramiento", file)} />
                </Row>
                <Row label="Registro mercantil - opcional">
                  <FileUpload label="registro mercantil" value={form.archivo_registro_mercantil} uploading={uploading.archivo_registro_mercantil}
                    error={uploadErr.archivo_registro_mercantil} onRetry={() => reintentarSubida("archivo_registro_mercantil")}
                    onPick={(file) => subirArchivo("archivo_registro_mercantil", file)} />
                </Row>
                <Row label="Foto cartel - opcional">
                  <FileUpload label="foto cartel" value={form.foto_cartel} uploading={uploading.foto_cartel}
                    error={uploadErr.foto_cartel} onRetry={() => reintentarSubida("foto_cartel")}
                    onPick={(file) => subirArchivo("foto_cartel", file)} />
                </Row>
              </>
            )}
          </Seccion>

          {/* ── Botones de envío ── */}
          <div className="nv-submit-wrap">
            <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 16, padding: "10px 14px", background: OP, borderRadius: 10, border: `1px solid ${OB}` }}>
              <span style={{ fontSize: 18 }}>⚡</span>
              <span style={{ fontSize: 12, color: "#7C3A00", fontWeight: 700 }}>
                <strong>CARGAR VENTA</strong> la envía como definitiva (PENDIENTE para backoffice, ya no editable).
                <strong> REGISTRAR VENTA</strong> la guarda como borrador en "Mis ventas pendientes" para completarla luego.
              </span>
            </div>
            <button className="nv-btn-submit" onClick={() => handleSubmit("CARGAR")} disabled={!!loading}>
              {loading === "CARGAR"
                ? <><div className="nv-spin" /> Cargando venta…</>
                : <><span>📤</span> Cargar venta</>
              }
            </button>
            <button
              className="nv-btn-submit"
              style={{ marginTop: 10, background: "linear-gradient(135deg, #6B7280, #9CA3AF)", boxShadow: "0 6px 24px rgba(107,114,128,.35)" }}
              onClick={() => handleSubmit("BORRADOR")} disabled={!!loading}
            >
              {loading === "BORRADOR"
                ? <><div className="nv-spin" /> Guardando borrador…</>
                : <><span>💾</span> Registrar venta (guardar como borrador)</>
              }
            </button>
            <button className="nv-btn-reset" type="button" onClick={() => { reiniciarFormulario(); window.scrollTo({ top: 0, behavior: "smooth" }); }}>
              🗑️ Limpiar formulario
            </button>
          </div>

        </div>
      </div>
    </>
  );
}
