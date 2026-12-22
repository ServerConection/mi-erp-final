-- Historial de líneas (2026-12-21): código de cierre de WhatsApp en cada desconexión.
-- La tabla y el trigger vienen de wa_line_downtime.sql. El backend también agrega
-- la columna solo (ADD COLUMN IF NOT EXISTS) al primer uso.
ALTER TABLE public.wa_line_disconnect_events ADD COLUMN IF NOT EXISTS codigo integer;
CREATE INDEX IF NOT EXISTS idx_wa_line_disconnect_events_linea_fecha
  ON public.wa_line_disconnect_events (line_id, disconnected_at DESC);
