// src/data/ubicacionesEcuador.js
// Catálogo cerrado de provincias y cantones del Ecuador (24 provincias, 221 cantones).
// Lo usa NuevaVenta para que Provincia y Ciudad se elijan de una lista y no se
// escriban a mano (evita "GUAYAQAUI", "MANITA", ciudad en el campo provincia, etc.).
//
// "Ciudad" = cantón. Los alias son nombres con los que la gente conoce el cantón
// (su cabecera o el nombre corto). Solo sirven para el buscador; lo que se guarda
// es siempre el nombre del cantón.

export const CANTONES_POR_PROVINCIA = {
  "AZUAY": [
    "CUENCA", "CAMILO PONCE ENRÍQUEZ", "CHORDELEG", "EL PAN", "GIRÓN", "GUACHAPALA",
    "GUALACEO", "NABÓN", "OÑA", "PAUTE", "PUCARÁ", "SAN FERNANDO", "SANTA ISABEL",
    "SEVILLA DE ORO", "SÍGSIG",
  ],
  "BOLÍVAR": [
    "GUARANDA", "CALUMA", "CHILLANES", "CHIMBO", "ECHEANDÍA", "LAS NAVES", "SAN MIGUEL",
  ],
  "CAÑAR": [
    "AZOGUES", "BIBLIÁN", "CAÑAR", "DÉLEG", "EL TAMBO", "LA TRONCAL", "SUSCAL",
  ],
  "CARCHI": [
    "TULCÁN", "BOLÍVAR", "ESPEJO", "MIRA", "MONTÚFAR", "SAN PEDRO DE HUACA",
  ],
  "CHIMBORAZO": [
    "RIOBAMBA", "ALAUSÍ", "CHAMBO", "CHUNCHI", "COLTA", "CUMANDÁ", "GUAMOTE", "GUANO",
    "PALLATANGA", "PENIPE",
  ],
  "COTOPAXI": [
    "LATACUNGA", "LA MANÁ", "PANGUA", "PUJILÍ", "SALCEDO", "SAQUISILÍ", "SIGCHOS",
  ],
  "EL ORO": [
    "MACHALA", "ARENILLAS", "ATAHUALPA", "BALSAS", "CHILLA", "EL GUABO", "HUAQUILLAS",
    "LAS LAJAS", "MARCABELÍ", "PASAJE", "PIÑAS", "PORTOVELO", "SANTA ROSA", "ZARUMA",
  ],
  "ESMERALDAS": [
    "ESMERALDAS", "ATACAMES", "ELOY ALFARO", "MUISNE", "QUININDÉ", "RIOVERDE", "SAN LORENZO",
  ],
  "GALÁPAGOS": [
    "SAN CRISTÓBAL", "ISABELA", "SANTA CRUZ",
  ],
  "GUAYAS": [
    "GUAYAQUIL", "ALFREDO BAQUERIZO MORENO", "BALAO", "BALZAR", "COLIMES",
    "CORONEL MARCELINO MARIDUEÑA", "DAULE", "DURÁN", "EL EMPALME", "EL TRIUNFO",
    "GENERAL ANTONIO ELIZALDE", "ISIDRO AYORA", "LOMAS DE SARGENTILLO", "MILAGRO",
    "NARANJAL", "NARANJITO", "NOBOL", "PALESTINA", "PEDRO CARBO", "PLAYAS", "SALITRE",
    "SAMBORONDÓN", "SANTA LUCÍA", "SIMÓN BOLÍVAR", "YAGUACHI",
  ],
  "IMBABURA": [
    "IBARRA", "ANTONIO ANTE", "COTACACHI", "OTAVALO", "PIMAMPIRO", "SAN MIGUEL DE URCUQUÍ",
  ],
  "LOJA": [
    "LOJA", "CALVAS", "CATAMAYO", "CELICA", "CHAGUARPAMBA", "ESPÍNDOLA", "GONZANAMÁ",
    "MACARÁ", "OLMEDO", "PALTAS", "PINDAL", "PUYANGO", "QUILANGA", "SARAGURO",
    "SOZORANGA", "ZAPOTILLO",
  ],
  "LOS RÍOS": [
    "BABAHOYO", "BABA", "BUENA FE", "MOCACHE", "MONTALVO", "PALENQUE", "PUEBLOVIEJO",
    "QUEVEDO", "QUINSALOMA", "URDANETA", "VALENCIA", "VENTANAS", "VINCES",
  ],
  "MANABÍ": [
    "PORTOVIEJO", "24 DE MAYO", "BOLÍVAR", "CHONE", "EL CARMEN", "FLAVIO ALFARO", "JAMA",
    "JARAMIJÓ", "JIPIJAPA", "JUNÍN", "MANTA", "MONTECRISTI", "OLMEDO", "PAJÁN",
    "PEDERNALES", "PICHINCHA", "PUERTO LÓPEZ", "ROCAFUERTE", "SAN VICENTE", "SANTA ANA",
    "SUCRE", "TOSAGUA",
  ],
  "MORONA SANTIAGO": [
    "MORONA", "GUALAQUIZA", "HUAMBOYA", "LIMÓN INDANZA", "LOGROÑO", "PABLO SEXTO",
    "PALORA", "SAN JUAN BOSCO", "SANTIAGO", "SUCÚA", "TAISHA", "TIWINTZA",
  ],
  "NAPO": [
    "TENA", "ARCHIDONA", "CARLOS JULIO AROSEMENA TOLA", "EL CHACO", "QUIJOS",
  ],
  "ORELLANA": [
    "FRANCISCO DE ORELLANA", "AGUARICO", "LA JOYA DE LOS SACHAS", "LORETO",
  ],
  "PASTAZA": [
    "PASTAZA", "ARAJUNO", "MERA", "SANTA CLARA",
  ],
  "PICHINCHA": [
    "QUITO", "CAYAMBE", "MEJÍA", "PEDRO MONCAYO", "PEDRO VICENTE MALDONADO",
    "PUERTO QUITO", "RUMIÑAHUI", "SAN MIGUEL DE LOS BANCOS",
  ],
  "SANTA ELENA": [
    "SANTA ELENA", "LA LIBERTAD", "SALINAS",
  ],
  "SANTO DOMINGO DE LOS TSÁCHILAS": [
    "SANTO DOMINGO", "LA CONCORDIA",
  ],
  "SUCUMBÍOS": [
    "LAGO AGRIO", "CASCALES", "CUYABENO", "GONZALO PIZARRO", "PUTUMAYO", "SHUSHUFINDI",
    "SUCUMBÍOS",
  ],
  "TUNGURAHUA": [
    "AMBATO", "BAÑOS DE AGUA SANTA", "CEVALLOS", "MOCHA", "PATATE", "QUERO",
    "SAN PEDRO DE PELILEO", "SANTIAGO DE PÍLLARO", "TISALEO",
  ],
  "ZAMORA CHINCHIPE": [
    "ZAMORA", "CENTINELA DEL CÓNDOR", "CHINCHIPE", "EL PANGUI", "NANGARITZA", "PALANDA",
    "PAQUISHA", "YACUAMBI", "YANTZAZA",
  ],
};

export const PROVINCIAS_ECUADOR = Object.keys(CANTONES_POR_PROVINCIA);

// Nombre con el que se conoce el cantón → se muestra junto a la opción y entra en la búsqueda.
export const ALIAS_CANTON = {
  "ALFREDO BAQUERIZO MORENO": "JUJÁN",
  "GENERAL ANTONIO ELIZALDE": "BUCAY",
  "YAGUACHI": "SAN JACINTO DE YAGUACHI",
  "SAMBORONDÓN": "LA PUNTILLA",
  "ANTONIO ANTE": "ATUNTAQUI",
  "SAN MIGUEL DE URCUQUÍ": "URCUQUÍ",
  "CALVAS": "CARIAMANGA",
  "PALTAS": "CATACOCHA",
  "ESPÍNDOLA": "AMALUZA",
  "PUYANGO": "ALAMOR",
  "ELOY ALFARO": "LIMONES",
  "SUCRE": "BAHÍA DE CARÁQUEZ",
  "BOLÍVAR": "CALCETA",
  "MORONA": "MACAS",
  "FRANCISCO DE ORELLANA": "EL COCA",
  "LA JOYA DE LOS SACHAS": "SACHA",
  "PASTAZA": "PUYO",
  "MEJÍA": "MACHACHI",
  "RUMIÑAHUI": "SANGOLQUÍ",
  "PEDRO MONCAYO": "TABACUNDO",
  "LAGO AGRIO": "NUEVA LOJA",
  "BAÑOS DE AGUA SANTA": "BAÑOS",
  "SAN PEDRO DE PELILEO": "PELILEO",
  "SANTIAGO DE PÍLLARO": "PÍLLARO",
  "MONTÚFAR": "SAN GABRIEL",
  "SALCEDO": "SAN MIGUEL",
  "CHIMBO": "SAN JOSÉ DE CHIMBO",
  "SAN CRISTÓBAL": "PUERTO BAQUERIZO MORENO",
  "SANTA CRUZ": "PUERTO AYORA",
};

// Quita tildes, espacios repetidos y pasa a mayúsculas, para comparar sin
// que "Duran", "DURÁN" o " duran " cuenten como valores distintos.
export function normalizarTexto(s) {
  return String(s ?? "")
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .replace(/\s+/g, " ")
    .trim().toUpperCase();
}

// Devuelve la provincia del catálogo que coincide con el texto (sin importar tildes), o "".
export function buscarProvincia(texto) {
  const n = normalizarTexto(texto);
  if (!n) return "";
  return PROVINCIAS_ECUADOR.find(p => normalizarTexto(p) === n) || "";
}

// Devuelve el cantón de esa provincia que coincide con el texto (o con su alias), o "".
export function buscarCanton(provincia, texto) {
  const n = normalizarTexto(texto);
  if (!n) return "";
  const cantones = CANTONES_POR_PROVINCIA[provincia] || [];
  return (
    cantones.find(c => normalizarTexto(c) === n) ||
    cantones.find(c => ALIAS_CANTON[c] && normalizarTexto(ALIAS_CANTON[c]) === n) ||
    ""
  );
}
