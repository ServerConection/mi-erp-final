-- Permite el estado derivado al activar una venta Jotform desde Backoffice.
ALTER TABLE public.envios_ventas DROP CONSTRAINT IF EXISTS chk_estatus_envio;
ALTER TABLE public.envios_ventas ADD CONSTRAINT chk_estatus_envio
  CHECK (estatus_envio IN (
    'BORRADOR', 'PENDIENTE', 'EN PROCESO',
    'REGULARIZADA', 'ANULADA', 'SIN NOVEDAD', 'VENTA_ACTIVA'
  )) NOT VALID;
