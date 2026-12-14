// src/components/LoginView.jsx
import { useState, useEffect } from 'react';
import { AuthService } from '../services/AuthService.js';
import { AuditLogService } from '../services/AuditLogService.js';

export default function LoginView({ onLoginSuccess }) {
  const [users, setUsers] = useState([]);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    AuthService.listUsers()
      .then((list) => {
        const active = (list || []).filter((u) => u.active);
        setUsers(active);
        if (active.length === 1 && !username) {
          setUsername(active[0].username);
        }
      })
      .catch(() => {});
  }, []);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const res = await AuthService.login(username, password);
      if (!res.success) {
        setError(res.message || 'Credenciales incorrectas.');
        return;
      }
      await AuditLogService.log({
        action: 'LOGIN',
        entityType: 'SESSION',
        entityId: res.user.username,
        details: `Inicio de sesión exitoso (${res.user.role}).`,
        user: res.user
      });
      if (onLoginSuccess) onLoginSuccess(res.user);
    } catch (err) {
      setError(err.message || 'Error al iniciar sesión.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-950 via-slate-900 to-red-950 flex items-center justify-center p-4 font-sans text-white">
      <div className="w-full max-w-md bg-slate-900/95 border border-slate-800 rounded-3xl shadow-2xl p-6 sm:p-8 flex flex-col gap-5 animate-in fade-in">
        {/* Encabezado CDM */}
        <div className="text-center flex flex-col items-center gap-2">
          <div className="w-16 h-16 rounded-2xl bg-red-600 text-white font-black text-2xl flex items-center justify-center shadow-lg shadow-red-600/30">
            CDM
          </div>
          <h1 className="text-xl font-black tracking-tight text-white">ALMACÉN CDM</h1>
          <p className="text-xs text-slate-400">
            Inicia sesión con tu usuario y PIN / contraseña asignada
          </p>
        </div>

        {/* Selector rápido de usuarios activos */}
        {users.length > 0 && (
          <div className="flex flex-col gap-1.5">
            <span className="text-[10px] font-black uppercase text-slate-400 tracking-wider">
              Selecciona tu usuario:
            </span>
            <div className="flex flex-wrap gap-1.5 max-h-28 overflow-y-auto">
              {users.map((u) => {
                const isSelected = username.toLowerCase() === u.username.toLowerCase();
                return (
                  <button
                    key={u.id}
                    type="button"
                    onClick={() => {
                      setUsername(u.username);
                      setError('');
                    }}
                    className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition cursor-pointer flex items-center gap-1.5 ${
                      isSelected
                        ? 'bg-red-600 text-white border-red-500 shadow-sm'
                        : 'bg-slate-950 text-slate-300 border-slate-800 hover:border-slate-600'
                    }`}
                  >
                    <span>{u.role === 'GERENTE' ? '👑' : u.role === 'SUPERVISOR' ? '🛡️' : '👤'}</span>
                    <span>{u.displayName}</span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Formulario */}
        <form onSubmit={handleSubmit} className="flex flex-col gap-3.5">
          <div>
            <label className="text-xs font-bold text-slate-300 block mb-1">Usuario:</label>
            <input
              type="text"
              required
              autoComplete="username"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="Ej. admin, juan, maria..."
              className="w-full bg-slate-950 border-2 border-slate-800 focus:border-red-500 rounded-2xl px-4 py-3 text-sm font-bold text-white outline-none transition"
            />
          </div>

          <div>
            <label className="text-xs font-bold text-slate-300 block mb-1">Contraseña o PIN:</label>
            <div className="relative">
              <input
                type={showPassword ? 'text' : 'password'}
                required
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Ingresa tu PIN o contraseña..."
                className="w-full bg-slate-950 border-2 border-slate-800 focus:border-red-500 rounded-2xl px-4 py-3 pr-12 text-sm font-mono font-bold text-white outline-none transition"
              />
              <button
                type="button"
                onClick={() => setShowPassword((p) => !p)}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white text-sm cursor-pointer px-1"
                title={showPassword ? 'Ocultar' : 'Mostrar'}
              >
                {showPassword ? '🙈' : '👁️'}
              </button>
            </div>
          </div>

          {error && (
            <div className="bg-rose-950/80 border border-rose-500/60 text-rose-200 text-xs font-bold p-3 rounded-xl text-center">
              ⚠️ {error}
            </div>
          )}

          <button
            type="submit"
            disabled={loading}
            className="w-full py-3.5 bg-gradient-to-r from-red-600 to-rose-600 hover:from-red-500 hover:to-rose-500 text-white font-black text-sm rounded-2xl shadow-lg shadow-red-600/30 transition cursor-pointer active:scale-98 disabled:opacity-50 mt-1"
          >
            {loading ? 'Verificando...' : '🔐 Entrar al Sistema'}
          </button>
        </form>

        <p className="text-[11px] text-center text-slate-500">
          Control de accesos por usuario y permisos · Almacén CDM
        </p>
      </div>
    </div>
  );
}
