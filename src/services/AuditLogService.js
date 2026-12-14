// src/services/AuditLogService.js
import * as XLSX from 'xlsx';
import { supabase } from '../utils/supabaseClient.js';
import { AuthService } from './AuthService.js';

const LOCAL_AUDIT_KEY = 'cdm_audit_logs_v1';
const SUPABASE_FALLBACK_AUDIT_ID = 'audit_logs_v1';

/**
 * Bitácora de Auditoría Inmutable (Solo escritura / lectura, sin edición ni borrado)
 * Registra: quién, rol, fecha/hora, acción, entidad, valor anterior y valor nuevo.
 */
export class AuditLogService {
  static getLocalLogs() {
    try {
      if (typeof localStorage === 'undefined') return [];
      const raw = localStorage.getItem(LOCAL_AUDIT_KEY);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  static saveLocalLogs(logs) {
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(LOCAL_AUDIT_KEY, JSON.stringify(logs.slice(0, 500)));
      }
    } catch {
      // ignorar
    }
  }

  /**
   * Registra un evento inmutable en la bitácora de auditoría
   */
  static async log({
    action,
    entityType = 'SYSTEM',
    entityId = null,
    oldValue = null,
    newValue = null,
    details = '',
    user = null
  }) {
    const activeUser = user || AuthService.getCurrentUser();
    const entry = {
      id: `aud_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      user_id: activeUser?.id || null,
      user_name: activeUser?.displayName || activeUser?.username || 'Sistema',
      user_role: activeUser?.role || 'OPERADOR',
      action: String(action || 'ACTION').toUpperCase(),
      entity_type: String(entityType || 'SYSTEM').toUpperCase(),
      entity_id: entityId !== null && entityId !== undefined ? String(entityId) : null,
      old_value: oldValue,
      new_value: newValue,
      details: String(details || ''),
      created_at: new Date().toISOString()
    };

    // 1. Guardar inmediatamente en caché local (append-only)
    const local = this.getLocalLogs();
    const updatedLocal = [entry, ...local].slice(0, 500);
    this.saveLocalLogs(updatedLocal);

    // 2. Intentar insertar en la tabla real inmutable `audit_logs` de Supabase
    try {
      const { error } = await supabase.from('audit_logs').insert({
        user_id: entry.user_id,
        user_name: entry.user_name,
        user_role: entry.user_role,
        action: entry.action,
        entity_type: entry.entity_type,
        entity_id: entry.entity_id,
        old_value: entry.old_value,
        new_value: entry.new_value,
        details: entry.details,
        created_at: entry.created_at
      });
      if (!error) return entry;
    } catch {
      // fallback abajo
    }

    // 3. Fallback seguro en warehouse_map_config si la tabla audit_logs aún no se crea
    try {
      const { data } = await supabase
        .from('warehouse_map_config')
        .select('layout')
        .eq('id', SUPABASE_FALLBACK_AUDIT_ID)
        .maybeSingle();
      const cloudLogs = Array.isArray(data?.layout) ? data.layout : [];
      const merged = [entry, ...cloudLogs].slice(0, 500);
      await supabase.from('warehouse_map_config').upsert({
        id: SUPABASE_FALLBACK_AUDIT_ID,
        layout: merged,
        updated_at: entry.created_at
      });
    } catch {
      // silencioso
    }

    return entry;
  }

  /**
   * Consulta los registros más recientes de la bitácora (solo lectura)
   */
  static async fetchLogs(limit = 300) {
    // 1. Intentar tabla real `audit_logs`
    try {
      const { data, error } = await supabase
        .from('audit_logs')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(limit);

      if (!error && Array.isArray(data)) {
        this.saveLocalLogs(data);
        return data;
      }
    } catch {
      // fallback abajo
    }

    // 2. Fallback en warehouse_map_config
    try {
      const { data } = await supabase
        .from('warehouse_map_config')
        .select('layout')
        .eq('id', SUPABASE_FALLBACK_AUDIT_ID)
        .maybeSingle();

      if (Array.isArray(data?.layout) && data.layout.length > 0) {
        this.saveLocalLogs(data.layout);
        return data.layout.slice(0, limit);
      }
    } catch {
      // fallback local
    }

    return this.getLocalLogs().slice(0, limit);
  }

  /**
   * Exporta la bitácora de auditoría a un archivo Excel oficial
   */
  static exportLogsToExcel(logs = []) {
    if (!logs || logs.length === 0) {
      alert('No hay registros de auditoría para exportar.');
      return;
    }

    const rows = logs.map((l, idx) => ({
      'NO.': idx + 1,
      'FECHA Y HORA': l.created_at ? new Date(l.created_at).toLocaleString('es-MX', { hour12: true }) : '-',
      'USUARIO': l.user_name || 'Sistema',
      'ROL': l.user_role || '-',
      'ACCIÓN': l.action || '-',
      'ENTIDAD': l.entity_type || '-',
      'ID / SERIE / CLAVE': l.entity_id || '-',
      'VALOR ANTERIOR': l.old_value ? (typeof l.old_value === 'string' ? l.old_value : JSON.stringify(l.old_value)) : '-',
      'VALOR NUEVO': l.new_value ? (typeof l.new_value === 'string' ? l.new_value : JSON.stringify(l.new_value)) : '-',
      'DETALLES': l.details || '-'
    }));

    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.json_to_sheet(rows);
    ws['!cols'] = [
      { wch: 6 },
      { wch: 22 },
      { wch: 22 },
      { wch: 14 },
      { wch: 24 },
      { wch: 16 },
      { wch: 22 },
      { wch: 32 },
      { wch: 32 },
      { wch: 40 }
    ];
    XLSX.utils.book_append_sheet(wb, ws, 'BITACORA_AUDITORIA');
    const dateStr = new Date().toISOString().slice(0, 10);
    XLSX.writeFile(wb, `Bitacora_Auditoria_CDM_${dateStr}.xlsx`);
  }
}
