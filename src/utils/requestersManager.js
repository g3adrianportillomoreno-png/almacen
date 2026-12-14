// src/utils/requestersManager.js
// Sincronizado 100% en la nube (Supabase), con respaldo local solo si no hay conexión
import { supabase } from './supabaseClient.js';

const STORAGE_KEY = 'cdm_bajas_requesters_v1';
const SUPABASE_CONFIG_ID = 'cdm_bajas_requesters_v1';
const DEFAULT_REQUESTERS = ['DANIA', 'TERESA', 'ALEJANDRA'];

let _memoryRequesters = null;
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
    console.warn('Error guardando solicitantes en la nube:', e?.message);
  }
}

export const fetchRequestersFromCloud = async () => {
  if (!isOnline()) return getRequesters();
  try {
    const { data, error } = await supabase
      .from('warehouse_map_config')
      .select('layout')
      .eq('id', SUPABASE_CONFIG_ID)
      .maybeSingle();

    if (!error && Array.isArray(data?.layout?.items) && data.layout.items.length > 0) {
      _memoryRequesters = data.layout.items;
      _cloudLoaded = true;
      if (typeof localStorage !== 'undefined') {
        localStorage.removeItem(STORAGE_KEY);
      }
      return [..._memoryRequesters];
    }
  } catch (e) {
    console.warn('Error cargando solicitantes de la nube:', e?.message);
  }
  return getRequesters();
};

export const getRequesters = () => {
  if (!_cloudLoaded && isOnline()) {
    _cloudLoaded = true;
    fetchRequestersFromCloud().catch(() => {});
  }
  if (Array.isArray(_memoryRequesters) && _memoryRequesters.length > 0) {
    return [..._memoryRequesters];
  }
  try {
    if (!isOnline() && typeof localStorage !== 'undefined') {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed) && parsed.length > 0) {
          _memoryRequesters = parsed;
          return [...parsed];
        }
      }
    }
  } catch {}
  return [...DEFAULT_REQUESTERS];
};

export const addRequester = (name) => {
  if (!name || !name.trim()) return getRequesters();
  const cleanName = name.trim().toUpperCase();
  const current = getRequesters();
  if (current.includes(cleanName)) return current;
  const updated = [...current, cleanName];
  _memoryRequesters = updated;
  persistToCloud(updated);
  return updated;
};

export const removeRequester = (name) => {
  if (!name) return getRequesters();
  const cleanName = name.trim().toUpperCase();
  const current = getRequesters();
  const updated = current.filter(n => n !== cleanName);
  const finalList = updated.length > 0 ? updated : [...DEFAULT_REQUESTERS];
  _memoryRequesters = finalList;
  persistToCloud(finalList);
  return finalList;
};
