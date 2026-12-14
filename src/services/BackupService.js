// src/services/BackupService.js
import { supabase } from '../utils/supabaseClient.js';
import { AuthService } from './AuthService.js';
import { AuditLogService } from './AuditLogService.js';
import { ConsumiblesRepository } from './ConsumiblesRepository.js';
import { WarehouseMapController } from '../controllers/WarehouseMapController.js';

const LAST_AUTO_BACKUP_KEY = 'cdm_last_auto_backup_ts';
const SUPABASE_FALLBACK_BACKUPS_ID = 'system_backups_v1';
const AUTO_BACKUP_INTERVAL_MS = 24 * 60 * 60 * 1000; // 24 horas

/**
 * Servicio de Respaldos Automáticos y Manuales en la Nube
 */
export class BackupService {
  /**
   * Crea un respaldo completo del almacén y lo guarda en Supabase (`system_backups` o fallback)
   */
  static async createBackup({ backupType = 'MANUAL', batches = [] } = {}) {
    const user = AuthService.getCurrentUser();
    const createdBy = user?.displayName || user?.username || 'Sistema';
    const nowIso = new Date().toISOString();

    const consumibles = await ConsumiblesRepository.getAllConsumibles();
    const aliases = ConsumiblesRepository.getBarcodeAliases();
    const mapLayout = WarehouseMapController.loadMap();
    const users = await AuthService.listUsers();

    // Omitir hashes de contraseña en el payload descargable por seguridad
    const safeUsers = users.map(({ passwordHash, ...rest }) => rest);

    const masterBatches = (batches || []).filter(
      (b) => b.isMaster || b.folio === 'MAESTRO' || (b.name || '').toLowerCase().includes('inventario maestro')
    );
    const totalMasterPrinters = masterBatches.reduce((acc, b) => acc + (b.expectedSeries?.length || 0), 0);

    const summary = {
      masterPrinters: totalMasterPrinters,
      totalBatches: (batches || []).length,
      consumiblesCount: Array.isArray(consumibles) ? consumibles.length : 0,
      barcodeAliasesCount: Object.keys(aliases || {}).length,
      usersCount: safeUsers.length,
      createdAt: nowIso
    };

    const payload = {
      version: '2.0',
      exportedAt: nowIso,
      createdBy,
      summary,
      mapLayout,
      consumibles,
      barcodeAliases: aliases,
      users: safeUsers
    };

    const record = {
      id: `bkp_${Date.now()}`,
      backup_type: backupType,
      created_by: createdBy,
      summary,
      payload,
      created_at: nowIso
    };

    // 1. Intentar guardar en tabla real `system_backups`
    let savedToRealTable = false;
    try {
      const { data, error } = await supabase
        .from('system_backups')
        .insert({
          backup_type: backupType,
          created_by: createdBy,
          summary,
          payload,
          created_at: nowIso
        })
        .select('id, backup_type, created_by, summary, created_at')
        .single();

      if (!error && data) {
        savedToRealTable = true;
        record.id = data.id;
      }
    } catch {
      // fallback abajo
    }

    // 2. Fallback en warehouse_map_config (conservando últimos 3 respaldos ligeros)
    if (!savedToRealTable) {
      try {
        const { data } = await supabase
          .from('warehouse_map_config')
          .select('layout')
          .eq('id', SUPABASE_FALLBACK_BACKUPS_ID)
          .maybeSingle();

        const existing = Array.isArray(data?.layout) ? data.layout : [];
        const updated = [record, ...existing].slice(0, 3);
        await supabase.from('warehouse_map_config').upsert({
          id: SUPABASE_FALLBACK_BACKUPS_ID,
          layout: updated,
          updated_at: nowIso
        });
      } catch (e) {
        console.warn('Error guardando respaldo en fallback:', e);
      }
    }

    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(LAST_AUTO_BACKUP_KEY, String(Date.now()));
      }
    } catch {
      // ignorar
    }

    await AuditLogService.log({
      action: 'BACKUP_CREATED',
      entityType: 'BACKUP',
      entityId: String(record.id),
      newValue: summary,
      details: `Respaldo ${backupType} guardado en la nube (${summary.masterPrinters} equipos, ${summary.consumiblesCount} consumibles).`
    });

    return record;
  }

  /**
   * Ejecuta un respaldo automático en segundo plano si han pasado más de 24 horas
   */
  static async runAutoBackupIfDue(batches = []) {
    try {
      if (typeof localStorage === 'undefined') return null;
      const lastTs = Number(localStorage.getItem(LAST_AUTO_BACKUP_KEY) || 0);
      if (Date.now() - lastTs < AUTO_BACKUP_INTERVAL_MS) {
        return null;
      }
      return await this.createBackup({ backupType: 'AUTO_DAILY', batches });
    } catch {
      return null;
    }
  }

  /**
   * Lista los respaldos disponibles en la nube
   */
  static async listBackups(limit = 15) {
    try {
      const { data, error } = await supabase
        .from('system_backups')
        .select('id, backup_type, created_by, summary, created_at')
        .order('created_at', { ascending: false })
        .limit(limit);

      if (!error && Array.isArray(data)) {
        return data;
      }
    } catch {
      // fallback abajo
    }

    try {
      const { data } = await supabase
        .from('warehouse_map_config')
        .select('layout')
        .eq('id', SUPABASE_FALLBACK_BACKUPS_ID)
        .maybeSingle();

      if (Array.isArray(data?.layout)) {
        return data.layout.slice(0, limit);
      }
    } catch {
      // ignorar
    }

    return [];
  }

  /**
   * Descarga un respaldo completo en archivo JSON local
   */
  static async downloadBackupJson(backupIdOrRecord) {
    let payload = backupIdOrRecord?.payload || null;
    let createdAt = backupIdOrRecord?.created_at || new Date().toISOString();

    if (!payload && backupIdOrRecord?.id) {
      try {
        const { data } = await supabase
          .from('system_backups')
          .select('payload, created_at')
          .eq('id', backupIdOrRecord.id)
          .maybeSingle();
        if (data?.payload) {
          payload = data.payload;
          createdAt = data.created_at || createdAt;
        }
      } catch {
        // ignorar
      }
    }

    if (!payload) {
      alert('No se pudo cargar el contenido completo de este respaldo.');
      return;
    }

    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `Respaldo_Almacen_CDM_${String(createdAt).slice(0, 10)}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }
}
