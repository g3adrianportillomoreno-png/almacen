// src/components/VoiceGuidedAuditModal.jsx
import { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import {
  speakText,
  stopSpeaking,
  startListening,
  stopListening,
  isSpeechRecognitionSupported,
  naturalCompare
} from '../utils/voiceAssistant.js';
import { soundEffects } from '../utils/soundEffects.js';
import { ConsumiblesController } from '../controllers/ConsumiblesController.js';
import { findSerialMatch, extractSerialFromScanned } from '../utils/serialMatcher.js';
import CameraScanner from './CameraScanner.jsx';

/**
 * Asistente Guiado por Voz (Híbrido: Voz + Botones Gigantes)
 *
 * Flujo:
 * 1. El operador escanea un producto inicial (o elige Almacén/Sección) para fijar el punto de partida.
 * 2. El sistema ordena el recorrido físico en orden natural (Almacén/Sección → Fila/Anaquel → Espacio).
 * 3. El asistente lee en voz alta el producto y su lugar y pregunta: "¿Es correcta la posición?"
 * 4. El operador contesta diciendo "Sí" o "No" (si el micrófono está activo) O tocando los 2 botones gigantes.
 * 5. Si dice "Sí" -> confirma y avanza automáticamente al siguiente lugar en orden.
 *    Si dice "No" -> abre edición rápida ahí mismo, guarda la nueva ubicación y continúa el recorrido.
 */
export default function VoiceGuidedAuditModal({
  isOpen,
  onClose,
  mode = 'CONSUMABLES', // 'CONSUMABLES' | 'PRINTERS'
  items = [],
  availableWarehouses = [],
  availableRows = [],
  onConfirmPosition,
  onRelocateItem
}) {
  const isPrinters = mode === 'PRINTERS';
  const micSupported = useMemo(() => isSpeechRecognitionSupported(), []);

  // Fase: 'START' (escanear producto inicial o elegir zona) | 'GUIDING' (recorrido guiado) | 'DONE'
  const [phase, setPhase] = useState('START');
  const [startScanInput, setStartScanInput] = useState('');
  const [selectedZoneFilter, setSelectedZoneFilter] = useState('ALL');
  const [isCameraOpen, setIsCameraOpen] = useState(false);
  const [startError, setStartError] = useState('');

  // Ruta ordenada y posición actual
  const [routeItems, setRouteItems] = useState([]);
  const [currentIndex, setCurrentIndex] = useState(0);

  // Controles de voz
  const [voiceEnabled, setVoiceEnabled] = useState(true);
  const [micEnabled, setMicEnabled] = useState(micSupported);
  const [isListening, setIsListening] = useState(false);
  const [lastHeardText, setLastHeardText] = useState('');

  // Edición rápida cuando responde "NO, CAMBIAR"
  const [isEditingLocation, setIsEditingLocation] = useState(false);
  const [editField1, setEditField1] = useState(''); // Almacén o Sección
  const [editField2, setEditField2] = useState(''); // Fila o Anaquel
  const [editField3, setEditField3] = useState(''); // Espacio
  const [isSaving, setIsSaving] = useState(false);

  // Contadores de sesión
  const [verifiedCount, setVerifiedCount] = useState(0);
  const [relocatedCount, setRelocatedCount] = useState(0);
  const [skippedCount, setSkippedCount] = useState(0);

  const startInputRef = useRef(null);
  const isMountedRef = useRef(true);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      stopSpeaking();
      stopListening();
    };
  }, []);

  // Limpiar al cerrar
  useEffect(() => {
    if (!isOpen) {
      stopSpeaking();
      stopListening();
      setIsListening(false);
      setIsEditingLocation(false);
      setIsCameraOpen(false);
    } else {
      setPhase('START');
      setStartScanInput('');
      setStartError('');
      setVerifiedCount(0);
      setRelocatedCount(0);
      setSkippedCount(0);
      setTimeout(() => startInputRef.current?.focus(), 120);
    }
  }, [isOpen]);

  // Extraer zonas disponibles (Almacenes para impresoras, Secciones para consumibles)
  const availableZones = useMemo(() => {
    const set = new Set();
    (items || []).forEach((it) => {
      const z = isPrinters ? (it.warehouseName || '').trim() : (it.seccion || '').trim();
      if (z) set.add(z);
    });
    return Array.from(set).sort(naturalCompare);
  }, [items, isPrinters]);

  // Ordenar todos los elementos que tienen ubicación en orden físico natural
  const sortedLocatedItems = useMemo(() => {
    const located = (items || []).filter((it) => {
      if (isPrinters) {
        return Boolean(it.warehouseRow && it.warehouseRow !== 'Sin Asignar' && !it.isBaja && it.status !== 'BAJA');
      }
      return Boolean((it.seccion || '').trim() || (it.anaquel || '').trim() || (it.espacio || '').trim());
    });

    return [...located].sort((a, b) => {
      if (isPrinters) {
        return (
          naturalCompare(a.warehouseName || '', b.warehouseName || '') ||
          naturalCompare(a.warehouseRow || '', b.warehouseRow || '') ||
          naturalCompare(a.warehouseSpace || '', b.warehouseSpace || '') ||
          naturalCompare(a.serial || '', b.serial || '')
        );
      }
      return (
        naturalCompare(a.seccion || '', b.seccion || '') ||
        naturalCompare(a.anaquel || '', b.anaquel || '') ||
        naturalCompare(a.espacio || '', b.espacio || '') ||
        naturalCompare(a.clave || '', b.clave || '')
      );
    });
  }, [items, isPrinters]);

  const currentItem = routeItems[currentIndex] || null;

  // Helpers para leer campos uniformemente
  const getItemCode = useCallback(
    (it) => (isPrinters ? it?.serial || '' : it?.clave || ''),
    [isPrinters]
  );
  const getItemTitle = useCallback(
    (it) => (isPrinters ? it?.material || it?.serial || '' : it?.nombre || it?.clave || ''),
    [isPrinters]
  );
  const getItemLoc = useCallback(
    (it) => {
      if (!it) return { f1: '', f2: '', f3: '' };
      if (isPrinters) {
        return {
          f1: it.warehouseName || 'Almacén 1',
          f2: it.warehouseRow || 'Sin Asignar',
          f3: it.warehouseSpace || 'Sin espacio'
        };
      }
      return {
        f1: it.seccion || 'Sin sección',
        f2: it.anaquel || 'Sin anaquel',
        f3: it.espacio || 'Sin espacio'
      };
    },
    [isPrinters]
  );

  // Construir frase natural para el asistente de voz
  const buildSpokenPrompt = useCallback(
    (item, index) => {
      if (!item) return '';
      const loc = getItemLoc(item);
      const label = isPrinters
        ? `${item.material || 'equipo'}, serie terminación ${String(item.serial || '').slice(-4)}`
        : `${item.clave}`;

      const placePhrase = isPrinters
        ? `${loc.f1}, ${loc.f2}, espacio ${loc.f3}`
        : `sección ${loc.f1}, anaquel ${loc.f2}, espacio ${loc.f3}`;

      if (index === 0) {
        return `Iniciando recorrido. Producto ${label}, en ${placePhrase}. ¿Es correcta la posición?`;
      }
      return `El siguiente lugar es ${placePhrase}. Producto ${label}. ¿Es correcta la posición?`;
    },
    [getItemLoc, isPrinters]
  );

  // Avanzar al siguiente producto de la ruta
  const advanceToNext = useCallback(() => {
    stopSpeaking();
    stopListening();
    setIsListening(false);
    setLastHeardText('');
    setIsEditingLocation(false);

    if (currentIndex + 1 >= routeItems.length) {
      setPhase('DONE');
      soundEffects.playScanSuccess();
      if (voiceEnabled) {
        speakText('Recorrido completado. Excelente trabajo.');
      }
    } else {
      setCurrentIndex((prev) => prev + 1);
    }
  }, [currentIndex, routeItems.length, voiceEnabled]);

  // Acción: SÍ, ES CORRECTA LA POSICIÓN
  const handleConfirmYes = useCallback(async () => {
    if (!currentItem || isSaving) return;
    stopSpeaking();
    stopListening();
    setIsListening(false);
    setIsSaving(true);

    try {
      if (onConfirmPosition) {
        await onConfirmPosition(currentItem);
      }
      soundEffects.playScanSuccess();
      setVerifiedCount((c) => c + 1);
      advanceToNext();
    } catch (err) {
      console.error('Error confirmando posición en asistente:', err);
      soundEffects.playScanError();
    } finally {
      if (isMountedRef.current) setIsSaving(false);
    }
  }, [currentItem, isSaving, onConfirmPosition, advanceToNext]);

  // Acción: NO, CAMBIAR POSICIÓN
  const handleOpenChangeLocation = useCallback(() => {
    if (!currentItem) return;
    stopSpeaking();
    stopListening();
    setIsListening(false);
    soundEffects.playScanDuplicate();

    const loc = getItemLoc(currentItem);
    setEditField1(loc.f1 === 'Sin sección' ? '' : loc.f1);
    setEditField2(loc.f2 === 'Sin anaquel' || loc.f2 === 'Sin Asignar' ? '' : loc.f2);
    setEditField3(loc.f3 === 'Sin espacio' ? '' : loc.f3);
    setIsEditingLocation(true);

    if (voiceEnabled) {
      speakText('Entendido. Indica la nueva posición en pantalla y guarda.');
    }
  }, [currentItem, getItemLoc, voiceEnabled]);

  // Guardar la nueva ubicación modificada y continuar con el recorrido
  const handleSaveNewLocation = async (e) => {
    e.preventDefault();
    if (!currentItem || isSaving) return;
    setIsSaving(true);
    try {
      const newLoc = isPrinters
        ? {
            warehouseName: editField1.trim() || 'Almacén 1',
            warehouseRow: editField2.trim() || 'Fila 1',
            warehouseSpace: editField3.trim()
          }
        : {
            seccion: editField1.trim().toUpperCase(),
            anaquel: editField2.trim().toUpperCase(),
            espacio: editField3.trim().toUpperCase()
          };

      if (onRelocateItem) {
        await onRelocateItem(currentItem, newLoc);
      }
      soundEffects.playLocationAssigned ? soundEffects.playLocationAssigned() : soundEffects.playScanSuccess();
      setRelocatedCount((c) => c + 1);
      advanceToNext();
    } catch (err) {
      console.error('Error guardando nueva posición:', err);
      soundEffects.playScanError();
      alert('No se pudo guardar la nueva posición: ' + (err.message || 'Error'));
    } finally {
      if (isMountedRef.current) setIsSaving(false);
    }
  };

  // Saltar al siguiente sin marcar cambios
  const handleSkip = () => {
    setSkippedCount((c) => c + 1);
    advanceToNext();
  };

  // Activar escucha de micrófono para el ítem actual
  const triggerMicListen = useCallback(() => {
    if (!micEnabled || !micSupported || isEditingLocation || phase !== 'GUIDING') return;
    setIsListening(true);
    startListening({
      onCommand: (intent, transcript) => {
        if (!isMountedRef.current) return;
        setLastHeardText(transcript || '');
        setIsListening(false);

        if (intent === 'YES') {
          handleConfirmYes();
        } else if (intent === 'NO') {
          handleOpenChangeLocation();
        } else if (intent === 'REPEAT') {
          const phrase = buildSpokenPrompt(currentItem, currentIndex);
          speakText(phrase, { onEnd: () => triggerMicListen() });
        } else if (intent === 'STOP') {
          setMicEnabled(false);
          stopSpeaking();
          stopListening();
        }
      },
      onError: () => {
        if (isMountedRef.current) setIsListening(false);
      },
      onEnd: () => {
        if (isMountedRef.current) setIsListening(false);
      }
    });
  }, [micEnabled, micSupported, isEditingLocation, phase, handleConfirmYes, handleOpenChangeLocation, buildSpokenPrompt, currentItem, currentIndex]);

  // Al cambiar de producto en modo GUIDING, hablar automáticamente y activar micrófono
  useEffect(() => {
    if (!isOpen || phase !== 'GUIDING' || !currentItem || isEditingLocation) return;

    const phrase = buildSpokenPrompt(currentItem, currentIndex);
    if (voiceEnabled) {
      speakText(phrase, {
        onEnd: () => {
          if (isMountedRef.current && micEnabled && !isEditingLocation) {
            setTimeout(() => triggerMicListen(), 250);
          }
        }
      });
    } else if (micEnabled) {
      setTimeout(() => triggerMicListen(), 250);
    }

    return () => {
      stopSpeaking();
      stopListening();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, phase, currentIndex, currentItem, isEditingLocation]);

  // Iniciar recorrido escaneando un producto específico
  const handleStartFromScan = (rawCode) => {
    const code = String(rawCode || '').trim();
    if (!code) return;
    setStartError('');

    let matched = null;
    if (isPrinters) {
      const extracted = extractSerialFromScanned(code);
      matched =
        findSerialMatch(extracted, sortedLocatedItems) ||
        sortedLocatedItems.find(
          (p) =>
            String(p.serial || '').trim().toUpperCase() === code.toUpperCase() ||
            String(p.internalNumber || '').trim() === code
        );
    } else {
      const res = ConsumiblesController.findMatch(code, sortedLocatedItems);
      matched = res?.match || null;
    }

    if (!matched) {
      soundEffects.playScanError();
      setStartError(`No se encontró "${code}" con ubicación registrada. Intenta otra clave/serie o inicia por zona.`);
      return;
    }

    // Construir la ruta empezando EXACTAMENTE en el producto escaneado y siguiendo el orden físico del mismo almacén/sección
    const matchZone = isPrinters
      ? (matched.warehouseName || '').trim().toUpperCase()
      : (matched.seccion || '').trim().toUpperCase();

    const sameZoneItems = sortedLocatedItems.filter((it) => {
      const z = isPrinters
        ? (it.warehouseName || '').trim().toUpperCase()
        : (it.seccion || '').trim().toUpperCase();
      return z === matchZone;
    });

    const pool = sameZoneItems.length > 0 ? sameZoneItems : sortedLocatedItems;
    const startIdx = pool.findIndex((it) =>
      isPrinters ? String(it.serial) === String(matched.serial) : String(it.id) === String(matched.id)
    );

    const orderedRoute = startIdx >= 0 ? pool.slice(startIdx) : [matched, ...pool];
    soundEffects.playScanSuccess();
    setRouteItems(orderedRoute);
    setCurrentIndex(0);
    setPhase('GUIDING');
    setStartScanInput('');
  };

  // Iniciar recorrido desde una Zona (Almacén o Sección) completa en orden
  const handleStartFromZone = () => {
    setStartError('');
    const pool =
      selectedZoneFilter === 'ALL'
        ? sortedLocatedItems
        : sortedLocatedItems.filter((it) => {
            const z = isPrinters ? (it.warehouseName || '').trim() : (it.seccion || '').trim();
            return z === selectedZoneFilter;
          });

    if (pool.length === 0) {
      setStartError('No hay productos con ubicación en la zona seleccionada.');
      return;
    }

    soundEffects.playScanSuccess();
    setRouteItems(pool);
    setCurrentIndex(0);
    setPhase('GUIDING');
  };

  if (!isOpen) return null;

  const currentLoc = getItemLoc(currentItem);
  const nextItem = routeItems[currentIndex + 1] || null;
  const nextLoc = getItemLoc(nextItem);
  const progressPct = routeItems.length > 0 ? Math.round(((currentIndex + (phase === 'DONE' ? 1 : 0)) / routeItems.length) * 100) : 0;

  return (
    <div className="fixed inset-0 z-70 bg-slate-950/95 backdrop-blur-md flex flex-col text-white animate-in fade-in">
      {/* BARRA SUPERIOR DEL ASISTENTE */}
      <div className="px-4 py-3 bg-slate-900 border-b border-slate-800 flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-indigo-500 to-purple-600 flex items-center justify-center text-lg shadow-md shrink-0">
            🎙️
          </div>
          <div className="min-w-0">
            <h2 className="text-sm font-black text-white truncate">
              Asistente Guiado ({isPrinters ? 'Impresoras' : 'Consumibles'})
            </h2>
            <p className="text-[10px] text-indigo-300 font-bold">
              Modo Híbrido: Voz en Orden + Botones Gigantes
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => {
              const next = !voiceEnabled;
              setVoiceEnabled(next);
              if (!next) stopSpeaking();
            }}
            className={`px-2.5 py-1.5 rounded-xl text-xs font-bold border transition cursor-pointer ${
              voiceEnabled
                ? 'bg-indigo-600/30 border-indigo-400 text-indigo-200'
                : 'bg-slate-800 border-slate-700 text-slate-400'
            }`}
            title="Activar/Desactivar voz del asistente"
          >
            {voiceEnabled ? '🔊 Voz' : '🔇 Voz'}
          </button>

          {micSupported && (
            <button
              type="button"
              onClick={() => {
                const next = !micEnabled;
                setMicEnabled(next);
                if (!next) {
                  stopListening();
                  setIsListening(false);
                } else if (phase === 'GUIDING' && !isEditingLocation) {
                  setTimeout(() => triggerMicListen(), 100);
                }
              }}
              className={`px-2.5 py-1.5 rounded-xl text-xs font-bold border transition cursor-pointer ${
                micEnabled
                  ? 'bg-emerald-600/30 border-emerald-400 text-emerald-200'
                  : 'bg-slate-800 border-slate-700 text-slate-400'
              }`}
              title="Activar/Desactivar micrófono (Sí / No)"
            >
              {micEnabled ? '🎙️ Mic' : '🎙️ Off'}
            </button>
          )}

          <button
            type="button"
            onClick={() => {
              stopSpeaking();
              stopListening();
              onClose();
            }}
            className="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 font-bold text-xs cursor-pointer"
          >
            ✕ Salir
          </button>
        </div>
      </div>

      {/* CONTENIDO PRINCIPAL */}
      <div className="flex-1 overflow-y-auto p-4 max-w-lg w-full mx-auto flex flex-col gap-4">
        {/* ============================================================ */}
        {/* FASE 1: INICIO (ESCANEAR PRIMER PRODUCTO O ELEGIR ZONA) */}
        {/* ============================================================ */}
        {phase === 'START' && (
          <div className="flex flex-col gap-4 my-auto">
            <div className="bg-slate-900 border border-indigo-500/40 rounded-3xl p-5 flex flex-col gap-3 shadow-xl">
              <span className="text-[11px] font-black text-indigo-300 uppercase tracking-wider">
                Paso 1 · Escanea el primer producto para comenzar
              </span>
              <p className="text-xs text-slate-300 leading-relaxed">
                Escanea cualquier {isPrinters ? 'impresora' : 'consumible'} del pasillo donde vas a empezar. El asistente te irá cantando en orden cada posición siguiente y te preguntará si está correcta.
              </p>

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  handleStartFromScan(startScanInput);
                }}
                className="flex gap-2 mt-1"
              >
                <input
                  ref={startInputRef}
                  type="text"
                  autoComplete="off"
                  value={startScanInput}
                  onChange={(e) => setStartScanInput(e.target.value)}
                  placeholder={isPrinters ? 'ESCANEA SERIE O # EQUIPO...' : 'ESCANEA CÓDIGO DE BARRAS O CLAVE...'}
                  className="flex-1 bg-slate-950 border-2 border-indigo-500 rounded-2xl px-3.5 py-3 text-sm font-mono font-bold text-white outline-none"
                />
                <button
                  type="button"
                  onClick={() => setIsCameraOpen((prev) => !prev)}
                  className="px-3.5 py-3 bg-slate-800 hover:bg-slate-700 border border-slate-700 rounded-2xl text-lg cursor-pointer"
                  title="Escanear con cámara"
                >
                  📷
                </button>
                <button
                  type="submit"
                  className="px-4 py-3 bg-indigo-600 hover:bg-indigo-500 text-white font-black text-xs rounded-2xl cursor-pointer"
                >
                  Ir
                </button>
              </form>

              {isCameraOpen && (
                <div className="mt-2 rounded-2xl overflow-hidden border border-slate-700">
                  <CameraScanner
                    onScanSuccess={(val) => {
                      setIsCameraOpen(false);
                      handleStartFromScan(val);
                    }}
                    onClose={() => setIsCameraOpen(false)}
                  />
                </div>
              )}

              {startError && (
                <div className="bg-rose-950/80 border border-rose-500/60 text-rose-200 text-xs font-bold p-3 rounded-xl">
                  ⚠️ {startError}
                </div>
              )}
            </div>

            {/* OPCIÓN ALTERNATIVA: EMPEZAR DESDE UN ALMACÉN / SECCIÓN */}
            <div className="bg-slate-900/80 border border-slate-800 rounded-3xl p-5 flex flex-col gap-3">
              <span className="text-[11px] font-black text-slate-400 uppercase tracking-wider">
                O inicia directo desde el principio de una zona
              </span>
              <div className="flex gap-2">
                <select
                  value={selectedZoneFilter}
                  onChange={(e) => setSelectedZoneFilter(e.target.value)}
                  className="flex-1 bg-slate-950 border border-slate-700 rounded-xl px-3 py-2.5 text-xs font-bold text-white outline-none"
                >
                  <option value="ALL">
                    Todas las zonas ({sortedLocatedItems.length} con ubicación)
                  </option>
                  {availableZones.map((z) => (
                    <option key={z} value={z}>
                      {isPrinters ? `Almacén: ${z}` : `Sección: ${z}`}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={handleStartFromZone}
                  className="px-4 py-2.5 bg-emerald-600 hover:bg-emerald-500 text-white font-black text-xs rounded-xl cursor-pointer shrink-0"
                >
                  ▶ Iniciar
                </button>
              </div>
              {!micSupported && (
                <p className="text-[11px] text-amber-300 bg-amber-950/40 border border-amber-700/40 rounded-xl p-2.5">
                  💡 Tu navegador no soporta micrófono continuo, pero la <strong>voz guiada + los 2 botones gigantes</strong> funcionarán al 100%.
                </p>
              )}
            </div>
          </div>
        )}

        {/* ============================================================ */}
        {/* FASE 2: RECORRIDO GUIADO EN VIVO */}
        {/* ============================================================ */}
        {phase === 'GUIDING' && currentItem && (
          <div className="flex-1 flex flex-col justify-between gap-3">
            {/* PROGRESO Y ESTADÍSTICAS */}
            <div className="flex flex-col gap-2">
              <div className="flex items-center justify-between text-xs font-bold">
                <span className="text-slate-300">
                  Posición <strong className="text-white font-mono">{currentIndex + 1}</strong> de{' '}
                  <strong className="text-white font-mono">{routeItems.length}</strong>
                </span>
                <div className="flex items-center gap-2 text-[11px]">
                  <span className="text-emerald-400">✓ {verifiedCount}</span>
                  <span className="text-amber-400">🟡 {relocatedCount}</span>
                  <span className="text-slate-400">⏭️ {skippedCount}</span>
                </div>
              </div>
              <div className="w-full h-2 bg-slate-800 rounded-full overflow-hidden">
                <div
                  className="h-full bg-gradient-to-r from-indigo-500 to-emerald-400 transition-all duration-300"
                  style={{ width: `${progressPct}%` }}
                />
              </div>
            </div>

            {/* TARJETA GIGANTE DEL PRODUCTO Y UBICACIÓN ACTUAL */}
            <div className="bg-gradient-to-b from-slate-900 to-slate-950 border-2 border-indigo-500/60 rounded-3xl p-5 shadow-2xl flex flex-col gap-3">
              {/* Ubicación en grande */}
              <div className="bg-indigo-950/60 border border-indigo-500/40 rounded-2xl p-3.5 text-center">
                <span className="text-[10px] font-black text-indigo-300 uppercase tracking-widest block">
                  📍 Ubicación Esperada
                </span>
                <div className="text-xl sm:text-2xl font-black text-white mt-1 leading-tight">
                  {currentLoc.f1} → {currentLoc.f2}
                </div>
                <div className="mt-1.5 inline-block bg-emerald-500/20 border border-emerald-400/50 text-emerald-300 font-mono font-black text-lg px-4 py-0.5 rounded-xl">
                  Espacio: {currentLoc.f3}
                </div>
              </div>

              {/* Producto */}
              <div className="text-center">
                <span className="inline-block bg-slate-800 border border-slate-700 font-mono font-black text-amber-300 text-sm px-3 py-1 rounded-lg">
                  {getItemCode(currentItem)}
                </span>
                <h3 className="text-base font-black text-white mt-2 leading-snug">
                  {getItemTitle(currentItem)}
                </h3>
                {!isPrinters && (
                  <p className="text-xs text-slate-400 mt-1 font-mono">
                    Existencias en sistema: <strong className="text-emerald-300">{currentItem.existencias ?? 0} pzas</strong>
                  </p>
                )}
              </div>

              {/* Estado del micrófono / comandos */}
              {!isEditingLocation && (
                <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-800">
                  <button
                    type="button"
                    onClick={() => {
                      const phrase = buildSpokenPrompt(currentItem, currentIndex);
                      speakText(phrase, {
                        onEnd: () => {
                          if (micEnabled) triggerMicListen();
                        }
                      });
                    }}
                    className="text-xs bg-slate-800 hover:bg-slate-700 text-indigo-300 font-bold px-3 py-1.5 rounded-xl cursor-pointer"
                  >
                    🔁 Repetir Voz
                  </button>

                  {micSupported && micEnabled && (
                    <button
                      type="button"
                      onClick={triggerMicListen}
                      className={`text-xs font-bold px-3 py-1.5 rounded-xl border transition cursor-pointer flex items-center gap-1.5 ${
                        isListening
                          ? 'bg-emerald-600/30 border-emerald-400 text-emerald-200 animate-pulse'
                          : 'bg-slate-800 border-slate-700 text-slate-300'
                      }`}
                    >
                      <span>🎙️</span>
                      <span>{isListening ? 'Escuchando "Sí" o "No"...' : 'Tocar para hablar'}</span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={handleSkip}
                    className="text-xs bg-slate-800 hover:bg-slate-700 text-slate-400 font-bold px-3 py-1.5 rounded-xl cursor-pointer"
                  >
                    ⏭️ Saltar
                  </button>
                </div>
              )}

              {lastHeardText && !isEditingLocation && (
                <p className="text-[11px] text-center text-slate-400">
                  Último escuchado: <span className="text-slate-200 font-mono">"{lastHeardText}"</span>
                </p>
              )}
            </div>

            {/* SI RESPONDIÓ "NO, CAMBIAR POSICIÓN" -> FORMULARIO INLINE RÁPIDO */}
            {isEditingLocation ? (
              <form
                onSubmit={handleSaveNewLocation}
                className="bg-amber-950/40 border-2 border-amber-500 rounded-3xl p-4 flex flex-col gap-3 animate-in zoom-in-95"
              >
                <div className="flex items-center justify-between">
                  <span className="text-xs font-black text-amber-300 uppercase">
                    🟡 Capturar Nueva Posición
                  </span>
                  <button
                    type="button"
                    onClick={() => setIsEditingLocation(false)}
                    className="text-xs text-slate-400 hover:text-white font-bold"
                  >
                    Cancelar
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <div>
                    <label className="text-[10px] font-bold text-slate-300 uppercase block mb-1">
                      {isPrinters ? 'Almacén' : 'Sección'}
                    </label>
                    {isPrinters && availableWarehouses.length > 0 ? (
                      <select
                        value={editField1}
                        onChange={(e) => setEditField1(e.target.value)}
                        className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2.5 text-xs font-bold text-white outline-none focus:border-amber-400"
                      >
                        {!availableWarehouses.includes(editField1) && editField1 && (
                          <option value={editField1}>{editField1}</option>
                        )}
                        {availableWarehouses.map((w) => (
                          <option key={w} value={w}>{w}</option>
                        ))}
                      </select>
                    ) : (
                      <input
                        type="text"
                        value={editField1}
                        onChange={(e) => setEditField1(e.target.value)}
                        placeholder={isPrinters ? 'Almacén...' : 'Ej. ANDEN, A1...'}
                        className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2.5 text-xs font-bold text-white outline-none focus:border-amber-400"
                      />
                    )}
                  </div>

                  <div>
                    <label className="text-[10px] font-bold text-slate-300 uppercase block mb-1">
                      {isPrinters ? 'Fila / Pasillo' : 'Anaquel'}
                    </label>
                    {isPrinters && availableRows.length > 0 ? (
                      <select
                        value={editField2}
                        onChange={(e) => setEditField2(e.target.value)}
                        className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2.5 text-xs font-bold text-white outline-none focus:border-amber-400"
                      >
                        {!availableRows.includes(editField2) && editField2 && (
                          <option value={editField2}>{editField2}</option>
                        )}
                        {availableRows.map((r) => (
                          <option key={r} value={r}>{r}</option>
                        ))}
                      </select>
                    ) : (
                      <input
                        type="text"
                        value={editField2}
                        onChange={(e) => setEditField2(e.target.value)}
                        placeholder={isPrinters ? 'Pasillo 2...' : 'Ej. T01, BOD...'}
                        className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2.5 text-xs font-bold text-white outline-none focus:border-amber-400"
                      />
                    )}
                  </div>

                  <div>
                    <label className="text-[10px] font-bold text-slate-300 uppercase block mb-1">
                      Espacio
                    </label>
                    <input
                      type="text"
                      autoFocus
                      value={editField3}
                      onChange={(e) => setEditField3(e.target.value)}
                      placeholder="Ej. 11, F04..."
                      className="w-full bg-slate-950 border border-amber-400 rounded-xl px-3 py-2.5 text-xs font-mono font-black text-amber-300 outline-none"
                    />
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={isSaving}
                  className="w-full py-3.5 bg-amber-500 hover:bg-amber-400 text-slate-950 font-black text-sm rounded-2xl shadow-lg cursor-pointer active:scale-98 disabled:opacity-50"
                >
                  {isSaving ? 'Guardando...' : '💾 Guardar Cambio y Seguir al Siguiente'}
                </button>
              </form>
            ) : (
              /* 2 BOTONES GIGANTES PARA CONTESTAR SIN LEER (HÍBRIDO VOZ + PULGAR) */
              <div className="flex flex-col gap-2.5">
                <div className="grid grid-cols-2 gap-3">
                  <button
                    type="button"
                    disabled={isSaving}
                    onClick={handleConfirmYes}
                    className="py-6 px-3 bg-gradient-to-b from-emerald-500 to-emerald-600 hover:from-emerald-400 hover:to-emerald-500 text-white font-black rounded-3xl shadow-xl shadow-emerald-600/30 flex flex-col items-center justify-center gap-1.5 cursor-pointer active:scale-95 transition disabled:opacity-50"
                  >
                    <span className="text-3xl">🟢</span>
                    <span className="text-base leading-tight">SÍ, CORRECTO</span>
                    <span className="text-[10px] text-emerald-100 font-semibold">Confirmar y seguir</span>
                  </button>

                  <button
                    type="button"
                    disabled={isSaving}
                    onClick={handleOpenChangeLocation}
                    className="py-6 px-3 bg-gradient-to-b from-amber-500 to-amber-600 hover:from-amber-400 hover:to-amber-500 text-slate-950 font-black rounded-3xl shadow-xl shadow-amber-600/30 flex flex-col items-center justify-center gap-1.5 cursor-pointer active:scale-95 transition disabled:opacity-50"
                  >
                    <span className="text-3xl">🟡</span>
                    <span className="text-base leading-tight">NO, CAMBIAR</span>
                    <span className="text-[10px] text-amber-950 font-bold">Editar posición</span>
                  </button>
                </div>

                {/* Vista previa del siguiente en cola */}
                {nextItem && (
                  <div className="bg-slate-900/70 border border-slate-800 rounded-2xl px-3.5 py-2 flex items-center justify-between text-[11px] text-slate-400">
                    <span className="truncate">
                      Siguiente: <strong className="text-slate-200 font-mono">{getItemCode(nextItem)}</strong>
                    </span>
                    <span className="shrink-0 font-mono text-indigo-300 font-bold ml-2">
                      {nextLoc.f2} [{nextLoc.f3}]
                    </span>
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* ============================================================ */}
        {/* FASE 3: RECORRIDO TERMINADO */}
        {/* ============================================================ */}
        {phase === 'DONE' && (
          <div className="my-auto bg-slate-900 border-2 border-emerald-500 rounded-3xl p-6 text-center flex flex-col gap-4 shadow-2xl">
            <div className="w-20 h-20 rounded-full bg-emerald-600/20 border-2 border-emerald-400 mx-auto flex items-center justify-center text-4xl">
              🎉
            </div>
            <h3 className="text-xl font-black text-white">¡Recorrido Completado!</h3>
            <div className="grid grid-cols-3 gap-2 text-xs">
              <div className="bg-slate-950 p-3 rounded-2xl border border-slate-800">
                <div className="text-2xl font-black text-emerald-400">{verifiedCount}</div>
                <div className="text-[10px] text-slate-400 font-bold uppercase mt-0.5">Correctos</div>
              </div>
              <div className="bg-slate-950 p-3 rounded-2xl border border-slate-800">
                <div className="text-2xl font-black text-amber-400">{relocatedCount}</div>
                <div className="text-[10px] text-slate-400 font-bold uppercase mt-0.5">Reubicados</div>
              </div>
              <div className="bg-slate-950 p-3 rounded-2xl border border-slate-800">
                <div className="text-2xl font-black text-slate-400">{skippedCount}</div>
                <div className="text-[10px] text-slate-400 font-bold uppercase mt-0.5">Saltados</div>
              </div>
            </div>
            <div className="flex gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => {
                  setPhase('START');
                  setVerifiedCount(0);
                  setRelocatedCount(0);
                  setSkippedCount(0);
                }}
                className="flex-1 py-3 bg-indigo-600 hover:bg-indigo-500 text-white font-black text-xs rounded-2xl cursor-pointer"
              >
                🔄 Nuevo Recorrido
              </button>
              <button
                type="button"
                onClick={onClose}
                className="flex-1 py-3 bg-slate-800 hover:bg-slate-700 text-slate-200 font-bold text-xs rounded-2xl cursor-pointer"
              >
                Cerrar
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
