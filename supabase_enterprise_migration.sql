-- ============================================================================
-- MIGRACIÓN EMPRESARIAL ALMACÉN CDM
-- Tablas reales normalizadas:
--   1. app_users              (Usuarios, PIN/contraseña hash y permisos granulares)
--   2. consumibles            (1 fila por consumible, sin colisiones JSON)
--   3. consumibles_movements  (1 fila por movimiento de ubicación)
--   4. audit_logs             (Bitácora de auditoría INMUTABLE: prohíbe UPDATE/DELETE)
--   5. system_backups         (Respaldos automáticos programados en la nube)
-- ============================================================================

-- 1. TABLA DE USUARIOS Y PERMISOS GRANULARES
CREATE TABLE IF NOT EXISTS public.app_users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  username TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'OPERADOR' CHECK (role IN ('GERENTE', 'SUPERVISOR', 'OPERADOR')),
  permissions JSONB NOT NULL DEFAULT '{
    "canUseMobileMode": true,
    "canUseOfficeMode": false,
    "canUploadMaster": false,
    "canDeleteRecords": false,
    "canEditLocations": true,
    "canRegisterBajas": true,
    "canCorrectSerials": false,
    "canManageUsers": false
  }'::jsonb,
  active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 2. TABLA NORMALIZADA DE CONSUMIBLES (1 FILA POR PRODUCTO)
CREATE TABLE IF NOT EXISTS public.consumibles (
  id BIGSERIAL PRIMARY KEY,
  clave TEXT NOT NULL UNIQUE,
  nombre TEXT NOT NULL DEFAULT '',
  categoria TEXT DEFAULT '',
  existencias INTEGER NOT NULL DEFAULT 0,
  zona TEXT DEFAULT '',
  seccion TEXT DEFAULT '',
  anaquel TEXT DEFAULT '',
  espacio TEXT DEFAULT '',
  almacen TEXT DEFAULT 'Principal',
  stock_min INTEGER NOT NULL DEFAULT 0,
  stock_max INTEGER NOT NULL DEFAULT 0,
  barcodes JSONB NOT NULL DEFAULT '[]'::jsonb,
  location_status TEXT DEFAULT 'UNCHECKED',
  previous_location JSONB DEFAULT NULL,
  last_verified_at TIMESTAMPTZ DEFAULT NULL,
  verified_by TEXT DEFAULT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_consumibles_clave ON public.consumibles (clave);
CREATE INDEX IF NOT EXISTS idx_consumibles_seccion ON public.consumibles (seccion);

-- 3. TABLA NORMALIZADA DE MOVIMIENTOS DE UBICACIÓN DE CONSUMIBLES
CREATE TABLE IF NOT EXISTS public.consumibles_movements (
  id BIGSERIAL PRIMARY KEY,
  clave TEXT NOT NULL,
  description TEXT DEFAULT '',
  barcode TEXT DEFAULT '',
  prev_location TEXT DEFAULT '',
  new_location TEXT DEFAULT '',
  movement_type TEXT NOT NULL DEFAULT 'REUBICACIÓN',
  operator TEXT NOT NULL DEFAULT 'Operador',
  batch_folio TEXT DEFAULT 'CATÁLOGO MAESTRO',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_consumibles_movements_clave ON public.consumibles_movements (clave);
CREATE INDEX IF NOT EXISTS idx_consumibles_movements_created_at ON public.consumibles_movements (created_at DESC);

-- 4. BITÁCORA DE AUDITORÍA INMUTABLE (SOLO INSERT / SELECT — PROHÍBE UPDATE Y DELETE)
CREATE TABLE IF NOT EXISTS public.audit_logs (
  id BIGSERIAL PRIMARY KEY,
  user_id TEXT DEFAULT NULL,
  user_name TEXT NOT NULL DEFAULT 'Sistema',
  user_role TEXT NOT NULL DEFAULT 'OPERADOR',
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL DEFAULT 'SYSTEM',
  entity_id TEXT DEFAULT NULL,
  old_value JSONB DEFAULT NULL,
  new_value JSONB DEFAULT NULL,
  details TEXT DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_audit_logs_created_at ON public.audit_logs (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_action ON public.audit_logs (action);
CREATE INDEX IF NOT EXISTS idx_audit_logs_user_name ON public.audit_logs (user_name);

-- Trigger de inmutabilidad: bloquea cualquier intento de modificar o borrar registros de auditoría
CREATE OR REPLACE FUNCTION public.prevent_audit_log_mutation()
RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'La bitácora de auditoría es inmutable: no se permite modificar ni eliminar registros.';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_audit_logs_no_update ON public.audit_logs;
CREATE TRIGGER trg_audit_logs_no_update
  BEFORE UPDATE OR DELETE ON public.audit_logs
  FOR EACH ROW EXECUTE FUNCTION public.prevent_audit_log_mutation();

-- 5. RESPALDOS AUTOMÁTICOS EN LA NUBE
CREATE TABLE IF NOT EXISTS public.system_backups (
  id BIGSERIAL PRIMARY KEY,
  backup_type TEXT NOT NULL DEFAULT 'AUTO_DAILY',
  created_by TEXT NOT NULL DEFAULT 'Sistema',
  summary JSONB NOT NULL DEFAULT '{}'::jsonb,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_system_backups_created_at ON public.system_backups (created_at DESC);

-- ============================================================================
-- 6. RESPALDO NOCTURNO 100% DESATENDIDO EN LA NUBE (FUNCIÓN + PG_CRON)
-- ============================================================================
-- Crea una instantánea completa de las tablas críticas en `system_backups`
-- (omitiendo password_hash por seguridad) y conserva automáticamente los últimos 30 respaldos nocturnos.
CREATE OR REPLACE FUNCTION public.run_nightly_cloud_backup()
RETURNS BIGINT
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_consumibles JSONB := '[]'::jsonb;
  v_movements JSONB := '[]'::jsonb;
  v_users JSONB := '[]'::jsonb;
  v_checklists JSONB := '[]'::jsonb;
  v_map_config JSONB := '[]'::jsonb;
  v_summary JSONB;
  v_payload JSONB;
  v_backup_id BIGINT;
BEGIN
  SELECT COALESCE(jsonb_agg(to_jsonb(c)), '[]'::jsonb) INTO v_consumibles FROM public.consumibles c;
  SELECT COALESCE(jsonb_agg(to_jsonb(m)), '[]'::jsonb) INTO v_movements FROM (
    SELECT * FROM public.consumibles_movements ORDER BY created_at DESC LIMIT 1000
  ) m;
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', u.id,
    'username', u.username,
    'display_name', u.display_name,
    'role', u.role,
    'permissions', u.permissions,
    'active', u.active,
    'created_at', u.created_at
  )), '[]'::jsonb) INTO v_users FROM public.app_users u;

  -- Tablas históricas del sistema (se capturan si existen)
  IF to_regclass('public.checklists') IS NOT NULL THEN
    EXECUTE 'SELECT COALESCE(jsonb_agg(to_jsonb(t)), ''[]''::jsonb) FROM public.checklists t' INTO v_checklists;
  END IF;

  IF to_regclass('public.warehouse_map_config') IS NOT NULL THEN
    EXECUTE 'SELECT COALESCE(jsonb_agg(to_jsonb(t)), ''[]''::jsonb) FROM public.warehouse_map_config t' INTO v_map_config;
  END IF;

  v_summary := jsonb_build_object(
    'consumiblesCount', jsonb_array_length(v_consumibles),
    'movementsCount', jsonb_array_length(v_movements),
    'usersCount', jsonb_array_length(v_users),
    'checklistsCount', jsonb_array_length(v_checklists),
    'createdAt', now()
  );

  v_payload := jsonb_build_object(
    'version', '2.1-cloud-cron',
    'exportedAt', now(),
    'createdBy', 'Cron Nocturno Supabase',
    'summary', v_summary,
    'consumibles', v_consumibles,
    'consumiblesMovements', v_movements,
    'users', v_users,
    'checklists', v_checklists,
    'warehouseMapConfig', v_map_config
  );

  INSERT INTO public.system_backups (backup_type, created_by, summary, payload)
  VALUES ('CRON_NIGHTLY', 'Cron Nocturno Supabase', v_summary, v_payload)
  RETURNING id INTO v_backup_id;

  -- Registrar evento en la bitácora inmutable
  INSERT INTO public.audit_logs (user_name, user_role, action, entity_type, entity_id, new_value, details)
  VALUES (
    'Cron Nocturno Supabase',
    'SYSTEM',
    'BACKUP_CREATED',
    'BACKUP',
    v_backup_id::text,
    v_summary,
    'Respaldo nocturno desatendido generado automáticamente en la nube.'
  );

  -- Retención automática: conservar los últimos 30 respaldos nocturnos para no llenar almacenamiento
  DELETE FROM public.system_backups
  WHERE backup_type = 'CRON_NIGHTLY'
    AND id NOT IN (
      SELECT id FROM public.system_backups
      WHERE backup_type = 'CRON_NIGHTLY'
      ORDER BY created_at DESC
      LIMIT 30
    );

  RETURN v_backup_id;
END;
$$;

-- Programación automática diaria a las 03:00 UTC (21:00 hora CDMX) vía pg_cron si la extensión está habilitada
DO $$
BEGIN
  CREATE EXTENSION IF NOT EXISTS pg_cron;
  IF EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = 'cron') THEN
    PERFORM cron.unschedule(jobid)
    FROM cron.job
    WHERE jobname = 'cdm_nightly_backup';

    PERFORM cron.schedule(
      'cdm_nightly_backup',
      '0 3 * * *',
      'SELECT public.run_nightly_cloud_backup();'
    );
  END IF;
EXCEPTION
  WHEN OTHERS THEN
    RAISE NOTICE 'pg_cron no disponible en este plan; la función public.run_nightly_cloud_backup() queda lista para ejecutarse desde GitHub Actions o manualmente.';
END;
$$;
