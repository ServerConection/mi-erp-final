-- Área responsable de cada evaluación (sale en el certificado de aprobación).
-- El backend también la crea solo (ADD COLUMN IF NOT EXISTS) al primer uso.
ALTER TABLE public.eva_evaluaciones
  ADD COLUMN IF NOT EXISTS area_responsable VARCHAR(120);

COMMENT ON COLUMN public.eva_evaluaciones.area_responsable IS
  'Área que da la evaluación; se muestra en el certificado de aprobación';
