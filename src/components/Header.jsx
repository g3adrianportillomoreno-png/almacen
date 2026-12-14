import { useState } from 'react';
import UniversalSearchBar from './UniversalSearchBar.jsx';
import PWAInstallButton from './PWAInstallButton.jsx';
import { AuthService } from '../services/AuthService.js';
import { isSoundMuted, toggleSoundMute } from '../utils/soundEffects.js';

export default function Header({ 
  currentView, 
  setView, 
  activeBatchId, 
  consultaCount = 0,
  printers = [],
  onLocateEquipment,
  onUnlocatedSelected,
  currentUser = null,
  onLogout = null
}) {
  const [soundMuted, setSoundMuted] = useState(() => isSoundMuted());
  const canUseMobile = AuthService.hasPermission(currentUser, 'canUseMobileMode');
  const canManageUsers = AuthService.hasPermission(currentUser, 'canManageUsers');
  return (
    <header className="bg-red-700 text-white shadow-md sticky top-0 z-30">
      <div className="max-w-[1920px] mx-auto px-3 sm:px-6 py-2 flex flex-wrap justify-between items-center gap-3">
        {/* Logo y título */}
        <div 
          onClick={() => setView('masterInventory')} 
          className="flex items-center gap-3 cursor-pointer group shrink-0"
        >
          <div className="w-10 h-10 bg-white text-red-700 rounded-xl flex items-center justify-center font-black text-xl shadow-xs group-hover:scale-105 transition-transform">
            CDM
          </div>
          <div>
            <h1 className="text-lg sm:text-xl font-black tracking-wide leading-none">ALMACÉN CDM</h1>
            <p className="text-[11px] text-red-200 font-medium hidden sm:block">Inventario Maestro y Control de Recepción</p>
          </div>
        </div>

        {/* Buscador Universal en el Centro */}
        <div className="flex-1 max-w-lg min-w-[240px] order-3 md:order-2 w-full md:w-auto">
          <UniversalSearchBar
            printers={printers}
            onLocateEquipment={onLocateEquipment}
            onUnlocatedSelected={onUnlocatedSelected}
            placeholder="¿Dónde está este equipo? (Serie, # o Modelo)..."
          />
        </div>

        {/* Pestañas de Navegación y Audio */}
        <nav className="flex items-center gap-2 order-2 md:order-3">
          {/* Botón Silenciar / Activar Sonidos */}
          <button
            type="button"
            onClick={() => setSoundMuted(toggleSoundMute())}
            className={`p-1.5 px-2.5 rounded-xl text-xs font-bold transition flex items-center gap-1 border ${
              soundMuted
                ? 'bg-red-900/60 text-red-300 border-red-800 hover:bg-red-800'
                : 'bg-emerald-600 text-white border-emerald-500 shadow-xs hover:bg-emerald-500'
            }`}
            title={soundMuted ? 'Sonidos de escaneo silenciados (clic para activar)' : 'Sonidos de escaneo activados (clic para silenciar)'}
          >
            <span>{soundMuted ? '🔇' : '🔊'}</span>
            <span className="hidden lg:inline text-[11px] font-semibold">{soundMuted ? 'Mudo' : 'Audio'}</span>
          </button>

          {/* Botón de Descarga / Instalación PWA (Desaparece si ya está instalada en pantalla completa) */}
          <PWAInstallButton />
          {activeBatchId ? (
            <div className="flex items-center gap-2">
              <span className="text-xs bg-red-800 text-white px-3 py-1.5 rounded-full font-bold flex items-center gap-1.5 animate-pulse">
                <span className="w-2 h-2 rounded-full bg-emerald-400"></span>
                Sesión de Escaneo Activa
              </span>
              <button 
                onClick={() => setView(currentView === 'mercadoLibreScan' ? 'mercadoLibre' : 'home')}
                className="text-xs bg-white text-red-700 px-3.5 py-1.5 rounded-lg font-bold hover:bg-gray-100 transition shadow-xs"
              >
                Pausar y Volver
              </button>
            </div>
          ) : (
            <div className="flex flex-wrap items-center bg-red-800/80 p-1 rounded-xl text-xs sm:text-sm font-semibold gap-1">
              {/* PESTAÑA 1: INVENTARIO MAESTRO (TABLA PRINCIPAL) */}
              <button
                onClick={() => setView('masterInventory')}
                className={`px-3 py-1.5 rounded-lg transition-all flex items-center gap-1.5 ${
                  currentView === 'masterInventory' 
                    ? 'bg-white text-red-700 shadow-xs font-bold' 
                    : 'text-red-100 hover:text-white hover:bg-red-800'
                }`}
                title="Inventario maestro de todas las máquinas en almacén con formato oficial de 7 columnas"
              >
                <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M3 10h18M3 14h18m-9-4v8m-7 0h14a2 2 0 002-2V6a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z" />
                </svg>
                <span>Inventario Maestro</span>
              </button>

              {/* PESTAÑA 2: RECEPCIONES (CHECKLISTS) */}
              <button
                onClick={() => setView('home')}
                className={`px-3 py-1.5 rounded-lg transition-all flex items-center gap-1.5 ${
                  currentView === 'home' 
                    ? 'bg-white text-red-700 shadow-xs font-bold' 
                    : 'text-red-100 hover:text-white hover:bg-red-800'
                }`}
                title="Subir lotes de entrada, realizar checklists de recepción y descargar reportes"
              >
                <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2" />
                </svg>
                <span>Recepciones</span>
              </button>

              {/* PESTAÑA 3: MERCADO LIBRE */}
              <button
                onClick={() => setView('mercadoLibre')}
                className={`px-3 py-1.5 rounded-lg transition-all flex items-center gap-1.5 ${
                  currentView === 'mercadoLibre' || currentView === 'mercadoLibreScan'
                    ? 'bg-amber-400 text-amber-950 shadow-xs font-black' 
                    : 'text-amber-200 hover:text-white hover:bg-red-800 font-bold'
                }`}
                title="Control de despachos, guías y rastreo de Mercado Libre"
              >
                <span className="text-sm">📦</span>
                <span>Mercado Libre</span>
              </button>

              {/* PESTAÑA: MODO BAJAS */}
              <button
                onClick={() => setView('bajas')}
                className={`px-3 py-1.5 rounded-lg transition-all flex items-center gap-1.5 ${
                  currentView === 'bajas' 
                    ? 'bg-rose-900 text-white shadow-xs font-black border border-rose-400' 
                    : 'text-rose-200 hover:text-white hover:bg-rose-900/60 font-bold'
                }`}
                title="Modo Bajas: Escanear salidas por lote o todo el inventario, cerrar bajas y descargar reportes por fecha"
              >
                <span className="text-sm">🔴</span>
                <span>Modo Bajas</span>
              </button>

              {/* PESTAÑA 3: MAPA DE ALMACÉN */}
              <button
                onClick={() => setView('warehouseMap')}
                className={`px-3 py-1.5 rounded-lg transition-all flex items-center gap-1.5 ${
                  currentView === 'warehouseMap' 
                    ? 'bg-white text-red-700 shadow-xs font-bold' 
                    : 'text-red-100 hover:text-white hover:bg-red-800'
                }`}
                title="Distribución gráfica de almacenes, filas y espacios"
              >
                <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M9 20l-5.447-2.724A1 1 0 013 16.382V5.618a1 1 0 011.447-.894L9 7m0 13l6-3m-6 3V7m6 10l4.553 2.276A1 1 0 0021 18.382V7.618a1 1 0 00-.553-.894L15 4m0 13V4m0 0L9 7" />
                </svg>
                <span>Mapa</span>
              </button>

              {/* PESTAÑA 4: BUSCADOR POR MODELO */}
              <button
                onClick={() => setView('modelSearch')}
                className={`px-3 py-1.5 rounded-lg transition-all flex items-center gap-1.5 relative ${
                  currentView === 'modelSearch' 
                    ? 'bg-white text-red-700 shadow-xs font-bold' 
                    : 'text-red-100 hover:text-white hover:bg-red-800'
                }`}
                title="Buscar modelos para marcar Consulta o registrar Baja"
              >
                <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
                </svg>
                <span>Modelos</span>
                {consultaCount > 0 && (
                  <span className="bg-amber-400 text-amber-950 font-black text-[10px] px-1.5 py-0.2 rounded-full">
                    {consultaCount}
                  </span>
                )}
              </button>

              {/* PESTAÑA: CONSUMIBLES */}
              <button
                onClick={() => setView('consumibles')}
                className={`px-3 py-1.5 rounded-lg transition-all flex items-center gap-1.5 ${
                  currentView === 'consumibles' 
                    ? 'bg-white text-red-700 shadow-xs font-bold' 
                    : 'text-red-100 hover:text-white hover:bg-red-800'
                }`}
                title="Catálogo de consumibles, ubicación física por anaquel y control de existencias"
              >
                <span className="text-sm">🏷️</span>
                <span>Consumibles</span>
              </button>

              {/* PESTAÑA 5: MODO OPERADOR MÓVIL (solo si tiene permiso) */}
              {canUseMobile && (
                <button
                  onClick={() => setView('operator')}
                  className={`px-3 py-1.5 rounded-lg transition-all flex items-center gap-1.5 ${
                    currentView === 'operator' 
                      ? 'bg-emerald-500 text-white shadow-xs font-bold' 
                      : 'bg-emerald-600/80 hover:bg-emerald-600 text-white font-bold'
                  }`}
                  title="Vista vertical simplificada para operadores con pistola lectora o celular"
                >
                  <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M12 18h.01M8 21h8a2 2 0 002-2V5a2 2 0 00-2-2H8a2 2 0 00-2 2v14a2 2 0 002 2z" />
                  </svg>
                  <span>📱 Modo Operador</span>
                </button>
              )}

              {/* PESTAÑA 6: PANEL ADMIN / USUARIOS (solo Gerente) */}
              {canManageUsers && (
                <button
                  onClick={() => setView('admin')}
                  className={`px-3 py-1.5 rounded-lg transition-all flex items-center gap-1.5 ${
                    currentView === 'admin'
                      ? 'bg-slate-950 text-amber-300 shadow-xs font-black border border-amber-400/60'
                      : 'bg-slate-900/80 hover:bg-slate-900 text-amber-200 font-bold'
                  }`}
                  title="Administrar usuarios, PINs, permisos, bitácora inmutable y respaldos"
                >
                  <span>👑</span>
                  <span>Admin</span>
                </button>
              )}
            </div>
          )}

          {/* Usuario activo y Cerrar Sesión */}
          {currentUser && onLogout && (
            <div className="flex items-center gap-1.5 bg-red-900/70 border border-red-800 px-2.5 py-1 rounded-xl text-[11px] font-bold">
              <span className="hidden xl:inline text-red-100 truncate max-w-[110px]" title={`${currentUser.displayName} (${currentUser.role})`}>
                {currentUser.role === 'GERENTE' ? '👑' : currentUser.role === 'SUPERVISOR' ? '🛡️' : '👤'} {currentUser.displayName}
              </span>
              <button
                type="button"
                onClick={onLogout}
                className="bg-red-950 hover:bg-slate-900 text-red-200 hover:text-white px-2 py-0.5 rounded-lg transition cursor-pointer"
                title={`Cerrar sesión de ${currentUser.displayName}`}
              >
                🚪 Salir
              </button>
            </div>
          )}
        </nav>
      </div>
    </header>
  );
}
