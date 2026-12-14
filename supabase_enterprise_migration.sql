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
