-- ============================================================================
-- Comisiones en dos pagos (desde diciembre 2026)
-- Ejecutar UNA vez en pgAdmin, base bddgeneral. Solo CREA dos tablas nuevas;
-- no borra ni modifica nada existente.
-- ============================================================================
BEGIN;

-- Lo que realmente se pagó en el primer pago (asegurado + 40%), por asesor y mes.
CREATE TABLE IF NOT EXISTS public.comisiones_primer_pago (
  id                    BIGSERIAL PRIMARY KEY,
  empresa               TEXT          NOT NULL,          -- NOVONET | VELSA
  mes                   TEXT          NOT NULL,          -- 'AAAA-MM' de las ventas
  usuario               TEXT          NOT NULL,
  nombre_asesor         TEXT,
  codigo_asesor         TEXT,
  ventas_regularizadas  INTEGER       NOT NULL DEFAULT 0,
  asegurado             NUMERIC(12,2) NOT NULL DEFAULT 0,
  comision              NUMERIC(12,2) NOT NULL DEFAULT 0, -- comisión calculada al cerrar
  anticipo_40           NUMERIC(12,2) NOT NULL DEFAULT 0,
  activo                BOOLEAN       NOT NULL DEFAULT true,
  cerrado_por           TEXT,
  cerrado_en            TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
  anulado_por           TEXT,
  anulado_en            TIMESTAMPTZ
);
-- Un solo cierre vigente por asesor y mes; los anulados quedan como historial.
CREATE UNIQUE INDEX IF NOT EXISTS ux_comisiones_primer_pago_activo
  ON public.comisiones_primer_pago (empresa, mes, usuario) WHERE activo;

-- Asesores nuevos de NOVONET con asegurado de $300 desde 20 ventas (se marca mes a mes).
CREATE TABLE IF NOT EXISTS public.comisiones_asesores_nuevos (
  empresa          TEXT        NOT NULL,
  mes              TEXT        NOT NULL,
  usuario          TEXT        NOT NULL,
  activo           BOOLEAN     NOT NULL DEFAULT true,
  actualizado_por  TEXT,
  actualizado_en   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (empresa, mes, usuario)
);

COMMIT;
