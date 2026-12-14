require('dotenv').config();

const fs = require('fs');
const path = require('path');
const { Client } = require('pg');

async function main() {
  const client = new Client({
    host: process.env.DB_HOST,
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME,
    port: process.env.DB_PORT,
    ssl: { rejectUnauthorized: false },
  });

  try {
    await client.connect();
    const archivo = path.join(__dirname, '..', 'src', 'migrations', 'tareas_recurrencias_laborables.sql');
    await client.query(fs.readFileSync(archivo, 'utf8'));

    // Genera el día actual inmediatamente; el índice único evita duplicados.
    const { generarTareasRecurrentes, fechaEcuador } = require('../src/jobs/tareasRecurrentes.cron');
    const generadas = await generarTareasRecurrentes();

    const { rows } = await client.query(`
      SELECT r.clave, r.empresa, u.usuario,
             to_char(r.hora_limite, 'HH24:MI') AS hora,
             r.dias_semana, r.omitir_feriados, r.activa
        FROM public.tar_recurrencias r
        JOIN public.usuarios u ON u.id = r.responsable_id
       WHERE r.clave LIKE 'CUADRE_INDICADORES_%'
       ORDER BY r.empresa, r.hora_limite
    `);
    const { rows: tareasHoy } = await client.query(`
      SELECT t.id, t.codigo, t.empresa, u.usuario AS responsable,
             t.titulo, t.estado, t.fecha_limite,
             to_char(t.hora_limite, 'HH24:MI') AS hora_limite
        FROM public.tar_tareas t
        JOIN public.usuarios u ON u.id = t.responsable_id
       WHERE t.fecha_ocurrencia = $1::date
         AND t.recurrencia_id IS NOT NULL
       ORDER BY t.empresa
    `, [fechaEcuador()]);

    console.log(JSON.stringify({
      database: process.env.DB_NAME,
      fecha: fechaEcuador(),
      tareas_generadas_ahora: generadas.length,
      tareas_de_hoy: tareasHoy,
      recurrencias: rows,
    }, null, 2));

    // El job comparte el pool general del backend; cerrarlo permite que este
    // script puntual termine limpiamente.
    await require('../src/config/db').end();
  } finally {
    await client.end();
  }
}

main().catch(error => {
  console.error(error.message);
  process.exit(1);
});
