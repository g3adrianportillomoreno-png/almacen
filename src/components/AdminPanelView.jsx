// src/components/AdminPanelView.jsx
import { useState, useEffect, useMemo } from 'react';
import {
  AuthService,
  DEFAULT_PERMISSIONS_BY_ROLE,
  PERMISSION_LABELS
} from '../services/AuthService.js';
import { AuditLogService } from '../services/AuditLogService.js';
import { BackupService } from '../services/BackupService.js';
import { ConsumiblesRepository } from '../services/ConsumiblesRepository.js';
import enterpriseMigrationSql from '../../supabase_enterprise_migration.sql?raw';

export default function AdminPanelView({ currentUser, batches = [], onUserUpdated }) {
  const [activeTab, setActiveTab] = useState('USERS'); // 'USERS' | 'AUDIT' | 'BACKUPS' | 'DATABASE'

  // Estado de Usuarios
  const [users, setUsers] = useState([]);
  const [loadingUsers, setLoadingUsers] = useState(true);
  const [newUsername, setNewUsername] = useState('');
  const [newDisplayName, setNewDisplayName] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [newRole, setNewRole] = useState('OPERADOR');
  const [newPermissions, setNewPermissions] = useState({ ...DEFAULT_PERMISSIONS_BY_ROLE.OPERADOR });
  const [expandedUserId, setExpandedUserId] = useState(null);
  const [passwordModalUser, setPasswordModalUser] = useState(null);
  const [passwordModalValue, setPasswordModalValue] = useState('');

  // Estado de Bitácora de Auditoría
  const [auditLogs, setAuditLogs] = useState([]);
  const [loadingAudit, setLoadingAudit] = useState(false);
  const [auditSearch, setAuditSearch] = useState('');
  const [auditActionFilter, setAuditActionFilter] = useState('ALL');

  // Estado de Respaldos
  const [backups, setBackups] = useState([]);
  const [loadingBackups, setLoadingBackups] = useState(false);
  const [creatingBackup, setCreatingBackup] = useState(false);

  // Estado de Tablas Reales de Base de Datos
  const [tablesStatus, setTablesStatus] = useState({});
  const [migratingTables, setMigratingTables] = useState(false);

  const [toast, setToast] = useState(null);

  const showToast = (type, text) => {
    setToast({ type, text });
    setTimeout(() => setToast((prev) => (prev?.text === text ? null : prev)), 4500);
  };

  const loadUsers = async () => {
    setLoadingUsers(true);
    try {
      const list = await AuthService.listUsers();
      setUsers(list || []);
    } finally {
      setLoadingUsers(false);
    }
  };

  const loadAudit = async () => {
    setLoadingAudit(true);
    try {
      const logs = await AuditLogService.fetchLogs(300);
      setAuditLogs(logs || []);
    } finally {
      setLoadingAudit(false);
    }
  };

  const loadBackups = async () => {
    setLoadingBackups(true);
    try {
      const list = await BackupService.listBackups(15);
      setBackups(list || []);
    } finally {
      setLoadingBackups(false);
    }
  };

  const loadTablesStatus = async () => {
    const status = await AuthService.checkEnterpriseTablesStatus();
    setTablesStatus(status);
  };

  useEffect(() => {
    loadUsers();
  }, []);

  useEffect(() => {
    if (activeTab === 'AUDIT') loadAudit();
    if (activeTab === 'BACKUPS') loadBackups();
    if (activeTab === 'DATABASE') loadTablesStatus();
  }, [activeTab]);

  // Crear nuevo usuario
  const handleCreateUser = async (e) => {
    e.preventDefault();
    try {
      const created = await AuthService.createUser({
        username: newUsername,
        displayName: newDisplayName || newUsername,
        password: newPassword,
        role: newRole,
        permissions: newPermissions
      });
      await AuditLogService.log({
        action: 'CREATE_USER',
        entityType: 'USER',
        entityId: created.username,
        newValue: { displayName: created.displayName, role: created.role, permissions: created.permissions },
        details: `Usuario "${created.displayName}" (@${created.username}) creado con rol ${created.role}.`
      });
      setNewUsername('');
      setNewDisplayName('');
      setNewPassword('');
      setNewRole('OPERADOR');
      setNewPermissions({ ...DEFAULT_PERMISSIONS_BY_ROLE.OPERADOR });
      await loadUsers();
      showToast('success', `✓ Usuario "${created.displayName}" creado correctamente.`);
    } catch (err) {
      showToast('error', err.message || 'Error al crear usuario.');
    }
  };

  // Cambiar un permiso específico de un usuario
  const handleTogglePermission = async (user, permKey) => {
    const oldVal = Boolean(user.permissions?.[permKey]);
    const nextVal = !oldVal;
    try {
      const updated = await AuthService.updateUser(user.id, {
        permissions: { ...user.permissions, [permKey]: nextVal }
      });
      await AuditLogService.log({
        action: 'UPDATE_PERMISSIONS',
        entityType: 'USER',
        entityId: user.username,
        oldValue: { [permKey]: oldVal },
        newValue: { [permKey]: nextVal },
        details: `Permiso "${permKey}" ${nextVal ? 'activado' : 'bloqueado'} para ${user.displayName}.`
      });
      await loadUsers();
      if (currentUser?.username === updated.username && onUserUpdated) {
        onUserUpdated(await AuthService.refreshCurrentSession());
      }
      showToast('success', `✓ Permisos de ${user.displayName} actualizados.`);
    } catch (err) {
      showToast('error', err.message || 'No se pudo actualizar el permiso.');
    }
  };

  // Cambiar rol preset de un usuario
  const handleChangeRole = async (user, nextRole) => {
    try {
      const updated = await AuthService.updateUser(user.id, {
        role: nextRole,
        permissions: { ...(DEFAULT_PERMISSIONS_BY_ROLE[nextRole] || DEFAULT_PERMISSIONS_BY_ROLE.OPERADOR) }
      });
      await AuditLogService.log({
        action: 'UPDATE_USER_ROLE',
        entityType: 'USER',
        entityId: user.username,
        oldValue: { role: user.role },
        newValue: { role: nextRole },
        details: `Rol de ${user.displayName} cambiado de ${user.role} a ${nextRole}.`
      });
      await loadUsers();
      if (currentUser?.username === updated.username && onUserUpdated) {
        onUserUpdated(await AuthService.refreshCurrentSession());
      }
      showToast('success', `✓ Rol de ${user.displayName} actualizado a ${nextRole}.`);
    } catch (err) {
      showToast('error', err.message);
    }
  };

  // Activar / Desactivar usuario
  const handleToggleActive = async (user) => {
    try {
      await AuthService.updateUser(user.id, { active: !user.active });
      await AuditLogService.log({
        action: user.active ? 'DEACTIVATE_USER' : 'ACTIVATE_USER',
        entityType: 'USER',
        entityId: user.username,
        oldValue: { active: user.active },
        newValue: { active: !user.active },
        details: `Usuario ${user.displayName} ${user.active ? 'desactivado' : 'activado'}.`
      });
      await loadUsers();
      showToast('success', `✓ Usuario ${user.displayName} ${user.active ? 'desactivado' : 'activado'}.`);
    } catch (err) {
      showToast('error', err.message);
    }
  };

  // Cambiar contraseña / PIN
  const handleSaveNewPassword = async (e) => {
    e.preventDefault();
    if (!passwordModalUser) return;
    try {
      await AuthService.changePassword(passwordModalUser.id, passwordModalValue);
      await AuditLogService.log({
        action: 'CHANGE_PASSWORD',
        entityType: 'USER',
        entityId: passwordModalUser.username,
        details: `Contraseña/PIN modificada para ${passwordModalUser.displayName}.`
      });
      setPasswordModalUser(null);
      setPasswordModalValue('');
      showToast('success', `✓ Contraseña/PIN actualizada para ${passwordModalUser.displayName}.`);
    } catch (err) {
      showToast('error', err.message);
    }
  };

  // Eliminar usuario
  const handleDeleteUser = async (user) => {
    const ok = window.confirm(`¿Eliminar permanentemente al usuario "${user.displayName}" (@${user.username})?`);
    if (!ok) return;
    try {
      await AuthService.deleteUser(user.id);
      await AuditLogService.log({
        action: 'DELETE_USER',
        entityType: 'USER',
        entityId: user.username,
        oldValue: { displayName: user.displayName, role: user.role },
        details: `Usuario ${user.displayName} (@${user.username}) eliminado.`
      });
      await loadUsers();
      showToast('success', `✓ Usuario ${user.displayName} eliminado.`);
    } catch (err) {
      showToast('error', err.message);
    }
  };

  // Crear respaldo manual en la nube
  const handleCreateBackupNow = async () => {
    setCreatingBackup(true);
    try {
      const bkp = await BackupService.createBackup({ backupType: 'MANUAL', batches });
      await loadBackups();
      showToast('success', `✓ Respaldo guardado en la nube (${bkp.summary.masterPrinters} equipos, ${bkp.summary.consumiblesCount} consumibles).`);
    } catch (err) {
      showToast('error', 'Error creando respaldo: ' + err.message);
    } finally {
      setCreatingBackup(false);
    }
  };

  // Migrar datos existentes a tablas reales en Supabase
  const handleMigrateToRealTables = async () => {
    setMigratingTables(true);
    try {
      const status = await AuthService.checkEnterpriseTablesStatus();
      setTablesStatus(status);

      let migratedCons = 0;
      if (status.consumibles) {
        const res = await ConsumiblesRepository.migrateCatalogToRealTable();
        migratedCons = res.migratedCount || 0;
      }

      let migratedUsers = 0;
      if (status.app_users) {
        const uRes = await AuthService.migrateLegacyUsersToRealTable();
        migratedUsers = uRes.migratedCount || 0;
        await loadUsers();
      }

      showToast(
        'success',
        `✓ Migración completada: ${migratedCons} consumibles y ${migratedUsers} usuario(s) recuperados a tablas reales.`
      );
    } catch (err) {
      showToast('error', 'Error migrando datos: ' + (err.message || err));
    } finally {
      setMigratingTables(false);
    }
  };

  const uniqueAuditActions = useMemo(() => {
    const set = new Set();
    auditLogs.forEach((l) => {
      if (l.action) set.add(l.action);
    });
    return Array.from(set).sort();
  }, [auditLogs]);

  const filteredAuditLogs = useMemo(() => {
    const q = auditSearch.trim().toLowerCase();
    return auditLogs.filter((l) => {
      if (auditActionFilter !== 'ALL' && l.action !== auditActionFilter) return false;
      if (!q) return true;
      return (
        String(l.user_name || '').toLowerCase().includes(q) ||
        String(l.action || '').toLowerCase().includes(q) ||
        String(l.entity_id || '').toLowerCase().includes(q) ||
        String(l.details || '').toLowerCase().includes(q)
      );
    });
  }, [auditLogs, auditSearch, auditActionFilter]);

  return (
    <div className="flex flex-col gap-4 pb-12 animate-in fade-in">
      {toast && (
        <div
          className={`p-3 rounded-xl text-xs font-bold text-center shadow-md ${
            toast.type === 'success' ? 'bg-emerald-600 text-white' : 'bg-rose-600 text-white'
          }`}
        >
          {toast.text}
        </div>
      )}

      {/* ENCABEZADO DEL PANEL DE GERENCIA */}
      <div className="bg-slate-900 text-white rounded-2xl p-5 shadow-md flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3">
        <div>
          <div className="flex items-center gap-2">
            <span className="text-2xl">👑</span>
            <h1 className="text-lg sm:text-xl font-black tracking-tight">Panel de Administración y Gerencia</h1>
          </div>
          <p className="text-xs text-slate-300 mt-0.5">
            Gestión de usuarios, PINs, permisos por módulo, bitácora inmutable de auditoría y respaldos en la nube.
          </p>
        </div>

        {/* Pestañas internas */}
        <div className="flex flex-wrap gap-1.5 bg-slate-800 p-1 rounded-xl text-xs font-bold">
          <button
            type="button"
            onClick={() => setActiveTab('USERS')}
            className={`px-3 py-1.5 rounded-lg transition cursor-pointer ${
              activeTab === 'USERS' ? 'bg-red-600 text-white shadow-xs' : 'text-slate-300 hover:text-white'
            }`}
          >
            👥 Usuarios ({users.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('AUDIT')}
            className={`px-3 py-1.5 rounded-lg transition cursor-pointer ${
              activeTab === 'AUDIT' ? 'bg-red-600 text-white shadow-xs' : 'text-slate-300 hover:text-white'
            }`}
          >
            📜 Bitácora Inmutable
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('BACKUPS')}
            className={`px-3 py-1.5 rounded-lg transition cursor-pointer ${
              activeTab === 'BACKUPS' ? 'bg-red-600 text-white shadow-xs' : 'text-slate-300 hover:text-white'
            }`}
          >
            ☁️ Respaldos
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('DATABASE')}
            className={`px-3 py-1.5 rounded-lg transition cursor-pointer ${
              activeTab === 'DATABASE' ? 'bg-red-600 text-white shadow-xs' : 'text-slate-300 hover:text-white'
            }`}
          >
            🗄️ Tablas BD
          </button>
        </div>
      </div>

      {/* ================================================================ */}
      {/* PESTAÑA 1: USUARIOS Y PERMISOS */}
      {/* ================================================================ */}
      {activeTab === 'USERS' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* FORMULARIO AGREGAR USUARIO */}
          <form
            onSubmit={handleCreateUser}
            className="lg:col-span-5 bg-white border border-slate-200 rounded-2xl p-5 shadow-xs flex flex-col gap-3.5"
          >
            <h2 className="text-sm font-black text-slate-900 flex items-center gap-2 border-b border-slate-100 pb-2.5">
              <span>➕</span>
              <span>Agregar Nuevo Usuario</span>
            </h2>

            <div>
              <label className="text-[11px] font-bold text-slate-600 block mb-1">Nombre del usuario:</label>
              <input
                type="text"
                required
                value={newDisplayName}
                onChange={(e) => {
                  setNewDisplayName(e.target.value);
                  setNewUsername(e.target.value);
                }}
                placeholder="Ej. Juan Pérez, María Bodega..."
                className="w-full border border-slate-300 rounded-xl px-3 py-2 text-xs font-semibold outline-none focus:border-red-500"
              />
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="text-[11px] font-bold text-slate-600 block mb-1">PIN único (mín. 4):</label>
                <input
                  type="text"
                  required
                  minLength={4}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder="Ej. 1234, 4821..."
                  className="w-full border border-slate-300 rounded-xl px-3 py-2 text-xs font-mono font-bold outline-none focus:border-red-500"
                />
              </div>
              <div>
                <label className="text-[11px] font-bold text-slate-600 block mb-1">Rol Base:</label>
                <select
                  value={newRole}
                  onChange={(e) => {
                    const r = e.target.value;
                    setNewRole(r);
                    setNewPermissions({ ...(DEFAULT_PERMISSIONS_BY_ROLE[r] || DEFAULT_PERMISSIONS_BY_ROLE.OPERADOR) });
                  }}
                  className="w-full border border-slate-300 rounded-xl px-3 py-2 text-xs font-bold outline-none focus:border-red-500 bg-white"
                >
                  <option value="OPERADOR">👤 Operador (Celular)</option>
                  <option value="SUPERVISOR">🛡️ Supervisor</option>
                  <option value="GERENTE">👑 Gerente / Admin</option>
                </select>
              </div>
            </div>

            {/* Permisos granulares al crear */}
            <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 flex flex-col gap-2">
              <span className="text-[10px] font-black text-slate-500 uppercase">Permisos habilitados:</span>
              <div className="grid grid-cols-1 gap-1.5">
                {PERMISSION_LABELS.map((perm) => (
                  <label key={perm.key} className="flex items-center justify-between gap-2 text-xs cursor-pointer">
                    <span className="font-semibold text-slate-700">{perm.label}</span>
                    <input
                      type="checkbox"
                      checked={Boolean(newPermissions[perm.key])}
                      onChange={(e) =>
                        setNewPermissions((prev) => ({ ...prev, [perm.key]: e.target.checked }))
                      }
                      className="w-4 h-4 accent-red-600 rounded"
                    />
                  </label>
                ))}
              </div>
            </div>

            <button
              type="submit"
              className="w-full py-2.5 bg-red-600 hover:bg-red-700 text-white font-black text-xs rounded-xl shadow-xs transition cursor-pointer"
            >
              ✓ Crear Usuario
            </button>
          </form>

          {/* LISTA DE USUARIOS EXISTENTES */}
          <div className="lg:col-span-7 bg-white border border-slate-200 rounded-2xl p-5 shadow-xs flex flex-col gap-3">
            <h2 className="text-sm font-black text-slate-900 border-b border-slate-100 pb-2.5">
              Usuarios Registrados y Permisos ({users.length})
            </h2>

            {loadingUsers ? (
              <p className="text-xs text-slate-400 py-6 text-center">Cargando usuarios...</p>
            ) : (
              <div className="flex flex-col gap-3">
                {users.map((u) => {
                  const isExpanded = expandedUserId === u.id;
                  return (
                    <div
                      key={u.id}
                      className={`border rounded-2xl p-3.5 transition ${
                        u.active ? 'border-slate-200 bg-slate-50/50' : 'border-rose-200 bg-rose-50/40 opacity-75'
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2.5">
                          <div className="w-9 h-9 rounded-xl bg-slate-900 text-white flex items-center justify-center text-base">
                            {u.role === 'GERENTE' ? '👑' : u.role === 'SUPERVISOR' ? '🛡️' : '👤'}
                          </div>
                          <div>
                            <div className="flex items-center gap-2">
                              <span className="font-black text-sm text-slate-900">{u.displayName}</span>
                              <span className="font-mono text-[11px] text-slate-500">@{u.username}</span>
                              {!u.active && (
                                <span className="text-[10px] bg-rose-100 text-rose-700 font-bold px-1.5 py-0.5 rounded">
                                  DESACTIVADO
                                </span>
                              )}
                            </div>
                            <div className="flex items-center gap-1.5 mt-0.5">
                              <select
                                value={u.role}
                                onChange={(e) => handleChangeRole(u, e.target.value)}
                                className="text-[11px] font-bold bg-white border border-slate-300 rounded-lg px-2 py-0.5 outline-none"
                              >
                                <option value="OPERADOR">OPERADOR</option>
                                <option value="SUPERVISOR">SUPERVISOR</option>
                                <option value="GERENTE">GERENTE</option>
                              </select>
                              <button
                                type="button"
                                onClick={() => setExpandedUserId(isExpanded ? null : u.id)}
                                className="text-[11px] text-blue-600 hover:underline font-bold cursor-pointer ml-1"
                              >
                                {isExpanded ? '▲ Ocultar Permisos' : '⚙️ Editar Permisos'}
                              </button>
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              setPasswordModalUser(u);
                              setPasswordModalValue('');
                            }}
                            className="px-2.5 py-1.5 bg-amber-100 hover:bg-amber-200 text-amber-900 font-bold text-[11px] rounded-lg cursor-pointer"
                            title="Cambiar PIN o contraseña"
                          >
                            🔑 Contraseña
                          </button>
                          <button
                            type="button"
                            onClick={() => handleToggleActive(u)}
                            className="px-2.5 py-1.5 bg-slate-200 hover:bg-slate-300 text-slate-800 font-bold text-[11px] rounded-lg cursor-pointer"
                          >
                            {u.active ? '⏸️ Pausar' : '▶️ Activar'}
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteUser(u)}
                            className="px-2.5 py-1.5 bg-rose-100 hover:bg-rose-200 text-rose-700 font-bold text-[11px] rounded-lg cursor-pointer"
                            title="Eliminar usuario"
                          >
                            🗑️
                          </button>
                        </div>
                      </div>

                      {/* Panel desplegable de permisos granulares */}
                      {isExpanded && (
                        <div className="mt-3 pt-3 border-t border-slate-200 grid grid-cols-1 sm:grid-cols-2 gap-2">
                          {PERMISSION_LABELS.map((perm) => {
                            const enabled = Boolean(u.permissions?.[perm.key]);
                            return (
                              <button
                                key={perm.key}
                                type="button"
                                onClick={() => handleTogglePermission(u, perm.key)}
                                className={`p-2.5 rounded-xl border text-left flex items-center justify-between gap-2 transition cursor-pointer ${
                                  enabled
                                    ? 'bg-emerald-50 border-emerald-300 text-emerald-950'
                                    : 'bg-white border-slate-200 text-slate-500'
                                }`}
                              >
                                <div className="min-w-0">
                                  <div className="text-xs font-bold truncate">{perm.label}</div>
                                  <div className="text-[10px] opacity-75 truncate">{perm.desc}</div>
                                </div>
                                <span
                                  className={`shrink-0 text-[10px] font-black px-2 py-0.5 rounded-full ${
                                    enabled ? 'bg-emerald-600 text-white' : 'bg-slate-200 text-slate-600'
                                  }`}
                                >
                                  {enabled ? 'SÍ' : 'NO'}
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ================================================================ */}
      {/* PESTAÑA 2: BITÁCORA DE AUDITORÍA INMUTABLE */}
      {/* ================================================================ */}
      {activeTab === 'AUDIT' && (
        <div className="bg-white border border-slate-200 rounded-2xl shadow-xs overflow-hidden flex flex-col">
          <div className="p-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3 bg-slate-50">
            <div>
              <h2 className="text-sm font-black text-slate-900 flex items-center gap-2">
                <span>🔒</span>
                <span>Bitácora de Auditoría Inmutable</span>
              </h2>
              <p className="text-[11px] text-slate-500">
                Registro automático de solo lectura: quién hizo cada cambio, cuándo, valor anterior y valor nuevo.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="text"
                value={auditSearch}
                onChange={(e) => setAuditSearch(e.target.value)}
                placeholder="Buscar usuario, serie, clave..."
                className="border border-slate-300 rounded-xl px-3 py-1.5 text-xs bg-white outline-none focus:border-red-500"
              />
              <select
                value={auditActionFilter}
                onChange={(e) => setAuditActionFilter(e.target.value)}
                className="border border-slate-300 rounded-xl px-2.5 py-1.5 text-xs font-bold bg-white outline-none"
              >
                <option value="ALL">Todas las acciones ({auditLogs.length})</option>
                {uniqueAuditActions.map((a) => (
                  <option key={a} value={a}>{a}</option>
                ))}
              </select>
              <button
                type="button"
                onClick={loadAudit}
                className="px-3 py-1.5 bg-slate-200 hover:bg-slate-300 text-slate-800 font-bold text-xs rounded-xl cursor-pointer"
              >
                🔄 Actualizar
              </button>
              <button
                type="button"
                onClick={() => AuditLogService.exportLogsToExcel(filteredAuditLogs)}
                className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs rounded-xl cursor-pointer"
              >
                📥 Exportar Excel
              </button>
            </div>
          </div>

          <div className="overflow-x-auto max-h-[540px]">
            {loadingAudit ? (
              <p className="text-xs text-slate-400 p-8 text-center">Cargando bitácora de auditoría...</p>
            ) : filteredAuditLogs.length === 0 ? (
              <p className="text-xs text-slate-400 p-8 text-center">No hay registros en la bitácora todavía.</p>
            ) : (
              <table className="w-full text-left border-collapse text-xs">
                <thead className="bg-slate-100 text-slate-700 font-bold text-[11px] uppercase sticky top-0 border-b border-slate-200">
                  <tr>
                    <th className="py-2.5 px-3">Fecha y Hora</th>
                    <th className="py-2.5 px-3">Usuario</th>
                    <th className="py-2.5 px-3">Acción</th>
                    <th className="py-2.5 px-3">Entidad / ID</th>
                    <th className="py-2.5 px-3">Antes → Después</th>
                    <th className="py-2.5 px-3">Detalles</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredAuditLogs.map((l) => (
                    <tr key={l.id} className="hover:bg-slate-50">
                      <td className="py-2 px-3 font-mono text-[11px] text-slate-500 whitespace-nowrap">
                        {l.created_at ? new Date(l.created_at).toLocaleString('es-MX', { hour12: true }) : '-'}
                      </td>
                      <td className="py-2 px-3 font-bold text-slate-800 whitespace-nowrap">
                        {l.user_name}{' '}
                        <span className="text-[10px] bg-slate-100 text-slate-600 px-1.5 py-0.5 rounded font-semibold">
                          {l.user_role}
                        </span>
                      </td>
                      <td className="py-2 px-3">
                        <span className="font-mono font-bold text-[10px] bg-indigo-50 text-indigo-800 border border-indigo-200 px-2 py-0.5 rounded-md">
                          {l.action}
                        </span>
                      </td>
                      <td className="py-2 px-3 font-mono text-[11px] text-slate-700">
                        {l.entity_type}{l.entity_id ? `: ${l.entity_id}` : ''}
                      </td>
                      <td className="py-2 px-3 text-[11px] font-mono max-w-xs truncate">
                        {l.old_value || l.new_value ? (
                          <span>
                            <span className="text-rose-600">{l.old_value ? JSON.stringify(l.old_value) : '∅'}</span>
                            {' → '}
                            <span className="text-emerald-700">{l.new_value ? JSON.stringify(l.new_value) : '∅'}</span>
                          </span>
                        ) : (
                          <span className="text-slate-400">-</span>
                        )}
                      </td>
                      <td className="py-2 px-3 text-slate-600">{l.details || '-'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      )}

      {/* ================================================================ */}
      {/* PESTAÑA 3: RESPALDOS AUTOMÁTICOS EN LA NUBE */}
      {/* ================================================================ */}
      {activeTab === 'BACKUPS' && (
        <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-xs flex flex-col gap-4">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
            <div>
              <h2 className="text-sm font-black text-slate-900">☁️ Respaldos Automáticos en la Nube</h2>
              <p className="text-xs text-slate-500">
                El sistema guarda automáticamente un respaldo diario cada 24h al entrar Gerencia, y también puedes crear uno manual ahora mismo.
              </p>
            </div>
            <button
              type="button"
              disabled={creatingBackup}
              onClick={handleCreateBackupNow}
              className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white font-black text-xs rounded-xl shadow-xs cursor-pointer disabled:opacity-50"
            >
              {creatingBackup ? 'Guardando respaldo...' : '☁️ Crear Respaldo Ahora'}
            </button>
          </div>

          {loadingBackups ? (
            <p className="text-xs text-slate-400 py-6 text-center">Cargando respaldos...</p>
          ) : backups.length === 0 ? (
            <p className="text-xs text-slate-500 py-6 text-center">
              Aún no hay respaldos guardados. Haz clic en <strong>"Crear Respaldo Ahora"</strong> para generar el primero.
            </p>
          ) : (
            <div className="flex flex-col gap-2.5">
              {backups.map((b) => (
                <div
                  key={b.id}
                  className="bg-slate-50 border border-slate-200 rounded-xl p-3.5 flex flex-wrap items-center justify-between gap-3"
                >
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="text-[10px] font-black uppercase bg-blue-100 text-blue-800 px-2 py-0.5 rounded-full">
                        {b.backup_type === 'AUTO_DAILY' ? '🤖 Automático 24h' : '👤 Manual'}
                      </span>
                      <span className="font-mono font-bold text-xs text-slate-800">
                        {b.created_at ? new Date(b.created_at).toLocaleString('es-MX', { hour12: true }) : '-'}
                      </span>
                      <span className="text-[11px] text-slate-500">por <strong>{b.created_by}</strong></span>
                    </div>
                    <div className="text-[11px] text-slate-600 mt-1 flex flex-wrap gap-3">
                      <span>🖨️ Equipos Maestro: <strong>{b.summary?.masterPrinters ?? 0}</strong></span>
                      <span>🏷️ Consumibles: <strong>{b.summary?.consumiblesCount ?? 0}</strong></span>
                      <span>🔗 Códigos Barras: <strong>{b.summary?.barcodeAliasesCount ?? 0}</strong></span>
                      <span>👥 Usuarios: <strong>{b.summary?.usersCount ?? 0}</strong></span>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => BackupService.downloadBackupJson(b)}
                    className="px-3.5 py-2 bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs rounded-xl cursor-pointer"
                  >
                    📥 Descargar JSON
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* ================================================================ */}
      {/* PESTAÑA 4: ESTADO DE TABLAS REALES DE BASE DE DATOS */}
      {/* ================================================================ */}
      {activeTab === 'DATABASE' && (
        <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-xs flex flex-col gap-4">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
            <div>
              <h2 className="text-sm font-black text-slate-900">🗄️ Tablas Normalizadas en Supabase</h2>
              <p className="text-xs text-slate-500">
                Estado en tiempo real de las 5 tablas empresariales (creables con <code>supabase_enterprise_migration.sql</code>).
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(enterpriseMigrationSql);
                    showToast('success', '✓ SQL copiado. Pégalo y ejecútalo en Supabase → SQL Editor.');
                  } catch {
                    showToast('error', 'No se pudo copiar automáticamente; abre supabase_enterprise_migration.sql.');
                  }
                }}
                className="px-3.5 py-2 bg-emerald-600 hover:bg-emerald-500 text-white font-black text-xs rounded-xl cursor-pointer"
              >
                📋 Copiar SQL Completo (Tablas + Cron)
              </button>
              <button
                type="button"
                onClick={loadTablesStatus}
                className="px-3 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs rounded-xl cursor-pointer"
              >
                🔄 Verificar
              </button>
              <button
                type="button"
                disabled={migratingTables}
                onClick={handleMigrateToRealTables}
                className="px-4 py-2 bg-indigo-600 hover:bg-indigo-500 text-white font-black text-xs rounded-xl cursor-pointer disabled:opacity-50"
              >
                {migratingTables ? 'Sincronizando...' : '🚀 Migrar Datos a Tablas Reales'}
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {[
              { key: 'app_users', label: 'app_users', desc: 'Usuarios, PINs y permisos granulares' },
              { key: 'consumibles', label: 'consumibles', desc: '1 fila por consumible (sin colisiones JSON)' },
              { key: 'consumibles_movements', label: 'consumibles_movements', desc: 'Historial de cambios de ubicación' },
              { key: 'audit_logs', label: 'audit_logs', desc: 'Bitácora inmutable con trigger anti-edición' },
              { key: 'system_backups', label: 'system_backups', desc: 'Respaldos automáticos en la nube' }
            ].map((t) => {
              const active = Boolean(tablesStatus[t.key]);
              return (
                <div
                  key={t.key}
                  className={`p-3.5 rounded-xl border ${
                    active ? 'bg-emerald-50 border-emerald-300' : 'bg-amber-50 border-amber-200'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="font-mono font-black text-xs text-slate-900">{t.label}</span>
                    <span
                      className={`text-[10px] font-black px-2 py-0.5 rounded-full ${
                        active ? 'bg-emerald-600 text-white' : 'bg-amber-500 text-slate-950'
                      }`}
                    >
                      {active ? '🟢 Activa' : '🟡 Pendiente SQL'}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-600 mt-1">{t.desc}</p>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* MODAL CAMBIAR CONTRASEÑA / PIN */}
      {passwordModalUser && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs z-50 flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveNewPassword}
            className="bg-white rounded-2xl max-w-sm w-full p-5 shadow-2xl border border-slate-200 flex flex-col gap-3.5"
          >
            <h3 className="text-sm font-black text-slate-900">
              🔑 Cambiar Contraseña / PIN — {passwordModalUser.displayName}
            </h3>
            <input
              type="text"
              autoFocus
              required
              minLength={4}
              value={passwordModalValue}
              onChange={(e) => setPasswordModalValue(e.target.value)}
              placeholder="Nueva contraseña o PIN (mín. 4)..."
              className="w-full border-2 border-slate-300 focus:border-red-500 rounded-xl px-3.5 py-2.5 text-sm font-mono font-bold outline-none"
            />
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setPasswordModalUser(null)}
                className="flex-1 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs rounded-xl cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="submit"
                className="flex-1 py-2 bg-red-600 hover:bg-red-700 text-white font-black text-xs rounded-xl cursor-pointer"
              >
                Guardar PIN
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
