// src/components/AuditarSalidasModal.jsx
import { useState, useMemo, useRef, useEffect } from 'react';
import * as XLSX from 'xlsx';
import { extractSeriesFromExcel } from '../utils/excelParser.js';
import { InventoryRepository } from '../services/InventoryRepository.js';
import { soundEffects } from '../utils/soundEffects.js';
import { extractSerialFromScanned } from '../utils/serialMatcher.js';
import CameraScanner from './CameraScanner.jsx';

/**
 * Módulo: Auditar Salidas (PDF / Excel + Validación contra Bajas + Escaneo Físico + Reporte Excel)
 *
 * Permite subir un documento (PDF o Excel) con los números de serie de las máquinas que se van,
 * validar automáticamente cuáles ya tienen BAJA registrada en el sistema, escanear con pistola/cámara
 * las máquinas en físico para confirmar que realmente salen, recibir avisos inmediatos ante discrepancias
 * y descargar el reporte final en Excel.
 */
export default function AuditarSalidasModal({ isOpen, onClose, batches = [] }) {
  const [fileName, setFileName] = useState('');
  const [isParsing, setIsParsing] = useState(false);
  const [parseProgress, setParseProgress] = useState('');
  const [auditItems, setAuditItems] = useState([]);
  const [unauthorizedScans, setUnauthorizedScans] = useState([]); // Series leídas en físico que NO venían en el archivo

  // Escaneo físico con pistola o cámara
  const [scanInput, setScanInput] = useState('');
  const [isCameraOpen, setIsCameraOpen] = useState(false);
  const [alertBanner, setAlertBanner] = useState(null); // { type: 'success' | 'warning' | 'error', title, message }

  // Filtros de tabla
  const [statusFilter, setStatusFilter] = useState('ALL'); // 'ALL' | 'PHYSICAL_OK' | 'PHYSICAL_PENDING' | 'BAJA_OK' | 'EN_ALMACEN' | 'NO_ENCONTRADA'
  const [searchQuery, setSearchQuery] = useState('');

  const fileInputRef = useRef(null);
  const scanInputRef = useRef(null);

  useEffect(() => {
    if (!isOpen) {
      setIsCameraOpen(false);
    }
  }, [isOpen]);

  // Construir índice global de TODAS las series del sistema (bajas + disponibles + historial de bajas)
  const systemIndex = useMemo(() => {
    const map = new Map();

    // 1. Recorrer todos los lotes (priorizando registros con BAJA si una serie aparece en varios lotes)
    for (const batch of batches || []) {
      const list = batch.expectedSeries || [];
      for (const p of list) {
        const serial = String(p.serial || p.serial_number || '').trim().toUpperCase();
        if (!serial) continue;

        const isBaja = Boolean(
          p.isBaja ||
          String(p.status || p.printer_status || '').toUpperCase().includes('BAJA')
        );

        const existing = map.get(serial);
        if (!existing || (isBaja && !existing.isBaja)) {
          const wh = p.warehouseName || p.warehouse_name || '';
          const row = p.warehouseRow || p.warehouse_row || '';
          const sp = p.warehouseSpace || p.warehouse_space || '';
          const locStr = row && row !== 'Sin Asignar'
            ? `${wh || 'Almacén'} → ${row}${sp ? ` [${sp}]` : ''}`
            : 'Sin Ubicación';

          map.set(serial, {
            serial,
            material: p.material || p.material_model || '',
            isBaja,
            status: isBaja ? 'BAJA' : (p.isConsulta ? 'CONSULTA' : 'DISPONIBLE'),
            bajaAt: p.bajaAt || p.baja_at || p.departure_date || null,
            requestedBy: p.requestedBy || p.requested_by || '',
            dispatchedBy: p.dispatchedBy || p.dispatched_by || '',
            bajaReason: p.bajaReason || p.baja_reason || '',
            location: locStr,
            batchFolio: batch.folio || batch.name || ''
          });
        }
      }
    }

    // 2. Enriquecer desde historial local de sesiones de bajas por si alguna baja no está en un lote activo
    try {
      const sessions = InventoryRepository.getBajasSessionsHistory() || [];
      for (const sess of sessions) {
        for (const it of sess.items || []) {
          const serial = String(it.serial || '').trim().toUpperCase();
          if (!serial) continue;
          const prev = map.get(serial);
          if (!prev || !prev.isBaja) {
            map.set(serial, {
              serial,
              material: it.material || prev?.material || '',
              isBaja: true,
              status: 'BAJA',
              bajaAt: it.bajaAt || it.scannedAt || sess.closedAt || sess.date || prev?.bajaAt || null,
              requestedBy: it.requestedBy || sess.requestedBy || prev?.requestedBy || '',
              dispatchedBy: it.dispatchedBy || it.operator || sess.operator || prev?.dispatchedBy || '',
              bajaReason: it.reason || sess.reason || prev?.bajaReason || 'Salida de almacén',
              location: prev?.location || 'Dado de Baja',
              batchFolio: sess.folio || prev?.batchFolio || ''
            });
          }
        }
      }
    } catch {
      // ignorar
    }

    return map;
  }, [batches]);

  const showAlert = (type, title, message) => {
    setAlertBanner({ type, title, message, id: Date.now() });
  };

  // Normalización flexible para encontrar coincidencias aunque falten/sobren ceros o espacios
  const findInSystemFlexible = (rawSerial) => {
    const s = String(rawSerial || '').trim().toUpperCase();
    if (!s) return null;
    if (systemIndex.has(s)) return systemIndex.get(s);

    const noLeadingZeros = s.replace(/^0+/, '');
    const noTrailingZeros = s.replace(/0+$/, '');
    for (const [key, val] of systemIndex.entries()) {
      if (key.replace(/^0+/, '') === noLeadingZeros && noLeadingZeros.length >= 5) return val;
      if (key.replace(/0+$/, '') === noTrailingZeros && noTrailingZeros.length >= 6) return val;
    }
    return null;
  };

  // Procesar archivo PDF o Excel subido
  const handleFileUpload = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setIsParsing(true);
    setParseProgress(`Leyendo "${file.name}"...`);
    setAlertBanner(null);

    try {
      const ext = file.name.split('.').pop().toLowerCase();
      let extracted = [];

      if (ext === 'pdf') {
        const { extractSeriesFromPDF } = await import('../utils/pdfParser.js');
        const res = await extractSeriesFromPDF(file, (msg) => {
          if (typeof msg === 'string') setParseProgress(msg);
        });
        extracted = Array.isArray(res) ? res : (res?.series || []);
      } else if (['xlsx', 'xls', 'csv'].includes(ext)) {
        const res = await extractSeriesFromExcel(file);
        extracted = Array.isArray(res) ? res : (res?.series || []);
      } else {
        throw new Error('Formato no soportado. Sube un archivo PDF, XLSX, XLS o CSV.');
      }

      // Deduplicar y cruzar cada serie contra las bajas y el inventario del sistema
      const seen = new Set();
      const audited = [];

      for (const entry of extracted) {
        const rawSerial = typeof entry === 'string'
          ? entry
          : (entry?.serial || entry?.serial_number || '');
        const serial = String(rawSerial).trim().toUpperCase();
        if (!serial || seen.has(serial)) continue;
        seen.add(serial);

        const sysMatch = findInSystemFlexible(serial);
        let systemStatus = 'NO_ENCONTRADA';
        let observation = 'Serie no registrada en bajas ni en inventario del sistema.';

        if (sysMatch) {
          if (sysMatch.isBaja) {
            systemStatus = 'BAJA_OK';
            observation = 'Baja registrada correctamente en el sistema.';
          } else {
            systemStatus = 'EN_ALMACEN';
            observation = `Sigue en almacén (${sysMatch.status}) en ${sysMatch.location}. Falta registrar su baja.`;
          }
        }

        audited.push({
          serial,
          fileMaterial: (typeof entry === 'object' ? (entry?.material || entry?.modelo || '') : '') || sysMatch?.material || '',
          systemStatus, // 'BAJA_OK' | 'EN_ALMACEN' | 'NO_ENCONTRADA'
          sysMatch,
          physicalVerified: false,
          physicalVerifiedAt: null,
          observation
        });
      }

      if (audited.length === 0) {
        soundEffects.playScanError();
        showAlert('error', 'Sin series detectadas', `No se encontraron números de serie válidos en "${file.name}".`);
        return;
      }

      setFileName(file.name);
      setAuditItems(audited);
      setUnauthorizedScans([]);
      setStatusFilter('ALL');
      setSearchQuery('');

      const sinBaja = audited.filter(i => i.systemStatus === 'EN_ALMACEN').length;
      const noExisten = audited.filter(i => i.systemStatus === 'NO_ENCONTRADA').length;
      const conBaja = audited.filter(i => i.systemStatus === 'BAJA_OK').length;

      if (sinBaja > 0 || noExisten > 0) {
        soundEffects.playScanDuplicate();
        showAlert(
          'warning',
          `Archivo cargado: ${audited.length} series (${conBaja} con baja)`,
          `⚠️ Aviso: ${sinBaja} siguen en almacén sin baja y ${noExisten} no existen en el sistema. Ya puedes escanear las máquinas en físico.`
        );
      } else {
        soundEffects.playScanSuccess();
        showAlert(
          'success',
          `✓ ${audited.length} series validadas con baja en sistema`,
          'Todas las series del documento tienen baja registrada. Escanea ahora las máquinas en físico para confirmar su salida.'
        );
      }

      setTimeout(() => scanInputRef.current?.focus(), 150);
    } catch (err) {
      console.error('Error auditando salidas:', err);
      soundEffects.playScanError();
      showAlert('error', 'Error al leer el archivo', err.message || 'Verifica el formato del documento.');
    } finally {
      setIsParsing(false);
      setParseProgress('');
      e.target.value = '';
    }
  };

  // Escanear físicamente una máquina que se va (pistola lectora o cámara)
  const handlePhysicalScan = (rawCode = scanInput) => {
    const cleanRaw = String(rawCode || '').trim();
    if (!cleanRaw || auditItems.length === 0) return;

    const extracted = extractSerialFromScanned(cleanRaw).trim().toUpperCase();
    const rawUpper = cleanRaw.toUpperCase();
    const nowTime = new Date().toLocaleTimeString('es-MX', { hour12: true });

    // Buscar coincidencia dentro del documento cargado
    const idx = auditItems.findIndex((it) => {
      if (it.serial === extracted || it.serial === rawUpper) return true;
      const sTrim = it.serial.replace(/^0+/, '');
      const eTrim = extracted.replace(/^0+/, '');
      if (sTrim.length >= 5 && sTrim === eTrim) return true;
      return false;
    });

    if (idx === -1) {
      // ALERTA ROJA: La máquina escaneada en físico NO viene en el archivo de salidas
      soundEffects.playScanError();
      const sysInfo = findInSystemFlexible(extracted);
      const alertEntry = {
        id: `${Date.now()}_${Math.random()}`,
        serial: extracted || rawUpper,
        scannedAt: nowTime,
        material: sysInfo?.material || 'Desconocido',
        systemStatus: sysInfo ? (sysInfo.isBaja ? 'CON BAJA EN SISTEMA' : `EN ALMACÉN (${sysInfo.location})`) : 'NO EXISTE EN SISTEMA'
      };
      setUnauthorizedScans((prev) => [
        alertEntry,
        ...prev.filter((u) => u.serial !== alertEntry.serial)
      ]);
      showAlert(
        'error',
        `🚨 ¡ALERTA! Máquina NO autorizada en el documento: ${alertEntry.serial}`,
        `Esta serie NO aparece en "${fileName}". Estado en sistema: ${alertEntry.systemStatus}. Verifica antes de subirla.`
      );
      setScanInput('');
      return;
    }

    const target = auditItems[idx];

    if (target.physicalVerified) {
      soundEffects.playScanDuplicate();
      showAlert(
        'warning',
        `⚠️ Serie ya verificada en físico: ${target.serial}`,
        `Esta máquina ya había sido escaneada físicamente a las ${target.physicalVerifiedAt}.`
      );
      setScanInput('');
      return;
    }

    // Marcar como verificada en físico
    const updatedList = [...auditItems];
    updatedList[idx] = {
      ...target,
      physicalVerified: true,
      physicalVerifiedAt: nowTime
    };
    setAuditItems(updatedList);

    if (target.systemStatus === 'BAJA_OK') {
      soundEffects.playScanSuccess();
      showAlert(
        'success',
        `✓ Salida Física Confirmada: ${target.serial}`,
        `Coincide con el documento y tiene BAJA registrada (${target.sysMatch?.requestedBy || 'Sin solicitante'}).`
      );
    } else if (target.systemStatus === 'EN_ALMACEN') {
      soundEffects.playScanDuplicate();
      showAlert(
        'warning',
        `⚠️ ¡AVISO! Salió en físico SIN BAJA en sistema: ${target.serial}`,
        `Viene en el archivo y se escaneó físicamente, pero en el sistema sigue en ${target.sysMatch?.location || 'Almacén'}. Recuerda darle baja.`
      );
    } else {
      soundEffects.playScanDuplicate();
      showAlert(
        'warning',
        `⚠️ Salida física de serie NO registrada en sistema: ${target.serial}`,
        `Se confirmó en físico contra el archivo, pero la serie no figuraba en inventario ni en bajas.`
      );
    }

    setScanInput('');
  };

  // Estadísticas en vivo
  const stats = useMemo(() => {
    const total = auditItems.length;
    const bajaOk = auditItems.filter((i) => i.systemStatus === 'BAJA_OK').length;
    const enAlmacen = auditItems.filter((i) => i.systemStatus === 'EN_ALMACEN').length;
    const noEncontrada = auditItems.filter((i) => i.systemStatus === 'NO_ENCONTRADA').length;
    const physicalOk = auditItems.filter((i) => i.physicalVerified).length;
    const physicalPending = total - physicalOk;
    return { total, bajaOk, enAlmacen, noEncontrada, physicalOk, physicalPending };
  }, [auditItems]);

  // Filtrado de la tabla
  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return auditItems.filter((it) => {
      if (statusFilter === 'PHYSICAL_OK' && !it.physicalVerified) return false;
      if (statusFilter === 'PHYSICAL_PENDING' && it.physicalVerified) return false;
      if (statusFilter === 'BAJA_OK' && it.systemStatus !== 'BAJA_OK') return false;
      if (statusFilter === 'EN_ALMACEN' && it.systemStatus !== 'EN_ALMACEN') return false;
      if (statusFilter === 'NO_ENCONTRADA' && it.systemStatus !== 'NO_ENCONTRADA') return false;

      if (!q) return true;
      return (
        it.serial.toLowerCase().includes(q) ||
        String(it.fileMaterial || '').toLowerCase().includes(q) ||
        String(it.sysMatch?.requestedBy || '').toLowerCase().includes(q) ||
        String(it.sysMatch?.location || '').toLowerCase().includes(q)
      );
    });
  }, [auditItems, statusFilter, searchQuery]);

  // Descargar Reporte de Auditoría en Excel (2 pestañas: Auditoría + Alertas fuera de archivo)
  const handleExportExcel = () => {
    if (auditItems.length === 0) return;

    const wb = XLSX.utils.book_new();

    const formatDate = (val) => {
      if (!val) return '-';
      try {
        const d = new Date(val);
        if (isNaN(d.getTime())) return String(val);
        return d.toLocaleString('es-MX', { hour12: true });
      } catch {
        return String(val);
      }
    };

    const mainRows = auditItems.map((it, idx) => {
      const sysLabel =
        it.systemStatus === 'BAJA_OK'
          ? 'CON BAJA EN SISTEMA'
          : it.systemStatus === 'EN_ALMACEN'
          ? 'AVISO: SIN BAJA (SIGUE EN ALMACÉN)'
          : 'AVISO: NO EXISTE EN SISTEMA';

      let finalNote = it.observation;
      if (it.physicalVerified && it.systemStatus === 'BAJA_OK') {
        finalNote = 'OK: Validada en archivo, baja en sistema y salida física confirmada.';
      } else if (it.physicalVerified && it.systemStatus !== 'BAJA_OK') {
        finalNote = `ALERTA: Salió en físico pero ${it.observation}`;
      } else if (!it.physicalVerified && it.systemStatus === 'BAJA_OK') {
        finalNote = 'PENDIENTE FÍSICO: Tiene baja en sistema pero NO fue escaneada en físico.';
      }

      return {
        'NO.': idx + 1,
        'NÚMERO DE SERIE': it.serial,
        'MODELO': it.fileMaterial || it.sysMatch?.material || '',
        'ESTATUS EN SISTEMA': sysLabel,
        'VERIFICADO EN FÍSICO': it.physicalVerified ? 'SÍ - SALIÓ EN FÍSICO' : 'NO ESCANEADA',
        'HORA VERIFICACIÓN FÍSICA': it.physicalVerifiedAt || '-',
        'FECHA DE BAJA': formatDate(it.sysMatch?.bajaAt),
        'SOLICITÓ': it.sysMatch?.requestedBy || '-',
        'ENTREGÓ': it.sysMatch?.dispatchedBy || '-',
        'UBICACIÓN EN ALMACÉN': it.sysMatch?.location || '-',
        'AVISO / OBSERVACIÓN': finalNote
      };
    });

    const ws1 = XLSX.utils.json_to_sheet(mainRows);
    ws1['!cols'] = [
      { wch: 6 },
      { wch: 22 },
      { wch: 22 },
      { wch: 32 },
      { wch: 22 },
      { wch: 20 },
      { wch: 22 },
      { wch: 20 },
      { wch: 20 },
      { wch: 26 },
      { wch: 48 }
    ];
    XLSX.utils.book_append_sheet(wb, ws1, 'AUDITORIA_SALIDAS');

    if (unauthorizedScans.length > 0) {
      const alertRows = unauthorizedScans.map((u, idx) => ({
        'NO.': idx + 1,
        'NÚMERO DE SERIE': u.serial,
        'MODELO': u.material,
        'HORA ESCANEO': u.scannedAt,
        'ESTADO EN SISTEMA': u.systemStatus,
        'ALERTA': `Escaneada en físico pero NO aparece en el archivo "${fileName}"`
      }));
      const ws2 = XLSX.utils.json_to_sheet(alertRows);
      ws2['!cols'] = [{ wch: 6 }, { wch: 22 }, { wch: 22 }, { wch: 18 }, { wch: 28 }, { wch: 48 }];
      XLSX.utils.book_append_sheet(wb, ws2, 'ALERTAS_FUERA_ARCHIVO');
    }

    const dateStr = new Date().toISOString().slice(0, 10);
    const safeName = (fileName || 'Salidas').replace(/\.[^/.]+$/, '').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 30);
    XLSX.writeFile(wb, `Auditoria_Salidas_${safeName}_${dateStr}.xlsx`);
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-60 bg-slate-950/80 backdrop-blur-xs flex items-center justify-center p-2 sm:p-4 animate-in fade-in">
      <div className="bg-white w-full max-w-6xl max-h-[94vh] rounded-3xl shadow-2xl border border-slate-200 flex flex-col overflow-hidden">
        {/* ENCABEZADO */}
        <div className="bg-gradient-to-r from-slate-900 via-slate-800 to-rose-950 text-white px-5 py-4 flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-2xl bg-rose-600/30 border border-rose-400/50 flex items-center justify-center text-2xl shrink-0">
              🔍
            </div>
            <div>
              <h2 className="text-base sm:text-lg font-black tracking-tight">
                Auditar Salidas (Validación de Bajas y Verificación Física)
              </h2>
              <p className="text-[11px] text-slate-300">
                Sube un PDF o Excel de salidas, valida contra las bajas del sistema y escanea en físico las máquinas que realmente se van.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <input
              ref={fileInputRef}
              type="file"
              accept=".pdf,.xlsx,.xls,.csv"
              onChange={handleFileUpload}
              className="hidden"
            />
            <button
              type="button"
              disabled={isParsing}
              onClick={() => fileInputRef.current?.click()}
              className="px-3.5 py-2 bg-rose-600 hover:bg-rose-500 text-white font-black text-xs rounded-xl transition shadow-sm flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <span>📄</span>
              <span>{isParsing ? 'Leyendo...' : auditItems.length > 0 ? 'Subir Otro Archivo' : 'Subir PDF o Excel'}</span>
            </button>

            {auditItems.length > 0 && (
              <button
                type="button"
                onClick={handleExportExcel}
                className="px-3.5 py-2 bg-emerald-600 hover:bg-emerald-500 text-white font-black text-xs rounded-xl transition shadow-sm flex items-center gap-1.5 cursor-pointer"
              >
                <span>📥</span>
                <span>Descargar Reporte Excel</span>
              </button>
            )}

            <button
              type="button"
              onClick={onClose}
              className="px-3 py-2 bg-slate-700 hover:bg-slate-600 text-slate-200 font-bold text-xs rounded-xl cursor-pointer"
            >
              ✕ Cerrar
            </button>
          </div>
        </div>

        {/* CUERPO PRINCIPAL */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 flex flex-col gap-4 bg-slate-50">
          {/* AVISO / BANNER DE ALERTA EN TIEMPO REAL */}
          {alertBanner && (
            <div
              className={`p-3.5 rounded-2xl border-2 flex items-start justify-between gap-3 animate-in fade-in ${
                alertBanner.type === 'success'
                  ? 'bg-emerald-50 border-emerald-400 text-emerald-950'
                  : alertBanner.type === 'warning'
                  ? 'bg-amber-50 border-amber-400 text-amber-950'
                  : 'bg-rose-50 border-rose-500 text-rose-950'
              }`}
            >
              <div>
                <h4 className="font-black text-xs sm:text-sm">{alertBanner.title}</h4>
                <p className="text-xs mt-0.5 font-medium opacity-90">{alertBanner.message}</p>
              </div>
              <button
                type="button"
                onClick={() => setAlertBanner(null)}
                className="text-xs font-black opacity-60 hover:opacity-100 p-1"
              >
                ✕
              </button>
            </div>
          )}

          {/* ESTADO VACÍO: ZONA PARA SUBIR ARCHIVO */}
          {auditItems.length === 0 ? (
            <div
              onClick={() => !isParsing && fileInputRef.current?.click()}
              className="my-auto border-2 border-dashed border-slate-300 hover:border-rose-400 bg-white rounded-3xl p-10 text-center flex flex-col items-center justify-center gap-3 cursor-pointer transition"
            >
              {isParsing ? (
                <>
                  <div className="w-12 h-12 border-4 border-slate-200 border-t-rose-600 rounded-full animate-spin"></div>
                  <p className="text-sm font-black text-slate-800">{parseProgress || 'Analizando documento...'}</p>
                </>
              ) : (
                <>
                  <div className="w-16 h-16 rounded-2xl bg-rose-50 text-rose-600 flex items-center justify-center text-3xl">
                    📤
                  </div>
                  <h3 className="text-base font-black text-slate-800">
                    Sube el archivo PDF o Excel con las series que van de salida
                  </h3>
                  <p className="text-xs text-slate-500 max-w-md leading-relaxed">
                    El sistema reconocerá automáticamente los números de serie, validará si ya tienen <strong>Baja</strong> registrada, y te permitirá escanear las máquinas en físico con pistola o cámara para confirmar que realmente salen.
                  </p>
                  <span className="mt-2 px-5 py-2.5 bg-rose-600 text-white font-black text-xs rounded-xl shadow-sm">
                    Seleccionar PDF / Excel
                  </span>
                </>
              )}
            </div>
          ) : (
            <>
              {/* TARJETAS DE RESUMEN Y AVISOS */}
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
                <button
                  type="button"
                  onClick={() => setStatusFilter('ALL')}
                  className={`p-3 rounded-2xl border text-left transition cursor-pointer ${
                    statusFilter === 'ALL' ? 'bg-slate-900 text-white border-slate-900' : 'bg-white border-slate-200 hover:border-slate-300'
                  }`}
                >
                  <span className="text-[10px] font-bold uppercase opacity-70 block">Total Archivo</span>
                  <span className="text-xl font-black font-mono">{stats.total}</span>
                </button>

                <button
                  type="button"
                  onClick={() => setStatusFilter('PHYSICAL_OK')}
                  className={`p-3 rounded-2xl border text-left transition cursor-pointer ${
                    statusFilter === 'PHYSICAL_OK' ? 'bg-blue-600 text-white border-blue-600' : 'bg-blue-50/70 border-blue-200 text-blue-900'
                  }`}
                >
                  <span className="text-[10px] font-bold uppercase opacity-80 block">📦 Salida Física ✓</span>
                  <span className="text-xl font-black font-mono">{stats.physicalOk} / {stats.total}</span>
                </button>

                <button
                  type="button"
                  onClick={() => setStatusFilter('PHYSICAL_PENDING')}
                  className={`p-3 rounded-2xl border text-left transition cursor-pointer ${
                    statusFilter === 'PHYSICAL_PENDING' ? 'bg-slate-700 text-white border-slate-700' : 'bg-white border-slate-200 text-slate-800'
                  }`}
                >
                  <span className="text-[10px] font-bold uppercase opacity-70 block">⏳ Falta Físico</span>
                  <span className="text-xl font-black font-mono">{stats.physicalPending}</span>
                </button>

                <button
                  type="button"
                  onClick={() => setStatusFilter('BAJA_OK')}
                  className={`p-3 rounded-2xl border text-left transition cursor-pointer ${
                    statusFilter === 'BAJA_OK' ? 'bg-emerald-600 text-white border-emerald-600' : 'bg-emerald-50/70 border-emerald-200 text-emerald-900'
                  }`}
                >
                  <span className="text-[10px] font-bold uppercase opacity-80 block">🟢 Con Baja</span>
                  <span className="text-xl font-black font-mono">{stats.bajaOk}</span>
                </button>

                <button
                  type="button"
                  onClick={() => setStatusFilter('EN_ALMACEN')}
                  className={`p-3 rounded-2xl border text-left transition cursor-pointer ${
                    statusFilter === 'EN_ALMACEN' ? 'bg-amber-500 text-slate-950 border-amber-500' : 'bg-amber-50/80 border-amber-300 text-amber-900'
                  }`}
                >
                  <span className="text-[10px] font-bold uppercase opacity-80 block">🟡 Sin Baja (Aviso)</span>
                  <span className="text-xl font-black font-mono">{stats.enAlmacen}</span>
                </button>

                <button
                  type="button"
                  onClick={() => setStatusFilter('NO_ENCONTRADA')}
                  className={`p-3 rounded-2xl border text-left transition cursor-pointer ${
                    statusFilter === 'NO_ENCONTRADA' ? 'bg-rose-600 text-white border-rose-600' : 'bg-rose-50/80 border-rose-300 text-rose-900'
                  }`}
                >
                  <span className="text-[10px] font-bold uppercase opacity-80 block">🔴 No en Sistema</span>
                  <span className="text-xl font-black font-mono">{stats.noEncontrada}</span>
                </button>
              </div>

              {/* BARRA DE VERIFICACIÓN FÍSICA CON PISTOLA LECTORA O CÁMARA */}
              <div className="bg-slate-900 text-white p-4 rounded-2xl shadow-md flex flex-col gap-2.5">
                <div className="flex items-center justify-between flex-wrap gap-2">
                  <label className="text-xs font-black uppercase tracking-wide text-emerald-300 flex items-center gap-1.5">
                    <span>🔫</span>
                    <span>Verificar en Físico las Máquinas que Salen ({fileName}):</span>
                  </label>
                  <span className="text-[11px] font-mono text-slate-300">
                    Avance físico: <strong className="text-emerald-400">{stats.physicalOk}</strong> de <strong>{stats.total}</strong>
                  </span>
                </div>

                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    handlePhysicalScan(scanInput);
                  }}
                  className="flex gap-2"
                >
                  <input
                    ref={scanInputRef}
                    type="text"
                    autoComplete="off"
                    value={scanInput}
                    onChange={(e) => setScanInput(e.target.value)}
                    placeholder="ESCANEA CON PISTOLA O ESCRIBE LA SERIE DE LA MÁQUINA QUE SE VA EN FÍSICO..."
                    className="flex-1 bg-slate-950 border-2 border-emerald-500 rounded-xl px-4 py-2.5 text-sm font-mono font-black text-white uppercase outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setIsCameraOpen((p) => !p)}
                    className="px-3.5 py-2.5 bg-slate-800 hover:bg-slate-700 border border-slate-700 rounded-xl text-sm cursor-pointer"
                    title="Abrir cámara para escanear código de barras"
                  >
                    📷
                  </button>
                  <button
                    type="submit"
                    className="px-5 py-2.5 bg-emerald-600 hover:bg-emerald-500 text-white font-black text-xs rounded-xl cursor-pointer"
                  >
                    Verificar
                  </button>
                </form>

                {isCameraOpen && (
                  <div className="rounded-xl overflow-hidden border border-slate-700 mt-1">
                    <CameraScanner
                      onScanSuccess={(val) => {
                        setIsCameraOpen(false);
                        handlePhysicalScan(val);
                      }}
                      onClose={() => setIsCameraOpen(false)}
                    />
                  </div>
                )}
              </div>

              {/* ALERTAS DE MÁQUINAS ESCANEADAS EN FÍSICO QUE NO VENÍAN EN EL DOCUMENTO */}
              {unauthorizedScans.length > 0 && (
                <div className="bg-rose-50 border-2 border-rose-400 rounded-2xl p-3.5 flex flex-col gap-2">
                  <div className="flex items-center justify-between">
                    <h4 className="text-xs font-black text-rose-800 uppercase flex items-center gap-1.5">
                      <span>🚨</span>
                      <span>Alertas: Máquinas escaneadas en físico que NO venían en el documento ({unauthorizedScans.length})</span>
                    </h4>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {unauthorizedScans.map((u) => (
                      <div
                        key={u.id}
                        className="bg-white border border-rose-300 rounded-xl px-3 py-1.5 text-xs flex items-center gap-2 shadow-2xs"
                      >
                        <span className="font-mono font-black text-rose-700">{u.serial}</span>
                        <span className="text-[11px] text-slate-600">({u.systemStatus})</span>
                        <span className="text-[10px] text-slate-400 font-mono">{u.scannedAt}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* BUSCADOR Y TABLA DE AUDITORÍA */}
              <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-xs flex flex-col">
                <div className="p-3 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2 bg-slate-50/70">
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Filtrar por serie, modelo, solicitante o ubicación..."
                    className="flex-1 min-w-[220px] bg-white border border-slate-300 rounded-xl px-3 py-1.5 text-xs font-medium outline-none focus:border-rose-500"
                  />
                  <span className="text-xs text-slate-500 font-semibold">
                    Mostrando <strong>{filteredItems.length}</strong> de <strong>{auditItems.length}</strong> series
                  </span>
                </div>

                <div className="overflow-x-auto max-h-[380px]">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead className="bg-slate-100 text-slate-700 font-bold text-[11px] uppercase sticky top-0 z-10 border-b border-slate-200">
                      <tr>
                        <th className="py-2.5 px-3 w-10 text-center">#</th>
                        <th className="py-2.5 px-3">Número de Serie</th>
                        <th className="py-2.5 px-3">Modelo</th>
                        <th className="py-2.5 px-3">Estatus en Sistema</th>
                        <th className="py-2.5 px-3 text-center">Verificado Físico</th>
                        <th className="py-2.5 px-3">Solicitó / Entregó</th>
                        <th className="py-2.5 px-3">Aviso / Ubicación</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {filteredItems.map((it, idx) => (
                        <tr
                          key={it.serial}
                          className={
                            it.physicalVerified && it.systemStatus === 'BAJA_OK'
                              ? 'bg-emerald-50/60'
                              : it.systemStatus === 'EN_ALMACEN'
                              ? 'bg-amber-50/50'
                              : it.systemStatus === 'NO_ENCONTRADA'
                              ? 'bg-rose-50/50'
                              : 'hover:bg-slate-50'
                          }
                        >
                          <td className="py-2 px-3 text-center text-slate-400 font-mono">{idx + 1}</td>
                          <td className="py-2 px-3 font-mono font-black text-slate-900 select-all">{it.serial}</td>
                          <td className="py-2 px-3 text-slate-700 font-medium">{it.fileMaterial || '-'}</td>
                          <td className="py-2 px-3">
                            {it.systemStatus === 'BAJA_OK' ? (
                              <span className="inline-flex items-center gap-1 bg-emerald-100 text-emerald-800 border border-emerald-300 font-bold px-2 py-0.5 rounded-lg text-[11px]">
                                🟢 Con Baja
                              </span>
                            ) : it.systemStatus === 'EN_ALMACEN' ? (
                              <span className="inline-flex items-center gap-1 bg-amber-100 text-amber-900 border border-amber-300 font-bold px-2 py-0.5 rounded-lg text-[11px]">
                                🟡 Sin Baja (En Almacén)
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 bg-rose-100 text-rose-800 border border-rose-300 font-bold px-2 py-0.5 rounded-lg text-[11px]">
                                🔴 No en Sistema
                              </span>
                            )}
                          </td>
                          <td className="py-2 px-3 text-center">
                            {it.physicalVerified ? (
                              <span className="inline-flex flex-col items-center">
                                <span className="bg-blue-600 text-white font-black text-[10px] px-2 py-0.5 rounded-lg">
                                  ✓ SÍ SALIÓ
                                </span>
                                <span className="text-[10px] text-slate-400 font-mono mt-0.5">{it.physicalVerifiedAt}</span>
                              </span>
                            ) : (
                              <button
                                type="button"
                                onClick={() => handlePhysicalScan(it.serial)}
                                className="text-[10px] bg-slate-100 hover:bg-blue-100 text-slate-600 hover:text-blue-800 font-bold px-2 py-1 rounded-lg border border-slate-200 cursor-pointer"
                                title="Confirmar manualmente salida física"
                              >
                                Pendiente (Confirmar)
                              </button>
                            )}
                          </td>
                          <td className="py-2 px-3 text-[11px] text-slate-600">
                            {it.sysMatch?.isBaja ? (
                              <div>
                                <div><strong>Sol:</strong> {it.sysMatch.requestedBy || '-'}</div>
                                <div><strong>Ent:</strong> {it.sysMatch.dispatchedBy || '-'}</div>
                              </div>
                            ) : (
                              <span className="text-slate-400">-</span>
                            )}
                          </td>
                          <td className="py-2 px-3 text-[11px] text-slate-700 font-medium">
                            {it.observation}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
