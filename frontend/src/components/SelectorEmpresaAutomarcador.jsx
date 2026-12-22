import { EMPRESAS_AUTOMARCADOR } from "../utils/empresaAutomarcador";

export default function SelectorEmpresaAutomarcador({ valor, onCambiar }) {
  if (!valor) return null;
  return (
    <div role="group" aria-label="Empresa" className="flex bg-slate-100 p-1 rounded-xl gap-0.5">
      {EMPRESAS_AUTOMARCADOR.map((e) => (
        <button key={e} type="button" aria-pressed={valor === e} onClick={() => onCambiar(e)}
          className={`px-3 py-1.5 rounded-lg text-xs font-black transition-all ${valor === e ? "bg-blue-600 text-white" : "text-slate-600 hover:bg-slate-200"}`}>{e}</button>
      ))}
    </div>
  );
}
