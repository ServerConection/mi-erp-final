function normalizarFormaPago(valor) {
  return String(valor || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

function esPagoTarjeta(valor) {
  return normalizarFormaPago(valor).includes('TARJETA DE CREDITO');
}

function esPagoTarjetaSql(columna) {
  if (!/^[a-zA-Z_][a-zA-Z0-9_.]*$/.test(columna)) {
    throw new Error('Columna SQL de forma de pago invalida');
  }
  return `REGEXP_REPLACE(
    TRANSLATE(UPPER(BTRIM(COALESCE(${columna}::text, ''))), 'ÁÉÍÓÚÜÑ', 'AEIOUUN'),
    '[^A-Z0-9]+', ' ', 'g'
  ) LIKE '%TARJETA DE CREDITO%'`;
}

module.exports = { normalizarFormaPago, esPagoTarjeta, esPagoTarjetaSql };
