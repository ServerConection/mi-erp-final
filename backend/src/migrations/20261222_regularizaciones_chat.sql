-- Chat de regularizaciones (Backoffice/ATC <-> asesor).
-- Aditivo: SOLO tablas nuevas. No modifica envios_ventas ni ninguna tabla existente.
-- El backend las crea solo (CREATE IF NOT EXISTS); este archivo tambien se puede
-- ejecutar a mano en pgAdmin.
CREATE TABLE IF NOT EXISTS public.reg_mensajes (
  id            BIGSERIAL PRIMARY KEY,
  venta_id      BIGINT       NOT NULL,            -- envios_ventas.id (sin FK a proposito)
  lado          VARCHAR(10)  NOT NULL CHECK (lado IN ('ATC', 'ASESOR')),
  tipo          VARCHAR(10)  NOT NULL DEFAULT 'TEXTO' CHECK (tipo IN ('TEXTO', 'EVENTO')),
  texto         TEXT         NOT NULL DEFAULT '',
  autor         VARCHAR(100) NOT NULL,
  autor_nombre  VARCHAR(200),
  creado_en     TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_reg_mensajes_venta ON public.reg_mensajes (venta_id, id);

CREATE TABLE IF NOT EXISTS public.reg_adjuntos (
  id               BIGSERIAL PRIMARY KEY,
  mensaje_id       BIGINT NOT NULL REFERENCES public.reg_mensajes(id) ON DELETE CASCADE,
  nombre           VARCHAR(255),
  storage_carpeta  VARCHAR(100) NOT NULL,
  storage_archivo  VARCHAR(255) NOT NULL,
  tipo_mime        VARCHAR(100),
  tamano_bytes     BIGINT
);
CREATE INDEX IF NOT EXISTS idx_reg_adjuntos_mensaje ON public.reg_adjuntos (mensaje_id);

-- Hasta donde leyo cada lado (para el numero rojo).
CREATE TABLE IF NOT EXISTS public.reg_lecturas (
  venta_id         BIGINT      NOT NULL,
  lado             VARCHAR(10) NOT NULL CHECK (lado IN ('ATC', 'ASESOR')),
  leido_hasta      BIGINT      NOT NULL DEFAULT 0,
  detalle_version  VARCHAR(32),                   -- md5 del motivo que vio el asesor
  actualizado_en   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (venta_id, lado)
);
