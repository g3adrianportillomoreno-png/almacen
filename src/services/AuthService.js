// src/services/AuthService.js
import { supabase } from '../utils/supabaseClient.js';

const USERS_LOCAL_KEY = 'cdm_app_users_v1';
const SESSION_LOCAL_KEY = 'cdm_auth_session_v1';
const SUPABASE_FALLBACK_USERS_ID = 'app_users_v1';
export const SESSION_DURATION_DAYS = 30;
export const SESSION_DURATION_MS = SESSION_DURATION_DAYS * 24 * 60 * 60 * 1000; // 1 mes (30 días)

export const DEFAULT_PERMISSIONS_BY_ROLE = {
  GERENTE: {
    canUseMobileMode: true,
    canUseOfficeMode: true,
    canUploadMaster: true,
    canDeleteRecords: true,
    canEditLocations: true,
    canRegisterBajas: true,
    canCorrectSerials: true,
    canManageUsers: true
  },
  SUPERVISOR: {
    canUseMobileMode: true,
    canUseOfficeMode: true,
    canUploadMaster: false,
    canDeleteRecords: false,
    canEditLocations: true,
    canRegisterBajas: true,
    canCorrectSerials: true,
    canManageUsers: false
  },
  OPERADOR: {
    canUseMobileMode: true,
    canUseOfficeMode: false,
    canUploadMaster: false,
    canDeleteRecords: false,
    canEditLocations: true,
    canRegisterBajas: true,
    canCorrectSerials: false,
    canManageUsers: false
  }
};

export const PERMISSION_LABELS = [
  { key: 'canUseMobileMode', label: 'Abrir Modo Celular / Operador', desc: 'Acceso a la pantalla táctil de escaneo en piso' },
  { key: 'canUseOfficeMode', label: 'Abrir Modo Oficina (PC)', desc: 'Acceso a inventario maestro, mapa, recepciones y reportes' },
  { key: 'canUploadMaster', label: 'Subir / Actualizar Archivo Maestro', desc: 'Solo Gerente: integrar equipos nuevos al Inventario Maestro' },
  { key: 'canDeleteRecords', label: 'Eliminar Lotes / Equipos sin # Equipo', desc: 'Borrar recepciones de equipos/consumibles o limpiar sin # equipo' },
  { key: 'canEditLocations', label: 'Modificar Ubicaciones', desc: 'Cambiar pasillo, anaquel o espacio en equipos y consumibles' },
  { key: 'canRegisterBajas', label: 'Registrar Bajas / Salidas', desc: 'Dar de baja equipos en Modo Bajas o checklists' },
  { key: 'canCorrectSerials', label: 'Corregir Series en Checklists', desc: 'Editar un número de serie mal capturado (con bandera 🚩)' },
  { key: 'canManageUsers', label: 'Panel de Administración', desc: 'Crear/editar usuarios, permisos, ver auditoría y respaldos' }
];

/**
 * Hash determinístico SHA-256 con fallback seguro si crypto.subtle no está disponible (HTTP local)
 */
export async function hashPassword(plainText) {
  const raw = `cdm_almacen_salt_v1::${String(plainText || '')}`;
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    try {
      const encoded = new TextEncoder().encode(raw);
      const buf = await crypto.subtle.digest('SHA-256', encoded);
      return Array.from(new Uint8Array(buf))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
    } catch {
      // fallback abajo
    }
  }
  // Fallback FNV-1a / determinístico para entornos HTTP sin crypto.subtle
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < raw.length; i++) {
    const c = raw.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ (c + i), 0x85ebca6b) >>> 0;
  }
  return `fnv_${h1.toString(16).padStart(8, '0')}_${h2.toString(16).padStart(8, '0')}`;
}

function normalizeUserRecord(u) {
  if (!u) return null;
  const role = ['GERENTE', 'SUPERVISOR', 'OPERADOR'].includes(u.role) ? u.role : 'OPERADOR';
  const basePerms = DEFAULT_PERMISSIONS_BY_ROLE[role] || DEFAULT_PERMISSIONS_BY_ROLE.OPERADOR;
  return {
    id: u.id || `usr_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    username: String(u.username || '').trim().toLowerCase(),
    displayName: u.display_name || u.displayName || u.username || 'Usuario',
    passwordHash: u.password_hash || u.passwordHash || '',
    role,
    permissions: { ...basePerms, ...(u.permissions || {}) },
    active: u.active !== false,
    createdAt: u.created_at || u.createdAt || new Date().toISOString(),
    updatedAt: u.updated_at || u.updatedAt || new Date().toISOString()
  };
}

export class AuthService {
  static async createDefaultAdmin() {
    const adminHash = await hashPassword('Cdm2003@');
    return normalizeUserRecord({
      id: '00000000-0000-4000-8000-000000000001',
      username: 'admin',
      displayName: 'Gerente / Administrador',
      passwordHash: adminHash,
      role: 'GERENTE',
      permissions: { ...DEFAULT_PERMISSIONS_BY_ROLE.GERENTE },
      active: true
    });
  }

  static getLocalUsers() {
    try {
      if (typeof localStorage === 'undefined') return [];
      const raw = localStorage.getItem(USERS_LOCAL_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed.map(normalizeUserRecord).filter(Boolean) : [];
    } catch {
      return [];
    }
  }

  static saveLocalUsers(users) {
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(USERS_LOCAL_KEY, JSON.stringify(users));
      }
    } catch {
      // ignorar
    }
  }

  /**
   * Carga todos los usuarios desde la tabla real `app_users` en Supabase (con fallback a warehouse_map_config)
   * Garantiza que siempre exista el usuario Administrador inicial (admin / Cdm2003@).
   */
  static async listUsers() {
    let users = [];
    let usingRealTable = false;

    // 1. Intentar tabla real app_users en Supabase
    try {
      const { data, error } = await supabase
        .from('app_users')
        .select('*')
        .order('created_at', { ascending: true });

      if (!error && Array.isArray(data)) {
        usingRealTable = true;
        users = data.map(normalizeUserRecord).filter(Boolean);
      }
    } catch {
      // fallback abajo
    }

    // 2. Fallback a warehouse_map_config si app_users aún no existe en Supabase
    if (!usingRealTable) {
      try {
        const { data } = await supabase
          .from('warehouse_map_config')
          .select('layout')
          .eq('id', SUPABASE_FALLBACK_USERS_ID)
          .maybeSingle();

        if (Array.isArray(data?.layout) && data.layout.length > 0) {
          users = data.layout.map(normalizeUserRecord).filter(Boolean);
        }
      } catch {
        // fallback local
      }
    }

    if (users.length === 0) {
      users = this.getLocalUsers();
    }

    // Asegurar que exista al menos un administrador (admin / Cdm2003@)
    const hasAdmin = users.some((u) => u.role === 'GERENTE' && u.active);
    if (!hasAdmin) {
      const defaultAdmin = await this.createDefaultAdmin();
      users = [defaultAdmin, ...users.filter((u) => u.username !== 'admin')];
      await this.persistUsersList(users, usingRealTable ? defaultAdmin : null);
    }

    this.saveLocalUsers(users);
    return users;
  }

  static isValidUuid(val) {
    return typeof val === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val);
  }

  /**
   * Migra usuarios guardados previamente en el respaldo `warehouse_map_config` (`app_users_v1`)
   * hacia la tabla real `app_users` sin sobreescribir los usuarios que ya existan en `app_users`.
   */
  static async migrateLegacyUsersToRealTable() {
    try {
      const [{ data: existingRows, error: exErr }, { data: legacyDoc }] = await Promise.all([
        supabase.from('app_users').select('username'),
        supabase.from('warehouse_map_config').select('layout').eq('id', SUPABASE_FALLBACK_USERS_ID).maybeSingle()
      ]);
      if (exErr) return { migratedCount: 0 };

      const existingSet = new Set((existingRows || []).map((r) => String(r.username || '').toLowerCase()));
      const legacyUsers = Array.isArray(legacyDoc?.layout)
        ? legacyDoc.layout.map(normalizeUserRecord).filter(Boolean)
        : [];

      const missing = legacyUsers.filter((u) => u.username && !existingSet.has(u.username.toLowerCase()));
      if (missing.length === 0) return { migratedCount: 0 };

      const rowsToInsert = missing.map((u) => {
        const row = {
          username: u.username,
          display_name: u.displayName,
          password_hash: u.passwordHash,
          role: u.role,
          permissions: u.permissions,
          active: u.active,
          updated_at: new Date().toISOString()
        };
        if (this.isValidUuid(u.id)) {
          row.id = u.id;
        }
        return row;
      });

      const { error: insErr } = await supabase.from('app_users').upsert(rowsToInsert, { onConflict: 'username' });
      if (insErr) throw insErr;
      return { migratedCount: rowsToInsert.length, migratedNames: missing.map((u) => u.displayName) };
    } catch (err) {
      console.warn('Error migrando usuarios legacy a app_users:', err);
      return { migratedCount: 0 };
    }
  }

  static async persistUsersList(users, singleUpsertUser = null) {
    this.saveLocalUsers(users);

    // 1. Intentar tabla real app_users
    try {
      const rows = (singleUpsertUser ? [singleUpsertUser] : users).map((u) => ({
        id: u.id,
        username: u.username,
        display_name: u.displayName,
        password_hash: u.passwordHash,
        role: u.role,
        permissions: u.permissions,
        active: u.active,
        updated_at: new Date().toISOString()
      }));
      const { error } = await supabase.from('app_users').upsert(rows, { onConflict: 'username' });
      if (!error) return true;
    } catch {
      // fallback abajo
    }

    // 2. Fallback a warehouse_map_config
    try {
      await supabase.from('warehouse_map_config').upsert({
        id: SUPABASE_FALLBACK_USERS_ID,
        layout: users,
        updated_at: new Date().toISOString()
      });
    } catch (e) {
      console.warn('Error sincronizando usuarios:', e);
    }
    return false;
  }

  /**
   * Inicia sesión ÚNICAMENTE con el PIN / Clave de acceso:
   * Reconoce automáticamente qué usuario es, su rol y sus permisos.
   */
  static async loginByPin(rawPin) {
    const pwd = String(rawPin || '').trim();
    if (!pwd) {
      return { success: false, message: 'Ingresa tu PIN o clave de acceso.' };
    }

    const users = await this.listUsers();
    const candidateHash = await hashPassword(pwd);

    const user = users.find((u) => {
      if (u.passwordHash === candidateHash) return true;
      // Fallback seguro para el administrador inicial si cambió de HTTP a HTTPS
      if (u.username === 'admin' && pwd === 'Cdm2003@' && !u.customPasswordChanged) return true;
      return false;
    });

    if (!user) {
      return { success: false, message: 'PIN o clave de acceso incorrecta.' };
    }
    if (!user.active) {
      return { success: false, message: `El usuario ${user.displayName} está desactivado. Contacta al Gerente.` };
    }

    const nowMs = Date.now();
    const sessionUser = {
      id: user.id,
      username: user.username,
      displayName: user.displayName,
      role: user.role,
      permissions: user.permissions,
      loggedInAt: new Date(nowMs).toISOString(),
      expiresAt: new Date(nowMs + SESSION_DURATION_MS).toISOString()
    };

    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(SESSION_LOCAL_KEY, JSON.stringify(sessionUser));
      }
    } catch {
      // ignorar
    }

    return { success: true, user: sessionUser };
  }

  /**
   * Inicia sesión validando usuario + contraseña/PIN (compatibilidad)
   */
  static async login(rawUsername, rawPassword) {
    if (!rawUsername && rawPassword) {
      return this.loginByPin(rawPassword);
    }
    const uname = String(rawUsername || '').trim().toLowerCase();
    const pwd = String(rawPassword || '').trim();
    if (!uname || !pwd) {
      return { success: false, message: 'Ingresa tu PIN o clave de acceso.' };
    }

    const users = await this.listUsers();
    const candidateHash = await hashPassword(pwd);

    // Permitir alias "gerente" / "administrador" para el usuario admin por comodidad
    const lookupName = (uname === 'administrador' || uname === 'gerente') ? 'admin' : uname;
    const user = users.find(
      (u) => u.username === lookupName || u.username === uname || u.displayName.toLowerCase() === uname
    );

    if (!user) {
      return { success: false, message: 'Usuario no encontrado.' };
    }
    if (!user.active) {
      return { success: false, message: 'Este usuario está desactivado. Contacta al Gerente.' };
    }

    // Validar hash (y compatibilidad para el admin maestro con Cdm2003@ si cambió entorno HTTP/HTTPS)
    const isAdminMasterFallback = user.username === 'admin' && pwd === 'Cdm2003@' && !user.customPasswordChanged;
    if (user.passwordHash !== candidateHash && !isAdminMasterFallback) {
      return { success: false, message: 'Contraseña o PIN incorrecto.' };
    }

    const nowMs = Date.now();
    const sessionUser = {
      id: user.id,
      username: user.username,
      displayName: user.displayName,
      role: user.role,
      permissions: user.permissions,
      loggedInAt: new Date(nowMs).toISOString(),
      expiresAt: new Date(nowMs + SESSION_DURATION_MS).toISOString()
    };

    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(SESSION_LOCAL_KEY, JSON.stringify(sessionUser));
      }
    } catch {
      // ignorar
    }

    return { success: true, user: sessionUser };
  }

  static getCurrentUser() {
    try {
      if (typeof localStorage === 'undefined') return null;
      const raw = localStorage.getItem(SESSION_LOCAL_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (!parsed) return null;

      // Validar vigencia de 1 mes (30 días)
      const expiresAtMs = parsed.expiresAt
        ? new Date(parsed.expiresAt).getTime()
        : (parsed.loggedInAt ? new Date(parsed.loggedInAt).getTime() + SESSION_DURATION_MS : Date.now() + SESSION_DURATION_MS);

      if (Number.isFinite(expiresAtMs) && Date.now() > expiresAtMs) {
        localStorage.removeItem(SESSION_LOCAL_KEY);
        return null;
      }

      return parsed;
    } catch {
      return null;
    }
  }

  /**
   * Refresca los permisos de la sesión actual contra la nube por si el Gerente los modificó
   */
  static async refreshCurrentSession() {
    const current = this.getCurrentUser();
    if (!current) return null;
    try {
      const users = await this.listUsers();
      const fresh = users.find((u) => u.username === current.username);
      if (!fresh || !fresh.active) {
        this.logout();
        return null;
      }
      const updated = {
        ...current,
        displayName: fresh.displayName,
        role: fresh.role,
        permissions: fresh.permissions
      };
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(SESSION_LOCAL_KEY, JSON.stringify(updated));
      }
      return updated;
    } catch {
      return current;
    }
  }

  static logout() {
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.removeItem(SESSION_LOCAL_KEY);
      }
    } catch {
      // ignorar
    }
  }

  static hasPermission(user, permKey) {
    if (!user) return false;
    if (user.role === 'GERENTE' && user.permissions?.canManageUsers !== false) {
      return user.permissions?.[permKey] !== false;
    }
    return Boolean(user.permissions?.[permKey]);
  }

  /**
   * Crear usuario nuevo con PIN único (solo Gerente)
   */
  static async createUser({ username, displayName, password, role = 'OPERADOR', permissions = null }) {
    const cleanName = String(displayName || username || '').trim();
    if (!cleanName || cleanName.length < 2) {
      throw new Error('Ingresa el nombre del usuario (mínimo 2 caracteres).');
    }
    if (!password || String(password).trim().length < 4) {
      throw new Error('El PIN o clave debe tener al menos 4 caracteres.');
    }

    const users = await this.listUsers();
    const passwordHash = await hashPassword(password.trim());

    // Garantizar que el PIN sea ÚNICO para reconocer sin ambigüedad a cada usuario
    const duplicatePin = users.find((u) => u.passwordHash === passwordHash);
    if (duplicatePin) {
      throw new Error(`Ese PIN ya está asignado a "${duplicatePin.displayName}". Usa un PIN diferente.`);
    }

    // Generar slug interno automático si no se pasó username explícito
    let baseSlug = String(username || cleanName)
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]/g, '') || `usr${Date.now()}`;
    let cleanUser = baseSlug;
    let suffix = 2;
    while (users.some((u) => u.username === cleanUser)) {
      cleanUser = `${baseSlug}${suffix++}`;
    }

    const id = (typeof crypto !== 'undefined' && crypto.randomUUID)
      ? crypto.randomUUID()
      : `usr_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

    const newUser = normalizeUserRecord({
      id,
      username: cleanUser,
      displayName: cleanName,
      passwordHash,
      role,
      permissions: permissions || { ...(DEFAULT_PERMISSIONS_BY_ROLE[role] || DEFAULT_PERMISSIONS_BY_ROLE.OPERADOR) },
      active: true
    });

    const updated = [...users, newUser];
    await this.persistUsersList(updated, newUser);
    return newUser;
  }

  /**
   * Actualizar datos, rol, permisos o estado activo de un usuario
   */
  static async updateUser(userId, patch) {
    const users = await this.listUsers();
    let updatedUser = null;

    const nextUsers = users.map((u) => {
      if (String(u.id) !== String(userId)) return u;
      updatedUser = normalizeUserRecord({
        ...u,
        ...patch,
        permissions: patch.permissions ? { ...u.permissions, ...patch.permissions } : u.permissions,
        updatedAt: new Date().toISOString()
      });
      return updatedUser;
    });

    if (!updatedUser) throw new Error('Usuario no encontrado.');

    // Proteger que siempre exista al menos un Gerente activo
    const activeAdmins = nextUsers.filter((u) => u.role === 'GERENTE' && u.active);
    if (activeAdmins.length === 0) {
      throw new Error('Debe existir al menos un Gerente/Administrador activo.');
    }

    await this.persistUsersList(nextUsers, updatedUser);
    return updatedUser;
  }

  /**
   * Cambiar PIN/contraseña de un usuario (verificando que ningún otro usuario tenga el mismo PIN)
   */
  static async changePassword(userId, newPassword) {
    if (!newPassword || String(newPassword).trim().length < 4) {
      throw new Error('El nuevo PIN o clave debe tener al menos 4 caracteres.');
    }
    const newHash = await hashPassword(newPassword.trim());
    const users = await this.listUsers();

    const duplicatePin = users.find((u) => String(u.id) !== String(userId) && u.passwordHash === newHash);
    if (duplicatePin) {
      throw new Error(`Ese PIN ya pertenece a "${duplicatePin.displayName}". Elige uno diferente.`);
    }

    let updatedUser = null;

    const nextUsers = users.map((u) => {
      if (String(u.id) !== String(userId)) return u;
      updatedUser = {
        ...u,
        passwordHash: newHash,
        customPasswordChanged: true,
        updatedAt: new Date().toISOString()
      };
      return updatedUser;
    });

    if (!updatedUser) throw new Error('Usuario no encontrado.');
    await this.persistUsersList(nextUsers, updatedUser);
    return updatedUser;
  }

  /**
   * Eliminar un usuario (protegiendo que nunca se elimine el último administrador)
   */
  static async deleteUser(userId) {
    const users = await this.listUsers();
    const target = users.find((u) => String(u.id) === String(userId));
    if (!target) throw new Error('Usuario no encontrado.');

    const remaining = users.filter((u) => String(u.id) !== String(userId));
    const activeAdmins = remaining.filter((u) => u.role === 'GERENTE' && u.active);
    if (activeAdmins.length === 0) {
      throw new Error('No puedes eliminar al último Gerente/Administrador activo.');
    }

    this.saveLocalUsers(remaining);

    // Borrar de tabla real si existe
    try {
      await supabase.from('app_users').delete().eq('id', userId);
    } catch {
      // ignorar
    }

    // Actualizar fallback
    try {
      await supabase.from('warehouse_map_config').upsert({
        id: SUPABASE_FALLBACK_USERS_ID,
        layout: remaining,
        updated_at: new Date().toISOString()
      });
    } catch {
      // ignorar
    }

    return { deleted: target, remaining };
  }

  /**
   * Verifica qué tablas reales empresariales ya están creadas en Supabase
   */
  static async checkEnterpriseTablesStatus() {
    const tables = ['app_users', 'consumibles', 'consumibles_movements', 'audit_logs', 'system_backups'];
    const status = {};
    for (const t of tables) {
      try {
        const { error } = await supabase.from(t).select('id').limit(1);
        status[t] = !error;
      } catch {
        status[t] = false;
      }
    }
    return status;
  }
}
