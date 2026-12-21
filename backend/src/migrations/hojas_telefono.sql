-- ============================================================================
-- Archivos Compartidos — columna TELÉFONO protegida + botón de llamada
-- (idempotente, se puede correr N veces; la aplica hojas.migracion.js al arrancar)
-- ============================================================================
--   1. Nuevo tipo de columna TELEFONO: el número se guarda completo, pero el
--      backend nunca lo devuelve al navegador (sale enmascarado).
--   2. Nueva acción LLAMADA en el historial: quién llamó a qué fila y cuándo.
-- ============================================================================

BEGIN;

ALTER TABLE public.hoj_columnas DROP CONSTRAINT IF EXISTS chk_hoj_columnas_tipo;
ALTER TABLE public.hoj_columnas ADD CONSTRAINT chk_hoj_columnas_tipo
    CHECK (tipo IN ('TEXTO', 'LISTA', 'FECHA', 'USUARIO', 'TELEFONO'));

COMMENT ON COLUMN public.hoj_columnas.tipo IS
    'TEXTO | LISTA (desplegable) | FECHA | USUARIO (asesor del ERP) | TELEFONO (enmascarado, con botón de llamada)';

ALTER TABLE public.hoj_historial DROP CONSTRAINT IF EXISTS chk_hoj_historial_accion;
ALTER TABLE public.hoj_historial ADD CONSTRAINT chk_hoj_historial_accion CHECK (accion IN (
    'CELDA_EDITADA', 'FILA_CREADA', 'FILA_ELIMINADA',
    'COLUMNA_CREADA', 'COLUMNA_EDITADA', 'COLUMNA_ELIMINADA',
    'HOJA_CREADA', 'HOJA_EDITADA', 'PERMISO_OTORGADO', 'PERMISO_REVOCADO',
    'IMPORTACION',
    'EXPORTACION', 'HOJA_ARCHIVADA', 'HOJA_DESARCHIVADA',
    -- nueva
    'LLAMADA'
));

COMMIT;
