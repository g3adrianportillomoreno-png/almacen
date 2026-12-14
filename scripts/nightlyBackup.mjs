// scripts/nightlyBackup.mjs
// Respaldo nocturno desatendido para Almacén CDM (ejecutable por GitHub Actions o manualmente con Node)
import { createClient } from '@supabase/supabase-js';

const supabaseUrl = process.env.SUPABASE_URL || 'https://zlbdozidauhuekbvcmif.supabase.co';
const supabaseKey =
  process.env.SUPABASE_KEY ||
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InpsYmRvemlkYXVodWVrYnZjbWlmIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTA3NTA2MTYsImV4cCI6MjEwNjMyNjYxNn0.5rfHaJNJj3M7hjpJ8g7EdpMv157Z-mZeXeChEAv2BfM';

const supabase = createClient(supabaseUrl, supabaseKey);

async function runNightlyBackup() {
  console.log('[CDM Backup] Iniciando respaldo nocturno automático...');

  // 1. Intentar disparar la función nativa de PostgreSQL `run_nightly_cloud_backup`
  const { data: rpcId, error: rpcError } = await supabase.rpc('run_nightly_cloud_backup');
  if (!rpcError && rpcId) {
    console.log(`[CDM Backup] Respaldo ejecutado vía RPC Postgres (ID #${rpcId}).`);
    return;
  }

  console.log('[CDM Backup] RPC no disponible aún, generando instantánea vía API REST...', rpcError?.message || '');

  // 2. Fallback: recolectar tablas vía REST y guardar en system_backups (o warehouse_map_config)
  const nowIso = new Date().toISOString();
  const [checklistsRes, consumiblesRes, mapRes] = await Promise.all([
    supabase.from('checklists').select('*'),
    supabase.from('consumibles').select('*'),
    supabase.from('warehouse_map_config').select('*')
  ]);

  const checklists = checklistsRes.data || [];
  const consumibles = consumiblesRes.data || [];
  const mapConfig = mapRes.data || [];

  const summary = {
    checklistsCount: checklists.length,
    consumiblesCount: consumibles.length,
    mapConfigsCount: mapConfig.length,
    createdAt: nowIso
  };

  const payload = {
    version: '2.1-github-cron',
    exportedAt: nowIso,
    createdBy: 'Cron Nocturno GitHub',
    summary,
    checklists,
    consumibles,
    mapConfig
  };

  const { error: insertErr } = await supabase.from('system_backups').insert({
    backup_type: 'CRON_NIGHTLY',
    created_by: 'Cron Nocturno GitHub',
    summary,
    payload,
    created_at: nowIso
  });

  if (!insertErr) {
    console.log('[CDM Backup] Instantánea guardada en tabla real `system_backups`.', summary);
    return;
  }

  // Fallback si la tabla `system_backups` aún no ha sido creada en Supabase
  const { data: existingRow } = await supabase
    .from('warehouse_map_config')
    .select('layout')
    .eq('id', 'system_backups_v1')
    .maybeSingle();

  const existing = Array.isArray(existingRow?.layout) ? existingRow.layout : [];
  const lightRecord = {
    id: `cron_${Date.now()}`,
    backup_type: 'CRON_NIGHTLY',
    created_by: 'Cron Nocturno GitHub',
    summary,
    payload: { ...payload, checklists: undefined },
    created_at: nowIso
  };

  const { error: fallbackErr } = await supabase.from('warehouse_map_config').upsert({
    id: 'system_backups_v1',
    layout: [lightRecord, ...existing].slice(0, 5),
    updated_at: nowIso
  });

  if (fallbackErr) {
    throw new Error('No se pudo guardar el respaldo nocturno: ' + fallbackErr.message);
  }

  console.log('[CDM Backup] Instantánea guardada en respaldo fallback `warehouse_map_config`.', summary);
}

runNightlyBackup().catch((err) => {
  console.error('[CDM Backup] Error fatal:', err);
  process.exit(1);
});
