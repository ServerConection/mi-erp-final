const cron = require('node-cron');
const pool = require('../config/db');

const ZONA = 'America/Guayaquil';

function fechaEcuador(ahora = new Date()) {
  const partes = new Intl.DateTimeFormat('en-CA', {
    timeZone: ZONA, year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(ahora);
  const valor = Object.fromEntries(partes.map(p => [p.type, p.value]));
  return `${valor.year}-${valor.month}-${valor.day}`;
}

async function generarTareasRecurrentes(fecha = fechaEcuador()) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    // Evita que dos procesos del ERP generen el mismo lote simultáneamente.
    await client.query("SELECT pg_advisory_xact_lock(hashtext('tar_recurrencias_diarias'))");
    const { rows } = await client.query(
      `INSERT INTO public.tar_tareas
         (tipo, titulo, descripcion, empresa, solicitante_id, responsable_id,
          prioridad, fecha_solicitud, fecha_limite, hora_limite,
          recurrencia_id, fecha_ocurrencia, creado_por, actualizado_por)
       SELECT 'TAREA', r.titulo, r.descripcion, r.empresa,
              r.solicitante_id, r.responsable_id, r.prioridad,
              $1::date, $1::date, r.hora_limite, r.id, $1::date,
              r.solicitante_id, r.solicitante_id
         FROM public.tar_recurrencias r
        WHERE r.activa
          AND extract(isodow FROM $1::date)::smallint = ANY(r.dias_semana)
          AND (NOT r.omitir_feriados OR NOT EXISTS (
                SELECT 1 FROM public.tar_feriados f
                 WHERE f.fecha = $1::date AND f.activo
              ))
       ON CONFLICT (recurrencia_id, fecha_ocurrencia)
         WHERE recurrencia_id IS NOT NULL DO NOTHING
       RETURNING id, empresa, responsable_id`,
      [fecha]
    );
    await client.query('COMMIT');
    if (rows.length) console.log(`[tareas-recurrentes] ${rows.length} tarea(s) generada(s) para ${fecha}`);
    return rows;
  } catch (error) {
    await client.query('ROLLBACK');
    // Permite desplegar el código antes de aplicar la migración.
    if (error.code === '42P01' || error.code === '42703') {
      console.warn('[tareas-recurrentes] migración pendiente; no se generaron tareas');
      return [];
    }
    throw error;
  } finally {
    client.release();
  }
}

function initTareasRecurrentes() {
  generarTareasRecurrentes().catch(e => console.error('[tareas-recurrentes]', e.message));
  return cron.schedule('5 0 * * 1-5', () => {
    generarTareasRecurrentes().catch(e => console.error('[tareas-recurrentes]', e.message));
  }, { timezone: ZONA });
}

module.exports = { initTareasRecurrentes, generarTareasRecurrentes, fechaEcuador };

