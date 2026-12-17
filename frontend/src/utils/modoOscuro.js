// Modo oscuro del ERP: preferencia por navegador (localStorage) + clase
// "modo-oscuro" en <html>.
// Los estilos se inyectan SOLO mientras el modo oscuro está activo, así el
// modo claro no carga ni evalúa ninguna de estas reglas:
//   - styles/modoOscuro.css      → base escrita a mano (paleta, tablas, gráficos)
//   - styles/modoOscuroAuto.css  → generado por scripts/generarModoOscuro.py
import cssBase from '../styles/modoOscuro.css?inline';
import cssAuto from '../styles/modoOscuroAuto.css?inline';

const CLAVE = 'erp-modo-oscuro';
const ID_ESTILO = 'erp-modo-oscuro-css';

export function leerModoOscuro() {
  try { return localStorage.getItem(CLAVE) === '1'; } catch { return false; }
}

export function aplicarModoOscuro(activo) {
  const raiz = document.documentElement;
  raiz.classList.toggle('modo-oscuro', Boolean(activo));
  let estilo = document.getElementById(ID_ESTILO);
  if (activo && !estilo) {
    estilo = document.createElement('style');
    estilo.id = ID_ESTILO;
    estilo.textContent = `${cssBase}\n${cssAuto}`;
    document.head.appendChild(estilo);
  } else if (!activo && estilo) {
    estilo.remove();
  }
}

export function guardarModoOscuro(activo) {
  try { localStorage.setItem(CLAVE, activo ? '1' : '0'); } catch { /* sin almacenamiento */ }
  aplicarModoOscuro(activo);
}
