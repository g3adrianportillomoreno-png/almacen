import { useState, useEffect, useMemo } from 'react';
import { ConsumiblesController } from '../controllers/ConsumiblesController.js';

// Caché ligero en memoria para respuesta instantánea al abrir múltiples impresoras
let cachedCatalogPromise = null;
let cachedCatalogData = null;

async function getConsumiblesCatalogFast() {
  if (cachedCatalogData && cachedCatalogData.length > 0) {
    return cachedCatalogData;
  }
  if (!cachedCatalogPromise) {
    cachedCatalogPromise = ConsumiblesController.loadCatalog()
      .then((items) => {
        cachedCatalogData = Array.isArray(items) ? items : [];
        return cachedCatalogData;
      })
      .catch(() => []);
  }
  return cachedCatalogPromise;
}

/**
 * Panel reutilizable de Cruce Automático: Impresora ↔ Tóners, Tambores y Tintas Compatibles
 * Muestra existencias reales y ubicación exacta (Sección / Anaquel / Espacio) de cada consumible.
 */
export default function CompatibleConsumablesPanel({ printerModel, dark = false }) {
  const [catalog, setCatalog] = useState(() => cachedCatalogData || []);
  const [loading, setLoading] = useState(!cachedCatalogData);
  const [expanded, setExpanded] = useState(true);

  useEffect(() => {
    let mounted = true;
    getConsumiblesCatalogFast().then((items) => {
      if (mounted) {
        setCatalog(items);
        setLoading(false);
      }
    });
    return () => {
      mounted = false;
    };
  }, []);

  const compatibleItems = useMemo(() => {
    if (!printerModel || catalog.length === 0) return [];
    return ConsumiblesController.findCompatibleForPrinter(printerModel, catalog);
  }, [printerModel, catalog]);

  if (!printerModel) return null;

  const formatLocation = (item) => {
    const sec = (item.seccion || '').trim();
    const anaq = (item.anaquel || '').trim();
    const esp = (item.espacio || '').trim();
    if (!sec && !anaq && !esp) return 'Sin ubicación asignada';
    const bracket = [anaq, esp].filter(Boolean).join(' - ');
    return `${sec || 'Almacén'}${bracket ? ` [${bracket}]` : ''}`;
  };

  if (dark) {
    return (
      <div className="bg-slate-950/90 border border-indigo-500/40 rounded-2xl p-3.5 text-left">
        <button
          type="button"
          onClick={() => setExpanded((prev) => !prev)}
          className="w-full flex items-center justify-between gap-2 cursor-pointer"
        >
          <div className="flex items-center gap-2">
            <span className="text-sm">🔗</span>
            <span className="text-[11px] font-black text-indigo-300 uppercase tracking-wide">
              Tóners y Consumibles Compatibles
            </span>
            {!loading && (
              <span className="bg-indigo-600/40 text-indigo-200 border border-indigo-500/40 text-[10px] font-black px-2 py-0.5 rounded-full">
                {compatibleItems.length}
              </span>
            )}
          </div>
          <span className="text-xs text-slate-400 font-bold">{expanded ? '▲' : '▼'}</span>
        </button>

        {expanded && (
          <div className="mt-2.5">
            {loading ? (
              <p className="text-[11px] text-slate-400">Buscando consumibles compatibles...</p>
            ) : compatibleItems.length === 0 ? (
              <p className="text-[11px] text-slate-400 italic">
                No se encontraron consumibles asociados al modelo <strong className="text-slate-300">{printerModel}</strong> en el catálogo.
              </p>
            ) : (
              <div className="flex flex-col gap-2 max-h-52 overflow-y-auto pr-1">
                {compatibleItems.map((item) => {
                  const stock = Number(item.existencias) || 0;
                  const typeInfo = item._typeInfo || { icon: '📦', label: 'Consumible' };
                  return (
                    <div
                      key={item.id || item.clave}
                      className="bg-slate-900 border border-slate-800 rounded-xl p-2.5 flex items-start justify-between gap-2"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="font-mono font-black text-xs text-amber-300">
                            {item.clave}
                          </span>
                          <span className="text-[10px] bg-slate-800 text-slate-300 px-1.5 py-0.5 rounded font-bold">
                            {typeInfo.icon} {typeInfo.label}
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-300 truncate mt-0.5" title={item.nombre}>
                          {item.nombre}
                        </p>
                        <div className="text-[10px] text-emerald-400 font-bold mt-1 flex items-center gap-1">
                          <span>📍</span>
                          <span>{formatLocation(item)}</span>
                        </div>
                      </div>
                      <div className="shrink-0 text-right">
                        <span
                          className={`inline-block font-mono font-black text-[11px] px-2 py-1 rounded-lg border ${
                            stock <= 0
                              ? 'bg-rose-950 text-rose-300 border-rose-700'
                              : stock <= 3
                              ? 'bg-amber-950 text-amber-300 border-amber-700'
                              : 'bg-emerald-950 text-emerald-300 border-emerald-700'
                          }`}
                        >
                          {stock <= 0 ? 'Agotado (0)' : `${stock} pzas`}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>
    );
  }

  // Versión clara (Desktop: MasterInventoryView / EquipmentReadingView)
  return (
    <div className="bg-indigo-50/60 border border-indigo-200 rounded-2xl p-3.5 text-left">
      <button
        type="button"
        onClick={() => setExpanded((prev) => !prev)}
        className="w-full flex items-center justify-between gap-2 cursor-pointer"
      >
        <div className="flex items-center gap-2">
          <span className="text-sm">🔗</span>
          <span className="text-xs font-black text-indigo-900 uppercase tracking-wide">
            Tóners y Consumibles Compatibles
          </span>
          {!loading && (
            <span className="bg-indigo-600 text-white text-[10px] font-black px-2 py-0.5 rounded-full">
              {compatibleItems.length}
            </span>
          )}
        </div>
        <span className="text-xs text-indigo-500 font-bold">{expanded ? '▲' : '▼'}</span>
      </button>

      {expanded && (
        <div className="mt-2.5">
          {loading ? (
            <p className="text-xs text-slate-500">Buscando consumibles compatibles...</p>
          ) : compatibleItems.length === 0 ? (
            <p className="text-[11px] text-slate-500 italic">
              Sin consumibles asociados en catálogo para <strong>{printerModel}</strong>.
            </p>
          ) : (
            <div className="flex flex-col gap-2 max-h-48 overflow-y-auto pr-1">
              {compatibleItems.map((item) => {
                const stock = Number(item.existencias) || 0;
                const typeInfo = item._typeInfo || { icon: '📦', label: 'Consumible' };
                return (
                  <div
                    key={item.id || item.clave}
                    className="bg-white border border-indigo-100 rounded-xl p-2.5 flex items-start justify-between gap-2 shadow-2xs"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="font-mono font-black text-xs text-slate-900">
                          {item.clave}
                        </span>
                        <span className="text-[10px] bg-slate-100 text-slate-700 px-1.5 py-0.5 rounded font-bold border border-slate-200">
                          {typeInfo.icon} {typeInfo.label}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-600 truncate mt-0.5" title={item.nombre}>
                        {item.nombre}
                      </p>
                      <div className="text-[11px] text-emerald-700 font-bold mt-1 flex items-center gap-1">
                        <span>📍</span>
                        <span>{formatLocation(item)}</span>
                      </div>
                    </div>
                    <div className="shrink-0 text-right">
                      <span
                        className={`inline-block font-mono font-black text-[11px] px-2 py-1 rounded-lg border ${
                          stock <= 0
                            ? 'bg-rose-50 text-rose-700 border-rose-200'
                            : stock <= 3
                            ? 'bg-amber-50 text-amber-800 border-amber-300'
                            : 'bg-emerald-50 text-emerald-800 border-emerald-200'
                        }`}
                      >
                        {stock <= 0 ? 'Agotado (0)' : `${stock} pzas`}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
