BEGIN;

CREATE TABLE IF NOT EXISTS public.eva_evaluacion_usuarios (
  evaluacion_id INTEGER NOT NULL REFERENCES public.eva_evaluaciones(id) ON DELETE CASCADE,
  usuario_id INTEGER NOT NULL REFERENCES public.usuarios(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (evaluacion_id, usuario_id)
);

CREATE INDEX IF NOT EXISTS idx_eva_evaluacion_usuarios_usuario
  ON public.eva_evaluacion_usuarios (usuario_id, evaluacion_id);

COMMENT ON TABLE public.eva_evaluacion_usuarios IS
  'Usuarios activos seleccionados para rendir cada evaluación';

COMMIT;
