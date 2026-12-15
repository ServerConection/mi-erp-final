-- Tareas recurrentes laborables y calendario de feriados.
-- Idempotente: puede ejecutarse más de una vez.
BEGIN;

CREATE TABLE IF NOT EXISTS public.tar_feriados (
    fecha       DATE PRIMARY KEY,
    nombre      VARCHAR(160) NOT NULL,
    activo      BOOLEAN NOT NULL DEFAULT true,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.tar_recurrencias (
    id              BIGSERIAL PRIMARY KEY,
    clave           VARCHAR(80) NOT NULL UNIQUE,
    titulo          VARCHAR(240) NOT NULL,
    descripcion     TEXT,
    empresa         VARCHAR(20) NOT NULL CHECK (empresa IN ('NOVONET','VELSA')),
    responsable_id  INTEGER NOT NULL REFERENCES public.usuarios(id),
    solicitante_id  INTEGER NOT NULL REFERENCES public.usuarios(id),
    prioridad       VARCHAR(20) NOT NULL DEFAULT 'ALTA',
    dias_semana     SMALLINT[] NOT NULL DEFAULT ARRAY[1,2,3,4,5]::smallint[],
    hora_limite     TIME NOT NULL DEFAULT TIME '17:30',
    omitir_feriados BOOLEAN NOT NULL DEFAULT true,
    activa          BOOLEAN NOT NULL DEFAULT true,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.tar_tareas
    ADD COLUMN IF NOT EXISTS recurrencia_id BIGINT REFERENCES public.tar_recurrencias(id),
    ADD COLUMN IF NOT EXISTS fecha_ocurrencia DATE,
    ADD COLUMN IF NOT EXISTS hora_limite TIME;

CREATE UNIQUE INDEX IF NOT EXISTS uq_tar_tarea_recurrencia_dia
    ON public.tar_tareas (recurrencia_id, fecha_ocurrencia)
    WHERE recurrencia_id IS NOT NULL;

-- Se crean únicamente cuando los usuarios existen. Cada usuario es también
-- solicitante de su tarea automática, por lo que la asignación es visible.
INSERT INTO public.tar_recurrencias
    (clave, titulo, descripcion, empresa, responsable_id, solicitante_id, hora_limite)
SELECT CASE WHEN h.hora = TIME '08:30'
              THEN 'CUADRE_INDICADORES_NOVONET'
              ELSE 'CUADRE_INDICADORES_NOVONET_' || to_char(h.hora, 'HH24MI') END,
       'Cuadre de indicadores y responsables',
       'Cuadre diario de indicadores y responsables de NOVONET a las ' || to_char(h.hora, 'HH24:MI') || '.',
       'NOVONET', u.id, u.id, h.hora
  FROM public.usuarios u
 CROSS JOIN (VALUES (TIME '08:30'), (TIME '13:00'), (TIME '16:30')) AS h(hora)
 WHERE lower(u.usuario) = 'kchala' AND u.activo = 'SI'
ON CONFLICT (clave) DO UPDATE
SET responsable_id = EXCLUDED.responsable_id,
    solicitante_id = EXCLUDED.solicitante_id,
    descripcion = EXCLUDED.descripcion,
    hora_limite = EXCLUDED.hora_limite, activa = true, updated_at = now();

INSERT INTO public.tar_recurrencias
    (clave, titulo, descripcion, empresa, responsable_id, solicitante_id, hora_limite)
SELECT CASE WHEN h.hora = TIME '08:30'
              THEN 'CUADRE_INDICADORES_VELSA'
              ELSE 'CUADRE_INDICADORES_VELSA_' || to_char(h.hora, 'HH24MI') END,
       'Cuadre de indicadores y responsables',
       'Cuadre diario de indicadores y responsables de VELSA a las ' || to_char(h.hora, 'HH24:MI') || '.',
       'VELSA', u.id, u.id, h.hora
  FROM public.usuarios u
 CROSS JOIN (VALUES (TIME '08:30'), (TIME '13:00'), (TIME '16:30')) AS h(hora)
 WHERE lower(u.usuario) = 'soporteti2' AND u.activo = 'SI'
ON CONFLICT (clave) DO UPDATE
SET responsable_id = EXCLUDED.responsable_id,
    solicitante_id = EXCLUDED.solicitante_id,
    descripcion = EXCLUDED.descripcion,
    hora_limite = EXCLUDED.hora_limite, activa = true, updated_at = now();

UPDATE public.tar_tareas t
   SET hora_limite = r.hora_limite
  FROM public.tar_recurrencias r
 WHERE t.recurrencia_id = r.id
   AND t.fecha_ocurrencia >= CURRENT_DATE;

COMMIT;

