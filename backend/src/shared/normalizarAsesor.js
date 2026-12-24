/**
 * NORMALIZACION DE NOMBRE DE ASESOR (Novonet)
 *
 * El campo de texto libre que llega de Bitrix (bitrix_webhook_leads.responsible,
 * heredado tambien en mestra_bitrix.b_persona_responsable) a veces tiene mas
 * de una forma de escribirse para el MISMO asesor (apellido incompleto, un
 * caracter de mas/menos, etc.). Sin normalizar, las tablas de KPI por asesor
 * agrupan por ese texto tal cual y la misma persona sale como 2 filas.
 *
 * Cada variante de esta lista fue CONFIRMADA cruzando el catalogo
 * "empleados": todas las formas de escribir el nombre apuntan al mismo
 * codigo/supervisor mas reciente (ver scripts/diagnosticar_asesor_duplicado.js),
 * por eso es seguro tratarlas como la misma persona.
 *
 * Si aparece un caso nuevo, agregarlo aqui (variante en MAYUSCULAS -> nombre
 * canonico) despues de confirmarlo con el mismo script de diagnostico.
 *
 * 2026-12-15: desde la actualizacion de nombres en "usuarios" (LISTADO_NOVONET
 * _ACTUALIZADO.xlsx) llegan a la vez el nombre de Bitrix y el nombre completo
 * del ERP para el mismo asesor. Se toma como nombre oficial el del ERP
 * (usuarios), que es tambien el que usa el filtro del perfil ASESOR.
 */
const VARIANTES_ASESOR_NOVONET = {
  'CHRISTIAN PONCE': 'CHRISTIAN PATRICIO PONCE BAROJA',
  'CHRISTIAN PONCE BAROJA': 'CHRISTIAN PATRICIO PONCE BAROJA',
  'DIANA VALERIA TABANGO LANDCHIMBA': 'DIANA VALERIA TABANGO LANCHIMBA',
  'EDISON CAIZA HIDALGO': 'EDISON JOSHUA CAIZA HIDALGO',
  'GENESIS MARTINEZ OLVERA': 'GENESIS CORALIA MARTINEZ OLVERA',
  'GEOVANNY PATRICIO CARVAJAL ALMEIDA': 'GEOVANNI PATRICIO CARVAJAL ALMEIDA',
  'GERALDINE RIVERA GONZALEZ': 'DAYANA GERALDINE RIVERA GONZALEZ',
  'HILARY AYALA CRIBAN': 'HILLARY AIDE AYALA CRIBAN',
  'JOMAIRA CRISTIANA LEITON RIZZO': 'JOMAIRA CRISTINA LEITON RIZZO',
  'MONICA PILCO QUINATOA': 'MONICA ALEXANDRA PILCO QUINATOA',
  'MONICA QUILLAY GUAMAN': 'MÓNICA SOLEDAD QUILLAY GUAMAN',
  'MONICA SOLEDAD QUILLAY GUAMAN': 'MÓNICA SOLEDAD QUILLAY GUAMAN',
  'NATASHA CALERO ESTACIO': 'NATASHA MARCELA CALERO ESTACIO',
};

const VARIANTES_ASESOR_VELSA = {
  'ALISON CEPEDA': 'ALISSON ABIGAIL CEPEDA BARROSO',
  'FERNANDO TARCO': 'BYRON FERNANDO TARCO PILAGUANO',
  'SEBASTIAN ECHEVARRIA': 'SEBASTIAN ISRAEL ECHEVERRIA NEPPAS',
  'KARLA ARELLANO': 'KARLA GEOVANNA ARELLANO ARAGON',
  'KARLA GEOVANNA ARELLANO': 'KARLA GEOVANNA ARELLANO ARAGON',
  'KARLA GEOVANNA ARELLANO ARAGON': 'KARLA GEOVANNA ARELLANO ARAGON',
  'MARIBEL MONTEROS': 'MARIBEL PATRICIA MONTEROS BURGOS',
  'KARINA TORRES': 'KARINA MARICELA TORRES AMAGUAÑA',
  'KARINA MARICELA TORRES AMAGUANA': 'KARINA MARICELA TORRES AMAGUAÑA',
  'ROSSANA ALVARADO CRUZ': 'ROSSANNA MARIBEL ALVARADO CRUZ',
  'ROSSANNA ALVARADO CRUZ': 'ROSSANNA MARIBEL ALVARADO CRUZ',
  'ROSSANNA ALVARADO': 'ROSSANNA MARIBEL ALVARADO CRUZ',
  'DAMIAN VIERA': 'DAMIAN ARIEL VIERA JACOME',
  'DAMIAN ARIEL VIERA JACOME': 'DAMIAN ARIEL VIERA JACOME',
  'DAVID GUATEMAL': 'DAVID ALBERTO GUATEMAL LECHON',
  'DAVID ALBERTO GUATEMAL LECHON': 'DAVID ALBERTO GUATEMAL LECHON',
  'ALBERTO DAVID GUATEMAL LECHON': 'DAVID ALBERTO GUATEMAL LECHON',
  'BYRON VISTIN CUNEZ': 'BYRON FERNANDO VISTIN CUÑEZ',
  'BYRON FERNANDO VISTIN CUNEZ': 'BYRON FERNANDO VISTIN CUÑEZ',
  'MELANY MAYERLI GUANO SANTIN': 'MELANY MAYERLI GUAÑO SANTIN',
  'MELANY MAYERLY GUANO SANTIN': 'MELANY MAYERLI GUAÑO SANTIN',
};

// Expresion SQL: normaliza `col` (una columna o expresion de texto) a su
// nombre canonico si hace match (insensible a mayusculas/espacios) con
// alguna variante conocida; si no, lo devuelve en MAYUSCULAS y sin espacios
// sobrantes, para que "Sergio David Almeida Argoti" y "SERGIO DAVID ALMEIDA
// ARGOTI" queden como un solo asesor.
function normalizarAsesorExpr(col, empresa = 'NOVONET') {
  const esVelsa = empresa === 'VELSA';
  const variantes = esVelsa ? VARIANTES_ASESOR_VELSA : VARIANTES_ASESOR_NOVONET;
  const limpio = esVelsa
    ? `REGEXP_REPLACE(BTRIM(REPLACE(REPLACE(REPLACE(${col}::text, CHR(160), ' '), CHR(8203), ''), CHR(65279), '')), '\\s+', ' ', 'g')`
    : `TRIM(${col})`;
  const nombre = `UPPER(${limpio})`;
  const clave = esVelsa ? `TRANSLATE(${nombre}, 'ÁÉÍÓÚÜÑ', 'AEIOUUN')` : nombre;
  const casos = Object.entries(variantes)
    .map(([variante, canonico]) => `WHEN '${variante}' THEN '${canonico}'`)
    .join('\n        ');
  return `(CASE ${clave}
        ${casos}
        ELSE ${nombre}
    END)`;
}

module.exports = { normalizarAsesorExpr, VARIANTES_ASESOR_NOVONET };
