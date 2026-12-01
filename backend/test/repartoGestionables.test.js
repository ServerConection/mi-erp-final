const test = require('node:test');
const assert = require('node:assert/strict');
const { elegirAsesor, normalizarNombre, obtenerDealParaValidacion } = require('../src/shared/repartoGestionables');

// Simula N leads entrando uno tras otro y devuelve el orden de asignación.
const simular = (asesores, n) => {
  const estado = asesores.map((a) => ({ ...a, asignados: a.asignados || 0, ultimaAsignacion: null }));
  const orden = [];
  for (let i = 0; i < n; i++) {
    const g = elegirAsesor(estado);
    if (!g) { orden.push(null); continue; }
    g.asignados += 1;
    g.ultimaAsignacion = new Date(2026, 0, 1, 8, 0, i);
    orden.push(g.nombre);
  }
  return { orden, estado };
};

test('ejemplo de Bryan: ronda por ronda, Kevin sale al llenar su cupo', () => {
  const { orden } = simular([
    { nombre: 'BRYAN PINEDA', permitidos: 4 },
    { nombre: 'CARLOS ALBERTO', permitidos: 3 },
    { nombre: 'KEVIN CHALA', permitidos: 1 },
  ], 9);
  // Ronda 1: los 3 (cualquier orden)
  assert.deepEqual([...orden.slice(0, 3)].sort(), ['BRYAN PINEDA', 'CARLOS ALBERTO', 'KEVIN CHALA']);
  // Ronda 2: Bryan y Carlos (Kevin ya no)
  assert.deepEqual([...orden.slice(3, 5)].sort(), ['BRYAN PINEDA', 'CARLOS ALBERTO']);
  // Ronda 3: Bryan y Carlos
  assert.deepEqual([...orden.slice(5, 7)].sort(), ['BRYAN PINEDA', 'CARLOS ALBERTO']);
  // Ronda 4: solo Bryan; luego nadie tiene cupo
  assert.equal(orden[7], 'BRYAN PINEDA');
  assert.equal(orden[8], null);
});

test('prioridad por menos gestionables: el que entra tarde se pone al día', () => {
  const t = (min) => new Date(Date.UTC(2026, 9, 22, 13, min));
  const c = [
    { nombre: 'A', permitidos: 20, asignados: 2, ultimaAsignacion: t(10) },
    { nombre: 'B', permitidos: 20, asignados: 2, ultimaAsignacion: t(11) },
    { nombre: 'F', permitidos: 20, asignados: 0, ultimaAsignacion: null, conexion: t(30) },
  ];
  const orden = [];
  for (let i = 0; i < 4; i++) {
    const g = elegirAsesor(c, () => 0);
    orden.push(g.nombre); g.asignados += 1; g.ultimaAsignacion = t(40 + i);
  }
  // F recibe hasta igualar (2), luego A y B por antigüedad
  assert.deepEqual(orden, ['F', 'F', 'A', 'B']);
});

test('caso pantalla 01-dic: los de 0 gestionables primero y sin repetir aunque su lead sea ATC', () => {
  const t = (h, m) => new Date(Date.UTC(2026, 11, 1, h + 5, m));
  const c = [
    { nombre: 'MELANY', permitidos: 4, asignados: 2, ultimaAsignacion: t(9, 58) },
    { nombre: 'ROSSANNA', permitidos: 4, asignados: 0, ultimaAsignacion: t(11, 0) },
    { nombre: 'EMILY', permitidos: 5, asignados: 0, ultimaAsignacion: t(11, 9) },
    { nombre: 'IVAN', permitidos: 5, asignados: 0, ultimaAsignacion: t(11, 13) },
    { nombre: 'KATHERINE', permitidos: 4, asignados: 0, ultimaAsignacion: t(11, 16) },
    { nombre: 'ANDERSON', permitidos: 5, asignados: 1, ultimaAsignacion: t(11, 17) },
  ];
  const orden = [];
  for (let i = 0; i < 6; i++) {
    const g = elegirAsesor(c, () => 0);
    orden.push(g.nombre);
    g.ultimaAsignacion = t(13, i);
    if (g.nombre !== 'ROSSANNA') g.asignados += 1; // el de Rossanna sale ATC: no suma gestionable
  }
  // Rossanna no repite enseguida: primero Emily, Iván, Katherine; luego ella (sigue en 0)
  assert.deepEqual(orden, ['ROSSANNA', 'EMILY', 'IVAN', 'KATHERINE', 'ROSSANNA', 'ROSSANNA']);
});

test('entre los que no recibieron, va primero el que se conectó antes', () => {
  const t = (min) => new Date(Date.UTC(2026, 9, 22, 13, min));
  const g = elegirAsesor([
    { nombre: 'TARDE', permitidos: 5, asignados: 0, conexion: t(20) },
    { nombre: 'TEMPRANO', permitidos: 5, asignados: 0, conexion: t(5) },
  ], () => 0);
  assert.equal(g.nombre, 'TEMPRANO');
});

test('nunca pasa el cupo permitido', () => {
  const { estado } = simular([
    { nombre: 'A', permitidos: 2 }, { nombre: 'B', permitidos: 0 }, { nombre: 'C', permitidos: 3 },
  ], 20);
  for (const a of estado) assert.ok(a.asignados <= a.permitidos, a.nombre);
});

test('normalizarNombre ignora tildes, espacios y mayúsculas', () => {
  assert.equal(normalizarNombre('  Kevin   Chalá '), 'KEVIN CHALA');
});

test('reutiliza el deal precargado de la Bolsa y conserva consulta como respaldo', async () => {
  let consultas = 0;
  const cargar = async (id) => { consultas++; return { ID: String(id), STAGE_ID: 'C19:NEW' }; };
  const precargado = { ID: '725507', STAGE_ID: 'C19:NEW' };

  assert.equal(await obtenerDealParaValidacion('725507', precargado, cargar), precargado);
  assert.equal(consultas, 0);

  const respaldo = await obtenerDealParaValidacion('725509', precargado, cargar);
  assert.equal(respaldo.ID, '725509');
  assert.equal(consultas, 1);
});
