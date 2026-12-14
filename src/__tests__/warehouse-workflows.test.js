import test from 'node:test';
import assert from 'node:assert/strict';
import {
  cleanSerialCore,
  extractSerialFromScanned,
  findSerialMatch
} from '../utils/serialMatcher.js';
import {
  getNextSpace,
  adjustNumericSpace,
  adjustNumericRow
} from '../utils/locationUtils.js';
import { InventoryController } from '../controllers/InventoryController.js';
import { ConsumiblesController } from '../controllers/ConsumiblesController.js';
import { ConsumiblesRepository } from '../services/ConsumiblesRepository.js';
import { AuthService, DEFAULT_PERMISSIONS_BY_ROLE, hashPassword } from '../services/AuthService.js';

// ============================================================================
// 1. EXTRACCIÓN Y COINCIDENCIA DE SERIES (PISTOLA LÁSER, QR RICOH, BROTHER)
// ============================================================================
test('SerialMatcher: extrae serie Ricoh desde QR embebido con prefijo y sufijo', () => {
  assert.equal(extractSerialFromScanned('D0C8173911P201593102418562'), '3911P201593');
  assert.equal(extractSerialFromScanned('D0C5173371P501604105418485'), '3371P501604');
});

test('SerialMatcher: recupera "U" omitida y recorta doble lectura consecutiva Brother', () => {
  assert.equal(extractSerialFromScanned('65160F6H123456'), 'U65160F6H123456');
  assert.equal(
    extractSerialFromScanned('U65160F6H123456U65160F6H123456'),
    'U65160F6H123456'
  );
});

test('SerialMatcher: limpia símbolos especiales y encuentra serie en inventario', () => {
  assert.equal(cleanSerialCore(' 000-U65160.F6H/123456 '), 'U65160F6H123456');

  const printers = [
    { serial: 'U65160F6H123456', material: 'MFCL5915DW' },
    { serial: '3911P201593', material: 'IM430F' }
  ];

  const foundBrother = findSerialMatch('65160F6H123456', printers);
  assert.equal(foundBrother?.serial, 'U65160F6H123456');

  const foundRicoh = findSerialMatch('D0C8173911P201593102418562', printers);
  assert.equal(foundRicoh?.serial, '3911P201593');
});

// ============================================================================
// 2. UBICACIONES Y ASIGNACIÓN CONSECUTIVA DE ESPACIOS/FILAS
// ============================================================================
test('LocationUtils: calcula el siguiente espacio consecutivo en múltiples formatos', () => {
  assert.equal(getNextSpace('1'), '2');
  assert.equal(getNextSpace('01'), '02');
  assert.equal(getNextSpace('19 D'), '20 D');
  assert.equal(getNextSpace('E12'), 'E13');
  assert.equal(getNextSpace('A-09'), 'A-10');
  assert.equal(getNextSpace('General'), '');
});

test('LocationUtils: stepper numérico de espacio y fila respeta mínimo 1 y letras', () => {
  assert.equal(adjustNumericSpace('1', -1), '1');
  assert.equal(adjustNumericSpace('10', -1), '09');
  assert.equal(adjustNumericSpace('5 I', 1), '6 I');

  assert.equal(adjustNumericRow('Fila 2', 1), 'Fila 3');
  assert.equal(adjustNumericRow('Fila 1', -1), 'Fila 1');
  assert.equal(adjustNumericRow('B', 1), 'C');
});

// ============================================================================
// 3. ARCHIVO MAESTRO VS RECEPCIONES Y AUDITORÍA DE SALIDAS
// ============================================================================
test('InventoryController: extrae únicamente equipos del Maestro y deduplica series repetidas', () => {
  const batches = [
    {
      id: 'master-1',
      name: 'Inventario Maestro Oficial',
      folio: 'MAESTRO',
      isMaster: true,
      expectedSeries: [
        { serial: 'SERIE-MAESTRO-01', material: 'DCPL5660DN', status: 'DISPONIBLE', equipmentNumber: 'EQ-100' },
        { serial: 'serie-maestro-01', material: 'DCPL5660DN', status: 'DISPONIBLE', equipmentNumber: 'EQ-100' },
        { serial: 'SERIE-MAESTRO-02', material: 'MFCL5915DW', status: 'BAJA', equipmentNumber: '' }
      ]
    },
    {
      id: 'rec-99',
      name: '[FOLIO #99] Tráiler Brother',
      folio: 'FOLIO #99',
      isMaster: false,
      expectedSeries: [
        { serial: 'SERIE-RECEP-01', material: 'HLL6210DW', status: 'DISPONIBLE', isScanned: true }
      ]
    }
  ];

  const onlyMaster = InventoryController.extractAllPrinters(batches);
  assert.equal(onlyMaster.length, 2);
  assert.equal(onlyMaster.some((p) => p.serial === 'SERIE-RECEP-01'), false);

  const expectedMaster = InventoryController.extractAllExpectedPrinters(batches);
  assert.equal(expectedMaster.length, 2);
  assert.equal(expectedMaster.some((p) => p.serial === 'SERIE-RECEP-01'), false);
});

// ============================================================================
// 4. CONSUMIBLES: COMPATIBILIDAD, BÚSQUEDA Y VARIANTES UPC
// ============================================================================
test('Consumibles: cruza correctamente múltiples modelos y normaliza variantes UPC', () => {
  const catalog = [
    { id: 1, clave: 'DCPL5660DN', nombre: 'Multifuncional Brother DCPL5660DN', categoria: 'MFP', existencias: 4 },
    { id: 2, clave: 'TN920XXL', nombre: 'Toner Negro TN920XXL para DCPL5660DN / MFCL5915DW', categoria: 'Toner', existencias: 30 },
    { id: 3, clave: 'TN890', nombre: 'Toner TN890 para HLL6400DW', categoria: 'Toner', existencias: 12 }
  ];

  const compat = ConsumiblesController.findCompatibleForPrinter('DCPL5660DN', catalog);
  assert.equal(compat.length, 1);
  assert.equal(compat[0].clave, 'TN920XXL');

  const variants = ConsumiblesRepository.getBarcodeVariants('012502670544');
  assert.ok(variants.includes('012502670544'));
  assert.ok(variants.includes('12502670544'));
});

// ============================================================================
// 5. ACCESO POR PIN ÚNICO (SIN USUARIO/CONTRASEÑA) Y PERMISOS
// ============================================================================
test('AuthService: loginByPin reconoce automáticamente al Gerente y Operador por PIN único', async () => {
  const origListUsers = AuthService.listUsers;
  const adminHash = await hashPassword('Cdm2003@');
  const opHash = await hashPassword('4821');
  AuthService.listUsers = async () => [
    {
      id: 'u-admin',
      username: 'admin',
      displayName: 'Gerente / Administrador',
      passwordHash: adminHash,
      role: 'GERENTE',
      permissions: { ...DEFAULT_PERMISSIONS_BY_ROLE.GERENTE },
      active: true
    },
    {
      id: 'u-op1',
      username: 'juan_bodega',
      displayName: 'Juan Bodega',
      passwordHash: opHash,
      role: 'OPERADOR',
      permissions: { ...DEFAULT_PERMISSIONS_BY_ROLE.OPERADOR },
      active: true
    }
  ];
  try {
    const okGerente = await AuthService.loginByPin('Cdm2003@');
    assert.equal(okGerente.success, true);
    assert.equal(okGerente.user?.role, 'GERENTE');
    assert.equal(AuthService.hasPermission(okGerente.user, 'canManageUsers'), true);

    const okOp = await AuthService.loginByPin('4821');
    assert.equal(okOp.success, true);
    assert.equal(okOp.user?.displayName, 'Juan Bodega');
    assert.equal(okOp.user?.role, 'OPERADOR');
    assert.equal(AuthService.hasPermission(okOp.user, 'canUseMobileMode'), true);
    assert.equal(AuthService.hasPermission(okOp.user, 'canManageUsers'), false);

    const badResult = await AuthService.loginByPin('PIN_INCORRECTO_9999');
    assert.equal(badResult.success, false);
  } finally {
    AuthService.listUsers = origListUsers;
  }
});

test('AuthService: roles SUPERVISOR y OPERADOR respetan separación de privilegios críticos', () => {
  const supervisor = { role: 'SUPERVISOR', permissions: DEFAULT_PERMISSIONS_BY_ROLE.SUPERVISOR };
  const operador = { role: 'OPERADOR', permissions: DEFAULT_PERMISSIONS_BY_ROLE.OPERADOR };

  assert.equal(AuthService.hasPermission(supervisor, 'canUseOfficeMode'), true);
  assert.equal(AuthService.hasPermission(supervisor, 'canManageUsers'), false);
  assert.equal(AuthService.hasPermission(supervisor, 'canDeleteRecords'), false);

  assert.equal(AuthService.hasPermission(operador, 'canUseMobileMode'), true);
  assert.equal(AuthService.hasPermission(operador, 'canEditLocations'), true);
  assert.equal(AuthService.hasPermission(operador, 'canCorrectSerials'), false);
});
