// src/controllers/ConsumiblesController.js
import { ConsumiblesRepository } from '../services/ConsumiblesRepository.js';

export class ConsumiblesController {
  static async loadCatalog() {
    return await ConsumiblesRepository.getAllConsumibles();
  }

  static async saveCatalog(items) {
    return await ConsumiblesRepository.saveAllConsumibles(items);
  }

  static async updateItem(id, patch) {
    return await ConsumiblesRepository.updateConsumible(id, patch);
  }

  static async updateLocation(idOrClave, newLocation, operator = 'Operador') {
    return await ConsumiblesRepository.updateConsumibleLocation(idOrClave, newLocation, operator);
  }

  static exportOperatorAudit(sessionHistory) {
    return ConsumiblesRepository.exportOperatorAuditExcel(sessionHistory);
  }

  static async importExcel(file) {
    return await ConsumiblesRepository.importFromExcel(file);
  }

  static async importBarcodesExcel(file) {
    return await ConsumiblesRepository.importBarcodesFromExcel(file);
  }

  static downloadBarcodesTemplate() {
    return ConsumiblesRepository.downloadBarcodesTemplate();
  }

  static exportExcel(items) {
    return ConsumiblesRepository.exportToExcel(items);
  }

  static getAliases() {
    return ConsumiblesRepository.getBarcodeAliases();
  }

  /**
   * Vincula un código de barras nuevo (ej. EAN 6920952323115) a un consumible
   */
  static async linkBarcode(barcode, claveOrId) {
    return await ConsumiblesRepository.linkBarcodeToConsumible(barcode, claveOrId);
  }

  /**
   * Limpia y normaliza una cadena quitando caracteres especiales y espacios
   */
  static cleanString(str) {
    return String(str || '')
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, '');
  }

  /**
   * Búsqueda inteligente y tolerante de consumibles por código de barras o clave
   * Puede coincidir con:
   * 0. Código de barras escaneado previamente vinculado (ej. EAN 6920952323115)
   * 1. Clave exacta
   * 2. Clave normalizada o numérica (ej. 03847 -> IK03847)
   * 3. Subcadenas
   * 4. Número de parte / modelo presente en el nombre del producto
   */
  static findMatch(rawQuery, catalog = []) {
    if (!rawQuery || !Array.isArray(catalog) || catalog.length === 0) {
      return { match: null, candidates: [] };
    }

    const query = String(rawQuery).trim();
    const queryUpper = query.toUpperCase();
    const cleanQuery = this.cleanString(query);

    if (!cleanQuery) {
      return { match: null, candidates: [] };
    }

    // 0. Revisar si coincide con un código de barras previamente vinculado (EAN/UPC/Serie de caja)
    const aliases = this.getAliases();
    const queryVariants = ConsumiblesRepository.getBarcodeVariants(query);
    let mappedClave = null;
    for (const v of queryVariants) {
      if (aliases[v]) {
        mappedClave = aliases[v];
        break;
      }
    }
    if (mappedClave) {
      const foundByAlias = catalog.find(
        item => String(item.clave || '').trim().toUpperCase() === String(mappedClave).trim().toUpperCase()
      );
      if (foundByAlias) {
        return {
          match: foundByAlias,
          candidates: [foundByAlias],
          matchedByBarcode: true,
          scannedCode: query
        };
      }
    }

    // También revisar en el campo barcodes de cada consumible directamente
    const foundDirectBarcode = catalog.find(item => {
      if (!Array.isArray(item.barcodes)) return false;
      return item.barcodes.some(b => {
        const cleanB = this.cleanString(b);
        return queryVariants.includes(cleanB) || queryVariants.includes(String(b).trim());
      });
    });

    if (foundDirectBarcode) {
      return {
        match: foundDirectBarcode,
        candidates: [foundDirectBarcode],
        matchedByBarcode: true,
        scannedCode: query
      };
    }

    // 1. Coincidencia exacta estricta en Clave
    const exact = catalog.find(item => String(item.clave || '').trim().toUpperCase() === queryUpper);
    if (exact) {
      return { match: exact, candidates: [exact] };
    }

    // 2. Coincidencia limpia en Clave y búsqueda ponderada
    const scoredList = [];

    catalog.forEach(item => {
      const itemClave = String(item.clave || '').trim();
      const cleanClave = this.cleanString(itemClave);
      const itemName = String(item.nombre || '').trim();
      const cleanName = this.cleanString(itemName);

      let score = 0;
      let reason = '';

      if (cleanClave === cleanQuery) {
        score = 100;
        reason = 'Clave idéntica';
      } else if (cleanClave.endsWith(cleanQuery) && cleanQuery.length >= 2) {
        // e.g. "03847" coincide con "IK03847"
        score = 90;
        reason = 'Número de clave coincidente';
      } else if (cleanClave.startsWith(cleanQuery) && cleanQuery.length >= 2) {
        score = 85;
        reason = 'Clave comienza con código';
      } else if (cleanClave.includes(cleanQuery) && cleanQuery.length >= 2) {
        score = 75;
        reason = 'Clave contiene código';
      } else if (cleanQuery.length >= 3 && cleanQuery.includes(cleanClave)) {
        score = 70;
        reason = 'Código contiene clave';
      } else if (cleanName.includes(cleanQuery) && cleanQuery.length >= 2) {
        if (itemName.toUpperCase().includes(`(${queryUpper})`)) {
          score = 80;
          reason = 'Modelo exacto en paréntesis';
        } else if (itemName.toUpperCase().includes(queryUpper)) {
          score = 65;
          reason = 'Modelo en nombre';
        } else {
          score = 50;
          reason = 'Coincidencia parcial en nombre';
        }
      }

      if (score > 0) {
        scoredList.push({ item, score, reason });
      }
    });

    if (scoredList.length === 0) {
      return { match: null, candidates: [], scannedCode: query };
    }

    // Ordenar de mayor a menor puntuación
    scoredList.sort((a, b) => b.score - a.score);

    const best = scoredList[0].item;
    const candidates = scoredList.slice(0, 10).map(s => s.item);

    return {
      match: best,
      candidates,
      scannedCode: query
    };
  }

  /**
   * Búsqueda predictiva rápida y ponderada para autocompletar mientras el operador escribe.
   * Devuelve los candidatos ordenados por relevancia directa en clave y modelo.
   */
  static searchPredictive(rawText, catalog = [], limit = 15) {
    if (!rawText || !rawText.trim() || !Array.isArray(catalog)) return [];
    
    const query = rawText.trim();
    const queryUpper = query.toUpperCase();
    const queryLower = query.toLowerCase();
    const cleanQuery = this.cleanString(query);
    const tokens = queryLower.split(/\s+/).filter(t => t.length > 0);

    const scored = [];

    catalog.forEach(item => {
      const itemClave = String(item.clave || '').trim();
      const cleanClave = this.cleanString(itemClave);
      const claveUpper = itemClave.toUpperCase();
      const claveLower = itemClave.toLowerCase();

      const itemName = String(item.nombre || '').trim();
      const cleanName = this.cleanString(itemName);
      const nameUpper = itemName.toUpperCase();
      const nameLower = itemName.toLowerCase();

      const catLower = String(item.categoria || '').toLowerCase();
      const secLower = String(item.seccion || '').toLowerCase();
      const anaqLower = String(item.anaquel || '').toLowerCase();
      const barcodes = Array.isArray(item.barcodes) ? item.barcodes : [];

      let score = 0;
      let matchReason = '';

      // 1. Coincidencia en Clave
      if (claveUpper === queryUpper) {
        score += 2000;
        matchReason = 'Clave exacta';
      } else if (cleanClave === cleanQuery && cleanQuery.length > 0) {
        score += 1500;
        matchReason = 'Clave normalizada';
      } else if (cleanClave.startsWith(cleanQuery) && cleanQuery.length >= 1) {
        score += 1000 + (cleanQuery.length * 10);
        matchReason = 'Comienza con clave';
      } else if (cleanClave.endsWith(cleanQuery) && cleanQuery.length >= 2) {
        score += 900 + (cleanQuery.length * 10);
        matchReason = 'Termina con modelo/número';
      } else if (cleanClave.includes(cleanQuery) && cleanQuery.length >= 2) {
        score += 700 + (cleanQuery.length * 10);
        matchReason = 'Clave contiene texto';
      }

      // 2. Coincidencia en códigos de barra asociados
      const matchedBarcode = barcodes.find(b => {
        const cleanB = this.cleanString(b);
        return cleanB === cleanQuery || String(b).includes(query);
      });
      if (matchedBarcode) {
        score += 800;
        if (!matchReason) matchReason = `Código vinculado: ${matchedBarcode}`;
      }

      // 3. Coincidencia en Nombre / Descripción
      if (nameUpper.includes(`(${queryUpper})`)) {
        score += 600;
        if (!matchReason) matchReason = 'Modelo exacto en descripción';
      } else if (nameUpper.includes(queryUpper)) {
        score += 400;
        if (!matchReason) matchReason = 'Texto en descripción';
      } else if (cleanQuery.length >= 2 && cleanName.includes(cleanQuery)) {
        score += 300;
        if (!matchReason) matchReason = 'Coincidencia en nombre';
      }

      // 4. Tokens múltiples
      if (tokens.length > 1) {
        const fullHaystack = `${claveLower} ${nameLower} ${catLower} ${secLower} ${anaqLower} ${barcodes.join(' ').toLowerCase()}`;
        const allPresent = tokens.every(tok => fullHaystack.includes(tok));
        if (allPresent) {
          score += 250;
          if (!matchReason) matchReason = 'Coinciden palabras';
        }
      }

      if (score > 0) {
        scored.push({
          ...item,
          _score: score,
          _matchReason: matchReason
        });
      }
    });

    // Ordenar de mayor a menor relevancia
    scored.sort((a, b) => b._score - a._score);

    return scored.slice(0, limit);
  }

  /**
   * Devuelve un formato legible de la ubicación física completa
   */
  static getLocationDisplay(item) {
    if (!item) return { fullText: 'Sin Ubicación', hasLocation: false };
    const parts = [];
    if (item.zona) parts.push(`Zona: ${item.zona}`);
    if (item.seccion) parts.push(`Sección: ${item.seccion}`);
    if (item.anaquel) parts.push(`Anaquel: ${item.anaquel}`);
    if (item.espacio) parts.push(`Espacio: ${item.espacio}`);

    const hasLocation = parts.length > 0;
    return {
      fullText: hasLocation ? parts.join(' • ') : 'Sin Ubicación Asignada',
      hasLocation,
      zona: item.zona || '',
      seccion: item.seccion || 'N/A',
      anaquel: item.anaquel || 'N/A',
      espacio: item.espacio || 'N/A',
      almacen: item.almacen || 'Principal'
    };
  }

  /**
   * Evalúa el estado del stock según existencias, stock_min y stock_max
   */
  static getStockStatus(item) {
    if (!item) return { label: 'Desconocido', color: 'bg-slate-500 text-white', status: 'UNKNOWN' };
    const existencias = Number(item.existencias) || 0;
    const stockMin = Number(item.stock_min) || 0;
    const stockMax = Number(item.stock_max) || 0;

    if (existencias <= 0) {
      return {
        label: 'Agotado (0 existencias)',
        badgeClass: 'bg-rose-600 text-white border-rose-700',
        cardClass: 'border-rose-300 bg-rose-50/50',
        status: 'OUT_OF_STOCK'
      };
    }

    if (stockMin > 0 && existencias <= stockMin) {
      return {
        label: `Stock Bajo (Mín: ${stockMin})`,
        badgeClass: 'bg-amber-500 text-slate-900 border-amber-600 font-bold',
        cardClass: 'border-amber-300 bg-amber-50/50',
        status: 'LOW_STOCK'
      };
    }

    if (stockMax > 0 && existencias > stockMax) {
      return {
        label: `Sobre Stock (Máx: ${stockMax})`,
        badgeClass: 'bg-purple-600 text-white border-purple-700',
        cardClass: 'border-purple-300 bg-purple-50/50',
        status: 'OVER_STOCK'
      };
    }

    return {
      label: 'Stock Normal',
      badgeClass: 'bg-emerald-600 text-white border-emerald-700',
      cardClass: 'border-emerald-300 bg-emerald-50/50',
      status: 'NORMAL'
    };
  }

  /**
   * Cruce automático Impresora ↔ Consumibles / Tóners / Tambores Compatibles.
   * Extrae los identificadores de modelo de la impresora (ej. DCPL5660DN, MFCL5915DW, MFCT930DW)
   * y busca todos los tóners, tintas, unidades de imagen y refacciones compatibles en el catálogo.
   */
  static findCompatibleForPrinter(printerModel, catalog = []) {
    if (!printerModel || !Array.isArray(catalog) || catalog.length === 0) return [];

    const STOP_WORDS = new Set([
      'BROTHER', 'XEROX', 'HP', 'RICOH', 'KYOCERA', 'KONICA', 'MINOLTA', 'CANON', 'EPSON', 'LEXMARK', 'SAMSUNG', 'SHARP', 'TOSHIBA',
      'MULTIFUNCIONAL', 'MULTIFUCIONAL', 'IMPRESORA', 'PRINTER', 'LASER', 'COLOR', 'MONO', 'MONOCROMATICO', 'MONOCROMATICA',
      'NUEVO', 'NUEVA', 'USADO', 'USADA', 'SEMINUEVO', 'EQUIPO', 'MODELO', 'SERIE', 'MFP', 'DUPLEX', 'WIFI', 'RED', 'PPM', 'CARTA', 'OFICIO'
    ]);

    const rawUpper = String(printerModel).toUpperCase();
    const fullClean = this.cleanString(rawUpper);
    if (!fullClean || fullClean.length < 3) return [];

    // Extraer tokens candidatos de modelo (palabras con dígitos o códigos de modelo)
    const rawTokens = rawUpper
      .replace(/[/(),;|]+/g, ' ')
      .split(/\s+/)
      .map(t => t.trim())
      .filter(Boolean);

    const searchTerms = new Set();
    if (fullClean.length >= 4 && fullClean.length <= 16) {
      searchTerms.add(fullClean);
    }

    for (const tok of rawTokens) {
      const cleaned = this.cleanString(tok);
      if (cleaned.length < 4 || STOP_WORDS.has(cleaned)) continue;
      // Priorizar tokens que contienen al menos un dígito (ej. DCPL5660DN, L5915DW, C252, B405)
      if (/\d/.test(cleaned)) {
        searchTerms.add(cleaned);
        // Si empieza con MFC o DCP (Brother), también agregar el núcleo sin prefijo (ej. DCPL5660DN -> L5660DN)
        if ((cleaned.startsWith('MFC') || cleaned.startsWith('DCP')) && cleaned.length >= 7) {
          const core = cleaned.slice(3);
          if (core.length >= 4) searchTerms.add(core);
        }
      }
    }

    // Fallback para modelos cortos con dígitos (ej. C252, B405)
    if (searchTerms.size === 0 && /\d/.test(fullClean) && fullClean.length >= 3) {
      searchTerms.add(fullClean);
    }

    if (searchTerms.size === 0) return [];
    const termsArr = Array.from(searchTerms).sort((a, b) => b.length - a.length);

    const classifyConsumable = (item) => {
      const txt = `${item.clave || ''} ${item.nombre || ''} ${item.categoria || ''}`.toUpperCase();
      if (txt.includes('TONER') || txt.includes('TÓNER') || txt.includes('CARTUCHO') || /^C?-?TN\d/i.test(item.clave || '')) {
        return { kind: 'TONER', label: 'Tóner', icon: '🖤', priority: 40 };
      }
      if (txt.includes('TAMBOR') || txt.includes('DRUM') || txt.includes('UNIDAD DE IMAGEN') || txt.includes('FOTOCONDUCTOR') || /^C?-?DR\d/i.test(item.clave || '')) {
        return { kind: 'DRUM', label: 'Tambor / Drum', icon: '🥁', priority: 35 };
      }
      if (txt.includes('TINTA') || txt.includes('BOTELLA') || /^C?-?BT[D\d]/i.test(item.clave || '')) {
        return { kind: 'INK', label: 'Tinta', icon: '💧', priority: 38 };
      }
      if (txt.includes('FUSOR') || txt.includes('BANDA') || txt.includes('BELT') || txt.includes('RODILLO') || txt.includes('KIT')) {
        return { kind: 'PART', label: 'Kit / Refacción', icon: '🔧', priority: 20 };
      }
      return { kind: 'OTHER', label: 'Consumible', icon: '📦', priority: 15 };
    };

    const matches = [];
    for (const item of catalog) {
      const cleanClave = this.cleanString(item.clave);
      const cleanName = this.cleanString(item.nombre);
      const catUpper = String(item.categoria || '').toUpperCase();

      // Excluir la propia impresora/equipo si aparece en el catálogo
      if (cleanClave === fullClean || termsArr.includes(cleanClave)) continue;
      if (
        (catUpper.includes('MFP') || catUpper.includes('IMPRESORA') || catUpper.includes('MULTIFUNCIONAL')) &&
        !cleanName.includes('TONER') && !cleanName.includes('TINTA') && !cleanName.includes('TAMBOR') && !cleanName.includes('DRUM') && !cleanName.includes('CARTUCHO') && !cleanName.includes('UNIDADDEIMAGEN')
      ) {
        continue;
      }

      let bestScore = 0;
      for (const term of termsArr) {
        if (cleanName.includes(term)) {
          // Más puntos mientras más específico/largo sea el término coincidente
          const s = term === fullClean ? 100 : (term.length >= 7 ? 85 : 65);
          if (s > bestScore) bestScore = s;
        }
      }

      if (bestScore > 0) {
        const typeInfo = classifyConsumable(item);
        const stock = Number(item.existencias) || 0;
        const totalScore = bestScore + typeInfo.priority + (stock > 0 ? 15 : 0);
        matches.push({
          ...item,
          _compatScore: totalScore,
          _typeInfo: typeInfo
        });
      }
    }

    matches.sort((a, b) => {
      if (b._compatScore !== a._compatScore) return b._compatScore - a._compatScore;
      return (Number(b.existencias) || 0) - (Number(a.existencias) || 0);
    });

    return matches.slice(0, 12);
  }
}
