const express = require('express');
const { verificarToken } = require('../middleware/auth');
const { soloAdministracion, soloComisiones } = require('../shared/accesoAdministracion');
const { listar, detalle, catalogoResumen, catalogoCargar, rolListar, rolAjuste, rolPrimerPago, rolNuevo } = require('../controllers/comisiones.controller');

const router = express.Router();
router.use(verificarToken, soloComisiones);
router.get('/', listar);
router.get('/detalle', detalle);
router.get('/catalogo', catalogoResumen);
router.post('/catalogo', catalogoCargar);
router.get('/rol', rolListar);
router.put('/rol/ajuste', rolAjuste);
router.post('/rol/primer-pago', soloAdministracion, rolPrimerPago);
router.put('/rol/nuevo', soloAdministracion, rolNuevo);

module.exports = router;
