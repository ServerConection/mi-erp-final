/* Textos legales que se aceptan en el login.
   Al cambiar cualquiera de los dos documentos, subir VERSION_LEGAL:
   el login vuelve a pedir que se marquen las casillas. */

export const VERSION_LEGAL = "1.0";

// Desactivado mientras los documentos están en revisión legal.
// Cuando se aprueben, cambiar a true y se mostrarán las dos casillas en el login.
export const MOSTRAR_LEGAL = false;
const CLAVE = "erp_legal_aceptado";

export function aceptacionGuardada() {
  try {
    const d = JSON.parse(localStorage.getItem(CLAVE) || "null");
    return d?.version === VERSION_LEGAL;
  } catch { return false; }
}

export function guardarAceptacion(usuario) {
  try {
    localStorage.setItem(CLAVE, JSON.stringify({
      version: VERSION_LEGAL, usuario, fecha: new Date().toISOString(),
    }));
  } catch { /* modo privado */ }
}

export const TERMINOS = {
  titulo: "Términos y condiciones de uso",
  secciones: [
    ["1. Objeto y aceptación", "Estos Términos regulan el acceso y uso del Sistema (NOVO CORE ERP) utilizado por NOVONET y VELSA. Al marcar la casilla de aceptación el usuario declara que los leyó y se obliga a cumplirlos. Sin aceptación no se permite el ingreso."],
    ["2. Alcance", "El Sistema es una herramienta de trabajo de uso exclusivo para las funciones laborales asignadas. Cada usuario accede solo a los módulos y datos de su perfil. Que algo sea visible no autoriza a usarlo para otros fines."],
    ["3. Credenciales", "Usuario, contraseña y códigos de verificación son personales e intransferibles. Lo que se haga con una cuenta se considera hecho por su titular. No compartas tus credenciales, usa “Recordarme” solo en tu equipo de trabajo y reporta de inmediato cualquier acceso no autorizado."],
    ["4. Usos prohibidos", "Descargar, exportar, copiar, capturar o reenviar información (clientes, leads, reportes, conversaciones, datos del personal) sin autorización; usarla para fines personales o para terceros; alterar registros para afectar metas, comisiones o indicadores; intentar acceder a módulos no autorizados; usar scripts o extensiones para extraer datos."],
    ["5. Confidencialidad", "Toda la información del Sistema es confidencial y propiedad de las Empresas. La obligación de reserva se mantiene después de terminada la relación laboral o de servicios."],
    ["6. Datos personales", "El tratamiento de datos de clientes, prospectos y colaboradores se rige por la Ley Orgánica de Protección de Datos Personales del Ecuador y por la Política de tratamiento de datos."],
    ["7. Monitoreo y registro de actividad", "Por seguridad y auditoría el Sistema registra inicios de sesión (fecha, hora, IP, navegador), acciones realizadas, conversaciones de WhatsApp abiertas y mensajes enviados, marcaciones de horario (y ubicación cuando el módulo la pida) y la actividad en plataformas integradas."],
    ["8. WhatsApp y canales de contacto", "Escribe solo a contactos con consentimiento o relación comercial vigente, usa plantillas y campañas aprobadas y no atiendas clientes desde líneas personales sin autorización."],
    ["9. Incumplimientos", "Según su gravedad: suspensión del acceso, medidas disciplinarias conforme al reglamento interno y al Código del Trabajo, y acciones civiles o penales cuando corresponda."],
    ["10. Cambios y fin del acceso", "Cada versión de estos Términos lleva número y fecha; cuando cambie, el Sistema pedirá aceptarla otra vez. El acceso termina con la relación laboral o cuando las Empresas lo decidan, y el usuario no debe conservar copias de la información."],
    ["11. Ley aplicable", "Estos Términos se rigen por las leyes de la República del Ecuador."],
  ],
};

export const POLITICA_DATOS = {
  titulo: "Política de tratamiento de datos",
  secciones: [
    ["Responsable", "NOVONET y VELSA son responsables del tratamiento de los datos personales registrados en el Sistema."],
    ["Finalidad", "Los datos de clientes y prospectos se usan para la gestión comercial, la venta y la atención de servicios. Los datos del personal se usan para la gestión laboral: horarios, asistencia, metas, comisiones y evaluaciones."],
    ["Base legal", "Ley Orgánica de Protección de Datos Personales del Ecuador: ejecución de contratos, relación laboral, consentimiento del titular e interés legítimo, según el caso."],
    ["Conservación y seguridad", "Los datos se guardan el tiempo necesario para su finalidad o el que exija la ley, con acceso restringido por perfil y registro de actividad."],
    ["Derechos", "Los titulares pueden solicitar acceso, rectificación, eliminación, oposición y portabilidad de sus datos a través del canal de contacto de las Empresas."],
  ],
};
