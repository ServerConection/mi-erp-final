const normalizar = valor => String(valor || '').trim().toUpperCase();

/**
 * Las pantallas con perfil TV solo pueden consultar los indicadores de la
 * empresa asignada a su usuario. Los demás perfiles conservan su alcance
 * actual (por ejemplo, ADMINISTRADOR y TTHH pueden ser transversales).
 */
function restringirTvEmpresa(empresaPermitida) {
  const empresaEsperada = normalizar(empresaPermitida);

  return (req, res, next) => {
    const perfil = normalizar(req.user?.perfil);
    const empresa = normalizar(req.user?.empresa);

    if (perfil === 'TV' && empresa !== empresaEsperada) {
      return res.status(403).json({
        success: false,
        error: 'La cuenta TV no tiene acceso a los indicadores de esta empresa',
      });
    }

    next();
  };
}

module.exports = restringirTvEmpresa;
