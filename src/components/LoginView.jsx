// src/components/LoginView.jsx
import { useState, useRef, useEffect } from 'react';
import { AuthService } from '../services/AuthService.js';
import { AuditLogService } from '../services/AuditLogService.js';

export default function LoginView({ onLoginSuccess }) {
  const [pin, setPin] = useState('');
  const [showPin, setShowPin] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const pinInputRef = useRef(null);

  useEffect(() => {
    // Precargar usuarios en segundo plano para que el login sea instantáneo
    AuthService.listUsers().catch(() => {});
    setTimeout(() => pinInputRef.current?.focus(), 100);
  }, []);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!pin.trim()) return;
    setError('');
    setLoading(true);
    try {
      const res = await AuthService.loginByPin(pin);
      if (!res.success) {
        setError(res.message || 'PIN incorrecto.');
        setPin('');
        setTimeout(() => pinInputRef.current?.focus(), 80);
        return;
      }
      await AuditLogService.log({
        action: 'LOGIN',
        entityType: 'SESSION',
        entityId: res.user.username,
        details: `Acceso por PIN exitoso: ${res.user.displayName} (${res.user.role}).`,
        user: res.user
      });
      if (onLoginSuccess) onLoginSuccess(res.user);
    } catch (err) {
      setError(err.message || 'Error al verificar PIN.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-950 via-slate-900 to-red-950 flex items-center justify-center p-4 font-sans text-white">
      <div className="w-full max-w-sm bg-slate-900/95 border border-slate-800 rounded-3xl shadow-2xl p-6 sm:p-8 flex flex-col gap-5 animate-in fade-in">
        {/* Encabezado CDM */}
        <div className="text-center flex flex-col items-center gap-2">
          <div className="w-16 h-16 rounded-2xl bg-red-600 text-white font-black text-2xl flex items-center justify-center shadow-lg shadow-red-600/30">
            CDM
          </div>
          <h1 className="text-xl font-black tracking-tight text-white">ALMACÉN CDM</h1>
          <p className="text-xs text-slate-400">
            Ingresa tu PIN de acceso personal
          </p>
        </div>

        {/* Formulario único de PIN */}
        <form onSubmit={handleSubmit} className="flex flex-col gap-4">
          <div>
            <label className="text-[11px] font-black uppercase tracking-wider text-slate-400 block mb-1.5 text-center">
              PIN / Clave de Acceso
            </label>
            <div className="relative">
              <input
                ref={pinInputRef}
                type={showPin ? 'text' : 'password'}
                required
                autoFocus
                autoComplete="off"
                value={pin}
                onChange={(e) => {
                  setPin(e.target.value);
                  if (error) setError('');
                }}
                placeholder="••••••"
                className="w-full bg-slate-950 border-2 border-slate-700 focus:border-red-500 rounded-2xl px-4 py-4 pr-12 text-center text-xl font-mono font-black tracking-widest text-white outline-none transition"
              />
              <button
                type="button"
                onClick={() => setShowPin((p) => !p)}
                className="absolute right-3.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white text-base cursor-pointer px-1"
                title={showPin ? 'Ocultar PIN' : 'Mostrar PIN'}
              >
                {showPin ? '🙈' : '👁️'}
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
            disabled={loading || !pin.trim()}
            className="w-full py-3.5 bg-gradient-to-r from-red-600 to-rose-600 hover:from-red-500 hover:to-rose-500 text-white font-black text-sm rounded-2xl shadow-lg shadow-red-600/30 transition cursor-pointer active:scale-98 disabled:opacity-50"
          >
            {loading ? 'Verificando PIN...' : '🔓 Entrar'}
          </button>
        </form>

        <p className="text-[11px] text-center text-slate-500 leading-relaxed">
          Tu PIN identifica automáticamente tu usuario y permisos asignados.
        </p>
      </div>
    </div>
  );
}
