// src/utils/dispatchersManager.js
// Sincronizado 100% en la nube (Supabase), con respaldo local solo si no hay conexión
import { supabase } from './supabaseClient.js';

const STORAGE_KEY = 'cdm_bajas_dispatchers_v1';
const SUPABASE_CONFIG_ID = 'cdm_bajas_dispatchers_v1';
const DEFAULT_DISPATCHERS = ['OPERADOR', 'ALBERTO', 'KEVIN', 'ISAAC', 'ADRIAN'];

let _memoryDispatchers = null;
let _cloudLoaded = false;

const isOnline = () => (typeof navigator !== 'undefined' ? navigator.onLine : true);

async function persistToCloud(list) {
  if (!isOnline()) {
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(list));
      }
    } catch {}
    return;
  }
  try {
    await supabase.from('warehouse_map_config').upsert({
      id: SUPABASE_CONFIG_ID,
      layout: { items: list },
      updated_at: new Date().toISOString()
    });
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(STORAGE_KEY);
    }
  } catch (e) {
    console.warn('Error guardando despachadores en la nube:', e?.message);
  }
}

export const fetchDispatchersFromCloud = async () => {
  if (!isOnline()) return getDispatchers();
  try {
    const { data, error } = await supabase
      .from('warehouse_map_config')
      .select('layout')
      .eq('id', SUPABASE_CONFIG_ID)
      .maybeSingle();

    if (!error && Array.isArray(data?.layout?.items) && data.layout.items.length > 0) {
      _memoryDispatchers = data.layout.items;
      _cloudLoaded = true;
      if (typeof localStorage !== 'undefined') {
        localStorage.removeItem(STORAGE_KEY);
      }
      return [..._memoryDispatchers];
    }
  } catch (e) {
    console.warn('Error cargando despachadores de la nube:', e?.message);
  }
  return getDispatchers();
};

export const getDispatchers = () => {
  if (!_cloudLoaded && isOnline()) {
    _cloudLoaded = true;
    fetchDispatchersFromCloud().catch(() => {});
  }
  if (Array.isArray(_memoryDispatchers) && _memoryDispatchers.length > 0) {
    return [..._memoryDispatchers];
  }
  try {
    if (!isOnline() && typeof localStorage !== 'undefined') {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed) && parsed.length > 0) {
          _memoryDispatchers = parsed;
          return [...parsed];
        }
      }
    }
  } catch {}
  return [...DEFAULT_DISPATCHERS];
};

export const addDispatcher = (name) => {
  if (!name || !name.trim()) return getDispatchers();
  const cleanName = name.trim().toUpperCase();
  const current = getDispatchers();
  if (current.includes(cleanName)) return current;
  const updated = [...current, cleanName];
  _memoryDispatchers = updated;
  persistToCloud(updated);
  return updated;
};

export const removeDispatcher = (name) => {
  if (!name) return getDispatchers();
  const cleanName = name.trim().toUpperCase();
  const current = getDispatchers();
  const updated = current.filter(n => n !== cleanName);
  const finalList = updated.length > 0 ? updated : [...DEFAULT_DISPATCHERS];
  _memoryDispatchers = finalList;
  persistToCloud(finalList);
  return finalList;
};
